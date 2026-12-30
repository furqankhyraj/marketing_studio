// As-is video reels (MP4 reader + reel spec checks, create, publish) and the Facebook Page copy after an Instagram
// publish (photos, multi-photo, reels, failures that leave Instagram alone), plus media cleanup keeping recurring
// series images. Synthetic MP4s are built box by box (no ffmpeg); Instagram and Facebook are stubbed.
// Run: cd server && npm test   (uses a throwaway DATA_DIR in the OS temp folder)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "videopage-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";
delete process.env.IG_DISABLE_PARAMS;

const M = await import("../src/mp4probe.ts");
const db = await import("../src/db.ts");
const ig = await import("../src/instagram.ts");
const F = await import("../src/fbpage.ts");
const { createVideoPost, createPhotoPost } = await import("../src/autopost-routes.ts");
import type { Post } from "../../shared/types.ts";

// ---------- synthetic MP4 ----------
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const box = (type: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, "latin1"), body]); };
const full = (type: string, ...parts: Buffer[]) => box(type, u32(0), ...parts); // version 0, flags 0
function mp4(o: { w?: number; h?: number; fps?: number; sec?: number; vcodec?: string; audio?: boolean; rate?: number; ch?: number; moovLast?: boolean; mdatBytes?: number } = {}): Buffer {
  const { w = 1080, h = 1920, fps = 30, sec = 20, vcodec = "avc1", audio = true, rate = 48000, ch = 2, moovLast = false, mdatBytes = 2048 } = o;
  const ts = 1000;
  const mvhd = full("mvhd", u32(0), u32(0), u32(ts), u32(sec * ts), Buffer.alloc(80));
  const tkhd = full("tkhd", Buffer.alloc(72), u32(w * 65536), u32(h * 65536));
  const vtrak = box("trak", tkhd, box("mdia", full("mdhd", u32(0), u32(0), u32(fps * 1000), u32(sec * fps * 1000), Buffer.alloc(4)), full("hdlr", u32(0), Buffer.from("vide"), Buffer.alloc(13)),
    box("minf", box("stbl", full("stsd", u32(1), box(vcodec, Buffer.alloc(78))), full("stts", u32(1), u32(sec * fps), u32(1000))))));
  const atrak = box("trak", full("tkhd", Buffer.alloc(80)), box("mdia", full("mdhd", u32(0), u32(0), u32(rate), u32(sec * rate), Buffer.alloc(4)), full("hdlr", u32(0), Buffer.from("soun"), Buffer.alloc(13)),
    box("minf", box("stbl", full("stsd", u32(1), box("mp4a", Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(ch), u16(16), u16(0), u16(0), u32(rate * 65536))), full("stts", u32(1), u32(sec * 47), u32(1024))))));
  const moov = box("moov", mvhd, vtrak, ...(audio ? [atrak] : []));
  const ftyp = box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomavc1"));
  const mdat = box("mdat", Buffer.alloc(mdatBytes));
  return Buffer.concat(moovLast ? [ftyp, mdat, moov] : [ftyp, moov, mdat]);
}

// ---------- stubs ----------
type Call = { url: string; method: string; body: any; headers: Record<string, string> };
let calls: Call[] = [];
let pageVisible = true;
let longSize = 0;
let coverFails = false;
let n = 0;
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    let body: any = init.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = Object.fromEntries(new URLSearchParams(body));
      }
    } else if (body instanceof FormData) {
      body = Object.fromEntries(body);
      if (body.video_file_chunk) body.video_file_chunk = Buffer.from(await body.video_file_chunk.arrayBuffer()); // now: cleanup deletes the file later
    } else if (body) body = "<binary>";
    calls.push({ url, method, body, headers: init.headers ?? {} });
    const u = new URL(url);
    if (u.host === "rupload.facebook.com") return json({ success: true });
    const p = u.pathname.replace(/^\/v[\d.]+/, "");
    // Instagram (graph.instagram.com or graph.facebook.com IG paths)
    if (method === "POST" && /\/media$/.test(p)) return json({ id: `c${++n}`, uri: `https://rupload.facebook.com/ig-api-upload/v23.0/c${n}` });
    if (method === "POST" && /\/media_publish$/.test(p)) return json({ id: `ig${++n}` });
    const fields = u.searchParams.get("fields") ?? "";
    if (fields.includes("status_code")) return json({ status_code: "FINISHED" });
    if (fields === "permalink") return json({ permalink: "https://instagram.com/p/x" });
    // Facebook Page
    if (p === "/me/accounts") return json({ data: pageVisible ? [{ id: "100000000000003", name: "Azkaar", access_token: "PAGE_TOKEN_test", tasks: ["CREATE_CONTENT"] }] : [] });
    if (method === "POST" && p === "/100000000000003/photos") return json(body.published === "false" ? { id: `ph${++n}` } : { id: `ph${++n}`, post_id: `100000000000003_${n}` });
    if (method === "POST" && p === "/100000000000003/feed") return json({ id: `100000000000003_feed${++n}` });
    if (method === "POST" && u.host === "graph-video.facebook.com" && p === "/100000000000003/videos") {
      // Facebook names the next part; two parts here
      if (body.upload_phase === "start") {
        longSize = Number(body.file_size);
        return json({ upload_session_id: "sess1", video_id: "longvid9", start_offset: "0", end_offset: String(Math.ceil(longSize / 2)) });
      }
      if (body.upload_phase === "transfer") return json({ start_offset: String(Number(body.start_offset) + body.video_file_chunk.length), end_offset: String(longSize) });
      return json({ success: true });
    }
    if (method === "POST" && p === "/vid77/thumbnails") return coverFails ? json({ error: { message: "video not ready", code: 100 } }, 400) : json({ success: true });
    if (method === "POST" && p === "/100000000000003/video_reels")
      return body.upload_phase === "start" ? json({ video_id: "vid77", upload_url: "https://rupload.facebook.com/video-upload/v23.0/vid77" }) : json({ success: true });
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
  pageVisible = true;
  db.setSetting("publicBaseUrl", "https://studio.douzetech.test");
});

const now = new Date().toISOString();
function brand(id: string, mode: "instagram_login" | "facebook_login" = "facebook_login", page = true) {
  if (page) for (const b of db.listBrands()) if (b.facebookPage?.pageId === "100000000000003") db.updateBrand(b.id, (x) => void (x.facebookPage = undefined)); // one Page per brand (account guard)
  db.saveBrand({ id, name: id, analysisStatus: "done", igConnected: true, igUserId: `ig${id}`, igAuthMode: mode, createdAt: now, updatedAt: now, ...(page ? { facebookPage: { enabled: true, pageId: "100000000000003" } } : {}) });
  db.setIgCreds(id, { token: mode === "facebook_login" ? "EAA_test_system_user_token" : "IGAA_test_token_not_real", username: id });
}
function asset(brandId: string, name: string, buf: Buffer, kind: "video" | "image" = "video") {
  const file = path.join(DATA, "uploads", brandId, `${Math.random().toString(36).slice(2, 8)}-${name}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  return db.saveAsset({ id: `a${Math.random().toString(36).slice(2, 10)}`, brandId, kind, url: `https://studio.example.test/files/${path.relative(DATA, file)}`, path: file, originalName: name, mime: kind === "video" ? "video/mp4" : "image/jpeg", size: buf.length, createdAt: now });
}
const approve = (id: string) => db.updatePost(id, (x) => void (x.status = "approved"));

// ---------- MP4 reader + specs ----------
test("MP4 reader: size, fps, duration, codecs, audio, moov position", () => {
  const f = path.join(DATA, "probe.mp4");
  fs.writeFileSync(f, mp4());
  const i = M.probeMp4(f);
  assert.deepEqual([i.width, i.height, i.fps, i.durationSec, i.videoCodec, i.audioCodec, i.sampleRate, i.channels, i.moovFirst, i.brand], [1080, 1920, 30, 20, "avc1", "mp4a", 48000, 2, true, "isom"]);
  assert.deepEqual(M.igReelProblems(i), []);
  assert.deepEqual(M.fbReelProblems(i), []);
});

test("reel spec checks name exactly what Instagram or Facebook would refuse", () => {
  const probe = (o: Parameters<typeof mp4>[0]) => {
    const f = path.join(DATA, `p-${Math.random()}.mp4`);
    fs.writeFileSync(f, mp4(o));
    return M.probeMp4(f);
  };
  assert.match(M.igReelProblems(probe({ moovLast: true })).join(), /moov atom at the end/);
  assert.match(M.igReelProblems(probe({ w: 2160, h: 3840 })).join(), /2160 px wide \(1920 max\)/);
  assert.match(M.igReelProblems(probe({ sec: 2 })).join(), /3 s minimum/);
  assert.match(M.igReelProblems(probe({ fps: 20 })).join(), /20 fps \(23–60\)/);
  assert.match(M.igReelProblems(probe({ vcodec: "vp09" })).join(), /H\.264 or HEVC/);
  assert.match(M.igReelProblems(probe({ ch: 6 })).join(), /mono or stereo only/);
  assert.deepEqual(M.igReelProblems(probe({ audio: false })), [], "no audio track is fine");
  const long = probe({ sec: 120 });
  assert.deepEqual(M.igReelProblems(long), [], "Instagram allows 2 min");
  assert.match(M.fbReelProblems(long).join(), /Facebook reels: 3–90 s/);
  assert.match(M.fbReelProblems(probe({ w: 480, h: 854 })).join(), /at least 540×960/);
  const junk = path.join(DATA, "x.mp4");
  fs.writeFileSync(junk, "not a video at all");
  assert.throws(() => M.probeMp4(junk), /no moov box/);
});

// ---------- as-is video posts ----------
test("createVideoPost: ready as-is reel, the file itself (no re-encode), own audio name kept, cover image prepared", async () => {
  brand("v1", "instagram_login", false);
  const v = asset("v1", "wiladat-reel.mp4", mp4());
  const coverJpg = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#123456" } }).jpeg().toBuffer();
  const c = asset("v1", "cover.jpg", coverJpg, "image");
  const p = await createVideoPost("v1", { mediaAssetId: v.id, coverAssetId: c.id, caption: "Wiladat Mubarak", hashtags: ["azkaar"] });
  assert.equal(p.status, "ready", p.error);
  assert.equal(p.type, "reel");
  assert.match(p.mediaUrls[0], /\/renders\/[^/]+\/reel\.mp4\?v=1$/);
  const local = path.join(DATA, "renders", p.id, "reel.mp4");
  assert.ok(fs.readFileSync(local).equals(fs.readFileSync(v.path)), "byte-identical to the upload");
  assert.equal(p.audioName, "");
  assert.match(p.coverUrl!, /cover\.jpg/);
  assert.equal((p.spec as any).probe.durationSec, 20);
});

test("createVideoPost refuses what Instagram wouldn't take, and non-videos", async () => {
  const bad = asset("v1", "end.mp4", mp4({ moovLast: true }));
  const p = await createVideoPost("v1", { mediaAssetId: bad.id });
  assert.equal(p.status, "failed");
  assert.match(p.error!, /moov atom at the end.*doesn't re-encode/);
  const img = asset("v1", "x.jpg", Buffer.alloc(10), "image");
  await assert.rejects(createVideoPost("v1", { mediaAssetId: img.id }), /is a image, not a video/);
});

test("publishing an as-is reel: resumable upload of the file, cover_url, no audio rename; Instagram Login brand → no Facebook", async () => {
  const v = asset("v1", "pub.mp4", mp4());
  const c = asset("v1", "cov.jpg", await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#000" } }).jpeg().toBuffer(), "image");
  const p = await createVideoPost("v1", { mediaAssetId: v.id, coverAssetId: c.id, caption: "Reel" });
  approve(p.id);
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  const media = calls.find((x) => x.method === "POST" && /\/media$/.test(x.url))!;
  assert.equal(media.body.media_type, "REELS");
  assert.equal(media.body.upload_type, "resumable");
  assert.match(media.body.cover_url, /^https:\/\/studio\.douzetech\.test\/files\/renders\/.+\/cover\.jpg/);
  assert.equal(media.body.audio_name, undefined, "the reel's own audio name is kept");
  assert.ok(calls.some((x) => x.url.startsWith("https://rupload.facebook.com/ig-api-upload/")));
  assert.ok(!calls.some((x) => x.url.includes("/me/accounts")), "no Facebook Page set for this brand");
});

// ---------- Facebook Page ----------
test("image post → Facebook Page photo with the same caption, using the Page token; fb post id recorded", async () => {
  brand("f1");
  const img = asset("f1", "design.png", await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#abc" } }).png().toBuffer(), "image");
  const p = await createPhotoPost("f1", { mediaAssetIds: [img.id], caption: "Wiladat Mubarak 🤍", hashtags: ["azkaar"] });
  approve(p.id);
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  const photo = calls.find((x) => x.method === "POST" && x.url.endsWith("/100000000000003/photos"))!;
  assert.match(photo.body.url, /^https:\/\/studio\.douzetech\.test\/files\/renders\/.+\/photo-1\.jpg/);
  assert.equal(photo.body.caption, "Wiladat Mubarak 🤍\n\n#azkaar");
  assert.equal(photo.body.access_token, "PAGE_TOKEN_test");
  const q = db.getPost(p.id)!;
  assert.match(q.fbPostId!, /^100000000000003_/);
  assert.ok(db.listPostEvents(p.id).some((e) => e.action === "facebook_posted"));
  // the Facebook copy ran before media cleanup removed the files
  assert.ok(calls.indexOf(photo) < calls.length);
});

test("carousel → unpublished photos + one Page post with attached_media", async () => {
  const a = asset("f1", "s1.png", await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#111" } }).png().toBuffer(), "image");
  const b = asset("f1", "s2.png", await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#222" } }).png().toBuffer(), "image");
  const p = await createPhotoPost("f1", { mediaAssetIds: [a.id, b.id], caption: "Slides" });
  approve(p.id);
  await ig.publishPost(p.id);
  const ups = calls.filter((x) => x.url.endsWith("/100000000000003/photos"));
  assert.equal(ups.length, 2);
  assert.ok(ups.every((x) => x.body.published === "false"));
  const feed = calls.find((x) => x.url.endsWith("/100000000000003/feed"))!;
  assert.equal(JSON.parse(feed.body.attached_media).length, 2);
  assert.equal(feed.body.message, "Slides");
});

test("reel → Facebook Page reel (start, upload the bytes, finish PUBLISHED), even with media cleanup on", async () => {
  const v = asset("f1", "reel.mp4", mp4());
  const p = await createVideoPost("f1", { mediaAssetId: v.id, caption: "Reel caption" });
  approve(p.id);
  await ig.publishPost(p.id);
  const reels = calls.filter((x) => x.url.endsWith("/100000000000003/video_reels"));
  assert.deepEqual(reels.map((x) => x.body.upload_phase), ["start", "finish"]);
  assert.equal(reels[1].body.video_state, "PUBLISHED");
  assert.equal(reels[1].body.description, "Reel caption");
  const up = calls.find((x) => x.url === "https://rupload.facebook.com/video-upload/v23.0/vid77")!;
  assert.equal(up.headers.Authorization, "OAuth PAGE_TOKEN_test");
  assert.equal(db.getPost(p.id)!.fbPostId, "vid77");
  assert.equal(fs.existsSync(path.join(DATA, "renders", p.id, "reel.mp4")), false, "cleanup ran afterwards");
});

test("AI label: sent to Instagram and the Page reel only when the post declares it; a long one isn't sent to the Page unlabelled", async () => {
  const send = async (sec: number, aiLabel: boolean) => {
    calls = [];
    const v = asset("f1", "ai.mp4", mp4({ sec }));
    const p = await createVideoPost("f1", { mediaAssetId: v.id, caption: "Caption" });
    if (aiLabel) db.updatePost(p.id, (x) => void (x.aiLabel = true));
    approve(p.id);
    await ig.publishPost(p.id);
    return {
      ig: calls.find((x) => /\/media$/.test(new URL(x.url).pathname))!.body,
      page: calls.filter((x) => x.url.endsWith("/100000000000003/video_reels")),
      post: db.getPost(p.id)!,
    };
  };
  const on = await send(20, true);
  assert.equal(String(on.ig.is_ai_generated), "true");
  assert.equal(on.page[1].body.is_ai_generated, "true");
  assert.equal(on.page[1].body.description, "Caption", "the caption doesn't change");
  const off = await send(20, false);
  assert.equal(off.ig.is_ai_generated, undefined);
  assert.equal(off.page[1].body.is_ai_generated, undefined);
  const long = await send(103, true);
  assert.equal(long.post.status, "posted");
  assert.ok(!calls.some((x) => x.url.endsWith("/100000000000003/videos")));
  assert.match(long.post.fbError!, /AI label/);
});

test("a reel over 90 s goes to the Page as a normal video with the same caption", async () => {
  calls = [];
  const bytes = mp4({ sec: 103 });
  const v = asset("f1", "long.mp4", bytes);
  const p = await createVideoPost("f1", { mediaAssetId: v.id, caption: "Long caption" });
  approve(p.id);
  await ig.publishPost(p.id);
  assert.equal(calls.some((x) => x.url.includes("/video_reels")), false);
  const up = calls.filter((x) => x.url.endsWith("/100000000000003/videos"));
  assert.deepEqual(up.map((x) => x.body.upload_phase), ["start", "transfer", "transfer", "finish"]);
  assert.ok(Buffer.concat(up.slice(1, 3).map((x) => x.body.video_file_chunk)).equals(bytes), "the parts add up to the exact file");
  assert.equal(up[3].body.description, "Long caption");
  assert.equal(up[3].body.published, "true");
  assert.equal(db.getPost(p.id)!.fbPostId, "longvid9");
  assert.equal(db.getPost(p.id)!.fbError, undefined);

  // the copy failed and Studio already cleared the file: the original from the library goes up instead
  db.updatePost(p.id, (x) => void delete x.fbPostId);
  calls = [];
  const again = asset("f1", "long-again.mp4", bytes);
  const r = await F.repostToPage("f1", { postId: p.id, mediaAssetId: again.id });
  assert.deepEqual([r.fbPostId, r.source], ["longvid9", "library"]);
  assert.equal(calls.find((x) => x.body?.upload_phase === "finish")!.body.description, "Long caption");
  assert.equal(calls.some((x) => /media_publish/.test(x.url)), false, "Instagram isn't touched");
  assert.equal(db.getPost(p.id)!.fbPostId, "longvid9");
  brand("other", "facebook_login", false);
  const foreign = asset("other", "x.mp4", bytes);
  await assert.rejects(F.repostToPage("f1", { postId: p.id, mediaAssetId: foreign.id, force: true }), /this brand's library/);
});

test("a Facebook failure is recorded and leaves the Instagram post alone; Instagram Login brands get a clear reason", async () => {
  pageVisible = false;
  const img = asset("f1", "f.png", await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#333" } }).png().toBuffer(), "image");
  const p = await createPhotoPost("f1", { mediaAssetIds: [img.id] });
  approve(p.id);
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  assert.ok(out.igMediaId);
  const q = db.getPost(p.id)!;
  assert.equal(q.fbPostId, undefined);
  assert.match(q.fbError!, /can't manage Page 100000000000003/);
  assert.equal(calls.filter((x) => /\/media_publish$/.test(x.url)).length, 1, "Instagram published once, never retried");
  // Instagram Login token can't post to Pages
  brand("f2", "instagram_login");
  const img2 = asset("f2", "g.png", await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#444" } }).png().toBuffer(), "image");
  const p2 = await createPhotoPost("f2", { mediaAssetIds: [img2.id] });
  approve(p2.id);
  await ig.publishPost(p2.id);
  assert.match(db.getPost(p2.id)!.fbError!, /needs the brand connected with Unified login/);
});

test("off by default; pageId must be numeric", async () => {
  brand("f3", "facebook_login", false);
  assert.deepEqual(F.facebookPageOf(db.getBrand("f3")!), { enabled: false, pageId: undefined, login: undefined, direct: false });
  assert.throws(() => F.setFacebookPage("f3", { pageId: "azkaar" }), /numeric id/);
  F.setFacebookPage("f3", { pageId: "100000000000003" });
  assert.equal(F.facebookPageOf(db.getBrand("f3")!).enabled, false, "setting the id doesn't switch it on");
});

// ---------- cleanup keeps recurring images ----------
test("media cleanup never deletes images the weekday series uses, even when a post made from one is published", async () => {
  brand("s1", "facebook_login", false);
  const img = asset("s1", "tasbih-sat.png", await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#555" } }).png().toBuffer(), "image");
  db.updateBrand("s1", (x) => void (x.dailyJobs = { series: { enabled: true, timing: { mode: "fajr" }, series: [{ id: "A", items: [{ weekday: "sat", assetId: img.id, url: img.url, sha256: "x", caption: "c" }] }] } }));
  const p = await createPhotoPost("s1", { mediaAssetIds: [img.id] });
  approve(p.id);
  await ig.publishPost(p.id);
  assert.ok(db.getAsset(img.id) && fs.existsSync(img.path), "series image kept");
  const ev = db.listPostEvents(p.id).find((e) => e.action === "media_cleaned")!;
  assert.equal((ev.detail as any).keptAssets[0].id, img.id);
});

void ({} as Post);

test("a finished library video goes to the Page as a normal video with title and thumbnail, once", async () => {
  brand("libv");
  const v = asset("libv", "long.mp4", mp4({ w: 1920, h: 1080, sec: 386 }));
  const t = asset("libv", "thumb.jpg", Buffer.from("jpeg"), "image");
  const post = () => F.postLibraryVideo("libv", { mediaAssetId: v.id, title: " Six signs ", description: "Text", thumbnailAssetId: t.id });
  const both = await Promise.allSettled([post(), post()]);
  assert.deepEqual(both.map((x) => x.status), ["fulfilled", "rejected"], "a second request during the upload is refused");
  const up = calls.filter((x) => x.body?.upload_phase);
  assert.deepEqual(up.map((x) => x.body.upload_phase), ["start", "transfer", "transfer", "finish"]);
  assert.equal(up[3].body.title, "Six signs");
  assert.equal(up[3].body.description, "Text");
  assert.equal(up[3].body.published, "true");
  assert.equal(up[3].body.thumb.size, 4);
  assert.ok(!calls.some((x) => /video_reels/.test(x.url)), "not a reel");
  assert.equal(db.getBrand("libv")!.facebookVideos![v.id], "longvid9");
  await assert.rejects(post(), /Already on the Facebook Page/);
  assert.equal(calls.filter((x) => x.body?.upload_phase === "start").length, 1);
});

test("a library video of another brand is refused", async () => {
  brand("liba");
  const v = asset("someoneelse", "x.mp4", mp4());
  await assert.rejects(F.postLibraryVideo("liba", { mediaAssetId: v.id, title: "T" }), /this brand's library/);
  assert.equal(calls.length, 0);
});

test("Page reel: gets the post's cover; a refused cover doesn't touch the published reel; the cover can be changed later", async () => {
  brand("cov");
  const pic = await sharp({ create: { width: 540, height: 960, channels: 3, background: "#884400" } }).png().toBuffer();
  const covers = () => calls.filter((x) => x.url.endsWith("/vid77/thumbnails"));
  const publish = async () => {
    calls = [];
    const p = await createVideoPost("cov", { mediaAssetId: asset("cov", "c.mp4", mp4()).id, coverAssetId: asset("cov", "c.png", pic, "image").id, caption: "C" } as any);
    approve(p.id);
    await ig.publishPost(p.id);
    return db.getPost(p.id)!;
  };
  const ok = await publish();
  assert.equal(covers().length, 1);
  assert.equal(covers()[0].body.is_preferred, "true");
  assert.equal(covers()[0].body.source.type, "image/jpeg");
  assert.equal(covers()[0].body.access_token, "PAGE_TOKEN_test");
  assert.ok(db.listPostEvents(ok.id).some((e) => e.action === "facebook_cover_set"));

  coverFails = true;
  try {
    const bad = await publish();
    assert.equal(bad.status, "posted");
    assert.equal(bad.fbPostId, "vid77");
    assert.equal(bad.fbError, undefined);
    assert.ok(db.listPostEvents(bad.id).some((e) => e.action === "facebook_cover_failed"));
    await assert.rejects(F.setFacebookCover(bad.id, asset("cov", "d.png", pic, "image").id), /video not ready/);
  } finally {
    coverFails = false;
  }

  calls = [];
  await F.setFacebookCover(ok.id, asset("cov", "e.png", pic, "image").id);
  assert.equal(covers().length, 1);
  await assert.rejects(F.setFacebookCover(ok.id, asset("someoneelse", "f.png", pic, "image").id), /this brand's library/);
});
