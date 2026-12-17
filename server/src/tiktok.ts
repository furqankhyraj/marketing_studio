// TikTok for Developers: Login Kit (web) OAuth and the Content Posting API with plain fetch. No DB access here;
// video-channels.ts stores the tokens and decides when to post.
//
// Sources (checked 2026-12-11):
//  - Login Kit for Web: https://developers.tiktok.com/doc/login-kit-web
//      https://www.tiktok.com/v2/auth/authorize/ with client_key, scope (comma separated), redirect_uri, state,
//      response_type=code. Redirect URIs: https, absolute, static (no query parameters), up to 10, registered in the app.
//  - Tokens: https://developers.tiktok.com/doc/oauth-user-access-token-management ·
//      https://developers.tiktok.com/doc/oauth-get-a-user-access-token · https://developers.tiktok.com/doc/oauth-refresh-a-user-access-token
//      POST https://open.tiktokapis.com/v2/oauth/token/ (form). Access token 2 hours (expires_in), refresh token
//      180 days (refresh_expires_in); "A refresh request will return a different refresh_token" — store the new one
//      every time. Revoke: POST /v2/oauth/revoke/.
//  - Content Posting API: https://developers.tiktok.com/doc/content-posting-api-get-started
//      Direct Post needs video.publish, upload-to-inbox needs video.upload. "All content posted by unaudited clients
//      will be restricted to private viewing mode"; unaudited clients may post SELF_ONLY only, for up to 5 users a day
//      (https://developers.tiktok.com/doc/content-sharing-guidelines).
//  - Direct Post: https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
//      POST /v2/post/publish/video/init/ {post_info, source_info}; title up to 2200 UTF-16 units; privacy_level must
//      be one of creator_info's privacy_level_options; 6 requests per minute per token; upload_url valid 1 hour.
//  - Creator info: https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
//      POST /v2/post/publish/creator_info/query/ → creator_nickname, creator_username, privacy_level_options,
//      comment_disabled, duet_disabled, stitch_disabled, max_video_post_duration_sec.
//  - Upload to inbox (draft): https://developers.tiktok.com/doc/content-posting-api-reference-upload-video
//      POST /v2/post/publish/inbox/video/init/ {source_info}; the creator finishes the post from the TikTok inbox
//      notification; at most 5 pending shares per 24 hours.
//  - Status: https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status
//      POST /v2/post/publish/status/fetch/ {publish_id} → PROCESSING_UPLOAD | PROCESSING_DOWNLOAD |
//      SEND_TO_USER_INBOX | PUBLISH_COMPLETE | FAILED; publicaly_available_post_id once public and moderated.
//  - Media transfer: https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
//      chunks 5–64 MB except the last (up to 128 MB); under 5 MB upload whole; over 64 MB must be chunked;
//      total_chunk_count = floor(video_size / chunk_size); PUT with Content-Range bytes a-b/total; MP4/MOV/WebM, 4 GB max.
import fs from "node:fs";
import type { TikTokPrivacy } from "../../shared/types.ts";

const API = "https://open.tiktokapis.com";
export const TT_TITLE_MAX = 2200;
const MB = 1024 * 1024;
export const TT_PRIVACY: TikTokPrivacy[] = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"];

/** Scopes asked for at connect time: drafts need video.upload, Direct Post also video.publish. */
export const ttScopes = (direct: boolean) => ["user.info.basic", "video.upload", ...(direct ? ["video.publish"] : [])];

export class TikTokError extends Error {
  constructor(msg: string, public code?: string) {
    super(msg);
  }
}

export interface TtApp {
  clientKey: string;
  clientSecret: string;
  redirectUri: string;
}
export interface TtTokens {
  accessToken: string;
  expiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
  openId: string;
  scopes: string[];
}

export function ttAuthUrl(app: TtApp, state: string, scopes: string[]): string {
  const q = new URLSearchParams({ client_key: app.clientKey, scope: scopes.join(","), redirect_uri: app.redirectUri, state, response_type: "code" });
  return `https://www.tiktok.com/v2/auth/authorize/?${q}`;
}

async function raw(url: string, init: RequestInit): Promise<{ res: Response; json: any }> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e: any) {
    throw new TikTokError(`TikTok request failed: ${e?.cause?.code ?? e?.message ?? "network error"}`);
  }
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  // post ids are int64: read them from the text, since JSON.parse rounds numbers above 2^53
  const ids = /"publicaly_available_post_id"\s*:\s*\[([^\]]*)\]/.exec(text);
  if (ids && json?.data && typeof json.data === "object") json.data.__ids = ids[1].split(",").map((x) => x.replace(/[^0-9]/g, "")).filter(Boolean);
  return { res, json };
}

/** OAuth endpoints answer with top-level error / error_description. */
async function oauth(path: string, body: Record<string, string>): Promise<any> {
  const { res, json } = await raw(`${API}${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  if (!res.ok || (json?.error && typeof json.error === "string")) throw new TikTokError(`TikTok login error: ${json?.error_description || json?.error || json?.raw || `HTTP ${res.status}`}`, json?.error);
  return json;
}

/** Content APIs answer with { data, error: { code: "ok" | ..., message } }. */
async function api(path: string, token: string, body?: unknown): Promise<any> {
  const { res, json } = await raw(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body ?? {}),
  });
  const code = json?.error?.code;
  if (!res.ok || (code && code !== "ok")) throw new TikTokError(`TikTok API error: ${json?.error?.message || code || json?.raw || `HTTP ${res.status}`}${code && code !== "ok" ? ` (${code})` : ""}`, code);
  return json?.data ?? {};
}

function tokens(j: any, now = Date.now()): TtTokens {
  if (!j?.access_token || !j?.refresh_token) throw new TikTokError("TikTok returned no token");
  return {
    accessToken: String(j.access_token),
    expiresAt: new Date(now + Math.max(60, Number(j.expires_in) || 7200) * 1000).toISOString(),
    refreshToken: String(j.refresh_token),
    refreshExpiresAt: new Date(now + Math.max(60, Number(j.refresh_expires_in) || 180 * 86400) * 1000).toISOString(),
    openId: String(j.open_id ?? ""),
    scopes: String(j.scope ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

export async function ttExchangeCode(app: TtApp, code: string): Promise<TtTokens> {
  return tokens(await oauth("/v2/oauth/token/", { client_key: app.clientKey, client_secret: app.clientSecret, code, grant_type: "authorization_code", redirect_uri: app.redirectUri }));
}
export async function ttRefresh(app: TtApp, t: TtTokens): Promise<TtTokens> {
  const n = tokens(await oauth("/v2/oauth/token/", { client_key: app.clientKey, client_secret: app.clientSecret, grant_type: "refresh_token", refresh_token: t.refreshToken }));
  return { ...n, openId: n.openId || t.openId, scopes: n.scopes.length ? n.scopes : t.scopes };
}
export async function ttRevoke(app: TtApp, token: string): Promise<void> {
  await oauth("/v2/oauth/revoke/", { client_key: app.clientKey, client_secret: app.clientSecret, token }).catch(() => undefined);
}

export async function ttUser(token: string): Promise<{ openId: string; name: string }> {
  const { res, json } = await raw(`${API}/v2/user/info/?fields=open_id,display_name`, { headers: { Authorization: `Bearer ${token}` } });
  const code = json?.error?.code;
  if (!res.ok || (code && code !== "ok")) throw new TikTokError(`TikTok API error: ${json?.error?.message || code || `HTTP ${res.status}`}`, code);
  const u = json?.data?.user ?? {};
  return { openId: String(u.open_id ?? ""), name: String(u.display_name ?? "") };
}

export interface CreatorInfo {
  nickname: string;
  username: string;
  privacyOptions: TikTokPrivacy[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxDurationSec?: number;
}
export async function ttCreatorInfo(token: string): Promise<CreatorInfo> {
  const d = await api("/v2/post/publish/creator_info/query/", token);
  return {
    nickname: String(d.creator_nickname ?? ""),
    username: String(d.creator_username ?? ""),
    privacyOptions: (Array.isArray(d.privacy_level_options) ? d.privacy_level_options : []).filter((x: string) => TT_PRIVACY.includes(x as TikTokPrivacy)),
    commentDisabled: !!d.comment_disabled,
    duetDisabled: !!d.duet_disabled,
    stitchDisabled: !!d.stitch_disabled,
    maxDurationSec: Number.isFinite(Number(d.max_video_post_duration_sec)) ? Number(d.max_video_post_duration_sec) : undefined,
  };
}

/** Chunk plan per the media transfer guide: whole file up to 64 MB, else 10 MB chunks with the rest in the last one. */
export function chunkPlan(size: number): { chunkSize: number; count: number } {
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) };
}

export const ttTitle = (s: string) => (s.length <= TT_TITLE_MAX ? s : s.slice(0, TT_TITLE_MAX - 1) + "…");

export interface DirectPostInfo {
  title: string;
  privacyLevel: TikTokPrivacy;
  disableComment: boolean;
  disableDuet: boolean;
  disableStitch: boolean;
  yourBrand: boolean;
  brandedContent?: boolean;
  isAigc?: boolean;
  /** Frame used as the cover, in ms (TikTok uses the first frame, often blank, when unset). */
  coverMs?: number;
}

async function putChunks(uploadUrl: string, file: string, size: number, plan: { chunkSize: number; count: number }) {
  const fd = fs.openSync(file, "r");
  try {
    for (let i = 0; i < plan.count; i++) {
      const start = i * plan.chunkSize;
      const end = i === plan.count - 1 ? size - 1 : start + plan.chunkSize - 1;
      const buf = Buffer.alloc(end - start + 1);
      fs.readSync(fd, buf, 0, buf.length, start);
      let res: Response;
      try {
        res = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Range": `bytes ${start}-${end}/${size}` }, body: new Uint8Array(buf) });
      } catch (e: any) {
        throw new TikTokError(`TikTok upload failed: ${e?.cause?.code ?? e?.message ?? "network error"}`);
      }
      if (![200, 201, 206].includes(res.status)) {
        const t = await res.text().catch(() => "");
        throw new TikTokError(`TikTok upload failed (HTTP ${res.status})${res.status === 403 ? ": the upload link expired" : ""}${t ? `: ${t.slice(0, 200)}` : ""}`);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Upload a local MP4 either straight to the profile (Direct Post) or to the creator's inbox as a draft. Returns publish_id. */
export async function ttPostVideo(token: string, file: string, o: { mode: "draft" } | { mode: "direct"; info: DirectPostInfo }): Promise<string> {
  const size = fs.statSync(file).size;
  const plan = chunkPlan(size);
  const source_info = { source: "FILE_UPLOAD", video_size: size, chunk_size: plan.chunkSize, total_chunk_count: plan.count };
  const d =
    o.mode === "direct"
      ? await api("/v2/post/publish/video/init/", token, {
          post_info: {
            title: ttTitle(o.info.title),
            privacy_level: o.info.privacyLevel,
            disable_comment: o.info.disableComment,
            disable_duet: o.info.disableDuet,
            disable_stitch: o.info.disableStitch,
            brand_organic_toggle: o.info.yourBrand,
            brand_content_toggle: !!o.info.brandedContent,
            ...(o.info.isAigc !== undefined ? { is_aigc: o.info.isAigc } : {}),
            ...(o.info.coverMs !== undefined ? { video_cover_timestamp_ms: Math.max(0, Math.round(o.info.coverMs)) } : {}),
          },
          source_info,
        })
      : await api("/v2/post/publish/inbox/video/init/", token, { source_info });
  if (!d.publish_id || !d.upload_url) throw new TikTokError("TikTok didn't return an upload link");
  await putChunks(String(d.upload_url), file, size, plan);
  return String(d.publish_id);
}

export interface TtStatus {
  status: "PROCESSING_UPLOAD" | "PROCESSING_DOWNLOAD" | "SEND_TO_USER_INBOX" | "PUBLISH_COMPLETE" | "FAILED" | string;
  failReason?: string;
  publicPostIds: string[];
}
export async function ttStatus(token: string, publishId: string): Promise<TtStatus> {
  const { res, json } = await raw(`${API}/v2/post/publish/status/fetch/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ publish_id: publishId }),
  });
  const code = json?.error?.code;
  if (!res.ok || (code && code !== "ok")) throw new TikTokError(`TikTok API error: ${json?.error?.message || code || `HTTP ${res.status}`}`, code);
  const d = json?.data ?? {};
  return { status: String(d.status ?? ""), failReason: d.fail_reason ? String(d.fail_reason) : undefined, publicPostIds: d.__ids ?? [] };
}

export const ttVideoUrl = (username: string | undefined, postId: string) => (username ? `https://www.tiktok.com/@${username}/video/${postId}` : undefined);
