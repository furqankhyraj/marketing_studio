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
const T = await import("../src/linkedin-trends.ts");
const A = await import("../src/linkedin-team.ts");
const R = await import("../src/web/read.ts");
const { littleText } = await import("../src/linkedin-api.ts");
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
    if (url.endsWith("/v2/ugcPosts") || url.endsWith("/rest/posts")) return postReply();
    if (url.endsWith("/rest/images?action=initializeUpload")) return json({ value: { image: "urn:li:image:1", uploadUrl: "https://www.linkedin.com/dms-uploads/mediaUpload/1" } });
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
const BODY = "Paper invoices are ending faster than most finance teams expect.\n\nThe tax authority says 4,200 companies must send structured invoices from July, and paper copies stop counting.\n\nFor a finance team that means every sale leaves the building as data, not as a printout someone can fix by hand later. A wrong customer name or a missing reference is now a rejected document, not a small typo.\n\nThe teams that cope best treat the invoice as a record from the first quote, not as paperwork at the end of the month.\n\nThis week, pick last month's ten oldest corrections and check that each one points back to the invoice it changes.\n\nLedgerly lets you keep quotes and invoices together, so the switch is one job.\n\nFinance leads, which step in your own process still depends on paper? #fintech";
const good = () => ({ text: BODY, altText: "Card saying your invoice is now a tax record", hooks: ["Another opening"], card: { layout: "number", number: "4,200", headline: "companies lose the paper invoice", highlight: "paper invoice", object: "receipt" }, evidence: [{ claim: "4,200 companies", sourceId: "news1", quote: "4,200 companies must send structured invoices from July" }] });
let answers: any[] = [];
let prompts: string[] = [];
let reviews: any[] = [];
let research: any;
const plan = { sourceId: "news1", angle: "Paper stops counting", why: "It changes their week", opening: "Paper is over", takeaway: "Switch early", mention: true, picture: "A receipt", tags: ["Fintech", "#Invoicing", "FinanceTeams"] };
let mails: { to: string[]; subject: string; html: string }[] = [];
beforeEach(() => {
  calls = []; prompts = []; mails = []; answers = []; reviews = []; research = undefined;
  scope = "openid,profile,w_member_social";
  postReply = () => json({}, 201, { "x-restli-id": "urn:li:share:700" });
  L.deps.available = () => true;
  L.deps.mailReady = () => true;
  L.deps.mail = async (to, subject, html) => { mails.push({ to, subject, html }); return "sent"; };
  L.deps.read = async (url) => (url.includes("algolia") ? JSON.stringify({ hits: [] }) : url.includes("feed") ? feed([{ url: "https://news.example.test/invoices", daysAgo: 1 }]) : url.includes("ledgerly") ? "<main>Ledgerly keeps quotes and invoices together. Saves 15 minutes per quote.</main>" : `<article>${ARTICLE} ${"Background on how the change was prepared follows here. ".repeat(5)}</article>`);
  L.deps.page = async (url) => R.pageText(await L.deps.read(url));
  L.deps.news = () => [];
  L.deps.agent = (async (role: string, job: any) => {
    if (role === "researcher" && !research) throw new Error("no web here");
    if (research?.searchWorks !== false) job.onSearch?.();
    return job.check(role === "researcher" ? research : reviews.shift() ?? { wrong: [], weak: [], checked: "Facts and picture" });
  }) as any;
  L.deps.ask = async (sys, u) => {
    if (sys.startsWith(A.STRATEGY_SYSTEM)) return { ...plan, sourceId: u.match(/<source id="(\w+)"/)![1] };
    if (sys.startsWith(T.RESEARCH_SYSTEM)) return { picks: [{ id: "s1", why: "x" }] };
    prompts.push(u);
    return answers.shift() ?? good();
  };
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
  // pillars own their weekdays; the other topics take turns on the rest (owner, 18 Dec 2026)
  const pillars = [{ ...TOPIC, id: "trade", days: [1, 3] }, { ...TOPIC, id: "systems", days: [4] }, { ...TOPIC, id: "x" }, { ...TOPIC, id: "y" }];
  assert.equal(C.topicFor(pillars, "2026-12-14")!.id, "trade"); // Monday
  assert.equal(C.topicFor(pillars, "2026-12-16")!.id, "trade"); // Wednesday
  assert.equal(C.topicFor(pillars, "2026-12-17")!.id, "systems"); // Thursday
  assert.notEqual(C.topicFor(pillars, "2026-12-15")!.id, C.topicFor(pillars, "2026-12-18")!.id, "Tuesday and Friday share the free topics by turn");
  assert.ok(["x", "y"].includes(C.topicFor(pillars, "2026-12-19")!.id));
  assert.deepEqual(C.cleanSettings(C.defaultSettings("UTC"), { topics: [{ name: "Trade", days: [3, 1, 9] }] }).topics[0].days, [1, 3]);
  const items = C.parseFeed(feed([{ url: "https://a.test/1", daysAgo: 1 }, { url: "https://a.test/2", daysAgo: 2 }, { url: "https://a.test/old", daysAgo: 40 }]));
  assert.deepEqual(T.rankStories(items, new Set(["https://a.test/1"]), NOW).map((i) => i.url), ["https://a.test/2"]);
  const atom = C.parseFeed('<feed><entry><title>T</title><link rel="alternate" href="https://b.test/x"/><updated>2026-12-03T00:00:00Z</updated><summary>S</summary></entry></feed>');
  assert.equal(atom[0].url, "https://b.test/x");
});

test("trends: a story people discuss, or several outlets cover, comes first; the reason only states what was measured", () => {
  const at = new Date(NOW.getTime() - 3600_000).toISOString();
  const hn = T.parseHn(JSON.stringify({ hits: [{ title: "Bank fined for losing payroll records", url: "https://c.test/1", points: 300, num_comments: 120, created_at_i: Math.floor(Date.parse(at) / 1000), objectID: "77" }, { title: "Ask", url: null, points: 900, created_at_i: 1 }] }));
  assert.equal(hn.length, 1);
  const item = (title: string, url: string) => ({ title, url, summary: "Text", at });
  const [first, second] = T.rankStories([item("Quiet product news", "https://a.test/q"), item("Regulator fined a bank over lost payroll records", "https://b.test/1"), ...hn], new Set(), NOW);
  assert.equal(first.url, "https://b.test/1");
  assert.deepEqual(first.also, ["https://c.test/1"]);
  assert.equal(T.heat(first), "300 points and 120 comments on Hacker News, covered by 2 outlets");
  assert.equal(T.heat(second), "new in this topic's feeds");
  assert.equal(T.sameStory("Company opens office in Paris", "Company closes fund in London"), false);
});

test("checks: quotes must be word for word, figures must come from news or notes (never a product page), links from the sources", () => {
  const sources = [{ id: "news1", kind: "news" as const, title: "T", url: "https://news.example.test/invoices", text: ARTICLE }, { id: "product", kind: "product" as const, title: "Ledgerly", url: "https://ledgerly.example.test", text: "Ledgerly keeps quotes and invoices together. Saves 15 minutes per quote." }];
  const run = (x: any) => C.checkPost({ ...good(), ...x }, { sources, topic: TOPIC }).problems.join(" | ");
  assert.equal(run({}), "");
  assert.match(run({ text: BODY.replace("4,200", "9,000") }), /figures aren't in any quote.*9000/);
  assert.match(run({ evidence: [{ claim: "x", sourceId: "news1", quote: "9,000 companies must comply" }] }), /isn't in news1 word for word/);
  assert.match(run({ text: BODY.replace("one job", "15 minutes"), evidence: [...good().evidence, { claim: "x", sourceId: "product", quote: "Saves 15 minutes per quote" }] }), /figures aren't in any quote.*15/);
  assert.match(run({ card: { ...good().card, headline: "80% of companies fail" } }), /80/);
  assert.match(run({ text: `${BODY} See https://elsewhere.com/x` }), /links aren't from the sources/);
  assert.equal(run({ text: BODY.replace("Ledgerly", "It") }), "", "a product is only mentioned where it fits");
  assert.match(run({ card: { layout: "object", object: "cash", headline: "قرض" } }), /Latin/);
  assert.match(run({ text: "Too short." }), /words/);
  assert.deepEqual(C.cleanCard({ layout: "number", number: "$4.2", headline: "million stolen on cards", highlight: "million stolen", object: "card" }), { layout: "number", number: "$4.2M", headline: "stolen on cards", highlight: "stolen", object: "card" });
  assert.match(run({ text: `${BODY}\n\n${"This goes on and on like a lecture. ".repeat(12)}` }), /write 120 to 200/);
  assert.match(run({ text: BODY.replace("Ledgerly lets you", "Ledgerly says you can") }), /own product/);
  assert.match(run({ text: BODY.replace("Ledgerly", "My position: Ledgerly") }), /My position/);
  assert.match(run({ text: BODY.replace("\n\nLedgerly", "\n\n1. Ledgerly") }), /No lists/);
  assert.equal(run({ altText: "A 3D receipt" }), "", "3D isn't a figure");
  assert.match(run({ card: { layout: "object", headline: "A new rule", object: "unicorn" } }), /no "unicorn"/);
  const quote = { layout: "quote", object: "phone", headline: "Read this twice", quote: "paper copies will no longer be accepted", source: "Anything" };
  assert.equal(run({ card: quote }), "");
  assert.equal(C.checkPost({ ...good(), card: quote }, { sources, topic: TOPIC }).post!.card.source, "news.example.test", "the source's own address, not the writer's wording");
  assert.match(run({ card: { ...quote, quote: "paper copies are banned for good" } }), /quote isn't in a news source/);
  assert.match(run({ card: { layout: "chart", headline: "Big jump", bars: [{ label: "Now", value: "4,200" }, { label: "Then", value: "900" }] } }), /900/);
  assert.match(run({ card: { layout: "chart", headline: "Big jump", bars: [{ label: "Now", value: "40%" }, { label: "Then", value: "900" }] } }), /same unit/);
  assert.match(run({ card: { layout: "steps", headline: "Two steps", steps: [{ label: "Send", value: "" }, { label: "Wait", value: "" }] } }), /3 or 4 steps/);
  assert.deepEqual(C.cleanCard({ layout: "steps", headline: "Who checks it", object: "lock", steps: [{ label: "Send" }, { label: "Check" }, { label: "Pay" }], mark: 9, note: "x" }).mark, undefined, "a mark outside the steps is dropped");
});

test("a new picture never repeats yesterday's, nor recent objects or headline openings; no stock icons on the profile", () => {
  const sources = [{ id: "news1", kind: "news" as const, title: "T", url: "https://news.example.test/invoices", text: ARTICLE }];
  const recent = C.recentLooks([{ layout: "paper", headline: "Who owns this?", title: "x", rows: [], blank: "x", note: "x" }, { layout: "number", headline: "of firms lose invoices", number: "60%", object: "paperwork" }]);
  const run = (card: any) => C.checkPost({ ...good(), card }, { sources, topic: TOPIC, recent }).problems.join(" | ");
  const chart = (headline: string, object: string) => ({ layout: "chart", headline, object, bars: [{ label: "July", value: "4,200" }, { label: "Now", value: "4,200" }] });
  assert.equal(run(good().card), "", "the best layout for the story may come back after a day (owner, 19 Dec 2026)");
  assert.match(run({ layout: "paper", headline: "Nobody filled this in", title: "Invoice", rows: [{ label: "To", value: "x" }, { label: "Sum", value: "y" }], blank: "Signed", note: "Nobody" }), /Yesterday's post already had a "paper" picture/);
  assert.match(run(chart("Your invoice is now a record", "paperwork")), /already showed the "paperwork"/);
  assert.match(run(chart("Who owns the invoice now", "lock")), /starts like a recent one/);
  assert.equal(run(chart("Your invoice is now a record", "lock")), "");
  assert.match(run({ layout: "object", headline: "Your invoice is now a record", object: "lock" }), /No "object" picture/, "a stock icon could sit on any post");
  assert.match(C.buildPostPrompt({ topic: TOPIC, audience: "", date: "2026-01-01", sources, recent: [], looks: recent }), /never yesterday's picture again \(paper\); never these objects: paperwork; never headlines starting "who owns", "of firms"/);
});

test("the image is drawn on the server: 1080×1350, readable colours whatever the brand's are", async () => {
  const cards = [
    good().card,
    { layout: "object", headline: "Your invoice is now a tax record", object: "lock" },
    { layout: "paper", headline: "Who signed this?", title: "Payment", rows: [{ label: "Requested by", value: "Robot" }, { label: "Approved by", value: "Robot" }], stamp: "Approved", blank: "Human signature", note: "Nobody." },
    { layout: "versus", headline: "x", points: ["Paper trail", "One ledger"], object: "paperwork", object2: "phone" },
    { layout: "chart", headline: "It doubled", object: "coins", bars: [{ label: "Then", value: "1%" }, { label: "Now", value: "99%" }] },
    { layout: "quote", object: "phone", headline: "Read this", quote: "paper copies will no longer be accepted", source: "news.example.test" },
    { layout: "photo", headline: "The port waits for one field", photo: "container ship port" },
    { layout: "message", headline: "One field picks the rules", title: "MT760 Guarantee", fields: [{ tag: "22D", value: "DGAR" }, { tag: "40C", value: "URDG" }, { tag: "32B", value: "USD 250,000.00" }], mark: 2, note: "Not ISP98", theme: "sand" },
    { layout: "steps", headline: "The message hides the rules", steps: [{ label: "Bank sends message", value: "Swift" }, { label: "Rules typed by hand", value: "" }, { label: "Demand needed?", value: "Depends" }], mark: 2, note: "Check it" },
  ];
  for (const c of cards) {
    const m = await sharp(await I.renderCard(C.cleanCard(c), { signature: "Sample Owner", colors: { accent: "#101010", primary: "#ffffff" } })).metadata();
    assert.deepEqual([m.width, m.height, m.format], [1080, 1350, "png"], c.layout);
  }
  assert.equal(I.nextTheme(I.nextTheme()), I.THEMES[1]);
  assert.notEqual(I.nextTheme("teal"), "teal");
  assert.throws(() => C.cleanCard({ layout: "message", headline: "One field", title: "MT760", fields: [{ tag: "40C", value: "" }] }), /2 to 5 fields/);
  assert.throws(() => C.cleanCard({ layout: "photo", headline: "A port" }), /search words/);
  for (const c of [undefined, { accent: "#111111" }, { accent: "#ffffff" }, { primary: "#ffee00", accent: "#0000ff" }, { primary: "#8b1a8b" }, { primary: "#00c2a8" }]) {
    const p = I.palette(c as any);
    for (const x of [p, I.flipped(p)]) assert.ok(I.contrast(x.text, x.bg) >= 4.5 && I.contrast(x.hot, x.bg) >= 4.5, JSON.stringify([c, x]));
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

test("a profile pillar writes for its own reader and takes its opinion from the owner's views (owner, 19 Dec 2026)", async () => {
  const view = "On bank projects I have seen the second approver skipped when a release date gets close.";
  brand("pv1", { audience: "Founders", topics: [{ ...TOPIC, reader: "Head of Payments Ops at a mid-size bank", views: [view, "short"] }] });
  assert.deepEqual(L.settingsOf("pv1").topics[0].views, [view], "a view needs a sentence");
  let sys = "";
  const ask = L.deps.ask;
  L.deps.ask = async (s, u) => { if (!s.startsWith(A.STRATEGY_SYSTEM)) sys = s; return ask(s, u); };
  try { await L.createDraft("pv1", { origin: "manual" }); } finally { L.deps.ask = ask; }
  const u = prompts.at(-1)!;
  assert.match(u, /AUDIENCE: Head of Payments Ops at a mid-size bank/);
  assert.match(u, new RegExp(`<source id="view1" kind="note" title="Owner's view: Fintech">\\n${view}`));
  assert.match(sys, /120 to 200 words/);
  assert.doesNotMatch(sys, /shop owner/);
});

test("hashtags come from the finished post: each names something it talks about (owner, 19 Dec 2026)", () => {
  const text = "Banks spend a third of AI money on defence. Payments operations teams should count it.";
  assert.deepEqual(C.cleanTags(["#AIinBanking", "PaymentsOperations", "AIDefence"], text), ["AIinBanking", "PaymentsOperations", "AIDefence"]);
  assert.match(C.cleanTags(["AIinBanking", "CashManagement", "Payments"], text) as string, /#CashManagement/);
  assert.match(C.cleanTags(["One", "one"], text) as string, /exactly 3/);
  const sources = [{ id: "news1", kind: "news" as const, title: "T", url: "https://news.example.test/invoices", text: ARTICLE }];
  const p = C.checkPost({ ...good(), tags: ["Invoices", "FinanceTeams", "Paperless"] }, { sources, topic: TOPIC });
  assert.deepEqual(p.post?.tags, ["Invoices", "FinanceTeams", "Paperless"]);
  assert.match(C.checkPost({ ...good(), tags: ["Invoices", "Crypto", "Paperless"] }, { sources, topic: TOPIC }).problems.join(), /#Crypto/);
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

test("the team: the researcher's own stories are used, the reviewer sends work back, and hashtags come from the plan", async () => {
  brand("t1");
  const day = (ago: number) => new Date(NOW.getTime() - ago * 86400_000).toISOString().slice(0, 10);
  const lead = (n: number, p: any = {}) => ({ kind: "news", title: `Story ${n}`, url: `https://found.example.test/${n}`, published: day(1), fact: "x", whyNow: "y", second: "", ...p });
  research = { leads: [lead(1), lead(2)], tags: ["Fintech", "Invoicing", "FinanceTeams"], summary: "Searched for invoice rules" };
  reviews = [{ wrong: ["The date is missing"], weak: [], checked: "" }, { wrong: [], weak: [], checked: "Every figure" }];
  const d = await L.createDraft("t1", { origin: "manual" });
  assert.ok(d.text.endsWith("\n\n#Fintech #Invoicing #FinanceTeams") && d.text.match(/#/g)!.length === 3);
  assert.match(prompts[1], /LAST VERSION[\s\S]*The date is missing/);
  assert.equal(d.trend!.url, "https://found.example.test/1");
  assert.deepEqual([d.team!.research, d.team!.review, d.team!.rewrites, d.team!.considered.length], ["Searched for invoice rules", "Every figure", 1, 2]);
  assert.ok(!d.warnings.some((w) => /web wasn't searched/.test(w)));
  research = { ...research, leads: [lead(7), lead(8)], searchWorks: false };
  assert.ok((await L.createDraft("t1", { origin: "manual" })).warnings.some((w) => /web wasn't searched.*no web search worked/.test(w)), "a researcher whose searches all fail is not hidden");
  delete research.searchWorks;

  const forget = (id: string) => db.db.prepare("UPDATE linkedin_drafts SET data = json_remove(data, '$.card') WHERE brand_id = ?").run(id);
  // several picture ideas: the ones that fail a check are dropped, and the reviewer's choice is used
  const { card, ...words } = good();
  answers = [{ ...words, cards: [card, { ...card, object: "unicorn" }, { layout: "steps", headline: "Paper is over", steps: [{ label: "Quote" }, { label: "Invoice" }, { label: "Tax record" }], altText: "Second" }] }];
  research.leads = [lead(5), lead(6)];
  reviews = [{ best: "2", reaction: "", wrong: [], weak: [], checked: "" }];
  forget("t1"); // these check picture choice, not how pictures differ from the last posts'
  const p = await L.createDraft("t1", { origin: "manual" });
  assert.deepEqual([p.card!.headline, p.altText], ["Paper is over", "Second"]);
  assert.deepEqual(p.pictures!.map((x) => x.card.headline), ["Paper is over", card.headline], "the other good picture can be swapped in, and back");

  // a picture that doesn't show the post's subject is never used, even if it was picked; if none does, they're drawn again
  answers = [{ ...words, cards: [card, { layout: "steps", headline: "Paper is over", steps: [{ label: "Quote" }, { label: "Invoice" }, { label: "Tax record" }], altText: "Second" }] }];
  research.leads = [lead(10), lead(11)];
  reviews = [{ best: "2", offTopic: ["2"], reaction: "", wrong: [], weak: [], checked: "" }];
  forget("t1"); // these check picture choice, not how pictures differ from the last posts'
  const q = await L.createDraft("t1", { origin: "manual" });
  assert.deepEqual([q.card!.headline, q.pictures?.length ?? 0], [card.headline, 0], "and it is not offered as a swap");
  answers = [{ ...words, cards: [card] }];
  research.leads = [lead(12), lead(13)];
  reviews = [{ best: "1", offTopic: ["1"], wrong: [], weak: [], checked: "" }, { best: "1", wrong: [], weak: [], checked: "" }];
  const before = prompts.length;
  forget("t1"); // these check picture choice, not how pictures differ from the last posts'
  await L.createDraft("t1", { origin: "manual" });
  assert.ok(prompts.slice(before).some((x) => /None of the pictures shows this post's subject/.test(x)), "off-topic pictures are sent back");

  // a post the reviewer still finds untrue is never shown; style gets one rewrite
  reviews = Array.from({ length: 3 }, () => ({ wrong: ["Not in the source"], weak: [], checked: "" }));
  research.leads = [lead(3), lead(4)];
  forget("t1"); // these check picture choice, not how pictures differ from the last posts'
  await assert.rejects(L.createDraft("t1", { origin: "manual" }), /Not in the source/);
  reviews = Array.from({ length: 3 }, () => ({ wrong: [], weak: ["Sharper first line"], checked: "" }));
  forget("t1"); // these check picture choice, not how pictures differ from the last posts'
  assert.equal((await L.createDraft("t1", { origin: "manual" })).team!.rewrites, 1);
  reviews = [];

  const check = (leads: any[], readable = true) => A.researchJob({ topic: TOPIC, audience: "", date: day(0), recent: [], stories: [], used: new Set(["https://found.example.test/9"]), readable: async () => readable }).check({ ...research, leads });
  await assert.rejects(check([lead(1), lead(2, { published: day(30) })]) as any, /last 10 days/);
  assert.equal((await check([lead(1), lead(2, { kind: "report", published: day(150) })])).leads.length, 2, "a report's figures last longer than news");
  await assert.rejects(check([lead(1), lead(9)]) as any, /earlier post/);
  await assert.rejects(check([lead(1), lead(2)], false) as any, /can't read/);
  assert.match(A.checkPlan({ ...plan, tags: ["One", "one", "two words"] }, [{ id: "news1", kind: "news", title: "", text: "" }]).problem!, /3 different/);
  const src = [{ id: "news1", kind: "news" as const, title: "", text: ARTICLE }];
  assert.match(A.checkPlan({ ...plan, mention: false }, src, true).problem!, /name the product/);
  assert.match(C.checkPost({ ...good(), text: BODY.replace("Ledgerly", "It") }, { sources: src, topic: TOPIC, mention: true }).problems.join(), /Name Ledgerly/);
});

test("writing runs in the background, one at a time, and a failure is shown", async () => {
  brand("g1");
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(ok()); };
  L.startDraft("g1", { origin: "manual" });
  assert.ok(L.view("g1").writing);
  assert.throws(() => L.startDraft("g1", { origin: "manual" }), /already being written/);
  await until(() => !L.view("g1").writing);
  assert.equal(L.listDrafts("g1").length, 1);
  L.deps.read = async () => { throw new Error("offline"); };
  L.startDraft("g1", { origin: "manual" });
  await until(() => !!L.view("g1").writeError);
  assert.match(L.view("g1").writeError!, /No fresh Fintech/);
});

// ---------- approval + posting ----------
test("approval covers exactly the version seen: an edit clears it, and a stale approval posts nothing", async () => {
  brand("a1");
  connect("a1");
  const d = await L.createDraft("a1", { origin: "manual" });
  const e = await L.editDraft("a1", d.id, { text: `${d.text}\nOne more line.` });
  assert.notEqual(e.contentHash, d.contentHash);
  await assert.rejects(L.approveAndPost("a1", d.id, d.contentHash, "owner"), /changed since you opened it/);
  const g = await L.editDraft("a1", d.id, { card: { layout: "object", object: "clock", headline: "A different image" } });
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

test("an own post can use a picture from the brand library, on the profile or the page, and only that brand's", async () => {
  brand("lib1");
  brand("lib2");
  const file = path.join(DATA, "cover.jpg");
  fs.writeFileSync(file, await sharp({ create: { width: 1600, height: 900, channels: 3, background: "#204060" } }).jpeg().toBuffer());
  const at = new Date().toISOString();
  db.saveAsset({ id: "cover1", brandId: "lib1", kind: "image", url: "https://studio.example.test/files/cover.jpg", path: file, originalName: "cover.jpg", mime: "image/jpeg", size: 1, createdAt: at });
  const text = "How a letter of credit works.\n\nhttps://company.example.test/blog/lc";
  for (const id of ["lib1", L.pageOf("lib1")]) {
    const d = await L.createOwnDraft(id, { text, assetId: "cover1", altText: "A letter of credit in seven steps" }, "agent");
    assert.equal(d.card, undefined, "no card is drawn");
    assert.equal(d.altText, "A letter of credit in seven steps");
    assert.equal(d.status, "pending");
    assert.ok(d.imageUrl && d.imageSha, "the library picture is stored with the draft");
  }
  await assert.rejects(L.createOwnDraft("lib2", { text, assetId: "cover1", altText: "x" }, "agent"), /Image not found/);
  await assert.rejects(L.createOwnDraft("lib1", { text, assetId: "cover1" }, "agent"), /altText/);
});

test("a suggested time is kept with the draft, isn't approved by itself, and approving it schedules that time", async () => {
  brand("sug1");
  connect("sug1");
  const soon = new Date(Date.now() + 3 * 86400_000).toISOString();
  const d = await L.createOwnDraft("sug1", { text: "A post with a time.", card: { layout: "object", object: "clock", headline: "A post with a time" }, suggestedAt: soon }, "agent");
  assert.equal(d.suggestedAt, soon);
  assert.equal(d.status, "pending");
  assert.equal(d.scheduledAt, undefined, "a suggestion schedules nothing");
  await assert.rejects(L.createOwnDraft("sug1", { text: "x", card: { layout: "object", object: "clock", headline: "Past time here" }, suggestedAt: "2020-01-01T10:00:00Z" }, "agent"), /future/);
  await assert.rejects(L.createOwnDraft("sug1", { text: "x", card: { layout: "object", object: "clock", headline: "Too far ahead" }, suggestedAt: new Date(Date.now() + 90 * 86400_000).toISOString() }, "agent"), /within/);
  const later = new Date(Date.now() + 4 * 86400_000).toISOString();
  const e = await L.editDraft("sug1", d.id, { suggestedAt: later });
  assert.equal(e.suggestedAt, later);
  assert.equal(e.contentHash, d.contentHash, "moving the suggestion isn't a change to the post");
  assert.equal((await L.editDraft("sug1", d.id, { suggestedAt: null })).suggestedAt, undefined);
  await L.editDraft("sug1", d.id, { suggestedAt: later });
  const s = await L.approveAndPost("sug1", d.id, e.contentHash, "owner", later);
  assert.equal(s.status, "scheduled");
  assert.equal(s.scheduledAt, later);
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

test("scheduling: the approval covers the time, the post goes out once when it comes, and nothing unapproved or late is posted", async () => {
  brand("s1");
  connect("s1", 30);
  const d = await L.createDraft("s1", { origin: "manual" });
  assert.equal(d.trend!.url, "https://news.example.test/invoices");
  const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
  await assert.rejects(L.approveAndPost("s1", d.id, d.contentHash, "owner", inHours(-1)), /in the future/);
  await assert.rejects(L.approveAndPost("s1", d.id, d.contentHash, "owner", "tomorrow"), /in the future/);
  await assert.rejects(L.approveAndPost("s1", d.id, d.contentHash, "owner", inHours(24 * 40)), /connection ends/);
  const at = inHours(24);
  const s = await L.approveAndPost("s1", d.id, d.contentHash, "owner", at);
  assert.equal(s.status, "scheduled");
  assert.notEqual(s.contentHash, d.contentHash, "the time is part of what was approved");
  assert.deepEqual(L.calendar("s1", inHours(0), inHours(48)).map((i) => [i.id, i.status, i.at]), [[d.id, "scheduled", at]]);
  await assert.rejects(L.editDraft("s1", d.id, { text: "Changed" }), /can't be edited/);
  assert.throws(() => L.skipDraft("s1", d.id), /can't be skipped/);
  await L.publishDue(new Date(Date.parse(at) - 60_000));
  assert.equal(posts().length, 0);

  // cancelling needs a new approval, of the plain version again
  const p = L.unschedule("s1", d.id);
  assert.deepEqual([p.status, p.approval, p.scheduledAt, p.contentHash], ["pending", undefined, undefined, d.contentHash]);
  await L.approveAndPost("s1", d.id, d.contentHash, "owner", at);
  await Promise.all([L.publishDue(new Date(Date.parse(at) + 1000)), L.publishDue(new Date(Date.parse(at) + 1000))]);
  assert.equal(posts().length, 1, "two processes, one post");
  assert.equal(L.getDraft("s1", d.id).status, "posted");

  // something changed the time behind the approval's back; Studio was off; LinkedIn refused
  const again = async (id: string) => { brand(id); connect(id, 30); const x = await L.createDraft(id, { origin: "manual" }); return L.approveAndPost(id, x.id, x.contentHash, "owner", at); };
  const t = await again("s2");
  db.db.prepare("UPDATE linkedin_drafts SET data = json_set(data, '$.scheduledAt', ?) WHERE id = ?").run(new Date(Date.parse(at) - 3600_000).toISOString(), t.id);
  const late = await again("s3");
  mails = [];
  await L.publishDue(new Date(Date.parse(at) - 3000_000));
  assert.match(L.getDraft("s2", t.id).error!, /no longer matched/);
  await L.publishDue(new Date(Date.parse(at) + 5 * 3600_000));
  assert.match(L.getDraft("s3", late.id).error!, /was off/);
  assert.equal(posts().length, 1);
  const refused = await again("s4");
  postReply = () => json({ message: "No" }, 403);
  await L.publishDue(new Date(Date.parse(at) + 1000));
  const f = L.getDraft("s4", refused.id);
  assert.deepEqual([f.status, f.scheduledAt, f.approval], ["failed", undefined, undefined]);
  assert.equal(mails.length, 3, "the owner hears about each one");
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

// ---------- company page ----------
const SITE = "We set up and upgrade trade finance systems for banks. Our team has finished projects in 6 countries. A letter of credit is refused when a name is written differently on the invoice. Client names stay private, and the work is done by certified consultants.";
const pagePost = () => ({ ...good(), text: "One misspelled name can stop a payment.\n\nBanks refuse a letter of credit when a name is written differently on the invoice. We set up and upgrade the systems that check this for banks.\n\nRead the names aloud before you send the papers.", card: { layout: "object", headline: "One letter stopped the payment", object: "receipt" }, evidence: [{ claim: "refused", sourceId: "site1", quote: "refused when a name is written differently on the invoice" }] });
function companyPage(id: string, settings: any = {}) {
  brand(id);
  L.deps.site = async () => SITE;
  L.setSettings(L.pageOf(id), { page: { name: "Sample Company", url: "https://www.linkedin.com/company/1234567/admin/dashboard/" }, rules: "Countries may be named, banks never.", timezone: "Asia/Karachi", topics: [{ name: "Trade", brief: "Trade finance", feeds: [], pages: ["https://company.example.test/a", "https://company.example.test/b"] }], ...settings });
  return L.pageOf(id);
}

test("company page: own topics, drafts and days; its posts come from the company's own pages and never repeat the profile's stories", async () => {
  const p = companyPage("p1");
  assert.deepEqual([L.settingsOf(p).days, L.settingsOf("p1").days.length, L.settingsOf("p1").topics[0].id], [[2, 4], 7, "fintech"]);
  assert.throws(() => L.setSettings(p, { topics: [{ name: "X", feeds: [] }] }), /company's own website/);
  const mine = await L.createDraft("p1", { origin: "manual" });
  let told = "";
  const ask = L.deps.ask;
  L.deps.ask = async (sys, u) => { told += sys + u; return ask(sys, u); };
  answers = [pagePost()];
  const d = await L.createDraft(p, { origin: "manual" });
  assert.ok(told.includes("COMPANY PAGE OF Sample Company") && told.includes("banks never"));
  assert.ok(told.includes(mine.text.split("\n")[0]), "the profile's posts are listed as recent");
  assert.ok(!told.includes(mine.trend!.url), "a story already told on the profile isn't offered again");
  assert.deepEqual([d.sources.map((s) => s.kind), L.listDrafts("p1").length, L.listDrafts(p).length], [["site"], 1, 1]);
  assert.throws(() => L.getDraft("p1", d.id), /not found/);
  const check = (x: any) => C.checkPost({ ...pagePost(), ...x }, { sources: [{ id: "site1", kind: "site", title: "", text: SITE }, { id: "news1", kind: "news", title: "", text: ARTICLE }], topic: TOPIC, company: true }).problems.join();
  assert.equal(check({}), "");
  assert.match(check({ text: pagePost().text.replace("We set", "I set") }), /never "I"/);
  assert.match(check({ evidence: good().evidence }), /quote from a site source/);

  // the same picture design never comes twice in a row when there's another
  const { card: same, ...words } = pagePost();
  answers = [{ ...words, cards: [same, { layout: "paper", headline: "Who checked this?", title: "Invoice", rows: [{ label: "Name", value: "Wrong" }, { label: "Goods", value: "Right" }], blank: "Checked by", note: "Nobody." }] }];
  const second = await L.createDraft(p, { origin: "manual" });
  assert.equal(second.card!.layout, "paper");
  L.skipDraft(p, second.id);

  // twice a week: Tuesday and Thursday
  L.setSettings(p, { enabled: true, time: "08:00" });
  mails = [];
  for (const date of ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]) { answers = [pagePost()]; db.db.prepare("UPDATE linkedin_drafts SET data = json_remove(data, '$.card') WHERE brand_id = ?").run(p); await L.linkedinTick(new Date(`${date}T04:00:00Z`)); }
  assert.equal(L.listDrafts(p).length, 4);
  assert.ok(mails.every((m) => m.subject.startsWith("Approve the company page post") && m.html.includes("on=page")) && mails.length === 2);
  assert.deepEqual(mails[0].to, ["owner@example.test"], "the profile's address is used when the page has none");
  L.setSettings(p, { enabled: false });
  const two = [TOPIC, { ...TOPIC, id: "b" }];
  assert.notEqual(C.topicFor(two, "2026-12-08", [2, 4])!.id, C.topicFor(two, "2026-12-10", [2, 4])!.id);
});

test("company page without LinkedIn's approval: an approved post waits for the owner, with one reminder at its time", async () => {
  const p = companyPage("p2");
  connect("p2");
  answers = [pagePost()];
  const d = await L.createDraft(p, { origin: "manual" });
  await assert.rejects(L.approveAndPost(p, d.id, "old", "owner"), /changed since/);
  const at = new Date(Date.now() + 3600_000).toISOString();
  assert.equal((await L.approveAndPost(p, d.id, d.contentHash, "owner", at)).status, "ready");
  await assert.rejects(L.editDraft(p, d.id, { text: "Changed" }), /can't be edited/);
  assert.deepEqual(L.calendar("p2", "", "").map((i) => [i.id, i.status, i.page]), [[d.id, "ready", true]]);
  mails = [];
  await L.publishDue();
  assert.equal(mails.length, 0);
  const due = new Date(Date.parse(at) + 5 * 3600_000);
  await Promise.all([L.publishDue(due), L.publishDue(due)]);
  await L.publishDue(due);
  assert.deepEqual([mails.length, mails[0].subject.startsWith("Time to post on the company page")], [1, true]);
  assert.equal(L.unschedule(p, d.id).remindedAt, undefined);
  await L.approveAndPost(p, d.id, d.contentHash, "owner");
  assert.equal(L.markPosted(p, d.id).status, "posted");
  assert.throws(() => L.markPosted(p, d.id), /isn't waiting/);
  assert.equal(calls.length, 0, "nothing was sent to LinkedIn");
});

test("company page once LinkedIn allows it: posts as the organization, and never through the profile's connection", async () => {
  const p = companyPage("p3");
  connect(p);
  db.db.prepare("UPDATE linkedin_accounts SET member_id = '1234567' WHERE brand_id = ?").run(p);
  answers = [pagePost()];
  const d = await L.createDraft(p, { origin: "manual" });
  assert.equal((await L.approveAndPost(p, d.id, d.contentHash, "owner")).status, "posted");
  const sent = calls.find((c) => c.url.endsWith("/rest/posts"))!.body;
  assert.deepEqual([sent.author, sent.content.media.id, sent.lifecycleState, posts().length], ["urn:li:organization:1234567", "urn:li:image:1", "PUBLISHED", 0]);
  assert.ok(sent.commentary.endsWith("#Fintech #Invoicing #FinanceTeams"));
  assert.equal(littleText("Pay (now) #Fintech a_b C# *x*"), "Pay \\(now\\) #Fintech a\\_b C\\# \\*x\\*");
  db.deleteBrand("p3");
  assert.equal(L.listDrafts(p).length, 0, "deleting the brand deletes its page posts");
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

    // the page has its own app and permission, and an API token can't approve there either
    companyPage("h2");
    assert.equal((await hit("POST", "/api/brands/h2/linkedin-page/connect")).status, 409, "the profile's app isn't used");
    assert.equal((await hit("PUT", "/api/linkedin/app", { clientId: "test-page-app", clientSecret: "test-page-secret", page: true })).status, 200);
    const pageUrl = new URL(((await (await hit("POST", "/api/brands/h2/linkedin-page/connect")).json()) as any).url);
    assert.deepEqual([pageUrl.searchParams.get("client_id"), pageUrl.searchParams.get("scope")], ["test-page-app", "w_organization_social"]);
    scope = "w_organization_social";
    assert.match((await hit("GET", `/api/linkedin/callback?code=c&state=${pageUrl.searchParams.get("state")}`)).headers.get("location")!, /on=page&connected=1/);
    assert.equal((db.db.prepare("SELECT member_id FROM linkedin_accounts WHERE brand_id = 'h2:page'").get() as any).member_id, "1234567");
    assert.equal((await hit("GET", "/api/brands/h2:page/linkedin")).status, 404);
    for (const a of ["approve", "posted", "unschedule"]) assert.equal((await hit("POST", `/api/brands/h2/linkedin-page/drafts/x/${a}`, {}, "agent-token")).status, 403);

    const d = await L.createDraft("h1", { origin: "manual" });
    for (const p of [`/api/brands/h1/linkedin/drafts/${d.id}/approve`, `/api/brands/h1/linkedin/drafts/${d.id}/unschedule`, "/api/brands/h1/linkedin/connect"]) assert.equal((await hit("POST", p, { contentHash: d.contentHash }, "agent-token")).status, 403);
    assert.equal(posts().length, 0);
    const own: any = await (await hit("POST", "/api/brands/h1/linkedin/drafts", { text: "Written by an assistant on another machine.", card: { layout: "object", object: "chip", headline: "A short idea" } }, "agent-token")).json();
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

test("approving from the inbox schedules the post in the next free slot: one post a day, on posting days", () => {
  brand("slots", { days: [2, 4, 6], time: "08:00" });
  const now = new Date("2026-12-14T06:00:00Z"); // Monday 11:00 in Karachi
  assert.equal(L.nextSlot("slots", { id: "a" }, new Date("2026-12-18T06:00:00Z")), "2026-12-19T05:00:00.000Z", "after Friday's slot: Saturday, a drafting day");
  assert.equal(L.nextSlot("slots", { id: "a" }, new Date("2026-12-19T06:00:00Z")), "2026-12-21T05:00:00.000Z", "Sunday is neither, so Monday");
  assert.equal(L.nextSlot("slots", { id: "a" }, now), "2026-12-15T05:00:00.000Z", "Tuesday 10:00 Karachi");
  const at = new Date().toISOString();
  const taken = { id: "b", brandId: "slots", date: "2026-12-15", text: "x", altText: "", hooks: [], sources: [], evidence: [], warnings: [], status: "scheduled", scheduledAt: "2026-12-15T05:00:00.000Z", contentHash: "", createdAt: at, updatedAt: at };
  db.db.prepare("INSERT INTO linkedin_drafts(id, brand_id, status, data, created_at) VALUES(?, ?, ?, ?, ?)").run("b", "slots", "scheduled", JSON.stringify(taken), at);
  assert.equal(L.nextSlot("slots", { id: "a" }, now), "2026-12-16T05:00:00.000Z", "Tuesday is taken, so Wednesday (any working day)");
  assert.equal(L.nextSlot("slots", { id: "a", suggestedAt: "2026-12-19T09:00:00.000Z" }, now), "2026-12-19T09:00:00.000Z", "a free suggested time is kept");
});

test("a past-project post gets room for its lesson and must end on a question for a named reader (owner, 18 Dec 2026)", () => {
  const note = "Enrollment and payment were two separate steps for an online education business. I built a custom learning platform that joined them. It took 10 weeks. The client said: \"The enrollment and payment process is much more convenient for both our team and our students.\"";
  const sources = [{ id: "note1", kind: "note" as const, title: "Owner's past project: x", text: note }];
  const topic = { ...TOPIC, cases: [note] };
  const story = (end: string) => `Enrollment and payment were two separate steps.\n\nFor an online education business, I built a custom learning platform that joined them into one smooth flow. It took 10 weeks.\n\nThe client said: "The enrollment and payment process is much more convenient for both our team and our students."\n\nSometimes the biggest improvement isn't a new feature. It's removing a step that never needed to be there in the first place.\n\n${end}`;
  const run = (text: string) => C.checkPost({ ...good(), text, card: { layout: "steps", headline: "Sign-up and payment in one step", steps: [{ label: "Enroll" }, { label: "Pay" }, { label: "Start" }] }, altText: "A card", evidence: [{ claim: "10 weeks", sourceId: "note1", quote: "It took 10 weeks" }] }, { sources, topic }).problems.join(" | ");
  assert.equal(run(story("A question for business owners: where in your customer journey do people have to leave your platform to pay? That's often your easiest win.")), "");
  assert.match(run(story("That's often your easiest win for conversions and for customer experience.")), /question/);
  assert.match(run("Enrollment and payment were two steps. I joined them. It took 10 weeks. Where do your customers leave to pay?"), /write 80 to 150/);
  assert.match(C.CASE_POST, /lesson/);
});
