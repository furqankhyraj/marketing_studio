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
import type { Brand, Post } from "../../shared/types.ts";
import { IG_API_VERSION, localPathForUrl, nowIso, publicUrlFor } from "./config.ts";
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
