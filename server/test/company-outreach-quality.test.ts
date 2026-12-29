// Quality emails: the gap is proven from the store's own product data, only online stores are written to, and bulk emails wait.
// Made-up stores; websites, mail server and Claude are local stand-ins.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startStandIn } from "./standin-api.ts";
import { startMail } from "./mail-standin.ts";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-quality-test-"));
const api = await startStandIn();
process.env.ANTHROPIC_BASE_URL = api.url;
for (const k of ["RESEND_API_KEY", "SMTP_HOST", "MAIL_FROM", "CLAUDE_CODE_OAUTH_TOKEN"]) delete process.env[k];
process.env.ANTHROPIC_API_KEY = "test-key";
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-02T15:30:00Z") }); // a Wednesday, 10:30 in New York
const server = await startMail("owner@example.test", "test-password");
const db = await import("../src/db.ts");
const M = await import("../src/company/mailbox.ts");
const O = await import("../src/company/outreach.ts");
const A = await import("../src/company/outreach-auto.ts");
const F = await import("../src/company/store-finding.ts");
const Q = await import("../src/company/outreach-quality.ts");
const { net } = await import("../src/web/read.ts");
A.mailDns.takes = async () => "yes";
after(() => {
  api.close();
  server.close();
  setTimeout(() => process.exit(), 200).unref();
});

const sites: Record<string, string> = {};
net.gapMs = 0;
net.get = async (url, o) => {
  const u = new URL(url);
  if (u.pathname !== "/robots.txt") await o?.onHop?.(u);
  const body = sites[u.pathname === "/" ? u.host : u.host + u.pathname];
  return { url, type: "text/html", status: body === undefined ? 404 : 200, body: body ?? "" };
};
const ABOUT = "Hang it near a window, fill it with sugar water and watch the birds come back every morning. Thrown by hand in our own workshop.";
const product = (title: string, media: string[], x: object = {}) => JSON.stringify({ title, available: true, description: `<p>${ABOUT}</p>`, media: media.map((media_type) => ({ media_type })), ...x });
const PHOTOS = ["image", "image", "image", "image"];
/** A made-up Shopify store whose best sellers are these products, in this order. */
function store(host: string, name: string, products: Record<string, string>, pages: Record<string, string> = {}, country = "US") {
  sites[`${host}/meta.json`] = JSON.stringify({ name, country });
  sites[host] = `<html><body><script src="https://cdn.shopify.com/x.js"></script><h1>${name}</h1><p>${"Handmade pots from a made-up workshop. ".repeat(12)}</p><a href="/collections/best-sellers">Best sellers</a></body></html>`;
  sites[`${host}/collections/best-sellers`] = Object.keys(products).map((h) => `<a href="/products/${h}?variant=1">x</a>`).join("");
  for (const [h, body] of Object.entries(products)) {
    sites[`${host}/products/${h}.js`] = body;
    sites[`${host}/products/${h}`] = pages[h] ?? "<html><body>A product page</body></html>";
  }
  return `https://${host}`;
}

test("the gap: the first product with photos and no video, and another one that has a video", async () => {
  const site = store("clay.example", "Clay Shed", { card: product("Gift Card", PHOTOS), clock: product("Tide Clock", ["image", "video"]), feeder: product("Hummingbird Feeder", PHOTOS), mug: product("Mug", PHOTOS) });
  const f = (await F.findGap(site))!;
  assert.deepEqual([f.product, f.photos, f.from, f.other, f.url], ["Hummingbird Feeder", 4, "best sellers", "Tide Clock", "https://clay.example/products/feeder"]);
  assert.match(F.findingNotes(f), /4 photos and no video/);
});

test("no gap when it can't be proven: a video in the page itself, no media list, sold out, few photos, or nothing said about it", async () => {
  const none = async (host: string, body: string, page?: string) => assert.equal(await F.findGap(store(host, "Clay Shed", { pot: body }, page ? { pot: page } : {})), undefined, host);
  await none("a.example", product("Pot", PHOTOS), '<iframe src="https://www.youtube.com/embed/abc"></iframe>');
  await none("b.example", JSON.stringify({ title: "Pot", available: true, description: ABOUT, images: ["a", "b", "c"] }));
  await none("c.example", product("Pot", PHOTOS, { available: false }));
  await none("d.example", product("Pot", ["image"]));
  await none("e.example", product("Pot", PHOTOS, { description: "A pot." }));
  await none("f.example", product("Pot", [...PHOTOS, "external_video"]));
});

const FOUND = { country: "US", at: "", product: "Hummingbird Feeder", url: "", photos: 4, about: ABOUT, from: "best sellers" as const, other: "Tide Clock" };
const GOOD = { seen: "Your Tide Clock page has a video, but the Hummingbird Feeder page only has photos.", idea: "A short video could open on a bird landing at the feeder by a window, with the sugar water going in just before.", ask: "Want me to make a sample one for the feeder and send it over?", subject: "hummingbird feeder video" };
test("the writer's parts: what code refuses", () => {
  const bad = (x: object) => Q.partsProblem({ ...GOOD, ...x }, FOUND);
  assert.equal(bad({}), undefined);
  assert.match(bad({ seen: "One of your pages has photos and no video." })!, /Name the product/);
  assert.match(bad({ idea: "It would boost your orders." })!, /boost/);
  assert.match(bad({ idea: "It has sold 900 times." })!, /numbers/);
  assert.match(bad({ ask: "Can we book a call this week?" })!, /offers to make a sample and send it/);
  assert.match(bad({ ask: "Want me to send a free sample?" })!, /not a call/);
  // a product named after its store, with a number in it, may be named in the offer
  assert.equal(Q.partsProblem({ seen: "The DF64 grinder page has photos and no video.", idea: "It could open on beans going in.", ask: "Want me to make a short sample of the DF64 grinder and send it over?", subject: "df64 grinder video" }, { ...FOUND, product: "DF64 Gen 2 Grinder" }), undefined);
  assert.deepEqual(['""', "“”", "None.", " ", "N/A", "made of oak"].map(Q.said), ["", "", "", "", "", "made of oak"]);
});

test("quality emails: only online stores are written to, booked bulk emails wait, and a store with no gap costs no Claude run", async () => {
  db.setSetting("timezone", "Asia/Karachi");
  db.setSetting("limit:finder.refillBelow", "0");
  db.setSetting("limit:outreach.writeAtOnce", "1");
  await M.saveMailSettings({ address: "owner@example.test", name: "Owner", signature: "Test Owner", imapHost: "127.0.0.1", imapPort: server.imapPort, smtpHost: "127.0.0.1", smtpPort: server.smtpPort, password: "test-password" });
  const put = (x: object) => (O.put({ id: `q${O.all().length}`, state: "new", at: new Date().toISOString(), score: 1, country: "US", region: "OH", trade: "Online store", city: "Testville", phone: "", company: "", found: "", offer: "AI video ads", jobs: "", signals: { at: "", pages: 1, platform: "Shopify" }, ...x } as any), O.all().at(-1)!.id);
  const good = put({ name: "Clay Shed", website: "https://clay.example", email: "info@clay.example" });
  const none = put({ name: "Clay Shed Two", website: "https://a.example", email: "info@a.example", score: 9 });
  const wix = put({ name: "Clay Shed Three", website: "https://wix.example", email: "info@wix.example", score: 9, signals: { at: "", pages: 1, platform: "Wix" } });
  const agency = put({ name: "Old Agency", trade: "Marketing agency", website: "https://agency.example", email: "info@agency.example", readyAt: new Date().toISOString(), sendAt: new Date().toISOString(), subject: "Old", body: "Hello,\n\nOld." });
  O.saveOutreach({ address: "1 Test Street", autoTrades: ["Online store", "Marketing agency"], dailyLimit: 100, autoLimit: 100, auto: true, autoWrite: true, quality: true });
  let runs = 0;
  let verdict: object = { untrue: "", onlyThem: "no", useful: "yes", bigBrand: "no", why: "Test data: any store" };
  api.any = (system) => (system.startsWith("You write the parts of one short email") ? (runs++, GOOD) : system.startsWith("You check one email to an online store") ? verdict : undefined);
  const go = async () => {
    mock.timers.tick(6 * 60_000);
    await M.mailTick();
    await O.outreachTick();
    await A.autoNext();
  };
  for (let i = 0; i < 4 && !O.get(good).fix; i++) await go();
  assert.match(O.get(good).fix?.why ?? "", /any store/, JSON.stringify(O.get(good))); // refused: written again later, not sent
  assert.equal(O.get(none).skip, A.NO_FINDING);
  assert.equal(runs, 1);
  verdict = { untrue: "", onlyThem: "yes", useful: "yes", bigBrand: "no", why: "" };
  for (let i = 0; i < 6 && O.get(good).state !== "sent"; i++) await go();
  const l = O.get(good);
  assert.equal(l.state, "sent", JSON.stringify(l));
  assert.match(l.sentText!, /\n\nHi Clay Shed team,\n\nYour Tide Clock page has a video, but .+\n\nI make short video ads for online stores, using AI\. Want me to make a sample/);
  assert.equal(l.quality?.product, "Hummingbird Feeder");
  assert.equal(O.get(wix).autoAt, undefined);
  assert.deepEqual([O.get(agency).state, O.get(agency).sentAt, O.get(agency).body], ["new", undefined, "Hello,\n\nOld."]); // waits, unsent
  assert.ok(O.pitchStats(O.all()).some((p) => p.by === "style" && p.key === "quality" && p.sent === 1));
  const [q] = O.qualityEmails(O.all()); // the tab: this one only, in full
  assert.deepEqual([O.qualityEmails(O.all()).length, q.id, q.product, q.productUrl, q.subject], [1, good, "Hummingbird Feeder", "https://clay.example/products/feeder", "hummingbird feeder video"]);
  assert.ok(q.sentAt && /Want me to make a sample/.test(q.body));
  // the switch is what holds the bulk email back
  // switched off again: the earlier booked email gets its turn
  O.saveOutreach({ quality: false });
  api.any = undefined;
  for (let i = 0; i < 6 && O.get(agency).state !== "sent"; i++) await go();
  assert.equal(O.get(agency).state, "sent");
});

test("quality emails are written while the mailbox can't be read, and only go out once it can", async () => {
  api.any = (system) => (system.startsWith("You write the parts of one short email") ? GOOD : system.startsWith("You check one email to an online store") ? { untrue: "", onlyThem: "yes", useful: "yes", bigBrand: "no", why: "" } : undefined);
  O.saveOutreach({ quality: true, auto: true });
  O.put({ id: "back", state: "new", at: "", score: 1, country: "US", trade: "Online store", city: "", phone: "", company: "", found: "", offer: "AI video ads", jobs: "", signals: { at: "", pages: 1, platform: "Shopify" }, name: "Back", website: "https://back.example", email: "info@back.example", skip: A.NO_GAP } as any);
  assert.deepEqual([A.storesBack(), O.get("back").skip, A.storesBack()], [1, undefined, 0]);
  O.change("back", { skip: "Test data" });
  mock.timers.setTime(Date.parse("2026-12-09T15:00:00Z")); // a Wednesday; the mailbox was last read days ago
  const site = store("kiln.example", "Kiln House", { clock: product("Tide Clock", ["image", "video"]), feeder: product("Hummingbird Feeder", PHOTOS) });
  O.put({ id: "kiln", state: "new", at: new Date().toISOString(), score: 1, country: "US", region: "OH", trade: "Online store", city: "", phone: "", company: "", found: "", offer: "AI video ads", jobs: "", signals: { at: "", pages: 1, platform: "Shopify" }, name: "Kiln House", website: site, email: "info@kiln.example" } as any);
  for (let i = 0; i < 4; i++) {
    mock.timers.tick(6 * 60_000);
    await A.autoNext(); // no mailTick: the mailbox stays unread
  }
  assert.ok(O.get("kiln").readyAt, JSON.stringify(O.get("kiln")));
  assert.equal(O.get("kiln").sentAt, undefined);
  const waiting = O.qualityEmails(O.all()).find((x: any) => x.id === "kiln")!.body; // the tab shows it as it will go out
  assert.ok(waiting.includes(M.mailSettings().signature) && waiting.includes(O.get("kiln").body!), waiting);
  for (let i = 0; i < 8 && !O.get("kiln").sentAt; i++) {
    mock.timers.tick(6 * 60_000);
    await M.mailTick();
    await O.outreachTick();
    await A.autoNext();
  }
  assert.ok(O.get("kiln").sentAt, JSON.stringify(O.get("kiln")));
  assert.equal(O.get("kiln").sentText, waiting);
});

test("the store's own country counts, not the one its ads run in: a waiting email is dropped, a sent one gets no follow-up", async () => {
  assert.equal(await F.storeCountry(store("gb.example", "G", {}, {}, "GB")), "UK");
  assert.deepEqual([await F.storeCountry("https://nometa.com.au"), await F.storeCountry("https://nometa.example").catch(() => "?")], ["AU", "?"]);
  O.saveOutreach({ quality: true, auto: true });
  const { country: _, ...old } = FOUND;
  const lead = (id: string, country: string, x: object) => O.put({ id, state: "new", at: "", score: 1, country: "US", region: "OH", trade: "Online store", city: "", phone: "", company: "", found: "", offer: "AI video ads", jobs: "", signals: { at: "", pages: 1, platform: "Shopify" }, name: id, website: store(`${id}.example`, id, {}, {}, country), email: `info@${id}.example`, subject: "s", body: "b", quality: old, ...x } as any);
  lead("roma", "IT", { readyAt: new Date().toISOString() });
  lead("ohio", "US", { readyAt: new Date().toISOString() });
  const long = new Date(Date.now() - 4 * 86400_000).toISOString();
  const sent = { state: "sent", sentAt: long, triedAt: long, sentText: "t", pitch: { service: "ai_video" } };
  lead("milano", "IT", sent);
  lead("dayton", "US", sent);
  await M.mailTick();
  for (let i = 0; i < 6; i++) await A.autoSend();
  assert.deepEqual([O.get("roma").skip, O.get("roma").readyAt], [A.ELSEWHERE, undefined]);
  assert.deepEqual([O.get("ohio").skip, O.get("ohio").quality!.country], [undefined, "US"]);
  assert.deepEqual(["milano", "dayton"].map((id) => A.touchDue(O.get(id), Date.now())), [false, true]);
  for (const id of ["roma", "ohio", "milano", "dayton"]) O.change(id, { state: "sent", readyAt: undefined, sendAt: undefined, skip: "Test data" });
});

test("quality emails: 5 a day over the holidays, the full number from 4 January, each day filled to its own number", async () => {
  O.saveOutreach({ quality: true, auto: true, autoLimit: 100 });
  assert.deepEqual(["2026-12-28", "2027-01-03", "2027-01-04"].map((d) => A.dayGoal(d)), [5, 5, 25]);
  mock.timers.setTime(Date.parse("2026-12-31T14:00:00Z")); // Thursday morning in Ohio
  for (let i = 0; i < 40; i++) O.put({ id: `h${i}`, state: "new", at: "", score: 1, country: "US", region: "OH", trade: "Online store", city: "", phone: "", company: "", found: "", offer: "AI video ads", jobs: "", signals: { at: "", pages: 1, platform: "Shopify" }, name: `H${i}`, website: `https://h${i}.example`, email: `info@h${i}.example`, subject: "s", body: "b", readyAt: new Date().toISOString(), quality: FOUND } as any);
  await M.mailTick();
  await A.autoSend();
  const count = () => {
    const days: Record<string, number> = {};
    for (const l of O.all().filter((x) => /^h\d+$/.test(x.id))) { const at = l.sendAt ?? l.triedAt; if (at) days[O.dayOf(at)] = (days[O.dayOf(at)] ?? 0) + 1; }
    return days;
  };
  const first = count();
  assert.ok(Object.values(first).length >= 1 && Object.entries(first).every(([d, n]) => d < "2027-01-04" && n === 5), JSON.stringify(first));
  mock.timers.setTime(Date.parse("2027-01-03T12:00:00Z")); // the Sunday before
  await M.mailTick();
  await A.autoSend();
  assert.equal(count()["2027-01-04"], 25, JSON.stringify(count()));
});
