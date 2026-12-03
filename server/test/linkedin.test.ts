// LinkedIn posts: topic rotation, feeds, the fact checks, drafting with retries, the daily run (once a day, also with two
// processes), approval of exactly one version, publishing, unknown outcomes, expiry notices, sign-in state, and the
// rule that API tokens can never approve. LinkedIn, the web, the writer and email are all stubbed.
// Run: cd server && npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "linkedin-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";
process.env.LINKEDIN_CLIENT_ID = "test-client-id";
process.env.LINKEDIN_CLIENT_SECRET = "test-client-secret";

const C = await import("../src/linkedin-core.ts");
const L = await import("../src/linkedin.ts");
const I = await import("../src/linkedin-image.ts");
const { safeNext } = await import("../src/hosted.ts");
const db = await import("../src/db.ts");
const sharp = (await import("sharp")).default;
const express = (await import("express")).default;

// ---------- stubs ----------
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...headers } });
let calls: { url: string; method: string; body: any }[] = [];
let postReply: () => Response = () => json({}, 201, { "x-restli-id": "urn:li:share:700" });
let scope = "openid,profile,w_member_social";
before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    if (url.startsWith("http://127.0.0.1")) return realFetch(input, init);
    let body: any = init.body;
    try { body = JSON.parse(body); } catch { /* bytes or form */ }
    calls.push({ url, method: init.method ?? "GET", body });
    if (url.includes("/oauth/v2/accessToken")) return json({ access_token: "test-token", expires_in: 5184000, scope });
    if (url.endsWith("/v2/userinfo")) return json({ sub: "abc123", name: "Sample Owner" });
    if (url.includes("registerUpload")) return json({ value: { asset: "urn:li:digitalmediaAsset:1", uploadMechanism: { "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": { headers: {}, uploadUrl: "https://api.linkedin.com/mediaUpload/1" } } } });
    if (url.includes("/mediaUpload/")) return new Response("", { status: 201 });
    if (url.endsWith("/v2/ugcPosts")) return postReply();
    return json({ message: `unhandled ${url}` }, 500);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  db.db.close();
  fs.rmSync(DATA, { recursive: true, force: true });
});

const NOW = new Date();
const ARTICLE = "The tax authority said on Monday that 4,200 companies must send structured invoices from July. Officials said paper copies will no longer be accepted for business sales after the switch, and that corrections must reference the original document.";
const feed = (items: { url: string; daysAgo: number }[]) => `<rss><channel>${items.map((i) => `<item><title>Invoice rules</title><link>${i.url}</link><pubDate>${new Date(NOW.getTime() - i.daysAgo * 86400_000).toUTCString()}</pubDate><description>short</description></item>`).join("")}</channel></rss>`;
const BODY = "Paper invoices are ending faster than most finance teams expect. The tax authority says 4,200 companies must send structured invoices from July. " + "That changes what an invoice is, because the document now has to be right before anyone pays it and every correction has to point back to the original record. ".repeat(3) + "\n\nLedgerly keeps quotes and invoices together.\n\nIf your team is planning this change, send me a message. #fintech";
const good = () => ({ text: BODY, altText: "Card saying your invoice is now a tax record", hooks: ["Another opening"], card: { layout: "points", eyebrow: "Fintech", headline: "Your invoice is now a tax record", highlight: "a tax record", points: ["Right before it is sent", "Corrections leave a trail"] }, evidence: [{ claim: "4,200 companies", sourceId: "news1", quote: "4,200 companies must send structured invoices from July" }] });
let answers: any[] = [];
let prompts: string[] = [];
let mails: { to: string[]; subject: string; html: string }[] = [];
beforeEach(() => {
  calls = []; prompts = []; mails = []; answers = [];
  scope = "openid,profile,w_member_social";
  postReply = () => json({}, 201, { "x-restli-id": "urn:li:share:700" });
  L.deps.available = () => true;
  L.deps.mailReady = () => true;
  L.deps.mail = async (to, subject, html) => { mails.push({ to, subject, html }); return "sent"; };
  L.deps.read = async (url) => (url.includes("feed") ? feed([{ url: "https://news.example.test/invoices", daysAgo: 1 }]) : url.includes("ledgerly") ? "<main>Ledgerly keeps quotes and invoices together. Saves 15 minutes per quote.</main>" : `<article>${ARTICLE} ${"Background on how the change was prepared follows here. ".repeat(5)}</article>`);
  L.deps.ask = async (_s, u) => { prompts.push(u); return answers.shift() ?? good(); };
});
const TOPIC = { id: "fintech", name: "Fintech", brief: "Money operations", feeds: ["https://news.example.test/feed"], promote: { name: "Ledgerly", url: "https://ledgerly.example.test" } };
function brand(id: string, settings: any = {}) {
  const at = new Date().toISOString();
  db.saveBrand({ id, name: id, analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
  L.setSettings(id, { topics: [TOPIC], signature: "Sample Owner", timezone: "Asia/Karachi", notifyEmails: ["owner@example.test"], ...settings });
}
const connect = (id: string, days = 60) => db.db.prepare("INSERT OR REPLACE INTO linkedin_accounts(brand_id, token, expires_at, member_id, name) VALUES(?, 'test-token', ?, 'abc123', 'Sample Owner')").run(id, new Date(Date.now() + days * 86400_000).toISOString());
const posts = () => calls.filter((c) => c.url.endsWith("/v2/ugcPosts"));

// ---------- rules ----------
test("topics take turns by day; feeds give recent unused articles only", () => {
  const two = [TOPIC, { ...TOPIC, id: "ai", name: "AI" }];
  assert.notEqual(C.topicFor(two, "2026-12-04")!.id, C.topicFor(two, "2026-12-05")!.id);
  assert.equal(C.topicFor(two, "2026-12-04")!.id, C.topicFor(two, "2026-12-06")!.id);
  const items = C.parseFeed(feed([{ url: "https://a.test/1", daysAgo: 1 }, { url: "https://a.test/2", daysAgo: 2 }, { url: "https://a.test/old", daysAgo: 40 }]));
  assert.deepEqual(C.pickItems([items], new Set(["https://a.test/1"]), NOW).map((i) => i.url), ["https://a.test/2"]);
  const atom = C.parseFeed('<feed><entry><title>T</title><link rel="alternate" href="https://b.test/x"/><updated>2026-12-03T00:00:00Z</updated><summary>S</summary></entry></feed>');
  assert.equal(atom[0].url, "https://b.test/x");
});

test("checks: quotes must be word for word, figures must come from news or notes (never a product page), links from the sources", () => {
  const sources = [{ id: "news1", kind: "news" as const, title: "T", url: "https://news.example.test/invoices", text: ARTICLE }, { id: "product", kind: "product" as const, title: "Ledgerly", url: "https://ledgerly.example.test", text: "Ledgerly keeps quotes and invoices together. Saves 15 minutes per quote." }];
  const run = (x: any) => C.checkPost({ ...good(), ...x }, { sources, topic: TOPIC }).problems.join(" | ");
  assert.equal(run({}), "");
  assert.match(run({ text: BODY.replace("4,200", "9,000") }), /figures aren't in any quote.*9000/);
  assert.match(run({ evidence: [{ claim: "x", sourceId: "news1", quote: "9,000 companies must comply" }] }), /isn't in news1 word for word/);
  assert.match(run({ text: `${BODY} It saves 15 minutes.`, evidence: [...good().evidence, { claim: "x", sourceId: "product", quote: "Saves 15 minutes per quote" }] }), /figures aren't in any quote.*15/);
  assert.match(run({ card: { ...good().card, headline: "80% of invoices fail" } }), /80/);
  assert.match(run({ text: `${BODY} See https://elsewhere.com/x` }), /links aren't from the sources/);
  assert.match(run({ text: BODY.replace("Ledgerly", "It") }), /Name Ledgerly/);
  assert.match(run({ card: { layout: "statement", headline: "قرض" } }), /Latin/);
  assert.match(run({ text: "Too short." }), /words/);
});

test("the image is drawn on the server: 1080×1350, readable colours whatever the brand's are", async () => {
  const png = await I.renderCard(good().card as any, { signature: "Sample Owner", colors: { accent: "#101010", primary: "#ffffff" } });
  const m = await sharp(png).metadata();
  assert.deepEqual([m.width, m.height, m.format], [1080, 1350, "png"]);
  for (const c of [undefined, { accent: "#111111" }, { accent: "#ffffff" }, { accent: "#ffee00", primary: "#0000ff" }]) {
    const p = I.palette(c as any);
    assert.ok(I.contrast(p.accent, p.bg) >= 4.5 && I.contrast(p.ink, p.bg) >= 12, JSON.stringify(c));
  }
});

// ---------- drafting ----------
test("a rejected version is rewritten with the reasons; the draft keeps its sources and quotes", async () => {
  brand("w1");
  answers = [{ ...good(), text: BODY.replace("4,200", "9,000") }, good()];
  const d = await L.createDraft("w1", { origin: "manual" });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /REJECTED[\s\S]*9000/);
  assert.equal(d.status, "pending");
  assert.deepEqual(d.sources, [{ id: "news1", kind: "news", title: "Invoice rules", url: "https://news.example.test/invoices" }]);
  assert.ok(fs.existsSync(path.join(DATA, "uploads", path.basename(d.imageUrl))));
  await assert.rejects(L.createDraft("w1", { origin: "manual" }), /No fresh Fintech material/, "an article is never used twice");
  L.addNote("w1", { text: "Shipped a payroll correction screen for our own product this week." });
  answers = [{ ...good(), text: BODY, evidence: [] }, {}, {}];
  await assert.rejects(L.createDraft("w1", { origin: "manual" }), /failed its fact and style checks/);
});

test("daily run: one draft after the set time, emailed with the full text and image; retries are spaced; three failures are reported", async () => {
  brand("r1", { enabled: true, time: "08:00" });
  const early = new Date("2026-12-04T02:00:00Z"); // 07:00 in Karachi
  const eight = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate(), 3, 5)); // 08:05
  await L.linkedinTick(early);
  assert.equal(L.listDrafts("r1").length, 0);
  await Promise.all([L.linkedinTick(eight), L.linkedinTick(eight)]);
  assert.equal(L.listDrafts("r1").length, 1, "two processes, one draft");
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, ["owner@example.test"]);
  const d = L.listDrafts("r1")[0];
  assert.ok(mails[0].html.includes("Paper invoices are ending") && mails[0].html.includes(d.imageUrl) && mails[0].html.includes(`draft=${d.id}`));
  assert.equal(posts().length, 0, "drafting never posts");

  db.db.prepare("DELETE FROM linkedin_runs").run();
  L.setSettings("r1", { enabled: false });
  brand("r2", { enabled: true, time: "08:00" });
  L.deps.read = async () => { throw new Error("offline"); };
  mails = [];
  for (const min of [0, 5, 31, 62, 93]) await L.linkedinTick(new Date(eight.getTime() + min * 60_000));
  const run = db.db.prepare("SELECT attempts, done FROM linkedin_runs WHERE brand_id = 'r2'").get() as any;
  assert.deepEqual([run.attempts, run.done], [3, 0]);
  assert.deepEqual(mails.map((m) => m.subject), ["No LinkedIn draft today"]);
  L.setSettings("r2", { enabled: false });
});

// ---------- approval + posting ----------
test("approval covers exactly the version seen: an edit clears it, and a stale approval posts nothing", async () => {
  brand("a1");
  connect("a1");
  const d = await L.createDraft("a1", { origin: "manual" });
  const e = await L.editDraft("a1", d.id, { text: `${d.text}\nOne more line.` });
  assert.notEqual(e.contentHash, d.contentHash);
  await assert.rejects(L.approveAndPost("a1", d.id, d.contentHash, "owner"), /changed since you opened it/);
  const g = await L.editDraft("a1", d.id, { card: { layout: "statement", eyebrow: "New", headline: "A different image" } });
  assert.notEqual(g.contentHash, e.contentHash, "changing the image needs a new approval too");
  assert.equal(posts().length, 0);

  const [one, two] = await Promise.allSettled([L.approveAndPost("a1", d.id, g.contentHash, "owner"), L.approveAndPost("a1", d.id, g.contentHash, "owner")]);
  assert.deepEqual([one.status, two.status].sort(), ["fulfilled", "rejected"], "a double tap posts once");
  assert.equal(posts().length, 1);
  const body = posts()[0].body;
  assert.equal(body.author, "urn:li:person:abc123");
  assert.equal(body.specificContent["com.linkedin.ugc.ShareContent"].shareCommentary.text, g.text);
  assert.equal(body.specificContent["com.linkedin.ugc.ShareContent"].media[0].media, "urn:li:digitalmediaAsset:1");
  const done = L.getDraft("a1", d.id);
  assert.equal(done.status, "posted");
  assert.equal(done.approval!.contentHash, g.contentHash);
  await assert.rejects(L.editDraft("a1", d.id, { text: "x" }), /can't be edited/);
});

test("a swapped image file, an expired connection or no connection posts nothing", async () => {
  brand("b1");
  const d = await L.createDraft("b1", { origin: "manual" });
  await assert.rejects(L.approveAndPost("b1", d.id, d.contentHash, "owner"), /Connect LinkedIn first/);
  connect("b1", -1);
  await assert.rejects(L.approveAndPost("b1", d.id, d.contentHash, "owner"), /expired/);
  connect("b1");
  fs.writeFileSync(path.join(DATA, "uploads", path.basename(d.imageUrl)), "another picture");
  await assert.rejects(L.approveAndPost("b1", d.id, d.contentHash, "owner"), /doesn't match/);
  assert.equal(posts().length, 0);
});

test("a refused post can be approved again; one that may have gone out waits for the owner to check", async () => {
  brand("f1");
  connect("f1");
  const d = await L.createDraft("f1", { origin: "manual" });
  postReply = () => json({ message: "Not enough permissions" }, 403);
  const f = await L.approveAndPost("f1", d.id, d.contentHash, "owner");
  assert.equal(f.status, "failed");
  assert.equal(f.approval, undefined);
  assert.match(f.error!, /Share on LinkedIn/);
  postReply = () => { throw new Error("socket closed"); };
  const u = await L.approveAndPost("f1", d.id, d.contentHash, "owner");
  assert.equal(u.status, "unknown");
  await assert.rejects(L.approveAndPost("f1", d.id, d.contentHash, "owner"), /can't be approved/);
  assert.equal(L.resolveUnknown("f1", d.id, false).status, "pending");

  // the server stopped in the middle of posting
  const cur = L.getDraft("f1", d.id);
  db.db.prepare("UPDATE linkedin_drafts SET status = 'publishing', data = ? WHERE id = ?").run(JSON.stringify({ ...cur, status: "publishing", updatedAt: new Date(Date.now() - 20 * 60_000).toISOString() }), d.id);
  await L.linkedinTick();
  assert.equal(L.getDraft("f1", d.id).status, "unknown");
});

test("expiry notices: 10 days, 3 days and when it has ended, once each", async () => {
  db.db.prepare("DELETE FROM linkedin_accounts").run(); // earlier tests' connections
  brand("x1");
  connect("x1", 60);
  const at = (d: number) => L.linkedinTick(new Date(Date.now() + d * 86400_000));
  for (const day of [1, 51, 52, 58, 58.5, 61, 62]) await at(day);
  const mine = mails.filter((m) => /connect/i.test(m.subject));
  assert.equal(mine.length, 3);
  assert.match(mine[2].subject, /disconnected/);
  db.db.prepare("DELETE FROM linkedin_accounts").run();
});

// ---------- routes ----------
test("sign-in: one-use state, tied to the person who started it; tokens can't connect or approve; secrets never come back", async () => {
  const prev = { actor: "dashboard", user: "u1" };
  brand("h1");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).user = { id: prev.user }; next(); });
  L.registerLinkedInRoutes(app);
  app.use((err: any, _q: any, res: any, _n: any) => res.status(err.status ?? 500).json({ error: err.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const hit = (method: string, p: string, body?: any, actor = "dashboard") => fetch(base + p, { method, redirect: "manual", headers: { "Content-Type": "application/json", "x-actor": actor }, body: body ? JSON.stringify(body) : undefined });
  try {
    const url = new URL(((await (await hit("POST", "/api/brands/h1/linkedin/connect")).json()) as any).url);
    assert.equal(url.searchParams.get("scope"), "openid profile w_member_social");
    assert.equal(url.searchParams.get("redirect_uri"), "https://studio.example.test/api/linkedin/callback");
    const state = url.searchParams.get("state")!;
    prev.user = "u2";
    assert.equal((await hit("GET", `/api/linkedin/callback?code=c&state=${state}`)).status, 400, "another person's browser");
    prev.user = "u1";
    assert.equal((await hit("GET", `/api/linkedin/callback?code=c&state=${state}`)).status, 400, "one use");
    const again = new URL(((await (await hit("POST", "/api/brands/h1/linkedin/connect")).json()) as any).url).searchParams.get("state")!;
    const ok = await hit("GET", `/api/linkedin/callback?code=c&state=${again}`);
    assert.equal(ok.status, 302);
    assert.match(ok.headers.get("location")!, /connected=1/);
    const v = await (await hit("GET", "/api/brands/h1/linkedin")).text();
    assert.ok(!v.includes("test-token") && !v.includes("test-client-secret"));
    assert.equal(JSON.parse(v).account.name, "Sample Owner");
    scope = "openid,profile";
    const third = new URL(((await (await hit("POST", "/api/brands/h1/linkedin/connect")).json()) as any).url).searchParams.get("state")!;
    assert.match((await hit("GET", `/api/linkedin/callback?code=c&state=${third}`)).headers.get("location")!, /error=.*Share/);

    const d = await L.createDraft("h1", { origin: "manual" });
    for (const p of [`/api/brands/h1/linkedin/drafts/${d.id}/approve`, "/api/brands/h1/linkedin/connect"]) assert.equal((await hit("POST", p, { contentHash: d.contentHash }, "agent-token")).status, 403);
    assert.equal(posts().length, 0);
    const own: any = await (await hit("POST", "/api/brands/h1/linkedin/drafts", { text: "Written by an assistant on another machine.", card: { layout: "statement", headline: "A short idea" } }, "agent-token")).json();
    assert.equal(own.status, "pending");
    assert.equal(own.origin, "agent");
    assert.equal(mails.length, 1, "the owner is asked");
  } finally {
    server.close();
  }
});

test("after signing in, only this dashboard's own pages are opened", () => {
  assert.equal(safeNext("/linkedin?brand=a1&draft=x-_9"), "/linkedin?brand=a1&draft=x-_9");
  for (const bad of ["//evil.test", "/\\evil.test", "https://evil.test", "/api/settings", "/logout", "/a\nb", undefined]) assert.equal(safeNext(bad), "/");
});
