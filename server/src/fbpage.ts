// Also publish to the brand's linked Facebook Page (Brand.facebookPage, off by default), right after Instagram confirms
// a post. A Facebook problem is logged on the post (fbError) and never touches or retries the Instagram post.
//
// Meta docs (checked 2026-12-01):
//  - Page token: GET /{user-id}/accounts returns each Page's access_token
//    (https://developers.facebook.com/docs/pages-api/getting-started). The token's user (for Studio: the system user
//    behind the brand's Unified-login token) must be able to do CREATE_CONTENT on the Page; permissions
//    pages_show_list, pages_read_engagement, pages_manage_posts.
//  - Photos: POST /{page-id}/photos with url + caption → { id, post_id }; several photos: upload each with
//    published=false, then POST /{page-id}/feed with message + attached_media=[{media_fbid}]
//    (https://developers.facebook.com/docs/graph-api/reference/page/photos, https://developers.facebook.com/docs/pages-api/posts).
//  - Reels: POST /{page-id}/video_reels upload_phase=start → POST the bytes to rupload.facebook.com/video-upload/{v}/{video_id}
//    (Authorization: OAuth, offset, file_size) → POST /{page-id}/video_reels upload_phase=finish video_state=PUBLISHED
//    description. 30 API-published reels per 24 h; 3–90 s, 24–60 fps, ≥ 540×960
//    (https://developers.facebook.com/docs/video-api/guides/reels-publishing).
//  - Longer than 90 s: posted as a normal Page video, POST /{page-id}/videos in parts (upload_phase start, transfer, finish)
//    (https://developers.facebook.com/docs/graph-api/reference/page/videos).
//  - A video's cover: POST /{video-id}/thumbnails with source (image, up to 10 MB) and is_preferred=true, Page token
//    (https://developers.facebook.com/docs/graph-api/reference/video/thumbnails, checked 2026-12-30). The reel upload
//    itself takes no cover, and without one Facebook shows the reel's first frame.
// Stories are not copied.
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import sharp from "sharp";
import type { Brand, Post } from "../../shared/types.ts";
import { DATA_DIR, IG_API_VERSION, localPathForUrl, nowIso, publicUrlFor } from "./config.ts";
import { guardAccount } from "./core/account-guard.ts";
import * as db from "./db.ts";
import { appSecretProof, normalizeMode } from "./igauth.ts";
import { FB_REEL_MAX_SEC, fbReelProblems, probeMp4, type Mp4Info } from "./mp4probe.ts";
import { fullCaption } from "./posts.ts";
import { seal, unseal } from "./vault.ts";

const G = `https://graph.facebook.com/${IG_API_VERSION}`;
export const FB_REELS_PER_DAY = 30;

class FbError extends Error {}

async function fb(url: string, init: RequestInit = {}): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e: any) {
    throw new FbError(`Facebook request failed: ${e?.cause?.code ?? e?.message ?? "network error"}`);
  }
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  if (!res.ok || json?.error) {
    const e = json?.error;
    throw new FbError(`Facebook API error: ${e?.error_user_msg || e?.message || json?.raw || `HTTP ${res.status}`}${e?.code ? ` (code ${e.code})` : ""}`);
  }
  return json;
}
const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined) as [string, string][]).toString();
const proof = (token: string) => {
  const secret = db.secrets.fbAppSecret();
  return secret ? { appsecret_proof: appSecretProof(token, secret) } : {};
};

export function facebookPageOf(b: Brand) {
  const own = pageLogin(b.id);
  return {
    enabled: !!b.facebookPage?.enabled,
    pageId: b.facebookPage?.pageId,
    // the Page's own login (no Instagram needed), without the token
    login: own ? { pageId: own.pageId, pageName: own.pageName, kind: own.kind } : undefined,
    direct: facebookDirect(b),
  };
}

export function setFacebookPage(brandId: string, body: any): Brand {
  if (body?.pageId !== undefined && body.pageId !== "" && !/^\d{5,25}$/.test(String(body.pageId).trim())) throw Object.assign(new Error("pageId must be the Page's numeric id"), { status: 400 });
  const b = db.updateBrand(brandId, (x) => {
    const cur = x.facebookPage ?? { enabled: false };
    if (body?.pageId !== undefined) cur.pageId = String(body.pageId).trim() || undefined;
    if (typeof body?.enabled === "boolean") cur.enabled = body.enabled;
    x.facebookPage = cur;
  });
  if (!b) throw Object.assign(new Error("Brand not found"), { status: 404 });
  return b;
}

// ---------- the Page's own login (a brand with a Facebook Page and no Instagram) ----------
// A system-user token (Business settings → System users → Generate token with pages_show_list,
// pages_read_engagement, pages_manage_posts; the Page assigned with content permission) or a Page token. Kept sealed.
db.db.exec(`CREATE TABLE IF NOT EXISTS fb_page_logins (brand_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)`);
type PageLogin = { token: string; kind: "user" | "page"; pageId: string; pageName?: string };
function pageLogin(brandId: string): PageLogin | undefined {
  const r = db.db.prepare("SELECT data FROM fb_page_logins WHERE brand_id = ?").get(brandId) as { data: string } | undefined;
  if (!r) return undefined;
  try {
    return JSON.parse(unseal(r.data));
  } catch {
    console.warn(`[facebook] the saved Page login for brand ${brandId} can't be opened with this server's key; paste the token again`);
    return undefined;
  }
}
const igReady = (b: Brand) => !!b.igConnected && !!b.igUserId && !!db.getIgCreds(b.id);
/** Posts go straight to the Page (no Instagram on the brand): the Page is on and has its own login. */
export function facebookDirect(b: Brand): boolean {
  const s = b.facebookPage;
  return !igReady(b) && !!s?.enabled && !!s.pageId && pageLogin(b.id)?.pageId === s.pageId;
}

/** Check a pasted token, find the Page it can post to, save it sealed and switch the Page on for the brand. */
export async function connectPageToken(brandId: string, token: string, pageId?: string): Promise<Brand> {
  const want = pageId?.trim() || undefined;
  if (want && !/^\d{5,25}$/.test(want)) throw new FbError("pageId must be the Page's numeric id");
  let login: PageLogin | undefined;
  let pages: { id: string; name?: string; access_token?: string; tasks?: string[] }[] | undefined;
  try {
    pages = (await fb(`${G}/me/accounts?${qs({ fields: "id,name,access_token,tasks", limit: "100", ...proof(token), access_token: token })}`))?.data ?? [];
  } catch {
    pages = undefined; // a Page token can't list accounts: checked below as a Page
  }
  if (pages?.length) {
    const page = want ? pages.find((p) => String(p.id) === want) : pages.length === 1 ? pages[0] : undefined;
    if (!page)
      throw new FbError(want ? `This token can't manage Page ${want}. Give the system user that Page (content permission) and generate the token again` : `This token manages ${pages.length} Pages (${pages.map((p) => `${p.name} ${p.id}`).join(", ")}): enter the Page id too`);
    if (!page.access_token || (page.tasks && !page.tasks.includes("CREATE_CONTENT")))
      throw new FbError(`This token can't post on ${page.name ?? page.id}: it needs content permission on the Page and pages_manage_posts`);
    login = { token, kind: "user", pageId: String(page.id), pageName: page.name };
  } else {
    const me = await fb(`${G}/me?${qs({ fields: "id,name", ...proof(token), access_token: token })}`);
    // only a Page has a category; a user or system-user token with no Pages lands here too
    const isPage = await fb(`${G}/${me.id}?${qs({ fields: "id,category", ...proof(token), access_token: token })}`).then((r) => !!r?.category, () => false);
    if (!isPage) throw new FbError("This token can't see any Page. Give the system user the Page (content permission) and generate the token with pages_show_list, pages_read_engagement and pages_manage_posts");
    if (want && String(me.id) !== want) throw new FbError(`This is the token of Page ${me.name} (${me.id}), not ${want}`);
    login = { token, kind: "page", pageId: String(me.id), pageName: me.name };
  }
  const other = db.listBrands().find((x) => x.id !== brandId && x.facebookPage?.pageId === login.pageId);
  if (other) throw new FbError(`${login.pageName ?? login.pageId} is already saved for ${other.name}; one Page belongs to one brand`);
  db.db
    .prepare("INSERT INTO fb_page_logins(brand_id, data, updated_at) VALUES(?, ?, ?) ON CONFLICT(brand_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
    .run(brandId, seal(JSON.stringify(login)), nowIso());
  const b = setFacebookPage(brandId, { pageId: login.pageId, enabled: true });
  db.logEvent({ brandId, action: "facebook_page_connected", detail: { pageId: login.pageId, pageName: login.pageName, kind: login.kind } });
  return b;
}
export function disconnectPageLogin(brandId: string) {
  db.db.prepare("DELETE FROM fb_page_logins WHERE brand_id = ?").run(brandId);
  db.logEvent({ brandId, action: "facebook_page_disconnected" });
}

/** The Page's access token: from the Page's own login when it has one, else from the brand's Unified-login (system user) token via /me/accounts. */
export async function pageToken(brandId: string, pageId: string): Promise<string> {
  const own = pageLogin(brandId);
  if (own?.pageId === pageId) {
    if (own.kind === "page") return own.token;
    const r = await fb(`${G}/me/accounts?${qs({ fields: "id,access_token", limit: "100", ...proof(own.token), access_token: own.token })}`);
    const page = (r?.data ?? []).find((p: any) => String(p.id) === pageId);
    if (!page?.access_token) throw new FbError(`The saved Facebook token can't manage Page ${pageId} any more: give the system user the Page again or paste a new token`);
    return page.access_token;
  }
  const b = db.getBrand(brandId);
  const c = db.getIgCreds(brandId);
  if (!b || !c) throw new FbError("Instagram is not connected for this brand");
  if (normalizeMode(b.igAuthMode) !== "facebook_login")
    throw new FbError("Posting to a Facebook Page needs the brand connected with Unified login (a graph.facebook.com token); an Instagram Login token can't post to Pages");
  const r = await fb(`${G}/me/accounts?${qs({ fields: "id,name,access_token,tasks", limit: "100", ...proof(c.token), access_token: c.token })}`);
  const page = (r?.data ?? []).find((p: any) => String(p.id) === pageId);
  if (!page?.access_token)
    throw new FbError(`The token can't manage Page ${pageId}. In Business settings, give the system user the Page (with content permission) and generate the token again with pages_show_list, pages_read_engagement and pages_manage_posts`);
  return page.access_token;
}

async function postPhotos(pageId: string, token: string, urls: string[], caption: string): Promise<string> {
  if (urls.length === 1) {
    const r = await fb(`${G}/${pageId}/photos`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: qs({ url: urls[0], caption, published: "true", ...proof(token), access_token: token }) });
    return String(r.post_id ?? r.id);
  }
  const ids: string[] = [];
  for (const u of urls.slice(0, 10)) {
    const r = await fb(`${G}/${pageId}/photos`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: qs({ url: u, published: "false", ...proof(token), access_token: token }) });
    ids.push(String(r.id));
  }
  const r = await fb(`${G}/${pageId}/feed`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: qs({ message: caption, attached_media: JSON.stringify(ids.map((id) => ({ media_fbid: id }))), ...proof(token), access_token: token }),
  });
  return String(r.id);
}

async function postReel(pageId: string, token: string, file: string, caption: string, aiLabel = false): Promise<string> {
  const start = await fb(`${G}/${pageId}/video_reels`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: qs({ upload_phase: "start", ...proof(token), access_token: token }) });
  const videoId = String(start.video_id ?? "");
  if (!videoId) throw new FbError("Facebook didn't return a video id");
  const size = fs.statSync(file).size;
  await fb(start.upload_url || `https://rupload.facebook.com/video-upload/${IG_API_VERSION}/${videoId}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: String(size), "Content-Type": "application/octet-stream" },
    body: fs.readFileSync(file),
  });
  await fb(`${G}/${pageId}/video_reels`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: qs({ video_id: videoId, upload_phase: "finish", video_state: "PUBLISHED", description: caption, ...(aiLabel ? { is_ai_generated: "true" } : {}), ...proof(token), access_token: token }),
  });
  return videoId;
}

/**
 * A video longer than a Facebook reel may be: a normal video on the Page. Sent in the parts Facebook asks for
 * (start → transfer… → finish), because one big request is refused (HTTP 413 on a 109 MB file, 26 Dec 2026).
 */
async function postLongVideo(pageId: string, token: string, file: string, caption: string, extra: { title?: string; thumb?: string } = {}): Promise<string> {
  const url = `https://graph-video.facebook.com/${IG_API_VERSION}/${pageId}/videos`;
  const send = (fields: Record<string, string>, chunk?: Blob, thumb?: Blob) => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ ...fields, ...proof(token), access_token: token })) form.set(k, v);
    if (chunk) form.set("video_file_chunk", chunk, "chunk.mp4");
    if (thumb) form.set("thumb", thumb, "thumb.jpg");
    return fb(url, { method: "POST", body: form });
  };
  const source = await fs.openAsBlob(file, { type: "video/mp4" });
  const start = await send({ upload_phase: "start", file_size: String(source.size) });
  const session = String(start.upload_session_id ?? "");
  const videoId = String(start.video_id ?? "");
  if (!session || !videoId) throw new FbError("Facebook didn't start the video upload");
  let from = Number(start.start_offset);
  let to = Number(start.end_offset);
  while (from < to) {
    const r = await send({ upload_phase: "transfer", upload_session_id: session, start_offset: String(from) }, source.slice(from, to));
    const next = Number(r.start_offset);
    if (!(next > from)) throw new FbError(`Facebook's video upload stopped at ${from} of ${source.size} bytes`);
    from = next;
    to = Number(r.end_offset);
  }
  if (from !== source.size) throw new FbError(`Facebook's video upload ended at ${from} of ${source.size} bytes`);
  const thumb = extra.thumb ? await fs.openAsBlob(extra.thumb, { type: "image/jpeg" }) : undefined;
  const end = await send({ upload_phase: "finish", upload_session_id: session, description: caption, ...(extra.title ? { title: extra.title } : {}), published: "true" }, undefined, thumb);
  if (end.success === false) throw new FbError("Facebook didn't accept the finished video upload");
  return videoId;
}

const COVER_RETRY_MS = 2 * 60_000;

/** The post's own cover (what Instagram shows), else the still from its render, as a JPEG. Undefined when there is no file. */
async function coverJpeg(p: Pick<Post, "coverUrl" | "thumbnailUrl">): Promise<Buffer | undefined> {
  const file = [p.coverUrl, p.thumbnailUrl].map((u) => (u ? localPathForUrl(u.split("?")[0]) : undefined)).find((f) => f && fs.existsSync(f));
  return file ? toCoverJpeg(file) : undefined;
}
const toCoverJpeg = (file: string) =>
  sharp(file).rotate().flatten({ background: "#ffffff" }).resize({ width: 1080, withoutEnlargement: true }).toColourspace("srgb").jpeg({ quality: 90 }).toBuffer();

async function sendCover(videoId: string, token: string, jpeg: Buffer): Promise<void> {
  const form = new FormData();
  form.set("source", new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }), "cover.jpg");
  form.set("is_preferred", "true");
  for (const [k, v] of Object.entries({ ...proof(token), access_token: token })) form.set(k, v);
  const r = await fb(`${G}/${videoId}/thumbnails`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
  if (r.success === false) throw new FbError("Facebook didn't accept the cover");
}

/** Give a reel that just went out its cover. Never throws: a reel without its cover is still published. One later retry. */
async function coverAfterPublish(p: Post, videoId: string, token: string): Promise<void> {
  const log = (action: string, detail: Record<string, unknown>) => db.logEvent({ postId: p.id, brandId: p.brandId, action, detail: { fbPostId: videoId, ...detail }, actor: "system" });
  let jpeg: Buffer | undefined;
  const attempt = async (last: boolean) => {
    try {
      jpeg ??= await coverJpeg(p);
      if (!jpeg) return true;
      await sendCover(videoId, token, jpeg);
      log("facebook_cover_set", {});
      return true;
    } catch (e: any) {
      const error = String(e?.message ?? e);
      console.warn(`[facebook] cover of ${p.id}: ${error}`);
      log("facebook_cover_failed", { error, retrying: !last });
      return false;
    }
  };
  // the file is read now (cleanup may delete it), so a retry only needs the bytes
  if (!(await attempt(false)) && jpeg) setTimeout(() => void attempt(true), COVER_RETRY_MS).unref();
}

/** Change the cover of a reel already on the Facebook Page: an image from the brand's library, or the post's own cover. */
export async function setFacebookCover(postId: string, assetId?: string): Promise<{ fbPostId: string }> {
  const err = (status: number, m: string) => Object.assign(new Error(m), { status });
  const p = db.getPost(postId);
  if (!p) throw err(404, "Post not found");
  if (p.type !== "reel") throw err(400, "Only reels have a cover");
  if (!p.fbPostId) throw err(400, "This reel isn't on the Facebook Page");
  const s = facebookPageOf(db.getBrand(p.brandId)!);
  if (!s.pageId) throw err(400, "Set the Facebook Page id first");
  let jpeg: Buffer | undefined;
  if (assetId) {
    const a = db.getAsset(assetId);
    if (!a || a.brandId !== p.brandId || a.kind !== "image" || !fs.existsSync(a.path)) throw err(400, "assetId must be an image in this brand's library");
    jpeg = await toCoverJpeg(a.path);
  } else jpeg = await coverJpeg(p);
  if (!jpeg) throw err(400, "This post's cover file isn't on the server any more; choose an image");
  guardAccount(p.brandId, "facebook", s.pageId, p.id);
  try {
    await sendCover(p.fbPostId, await pageToken(p.brandId, s.pageId), jpeg);
  } catch (e: any) {
    db.logEvent({ postId, brandId: p.brandId, action: "facebook_cover_failed", detail: { fbPostId: p.fbPostId, assetId, error: String(e?.message ?? e) } });
    throw err(502, String(e?.message ?? e));
  }
  db.logEvent({ postId, brandId: p.brandId, action: "facebook_cover_set", detail: { fbPostId: p.fbPostId, assetId } });
  return { fbPostId: p.fbPostId };
}

/** Videos being uploaded right now, so a second request can't post the same one twice. */
const videosInFlight = new Set<string>();

/**
 * Post a finished video from the brand's library to its Facebook Page as a normal public video (not a reel, any shape),
 * with a title and an optional thumbnail. For long videos made outside Studio, which have no Studio post. The Page post
 * is remembered on the brand, so the same library video isn't posted again.
 */
export async function postLibraryVideo(brandId: string, o: { mediaAssetId?: string; title?: string; description?: string; thumbnailAssetId?: string }): Promise<{ fbPostId: string }> {
  const err = (status: number, m: string) => Object.assign(new Error(m), { status });
  const b = db.getBrand(brandId);
  if (!b) throw err(404, "Brand not found");
  const s = facebookPageOf(b);
  if (!s.enabled || !s.pageId) throw err(400, "Turn on the Facebook Page for this brand first");
  const own = (id: string | undefined, kind: "video" | "image") => {
    const a = id ? db.getAsset(id) : undefined;
    return a && a.brandId === brandId && a.kind === kind && fs.existsSync(a.path) ? a : undefined;
  };
  const video = own(o.mediaAssetId, "video");
  if (!video) throw err(400, "mediaAssetId must be a video in this brand's library");
  const thumb = own(o.thumbnailAssetId, "image");
  if (o.thumbnailAssetId && !thumb) throw err(400, "thumbnailAssetId must be an image in this brand's library");
  if (thumb && thumb.mime !== "image/jpeg") throw err(400, "The thumbnail must be a JPEG");
  const title = o.title?.trim();
  if (!title) throw err(400, "title is required");
  const before = b.facebookVideos?.[video.id];
  if (before) throw err(409, `Already on the Facebook Page (${before})`);
  if (videosInFlight.has(video.id)) throw err(409, "This video is being uploaded to Facebook right now");
  videosInFlight.add(video.id);
  try {
    guardAccount(brandId, "facebook", s.pageId);
    const token = await pageToken(brandId, s.pageId);
    const fbPostId = await postLongVideo(s.pageId, token, video.path, o.description ?? "", { title, thumb: thumb?.path });
    db.updateBrand(brandId, (x) => void (x.facebookVideos = { ...(x.facebookVideos ?? {}), [video.id]: fbPostId }));
    db.logEvent({ brandId, action: "facebook_video_posted", detail: { mediaAssetId: video.id, fbPostId, title } });
    return { fbPostId };
  } catch (e: any) {
    db.logEvent({ brandId, action: "facebook_video_failed", detail: { mediaAssetId: video.id, error: String(e?.message ?? e) } });
    throw e?.status ? e : err(502, String(e?.message ?? e));
  } finally {
    videosInFlight.delete(video.id);
  }
}

const tooLongForReel = (i: Mp4Info) => i.durationSec > FB_REEL_MAX_SEC;
/** Every Facebook limit that applies to this file: the reel ones, minus the length when it goes up as a normal video. */
const pageVideoProblems = (i: Mp4Info) => fbReelProblems(tooLongForReel(i) ? { ...i, durationSec: FB_REEL_MAX_SEC } : i);
/** Facebook's API takes the AI label (is_ai_generated) on Page reels only. A post declared as AI-made isn't sent there unlabelled. */
const NO_AI_LABEL = "Facebook only takes the AI label on reels up to 90 seconds, so this wasn't sent to the Page without it. Post it there by hand and turn the label on";
const postVideo = async (i: Mp4Info, pageId: string, token: string, file: string, caption: string, aiLabel?: boolean) => {
  if (!tooLongForReel(i)) return postReel(pageId, token, file, caption, aiLabel);
  if (aiLabel) throw new FbError(NO_AI_LABEL);
  return postLongVideo(pageId, token, file, caption);
};

/**
 * Copy a just-published Instagram post to the brand's Facebook Page, if that's switched on. Never throws; records
 * fbPostId or fbError on the post and logs a post event either way.
 */
export async function crossPostToPage(postId: string, direct = false): Promise<{ ok: boolean; id?: string; skipped?: string; error?: string } | undefined> {
  const p = db.getPost(postId);
  // direct: the Page is where this post goes (no Instagram), so it isn't waiting for an Instagram "posted"
  if (!p || (!direct && p.status !== "posted") || p.fbPostId) return undefined;
  const b = db.getBrand(p.brandId);
  const s = b ? facebookPageOf(b) : undefined;
  if (!b || !s?.enabled) return undefined;
  const done = (r: { ok: boolean; id?: string; skipped?: string; error?: string }) => {
    db.updatePost(p.id, (x) => {
      if (r.id) {
        x.fbPostId = r.id;
        x.fbPostedAt = nowIso();
        delete x.fbError;
      } else x.fbError = r.error ?? `Not posted to Facebook: ${r.skipped}`;
    });
    db.logEvent({ postId: p.id, brandId: p.brandId, action: r.id ? "facebook_posted" : "facebook_failed", detail: r, actor: "system" });
    if (!r.ok) console.warn(`[facebook] ${p.id}: ${r.error ?? r.skipped}`);
    return r;
  };
  try {
    if (!s.pageId) return done({ ok: false, skipped: "no Page id set" });
    guardAccount(p.brandId, "facebook", s.pageId, p.id); // only the Page saved on the post's own brand
    if (p.type === "story") return done({ ok: false, skipped: "stories aren't copied to the Page" });
    const caption = fullCaption(p);
    const pub = db.getSettings().publicBaseUrl;
    const isVideo = p.type === "reel";
    if (isVideo) {
      const file = p.mediaUrls[0] ? localPathForUrl(p.mediaUrls[0].split("?")[0]) : undefined;
      if (!file || !fs.existsSync(file)) return done({ ok: false, error: "the video file isn't on the server any more" });
      const info = probeMp4(file);
      const problems = pageVideoProblems(info);
      if (problems.length) return done({ ok: false, skipped: `outside Facebook's reel limits: ${problems.join("; ")}` });
      const since = Date.now() - 86400_000;
      const today = db.listPosts({ brandId: b.id }).filter((x) => x.type === "reel" && x.fbPostedAt && Date.parse(x.fbPostedAt) > since).length;
      if (today >= FB_REELS_PER_DAY) return done({ ok: false, skipped: `Facebook's limit of ${FB_REELS_PER_DAY} API reels per 24 hours is reached` });
      const token = await pageToken(b.id, s.pageId);
      const r = done({ ok: true, id: await postVideo(info, s.pageId, token, file, caption, p.aiLabel) });
      await coverAfterPublish(p, r.id!, token);
      return r;
    }
    if (p.aiLabel) return done({ ok: false, skipped: NO_AI_LABEL });
    if (!pub) return done({ ok: false, error: "publicBaseUrl isn't set, so Facebook can't fetch the image" });
    const urls = p.mediaUrls.map((u) => publicUrlFor(u, pub));
    const token = await pageToken(b.id, s.pageId);
    return done({ ok: true, id: await postPhotos(s.pageId, token, urls, caption) });
  } catch (e: any) {
    return done({ ok: false, error: String(e?.message ?? e) });
  }
}

// ---------- repost an Instagram post that is already live ----------
// For posts that went to Instagram before the Page copy was on (or were made outside Studio). If Studio still has the
// files, those are used; otherwise the media is read back from Instagram (GET /{ig-media-id}?fields=media_type,
// media_url,thumbnail_url,children{media_type,media_url},caption,permalink) and uploaded to the Page as bytes. Meta: media_url is "omitted for video with copyrighted or licensed audio, even when the app user owns the media"; reading
// your own media is not affected by the downloads-off rule
// (https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-media).

const MAX_DOWNLOAD = 300 * 1024 * 1024;
async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new FbError(`Couldn't download the media from Instagram (HTTP ${res.status})`);
  const len = Number(res.headers.get("content-length"));
  if (len > MAX_DOWNLOAD) throw new FbError("The media is larger than 300 MB");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD) throw new FbError("The media is larger than 300 MB");
  return buf;
}

async function uploadPhotoBytes(pageId: string, token: string, buf: Buffer, o: { caption?: string; published: boolean }): Promise<{ id: string; post_id?: string }> {
  const form = new FormData();
  form.set("source", new Blob([new Uint8Array(buf)], { type: "image/jpeg" }), "photo.jpg");
  form.set("published", o.published ? "true" : "false");
  if (o.caption !== undefined) form.set("caption", o.caption);
  for (const [k, v] of Object.entries({ ...proof(token), access_token: token })) form.set(k, v);
  return fb(`${G}/${pageId}/photos`, { method: "POST", body: form });
}

export interface RepostResult {
  fbPostId: string;
  kind: "image" | "carousel" | "reel";
  source: "studio files" | "instagram" | "library";
  note?: string;
}

/** Copy one already-published Instagram post to the brand's Facebook Page. Never changes the Instagram post. */
export async function repostToPage(brandId: string, o: { postId?: string; igMediaId?: string; caption?: string; force?: boolean; mediaAssetId?: string }): Promise<RepostResult> {
  const b = db.getBrand(brandId);
  if (!b) throw Object.assign(new Error("Brand not found"), { status: 404 });
  const s = facebookPageOf(b);
  if (!s.pageId) throw Object.assign(new Error("Set the Facebook Page id first (Instagram page → Also post to the Facebook Page)"), { status: 400 });
  const post = o.postId ? db.getPost(o.postId) : db.listPosts({ brandId }).find((p) => p.igMediaId && p.igMediaId === o.igMediaId);
  if (o.postId && (!post || post.brandId !== brandId)) throw Object.assign(new Error("Post not found"), { status: 404 });
  if (post && post.status !== "posted") throw Object.assign(new Error("Only posts already on Instagram can be reposted"), { status: 400 });
  if (post?.aiLabel && post.type !== "reel") throw Object.assign(new Error(NO_AI_LABEL), { status: 400 });
  const igMediaId = post?.igMediaId ?? o.igMediaId;
  if (!igMediaId) throw Object.assign(new Error("Give a posted Studio post id or an Instagram media id"), { status: 400 });
  const done = b.facebookReposts?.[igMediaId] ?? post?.fbPostId;
  if (done && !o.force) throw Object.assign(new Error(`Already on the Facebook Page (${done})`), { status: 409 });

  // a bare Instagram media id must not be another brand's post
  const owner = db.db.prepare("SELECT brand_id FROM posts WHERE json_extract(data, '$.igMediaId') = ?").get(igMediaId) as { brand_id: string } | undefined;
  if (owner && owner.brand_id !== brandId) throw Object.assign(new Error("That Instagram post belongs to another brand"), { status: 403 });
  guardAccount(brandId, "facebook", s.pageId, post?.id);
  const c = db.getIgCreds(brandId);
  if (!c || normalizeMode(b.igAuthMode) !== "facebook_login") throw Object.assign(new Error("Needs the brand connected with Unified login"), { status: 400 });
  const token = await pageToken(brandId, s.pageId);
  const record = async (r: RepostResult) => {
    db.updateBrand(brandId, (x) => void (x.facebookReposts = { ...(x.facebookReposts ?? {}), [igMediaId]: r.fbPostId }));
    if (post)
      db.updatePost(post.id, (x) => {
        x.fbPostId = r.fbPostId;
        x.fbPostedAt = nowIso();
        delete x.fbError;
      });
    db.logEvent({ postId: post?.id, brandId, action: "facebook_reposted", detail: { igMediaId, ...r } });
    if (post && r.kind === "reel") await coverAfterPublish(post, r.fbPostId, token);
    return r;
  };

  // 0. The original video uploaded to the library again (Studio clears a reel's files once it's on Instagram, and
  //    Instagram only gives back a smaller copy)
  if (o.mediaAssetId) {
    const a = db.getAsset(o.mediaAssetId);
    if (!a || a.brandId !== brandId || a.kind !== "video") throw Object.assign(new Error("mediaAssetId must be a video in this brand's library"), { status: 400 });
    if (post?.type !== "reel") throw Object.assign(new Error("mediaAssetId only works with a posted Studio reel"), { status: 400 });
    const info = probeMp4(a.path);
    const problems = pageVideoProblems(info);
    if (problems.length) throw Object.assign(new Error(`Outside Facebook's limits: ${problems.join("; ")}`), { status: 400 });
    return record({ fbPostId: await postVideo(info, s.pageId, token, a.path, o.caption ?? fullCaption(post), post.aiLabel), kind: "reel", source: "library" });
  }

  // 1. Studio still has the files: same path as the automatic copy
  const localFiles = (post?.mediaUrls ?? []).map((u) => localPathForUrl(u)).filter((f): f is string => !!f && fs.existsSync(f));
  if (post && localFiles.length && localFiles.length === post.mediaUrls.length) {
    const caption = o.caption ?? fullCaption(post);
    if (post.type === "reel") {
      const info = probeMp4(localFiles[0]);
      const problems = pageVideoProblems(info);
      if (problems.length) throw Object.assign(new Error(`Outside Facebook's reel limits: ${problems.join("; ")}`), { status: 400 });
      return record({ fbPostId: await postVideo(info, s.pageId, token, localFiles[0], caption, post.aiLabel), kind: "reel", source: "studio files" });
    }
    if (post.type === "story") throw Object.assign(new Error("Stories aren't copied to the Page"), { status: 400 });
    if (localFiles.length === 1) return record({ fbPostId: String((await uploadPhotoBytes(s.pageId, token, fs.readFileSync(localFiles[0]), { caption, published: true })).post_id), kind: "image", source: "studio files" });
    const ids: string[] = [];
    for (const f of localFiles.slice(0, 10)) ids.push((await uploadPhotoBytes(s.pageId, token, fs.readFileSync(f), { published: false })).id);
    const r = await fb(`${G}/${s.pageId}/feed`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: qs({ message: caption, attached_media: JSON.stringify(ids.map((id) => ({ media_fbid: id }))), ...proof(token), access_token: token }) });
    return record({ fbPostId: String(r.id), kind: "carousel", source: "studio files" });
  }

  // 2. Read it back from Instagram
  const m = await fb(`${G}/${igMediaId}?${qs({ fields: "id,media_type,media_product_type,media_url,thumbnail_url,caption,permalink,children{id,media_type,media_url}", ...proof(c.token), access_token: c.token })}`);
  const caption = o.caption ?? (post ? fullCaption(post) : typeof m.caption === "string" ? m.caption : undefined);
  if (caption === undefined) throw Object.assign(new Error("Instagram didn't return this post's caption; give the caption to use"), { status: 400 });
  if (m.media_product_type === "STORY") throw Object.assign(new Error("Stories aren't copied to the Page"), { status: 400 });
  if (m.media_type === "IMAGE") {
    if (!m.media_url) throw Object.assign(new Error("Instagram didn't return the image file"), { status: 502 });
    return record({ fbPostId: String((await uploadPhotoBytes(s.pageId, token, await download(m.media_url), { caption, published: true })).post_id), kind: "image", source: "instagram" });
  }
  if (m.media_type === "CAROUSEL_ALBUM") {
    const kids = (m.children?.data ?? []) as { media_type: string; media_url?: string }[];
    if (!kids.length) throw Object.assign(new Error("Instagram didn't return the carousel's slides"), { status: 502 });
    if (kids.some((k) => k.media_type !== "IMAGE" || !k.media_url)) throw Object.assign(new Error("This carousel has a video slide (or a slide Instagram didn't return); only all-image carousels are copied"), { status: 400 });
    const ids: string[] = [];
    for (const k of kids.slice(0, 10)) ids.push((await uploadPhotoBytes(s.pageId, token, await download(k.media_url!), { published: false })).id);
    const r = await fb(`${G}/${s.pageId}/feed`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: qs({ message: caption, attached_media: JSON.stringify(ids.map((id) => ({ media_fbid: id }))), ...proof(token), access_token: token }) });
    return record({ fbPostId: String(r.id), kind: "carousel", source: "instagram" });
  }
  // VIDEO / REELS
  if (!m.media_url) throw Object.assign(new Error("Instagram didn't return the video file (it does that for reels with copyrighted or licensed audio), so it can't be copied at full quality"), { status: 409 });
  const dir = path.join(DATA_DIR, "tmp");
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `repost-${nanoid(8)}.mp4`);
  fs.writeFileSync(tmp, await download(m.media_url));
  try {
    const info = probeMp4(tmp);
    // Full quality: as large as Studio's original if we know it, else at least 720 px on the short side.
    const ref = (post?.spec as { probe?: { width?: number; height?: number } } | undefined)?.probe;
    const short = Math.min(info.width ?? 0, info.height ?? 0);
    if (ref?.width && ref.height ? (info.width ?? 0) < ref.width || (info.height ?? 0) < ref.height : short < 720)
      throw Object.assign(new Error(`Instagram only returned a ${info.width}×${info.height} copy${ref?.width ? ` (the original was ${ref.width}×${ref.height})` : ""}; not uploading a lower-quality version`), { status: 409 });
    const problems = pageVideoProblems(info);
    if (problems.length) throw Object.assign(new Error(`Outside Facebook's reel limits: ${problems.join("; ")}`), { status: 400 });
    return record({ fbPostId: await postVideo(info, s.pageId, token, tmp, caption, post?.aiLabel), kind: "reel", source: "instagram", note: `${info.width}×${info.height}, ${Math.round(info.durationSec)} s` });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// ---------- Page comments (automatic answers, answers.ts) ----------
// Meta docs (checked 2026-12-02): reading comments needs the Page token of someone with the MODERATE task plus
// pages_read_engagement / pages_read_user_engagement (https://developers.facebook.com/docs/pages-api/comments-mentions);
// replying as the Page: POST /{comment-id}/comments with a Page token and pages_manage_engagement
// (https://developers.facebook.com/docs/graph-api/reference/object/comments); deleting: DELETE /{comment-id}, MODERATE
// task (https://developers.facebook.com/docs/graph-api/reference/page/feed). Listing posts: GET /{page-id}/published_posts.
export interface PageComment {
  id: string;
  message: string;
  from?: { id: string; name?: string };
  created_time: string;
}
export async function listPagePosts(pageId: string, token: string, limit = 10): Promise<{ id: string; message?: string; created_time: string }[]> {
  const r = await fb(`${G}/${pageId}/published_posts?${qs({ fields: "id,message,created_time", limit: String(limit), ...proof(token), access_token: token })}`);
  return r?.data ?? [];
}
export async function listPageComments(postId: string, token: string): Promise<PageComment[]> {
  const r = await fb(`${G}/${postId}/comments?${qs({ fields: "id,message,from,created_time", filter: "toplevel", order: "reverse_chronological", limit: "50", ...proof(token), access_token: token })}`);
  return r?.data ?? [];
}
export async function replyPageComment(commentId: string, token: string, message: string): Promise<{ id: string }> {
  return fb(`${G}/${commentId}/comments`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: qs({ message, ...proof(token), access_token: token }) });
}
export async function deletePageComment(commentId: string, token: string): Promise<void> {
  await fb(`${G}/${commentId}?${qs({ ...proof(token), access_token: token })}`, { method: "DELETE" });
}
