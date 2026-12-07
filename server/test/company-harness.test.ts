// The company agents in Claude Code: which tools they get, refused work, cost, usage limits and cancelling.
// The CLI is a stand-in that talks to the run's real tool server. To try the real CLI against a stand-in API as well:
//   REAL_CLAUDE=/path/to/claude npx tsx --test test/company-harness.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "harness-test-"));
process.env.DATA_DIR = DIR;
process.env.CLAUDE_CODE_OAUTH_TOKEN = "test-token";
process.env.SMTP_PASS = "test-secret";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
const cli = path.join(DIR, "claude");
fs.writeFileSync(
  cli,
  `#!${process.execPath}
const a = process.argv, arg = (k) => a[a.indexOf(k) + 1];
let raw = ""; for await (const d of process.stdin) raw += d;
const prompt = JSON.parse(raw).message.content[0].text;
const url = JSON.parse(arg("--mcp-config")).mcpServers.studio.url;
const rpc = async (method, params) => (await (await fetch(url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
const out = (x) => console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, total_cost_usd: 0.25, usage: { input_tokens: 10, output_tokens: 5 }, ...x }));
if (prompt === "limit") out({ is_error: true, result: "You've hit your session limit", total_cost_usd: 0 });
else if (prompt === "lazy") out({ result: "All done" });
else if (prompt === "hang") setInterval(() => {}, 1000);
else {
  const searched = (results) => console.log(JSON.stringify({ type: "user", tool_use_result: results })); // as Claude Code 2.1.336 prints it
  if (prompt === "search fails") searched("Error: API Error: 400");
  if (prompt === "search works") searched({ query: "x", results: [{ tool_use_id: "s1", content: [{ title: "T", url: "https://example.com/a" }] }], searchCount: 1 });
  const tools = (await rpc("tools/list")).tools.map((t) => t.name);
  const bad = await rpc("tools/call", { name: "save_work", arguments: { document: 5 } });
  const page = await rpc("tools/call", { name: "read_page", arguments: { url: "https://127.0.0.1/" } });
  await rpc("tools/call", { name: "save_work", arguments: { document: JSON.stringify({ tools, bad, page, builtIn: arg("--tools"), allowed: arg("--allowedTools"), env: Object.keys(process.env) }) } });
  out({ result: "ok" });
}
`,
  { mode: 0o755 },
);
fs.writeFileSync(path.join(DIR, "package.json"), '{"type":"module"}');
process.env.CLAUDE_CLI = cli;

const { runAgent } = await import("../src/company/agent.ts");
const S = await import("../src/company/store.ts");
const { mismatch } = await import("../src/company/harness.ts");
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const schema = { type: "object", properties: { document: { type: "string" } }, required: ["document"], additionalProperties: false };
const newRun = (id: string) => ({ id, taskId: "t", role: "researcher", status: "running", model: "", startedAt: "", inputTokens: 0, outputTokens: 0, costUsd: 0 }) as any;
const go = (prompt: string, run = newRun(prompt), mine = () => true) => runAgent<any>(run, { system: "Test", prompt, web: { searches: 1, fetches: 1 }, schema, check: (w) => w }, mine);

test("an agent gets web search and Studio's tools only, is told what's wrong, and its cost counts", async () => {
  const run = newRun("r1");
  const r = JSON.parse((await go("work", run)).document);
  assert.deepEqual(r.tools, ["save_work", "search_news", "trending_news", "read_page"]);
  assert.equal(r.builtIn, "WebSearch");
  assert.equal(r.allowed, "mcp__studio__save_work,mcp__studio__search_news,mcp__studio__trending_news,mcp__studio__read_page,WebSearch");
  assert.match(r.bad.content[0].text, /Not accepted: work.document must be text/);
  assert.match(r.page.content[0].text, /isn't on the public internet/);
  assert.ok(!r.env.includes("SMTP_PASS"), "server secrets stay out of the agent's process");
  assert.equal(run.costUsd, 0.25);
  assert.equal(S.spentOn(), 0.25);
});

test("a web search counts only when it returns results", async () => {
  let n = 0;
  const search = (prompt: string) => runAgent<any>(newRun(prompt), { system: "Test", prompt, web: { searches: 1, fetches: 1 }, onSearch: () => void n++, schema, check: (w) => w }, () => true);
  await search("search fails");
  assert.equal(n, 0);
  await search("search works");
  assert.equal(n, 1);
});

test("a used-up subscription waits instead of failing; no work handed in is a failure", async () => {
  await assert.rejects(go("limit"), (e: any) => e instanceof S.WaitError && e.reason === "usage");
  await assert.rejects(go("lazy"), /without handing in/);
});

test("a cancelled run is stopped", async () => {
  let n = 0;
  await assert.rejects(go("hang", newRun("hang"), () => n++ < 1), /cancelled/);
});

test("work is checked against the schema", () => {
  const s = { type: "object", properties: { posts: { type: "array", items: { type: "object", properties: { v: { type: "string", enum: ["a"] } }, required: ["v"] } } }, required: ["posts"] };
  assert.equal(mismatch(s, { posts: [{ v: "a" }] }), undefined);
  assert.match(mismatch(s, { posts: [{ v: "b" }] })!, /posts\[0\]\.v must be one of: a/);
  assert.match(mismatch(s, { posts: [{}] })!, /v is missing/);
  assert.match(mismatch(s, { posts: [], x: 1 })!, /x isn't a known field/);
  assert.equal(mismatch({ type: "integer" }, 3), undefined);
  assert.match(mismatch({ type: "integer" }, "3")!, /must be a whole number/);
});

test("the real Claude Code CLI finds the tools and hands in work", { skip: !process.env.REAL_CLAUDE }, async () => {
  const seen: any[] = [];
  const api = http.createServer(async (req, res) => {
    let raw = "";
    for await (const d of req) raw += d;
    if (!req.url!.startsWith("/v1/messages") || req.url!.includes("count_tokens")) return void res.writeHead(404).end("{}");
    const b = JSON.parse(raw);
    seen.push({ tools: (b.tools ?? []).map((t: any) => t.name), auth: req.headers.authorization, images: JSON.stringify(b.messages).includes('"image"') });
    const last = JSON.stringify(b.messages);
    const use = !last.includes("Accepted") && b.tools?.some((t: any) => t.name === "mcp__studio__save_work");
    const bad = use && !last.includes("Not accepted");
    const block = use ? { type: "tool_use", id: `toolu_${seen.length}`, name: "mcp__studio__save_work", input: {} } : { type: "text", text: "" };
    const delta = use ? { type: "input_json_delta", partial_json: JSON.stringify(bad ? { document: "short" } : { document: "long enough" }) } : { type: "text_delta", text: "Done" };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (type: string, x: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
    send("message_start", { message: { id: `msg_${seen.length}`, type: "message", role: "assistant", model: b.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
    send("content_block_start", { index: 0, content_block: block });
    send("content_block_delta", { index: 0, delta });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: use ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
    send("message_stop", {});
    res.end();
  });
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  process.env.CLAUDE_CLI = process.env.REAL_CLAUDE;
  const run = newRun("real");
  const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
  try {
    const w = await runAgent<any>(run, { system: "Test", prompt: "Write it", images: [{ label: "Photo", jpeg }], web: { searches: 1, fetches: 1 }, schema, check: (x) => { if (x.document.length < 8) throw new Error("too short"); return x; } }, () => true);
    assert.equal(w.document, "long enough");
    assert.ok(run.costUsd > 0 && seen.some((s) => s.auth === "Bearer test-token" && s.images));
    assert.deepEqual([...seen.find((s) => s.tools.length).tools].sort(), ["WebSearch", "mcp__studio__read_page", "mcp__studio__save_work", "mcp__studio__search_news", "mcp__studio__trending_news"]);
  } finally {
    api.close();
    api.closeAllConnections();
  }
});

test("a used-up subscription's message says when it resets", () => {
  const now = Date.parse("2026-12-07T09:26:00Z");
  assert.equal(S.resetsAt("You've hit your limit · resets 1pm (UTC)", now), Date.parse("2026-12-07T13:00:00Z"));
  assert.equal(S.resetsAt("resets 3:30am (Asia/Karachi)", now), Date.parse("2026-12-07T22:30:00Z")); // tomorrow 03:30 in Karachi
  assert.equal(S.resetsAt("resets 9am (UTC)", now), Date.parse("2026-12-08T09:00:00Z")); // already past today
  assert.equal(S.resetsAt("Your Claude subscription has reached its usage limit", now), undefined);
  assert.equal(S.resetsAt("resets 1pm (Not/AZone)", now), undefined);
});

test("a run past its own time limit is stopped with the reason", async () => {
  const started = Date.now();
  await assert.rejects(runAgent<any>(newRun("slow"), { system: "Test", prompt: "hang", schema, check: (w) => w, runMs: 1_000 }, () => true), (e: any) => e.status === 504 && /^One step took more than \d+ minutes, so Studio stopped it$/.test(e.message));
  assert.ok(Date.now() - started < 15_000);
  // it said nothing about what it used: it counts as a usual run of its kind (the earlier ones here cost $0 to $0.25), not the whole $1 hold
  assert.ok(S.runCost("slow") > 0 && S.runCost("slow") < 0.3, `counted ${S.runCost("slow")}`);
});
