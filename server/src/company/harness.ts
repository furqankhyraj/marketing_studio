// One agent run in Claude Code (`claude -p`), on the owner's own Claude subscription. Claude Code runs the loop: the agent
// plans, searches, reads pages, tries its work, fixes what is refused and hands it in.
// Its only tools are web search and the ones served here. It has no shell, no files, and nothing that publishes,
// approves, messages or spends. Pages are read through web/read.ts, which can't reach private addresses.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import sharp from "sharp";
import type { CompanyRun } from "../../../shared/company.ts";
import { getSettings, secrets } from "../db.ts";
import { cliPath } from "../llm.ts";
import { webTools } from "../web/tools.ts";
import type { AgentJob } from "./agent.ts";
import { noteClaudeOk } from "../claude-status.ts";
import { httpErr, noteLimit, paused, reserve, resetsAt, runCost, settle, settleUnknown, WaitError } from "./store.ts";
import { EMAIL_STEP, limit } from "../core/limits.ts";

const runUsd = () => limit("agents.runUsd"); // most one run may use, counted at API prices (Settings → Limits)
const runMsOf = (job: { runMs?: number }) => (job.runMs === EMAIL_STEP ? limit("agents.emailRunMinutes") : job.runMs ? job.runMs / 60_000 : limit("agents.runMinutes")) * 60_000;
const KEEP_ENV = /^(PATH|HOME|USER|LANG|LC_ALL|TZ|TMPDIR|TEMP|TMP|SYSTEMROOT|USERPROFILE|APPDATA|LOCALAPPDATA|HTTPS?_PROXY|NO_PROXY|SSL_CERT_FILE|NODE_EXTRA_CA_CERTS|ANTHROPIC_BASE_URL|DISABLE_AUTOUPDATER|CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC)$/i;

/** The first thing that doesn't fit the schema, or undefined. Covers the keywords the roles' schemas use. */
export function mismatch(s: any, v: any, at = "work"): string | undefined {
  if (s.type === "string") return typeof v !== "string" ? `${at} must be text` : s.enum && !s.enum.includes(v) ? `${at} must be one of: ${s.enum.join(", ")}` : undefined;
  if (s.type === "integer") return Number.isInteger(v) ? undefined : `${at} must be a whole number`;
  if (s.type === "array") return Array.isArray(v) ? v.map((x, i) => mismatch(s.items, x, `${at}[${i}]`)).find(Boolean) : `${at} must be a list`;
  if (!v || typeof v !== "object" || Array.isArray(v)) return `${at} must be an object`;
  const extra = Object.keys(v).find((k) => !Object.hasOwn(s.properties, k));
  if (extra) return `${at}.${extra} isn't a known field`;
  for (const k of s.required) {
    const bad = Object.hasOwn(v, k) ? mismatch(s.properties[k], v[k], `${at}.${k}`) : `${at}.${k} is missing`;
    if (bad) return bad;
  }
}

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
interface Tool { description: string; inputSchema: unknown; run: (input: any) => Promise<Content[]> }
const text = (t: string): Content[] => [{ type: "text", text: t }];

/** A tool server for this run only: on this machine, behind a random address. */
async function serveTools(tools: Record<string, Tool>) {
  const path = `/${randomBytes(24).toString("hex")}`;
  const srv = http.createServer(async (req, res) => {
    if (req.url !== path) return void res.writeHead(404).end();
    if (req.method !== "POST") return void res.writeHead(405).end();
    try {
      const parts: Buffer[] = [];
      for await (const c of req) parts.push(c as Buffer);
      const m = JSON.parse(Buffer.concat(parts).toString("utf8"));
      if (m.id === undefined) return void res.writeHead(202).end();
      const reply = (x: object) => void res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...x }));
      if (m.method === "initialize") return reply({ result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "studio", version: "1" } } });
      if (m.method === "ping") return reply({ result: {} });
      if (m.method === "tools/list") return reply({ result: { tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) } });
      const tool = m.method === "tools/call" && Object.hasOwn(tools, m.params?.name) ? tools[m.params.name] : undefined;
      if (!tool) return reply({ error: { code: -32601, message: "Not available" } });
      try {
        reply({ result: { content: await tool.run(m.params.arguments ?? {}) } });
      } catch (e: any) {
        reply({ result: { isError: true, content: text(String(e?.message ?? e).slice(0, 1000)) } });
      }
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  await new Promise<void>((ok, no) => srv.once("error", no).listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}${path}`, close: () => (srv.close(), srv.closeAllConnections()) };
}

export async function runInClaudeCode<T>(run: CompanyRun, job: AgentJob<T>, stillMine: () => boolean): Promise<T> {
  const model = job.model ?? getSettings().anthropicModel;
  run.model = model;
  let done: { work: T } | undefined;
  let refused = "";
  const check = async (input: any): Promise<T> => {
    try {
      const bad = mismatch(job.schema, input);
      if (bad) throw new Error(bad);
      return await job.check(input);
    } catch (e: any) {
      refused = String(e?.message ?? e);
      throw new Error(`Not accepted: ${refused}. Fix it and try again.`);
    }
  };
  const tools: Record<string, Tool> = {
    save_work: {
      description: "Hand in your finished work. If it isn't accepted you're told why: fix it and call this again.",
      inputSchema: job.schema,
      run: async (input) => {
        if (done) return text("Your work is already handed in. Stop here.");
        done = { work: await check(input) };
        return text("Accepted. You're finished: stop here.");
      },
    },
  };
  if (job.web) for (const [name, t] of Object.entries(webTools(job.onSearch))) tools[name] = { ...t, run: async (input) => text(await t.run(input)) };
  if (job.preview)
    tools.preview_images = {
      description: "Draw the images for this work without handing it in, so you can look at them. Takes the same input as save_work.",
      inputSchema: job.schema,
      run: async (input) => {
        const out: Content[] = [];
        for (const p of job.preview!(await check(input))) out.push(...text(p.label), { type: "image", mimeType: "image/jpeg", data: (await sharp(p.jpeg).resize(640).jpeg().toBuffer()).toString("base64") });
        return out;
      },
    };

  if (!stillMine()) throw httpErr(409, "This run was cancelled");
  const hold = reserve(run.id, runUsd());
  const server = await serveTools(tools);
  const names = [...Object.keys(tools).map((n) => `mcp__studio__${n}`), ...(job.web ? ["WebSearch"] : [])];
  const system = `${job.system}${job.preview ? "\n\nBefore handing in, look at your images with preview_images and improve any that are hard to read or look plain." : ""}`;
  const env: NodeJS.ProcessEnv = { CLAUDE_CODE_OAUTH_TOKEN: secrets.claudeOauth(), ENABLE_TOOL_SEARCH: "false" };
  for (const [k, v] of Object.entries(process.env)) if (KEEP_ENV.test(k)) env[k] = v;
  const args = [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", model, ...(/haiku/.test(model) ? [] : ["--effort", "medium"]), "--max-budget-usd", String(runUsd()),
    "--system-prompt", system, "--tools", job.web ? "WebSearch" : "", "--allowedTools", names.join(","), "--permission-mode", "dontAsk",
    "--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: { studio: { type: "http", url: server.url } } }),
    "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
  ];
  const content: object[] = [{ type: "text", text: job.prompt }];
  for (const i of job.images ?? []) content.push({ type: "text", text: i.label }, { type: "image", source: { type: "base64", media_type: "image/jpeg", data: i.jpeg.toString("base64") } });

  let stop: Error | undefined;
  let err = "";
  let result: any;
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(cliPath(), args, { cwd: os.tmpdir(), env, windowsHide: true });
      const started = Date.now();
      const watch = setInterval(() => {
        if (!stillMine()) stop = httpErr(409, "This run was cancelled");
        else if (paused()) stop = new WaitError("paused", "Agents are paused");
        else if (Date.now() - started > runMsOf(job)) stop = httpErr(504, `One step took more than ${Math.round(runMsOf(job) / 60_000)} minutes, so Studio stopped it`);
        if (stop) child.kill("SIGKILL");
      }, 5_000);
      let buf = "";
      child.stdout.setEncoding("utf8").on("data", (d: string) => {
        const lines = (buf += d).split("\n");
        buf = lines.pop()!;
        for (const l of lines) {
          if (!l.includes('"result"') && !l.includes('"tool_use_result"')) continue;
          try {
            const x = JSON.parse(l);
            if (x.type === "result") result = x;
            const found = x.tool_use_result?.results; // only web search has these
            if (Array.isArray(found) && found.some((r) => r?.content?.length)) job.onSearch?.();
          } catch {
            /* not an event */
          }
        }
      });
      child.stderr.on("data", (d) => (err = (err + d).slice(-500)));
      child.stdin.on("error", () => {}); // it exited before reading; close reports why
      child.on("error", (e: any) => {
        clearInterval(watch);
        settle(hold, 0);
        reject(httpErr(500, e?.code === "ENOENT" ? "Claude Code isn't installed on this server" : String(e?.message ?? e)));
      });
      child.on("close", () => (clearInterval(watch), resolve()));
      child.stdin.end(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
    });
  } finally {
    server.close();
    // without a result we don't know what was used, so the whole hold stays counted
    if (typeof result?.total_cost_usd === "number") settle(hold, result.total_cost_usd);
    else settleUnknown(hold); // stopped without a result: counted as a usual run of its kind
    run.costUsd = runCost(run.id);
    const u = result?.usage ?? {};
    run.inputTokens += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    run.outputTokens += u.output_tokens ?? 0;
  }
  if (stop) throw stop;
  if (result && !result.is_error) noteClaudeOk("call", "subscription"); // the badge in the header: Claude answered
  if (done) return done.work;
  const said = String(result?.result ?? err).slice(0, 300);
  if (result?.subtype === "error_max_budget_usd") throw httpErr(502, "The agent used its allowance for one run without finishing");
  if (result?.is_error || !result) {
    if (result?.api_error_status === 429 || /\b(usage|session|weekly|rate) limit|hit your .*limit/i.test(said)) {
      const until = resetsAt(said);
      noteLimit(until);
      throw new WaitError("usage", "Your Claude subscription has reached its usage limit", until);
    }
    if (result?.api_error_status === 401 || /authenticat|invalid.*token|log ?in/i.test(said)) throw httpErr(401, "Claude didn't accept the subscription token. Run `claude setup-token` and save the new one in Settings");
    throw Object.assign(httpErr(502, `Claude Code stopped: ${said || "no answer"}`), { temporary: true });
  }
  throw httpErr(502, refused ? `The work didn't pass its checks: ${refused}` : "The agent finished without handing in its work");
}
