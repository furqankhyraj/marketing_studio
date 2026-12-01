// Weekly trend report, daily growth & plan email, Hijri occasions (ported from the Azkaar app) and the Facebook repost
// of already-posted Instagram posts. All HTTP is stubbed; nothing real is called or sent.
// Run: cd server && npm test   (uses a throwaway DATA_DIR in the OS temp folder)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "reports-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";
for (const k of ["RESEND_API_KEY", "SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"]) delete process.env[k];

const H = await import("../src/hijri.ts");
const T = await import("../src/trends.ts");
const E = await import("../src/digest-email.ts");
const F = await import("../src/fbpage.ts");
const db = await import("../src/db.ts");
import type { Post } from "../../shared/types.ts";

// ---------- stub ----------
type Call = { url: string; method: string; body: any };
let calls: Call[] = [];
let hashtagDenied = new Set<string>();
let igReelWidth = 1080;
let igMediaHasUrl = true;
let jpeg: Buffer;
let mp4: Buffer;
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
function tinyMp4(w: number, h: number): Buffer {
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
  const box = (t: string, ...p: Buffer[]) => { const body = Buffer.concat(p); return Buffer.concat([u32(body.length + 8), Buffer.from(t, "latin1"), body]); };
  const full = (t: string, ...p: Buffer[]) => box(t, u32(0), ...p);
  const v = box("trak", full("tkhd", Buffer.alloc(72), u32(w * 65536), u32(h * 65536)), box("mdia", full("mdhd", u32(0), u32(0), u32(30000), u32(20 * 30000), Buffer.alloc(4)), full("hdlr", u32(0), Buffer.from("vide"), Buffer.alloc(13)), box("minf", box("stbl", full("stsd", u32(1), box("avc1", Buffer.alloc(78))), full("stts", u32(1), u32(600), u32(1000))))));
  return Buffer.concat([box("ftyp", Buffer.from("isom"), u32(0)), box("moov", full("mvhd", u32(0), u32(0), u32(1000), u32(20000), Buffer.alloc(80)), v), box("mdat", Buffer.alloc(64))]);
}
before(async () => {
  jpeg = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#abc" } }).jpeg().toBuffer();
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    let body: any = init.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { body = Object.fromEntries(new URLSearchParams(body)); }
    } else if (body instanceof FormData) body = Object.fromEntries([...body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : "<file>"]));
    calls.push({ url, method, body });
    const u = new URL(url);
    if (u.host === "cdn.example.test") return new Response(u.pathname.endsWith(".mp4") ? tinyMp4(igReelWidth, Math.round((igReelWidth * 16) / 9)) : jpeg);
    if (u.host === "rupload.facebook.com") return json({ success: true });
    if (u.host === "www.azkaar.example.test") return json({ hijriOffsetDays: 0, occasions: [{ id: "x", hijriMonth: 7, hijriDay: 13, durationDays: 1, type: "wiladat", titleEn: "Wiladat of Imam Ali (a.s.)" }] });
    if (u.host === "api.resend.com") return json({ id: "email_123" });
    const p = u.pathname.replace(/^\/v[\d.]+/, "");
    const f = u.searchParams.get("fields") ?? "";
    const metric = u.searchParams.get("metric") ?? "";
    if (p === "/ig_hashtag_search") {
      const q = u.searchParams.get("q")!;
      return hashtagDenied.has(q) ? json({ error: { message: "(#10) Application does not have permission for this action", code: 10 } }, 400) : json({ data: [{ id: `h-${q}` }] });
    }
    if (/^\/h-.+\/(top|recent)_media$/.test(p)) {
      const tag = p.split("/")[1].slice(2);
      const base = tag === "rajab" ? 500 : 100;
      return json({ data: [1, 2, 3].map((i) => ({ id: `${tag}${i}`, media_type: i === 1 ? "VIDEO" : "IMAGE", permalink: `https://instagram.com/p/${tag}${i}`, like_count: base * i, comments_count: i, caption: `#${tag} post ${i}`, timestamp: new Date().toISOString() })) });
    }
    if (p === "/me/accounts") return json({ data: [{ id: "1000000000000004", access_token: "PAGE_TOKEN", tasks: ["CREATE_CONTENT"] }] });
    if (p === "/1000000000000004/insights") return json({ data: [{ name: "page_post_engagements", values: [{ value: 4 }, { value: 6 }] }, { name: "page_media_view", values: [{ value: 100 }] }] });
    if (p === "/1000000000000004" && f.includes("followers_count")) return json({ followers_count: 210 });
    if (method === "POST" && p === "/1000000000000004/photos") return json(body.published === "false" ? { id: "ph1" } : { id: "ph2", post_id: "1000000000000004_99" });
    if (method === "POST" && p === "/1000000000000004/feed") return json({ id: "1000000000000004_feed" });
    if (method === "POST" && p === "/1000000000000004/video_reels") return json(body.upload_phase === "start" ? { video_id: "vid1", upload_url: "https://rupload.facebook.com/video-upload/v23.0/vid1" } : { success: true });
    if (p === "/igaz/insights" && metric.startsWith("reach")) return json({ data: ["reach", "likes", "comments", "saves", "shares", "total_interactions", "accounts_engaged"].map((n, i) => ({ name: n, total_value: { value: (i + 1) * 10 } })) });
    if (p === "/igaz/insights") return json({ error: { message: "needs 100 followers" } }, 400);
    if (p === "/igaz" && f.startsWith("business_discovery")) return json({ business_discovery: { followers_count: 5000, media_count: 300, media: { data: [{ id: "b1", media_type: "IMAGE", like_count: 900, comments_count: 40, permalink: "https://instagram.com/p/b1", caption: "Competitor post", timestamp: new Date().toISOString() }] } } });
    if (p === "/igaz" && f === "followers_count") return json({ followers_count: 1234 });
    if (p === "/igaz/media") return json({ data: [{ id: "own1", media_type: "IMAGE", media_product_type: "FEED", like_count: 50, comments_count: 5, permalink: "https://instagram.com/p/own1", caption: "Ours", timestamp: new Date().toISOString() }] });
    if (/^\/ig-media-\w+\/insights$/.test(p)) return json({ data: [{ name: "reach", values: [{ value: 321 }] }, { name: "likes", values: [{ value: 40 }] }] });
    if (p === "/ig-welcome") return json({ id: "ig-welcome", media_type: "IMAGE", ...(igMediaHasUrl ? { media_url: "https://cdn.example.test/w.jpg" } : {}), caption: "Welcome to Azkaar 🤍", permalink: "https://instagram.com/p/w" });
    if (p === "/ig-reel") return json({ id: "ig-reel", media_type: "VIDEO", media_product_type: "REELS", ...(igMediaHasUrl ? { media_url: "https://cdn.example.test/r.mp4" } : {}), caption: "Reel" });
    if (p === "/ig-carousel") return json({ id: "ig-carousel", media_type: "CAROUSEL_ALBUM", caption: "Slides", children: { data: [{ id: "c1", media_type: "IMAGE", media_url: "https://cdn.example.test/1.jpg" }, { id: "c2", media_type: "IMAGE", media_url: "https://cdn.example.test/2.jpg" }] } });
    return json({ error: { message: `unhandled stub ${method} ${url}` } }, 500);
  }) as typeof fetch;
  mp4 = tinyMp4(1080, 1920);
});
after(() => {
  globalThis.fetch = realFetch;
  try { db.db.close(); } catch { /* ignore */ }
  fs.rmSync(DATA, { recursive: true, force: true });
});
beforeEach(() => {
  calls = [];
  hashtagDenied = new Set();
  igReelWidth = 1080;
  igMediaHasUrl = true;
});

const now = new Date().toISOString();
db.setSetting("timezone", "Asia/Karachi");
db.saveBrand({ id: "az", name: "Azkaar", analysisStatus: "done", igConnected: true, igUserId: "igaz", igAuthMode: "facebook_login", facebookPage: { enabled: true, pageId: "1000000000000004" }, createdAt: now, updatedAt: now });
db.setIgCreds("az", { token: "EAA_test_system_user_token", username: "azkaar_org" });

// ---------- Hijri ----------
test("Hijri: the app's tabular calendar and offset, and upcoming occasions", () => {
  assert.deepEqual(H.hijriOf("2026-12-01"), { year: 1448, month: 6, day: 20 });
  assert.deepEqual(H.hijriOf("2026-12-24"), { year: 1448, month: 7, day: 14 });
  assert.deepEqual(H.hijriOf("2026-12-01", 1), { year: 1448, month: 6, day: 21 }, "offset shifts like the app");
  const occ = [{ id: "13r", hijriMonth: 7, hijriDay: 13, durationDays: 1, titleEn: "13 Rajab" }, { id: "m", hijriMonth: 7, hijriDay: 5, durationDays: 5, titleEn: "Running" }];
  const up = H.upcomingOccasions("2026-12-17", 14, occ);
  assert.deepEqual(up.map((o) => [o.date, o.occasion.id]), [["2026-12-17", "m"], ["2026-12-23", "13r"]]);
});

// ---------- trend report ----------
test("hashtag budget: 30 different tags per rolling 7 days; repeats don't use a new slot", () => {
  const log = Array.from({ length: 29 }, (_, i) => ({ tag: `t${i}`, at: new Date().toISOString() }));
  assert.deepEqual(T.hashtagBudget(["t0", "new1", "new2"], log), { allowed: ["t0", "new1"], skipped: ["new2"] });
  const old = [{ tag: "x", at: new Date(Date.now() - 8 * 86400_000).toISOString() }];
  assert.deepEqual(T.hashtagBudget(["y"], old).allowed, ["y"], "older than 7 days doesn't count");
});

test("weekly schedule: due once after Monday 09:00 Karachi", () => {
  const s = { enabled: true, hashtags: [], accounts: [], weekday: "mon" as const, time: "09:00", timezone: "Asia/Karachi" };
  const mon10 = new Date("2026-11-30T05:00:00Z"); // Mon 10:00 PKT
  assert.equal(T.trendDue(s, new Date("2026-11-30T03:00:00Z")), false, "before 09:00 Monday");
  assert.equal(T.trendDue(s, mon10), true);
  assert.equal(T.trendDue(s, mon10, "2026-11-30T04:30:00Z"), false, "already ran this week");
  assert.equal(T.trendDue(s, new Date("2026-12-03T05:00:00Z"), "2026-11-23T05:00:00Z"), true, "missed run later in the week");
});

test("trend report: hashtags (with a permission failure noted), accounts, own Instagram + Page, top 10 and next steps from the data", async () => {
  T.setTrends("az", { enabled: true, hashtags: ["#Rajab", "hadith", "imamali"], accounts: ["@some_public_account"] });
  hashtagDenied.add("imamali");
  const r = await T.runTrendReport("az");
  const rajab = r.hashtags.find((h) => h.tag === "rajab")!;
  assert.equal(rajab.top.length, 3);
  assert.equal(rajab.recent.length, 3);
  assert.match(r.hashtags.find((h) => h.tag === "imamali")!.error!, /Instagram Public Content Access/);
  assert.equal(r.accounts[0].followers, 5000);
  assert.equal(r.accounts[0].avgEngagement, 940);
  assert.equal(r.own.instagram.followers, 1234);
  assert.equal(r.own.instagram.totals.reach, 10);
  assert.equal(r.own.instagram.totals.saves, 40);
  assert.equal(r.own.facebook!.followers, 210);
  assert.equal(r.own.facebook!.totals.page_post_engagements, 10);
  assert.equal(r.top10[0].permalink, "https://instagram.com/p/rajab3", "highest likes+comments first");
  assert.ok(r.top10.length <= 10);
  assert.match(r.next.join("\n"), /Hashtags: #rajab/);
  assert.match(r.next.join("\n"), /Our posts: single images/);
  assert.equal(T.listReports<{ id: string }>("az", "trends", 1)[0].id, r.id, "stored");
  assert.equal(T.trendsOf(db.getBrand("az")!).hashtagLog!.length, 3, "every searched tag counts toward the weekly limit");
});

// ---------- daily email ----------
function post(o: Partial<Post>): Post {
  return db.savePost({ id: o.id ?? `p${Math.random().toString(36).slice(2, 8)}`, brandId: "az", type: "image", status: "ready", title: "t", hook: "", caption: "", hashtags: [], spec: { kind: "photo", sources: [] } as any, mediaUrls: [], revision: 1, changeRequests: [], createdAt: now, updatedAt: now, ...o } as Post);
}

test("daily email: growth vs yesterday, today's posts with numbers, approvals, plan, occasions; plain HTML without images", async () => {
  E.setDailyEmail("az", { enabled: true, to: ["owner@example.test"], time: "21:00", occasionsUrl: "https://www.azkaar.example.test/api/daily-card?date={date}" });
  const tz = "Asia/Karachi";
  const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const y = new Date(Date.now() - 86400_000).toLocaleDateString("en-CA", { timeZone: tz });
  T.saveReport("az", "snapshot", { date: y, igFollowers: 1200, fbFollowers: 200 });
  post({ id: "posted1", status: "posted", title: "Wiladat post", postedAt: new Date().toISOString(), igMediaId: "ig-media-a", igPermalink: "https://instagram.com/p/a", fbPostId: "fb1" });
  post({ id: "draft1", status: "ready", title: "Hadith draft", daily: { kind: "feed", date: today }, scheduledAt: new Date(Date.now() + 3600_000).toISOString() });
  const d = await E.gatherDigest("az");
  assert.equal(d.followers.ig, 1234);
  assert.equal(d.followers.igYesterday, 1200);
  assert.equal(d.followers.fb, 210);
  assert.deepEqual(d.postedToday[0], { title: "Wiladat post", type: "image", permalink: "https://instagram.com/p/a", fb: true, reach: 321, likes: 40 });
  assert.ok(d.approvals.some((a) => a.label === "Daily feed drafts" && a.count === 1));
  assert.equal(d.plan.length, 7);
  assert.ok(d.plan.some((p) => p.items.some((i) => /Hadith draft \(needs approval\)/.test(i))));
  const m = E.renderDigest(d);
  assert.match(m.subject, /^Azkaar growth & plan: \d{4}-\d{2}-\d{2}$/);
  assert.match(m.html, /\+34/, "followers vs yesterday");
  assert.match(m.html, /href="https:\/\/studio\.example\.test\/approve"/);
  assert.ok(!/<img|<script|tracking/i.test(m.html), "no images, scripts or tracking pixels");
  assert.match(m.text, /Instagram followers: 1234 \(\+34 vs yesterday/);
});

test("daily email: sending needs a provider in the environment; Resend works when set; due once a day after 21:00", async () => {
  await assert.rejects(E.sendDigest("az"), /Email isn't set up on the server: add SMTP_HOST/);
  process.env.RESEND_API_KEY = "re_test_not_real";
  process.env.MAIL_FROM = "Studio <studio@example.test>";
  try {
    const r = await E.sendDigest("az");
    assert.equal(r.id, "email_123");
    const sent = calls.find((c) => c.url === "https://api.resend.com/emails")!;
    assert.deepEqual(sent.body.to, ["owner@example.test"]);
    assert.equal(sent.body.from, "Studio <studio@example.test>");
  } finally {
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
  }
  const s = { enabled: true, to: ["a@b.co"], time: "21:00", timezone: "Asia/Karachi" };
  assert.equal(E.digestDue(s, new Date("2026-12-01T15:00:00Z")), false, "20:00 PKT");
  assert.equal(E.digestDue(s, new Date("2026-12-01T16:30:00Z")), true, "21:30 PKT");
  assert.equal(E.digestDue({ ...s, lastSentAt: "2026-12-01T16:05:00Z" }, new Date("2026-12-01T16:30:00Z")), false, "already sent today");
  assert.equal(E.digestDue({ ...s, lastAttemptAt: "2026-12-01T16:20:00Z" }, new Date("2026-12-01T16:30:00Z")), false, "a failed send waits an hour");
  assert.throws(() => E.setDailyEmail("az", { to: ["not an email"] }), /valid email/);
});

// ---------- Facebook repost ----------
test("repost a non-Studio Instagram image to the Page: read back from Instagram, original caption, bytes uploaded", async () => {
  const r = await F.repostToPage("az", { igMediaId: "ig-welcome" });
  assert.deepEqual(r, { fbPostId: "1000000000000004_99", kind: "image", source: "instagram" });
  const up = calls.find((c) => c.method === "POST" && c.url.endsWith("/1000000000000004/photos"))!;
  assert.equal(up.body.source, "<file>");
  assert.equal(up.body.caption, "Welcome to Azkaar 🤍");
  assert.equal(up.body.access_token, "PAGE_TOKEN");
  assert.ok(!calls.some((c) => c.method === "POST" && /graph\.(facebook|instagram)\.com\/v[\d.]+\/(igaz|ig-welcome)/.test(c.url)), "the Instagram post is never written to");
  await assert.rejects(F.repostToPage("az", { igMediaId: "ig-welcome" }), /Already on the Facebook Page/);
});

test("repost a Studio post whose files were cleaned up: carousel from Instagram, caption from Studio; fb id recorded", async () => {
  post({ id: "car1", type: "carousel", status: "posted", caption: "Studio caption", hashtags: ["azkaar"], igMediaId: "ig-carousel", mediaUrls: [] });
  const r = await F.repostToPage("az", { postId: "car1" });
  assert.equal(r.kind, "carousel");
  const feed = calls.find((c) => c.url.endsWith("/1000000000000004/feed"))!;
  assert.equal(feed.body.message, "Studio caption\n\n#azkaar");
  assert.equal(JSON.parse(feed.body.attached_media).length, 2);
  assert.equal(db.getPost("car1")!.fbPostId, "1000000000000004_feed");
});

test("reels: recovered only at full quality; refuses a low-resolution copy or a missing file instead of uploading it", async () => {
  post({ id: "reel1", type: "reel", status: "posted", caption: "Reel 1", igMediaId: "ig-reel", mediaUrls: [], spec: { kind: "video", source: { assetId: "x", url: "" }, probe: { durationSec: 20, width: 1080, height: 1920, bytes: 1 } } as any });
  igReelWidth = 720;
  await assert.rejects(F.repostToPage("az", { postId: "reel1" }), /only returned a 720×1280 copy \(the original was 1080×1920\); not uploading a lower-quality version/);
  igMediaHasUrl = false;
  await assert.rejects(F.repostToPage("az", { postId: "reel1" }), /didn't return the video file/);
  igMediaHasUrl = true;
  igReelWidth = 1080;
  const r = await F.repostToPage("az", { postId: "reel1" });
  assert.equal(r.kind, "reel");
  assert.equal(r.fbPostId, "vid1");
  assert.ok(calls.some((c) => c.url === "https://rupload.facebook.com/video-upload/v23.0/vid1"));
});

test("repost refuses posts not on Instagram yet", async () => {
  post({ id: "notyet", status: "approved" });
  await assert.rejects(F.repostToPage("az", { postId: "notyet" }), /Only posts already on Instagram/);
  void mp4;
});
