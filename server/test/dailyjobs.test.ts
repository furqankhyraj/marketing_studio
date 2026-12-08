// Daily jobs: the feed queue (selection, no repeats, pool used up), skip/roll of unapproved drafts, Fajr scheduling and
// its fallbacks, weekly series alternation, the series approval + byte-for-byte check, the publishing quota, and media
// cleanup keeping recurring images. HTTP is stubbed (feed API, prayer API, images, Instagram); nothing real is called.
// Run: cd server && npm test   (uses a throwaway DATA_DIR in the OS temp folder)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "dailyjobs-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";
delete process.env.IG_DISABLE_PARAMS;

const C = await import("../src/dailyjobs-core.ts");
const J = await import("../src/dailyjobs.ts");
const db = await import("../src/db.ts");
const { schedulerTick } = await import("../src/workers.ts");
import type { Brand, Post } from "../../shared/types.ts";

// A public IP literal, so the download guard needs no DNS in tests; fetch itself is stubbed.
const API = "https://93.184.215.14";
const TZ = "Asia/Karachi";

// ---------- fixtures: the real response shapes (copied field names, made-up texts) ----------
const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  textUr: `اردو متن ${id}`,
  textAr: `نص ${id}`,
  textEn: `English text ${id}.`,
  speakerUr: "امام علی علیہ السلام",
  referenceUr: `نہج البلاغہ، حکمت ${id}`,
  topics: ["knowledge"],
  postImage: `${API}/hadith-posts/h-${id}.jpg`,
  ...extra,
});
let hadith = ["2", "6", "7", "9", "31", "32", "33", "34"].map((id) => item(id));
let prayerFails = false;
let quota = { used: 0, total: 50 };
let jpeg: Buffer;
let calls: { url: string; method: string; body: any }[] = [];
let n = 0;
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

before(async () => {
  jpeg = await sharp({ create: { width: 2160, height: 2700, channels: 3, background: { r: 200, g: 180, b: 140 } } }).jpeg({ quality: 90 }).toBuffer();
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    let body: any = init.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        /* form */
      }
    }
    calls.push({ url, method, body });
    const u = new URL(url);
    if (url.startsWith(`${API}/api/hadith`)) return json({ hadith });
    if (url.startsWith(`${API}/api/prayer/times`)) {
      if (prayerFails) return json({ error: "down" }, 503);
      const date = u.searchParams.get("date")!;
      return json({ fajr: `${date}T00:49:00.000Z`, sunrise: `${date}T02:00:00.000Z`, calculationMethod: "jafari", local: null });
    }
    if (url.startsWith(`${API}/`) && /\.(jpe?g|png)$/.test(u.pathname)) return new Response(jpeg, { status: 200, headers: { "Content-Type": "image/jpeg" } });
    if (u.host === "graph.instagram.com") {
      if (u.pathname.endsWith("/content_publishing_limit")) return json({ data: [{ quota_usage: quota.used, config: { quota_total: quota.total, quota_duration: 86400 } }] });
      if (method === "POST" && /\/media$/.test(u.pathname)) return json({ id: `c${++n}` });
      if (method === "POST" && /\/media_publish$/.test(u.pathname)) return json({ id: `m${++n}` });
      const f = u.searchParams.get("fields") ?? "";
      if (f.includes("status_code")) return json({ status_code: "FINISHED" });
      if (f === "permalink") return json({ permalink: "https://instagram.com/p/x" });
    }
    return json({ error: { message: `unhandled stub ${method} ${url}` } }, 500);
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
beforeEach(() => {
  calls = [];
  prayerFails = false;
  quota = { used: 0, total: 50 };
});

db.setSetting("timezone", TZ);
db.setSetting("publicBaseUrl", "https://studio.example.test");
const nowIso = new Date().toISOString();
function mkBrand(id: string): Brand {
  db.saveBrand({ id, name: `Brand ${id}`, analysisStatus: "done", igConnected: true, igUserId: `1789${id}` /* one account per brand (account guard) */, createdAt: nowIso, updatedAt: nowIso });
  db.setIgCreds(id, { token: "IGAA_test_token_not_real_123456", expires: new Date(Date.now() + 30 * 86400000).toISOString(), username: id });
  return db.getBrand(id)!;
}
const TEMPLATE = [
  "Hadith of the day",
  "",
  "{{textUr}}",
  "",
  "{{textEn}}",
  "",
  "— {{speakerEn|speakerUr}}",
  "{{referenceEn|referenceUr}}",
  "",
  "A hadith every day in Azkaar. Free on iPhone & Android, link in bio.",
  "Share it with your family on WhatsApp 🤍",
].join("\n");

// ---------- core ----------
test("caption template: only API fields, English fallbacks switch on by themselves, empty lines dropped", () => {
  const cap = C.renderCaption(TEMPLATE, item("2"));
  assert.equal(
    cap,
    ["Hadith of the day", "", "اردو متن 2", "", "English text 2.", "", "— امام علی علیہ السلام", "نہج البلاغہ، حکمت 2", "", "A hadith every day in Azkaar. Free on iPhone & Android, link in bio.", "Share it with your family on WhatsApp 🤍"].join("\n"),
  );
  assert.deepEqual(C.missingFields(TEMPLATE, item("2")), ["speakerEn", "referenceEn"], "flags the English fields the API doesn't have");
  const later = C.renderCaption(TEMPLATE, item("2", { speakerEn: "Imam Ali (AS)", referenceEn: "Nahj al-Balagha, saying 81" }));
  assert.match(later, /— Imam Ali \(AS\)\nNahj al-Balagha, saying 81/);
  assert.equal(C.renderCaption("{{nope}}\nkept", item("2")), "kept", "a line with only empty fields disappears");
});

test("hashtags: fixed first, then topics, deduped, max 5", () => {
  assert.deepEqual(C.feedHashtags(item("2"), ["Azkaar", "#hadith"]), ["Azkaar", "hadith", "knowledge"]);
  assert.deepEqual(C.feedHashtags({ topics: ["a", "b", "c", "d", "e", "f"] }, []), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(C.feedHashtags(item("2"), [], ""), []);
});

test("queue selection: API order, skips used ids and items without an https image, undefined when used up", () => {
  const items = C.feedList({ hadith: [item("1"), item("2", { postImage: "" }), item("3")] });
  assert.equal(items.length, 3);
  assert.equal(C.pickNextItem(items, [])!.id, "1");
  assert.equal(C.pickNextItem(items, ["1"])!.id, "3", "no image → skipped");
  assert.equal(C.pickNextItem(items, ["1", "3"]), undefined);
  assert.equal(C.feedList([item("9")]).length, 1, "a bare array works too");
  assert.equal(C.feedList({ meta: 1, rows: [item("9")] }, "rows").length, 1);
});

test("slot dates: today's 18:00 Karachi if still ahead, else from tomorrow", () => {
  const before = C.slotDates(new Date("2026-12-01T12:00:00Z"), "18:00", 3, TZ); // 17:00 PKT
  assert.deepEqual(before.map((s) => s.date), ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.equal(before[0].at, "2026-12-01T13:00:00.000Z");
  const afterSlot = C.slotDates(new Date("2026-12-01T13:30:00Z"), "18:00", 1, TZ);
  assert.equal(afterSlot[0].date, "2026-12-02");
});

test("series alternation: week by week from the anchor, weeks starting Saturday", () => {
  const anchor = "2026-11-28"; // a Saturday → series[0]
  assert.equal(C.weekdayOf(anchor), "sat");
  assert.equal(C.seriesIndexFor("2026-11-28", anchor, 2), 0);
  assert.equal(C.seriesIndexFor("2026-12-04", anchor, 2), 0, "Friday is still the first week");
  assert.equal(C.seriesIndexFor("2026-12-05", anchor, 2), 1, "next Saturday switches");
  assert.equal(C.seriesIndexFor("2026-12-12", anchor, 2), 0);
  assert.equal(C.seriesIndexFor("2026-11-27", anchor, 2), 1, "the week before the anchor is the other series");
  assert.equal(C.seriesIndexFor("2026-12-01", "2026-12-02", 2), 0, "an anchor mid-week counts from its week's Saturday");
  assert.equal(C.seriesIndexFor("2027-06-01", anchor, 1), 0);
});

test("Fajr: read from the API's ISO time; fallback to a neighbour day's local time, else the fixed time", () => {
  assert.equal(C.fajrFromResponse({ fajr: "2026-12-02T00:49:00.000Z" })!.toISOString(), "2026-12-02T00:49:00.000Z");
  assert.equal(C.fajrFromResponse({ fajr: "05:49" }), undefined);
  const fb = C.fallbackFajr("2026-12-03", { "2026-12-02": "2026-12-02T00:49:00.000Z" }, TZ, "05:45")!;
  assert.equal(fb.source, "known");
  assert.equal(fb.at.toISOString(), "2026-12-03T00:49:00.000Z", "same 05:49 local time, next day");
  const fixed = C.fallbackFajr("2026-12-10", { "2026-12-02": "2026-12-02T00:49:00.000Z" }, TZ, "05:45")!;
  assert.equal(fixed.source, "fixed");
  assert.equal(fixed.at.toISOString(), "2026-12-10T00:45:00.000Z");
  assert.equal(C.fallbackFajr("2026-12-10", {}, TZ), undefined);
});

// ---------- feed queue ----------
test("runFeed: 7 drafts for the next 7 days, each waiting for approval, items in order, no repeats", async () => {
  mkBrand("feed1");
  J.setFeed("feed1", { enabled: true, sourceUrl: `${API}/api/hadith`, captionTemplate: TEMPLATE, hashtags: ["Azkaar"], slot: "18:00", leadDays: 7 });
  const now = new Date(Date.now() + 3600_000);
  const r = await J.runFeed("feed1", now);
  assert.equal(r.error, undefined);
  assert.equal(r.created.length, 7);
  assert.deepEqual(r.created.map((c) => c.itemId), ["2", "6", "7", "9", "31", "32", "33"]);
  assert.deepEqual(r.missingFields, ["speakerEn", "referenceEn"]);
  const posts = db.listPosts({ brandId: "feed1" });
  assert.ok(posts.every((p) => p.status === "ready"), "never auto-approved");
  assert.ok(posts.every((p) => p.daily?.kind === "feed"));
  const first = posts.find((p) => p.daily!.itemId === "2")!;
  assert.match(first.caption, /^Hadith of the day\n\nاردو متن 2/);
  assert.deepEqual(first.hashtags, ["azkaar", "knowledge"], "Studio stores hashtags lowercase");
  assert.equal((first.spec as any).kind, "photo", "an as-is image post");
  assert.equal(new Set(posts.map((p) => p.daily!.date)).size, 7, "one per day");
  assert.equal((await J.runFeed("feed1", now)).created.length, 0, "running again changes nothing");
  assert.deepEqual(J.feedOf(db.getBrand("feed1")!).usedIds, ["2", "6", "7", "9", "31", "32", "33"]);
});

test("runFeed reports the pool running out instead of repeating, and resumes when new items appear", async () => {
  const later = new Date(Date.now() + 3 * 86400_000);
  const r = await J.runFeed("feed1", later); // 3 more days needed, only 1 unused item left
  assert.deepEqual(r.created.map((c) => c.itemId), ["34"]);
  assert.equal(r.exhausted, true);
  assert.ok(J.feedOf(db.getBrand("feed1")!).exhaustedAt);
  hadith = [...hadith, item("35")];
  const r2 = await J.runFeed("feed1", later);
  assert.deepEqual(r2.created.map((c) => c.itemId), ["35"]);
});

test("a draft not approved by its slot never posts: skipped and its item goes back in the pool; approved ones post", async () => {
  mkBrand("feed2");
  J.setFeed("feed2", { enabled: true, sourceUrl: `${API}/api/hadith`, captionTemplate: TEMPLATE, leadDays: 2, missed: "skip" });
  await J.runFeed("feed2", new Date(Date.now() + 3600_000));
  const [a, b] = db.listPosts({ brandId: "feed2" }).sort((x, y) => x.daily!.date.localeCompare(y.daily!.date));
  const past = new Date(Date.now() - 60_000).toISOString();
  db.updatePost(a.id, (x) => void (x.scheduledAt = past)); // unapproved, slot passed
  db.updatePost(b.id, (x) => {
    x.scheduledAt = past;
    x.status = "approved"; // the owner approved this one
  });
  await schedulerTick();
  const qa = db.getPost(a.id)!;
  assert.equal(qa.status, "failed");
  assert.match(qa.error!, /^Skipped: not approved before its slot/);
  assert.ok(!J.feedOf(db.getBrand("feed2")!).usedIds!.includes(a.daily!.itemId!), "item back in the pool");
  assert.equal(db.getPost(b.id)!.status, "posted");
  assert.ok(db.listPostEvents(a.id).some((e) => e.action === "daily_skipped"));
  assert.ok(!calls.some((c) => c.method === "POST" && c.url.includes("media") && JSON.stringify(c.body ?? {}).includes(a.id)));
});

test("missed: roll moves an unapproved draft to the next free day instead", async () => {
  mkBrand("feed3");
  J.setFeed("feed3", { enabled: true, sourceUrl: `${API}/api/hadith`, captionTemplate: TEMPLATE, leadDays: 2, missed: "roll" });
  await J.runFeed("feed3", new Date(Date.now() + 3600_000));
  const posts = db.listPosts({ brandId: "feed3" }).sort((x, y) => x.daily!.date.localeCompare(y.daily!.date));
  db.updatePost(posts[0].id, (x) => void (x.scheduledAt = new Date(Date.now() - 60_000).toISOString()));
  const r = J.enforceFeedDeadlines(new Date());
  assert.deepEqual(r.rolled, [posts[0].id]);
  const moved = db.getPost(posts[0].id)!;
  assert.equal(moved.status, "ready", "still waiting for approval");
  assert.ok(Date.parse(moved.scheduledAt!) > Date.now());
  assert.notEqual(moved.daily!.date, posts[1].daily!.date, "not on top of another day's draft");
});

// ---------- recurring series ----------
async function seedSeries(brandId: string) {
  for (const sid of ["A", "B"])
    for (const wd of ["sat", "sun", "mon", "tue", "wed", "thu", "fri"])
      await J.setSeriesItem(brandId, { seriesId: sid, weekday: wd, url: `${API}/zikr/${sid}-${wd}.jpg`, caption: `Zikr ${sid} ${wd}\n\n#zikr` });
  J.setSeriesSettings(brandId, { enabled: true, anchorDate: "2026-11-28", timing: { mode: "fajr", offsetMin: 15, prayerApiUrl: `${API}/api/prayer/times?lat=24.8607&lng=67.0011&date={date}&city=karachi`, fixedTime: "05:45" } });
}

test("series: nothing is made until the owner approves the set; then today's/tomorrow's posts are approved at Fajr + 15", async () => {
  mkBrand("ser1");
  await seedSeries("ser1");
  const now = new Date("2026-12-01T19:00:00Z"); // midnight PKT, 2 Dec
  const held = await J.runSeries("ser1", now);
  assert.match(held.held!, /approve/);
  assert.equal(held.created.length, 0);
  J.approveSeries("ser1", "owner-1");
  const r = await J.runSeries("ser1", now);
  assert.deepEqual(r.created.map((c) => c.date), ["2026-12-02", "2026-12-03"]);
  assert.equal(r.created[0].at, "2026-12-02T01:04:00.000Z", "Fajr 00:49Z (05:49 PKT) + 15 min");
  assert.equal(r.created[0].seriesId, "A", "week of 28 Nov uses series A");
  const p = db.getPost(r.created[0].postId)!;
  assert.equal(p.status, "approved");
  assert.equal(p.caption, "Zikr A wed\n\n#zikr");
  assert.deepEqual(p.hashtags, []);
  const ev = db.listPostEvents(p.id).find((e) => e.action === "series_instance")!;
  assert.equal((ev.detail as any).approvedBy, "owner-1");
  assert.equal((await J.runSeries("ser1", now)).created.length, 0, "one per day");
});

test("series alternates: the next week's Saturday uses series B", async () => {
  const s = J.seriesOf(db.getBrand("ser1")!);
  assert.equal(J.seriesItemFor(s, "2026-12-05")!.set.id, "B");
  assert.equal(J.seriesItemFor(s, "2026-12-05")!.item.weekday, "sat");
  assert.equal(J.seriesItemFor(s, "2026-12-12")!.set.id, "A");
});

test("one series (the default): the same weekday image every week", async () => {
  mkBrand("one");
  for (const wd of ["sat", "sun", "mon", "tue", "wed", "thu", "fri"])
    await J.setSeriesItem("one", { seriesId: "A", weekday: wd, url: `${API}/zikr/V-${wd}.jpg`, caption: `Tasbih ${wd}` });
  const s = J.seriesOf(db.getBrand("one")!);
  assert.equal(s.series.length, 1);
  for (const d of ["2026-12-05", "2026-12-12", "2026-12-19", "2027-05-01"]) {
    const pick = J.seriesItemFor(s, d)!;
    assert.equal(pick.set.id, "A");
    assert.equal(pick.item.caption, "Tasbih sat", `${d} is a Saturday`);
  }
});

test("Fajr fallback: prayer API down → last known Fajr (logged), else the fixed time", async () => {
  prayerFails = true;
  const t = await J.seriesTimeFor("ser1", "2026-12-04"); // 3 Dec is known from the previous test
  assert.equal(t!.source, "known");
  assert.equal(t!.at.toISOString(), "2026-12-04T01:04:00.000Z");
  assert.match(t!.note!, /prayer times API failed/);
  const far = await J.seriesTimeFor("ser1", "2027-03-01");
  assert.equal(far!.source, "fixed");
  assert.equal(far!.at.toISOString(), "2027-03-01T00:45:00.000Z", "05:45 PKT fixed fallback (no offset)");
});

test("an edited series isn't posted: held for review until re-approved; pausing holds too", async () => {
  const p = db.listPosts({ brandId: "ser1" }).find((x) => x.daily?.date === "2026-12-02")!;
  db.updatePost(p.id, (x) => void (x.scheduledAt = new Date(Date.now() - 60_000).toISOString()));
  await J.setSeriesItem("ser1", { seriesId: "B", weekday: "mon", url: `${API}/zikr/B-mon-v2.jpg`, caption: "Zikr B mon (edited)" });
  assert.equal(J.seriesNeedsApproval(J.seriesOf(db.getBrand("ser1")!)), true);
  await schedulerTick();
  const q = db.getPost(p.id)!;
  assert.equal(q.status, "ready", "back to review");
  assert.match(q.error!, /changed since it was approved/);
  assert.ok(!calls.some((c) => c.url.includes("media_publish")), "nothing published");
  // re-approve, re-run: fresh instance under the new approval; pause → held
  J.approveSeries("ser1", "owner-1");
  J.setSeriesSettings("ser1", { enabled: false });
  const v = J.verifySeriesPost({ ...q, daily: { ...q.daily!, contentHash: J.seriesOf(db.getBrand("ser1")!).approval!.contentHash } });
  assert.deepEqual(v, { ok: false, reason: "the series is paused" });
  assert.equal((await J.runSeries("ser1", new Date())).held, "paused");
  J.setSeriesSettings("ser1", { enabled: true });
});

test("series captions Studio would alter are refused at setup (so the post is exactly what was approved)", async () => {
  await assert.rejects(J.setSeriesItem("ser1", { seriesId: "A", weekday: "sat", url: `${API}/zikr/x.jpg`, caption: "#a #b #c #d #e #f" }), /posts exactly as written/);
  await assert.rejects(J.setSeriesItem("ser1", { seriesId: "A", weekday: "xyz", url: `${API}/zikr/x.jpg`, caption: "ok" }), /weekday/);
});

test("a published series post keeps its recurring image (media cleanup), and is byte-checked before publishing", async () => {
  mkBrand("ser2");
  await seedSeries("ser2");
  J.approveSeries("ser2", "owner-1");
  const r = await J.runSeries("ser2", new Date(Date.now() - 3 * 3600_000 + 86400_000)); // pick a day ahead of now
  const p = db.getPost(r.created[0].postId)!;
  db.updatePost(p.id, (x) => void (x.scheduledAt = new Date(Date.now() - 60_000).toISOString()));
  assert.deepEqual(J.verifySeriesPost(db.getPost(p.id)!), { ok: true });
  await schedulerTick();
  assert.equal(db.getPost(p.id)!.status, "posted");
  const assetId = (p.spec as any).sources[0].assetId;
  const a = db.getAsset(assetId);
  assert.ok(a && fs.existsSync(a.path), "the recurring image stays in the library for next week");
});

test("the 24-hour publishing limit holds posts back with a clear message", async () => {
  mkBrand("q1");
  J.setFeed("q1", { enabled: true, sourceUrl: `${API}/api/hadith`, captionTemplate: TEMPLATE, leadDays: 1 });
  hadith = [...hadith, item("36")];
  await J.runFeed("q1", new Date(Date.now() + 3600_000));
  const p = db.listPosts({ brandId: "q1" })[0];
  db.updatePost(p.id, (x) => {
    x.status = "approved";
    x.scheduledAt = new Date(Date.now() - 60_000).toISOString();
  });
  quota = { used: 50, total: 50 };
  await schedulerTick();
  const q = db.getPost(p.id)!;
  assert.equal(q.status, "approved", "still waiting, not failed");
  assert.match(q.error!, /limit of 50 posts per 24 hours/);
  quota = { used: 3, total: 50 };
  await schedulerTick();
  assert.equal(db.getPost(p.id)!.status, "posted");
});

test("setting validation: https sources, HH:MM times, {date} in the prayer URL", () => {
  assert.throws(() => J.setFeed("q1", { sourceUrl: "http://x.test/api" }), /https/);
  assert.throws(() => J.setFeed("q1", { slot: "25:00" }), /HH:MM/);
  assert.throws(() => J.setSeriesSettings("q1", { timing: { prayerApiUrl: "https://x.test/times" } }), /\{date\}/);
  assert.throws(() => J.approveSeries("q1", "owner"), /Add the images and captions first/);
});
