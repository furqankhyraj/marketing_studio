// Thin wrapper around the Anthropic SDK that asks for JSON and parses it robustly.
import Anthropic from "@anthropic-ai/sdk";
import { spawn } from "node:child_process";
import os from "node:os";
import { anthropicKey, getSettings, getSetting, secrets } from "./db.ts";
import { isLimitMessage, noteClaudeError, noteClaudeLimited, noteClaudeOk, resetFromHeaders } from "./claude-status.ts";

/**
 * Which backend writes text:
 *  - "subscription": the Claude Code CLI (`claude -p`) authenticated with CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`
 *    → runs on the owner's Claude Pro/Max subscription, no API billing.
 *  - "api": the Anthropic API key (pay as you go).
 * Setting llmProvider: "auto" (default: subscription when a token is set, else API), "api" or "subscription".
 */
export function llmMode(): "api" | "subscription" | undefined {
  const pref = getSettings().llmProvider ?? "auto";
  const api = !!anthropicKey();
  const sub = !!secrets.claudeOauth();
  if (pref === "api") return api ? "api" : undefined;
  if (pref === "subscription") return sub ? "subscription" : undefined;
  return sub ? "subscription" : api ? "api" : undefined;
}

export function llmAvailable(): boolean {
  return !!llmMode();
}

// ---- Claude subscription via the Claude Code CLI ----
export const cliPath = () => getSetting("claudeCliPath") || process.env.CLAUDE_CLI || (process.platform === "win32" ? "claude.exe" : "claude");
let running = 0;
const waiters: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((r) => waiters.push(r)); // at most 2 CLI calls at once
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiters.shift()?.();
  }
}

/** How long the subscription's model may think before it answers (a stronger model on a big answer otherwise takes many minutes). */
export type Effort = "low" | "medium" | "high";

function runClaudeCli(system: string, user: string, model: string, timeoutMs = 240_000, tools = "", effort?: Effort): Promise<string> {
  return slot(
    () =>
      new Promise<string>((resolve, reject) => {
        const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: secrets.claudeOauth() };
        delete env.ANTHROPIC_API_KEY; // would take precedence over the subscription token
        delete env.ANTHROPIC_AUTH_TOKEN;
        // the CLI has no business knowing this server's own logins and tokens
        for (const k of Object.keys(env)) if (/^(STUDIO_|CLOUD_WORKER_TOKEN$|SOCIAL_MCP_TOKEN$)/.test(k)) delete env[k];
        // past its output limit the CLI goes on in a second message and hands back only that one: half an answer
        if (effort) env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = "64000";
        const args = ["-p", "--output-format", "json", "--system-prompt", system, "--tools", tools, ...(tools ? ["--allowedTools", tools] : []), "--strict-mcp-config", "--no-session-persistence", "--setting-sources", "", "--model", model, ...(effort ? ["--effort", effort] : [])];
        const child = spawn(cliPath(), args, { cwd: os.tmpdir(), env, windowsHide: true });
        let out = "";
        let err = "";
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error(`claude CLI timed out after ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (err += d));
        child.on("error", (e: any) => {
          clearTimeout(timer);
          reject(new Error(e?.code === "ENOENT" ? "Claude Code CLI not found — install Claude Code or set claudeCliPath in settings" : String(e?.message ?? e)));
        });
        child.on("close", () => {
          clearTimeout(timer);
          let r: any;
          try {
            r = JSON.parse(out.trim().split("\n").pop() || "{}");
          } catch {
            return reject(new Error(`claude CLI returned no JSON: ${(err || out).slice(0, 300)}`));
          }
          if (r.is_error || r.subtype !== "success") {
            const said = String(r.result ?? r.subtype ?? "error").slice(0, 300);
            if (r.api_error_status === 429 || isLimitMessage(said)) noteClaudeLimited(said, "call", "subscription");
            else if (r.api_error_status) noteClaudeError(said, "call", "subscription");
            return reject(new Error(`Claude subscription: ${said}`));
          }
          noteClaudeOk("call", "subscription");
          if (!tools && Number(r.num_turns) > 1) return reject(new Error(`the answer was longer than one message (${r.usage?.output_tokens ?? "?"} tokens)`));
          resolve(String(r.result ?? ""));
        });
        child.stdin.end(user);
      }),
  );
}

let client: { key: string; c: Anthropic } | undefined;
function getClient(): Anthropic {
  const key = anthropicKey();
  if (!key) throw new Error("No Anthropic API key configured");
  if (!client || client.key !== key) client = { key, c: new Anthropic({ apiKey: key }) };
  return client.c;
}

/** Extract the first JSON object/array from a model response. */
export function extractJson(text: string): any {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error("No JSON in model response");
  const open = body[start];
  const close = open === "{" ? "}" : "]";
  // scan for the matching bracket (string-aware)
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return JSON.parse(body.slice(start, i + 1));
    }
  }
  return JSON.parse(body.slice(start));
}

/** The answer's JSON. A stray "[...]" in a sentence before it isn't the answer when an object follows. */
export function answerJson(text: string): any {
  let v: any;
  try {
    v = extractJson(text);
  } catch (e) {
    if (!/^\s*[[{]/.test(text.replace(/```(?:json)?/g, ""))) return extractObject(text); // words before the JSON
    throw e;
  }
  return Array.isArray(v) && !/^\s*\[/.test(text.replace(/```(?:json)?/g, "")) && !v.some((x) => x && typeof x === "object") && text.includes("{") ? extractObject(text) : v;
}

export async function askJson<T = any>(system: string, user: string, maxTokens = 8000, timeoutMs?: number, model = getSettings().anthropicModel, effort?: Effort): Promise<T> {
  if (llmMode() === "subscription") {
    const text = await runClaudeCli(system + "\n\nRespond with a single valid JSON value only. No prose, no markdown fences.", user, model, timeoutMs, "", effort);
    return answerJson(text) as T;
  }
  const c = getClient();
  let res: Anthropic.Message;
  try {
    res = await c.messages.create({
      model,
      max_tokens: maxTokens,
      system: system + "\n\nRespond with a single valid JSON value only. No prose, no markdown fences.",
      messages: [{ role: "user", content: user }],
    });
  } catch (e: any) {
    const said = String(e?.message ?? e);
    if (e?.status === 429 || isLimitMessage(said)) noteClaudeLimited(said, "call", "api", e?.headers ? resetFromHeaders(e.headers) : undefined);
    throw e;
  }
  noteClaudeOk("call", "api");
  const text = res.content
    .map((b: any) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
  return answerJson(text) as T;
}

/**
 * Like askJson, with one picture (a JPEG/PNG on this machine) for Claude to look at. Subscription: the CLI may only
 * use its Read tool, to open that file. API: the picture goes in the message.
 */
export async function askJsonWithImage<T = any>(system: string, user: string, imagePath: string, maxTokens = 4000, timeoutMs = 240_000, model = getSettings().anthropicModel, effort?: Effort): Promise<T> {
  const sys = system + "\n\nRespond with a single valid JSON value only. No prose, no markdown fences.";
  if (llmMode() === "subscription") {
    const text = await runClaudeCli(sys, `First open the picture ${imagePath} with the Read tool and look at it.\n\n${user}`, model, timeoutMs, "Read", effort);
    return extractObject(text) as T;
  }
  const fs = await import("node:fs");
  const data = fs.readFileSync(imagePath).toString("base64");
  const media_type = /\.png$/i.test(imagePath) ? "image/png" : "image/jpeg";
  let res: Anthropic.Message;
  try {
    res = await getClient().messages.create({
      model,
      max_tokens: maxTokens,
      system: sys,
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type, data } }, { type: "text", text: user }] }],
    });
  } catch (e: any) {
    const said = String(e?.message ?? e);
    if (e?.status === 429 || isLimitMessage(said)) noteClaudeLimited(said, "call", "api", e?.headers ? resetFromHeaders(e.headers) : undefined);
    throw e;
  }
  noteClaudeOk("call", "api");
  return extractObject(res.content.map((b: any) => (b.type === "text" ? b.text : "")).join("").trim()) as T;
}

/**
 * Like askJson, but Claude may search the web first (server-side web search tool) and the answer is built from what
 * it found. Used for research before writing (research.ts). Returns the JSON and the URLs the search returned.
 * Without an API key (subscription mode) there is no web search: it answers from the model alone (searched: false).
 */
export async function researchJson<T = any>(system: string, user: string, maxSearches = 6): Promise<{ data: T; urls: { title: string; url: string }[]; searched: boolean }> {
  if (llmMode() !== "api") {
    // subscription: the Claude Code CLI with only its web search / fetch tools turned on
    const text = await runClaudeCli(system + "\n\nSearch the web first. When you have finished, reply with a single valid JSON value only. No prose, no markdown fences.", user, getSettings().anthropicModel, 420_000, "WebSearch,WebFetch");
    return { data: extractObject(text) as T, urls: [], searched: true };
  }
  const c = getClient();
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: user }];
  const urls = new Map<string, string>();
  let text = "";
  for (let turn = 0; turn < 4; turn++) {
    let res: Anthropic.Message;
    try {
      res = await c.messages.create({
        model: getSettings().anthropicModel,
        max_tokens: 16000,
        system: system + "\n\nWhen you have finished searching, reply with a single valid JSON value only. No prose, no markdown fences.",
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: maxSearches }],
        messages,
      });
    } catch (e: any) {
      const said = String(e?.message ?? e);
      if (e?.status === 429 || isLimitMessage(said)) noteClaudeLimited(said, "call", "api", e?.headers ? resetFromHeaders(e.headers) : undefined);
      throw e;
    }
    noteClaudeOk("call", "api");
    if (res.stop_reason === "refusal") throw new Error("The AI writer declined to research this topic");
    for (const b of res.content) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) if (r.type === "web_search_result") urls.set(r.url, r.title);
    }
    // only the text written after the last search: earlier text is "Let me search…" prose, which can hold brackets
    const lastTool = res.content.map((b) => b.type).lastIndexOf("web_search_tool_result");
    text = res.content.slice(lastTool + 1).map((b) => (b.type === "text" ? b.text : "")).join("").trim() || res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content }); // a long search turn: let it continue where it paused
  }
  return { data: extractObject(text) as T, urls: [...urls].map(([url, title]) => ({ url, title })), searched: true };
}

/** The first JSON object in text that parses, trying each "{" in turn (prose before it may contain stray brackets). */
export function extractObject(text: string): any {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) try { return extractJson(fenced[1]); } catch { /* fall through */ }
  for (let i = text.indexOf("{"); i >= 0; i = text.indexOf("{", i + 1)) {
    try {
      const v = extractJson(text.slice(i));
      if (v && typeof v === "object") return v;
    } catch { /* try the next one */ }
  }
  throw new Error("No JSON in model response");
}
