// Whether Studio's own Claude (the subscription token or the API key on this server) works right now, and when a usage
// limit resets. Only what Claude itself said is stored: the state comes from real calls (llm.ts, the company agents
// through noteLimit, and the owner's "Test now" check), the reset time from the limit message or the API's rate-limit
// headers. When Claude didn't say when it resets, the reset time stays unknown.
import Anthropic from "@anthropic-ai/sdk";
import { spawn } from "node:child_process";
import os from "node:os";
import * as db from "./db.ts";
import { anthropicKey, secrets } from "./db.ts";
import { resetsAt } from "./company/store.ts";

export interface ClaudeStatus {
  state: "ok" | "limited" | "error" | "unknown";
  mode?: "subscription" | "api";
  checkedAt?: string; // when Claude last answered or refused
  how?: "test" | "call"; // the owner's test, or ordinary work
  resetAt?: string; // when the limit resets, only if Claude said
  detail?: string; // Claude's own words, shortened
  remaining?: { requests?: number; tokens?: number }; // from API rate-limit headers, when there are any
  lastTestAt?: string;
  hint?: string; // what to do, when Claude refused the token
}
/** Claude refused the token itself (revoked, expired or wrong), not a limit or an outage. */
export const tokenRefused = (said = "") => /OAuth token (?:revoked|has expired)|Failed to authenticate|invalid x-api-key|authentication_error|Invalid bearer token/i.test(said);

const KEY = "claudeStatus";
const read = (): ClaudeStatus | undefined => {
  try {
    return JSON.parse(db.getSetting(KEY) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
};
const save = (s: ClaudeStatus) => db.setSetting(KEY, JSON.stringify(s));

/** A limit or rate-limit message, as the CLI or the API words it. */
export const isLimitMessage = (said: string) => /\b(usage|session|weekly|rate) limit|hit your .*limit|\b429\b|rate_limit_error/i.test(said);

export function noteClaudeOk(how: ClaudeStatus["how"], mode?: ClaudeStatus["mode"], remaining?: ClaudeStatus["remaining"]) {
  const prev = read();
  save({ state: "ok", mode, checkedAt: new Date().toISOString(), how, remaining, lastTestAt: prev?.lastTestAt });
}
export function noteClaudeLimited(said: string, how: ClaudeStatus["how"], mode?: ClaudeStatus["mode"], until?: number) {
  const prev = read();
  const at = until ?? resetsAt(said);
  save({ state: "limited", mode, checkedAt: new Date().toISOString(), how, resetAt: at ? new Date(at).toISOString() : undefined, detail: said.slice(0, 200), lastTestAt: prev?.lastTestAt });
}
export function noteClaudeError(said: string, how: ClaudeStatus["how"], mode?: ClaudeStatus["mode"]) {
  const prev = read();
  save({ state: "error", mode, checkedAt: new Date().toISOString(), how, detail: said.slice(0, 200), lastTestAt: prev?.lastTestAt });
}

/** The latest state, also counting a limit the company agents reported (setting "claudeLimit", see company/store.ts). */
export function claudeStatus(): ClaudeStatus {
  let s: ClaudeStatus = read() ?? { state: "unknown" };
  try {
    const l = JSON.parse(db.getSetting("claudeLimit") ?? "null");
    if (l?.hitAt && (!s.checkedAt || Date.parse(l.hitAt) > Date.parse(s.checkedAt)))
      s = { ...s, state: "limited", checkedAt: l.hitAt, how: "call", resetAt: l.until, detail: "Your Claude subscription has reached its usage limit", remaining: undefined };
  } catch {}
  if (s.state === "error" && tokenRefused(s.detail))
    s = { ...s, hint: s.mode === "api" ? "Claude refused the API key. Put a working key in Settings → Studio → AI." : "Claude refused the subscription token. Run claude setup-token and paste the new token in Settings → Studio → AI." };
  return s;
}

// ---- the owner's "Test now" ----
const TEST_EVERY_MS = 60_000;
/** Cheapest model for the one-word test. The CLI takes the alias; the API needs a model id. */
const TEST_MODEL_CLI = "haiku";
const TEST_MODEL_API = "claude-haiku-5-5";

function cliPath() {
  return db.getSetting("claudeCliPath") || process.env.CLAUDE_CLI || (process.platform === "win32" ? "claude.exe" : "claude");
}
function headerNum(h: Headers, name: string): number | undefined {
  const v = h.get(name);
  return v === null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v);
}
/** Earliest reset the API reported in its anthropic-ratelimit-*-reset headers (RFC 3339), or retry-after seconds. */
export function resetFromHeaders(h: Headers): number | undefined {
  const times = ["requests", "tokens", "input-tokens", "output-tokens"]
    .map((k) => Date.parse(h.get(`anthropic-ratelimit-${k}-reset`) ?? ""))
    .filter((t) => Number.isFinite(t) && t > Date.now());
  const ra = headerNum(h, "retry-after");
  if (ra !== undefined) times.push(Date.now() + ra * 1000);
  return times.length ? Math.min(...times) : undefined;
}

/** One tiny real call on this server's Claude, at most once a minute. Updates and returns the status. */
export async function testClaude(mode: "subscription" | "api" | undefined): Promise<ClaudeStatus> {
  const prev = read();
  const last = prev?.lastTestAt ? Date.parse(prev.lastTestAt) : 0;
  if (Date.now() - last < TEST_EVERY_MS) {
    const wait = Math.ceil((TEST_EVERY_MS - (Date.now() - last)) / 1000);
    throw Object.assign(new Error(`Claude was tested less than a minute ago. Try again in ${wait} seconds.`), { status: 429 });
  }
  if (!mode) throw Object.assign(new Error("No Claude subscription or API key is set up on this server"), { status: 409 });
  save({ ...(prev ?? { state: "unknown" }), lastTestAt: new Date().toISOString() });
  if (mode === "api") await testApi();
  else await testCli();
  const s = read()!;
  save({ ...s, lastTestAt: new Date().toISOString() });
  return claudeStatus();
}

async function testApi() {
  const key = anthropicKey();
  if (!key) return noteClaudeError("No Anthropic API key is set up", "test", "api");
  try {
    const { response } = await new Anthropic({ apiKey: key }).messages
      .create({ model: TEST_MODEL_API, max_tokens: 1, messages: [{ role: "user", content: "Hi" }] })
      .withResponse();
    const h = response.headers;
    noteClaudeOk("test", "api", { requests: headerNum(h, "anthropic-ratelimit-requests-remaining"), tokens: headerNum(h, "anthropic-ratelimit-tokens-remaining") });
  } catch (e: any) {
    const said = String(e?.message ?? e);
    if (e?.status === 429 || isLimitMessage(said)) noteClaudeLimited(said, "test", "api", e?.headers ? resetFromHeaders(e.headers) : undefined);
    else noteClaudeError(said, "test", "api");
  }
}

function testCli(): Promise<void> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: secrets.claudeOauth() };
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    for (const k of Object.keys(env)) if (/^(STUDIO_|CLOUD_WORKER_TOKEN$|SOCIAL_MCP_TOKEN$)/.test(k)) delete env[k];
    // the CLI has no max_tokens flag: a one-word prompt on the cheapest model keeps the reply to a word or two
    const args = ["-p", "--output-format", "json", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--setting-sources", "", "--model", TEST_MODEL_CLI];
    let out = "";
    let err = "";
    let child;
    try {
      child = spawn(cliPath(), args, { cwd: os.tmpdir(), env, windowsHide: true });
    } catch (e: any) {
      noteClaudeError(String(e?.message ?? e), "test", "subscription");
      return resolve();
    }
    const timer = setTimeout(() => child.kill(), 60_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    let failed = false;
    child.on("error", (e: any) => {
      failed = true; // "close" may still follow: keep this message, not a generic one
      clearTimeout(timer);
      noteClaudeError(e?.code === "ENOENT" ? "Claude Code isn't installed on this server" : String(e?.message ?? e), "test", "subscription");
      resolve();
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (failed) return;
      let r: any;
      try {
        r = JSON.parse(out.trim().split("\n").pop() || "{}");
      } catch {
        noteClaudeError(`Claude Code gave no answer: ${(err || out || "timed out").slice(0, 160)}`, "test", "subscription");
        return resolve();
      }
      const said = String(r.result ?? r.subtype ?? (err || out) ?? "").slice(0, 300);
      if (!r.is_error && r.subtype === "success") noteClaudeOk("test", "subscription");
      else if (r.api_error_status === 429 || isLimitMessage(said)) noteClaudeLimited(said, "test", "subscription");
      else noteClaudeError(said || "Claude Code gave no answer", "test", "subscription");
      resolve();
    });
    child.stdin.end("Reply with the single word OK.");
  });
}
