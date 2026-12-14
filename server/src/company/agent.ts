// One agent run, which ends when the role hands in its work through the save_work tool. With a Claude subscription token
// it runs in Claude Code (harness.ts); with an API key, as a Claude API conversation here. Agents can read what's in the
// prompt and, for some roles, the public web. They have no tool that publishes, approves, messages, deletes or spends.
import Anthropic from "@anthropic-ai/sdk";
import { anthropicKey, getSettings } from "../db.ts";
import type { CompanyRun } from "../../../shared/company.ts";
import { llmMode } from "../llm.ts";
import { webTools } from "../web/tools.ts";
import { runInClaudeCode } from "./harness.ts";
import { httpErr, reserve, runCost, settle } from "./store.ts";
import { EMAIL_STEP, limit } from "../core/limits.ts";

// USD per million tokens, from platform.claude.com/docs/en/about-claude/pricing (checked 4 December 2026)
interface Price { in: number; out: number; read: number; write: number }
const PRICES: [RegExp, Price][] = [
  [/^claude-sonnet-5-5/, { in: 2, out: 10, read: 0.1, write: 2.5 }],
  [/^claude-opus-5-5/, { in: 4, out: 20, read: 0.2, write: 5 }],
  [/^claude-haiku-5-5/, { in: 0.5, out: 2.5, read: 0.05, write: 0.625 }], // the dearer rate, for prompts over 100K
];
const UNKNOWN: Price = { in: 15, out: 75, read: 1.5, write: 18.75 }; // a model not in the list: assumed dear, so the limit still holds
const SEARCH_USD = 0.01;
export const priceOf = (model: string): Price => PRICES.find(([re]) => re.test(model))?.[1] ?? UNKNOWN;
export function costOf(model: string, u: Anthropic.Usage): number {
  const p = priceOf(model);
  return (u.input_tokens * p.in + u.output_tokens * p.out + (u.cache_read_input_tokens ?? 0) * p.read + (u.cache_creation_input_tokens ?? 0) * p.write) / 1e6 + (u.server_tool_use?.web_search_requests ?? 0) * SEARCH_USD;
}

export const NO_ACCESS = "Add your Claude subscription token or an Anthropic API key in Settings so the agents can work";
const MAX_TOKENS = 20_000;
const FETCH_TOKENS = 6_000;

/** One outreach email's write, fact check or audit normally takes about a minute: a run past this is stuck. */
/** Marks a run as one email step: its time limit is Settings → Limits → "Time for one email step". */
export const EMAIL_RUN_MS = EMAIL_STEP;
export interface AgentJob<T> {
  system: string;
  prompt: string;
  images?: { label: string; jpeg: Buffer }[];
  web?: { searches: number; fetches: number };
  onSearch?: () => void; // called when a web search returns results
  schema: Record<string, unknown>; // JSON schema of the finished work (strict)
  check: (work: any) => T | Promise<T>; // throws with a readable reason when the work isn't good enough
  preview?: (work: T) => { label: string; jpeg: Buffer }[]; // images the agent may look at before handing in
  runMs?: number; // the most one run may take before it is stopped (default 30 minutes)
  model?: string; // a cheaper model for a yes/no check (CHECK_MODEL); the owner's model otherwise
}
/** Yes/no checks (the fact check, the machine-feel audit) run on the small model: about a quarter of the price, and writing stays on the owner's model (owner, 14 Dec 2026). */
export const CHECK_MODEL = "claude-haiku-5-5";

/** The most the next call could cost: everything sent, the web results it may read, and a full-length answer. */
function worstCase(model: string, messages: Anthropic.MessageParam[], system: string, web: AgentJob<unknown>["web"], images: number): number {
  const p = priceOf(model);
  const bytes = Buffer.byteLength(JSON.stringify(messages, (k, v) => (k === "data" && typeof v === "string" ? "" : v)) + system);
  const base = bytes / 2.5 + images * 5_000 + 2_000;
  const steps = web ? 3 : 1; // web results are read back in further passes
  const webTokens = web ? (web.searches + web.fetches) * FETCH_TOKENS : 0;
  return ((base * steps + webTokens * 2) * Math.max(p.in, p.write) + MAX_TOKENS * p.out) / 1e6 + (web?.searches ?? 0) * SEARCH_USD;
}

let client: { key: string; c: Anthropic } | undefined;
function getClient(): Anthropic {
  const key = anthropicKey();
  if (!key) throw httpErr(400, NO_ACCESS);
  if (!client || client.key !== key) client = { key, c: new Anthropic({ apiKey: key, maxRetries: 1 }) };
  return client.c;
}

export async function runAgent<T>(run: CompanyRun, job: AgentJob<T>, stillMine: () => boolean): Promise<T> {
  if (llmMode() === "subscription") return runInClaudeCode(run, job, stillMine);
  const api = getClient();
  const model = job.model ?? getSettings().anthropicModel;
  run.model = model;
  const tools: Anthropic.ToolUnion[] = [
    { name: "save_work", description: "Hand in your finished work. Call this once, when everything is ready.", strict: true, input_schema: job.schema as Anthropic.Tool.InputSchema },
  ];
  const content: Anthropic.ContentBlockParam[] = [{ type: "text", text: job.prompt }];
  for (const i of job.images ?? []) content.push({ type: "text", text: i.label }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: i.jpeg.toString("base64") } });
  const messages: Anthropic.MessageParam[] = [{ role: "user", content }];
  const own = job.web ? webTools(job.onSearch) : {};
  for (const [name, t] of Object.entries(own)) tools.push({ name, description: t.description, input_schema: t.inputSchema });
  if (job.web) {
    tools.push({ type: "web_search_20260209", name: "web_search", max_uses: job.web.searches });
    tools.push({ type: "web_fetch_20260209", name: "web_fetch", max_uses: job.web.fetches, max_content_tokens: FETCH_TOKENS });
  }
  let container: string | undefined;
  let misses = 0;
  for (let turn = 0; turn < limit("agents.maxTurns") + (job.web ? limit("agents.webTurns") : 0); turn++) {
    if (!stillMine()) throw httpErr(409, "This run was cancelled");
    const hold = reserve(run.id, worstCase(model, messages, job.system, job.web, job.images?.length ?? 0));
    let res: Anthropic.Message;
    try {
      res = await api.messages
        .stream({
          model,
          max_tokens: MAX_TOKENS,
          system: job.system,
          messages,
          tools,
          ...(container ? { container } : {}),
          ...(/^claude-(sonnet|opus)-5/.test(model) ? { output_config: { effort: "medium" as const } } : {}),
        })
        .finalMessage();
    } catch (e: any) {
      // refused before any work was done: free. Anything else (a dropped connection) may have been billed, so the hold stays.
      if (e instanceof Anthropic.APIError && typeof e.status === "number") settle(hold, 0);
      run.costUsd = runCost(run.id);
      throw e;
    }
    settle(hold, costOf(model, res.usage));
    run.costUsd = runCost(run.id);
    run.inputTokens += res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0);
    run.outputTokens += res.usage.output_tokens;
    container = res.container?.id ?? container;
    if (res.content.some((b) => b.type === "web_search_tool_result" && Array.isArray(b.content) && b.content.length)) job.onSearch?.();

    if (res.stop_reason === "refusal") throw httpErr(502, "Claude declined this request");
    if (res.stop_reason === "max_tokens") throw httpErr(502, "The answer was too long and got cut off");
    messages.push({ role: "assistant", content: res.content });
    if (res.stop_reason === "pause_turn") continue; // a long web search: the same turn carries on
    const calls = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (!calls.length) {
      if (++misses > 1) throw httpErr(502, "The agent finished without handing in its work");
      messages.push({ role: "user", content: "Hand in your finished work with save_work." });
      continue;
    }
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const c of calls) {
      if (Object.hasOwn(own, c.name)) {
        const r = await own[c.name].run(c.input).then((t) => ({ content: t }), (e: any) => ({ content: String(e?.message ?? e).slice(0, 500), is_error: true }));
        results.push({ type: "tool_result", tool_use_id: c.id, ...r });
        continue;
      }
      try {
        if (c.name !== "save_work") throw new Error("Unknown tool");
        return await job.check(c.input);
      } catch (e: any) {
        if (++misses > 2) throw httpErr(502, `The work didn't pass its checks: ${e?.message ?? e}`);
        results.push({ type: "tool_result", tool_use_id: c.id, is_error: true, content: `Not accepted: ${e?.message ?? e}. Fix it and call save_work again.` });
      }
    }
    messages.push({ role: "user", content: results });
  }
  throw httpErr(502, "The agent took too many steps without finishing");
}
