// Company portal: one brand from brief to scheduled posts with every hand-over, the owner's approval tied to the exact
// version, spending limit, pause, failures, approval emails, the private import and GitHub clone history.
// The Claude API is a local stand-in; GitHub and email are stubbed. Nothing real is called.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { startStandIn, type StandIn } from "./standin-api.ts";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "company-test-"));
process.env.DATA_DIR = DATA;
process.env.ANTHROPIC_API_KEY = "test-key";
const api: StandIn = await startStandIn();
process.env.ANTHROPIC_BASE_URL = api.url;
for (const k of ["CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST", "MAIL_FROM", "GITHUB_TRAFFIC_TOKEN"]) delete process.env[k];

const db = await import("../src/db.ts");
const S = await import("../src/company/store.ts");
const Q = await import("../src/company/queue.ts");
const A = await import("../src/approvals.ts");
const G = await import("../src/company/guard.ts");
const C = await import("../src/github-clones.ts");
const I = await import("../src/company/import.ts");
const ig = await import("../src/instagram.ts");
const { registerCompanyRoutes } = await import("../src/company/routes.ts");
const express = (await import("express")).default;

const realFetch = globalThis.fetch;
const mails: any[] = [];
let github: any = { status: 200, body: {} };
let base = "";
let server: any;
const at = new Date().toISOString();
db.saveBrand({ id: "b1", name: "Sample Brand", website: "https://example.test", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at, brain: { colors: { primary: "#0f5c4d", secondary: "#e9b44c", accent: "#e9b44c", background: "#ffffff", text: "#111111" } } } as any);
db.setSetting("timezone", "UTC");

before(async () => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const u = new URL(String(input?.url ?? input));
    if (u.hostname === "127.0.0.1") return realFetch(input, init);
    if (u.hostname === "api.resend.com") return mails.push(JSON.parse(init.body)), new Response('{"id":"m1"}');
    if (u.hostname === "api.github.com") return new Response(JSON.stringify(github.body), { status: github.status });
    throw new Error(`Unexpected call to ${u.hostname}`);
  }) as typeof fetch;
  const app = express();
  app.use(express.json());
  registerCompanyRoutes(app);
  app.use((e: any, _q: any, res: any, _n: any) => void res.status(e.status ?? 500).json({ error: e.message }));
  await new Promise<void>((r) => (server = app.listen(0, "127.0.0.1", () => r())));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/company`;
  Q.startCompany();
});
after(() => {
  globalThis.fetch = realFetch;
  server.close();
  api.close();
  setTimeout(() => process.exit(), 200).unref();
});
const call = async (method: string, p: string, body?: unknown, dashboard = true) => {
  const r = await realFetch(base + p, { method, headers: { "Content-Type": "application/json", ...(dashboard ? { "x-actor": "dashboard" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
};
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 1200; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${what}: ${JSON.stringify(S.listTasks().map((t) => [t.title, t.status, t.nextStep]))}`);
};

test("one brand end to end: brief, research, plan approval, copy, design, review with a fix, post approvals", async () => {
  const made = await call("POST", "/tasks", { title: "Sample month of posts", brandId: "b1", team: true, postCount: 3 });
  assert.equal(made.status, 201);
  const id = made.body.id;
  assert.equal(made.body.status, "waiting");
  assert.match(made.body.nextStep, /Add the brief/);
  assert.equal(api.requests.length, 0, "no brief: nothing runs and nothing is spent");

  assert.equal((await call("PUT", "/briefs/b1", { text: "TEST DATA. Sample Brand sells sample goods to sample customers in English." })).status, 200);
  await until(() => S.getTask(id).nextStep === "Approve the strategy and calendar", "plan ready");
  assert.equal(S.getTask(id).posts!.length, 3);
  assert.equal(api.requests.length, 2);

  let items = (await call("GET", "/approvals")).body;
  assert.deepEqual(items.map((i: any) => [i.source, i.kind]), [["plan", "plan"]]);
  assert.match(items[0].text, /Plan the week in ten minutes/);
  assert.equal((await call("POST", `/approvals/plan/${id}/approve`, { contentHash: "old" })).status, 409);
  assert.equal((await call("POST", `/approvals/plan/${id}/approve`, { contentHash: items[0].contentHash }, false)).status, 403, "only the dashboard approves");
  assert.equal((await call("POST", `/approvals/plan/${id}/approve`, { contentHash: items[0].contentHash })).status, 200);

  await until(() => S.getTask(id).nextStep === "Approve 3 posts", "posts ready");
  assert.deepEqual(S.listRuns(id).map((r) => r.role).reverse(), ["researcher", "strategist", "copywriter", "designer", "reviewer", "copywriter", "designer", "reviewer"]);
  assert.ok(S.listRuns(id).every((r) => r.status === "done" && r.costUsd > 0));
  assert.match(S.events(id).map((e) => e.text).join("\n"), /Now with the Designer/);

  items = (await call("GET", "/approvals")).body;
  assert.equal(items.length, 3);
  const post = db.getPost(items[0].id)!;
  assert.equal(post.status, "ready");
  assert.equal(post.scheduledAt, items[0].when);
  assert.ok(fs.statSync((db.getAsset(S.getTask(id).posts![0].design!.assetId))!.path).size > 10_000);

  // an edit after opening makes the old approval worthless
  db.updatePost(post.id, (x) => void (x.caption += " Changed."));
  assert.equal((await call("POST", `/approvals/post/${post.id}/approve`, { contentHash: items[0].contentHash })).status, 409);
  items = (await call("GET", "/approvals")).body;
  assert.equal((await call("POST", `/approvals/post/${post.id}/approve`, { contentHash: items[0].contentHash })).status, 200);
  assert.equal(db.getPost(post.id)!.status, "approved");

  // sent back with a note: rewritten, redrawn, reviewed again, and waiting as a new post
  assert.equal((await call("POST", `/approvals/post/${items[1].id}/reject`, { note: "Make it friendlier" })).status, 200);
  await until(() => S.getTask(id).nextStep === "Approve 2 posts", "redone post ready");
  assert.equal(db.getPost(items[1].id), undefined);
  assert.ok(api.requests.some((r) => JSON.stringify(r).includes("Make it friendlier")));
  items = (await call("GET", "/approvals")).body;
  assert.equal((await call("POST", `/approvals/post/${items[0].id}/reject`, {})).status, 200); // declined, kept as a draft
  assert.equal(db.getPost(items[0].id)!.status, "draft");
  assert.equal((await call("POST", `/approvals/post/${items[1].id}/approve`, { contentHash: items[1].contentHash })).status, 200);

  const t = S.getTask(id);
  assert.deepEqual(t.posts!.map((p) => p.state).sort(), ["dropped", "scheduled", "scheduled"]);
  assert.match(t.nextStep, /Analyst reports a week after/);
  assert.ok(S.openJobs().some((j) => j.taskId === id && j.role === "analyst" && Date.parse(j.runAfter) > Date.now() + 7 * 86400_000));
});

test("a team post never publishes without approval of exactly this version", async () => {
  const p = db.listPosts({ status: "approved" })[0];
  assert.match(G.blockedReason(p)!, /scheduled time/, "approved for later, not for now");
  await assert.rejects(ig.publishPost(p.id), /scheduled time/);
  assert.equal(db.getPost(p.id)!.status, "approved");
  db.updatePost(p.id, (x) => void (x.caption += " Edited behind the owner's back."));
  await assert.rejects(ig.publishPost(p.id), /changed after it was approved/);
  assert.equal(db.getPost(p.id)!.status, "ready", "back to the inbox");
  db.updatePost(p.id, (x) => void delete x.ownerApproval);
  await assert.rejects(ig.publishPost(p.id), /hasn't approved/);
});

test("the daily limit stops runs before they spend, and they carry on when it's raised", async () => {
  await call("PATCH", "/settings", { dailyLimit: S.spentOn() + 0.4 });
  const before = api.requests.length;
  const { body: t } = await call("POST", "/tasks", { title: "Limit test", brandId: "b1", team: true, postCount: 1 });
  await until(() => /Daily limit reached/.test(S.getTask(t.id).nextStep), "stopped by the limit");
  assert.equal(api.requests.length, before);
  assert.equal(S.listRuns(t.id)[0].status, "stopped");
  assert.equal(S.getTask(t.id).status, "working", "waiting isn't failing");
  await call("PATCH", "/settings", { dailyLimit: 50 });
  await until(() => S.getTask(t.id).nextStep === "Approve the strategy and calendar", "carried on");
  assert.equal((await call("POST", `/approvals/plan/${t.id}/reject`, {})).status, 400, "sending a plan back needs a note");
  await call("PATCH", `/tasks/${t.id}`, { status: "cancelled" });
});

test("pause stops new runs; a token may pause but not resume or raise the limit", async () => {
  assert.equal((await call("PATCH", "/settings", { paused: true }, false)).status, 200);
  const before = api.requests.length;
  const { body: t } = await call("POST", "/tasks", { title: "Pause test", brandId: "b1", team: true, postCount: 1 });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(api.requests.length, before);
  assert.equal((await call("PATCH", "/settings", { paused: false }, false)).status, 403);
  assert.equal((await call("PATCH", "/settings", { dailyLimit: 100 }, false)).status, 403);
  assert.equal((await call("POST", "/tasks", { title: "x", brandId: "b1", team: true }, false)).status, 403, "starting agents costs money");
  await call("PATCH", "/settings", { paused: false });
  await until(() => S.getTask(t.id).status === "waiting", "resumed");
  await call("PATCH", `/tasks/${t.id}`, { status: "cancelled" });
});

test("a failed run shows as failed, costs nothing when refused, and can be tried again", async () => {
  api.fail(400);
  const spent = S.spentOn();
  const { body: t } = await call("POST", "/tasks", { title: "Failure test", brandId: "b1", team: true, postCount: 1 });
  await until(() => S.getTask(t.id).status === "failed", "failed");
  assert.match(S.getTask(t.id).nextStep, /Researcher couldn't finish/);
  assert.equal(S.listRuns(t.id)[0].status, "failed");
  assert.equal(S.spentOn(), spent);
  await call("POST", `/tasks/${t.id}/start`);
  await until(() => S.getTask(t.id).status === "waiting", "worked the second time");
  await call("PATCH", `/tasks/${t.id}`, { status: "cancelled" });
});

test("an agent's question gets a plain answer on its card, reaches the next agent and can't go to the team", async () => {
  const q = { question: "Is the sample delivery charge 200?", about: "Delivery costs 200 (sample text)", link: "", yes: "Yes, that's right", no: "No, change it" };
  api.ask = [q];
  const { body: t } = await call("POST", "/tasks", { title: "Question test", brandId: "b1", team: true, postCount: 1 });
  await until(() => S.getTask(t.id).status === "waiting", "planned");
  const card = S.listTasks().find((x) => x.ask)!;
  assert.deepEqual([card.title, card.status, card.ask], [q.question, "waiting", q]);
  assert.match(JSON.stringify(api.requests.at(-1)), /Is the sample delivery charge 200\? \(waiting for the owner\)/);

  assert.equal((await call("POST", `/tasks/${card.id}/start`)).status, 409, "only the owner can answer it");
  assert.equal((await call("POST", `/tasks/${card.id}/answer`, { yes: true }, false)).status, 403);
  assert.equal((await call("POST", `/tasks/${card.id}/answer`, { yes: false })).status, 400, "a no needs the correction");
  assert.equal((await call("POST", `/tasks/${card.id}/answer`, { yes: false, note: "It is 250" })).body.status, "done");
  assert.equal((await call("POST", `/tasks/${card.id}/answer`, { yes: true })).status, 409);

  api.ask = [q]; // asked again: no second card
  const { contentHash } = (await call("GET", "/approvals")).body.find((i: any) => i.id === t.id);
  await call("POST", `/approvals/plan/${t.id}/approve`, { contentHash });
  await until(() => S.getTask(t.id).nextStep === "Approve 1 post", "post ready");
  assert.match(JSON.stringify(api.requests.at(-1)), /The owner answered: No, change it: It is 250/);
  assert.equal(S.listTasks().filter((x) => x.ask).length, 1);

  // a post the reviewer held back: yes sends it round again
  const held = S.createTask({ title: "Held post", brandId: "b1", status: "waiting" });
  S.updateTask(t.id, (x) => void Object.assign(x.posts![0], { state: "held", review: "Sample reason", postId: undefined }));
  S.updateTask(held.id, (x) => void (x.ask = { ...q, retry: { taskId: t.id, key: "p1" } }));
  assert.equal((await call("POST", `/tasks/${held.id}/answer`, { yes: true })).status, 200);
  await until(() => S.getTask(t.id).posts![0].state === "approval" && S.getTask(t.id).status === "waiting", "tried again");
  await call("PATCH", `/tasks/${t.id}`, { status: "cancelled" });
});

test("the owner can turn an old card into a question; unclear ones and unsafe links are refused", async () => {
  const old = S.createTask({ title: "Confirm the sample price wording", brandId: "b1", status: "waiting", nextStep: "Only you can do this" });
  assert.equal((await call("POST", `/tasks/${old.id}/start`)).status, 409);
  const ask = { question: "Is 200 the sample price?", about: "Sample price: 200", link: "https://example.test/price" };
  for (const bad of [{ question: "Confirm the price" }, { link: "javascript:alert(1)" }, { about: "", link: "" }]) assert.equal((await call("PATCH", `/tasks/${old.id}`, { ask: { ...ask, ...bad } })).status, 400);
  assert.equal((await call("PATCH", `/tasks/${old.id}`, { ask })).body.title, ask.question);
  assert.equal((await call("POST", `/tasks/${old.id}/answer`, { yes: true })).body.answer, "Yes, that's right");
});

test("agents only get save_work and web reading, and the model settings the API accepts", () => {
  const names = new Set(api.requests.flatMap((r) => r.tools.map((t: any) => t.name)));
  assert.deepEqual([...names].sort(), ["read_page", "save_work", "search_news", "trending_news", "web_fetch", "web_search"]);
  for (const r of api.requests) {
    assert.equal(r.tool_choice, undefined);
    assert.equal(r.temperature, undefined);
    assert.equal(r.tools[0].strict, true);
  }
});

test("approval email: exact content and a link, once, and again only when the content changes", async () => {
  await A.approvalEmailTick();
  assert.equal(mails.length, 0, "email isn't set up yet");
  Object.assign(process.env, { RESEND_API_KEY: "test", MAIL_FROM: "studio@example.test" });
  await call("PATCH", "/settings", { email: "owner@example.test" });
  const items = await A.pendingApprovals();
  assert.ok(items.length);
  await A.approvalEmailTick();
  await A.approvalEmailTick();
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, ["owner@example.test"]);
  for (const i of items) {
    assert.ok(mails[0].text.includes(i.text));
    assert.ok(mails[0].text.includes(`/company/approvals?item=${encodeURIComponent(`${i.source}:${i.id}`)}`));
  }
  db.updatePost(items.find((i) => i.source === "post")!.id, (x) => void (x.caption = "A new sample caption <b>"));
  await A.approvalEmailTick();
  assert.equal(mails.length, 2);
  assert.ok(mails[1].html.includes("&lt;b&gt;"));
});

test("importing a task list leaves out personal finance and finished tasks, and doesn't add twice", () => {
  const md = "## Apps\n- [ ] T1 · Sample task — where to look — waiting on a reply\n- [x] T2 · Finished task\n## Personal finance\n- [ ] T3 · Sample private item\n### Loans\n- [ ] T4 · Another private item\n## Housekeeping\n- [ ] Pay my tax bill\n- [ ] Tidy the sample folder";
  const p = I.parseTasks(md);
  assert.deepEqual(p.tasks.map((t) => [t.ref, t.title, t.section]), [["T1", "Sample task", "Apps"], [undefined, "Tidy the sample folder", "Housekeeping"]]);
  assert.deepEqual(p.skipped, [{ reason: "Personal finance", count: 3 }, { reason: "Already done", count: 1 }]);
  assert.equal(I.importTasks(md, "You"), 2);
  assert.equal(I.importTasks(md, "You"), 0);
});

test("GitHub clones: every day is kept past GitHub's 14, and a partial answer never lowers a saved count", async () => {
  await call("PATCH", "/settings", { githubRepo: "https://github.com/sample/repo", githubToken: "test-token" });
  const day = (d: string, count: number, uniques: number) => ({ timestamp: `${d}T00:00:00Z`, count, uniques });
  github = { status: 200, body: { count: 9, uniques: 4, clones: [day("2026-11-01", 5, 3), day("2026-11-02", 4, 2)] } };
  await C.syncClones();
  github.body = { clones: [day("2026-11-02", 1, 1), day("2026-11-20", 7, 5)] };
  const { body: h } = await call("POST", "/clones/sync");
  assert.deepEqual(h.days.map((d: any) => [d.day, d.count, d.uniques]), [["2026-11-01", 5, 3], ["2026-11-02", 4, 2], ["2026-11-20", 7, 5]]);
  github = { status: 403, body: { message: "Resource not accessible" } };
  assert.match((await call("POST", "/clones/sync")).body.error, /Administration: read/);
  assert.ok(!JSON.stringify([(await call("GET", "/settings")).body, (await call("GET", "/clones")).body]).includes("test-token"), "the token is never returned");
});

test("a job left running by a stopped server starts again once, then shows as failed", async () => {
  await call("PATCH", "/settings", { paused: true });
  const t = S.createTask({ title: "Restart test", brandId: "b1", kind: "social" });
  S.enqueue(t.id, "researcher");
  for (const expected of ["queued", undefined]) {
    assert.ok(S.claimJob());
    assert.equal(S.claimJob(), undefined, "a job can only be taken once");
    db.db.prepare("UPDATE company_jobs SET lease_until = '2000-01-01' WHERE task_id = ?").run(t.id);
    await Q.companyTick();
    assert.equal(S.openJobs().find((j) => j.taskId === t.id)?.status, expected);
  }
  assert.equal(S.getTask(t.id).status, "failed");
});

test("only the Studio's owner reaches the portal, however the path is written", async () => {
  const { ownershipGuard } = await import("../src/accounts.ts");
  const go = (role: string, p: string) => {
    let status = 200;
    const res = { status: (n: number) => ((status = n), res), json: () => {} };
    ownershipGuard({ user: { id: "u1", role }, method: "GET", path: p, query: {}, body: {} } as any, res as any, () => {});
    return status;
  };
  assert.equal(go("owner", "/api/company"), 200);
  assert.equal(go("member", "/api/company/approvals"), 403);
  assert.equal(go("member", "/api/Company/approvals"), 403);
});
