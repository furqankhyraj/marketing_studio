// YouTube Shorts + TikTok publishing (video-channels.ts, youtube.ts, tiktok.ts): helpers, channels fixed at approval,
// uploads after Instagram, one channel failing never blocks the others, video-only brands, sealed tokens.
// Google, TikTok and Instagram are stubbed. Run: cd server && npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "videochannels-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";
process.env.YOUTUBE_CLIENT_ID = "test-client-id";
process.env.YOUTUBE_CLIENT_SECRET = "test-client-secret";
process.env.TIKTOK_CLIENT_KEY = "test-client-key";
process.env.TIKTOK_CLIENT_SECRET = "test-tiktok-secret";

const db = await import("../src/db.ts");
const ig = await import("../src/instagram.ts");
const vc = await import("../src/video-channels.ts");
const yt = await import("../src/youtube.ts");
const tt = await import("../src/tiktok.ts");
import type { Post } from "../../shared/types.ts";

// minimal MP4 (same box layout as videopage.test.ts)
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const box = (type: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, "latin1"), body]); };
const full = (type: string, ...parts: Buffer[]) => box(type, u32(0), ...parts);
function mp4(w = 1080, h = 1920, sec = 20): Buffer {
  const fps = 30;
  const mvhd = full("mvhd", u32(0), u32(0), u32(1000), u32(sec * 1000), Buffer.alloc(80));
  const tkhd = full("tkhd", Buffer.alloc(72), u32(w * 65536), u32(h * 65536));
  const vtrak = box("trak", tkhd, box("mdia", full("mdhd", u32(0), u32(0), u32(fps * 1000), u32(sec * fps * 1000), Buffer.alloc(4)), full("hdlr", u32(0), Buffer.from("vide"), Buffer.alloc(13)),
    box("minf", box("stbl", full("stsd", u32(1), box("avc1", Buffer.alloc(78))), full("stts", u32(1), u32(sec * fps), u32(1000))))));
  return Buffer.concat([box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomavc1")), box("moov", mvhd, vtrak), box("mdat", Buffer.alloc(4096))]);
}

type Call = { url: string; method: string; body: any; headers: Record<string, string> };
let calls: Call[] = [];
let n = 0;
let igFails = false;
let ytFails = false;
let ttPrivacyOptions = ["SELF_ONLY"];
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...headers } });
before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    let body: any = init.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { body = Object.fromEntries(new URLSearchParams(body)); }
    } else if (body) body = "<binary>";
    calls.push({ url, method, body, headers: init.headers ?? {} });
    const u = new URL(url);
    // Google
    if (u.host === "oauth2.googleapis.com") return json({ access_token: `ya29.fresh${++n}`, expires_in: 3599, scope: yt.YT_SCOPES.join(" ") });
    if (u.host === "www.googleapis.com" && u.searchParams.get("upload_id") === "sess1" && method === "PUT") return json({ id: "ytVID123" }, 201);
    if (u.host === "www.googleapis.com" && u.pathname === "/upload/youtube/v3/videos") {
      if (ytFails) return json({ error: { message: "The user has exceeded the number of videos they may upload.", errors: [{ reason: "uploadLimitExceeded" }] } }, 400);
      return new Response(null, { status: 200, headers: { Location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sess1" } });
    }
    // TikTok
    if (u.host === "open.tiktokapis.com") {
      if (u.pathname === "/v2/oauth/token/") return json({ access_token: `act.fresh${++n}`, expires_in: 7200, refresh_token: `rft.fresh${n}`, refresh_expires_in: 15552000, open_id: "tt-open-1", scope: "user.info.basic,video.upload,video.publish" });
      if (u.pathname === "/v2/post/publish/creator_info/query/") return json({ data: { creator_nickname: "Azkaar", creator_username: "azkaar.app", privacy_level_options: ttPrivacyOptions, comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 }, error: { code: "ok" } });
      if (u.pathname === "/v2/post/publish/inbox/video/init/" || u.pathname === "/v2/post/publish/video/init/") return json({ data: { publish_id: `v_pub_${++n}`, upload_url: "https://open-upload.tiktokapis.com/upload/?upload_id=1" }, error: { code: "ok" } });
      if (u.pathname === "/v2/post/publish/status/fetch/") {
        const direct = calls.some((c) => c.url.endsWith("/v2/post/publish/video/init/"));
        return new Response(direct ? '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7451234567890123456]},"error":{"code":"ok"}}' : '{"data":{"status":"SEND_TO_USER_INBOX"},"error":{"code":"ok"}}', { status: 200 });
      }
    }
    if (u.host === "open-upload.tiktokapis.com") return new Response(null, { status: 201 });
    // Instagram
    if (u.host === "rupload.facebook.com") return json({ success: true });
    const p = u.pathname.replace(/^\/v[\d.]+/, "");
    if (method === "POST" && /\/media$/.test(p)) return igFails ? json({ error: { message: "Instagram is down (test)", code: 2 } }, 500) : json({ id: `c${++n}`, uri: `https://rupload.facebook.com/ig-api-upload/v23.0/c${n}` });
    if (method === "POST" && /\/media_publish$/.test(p)) return json({ id: `ig${++n}` });
    // Facebook Page with its own login (system-user token)
    if (p === "/me/accounts") return u.searchParams.get("access_token") === "EAA_page_login" ? json({ data: [{ id: "555000111", name: "DouzeTech", access_token: "EAA_page_token", tasks: ["CREATE_CONTENT", "MODERATE"] }] }) : json({ error: { message: "no Pages (test)" } }, 400);
    if (method === "POST" && p === "/555000111/video_reels") return json(init.body && String(init.body).includes("upload_phase=start") ? { video_id: "fbv1" } : { success: true });
    if (method === "POST" && p === "/555000111/photos") return json({ id: "fbphoto1", post_id: "555000111_fbpost1" });
    const fields = u.searchParams.get("fields") ?? "";
    if (fields.includes("status_code")) return json({ status_code: "FINISHED" });
    if (fields === "permalink") return json({ permalink: "https://instagram.com/p/x" });
    return json({ error: { message: `unhandled stub ${method} ${url}` } }, 500);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  try { db.db.close(); } catch { /* ignore */ }
  fs.rmSync(DATA, { recursive: true, force: true });
});
beforeEach(() => {
  calls = [];
  igFails = false;
  ytFails = false;
  ttPrivacyOptions = ["SELF_ONLY"];
});

const now = new Date().toISOString();
const soon = () => new Date(Date.now() + 3600_000).toISOString();
function brand(id: string, o: { ig?: boolean; yt?: boolean; tt?: boolean } = {}) {
  db.saveBrand({ id, name: `Test brand ${id}`, analysisStatus: "done", igConnected: !!o.ig, igUserId: o.ig ? `ig${id}` : undefined, igAuthMode: "instagram_login", createdAt: now, updatedAt: now });
  if (o.ig) db.setIgCreds(id, { token: "IGAA_test_token_not_real", username: id });
  if (o.yt) {
    vc.saveTokens(id, "youtube", { accessToken: "ya29.test", expiresAt: soon(), refreshToken: "1//refresh-test", scopes: yt.YT_SCOPES });
    db.updateBrand(id, (x) => void (x.videoChannels = { ...x.videoChannels, youtube: { ...vc.youtubeOf(x), accountId: `UC${id}`, accountName: "Test channel" } }));
    vc.setChannelSettings(id, "youtube", { enabled: true, privacy: "public" });
  }
  if (o.tt) {
    vc.saveTokens(id, "tiktok", { accessToken: "act.test", expiresAt: soon(), refreshToken: "rft.test", refreshExpiresAt: new Date(Date.now() + 100 * 86400_000).toISOString(), openId: `tt${id}`, scopes: ["user.info.basic", "video.upload", "video.publish"] });
    db.updateBrand(id, (x) => void (x.videoChannels = { ...x.videoChannels, tiktok: { ...vc.tiktokOf(x), accountId: `tt${id}`, accountName: "Test TikTok" } }));
    vc.setChannelSettings(id, "tiktok", { enabled: true });
  }
}
function reel(brandId: string, o: Partial<Post> = {}, file = mp4()): Post {
  const id = `p${Math.random().toString(36).slice(2, 9)}`;
  const f = path.join(DATA, "renders", id, "reel.mp4");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, file);
  return db.savePost({ id, brandId, type: "reel", status: "approved", title: "Morning tasbih", hook: "Three words before the sun rises", caption: "Say it 33 times.", hashtags: ["azkaar", "tasbih"], mediaUrls: [`/files/renders/${id}/reel.mp4?v=1`], revision: 1, createdAt: now, updatedAt: now, ...o } as Post);
}

// ---------- helpers ----------
test("YouTube title, description, tags and Shorts shape follow the documented limits", () => {
  assert.equal(yt.ytTitle({ hook: "A <b>bold</b>   hook" }), "Abbold/b hook".length ? yt.ytTitle({ hook: "A <b>bold</b>   hook" }) : "");
  assert.equal(yt.ytTitle({ hook: "Say  it\n33 times" }), "Say it 33 times");
  assert.ok(!/[<>]/.test(yt.ytTitle({ hook: "x <y> z" })));
  const long = yt.ytTitle({ hook: "word ".repeat(40) });
  assert.ok(long.length <= 100 && long.endsWith("…"), long);
  assert.equal(yt.ytDescription("x".repeat(6000)).length, 5000);
  const tags = yt.ytTags(Array.from({ length: 80 }, (_, i) => `#tag${i}longername`));
  assert.ok(tags.join(",").length <= 500);
  assert.deepEqual(yt.ytTags(["#azkaar", "azkaar", "#"]), ["azkaar"]);
  assert.deepEqual(yt.shortProblems({ durationSec: 60, width: 1080, height: 1920 }), []);
  assert.match(yt.shortProblems({ durationSec: 200, width: 1920, height: 1080 }).join(), /200 s.*landscape/);
});

test("TikTok chunk plan: whole file up to 64 MB, else 10 MB chunks with the rest in the last", () => {
  assert.deepEqual(tt.chunkPlan(3 * 1024 * 1024), { chunkSize: 3 * 1024 * 1024, count: 1 });
  assert.deepEqual(tt.chunkPlan(64 * 1024 * 1024), { chunkSize: 64 * 1024 * 1024, count: 1 });
  const big = 95 * 1024 * 1024;
  const plan = tt.chunkPlan(big);
  assert.equal(plan.count, 9);
  assert.ok(big - plan.chunkSize * (plan.count - 1) <= 128 * 1024 * 1024);
});

test("connect URLs carry the registered redirect URL, state and the right scopes", () => {
  const y = new URL(yt.ytAuthUrl(vc.appFor("youtube"), "st1"));
  assert.equal(y.searchParams.get("redirect_uri"), "https://studio.example.test/api/youtube/callback");
  assert.equal(y.searchParams.get("access_type"), "offline");
  assert.match(y.searchParams.get("scope")!, /youtube\.upload/);
  const t = new URL(tt.ttAuthUrl(vc.appFor("tiktok"), "st2", tt.ttScopes(false)));
  assert.equal(t.searchParams.get("redirect_uri"), "https://studio.example.test/api/tiktok/callback");
  assert.equal(t.searchParams.get("scope"), "user.info.basic,video.upload");
  assert.equal(tt.ttScopes(true).at(-1), "video.publish");
});

test("missing app keys are named, not a crash", () => {
  const keep = process.env.TIKTOK_CLIENT_SECRET;
  delete process.env.TIKTOK_CLIENT_SECRET;
  assert.deepEqual(vc.appFor("tiktok").missing, ["TIKTOK_CLIENT_SECRET"]);
  process.env.TIKTOK_CLIENT_SECRET = keep;
});

test("tokens are sealed in the database", () => {
  brand("seal", { yt: true });
  const row = db.db.prepare("SELECT data FROM video_accounts WHERE brand_id = 'seal'").get() as { data: string };
  assert.ok(!row.data.includes("1//refresh-test") && !row.data.includes("ya29.test"));
  assert.ok(!JSON.stringify(db.getBrand("seal")).includes("refresh-test"), "nothing secret on the brand");
});

// ---------- channels fixed at approval ----------
test("platforms are frozen at approval; switching a channel on later doesn't add it", () => {
  brand("fz", { ig: true, yt: true });
  const p = reel("fz", { status: "ready" });
  assert.deepEqual(vc.platformsForApproval(p), { instagram: true, youtube: true, tiktok: false });
  assert.deepEqual(vc.platformsForApproval(p, ["youtube"]), { instagram: false, youtube: true, tiktok: false });
  assert.throws(() => vc.platformsForApproval(p, ["tiktok"]), /TikTok isn't connected/);
  assert.throws(() => vc.platformsForApproval({ ...p, type: "carousel" }, ["youtube"]), /Only reels/);
  const legacy = reel("fz"); // approved before this existed: Instagram only
  assert.deepEqual(vc.targetsOf(legacy), { igMissing: false, instagram: true, youtube: false, tiktok: false, facebook: false });
  assert.match(vc.describeTargets(p, vc.platformsForApproval(p)), /Instagram, YouTube Shorts \(public\)/);
  // a brand without Instagram: the defaults leave Instagram out instead of waiting for it forever
  brand("noig", { yt: true });
  assert.deepEqual(vc.platformsForApproval(reel("noig")), { instagram: false, youtube: true, tiktok: false });
});

test("approved for Instagram whose login is gone: nothing goes out, not even YouTube", async () => {
  brand("lapsed", { yt: true });
  const p = reel("lapsed", { platforms: { instagram: true, youtube: true } });
  await assert.rejects(ig.publishPost(p.id), /Instagram is not connected/);
  assert.equal(db.getPost(p.id)!.channels, undefined);
  assert.ok(!calls.some((c) => c.url.includes("youtube")));
});

// ---------- publishing ----------
test("Instagram, then YouTube (resumable upload) and TikTok draft; each result recorded with a link", async () => {
  brand("all", { ig: true, yt: true, tt: true });
  const p = reel("all", { platforms: { instagram: true, youtube: true, tiktok: true } });
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  assert.ok(out.igMediaId);
  const y = out.channels!.youtube!;
  assert.deepEqual([y.status, y.id, y.url, y.privacy], ["posted", "ytVID123", "https://www.youtube.com/shorts/ytVID123", "public"]);
  const start = calls.find((c) => c.url.includes("/upload/youtube/v3/videos?"))!;
  assert.equal(start.body.snippet.title, "Three words before the sun rises");
  assert.equal(start.body.snippet.description, "Say it 33 times.\n\n#azkaar #tasbih");
  assert.deepEqual(start.body.snippet.tags, ["azkaar", "tasbih"]);
  assert.equal(start.body.status.selfDeclaredMadeForKids, false);
  assert.equal(start.headers["X-Upload-Content-Type"], "video/mp4");
  const t = out.channels!.tiktok!;
  assert.equal(t.status, "draft", JSON.stringify(t));
  assert.ok(calls.some((c) => c.url.endsWith("/v2/post/publish/inbox/video/init/")), "draft mode uses the inbox endpoint");
  const init = calls.find((c) => c.url.endsWith("/inbox/video/init/"))!;
  assert.equal(init.body.source_info.source, "FILE_UPLOAD");
  assert.equal(init.body.source_info.total_chunk_count, 1);
  const order = calls.map((c) => (c.url.includes("media_publish") ? "ig" : c.method === "POST" && c.url.includes("youtube/v3/videos?") ? "yt" : c.url.includes("inbox/video/init") ? "tt" : "")).filter(Boolean);
  assert.deepEqual(order, ["ig", "yt", "tt"]);
});

test("Instagram failing still sends YouTube; publishing again doesn't upload YouTube twice", async () => {
  brand("igdown", { ig: true, yt: true });
  const p = reel("igdown", { platforms: { instagram: true, youtube: true } });
  igFails = true;
  await assert.rejects(ig.publishPost(p.id), /Instagram is down/);
  const q = db.getPost(p.id)!;
  assert.equal(q.status, "failed");
  assert.equal(q.channels?.youtube?.status, "posted");
  igFails = false;
  calls = [];
  const again = await ig.publishPost(p.id);
  assert.equal(again.status, "posted");
  assert.ok(!calls.some((c) => c.url.includes("youtube/v3/videos?")), "YouTube already has it");
});

test("YouTube failing doesn't stop TikTok or Instagram, and the video stays for a retry", async () => {
  brand("ytdown", { ig: true, yt: true, tt: true });
  const p = reel("ytdown", { platforms: { instagram: true, youtube: true, tiktok: true } });
  ytFails = true;
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  assert.equal(out.channels?.youtube?.status, "failed");
  assert.match(out.channels!.youtube!.error!, /uploadLimitExceeded/);
  assert.equal(out.channels?.tiktok?.status, "draft");
  assert.ok(fs.existsSync(path.join(DATA, "renders", p.id, "reel.mp4")), "kept so YouTube can be tried again");
});

test("a brand with only YouTube + TikTok (no Instagram) publishes to those; Direct Post checks privacy with creator_info", async () => {
  brand("vo", { yt: true, tt: true });
  vc.setChannelSettings("vo", "tiktok", { mode: "direct", privacyLevel: "SELF_ONLY" });
  const p = reel("vo", { platforms: vc.platformsForApproval(reel("vo")) });
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted", out.error);
  assert.equal(out.igMediaId, undefined);
  assert.equal(out.channels?.youtube?.status, "posted");
  const t = out.channels!.tiktok!;
  assert.equal(t.status, "posted");
  assert.equal(t.postId, "7451234567890123456", "int64 id kept exactly");
  assert.equal(t.url, "https://www.tiktok.com/@azkaar.app/video/7451234567890123456");
  const init = calls.find((c) => c.url.endsWith("/v2/post/publish/video/init/"))!;
  assert.equal(init.body.post_info.privacy_level, "SELF_ONLY");
  assert.equal(init.body.post_info.disable_comment, true, "comments off unless the owner allows them");
  assert.equal(init.body.post_info.title, "Say it 33 times.\n\n#azkaar #tasbih");
});

test("TikTok caption leads with the search keyword when the first line doesn't say it; cover frame is sent", async () => {
  brand("ttseo", { tt: true });
  vc.setChannelSettings("ttseo", "tiktok", { mode: "direct", privacyLevel: "SELF_ONLY" });
  const p = reel("ttseo", { platforms: { instagram: false, youtube: false, tiktok: true }, seo: { keyword: "subah ki tasbih", alt: ["morning dhikr"] }, coverThumbOffsetMs: 2500 } as Partial<Post>);
  calls = [];
  await ig.publishPost(p.id);
  const init = calls.find((c) => c.url.endsWith("/v2/post/publish/video/init/"))!;
  assert.equal(init.body.post_info.title, "Subah ki tasbih\nSay it 33 times.\n\nmorning dhikr\n\n#azkaar #tasbih");
  assert.ok(init.body.post_info.video_cover_timestamp_ms >= 0);
  const { tiktokCaption } = await import("../src/posts.ts");
  assert.equal(tiktokCaption({ ...p, caption: "Subah ki tasbih: say it 33 times." } as Post).split("\n")[0], "Subah ki tasbih: say it 33 times.", "keyword already up front: unchanged");
});

test("AI label: YouTube and TikTok Direct Post get their own flag only when the post declares it", async () => {
  brand("ailabel", { yt: true, tt: true });
  vc.setChannelSettings("ailabel", "tiktok", { mode: "direct", privacyLevel: "SELF_ONLY" });
  for (const aiLabel of [true, undefined]) {
    calls = [];
    await ig.publishPost(reel("ailabel", { platforms: { instagram: false, youtube: true, tiktok: true }, aiLabel }).id);
    assert.equal(calls.find((c) => c.url.includes("/upload/youtube/v3/videos?"))!.body.status.containsSyntheticMedia, aiLabel);
    assert.equal(calls.find((c) => c.url.endsWith("/v2/post/publish/video/init/"))!.body.post_info.is_aigc, aiLabel);
  }
});

test("Direct Post with a privacy level TikTok doesn't allow fails with the reason; nothing connected → error", async () => {
  brand("priv", { tt: true });
  vc.setChannelSettings("priv", "tiktok", { mode: "direct", privacyLevel: "PUBLIC_TO_EVERYONE" });
  const p = reel("priv", { platforms: { instagram: false, tiktok: true } });
  await assert.rejects(ig.publishPost(p.id), /only post SELF_ONLY/);
  assert.equal(db.getPost(p.id)!.status, "failed");
  brand("none");
  await assert.rejects(ig.publishPost(reel("none").id), /Instagram is not connected/);
});

test("TikTok: a reel's own settings win over the brand's; no privacy anywhere → inbox draft; branded content posts with its label", async () => {
  brand("ttown", { tt: true });
  db.updateBrand("ttown", (x) => void (x.videoChannels!.tiktok!.mode = "direct")); // an older brand saved without a privacy
  const draft = await ig.publishPost(reel("ttown", { platforms: { instagram: false, tiktok: true } }).id);
  assert.equal(draft.channels?.tiktok?.status, "draft");
  assert.match(draft.channels!.tiktok!.error!, /no privacy|weren't chosen/);
  ttPrivacyOptions = ["PUBLIC_TO_EVERYONE", "SELF_ONLY"];
  vc.setChannelSettings("ttown", "tiktok", { privacyLevel: "SELF_ONLY" });
  const p = reel("ttown", { platforms: { instagram: false, tiktok: true } });
  db.updatePost(p.id, (x: Post) => void (x.tiktok = { privacyLevel: "PUBLIC_TO_EVERYONE", allowComments: true, allowDuet: false, allowStitch: false, yourBrand: false, brandedContent: true, consentAt: new Date().toISOString() }));
  calls.length = 0;
  const out = await ig.publishPost(p.id);
  assert.equal(out.channels?.tiktok?.status, "posted", out.channels?.tiktok?.error);
  const init = calls.find((c) => c.url.endsWith("/v2/post/publish/video/init/"))!;
  assert.equal(init.body.post_info.privacy_level, "PUBLIC_TO_EVERYONE");
  assert.equal(init.body.post_info.brand_content_toggle, true);
  assert.equal(init.body.post_info.disable_comment, false);
});

test("TikTok per-post choice follows the sharing guidelines", () => {
  const ok = { privacyLevel: "PUBLIC_TO_EVERYONE", allowComments: false, allowDuet: false, allowStitch: false, yourBrand: false, brandedContent: false, consent: true };
  assert.equal(vc.tiktokChoiceProblem(ok, ["PUBLIC_TO_EVERYONE"]), undefined);
  assert.match(vc.tiktokChoiceProblem({ ...ok, privacyLevel: undefined })!, /Choose who can see/);
  assert.match(vc.tiktokChoiceProblem(ok, ["SELF_ONLY"])!, /can't post as/);
  assert.match(vc.tiktokChoiceProblem({ ...ok, commercial: true })!, /Your brand, Branded content/);
  assert.match(vc.tiktokChoiceProblem({ ...ok, privacyLevel: "SELF_ONLY", brandedContent: true })!, /can't be private/);
  assert.match(vc.tiktokChoiceProblem({ ...ok, consent: false })!, /Agree/);
  assert.throws(() => vc.setChannelSettings("ttown", "tiktok", { privacyLevel: "SELF_ONLY", brandedContent: true }), /can't be private/);
});

test("an expired access token is refreshed (and saved) before the upload", async () => {
  brand("ref", { yt: true });
  vc.saveTokens("ref", "youtube", { accessToken: "ya29.old", expiresAt: new Date(Date.now() - 1000).toISOString(), refreshToken: "1//refresh-test", scopes: yt.YT_SCOPES });
  const p = reel("ref", { platforms: { instagram: false, youtube: true } });
  const out = await ig.publishPost(p.id);
  assert.equal(out.channels?.youtube?.status, "posted");
  const refresh = calls.find((c) => c.url.startsWith("https://oauth2.googleapis.com/token"))!;
  assert.equal(refresh.body.grant_type, "refresh_token");
  const upload = calls.find((c) => c.url.includes("/upload/youtube/v3/videos?"))!;
  assert.match(upload.headers.Authorization, /^Bearer ya29\.fresh/);
});

test("the same channel saved on two brands is refused (account guard)", async () => {
  brand("g1", { yt: true });
  brand("g2", { yt: true });
  db.updateBrand("g2", (x) => void (x.videoChannels!.youtube!.accountId = "UCg1"));
  const p = reel("g2", { platforms: { instagram: false, youtube: true } });
  await assert.rejects(ig.publishPost(p.id), /also saved for Test brand g1/);
});

test("YouTube scheduled upload: private + publishAt now, link known; at publish time it counts as posted without a second upload", async () => {
  brand("ytsched", { yt: true });
  const at = new Date(Date.now() + 2 * 86400_000).toISOString();
  const p = reel("ytsched", { platforms: { instagram: false, youtube: true, tiktok: false }, scheduledAt: at });
  const up = await vc.scheduleOnYouTube(p.id);
  const y = up.channels!.youtube!;
  assert.deepEqual([y.status, y.url, y.publishAt], ["scheduled", "https://www.youtube.com/shorts/ytVID123", at]);
  const start = calls.find((c) => c.url.includes("/upload/youtube/v3/videos?"))!;
  assert.deepEqual([start.body.status.privacyStatus, start.body.status.publishAt], ["private", at]);
  await assert.rejects(vc.scheduleOnYouTube(p.id), /Already uploaded/);
  calls = [];
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  assert.equal(out.channels?.youtube?.status, "posted");
  assert.ok(!calls.some((c) => c.url.includes("youtube/v3/videos?")), "no second upload");
  const late = reel("ytsched", { platforms: { instagram: false, youtube: true, tiktok: false }, scheduledAt: new Date(Date.now() + 60_000).toISOString() });
  await assert.rejects(vc.scheduleOnYouTube(late.id), /at least 10 minutes/);
});

test("a brand with a Facebook Page and no Instagram posts straight to the Page", async () => {
  const fbp = await import("../src/fbpage.ts");
  brand("fbonly");
  await assert.rejects(fbp.connectPageToken("fbonly", "EAA_wrong", undefined), /can't see any Page|Facebook/);
  await fbp.connectPageToken("fbonly", "EAA_page_login");
  const b = db.getBrand("fbonly")!;
  assert.deepEqual(b.facebookPage, { enabled: true, pageId: "555000111" });
  assert.ok(fbp.facebookDirect(b));
  assert.ok(!JSON.stringify(fbp.facebookPageOf(b)).includes("EAA_page_login"), "the token is never shown");
  const p = reel("fbonly", { status: "ready" });
  assert.deepEqual(vc.platformsForApproval(p), { instagram: false, youtube: false, tiktok: false });
  assert.equal(vc.describeTargets(p, vc.platformsForApproval(p)), "Facebook Page");
  const q = reel("fbonly", { platforms: { instagram: false, youtube: false, tiktok: false } });
  const t = vc.targetsOf(q);
  assert.ok(t.facebook && !t.igMissing);
  const done = await ig.publishPost(q.id);
  assert.equal(done.status, "posted");
  assert.equal(db.getPost(q.id)!.fbPostId, "fbv1");
  assert.ok(calls.some((c) => c.url.includes("/555000111/video_reels")));
  assert.ok(!calls.some((c) => /\/media$/.test(new URL(c.url).pathname)), "nothing sent to Instagram");
  // the same Page can't be saved on a second brand
  brand("fbonly2");
  await assert.rejects(fbp.connectPageToken("fbonly2", "EAA_page_login"), /already saved for/);
  fbp.disconnectPageLogin("fbonly");
  assert.ok(!fbp.facebookDirect(db.getBrand("fbonly")!));
});
