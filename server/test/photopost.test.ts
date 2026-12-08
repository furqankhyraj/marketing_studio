// As-is posts (the owner's own finished designs): layout maths, real pixel round-trips through sharp, the create flow,
// publishing params on both hosts, and checks that template image posts are unchanged. Never calls Meta.
// Run: cd server && npm test   (uses a throwaway DATA_DIR in the OS temp folder)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "photopost-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";
delete process.env.IG_DISABLE_PARAMS;

const P = await import("../src/photopost.ts");
const F = await import("../src/fetch-asset.ts");
const db = await import("../src/db.ts");
const ig = await import("../src/instagram.ts");
const { createPhotoPost } = await import("../src/autopost-routes.ts");
const { normalizeSpec } = await import("../src/posts.ts");
const { heuristicAltText } = await import("../src/alttext.ts");
const { requestChange } = await import("../src/change.ts");
const { enqueueRender } = await import("../src/render.ts");
const V = process.env.IG_API_VERSION || "v23.0";
import type { Brand, ImageSpec, PhotoSpec, Post } from "../../shared/types.ts";

// ---------- fetch stub (publishing) ----------
type Call = { url: string; method: string; body: any };
let calls: Call[] = [];
let failPublish = false;
const realFetch = globalThis.fetch;
let n = 0;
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
        /* form */
      }
    }
    calls.push({ url, method, body });
    const u = new URL(url);
    if (!["graph.instagram.com", "graph.facebook.com"].includes(u.host)) throw new Error(`unexpected host ${url}`);
    if (method === "POST" && /\/media$/.test(u.pathname)) return json({ id: `c${++n}` });
    if (method === "POST" && /\/media_publish$/.test(u.pathname))
      return failPublish ? json({ error: { message: "Media upload has failed", code: 9007 } }, 400) : json({ id: "m-published" });
    const fields = u.searchParams.get("fields") ?? "";
    if (fields.includes("status_code")) return json({ status_code: "FINISHED" });
    if (fields === "permalink") return json({ permalink: "https://instagram.com/p/x" });
    return json({ error: { message: "unhandled stub route" } }, 500);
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
  failPublish = false;
  db.setSetting("cleanupAfterPublish", null);
  db.setSetting("publicBaseUrl", "https://studio.example.test");
});

// ---------- fixtures ----------
const now = new Date().toISOString();
const brand: Brand = { id: "az", name: "Azkaar Test", analysisStatus: "done", igConnected: true, igUserId: "1789", createdAt: now, updatedAt: now };
db.saveBrand(brand);
db.setIgCreds("az", { token: "IGAA_test_token_not_real_123456", expires: new Date(Date.now() + 30 * 86400000).toISOString(), username: "az" });
db.saveBrand({ ...brand, id: "other", name: "Other", igConnected: false, igUserId: undefined });

/** A test design: four solid quadrants (red, green, blue, yellow) so we can check pixels survive unchanged. */
async function quadrants(file: string, w: number, h: number, fmt: "png" | "jpeg" = "png") {
  const hw = Math.floor(w / 2);
  const hh = Math.floor(h / 2);
  const block = (r: number, g: number, b: number, bw: number, bh: number) => sharp({ create: { width: bw, height: bh, channels: 3, background: { r, g, b } } }).png().toBuffer();
  const img = sharp({ create: { width: w, height: h, channels: 3, background: { r: 0, g: 0, b: 0 } } }).composite([
    { input: await block(220, 30, 30, hw, hh), left: 0, top: 0 },
    { input: await block(30, 200, 60, w - hw, hh), left: hw, top: 0 },
    { input: await block(40, 60, 210, hw, h - hh), left: 0, top: hh },
    { input: await block(240, 220, 40, w - hw, h - hh), left: hw, top: hh },
  ]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await (fmt === "png" ? img.png() : img.jpeg({ quality: 95 })).toFile(file);
  return file;
}
async function pixel(file: string, x: number, y: number) {
  const { data } = await sharp(file).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return [data[0], data[1], data[2]];
}
const close = (a: number[], b: number[], tol = 10) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

async function asset(brandId: string, name: string, w: number, h: number, fmt: "png" | "jpeg" = "png") {
  const file = path.join(DATA, "uploads", brandId, `${Math.random().toString(36).slice(2, 8)}-${name}`);
  await quadrants(file, w, h, fmt);
  return db.saveAsset({ id: `a${Math.random().toString(36).slice(2, 10)}`, brandId, kind: "image", url: `https://studio.example.test/files/${path.relative(DATA, file)}`, path: file, originalName: name, mime: fmt === "png" ? "image/png" : "image/jpeg", size: fs.statSync(file).size, createdAt: now });
}

// ---------- layout maths ----------
test("photoLayout: the owner's 4:5 designs only shrink to Instagram's 1440 px width, no padding", () => {
  for (const [w, h] of [[2160, 2700], [3240, 4050]]) {
    const L = P.photoLayout(w, h);
    assert.deepEqual([L.width, L.height, L.contentWidth, L.contentHeight], [1440, 1800, 1440, 1800], `${w}x${h}`);
    assert.equal(L.padded, false);
    assert.equal(L.scaled, true);
  }
  const same = P.photoLayout(1080, 1350);
  assert.deepEqual([same.width, same.height, same.scaled, same.padded], [1080, 1350, false, false], "already fine: untouched size");
});

test("photoLayout: out-of-range ratios are padded (never cropped), centred", () => {
  const tall = P.photoLayout(1080, 1920); // 9:16 → 4:5 canvas
  assert.equal(tall.width / tall.height, 0.8);
  assert.equal(tall.contentHeight, tall.height, "full height kept");
  assert.ok(tall.left > 0 && Math.abs(tall.left - tall.right) <= 1, "side padding, centred");
  assert.equal(tall.contentWidth + tall.left + tall.right, tall.width);
  const wide = P.photoLayout(3000, 1000); // 3:1 → 1.91:1
  assert.ok(Math.abs(wide.width / wide.height - 1.91) < 0.01);
  assert.equal(wide.width, 1440);
  assert.equal(wide.contentWidth, 1440, "full width kept");
  assert.ok(wide.top > 0 && Math.abs(wide.top - wide.bottom) <= 1);
  const small = P.photoLayout(200, 250);
  assert.equal(small.width, 320, "upscaled to Instagram's 320 px minimum");
  const square = P.photoLayout(1080, 1080);
  assert.equal(square.padded, false, "1:1 is inside the range");
});

test("photoLayout with a carousel target ratio pads later slides to the first slide's ratio", () => {
  const L = P.photoLayout(1080, 1350, 1); // a 4:5 slide after a 1:1 first slide
  assert.equal(L.width, L.height);
  assert.equal(L.contentHeight, L.height);
  assert.ok(L.left > 0);
  assert.equal(P.clampRatio(0.5), 0.8);
  assert.equal(P.clampRatio(3), 1.91);
});

// ---------- real images ----------
test("normalizePhoto keeps the source pixels: 2160×2700 PNG → 1440×1800 sRGB JPEG, same colours, ≤ 8 MB", async () => {
  const src = await quadrants(path.join(DATA, "src", "hadith.png"), 2160, 2700);
  const out = path.join(DATA, "out", "hadith.jpg");
  const r = await P.normalizePhoto(src, out);
  const m = await sharp(out).metadata();
  assert.equal(m.format, "jpeg");
  assert.equal(m.space, "srgb");
  assert.deepEqual([m.width, m.height], [1440, 1800]);
  assert.ok(r.bytes <= P.IG_MAX_BYTES);
  assert.deepEqual([r.srcWidth, r.srcHeight], [2160, 2700]);
  // quadrant centres keep their colours: nothing was drawn over the design
  assert.ok(close(await pixel(out, 360, 450), [220, 30, 30]), "top-left red");
  assert.ok(close(await pixel(out, 1080, 450), [30, 200, 60]), "top-right green");
  assert.ok(close(await pixel(out, 360, 1350), [40, 60, 210]), "bottom-left blue");
  assert.ok(close(await pixel(out, 1080, 1350), [240, 220, 40]), "bottom-right yellow");
});

test("normalizePhoto: an image Instagram already accepts keeps its exact size; a 9:16 one gets pad bars, not a crop", async () => {
  const ok = await P.normalizePhoto(await quadrants(path.join(DATA, "src", "ok.png"), 1080, 1350), path.join(DATA, "out", "ok.jpg"));
  assert.deepEqual([ok.width, ok.height, ok.scaled, ok.padded], [1080, 1350, false, false]);
  const tallSrc = await quadrants(path.join(DATA, "src", "tall.png"), 1080, 1920);
  const tall = await P.normalizePhoto(tallSrc, path.join(DATA, "out", "tall.jpg"), { padColor: "#000000" });
  assert.ok(tall.padded);
  assert.equal(tall.width / tall.height, 0.8);
  assert.ok(close(await pixel(tall.path, 2, tall.height / 2), [0, 0, 0], 6), "left pad bar in padColor");
  const L = P.photoLayout(1080, 1920);
  assert.ok(close(await pixel(tall.path, L.left + 20, 20), [220, 30, 30]), "design's top-left corner still visible (not cropped)");
  assert.ok(close(await pixel(tall.path, L.left + L.contentWidth - 20, tall.height - 20), [240, 220, 40]), "bottom-right corner still visible");
});

// ---------- create flow ----------
test("createPhotoPost: one asset → 'ready' image post with the stored JPEG; no template, no auto-approval", async () => {
  const a = await asset("az", "hadith-12.png", 2160, 2700);
  const p = await createPhotoPost("az", { mediaAssetIds: [a.id], caption: "Hadith of the day", hashtags: ["#hadith", "sunnah"], altText: "Arabic hadith text on a cream background" });
  assert.equal(p.status, "ready", p.error);
  assert.equal(p.type, "image");
  const spec = p.spec as PhotoSpec;
  assert.equal(spec.kind, "photo");
  assert.deepEqual([spec.width, spec.height], [1440, 1800]);
  assert.deepEqual([spec.sources[0].width, spec.sources[0].height], [2160, 2700]);
  assert.equal(spec.sources[0].url, a.url, "the original upload is referenced, not replaced");
  assert.equal(p.mediaUrls.length, 1);
  assert.match(p.mediaUrls[0], /\/files\/renders\/[^/]+\/photo-1\.jpg\?v=1$/);
  assert.ok(p.thumbnailUrl?.includes("/thumb.jpg"));
  assert.deepEqual(p.hashtags, ["hadith", "sunnah"]);
  assert.deepEqual(p.altText, ["Arabic hadith text on a cream background"]);
  assert.ok(!("headline" in spec) && !("style" in spec) && !("design" in spec), "no template fields at all");
  const local = path.join(DATA, "renders", p.id, "photo-1.jpg");
  assert.ok(close(await pixel(local, 360, 450), [220, 30, 30]), "published file carries the design's pixels");
});

test("createPhotoPost: 2+ assets → carousel; later slides padded to the first slide's ratio", async () => {
  const a = await asset("az", "eid-1.jpg", 3240, 4050, "jpeg");
  const b = await asset("az", "eid-2.png", 1080, 1080);
  const p = await createPhotoPost("az", { mediaAssetIds: [a.id, b.id], caption: "Eid Mubarak", schedule: false });
  assert.equal(p.status, "ready", p.error);
  assert.equal(p.type, "carousel");
  assert.equal(p.scheduledAt, undefined);
  assert.equal(p.mediaUrls.length, 2);
  const m2 = await sharp(path.join(DATA, "renders", p.id, "photo-2.jpg")).metadata();
  assert.equal(m2.width! / m2.height!, 0.8, "1:1 slide padded to the first slide's 4:5, so Instagram crops nothing");
});

test("createPhotoPost rejects other brands' assets, non-images and empty lists", async () => {
  const foreign = await asset("other", "x.png", 100, 100);
  await assert.rejects(createPhotoPost("az", { mediaAssetIds: [foreign.id] }), /not in this brand's media library/);
  await assert.rejects(createPhotoPost("az", { mediaAssetIds: [] }), /at least one image asset id/);
  const vid = db.saveAsset({ id: "vid1", brandId: "az", kind: "video", url: "https://studio.example.test/files/uploads/az/v.mp4", path: path.join(DATA, "uploads", "az", "v.mp4"), originalName: "v.mp4", mime: "video/mp4", size: 1, createdAt: now });
  await assert.rejects(createPhotoPost("az", { mediaAssetIds: [vid.id] }), /is a video, not an image/);
  await assert.rejects(createPhotoPost("az", { mediaAssetIds: [(await asset("az", "y.png", 100, 100)).id], padColor: "red" }), /padColor/);
});

test("as-is posts can't be redesigned: change requests are refused with a clear message", async () => {
  const p = await createPhotoPost("az", { mediaAssetIds: [(await asset("az", "c.png", 1080, 1350)).id] });
  await assert.rejects(requestChange(p.id, "make the headline bigger"), (e: any) => e.status === 400 && /posted exactly as uploaded/.test(e.message));
  assert.equal(db.getPost(p.id)?.status, "ready", "status untouched");
});

test("editing an as-is post's images re-runs the conversion on this server (never the render queue)", async () => {
  const p = await createPhotoPost("az", { mediaAssetIds: [(await asset("az", "d.png", 1080, 1350)).id] });
  const b = await asset("az", "e.png", 1080, 1080);
  const spec = normalizeSpec("image", { kind: "photo", sources: [{ assetId: b.id }] }, brand);
  db.updatePost(p.id, (x) => {
    x.spec = spec;
    x.revision = 2;
  });
  enqueueRender(p.id);
  for (let i = 0; i < 100 && db.getPost(p.id)?.status !== "ready"; i++) await new Promise((r) => setTimeout(r, 20));
  const q = db.getPost(p.id)!;
  assert.equal(q.status, "ready", q.error);
  assert.match(q.mediaUrls[0], /photo-1\.jpg\?v=2$/);
  assert.deepEqual([(q.spec as PhotoSpec).width, (q.spec as PhotoSpec).height], [1080, 1080]);
  assert.throws(() => normalizeSpec("image", { kind: "photo", sources: [{ assetId: b.id }, { assetId: b.id }] }, brand), /exactly one image/);
  assert.throws(() => normalizeSpec("reel", { kind: "photo", sources: [{ assetId: b.id }] }, brand), /image or carousel/);
});

// ---------- publishing ----------
function mediaCalls() {
  return calls.filter((c) => c.method === "POST" && /\/media$/.test(c.url));
}

test("publishing an as-is image sends the stored JPEG URL, caption, hashtags and the owner's alt text", async () => {
  const p = await createPhotoPost("az", { mediaAssetIds: [(await asset("az", "pub.png", 2160, 2700)).id], caption: "Caption line", hashtags: ["hadith"], altText: "Owner's alt text" });
  db.updatePost(p.id, (x) => void (x.status = "approved"));
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  const [c] = mediaCalls();
  assert.equal(c.url, `https://graph.instagram.com/${V}/1789/media`);
  assert.equal(c.body.image_url, `https://studio.example.test/files/renders/${p.id}/photo-1.jpg?v=1`);
  assert.equal(c.body.media_type, undefined, "single images send no media_type");
  assert.match(c.body.caption, /^Caption line/);
  assert.match(c.body.caption, /#hadith/);
  assert.equal(c.body.alt_text, "Owner's alt text");
});

test("no invented alt text for as-is images; carousel children carry each stored JPEG; Unified login uses graph.facebook.com", async () => {
  assert.deepEqual(heuristicAltText({ type: "image", spec: { kind: "photo", sources: [] } as any, mediaUrls: ["x"] }, "Azkaar"), []);
  db.saveBrand({ ...brand, id: "azfb", igUserId: "1790", igAuthMode: "facebook_login" }); // its own account: one account per brand (account guard)
  db.setIgCreds("azfb", { token: "EAA_test_system_user_token_not_real", username: "az" });
  const a = await asset("azfb", "s1.png", 1080, 1350);
  const b = await asset("azfb", "s2.png", 1080, 1350);
  const p = await createPhotoPost("azfb", { mediaAssetIds: [a.id, b.id], caption: "Slides" });
  db.updatePost(p.id, (x) => void (x.status = "approved"));
  await ig.publishPost(p.id);
  const media = mediaCalls();
  assert.equal(media.length, 3, "2 children + parent");
  assert.equal(media[0].body.image_url, `https://studio.example.test/files/renders/${p.id}/photo-1.jpg?v=1`);
  assert.equal(media[1].body.image_url, `https://studio.example.test/files/renders/${p.id}/photo-2.jpg?v=1`);
  assert.equal(media[0].body.is_carousel_item, true);
  assert.equal(media[0].body.alt_text, undefined, "no made-up alt text");
  assert.equal(media[2].body.media_type, "CAROUSEL");
  for (const c of calls) assert.ok(c.url.startsWith("https://graph.facebook.com/"), c.url);
});

// ---------- template image posts unchanged ----------
test("template image posts are unchanged: same spec normalisation, same heuristic alt text, not treated as as-is", () => {
  const spec = normalizeSpec("image", { design: "tip", headline: "Three ways to remember dhikr", bullets: ["a", "b"] }, brand) as ImageSpec;
  assert.equal(spec.kind, "image");
  assert.equal(spec.design, "tip");
  assert.equal(P.isPhotoSpec(spec), false);
  const alt = heuristicAltText({ type: "image", spec, mediaUrls: ["x"] } as Pick<Post, "type" | "spec" | "mediaUrls">, "Azkaar");
  assert.equal(alt.length, 1);
  assert.match(alt[0], /Three ways to remember dhikr/);
});

// ---------- uploads without server file access ----------
test("isPrivateAddress blocks loopback, private, link-local and metadata ranges; allows public IPs", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "not-an-ip"])
    assert.equal(F.isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"]) assert.equal(F.isPrivateAddress(ip), false, ip);
});

test("downloadPublic refuses non-https, localhost and private addresses before fetching", async () => {
  const dest = path.join(DATA, "dl.part");
  await assert.rejects(F.downloadPublic("http://example.com/a.png", dest), /Only https/);
  await assert.rejects(F.downloadPublic("https://localhost/a.png", dest), /public internet/);
  await assert.rejects(F.downloadPublic("https://127.0.0.1/a.png", dest), /public internet/);
  await assert.rejects(F.downloadPublic("https://169.254.169.254/latest/meta-data", dest), /public internet/);
  await assert.rejects(F.downloadPublic("https://user:pw@example.com/a.png", dest), /user name or password/);
  assert.equal(calls.length, 0, "nothing was fetched");
});

test("decodeBase64Upload: plain and data: URLs, size cap, junk refused", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  assert.deepEqual(F.decodeBase64Upload(png.toString("base64")).buf, png);
  const d = F.decodeBase64Upload(`data:image/png;base64,${png.toString("base64")}`);
  assert.equal(d.mime, "image/png");
  assert.deepEqual(d.buf, png);
  assert.throws(() => F.decodeBase64Upload("not base64 !!"), /base64/);
  assert.throws(() => F.decodeBase64Upload(Buffer.alloc(2048).toString("base64"), 1024), /too large/);
  assert.equal(F.safeName("../../etc/passwd"), "_.._etc_passwd");
});

// ---------- cleanup after publish ----------
const renderFiles = (id: string) => (fs.existsSync(path.join(DATA, "renders", id)) ? fs.readdirSync(path.join(DATA, "renders", id)).sort() : []);

test("after a successful publish: render folder emptied to a small thumbnail, the uploaded original deleted, history kept", async () => {
  const a = await asset("az", "gone.png", 2160, 2700);
  const p = await createPhotoPost("az", { mediaAssetIds: [a.id], caption: "Bye files" });
  assert.deepEqual(renderFiles(p.id), ["photo-1.jpg", "thumb.jpg"]);
  db.updatePost(p.id, (x) => void (x.status = "approved"));
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  assert.equal(out.igMediaId, "m-published");
  assert.equal(out.igPermalink, "https://instagram.com/p/x", "Instagram link kept");
  assert.equal(out.caption, "Bye files");
  assert.deepEqual(renderFiles(p.id), ["thumb-small.jpg"]);
  const m = await sharp(path.join(DATA, "renders", p.id, "thumb-small.jpg")).metadata();
  assert.equal(m.width, 400);
  assert.match(out.thumbnailUrl!, /thumb-small\.jpg\?v=1$/);
  assert.deepEqual(out.mediaUrls, []);
  assert.equal(fs.existsSync(a.path), false, "uploaded original deleted");
  assert.equal(db.getAsset(a.id), undefined, "and gone from the library");
  const ev = db.listPostEvents(p.id).find((e) => e.action === "media_cleaned");
  assert.ok(ev, "logged");
  assert.deepEqual((ev!.detail as any).removedAssets, [a.id]);
});

test("a failed publish keeps everything", async () => {
  const a = await asset("az", "keep-fail.png", 1080, 1350);
  const p = await createPhotoPost("az", { mediaAssetIds: [a.id] });
  db.updatePost(p.id, (x) => void (x.status = "approved"));
  failPublish = true;
  await assert.rejects(ig.publishPost(p.id), /Media upload has failed/);
  const q = db.getPost(p.id)!;
  assert.equal(q.status, "failed");
  assert.deepEqual(renderFiles(p.id), ["photo-1.jpg", "thumb.jpg"]);
  assert.equal(q.mediaUrls.length, 1);
  assert.ok(fs.existsSync(a.path) && db.getAsset(a.id), "original kept for the retry");
  // the retry works and only then cleans up
  failPublish = false;
  db.updatePost(p.id, (x) => void (x.status = "approved"));
  assert.equal((await ig.publishPost(p.id)).status, "posted");
  assert.equal(db.getAsset(a.id), undefined);
});

test("an original another unpublished post still uses is kept; that post can still publish", async () => {
  const a = await asset("az", "shared.png", 1080, 1350);
  const first = await createPhotoPost("az", { mediaAssetIds: [a.id] });
  const second = await createPhotoPost("az", { mediaAssetIds: [a.id] });
  db.updatePost(first.id, (x) => void (x.status = "approved"));
  await ig.publishPost(first.id);
  assert.ok(fs.existsSync(a.path) && db.getAsset(a.id), "kept: the second post isn't published yet");
  assert.deepEqual(renderFiles(first.id), ["thumb-small.jpg"], "the published post's own files still go");
  assert.deepEqual(renderFiles(second.id), ["photo-1.jpg", "thumb.jpg"], "the pending post's files untouched");
  const ev = db.listPostEvents(first.id).find((e) => e.action === "media_cleaned")!;
  assert.equal((ev.detail as any).keptAssets[0].id, a.id);
  db.updatePost(second.id, (x) => void (x.status = "approved"));
  assert.equal((await ig.publishPost(second.id)).status, "posted");
  assert.equal(db.getAsset(a.id), undefined, "removed once nothing pending uses it");
});

test("cleanupAfterPublish off: nothing is removed", async () => {
  db.setSetting("cleanupAfterPublish", "false");
  const a = await asset("az", "off.png", 1080, 1350);
  const p = await createPhotoPost("az", { mediaAssetIds: [a.id] });
  db.updatePost(p.id, (x) => void (x.status = "approved"));
  const out = await ig.publishPost(p.id);
  assert.equal(out.status, "posted");
  assert.deepEqual(renderFiles(p.id), ["photo-1.jpg", "thumb.jpg"]);
  assert.equal(out.mediaUrls.length, 1);
  assert.ok(db.getAsset(a.id));
});

test("rendered files stay while Pinterest may still make a pin from the post", async () => {
  db.saveBrand({ ...db.getBrand("az")!, pinterest: { enabled: true } as any });
  try {
    const a = await asset("az", "pin.png", 1080, 1350);
    const p = await createPhotoPost("az", { mediaAssetIds: [a.id] });
    db.updatePost(p.id, (x) => void (x.status = "approved"));
    const out = await ig.publishPost(p.id);
    assert.deepEqual(renderFiles(p.id), ["photo-1.jpg", "thumb.jpg"], "kept for the pin");
    assert.equal(out.mediaUrls.length, 1);
    assert.equal(db.getAsset(a.id), undefined, "the uploaded original still goes (pins use the rendered copy)");
    assert.match((db.listPostEvents(p.id).find((e) => e.action === "media_cleaned")!.detail as any).keptRenders, /Pinterest/);
  } finally {
    db.saveBrand({ ...db.getBrand("az")!, pinterest: undefined });
  }
});
