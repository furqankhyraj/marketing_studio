// Personalised offers: approval (any edit unapproves), shadow drafts, live private reply with a tracked link, only
// approved offer text (numbers checked), risky comments left alone, one private reply per comment, cooldown and caps,
// single-use Shopify codes, order attribution by code and UTM, the Instagram messaging webhook (signature, verify
// handshake, DMs / story replies / mentions), Shopify discount input shape, and the engagement audience plan.
// Instagram, Shopify and Claude are stubbed; nothing real is called.
// Run: cd server && npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "offers-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";

const O = await import("../src/offers.ts");
const K = await import("../src/kb.ts");
const W = await import("../src/meta-webhook.ts");
const S = await import("../src/shopify.ts");
const MW = await import("../src/meta-ads/write.ts");
const MG = await import("../src/meta-ads/graph.ts");
const db = await import("../src/db.ts");
const { commentPollTick } = await import("../src/workers.ts");
const express = (await import("express")).default;

type Cm = { id: string; text: string; username: string; timestamp: string };
const igComments = new Map<string, Cm[]>();
let calls: { url: string; method: string; body: any }[] = [];
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const u = new URL(url);
    if (u.hostname === "127.0.0.1") return realFetch(input, init);
    const method = (init.method ?? "GET").toUpperCase();
    let body: any = init.body;
    try {
      body = JSON.parse(body);
    } catch {
      /* ignore */
    }
    calls.push({ url, method, body });
    const parts = u.pathname.split("/").filter(Boolean);
    if (method === "GET" && parts[2] === "media") return json({ data: [{ id: `m-${parts[1]}`, timestamp: new Date().toISOString() }] });
    if (method === "GET" && parts[2] === "comments") return json({ data: igComments.get(parts[1]) ?? [] });
    if (method === "POST" && parts[2] === "replies") return json({ id: `r-${parts[1]}` });
    if (method === "POST" && parts[2] === "messages") return json({ recipient_id: "x", message_id: "y" });
    return json({ error: { message: `unhandled ${method} ${url}` } }, 500);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  try {
    db.db.close();
  } catch {
    /* ignore */
  }
  fs.rmSync(DATA, { recursive: true, force: true });
});
let modelReply: any;
let codesMade: any[] = [];
let dms: { to: string; text: string }[] = [];
beforeEach(() => {
  calls = [];
  codesMade = [];
  dms = [];
  O.deps.available = () => true;
  O.deps.ask = async () => modelReply;
  O.deps.createCode = async (_b: string, o: any) => {
    codesMade.push(o);
    return { id: `gid://shopify/DiscountCodeNode/${codesMade.length}`, code: o.code };
  };
  O.deps.sendDm = async (_b: string, to: string, text: string) => {
    dms.push({ to, text });
    return {};
  };
});
const privateReplies = () => calls.filter((c) => c.method === "POST" && c.url.endsWith("/messages") && c.body?.recipient?.comment_id);
const soon = () => new Date(Date.now() + 1000).toISOString();
const now = new Date().toISOString();
const SALE = { id: "sale1212", name: "12.12", offerText: "12.12 sale: buy 2 tees, get 50% off", terms: "Till 12 Dec", active: true };
async function brand(id: string, opts: { live?: boolean; codes?: boolean; templates?: any[] } = {}) {
  db.saveBrand({ id, name: id, website: "https://shop.example.test", analysisStatus: "done", igConnected: true, igUserId: `ig${id}`, createdAt: now, updatedAt: now, brain: { claimsToAvoid: ["officially licensed"] } as any } as any);
  db.setIgCreds(id, { token: "IGAA_test_token_not_real", username: "shop_official" });
  K.upsertFact(id, { title: "Wolves Tee", text: "Price on the website: Rs.2200.", url: "https://shop.example.test/products/wolves", kind: "product" });
  K.approveKb(id, "owner");
  O.setOffers(id, { templates: opts.templates ?? [SALE], codes: !!opts.codes }, true);
  O.approveOffers(id, "owner");
  O.setOffers(id, { enabled: true }, false);
  if (opts.live) O.setOffers(id, { mode: "live", skipShadowDay: true }, true);
}
const wolvesFact = (id: string) => K.getKb(id).facts.find((f) => f.title === "Wolves Tee")!.id;

test("approval: offers run only once approved; any edit (or switching codes on) needs approval again; live and codes are owner-only", async () => {
  await brand("a1");
  assert.ok(O.offersApproved(O.offersOf(db.getBrand("a1")!)));
  O.setOffers("a1", { templates: [{ ...SALE, offerText: "12.12: buy 2, get 60% off" }] }, false);
  assert.equal(O.offersApproved(O.offersOf(db.getBrand("a1")!)), false);
  assert.throws(() => O.setOffers("a1", { codes: true }, false), /owner/);
  assert.throws(() => O.setOffers("a1", { mode: "live", skipShadowDay: true }, false), /owner/);
  assert.throws(() => O.setOffers("a1", { mode: "live", skipShadowDay: true }, true), /Approve the offers first/);
  assert.throws(() => O.cleanTemplate({ name: "x", offerText: "y", unique: { percentage: 50, amount: 100, expiresDays: 7 } }), /exactly one/);
  assert.throws(() => O.cleanTemplate({ name: "x", offerText: "y", link: "http://insecure" }), /https/);
});

test("shadow (default): a commenter's offer is drafted with a tracked link; nothing is sent", async () => {
  await brand("s1");
  modelReply = (id: string) => id;
  O.deps.ask = async () => ({ decision: "answer", reply: "Wolves tee pasand aayi? 12.12 sale: buy 2 tees, get 50% off 🖤", factIds: ["offer:sale1212", wolvesFact("s1")] });
  igComments.set("m-igs1", [{ id: "c1", text: "🔥🔥 wolves wali chahiye", username: "ali", timestamp: soon() }]);
  await commentPollTick();
  assert.equal(privateReplies().length, 0);
  const [o] = O.listOfferLog("s1");
  assert.equal(o.status, "drafted");
  assert.equal(o.channel, "comment_dm");
  assert.equal(o.templateId, "sale1212");
  assert.match(o.link!, /^https:\/\/shop\.example\.test\/products\/wolves\?utm_source=instagram&utm_medium=comment_dm&utm_campaign=offer-sale1212&utm_content=ol_/);
});

test("live: one private reply with message + code + link; invented numbers, risky comments and repeat people get nothing", async () => {
  await brand("l1", { live: true });
  O.deps.ask = async (_s: string, user: string) =>
    /60%/.test(user) ? {} : /kitne/.test(user) ? { decision: "answer", reply: "Buy 2 tees, get 60% off!", factIds: ["offer:sale1212"] } : { decision: "answer", reply: "12.12 sale: buy 2 tees, get 50% off 🖤", factIds: ["offer:sale1212"] };
  igComments.set("m-igl1", [
    { id: "d1", text: "love this", username: "sara", timestamp: soon() },
    { id: "d2", text: "kitne ki hai?", username: "zara", timestamp: soon() },
    { id: "d3", text: "worst quality, fraud", username: "ahmed", timestamp: soon() },
  ]);
  await commentPollTick();
  const sent = privateReplies();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.recipient.comment_id, "d1");
  assert.match(sent[0].body.message.text, /^12\.12 sale: buy 2 tees, get 50% off 🖤\n\nhttps:\/\/shop\.example\.test/);
  const log = O.listOfferLog("l1");
  assert.match(log.find((o) => o.recipient === "zara")!.reason!, /numbers not in the cited facts: 60/);
  assert.match(log.find((o) => o.recipient === "ahmed")!.reason!, /left for a person: complaint/);
  assert.equal(db.listComments("l1").find((c) => c.igCommentId === "d1")!.dmSent, true);
  assert.ok(db.listBrandEvents("l1").some((e) => e.action === "offer_sent" && e.actor === "system"));
  // same person again within the cooldown: nothing at all
  calls = [];
  igComments.set("m-igl1", [{ id: "d4", text: "again 😍", username: "SARA", timestamp: soon() }]);
  await commentPollTick();
  assert.equal(privateReplies().length, 0);
});

test("one private reply per comment: no offer when the auto-answer or quiz already used it", async () => {
  await brand("p1", { live: true });
  O.deps.ask = async () => ({ decision: "answer", reply: "12.12 sale: buy 2 tees, get 50% off", factIds: ["offer:sale1212"] });
  const tp = soon();
  const c: any = { id: "x", brandId: "p1", igCommentId: "z1", igMediaId: "m", username: "u", text: "nice", replied: false, dmSent: true, createdAt: tp, commentedAt: tp };
  await O.offerForComment(db.getBrand("p1")!, undefined, c);
  assert.equal(O.listOfferLog("p1").length, 0);
  assert.equal(privateReplies().length, 0);
});

test("single-use Shopify codes: made at send time from the approved template; orders are attributed by code or UTM", async () => {
  await brand("u1", { live: true, codes: true, templates: [{ ...SALE, unique: { percentage: 50, minQuantity: 2, expiresDays: 7, prefix: "HL" } }] });
  O.deps.ask = async () => ({ decision: "answer", reply: "12.12 sale: buy 2 tees, get 50% off", factIds: ["offer:sale1212"] });
  const t = soon();
  const c: any = { id: "x", brandId: "u1", igCommentId: "k1", igMediaId: "m", username: "nida", text: "😍", replied: false, dmSent: false, createdAt: t, commentedAt: t };
  await O.offerForComment(db.getBrand("u1")!, undefined, c);
  assert.equal(codesMade.length, 1, JSON.stringify(O.listOfferLog("u1")));
  assert.equal(codesMade[0].percentage, 50);
  assert.equal(codesMade[0].minQuantity, 2);
  assert.match(codesMade[0].code, /^HL-C[A-HJ-NP-Z2-9]{6}$/);
  const o = O.listOfferLog("u1")[0];
  assert.equal(o.code, codesMade[0].code);
  assert.match(privateReplies()[0].body.message.text, new RegExp(`Code: ${o.code} \\(one use, till \\d{4}-\\d{2}-\\d{2}\\)`));
  const hit = O.attributeOrder("u1", { name: "#1042", codes: [o.code!.toLowerCase()], total: "4400.00", currency: "PKR" });
  assert.equal(hit?.attributed?.via, "code");
  assert.equal(O.attributeOrder("u1", { name: "#1043", codes: [o.code!] }), undefined, "attributed once");
  const stats = O.offerStats("u1");
  assert.deepEqual(stats[0], { channel: "comment_dm", templateId: "sale1212", sent: 1, drafted: 0, orders: 1, revenue: 4400 });

  // UTM attribution (no code)
  await brand("u2", { live: true });
  const t2 = soon();
  const c2: any = { ...c, brandId: "u2", igCommentId: "k2", dmSent: false, createdAt: t2, commentedAt: t2 };
  await O.offerForComment(db.getBrand("u2")!, undefined, c2);
  const o2 = O.listOfferLog("u2")[0];
  const viaUtm = O.attributeOrder("u2", { name: "#2001", codes: [], landingSite: `/products/wolves?utm_source=instagram&utm_content=${o2.id}` });
  assert.equal(viaUtm?.attributed?.via, "utm");
});

test("Shopify discount input: all buyers, percentage as 0–1, min quantity as a string, one use", () => {
  const d = S.discountInput({ code: "HL-CABC123", title: "t", percentage: 50, minQuantity: 2, endsAt: "2026-12-12T00:00:00.000Z" }, new Date("2026-12-02T00:00:00Z"));
  assert.deepEqual(d.context, { all: "ALL" });
  assert.deepEqual(d.customerGets, { value: { percentage: 0.5 }, items: { all: true } });
  assert.deepEqual(d.minimumRequirement, { quantity: { greaterThanOrEqualToQuantity: "2" } });
  assert.equal(d.usageLimit, 1);
  assert.equal(d.appliesOncePerCustomer, true);
  assert.deepEqual(S.discountInput({ code: "X", title: "t", amount: 500, endsAt: "2026-12-12T00:00:00Z" }).customerGets.value, { discountAmount: { amount: "500.00", appliesOnEachItem: false } });
});

test("Instagram messaging webhook: verify handshake, signature, DMs / story replies / mentions → offers by DM; echoes ignored", async () => {
  await brand("w1", { live: true });
  db.setSetting("fbAppSecret", "app_secret_test_not_real");
  O.setOffers("w1", { dms: true }, true);
  O.deps.ask = async () => ({ decision: "answer", reply: "12.12 sale: buy 2 tees, get 50% off", factIds: ["offer:sale1212"] });
  const app = express();
  W.registerMetaWebhook(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/meta/webhook`;
  try {
    const token = W.verifyToken();
    const ok = await fetch(`${base}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=12345`);
    assert.equal(await ok.text(), "12345");
    assert.equal((await fetch(`${base}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status, 403);
    const ts = Date.now();
    const payload = JSON.stringify({
      object: "instagram",
      entry: [{ id: "igw1", time: ts, messaging: [
        { sender: { id: "IGSID1" }, recipient: { id: "igw1" }, timestamp: ts, message: { mid: "m1", text: "price kya hai?" } },
        { sender: { id: "IGSID2" }, recipient: { id: "igw1" }, timestamp: ts, message: { mid: "m2", text: "🔥", reply_to: { story: { id: "s", url: "u" } } } },
        { sender: { id: "igw1" }, recipient: { id: "IGSID1" }, timestamp: ts, message: { mid: "m3", text: "echo", is_echo: true } },
      ] }],
    });
    const sig = "sha256=" + crypto.createHmac("sha256", "app_secret_test_not_real").update(payload).digest("hex");
    assert.equal((await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": "sha256=" + "0".repeat(64) }, body: payload })).status, 401);
    assert.equal((await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig }, body: payload })).status, 200);
    await new Promise((r) => setTimeout(r, 150));
    // a retry of the same delivery changes nothing
    await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig }, body: payload });
    await new Promise((r) => setTimeout(r, 150));
  } finally {
    server.close();
  }
  assert.deepEqual(dms.map((d) => d.to).sort(), ["IGSID1", "IGSID2"]);
  const log = O.listOfferLog("w1");
  assert.deepEqual(log.map((o) => o.channel).sort(), ["dm", "story_reply"]);
  assert.deepEqual(W.parseMessages({ object: "instagram", entry: [{ id: "igw1", messaging: [{ sender: { id: "A" }, message: { mid: "q", attachments: [{ type: "story_mention", payload: { url: "u" } }] } }] }] })[0].kind, "story_mention");
});

test("engagement audience: Instagram account events over N days, previewed, costs nothing", async () => {
  const fake: any = async (method: string, p: string[]) => {
    if (method === "GET" && p[0] === "4242") return { instagram_business_account: { id: "17841400000000001" } };
    throw new Error("no");
  };
  const g = new MG.MetaGraph(fake, { sleep: async () => {} });
  const plan = await MW.planCreateIgEngagementAudience(g, { id: "act_1", name: "A", currency: "PKR", status: "ACTIVE" }, { pageId: "4242" }, { name: "IG engagers 30d", days: 30, events: ["ig_business_profile_engaged", "ig_organic_save"] });
  const params = plan.request.params as any;
  const rule = JSON.parse(params.rule);
  assert.equal(rule.inclusions.rules.length, 2);
  assert.deepEqual(rule.inclusions.rules[0].event_sources, [{ id: "17841400000000001", type: "ig_business" }]);
  assert.equal(rule.inclusions.rules[0].retention_seconds, 30 * 86400);
  assert.deepEqual(rule.inclusions.rules[1].filter.filters[0], { field: "event", operator: "eq", value: "ig_organic_save" });
  assert.equal(params.prefill, 1);
  await assert.rejects(MW.planCreateIgEngagementAudience(g, { id: "act_1", name: "A", currency: "PKR", status: "ACTIVE" }, { pageId: "4242" }, { name: "x", days: 900 }), /1–730/);
  await assert.rejects(MW.planCreateIgEngagementAudience(g, { id: "act_1", name: "A", currency: "PKR", status: "ACTIVE" }, { pageId: "4242" }, { name: "x", events: ["likers_list"] }), /Unknown/);
});
