// Ideas for Studio: what the owner may do, what the developer job may do, and what the records give away. Made-up test data.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-ideas-test-"));
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST"]) delete process.env[k];
const db = await import("../src/db.ts");
const I = await import("../src/company/ideas.ts");
const R = await import("../src/company/daily-report.ts");
const s = await import("../src/company/store.ts");
const { registerCompanyRoutes } = await import("../src/company/routes.ts");
const express = (await import("express")).default;
let http: any;
let base = "";
before(async () => {
  const app = express();
  app.use(express.json());
  registerCompanyRoutes(app);
  app.use((e: any, _q: any, res: any, _n: any) => void res.status(e.status ?? 500).json({ error: e.message }));
  await new Promise<void>((r) => (http = app.listen(0, "127.0.0.1", () => r())));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api/company`;
});
after(() => {
  http.close();
  setTimeout(() => process.exit(), 100).unref();
});
const call = async (method: string, p: string, body?: unknown, actor = "dashboard") => {
  const r = await fetch(base + p, { method, headers: { "Content-Type": "application/json", "x-actor": actor }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
};
const job = (method: string, p: string, body?: unknown) => call(method, p, body, "claude-mcp");
const A = "a".repeat(40), B = "b".repeat(40);
const ready = (id: string, commit = A) => job("POST", "/ideas/report", { id, status: "ready", summary: "Test data: a new button", branch: "idea-one", commit, tested: "Test data: unit tests" });
const pending = async () => (await call("GET", "/approvals")).body.filter((x: any) => x.source === "idea");

test("only the owner adds, edits, orders and deletes ideas", async () => {
  assert.equal((await job("POST", "/ideas", { text: "Sample" })).status, 403);
  for (const text of ["Sample idea one", "Sample idea two", "Sample idea three"]) assert.equal((await call("POST", "/ideas", { text })).status, 201);
  const [a, b, c] = I.ideas();
  for (const [m, p, body] of [["PATCH", `/ideas/${a.id}`, { text: "x" }], ["PATCH", `/ideas/${a.id}`, { live: true }], ["PUT", "/ideas/order", { ids: [] }], ["DELETE", `/ideas/${a.id}`, undefined]] as const) assert.equal((await job(m, p, body)).status, 403);
  await call("PUT", "/ideas/order", { ids: [b.id, a.id, c.id] });
  await call("DELETE", `/ideas/${c.id}`);
  assert.deepEqual(I.ideas().map((i) => i.text), ["Sample idea two", "Sample idea one"]);
});

test("the job takes the top idea, asks, and gets the owner's answer", async () => {
  const { idea } = (await job("POST", "/ideas/next")).body;
  assert.deepEqual([idea.text, idea.status], ["Sample idea two", "building"]);
  assert.equal((await call("PATCH", `/ideas/${idea.id}`, { text: "Changed" })).status, 409);
  await job("POST", "/ideas/report", { id: idea.id, status: "building", summary: "Started", question: "Which colour?" });
  assert.equal(I.takeIdea(Date.now() + 86400_000)!.text, "Sample idea one"); // the one with a question waits
  await call("PATCH", `/ideas/${idea.id}`, { answer: "Blue" });
  const again = (await job("POST", "/ideas/next")).body.idea;
  assert.equal(again.id, idea.id);
  assert.match(again.notes[0], /Which colour\?\nOwner's answer: Blue/);
  assert.equal((await job("POST", "/ideas/next")).body.idea, null);
  assert.equal(I.takeIdea(Date.now() + 7 * 3600_000)!.status, "building"); // a job that died: taken over
});

test("make it live covers one commit, deploys nothing, and can't be said by the job", async () => {
  const i = I.ideas()[0];
  assert.match((await job("POST", "/ideas/report", { id: i.id, status: "ready", summary: "x", branch: "b", commit: "abc1234", tested: "x" })).body.error, /40-character/);
  assert.match((await job("POST", "/ideas/report", { id: i.id, status: "live", summary: "x" })).body.error, /Status must be/);
  await ready(i.id);
  let [p] = await pending();
  assert.match(p.text, new RegExp(`Branch: idea-one\nCommit: ${A}`));
  assert.equal((await job("POST", `/approvals/idea/${i.id}/approve`, { contentHash: p.contentHash })).status, 403);
  assert.equal((await job("POST", `/approvals/idea/${i.id}/reject`, { note: "x" })).status, 403);
  await ready(i.id, B);
  assert.equal((await call("POST", `/approvals/idea/${i.id}/approve`, { contentHash: p.contentHash })).status, 409); // an older version
  [p] = await pending();
  assert.equal((await call("POST", `/approvals/idea/${i.id}/approve`, { contentHash: p.contentHash })).status, 200);
  assert.deepEqual([I.ideas()[0].status, I.ideas()[0].approved!.commit, (await pending()).length], ["review", B, 0]);
  await ready(i.id, B); // the same commit again keeps the yes
  assert.ok(I.ideas()[0].approved);
  await job("POST", "/ideas/report", { id: i.id, status: "ready", summary: "x", branch: "idea-one", commit: A, tested: "x", approved: { commit: A } });
  assert.equal(I.ideas()[0].approved, undefined);
  assert.equal((await call("PATCH", `/ideas/${i.id}`, { live: true })).status, 409);
  [p] = await pending();
  await call("POST", `/approvals/idea/${i.id}/approve`, { contentHash: p.contentHash });
  assert.equal((await call("PATCH", `/ideas/${i.id}`, { live: true })).status, 200);
  assert.equal((await ready(i.id)).status, 409);
});

test("ask for changes sends it back with the note; the job may add its own improvement; the daily email lists both", async () => {
  const i = I.ideas()[1];
  I.reportIdea({ id: i.id, status: "ready", summary: "x", branch: "idea-two", commit: A, tested: "x" });
  assert.equal((await call("POST", `/approvals/idea/${i.id}/reject`, {})).status, 400);
  await call("POST", `/approvals/idea/${i.id}/reject`, { note: "Bigger text please" });
  assert.match(I.takeIdea()!.notes![0], /Bigger text please/);
  await job("POST", "/ideas/report", { title: "Sample improvement", status: "ready", summary: "x", branch: "own-one", commit: B, tested: "x" });
  assert.equal(I.ideas().at(-1)!.own, true);
  const r = R.renderReport(await R.gatherReport("2020-01-01", new Date(Date.now() + 1000)));
  assert.match(r.text, /^Aapki approval chahiye\n- Sample improvement \(Live karna\)/);
  assert.match(r.text, /Studio ke ideas ban gaye: 3/);
});

test("improvements give counts and fixed error types, never text from a record", async () => {
  const at = new Date().toISOString();
  const run = (id: string, error: string) => s.saveRun({ id, taskId: "t", role: "copywriter", status: "failed", model: "", startedAt: at, inputTokens: 0, outputTokens: 0, costUsd: 0, error });
  run("1", "HTTP 403 for jane@private.example");
  run("2", "HTTP 403 for other@private.example");
  s.say(undefined, "Outreach", "The email to Private Business may not have gone out: timeout", "failed");
  s.say(undefined, "Private Person", "Private words", "failed");
  db.db.prepare("INSERT INTO company_leads(id, state, data) VALUES('l', 'drafted', ?)").run(JSON.stringify({ heldAt: at, warning: "Private Business has no page (HTTP 404)" }));
  const r = (await job("GET", "/improvements")).body;
  assert.deepEqual(r.problems[0], { where: "Agent run: copywriter", type: "not allowed, HTTP 403", count: 2 });
  assert.ok(r.problems.some((p: any) => p.where === "Outreach email held for the owner" && p.type === "not found, HTTP 404"));
  assert.ok(!/private|jane/i.test(JSON.stringify(r)));
});

test("a post the reviewer held back is counted once, not again as a logged failure", async () => {
  s.say("t", "Reviewer", "Held back after 2 fixes: Test hook about Facebook: test notes", "failed");
  s.say("t", "Reviewer", "Couldn't finish: test reason", "failed");
  const r = (await job("GET", "/improvements")).body;
  const reviewer = r.problems.filter((p: any) => p.where === "Logged failure: Reviewer");
  assert.deepEqual(reviewer, [{ where: "Logged failure: Reviewer", type: "other error", count: 1 }]);
});

test("an outreach email held for the owner says why, from Studio's own reasons, never the email's words", async () => {
  const at = new Date().toISOString();
  const held = (id: string, warning: string) => db.db.prepare("INSERT INTO company_leads(id, state, data) VALUES(?, 'drafted', ?)").run(id, JSON.stringify({ heldAt: at, warning }));
  held("h1", "Not sent automatically. It's going to a bank or fintech, so you check it yourself");
  held("h2", "Not sent automatically. “Your Facebook page has 40 reviews” isn't on their website");
  held("h3", "Not sent automatically. It reads as if a machine wrote it: test tell about Facebook");
  held("h4", "Not sent automatically. Their website couldn't be checked: test reason");
  held("h5", "Automatic sending was interrupted");
  held("h6", "Your signature, address or mailbox changed after you approved this. Read it and approve again");
  const types = (await job("GET", "/improvements")).body.problems.filter((p: any) => p.where === "Outreach email held for the owner").map((p: any) => p.type);
  for (const t of ["bank or fintech, the owner checks it", "a claim failed the fact check", "reads as machine-written", "their website couldn't be read", "sending stopped before it went", "changed after approval"]) assert.ok(types.includes(t), t);
  assert.ok(!types.includes("other error"));
  assert.ok(!types.some((t: string) => /facebook/i.test(t))); // a word inside the email is not the reason
  assert.equal(I.heldType("Private Business has no page (HTTP 404)"), "not found, HTTP 404"); // anything else: as before
  db.db.prepare("DELETE FROM company_leads WHERE id IN ('h1', 'h2', 'h3', 'h4', 'h5', 'h6')").run();
});

test("a held email the owner already acted on keeps its reason, not \"other error\"", async () => {
  const at = new Date().toISOString();
  const lead = (id: string, x: object) => db.db.prepare("INSERT INTO company_leads(id, state, data) VALUES(?, 'sent', ?)").run(id, JSON.stringify({ heldAt: at, ...x }));
  lead("k1", { heldWhy: "Not sent automatically. It's going to a bank or fintech, so you check it yourself" }); // approved and sent: warning cleared
  lead("k2", {}); // held before the reason was kept
  const types = (await job("GET", "/improvements")).body.problems.filter((p: any) => p.where === "Outreach email held for the owner").map((p: any) => p.type);
  assert.ok(types.includes("bank or fintech, the owner checks it"));
  assert.ok(types.includes("reason not kept, the owner already acted on it"));
  assert.ok(!types.includes("other error"));
  db.db.prepare("DELETE FROM company_leads WHERE id IN ('k1', 'k2')").run();
});

test("every reason Studio holds an email for has its own label, not \"other error\"", () => {
  const reasons = [
    "Not sent automatically. For UK Manual Review and Send", // a follow-up: no full stop
    "Not sent automatically. For UK Manual Review and Send. Test reason",
    "Not sent automatically. The website doesn't mention this business's name",
    "Their office hours ended",
    "Not sent automatically. You sent the first email yourself, so the follow-up waits for you too",
    "You're rewriting it with a note",
    "Rewritten with your note. Read it, then send, edit or skip it.",
    "Not confirmed yet as an active company on the UK register",
    "No email address", "Asked not to be emailed", "Already bought from you",
    "Automatic sending was interrupted", "Studio couldn't check your mailbox for an answer",
  ];
  for (const r of reasons) assert.ok(!/other error/.test(I.heldType(r)), r);
  assert.equal(I.heldType("Not sent automatically. For UK Manual Review and Send"), "UK register didn't confirm it, the owner sends it");
  assert.equal(I.heldType("Their office hours ended"), "sending stopped before it went");
  assert.equal(I.heldType("Something unknown happened"), "other error"); // anything else: as before
});

test("an idea shows how to check it, and goes live once Studio runs its commit", async () => {
  const C = "c".repeat(40);
  const { idea } = (await call("POST", "/ideas", { text: "Sample idea four" })).body ?? {};
  const i = idea ?? I.ideas().find((x) => x.text === "Sample idea four")!;
  const send = (link: string) => job("POST", "/ideas/report", { id: i.id, status: "ready", summary: "Test data", branch: "idea-four", commit: C, tested: "Test data", check: "Open Outreach and look at the top box.", link });
  I.takeIdea(); // other ideas may be first; take until this one is building
  while (I.ideas().find((x) => x.id === i.id)!.status === "new") I.takeIdea();
  for (const bad of ["https://example.com", "//example.com", "javascript:alert(1)"]) assert.equal((await send(bad)).status, 400);
  assert.equal((await send("/company/outreach")).status, 200);
  assert.deepEqual([I.ideas().find((x) => x.id === i.id)!.check, I.ideas().find((x) => x.id === i.id)!.link], ["Open Outreach and look at the top box.", "/company/outreach"]);
  delete process.env.STUDIO_COMMIT;
  await I.liveTick();
  assert.equal(I.ideas().find((x) => x.id === i.id)!.status, "review"); // the running commit isn't known
  process.env.STUDIO_COMMIT = C;
  await I.liveTick(Date.now() + 3600_000);
  const now = I.ideas().find((x) => x.id === i.id)!;
  assert.equal(now.status, "live");
  assert.ok(now.liveAt);
  delete process.env.STUDIO_COMMIT;
});
