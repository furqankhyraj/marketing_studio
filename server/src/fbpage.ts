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
// Stories are not copied.
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import type { Brand, Post } from "../../shared/types.ts";
import { DATA_DIR, IG_API_VERSION, localPathForUrl, nowIso, publicUrlFor } from "./config.ts";
import { guardAccount } from "./core/account-guard.ts";
import * as db from "./db.ts";
import { appSecretProof, normalizeMode } from "./igauth.ts";
import { fbReelProblems, probeMp4 } from "./mp4probe.ts";
import { fullCaption } from "./posts.ts";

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
  return { enabled: !!b.facebookPage?.enabled, pageId: b.facebookPage?.pageId };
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

/** The Page's access token, from the brand's Unified-login (system user) token via /me/accounts. */
export async function pageToken(brandId: string, pageId: string): Promise<string> {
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

async function postReel(pageId: string, token: string, file: string, caption: string): Promise<string> {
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
    body: qs({ video_id: videoId, upload_phase: "finish", video_state: "PUBLISHED", description: caption, ...proof(token), access_token: token }),
  });
  return videoId;
}

/**
 * Copy a just-published Instagram post to the brand's Facebook Page, if that's switched on. Never throws; records
 * fbPostId or fbError on the post and logs a post event either way.
 */
export async function crossPostToPage(postId: string): Promise<{ ok: boolean; id?: string; skipped?: string; error?: string } | undefined> {
  const p = db.getPost(postId);
  if (!p || p.status !== "posted" || p.fbPostId) return undefined;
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
      const problems = fbReelProblems(probeMp4(file));
      if (problems.length) return done({ ok: false, skipped: `outside Facebook's reel limits: ${problems.join("; ")}` });
      const since = Date.now() - 86400_000;
      const today = db.listPosts({ brandId: b.id }).filter((x) => x.type === "reel" && x.fbPostedAt && Date.parse(x.fbPostedAt) > since).length;
      if (today >= FB_REELS_PER_DAY) return done({ ok: false, skipped: `Facebook's limit of ${FB_REELS_PER_DAY} API reels per 24 hours is reached` });
      const token = await pageToken(b.id, s.pageId);
      return done({ ok: true, id: await postReel(s.pageId, token, file, caption) });
    }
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
  source: "studio files" | "instagram";
  note?: string;
}

/** Copy one already-published Instagram post to the brand's Facebook Page. Never changes the Instagram post. */
export async function repostToPage(brandId: string, o: { postId?: string; igMediaId?: string; caption?: string; force?: boolean }): Promise<RepostResult> {
  const b = db.getBrand(brandId);
  if (!b) throw Object.assign(new Error("Brand not found"), { status: 404 });
  const s = facebookPageOf(b);
  if (!s.pageId) throw Object.assign(new Error("Set the Facebook Page id first (Instagram page → Also post to the Facebook Page)"), { status: 400 });
  const post = o.postId ? db.getPost(o.postId) : db.listPosts({ brandId }).find((p) => p.igMediaId && p.igMediaId === o.igMediaId);
  if (o.postId && (!post || post.brandId !== brandId)) throw Object.assign(new Error("Post not found"), { status: 404 });
  if (post && post.status !== "posted") throw Object.assign(new Error("Only posts already on Instagram can be reposted"), { status: 400 });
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
  const record = (r: RepostResult) => {
    db.updateBrand(brandId, (x) => void (x.facebookReposts = { ...(x.facebookReposts ?? {}), [igMediaId]: r.fbPostId }));
    if (post)
      db.updatePost(post.id, (x) => {
        x.fbPostId = r.fbPostId;
        x.fbPostedAt = nowIso();
        delete x.fbError;
      });
    db.logEvent({ postId: post?.id, brandId, action: "facebook_reposted", detail: { igMediaId, ...r } });
    return r;
  };

  // 1. Studio still has the files: same path as the automatic copy
  const localFiles = (post?.mediaUrls ?? []).map((u) => localPathForUrl(u)).filter((f): f is string => !!f && fs.existsSync(f));
  if (post && localFiles.length && localFiles.length === post.mediaUrls.length) {
    const caption = o.caption ?? fullCaption(post);
    if (post.type === "reel") {
      const problems = fbReelProblems(probeMp4(localFiles[0]));
      if (problems.length) throw Object.assign(new Error(`Outside Facebook's reel limits: ${problems.join("; ")}`), { status: 400 });
      return record({ fbPostId: await postReel(s.pageId, token, localFiles[0], caption), kind: "reel", source: "studio files" });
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
    const problems = fbReelProblems(info);
    if (problems.length) throw Object.assign(new Error(`Outside Facebook's reel limits: ${problems.join("; ")}`), { status: 400 });
    return record({ fbPostId: await postReel(s.pageId, token, tmp, caption), kind: "reel", source: "instagram", note: `${info.width}×${info.height}, ${Math.round(info.durationSec)} s` });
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
