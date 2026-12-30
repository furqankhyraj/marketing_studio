// YouTube Data API v3: OAuth (Google web-server flow) and Shorts upload with plain fetch. No DB access here, so the
// helpers are unit-testable; video-channels.ts stores the tokens and decides when to upload.
//
// Sources (checked 2026-12-11):
//  - videos.insert: https://developers.google.com/youtube/v3/docs/videos/insert
//      scopes youtube / youtube.force-ssl / youtube.upload; media upload required; max 256 GiB; video/* or
//      application/octet-stream; "dedicated Video Uploads quota bucket (1 unit per call, with default limits of 100
//      uploads per day and 100 per minute per project)". privacyStatus defaults to public when omitted.
//  - Video resource: https://developers.google.com/youtube/v3/docs/videos
//      snippet.title max 100 characters, no < or >; description max 5,000 characters; tags max 500 characters in total;
//      status.privacyStatus public | unlisted | private; status.selfDeclaredMadeForKids; status.containsSyntheticMedia.
//  - Revision history, November 2, 2026: "Videos uploaded through the videos.insert method from unverified API projects
//      are no longer restricted to private viewing mode" (reverses the July 28, 2020 rule):
//      https://developers.google.com/youtube/v3/revision_history
//  - Resumable upload: https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
//      POST .../upload/youtube/v3/videos?uploadType=resumable&part=snippet,status with X-Upload-Content-Length and
//      X-Upload-Content-Type → 200 + Location (session URI); PUT the bytes → 201 + video resource. 308 = incomplete
//      (Range header = bytes received); 500/502/503/504 = resume with backoff; 404 = session expired, start again.
//  - OAuth web server flow: https://developers.google.com/identity/protocols/oauth2/web-server
//      https://accounts.google.com/o/oauth2/v2/auth with access_type=offline (refresh token), prompt=consent, state;
//      token endpoint https://oauth2.googleapis.com/token; refresh with grant_type=refresh_token.
//  - Refresh token expiry: https://developers.google.com/identity/protocols/oauth2 — an External app in "Testing"
//      publishing status gets refresh tokens that expire in 7 days; unused for six months also expires them.
//  - channels.list mine=true needs OAuth (youtube.readonly is enough): https://developers.google.com/youtube/v3/docs/channels/list
//  - Shorts: vertical (or square) videos up to 3 minutes: https://support.google.com/youtube/answer/10059070
import fs from "node:fs";

export const YT_SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
export const YT_TITLE_MAX = 100;
export const YT_DESCRIPTION_MAX = 5000;
export const YT_TAGS_TOTAL_MAX = 500;
export const YT_SHORT_MAX_SEC = 180;

export class YouTubeError extends Error {
  constructor(msg: string, public status?: number) {
    super(msg);
  }
}

export interface OAuthApp {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}
export interface TokenSet {
  accessToken: string;
  expiresAt: string; // ISO
  refreshToken?: string;
  scopes: string[];
}

export function ytAuthUrl(app: OAuthApp, state: string): string {
  const q = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    response_type: "code",
    scope: YT_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent", // a refresh token comes only on the first consent otherwise
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function call(url: string, init: RequestInit): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e: any) {
    throw new YouTubeError(`YouTube request failed: ${e?.cause?.code ?? e?.message ?? "network error"}`);
  }
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  if (!res.ok || json?.error) {
    const e = json?.error;
    const msg = typeof e === "string" ? `${e}${json.error_description ? `: ${json.error_description}` : ""}` : e?.message || json?.raw || `HTTP ${res.status}`;
    const reason = e?.errors?.[0]?.reason;
    throw new YouTubeError(`YouTube API error: ${msg}${reason ? ` (${reason})` : ""}`, res.status);
  }
  return json;
}

function tokens(json: any, previous?: TokenSet, now = Date.now()): TokenSet {
  if (!json?.access_token) throw new YouTubeError("Google returned no access token");
  return {
    accessToken: String(json.access_token),
    expiresAt: new Date(now + Math.max(60, Number(json.expires_in) || 3600) * 1000).toISOString(),
    refreshToken: json.refresh_token ? String(json.refresh_token) : previous?.refreshToken,
    scopes: typeof json.scope === "string" ? json.scope.split(/\s+/).filter(Boolean) : (previous?.scopes ?? []),
  };
}

const form = (o: Record<string, string>) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString() });

export async function ytExchangeCode(app: OAuthApp, code: string): Promise<TokenSet> {
  const t = tokens(await call("https://oauth2.googleapis.com/token", form({ code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: app.redirectUri, grant_type: "authorization_code" })));
  if (!t.refreshToken) throw new YouTubeError("Google didn't return a refresh token. Remove Studio's access at myaccount.google.com → Security → Third-party connections, then connect again");
  return t;
}

export async function ytRefresh(app: OAuthApp, t: TokenSet): Promise<TokenSet> {
  if (!t.refreshToken) throw new YouTubeError("No refresh token saved. Connect YouTube again");
  try {
    return tokens(await call("https://oauth2.googleapis.com/token", form({ client_id: app.clientId, client_secret: app.clientSecret, refresh_token: t.refreshToken, grant_type: "refresh_token" })), t);
  } catch (e: any) {
    if (/invalid_grant/.test(String(e?.message)))
      throw new YouTubeError("Google no longer accepts the saved login (invalid_grant). Connect YouTube again. If this happens every week, the Google app is still in Testing: publish it (OAuth consent screen → Publish app)");
    throw e;
  }
}

export async function ytChannel(accessToken: string): Promise<{ id: string; title: string }> {
  const r = await call("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${accessToken}` } });
  const c = r?.items?.[0];
  if (!c?.id) throw new YouTubeError("This Google account has no YouTube channel. Create the channel on YouTube first, then connect again");
  return { id: String(c.id), title: String(c.snippet?.title ?? c.id) };
}

/** Title: the post's hook (or title), one line, no < or >, at most 100 characters. */
export function ytTitle(o: { hook?: string; title?: string; caption?: string }): string {
  const src = [o.hook, o.title, o.caption?.split("\n")[0]].find((s) => s && s.trim()) ?? "Short";
  const clean = src.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= YT_TITLE_MAX) return clean;
  const cut = clean.slice(0, YT_TITLE_MAX - 1);
  return (cut.slice(0, cut.lastIndexOf(" ") > 60 ? cut.lastIndexOf(" ") : cut.length).trim() + "…").slice(0, YT_TITLE_MAX);
}

export function ytDescription(text: string): string {
  const clean = text.replace(/[<>]/g, "");
  return clean.length <= YT_DESCRIPTION_MAX ? clean : clean.slice(0, YT_DESCRIPTION_MAX - 1) + "…";
}

/** Tags from hashtags, without '#', within the 500-character total (the API counts a tag with a space as quoted). */
export function ytTags(hashtags: string[] = []): string[] {
  const out: string[] = [];
  let total = 0;
  for (const h of hashtags) {
    const t = h.replace(/^#+/, "").replace(/[<>,]/g, "").trim();
    if (!t || t.length > 100 || out.includes(t)) continue;
    const cost = t.length + (t.includes(" ") ? 2 : 0) + (out.length ? 1 : 0);
    if (total + cost > YT_TAGS_TOTAL_MAX) break;
    out.push(t);
    total += cost;
  }
  return out;
}

/** Why a video wouldn't be a Short: longer than 3 minutes or wider than tall. */
export function shortProblems(info: { durationSec: number; width?: number; height?: number }): string[] {
  const out: string[] = [];
  if (info.durationSec > YT_SHORT_MAX_SEC) out.push(`it is ${Math.round(info.durationSec)} s long and Shorts are up to ${YT_SHORT_MAX_SEC} s`);
  if (info.width && info.height && info.width > info.height) out.push(`it is landscape (${info.width}×${info.height}); Shorts are vertical or square`);
  return out;
}

export interface YtUploadMeta {
  title: string;
  description: string;
  tags: string[];
  categoryId?: string;
  privacy: "public" | "unlisted" | "private";
  madeForKids: boolean;
  syntheticMedia?: boolean;
  /** Scheduled publishing: upload as private now and YouTube makes it public at this ISO time (status.publishAt). */
  publishAt?: string;
}

/** Opens a resumable upload for a video of `size` bytes. Returns the session address the bytes go to. */
export async function ytStartUpload(accessToken: string, size: number, meta: YtUploadMeta, o: { notifySubscribers?: boolean } = {}): Promise<string> {
  const body = {
    snippet: { title: meta.title, description: meta.description, ...(meta.tags.length ? { tags: meta.tags } : {}), ...(meta.categoryId ? { categoryId: meta.categoryId } : {}) },
    // status.publishAt "can only be set if the privacy status of the video is private" (Video resource docs)
    status: { privacyStatus: meta.publishAt ? "private" : meta.privacy, ...(meta.publishAt ? { publishAt: meta.publishAt } : {}), selfDeclaredMadeForKids: meta.madeForKids, ...(meta.syntheticMedia !== undefined ? { containsSyntheticMedia: meta.syntheticMedia } : {}) },
  };
  const q = new URLSearchParams({ uploadType: "resumable", part: "snippet,status", ...(o.notifySubscribers === false ? { notifySubscribers: "false" } : {}) });
  let start: Response;
  try {
    start = await fetch(`https://www.googleapis.com/upload/youtube/v3/videos?${q}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(size), "X-Upload-Content-Type": "video/mp4" },
      body: JSON.stringify(body),
    });
  } catch (e: any) {
    throw new YouTubeError(`YouTube request failed: ${e?.cause?.code ?? e?.message ?? "network error"}`);
  }
  const session = start.headers.get("location");
  if (!start.ok || !session) {
    const t = await start.text().catch(() => "");
    let msg = t.slice(0, 300);
    try {
      const j = JSON.parse(t);
      msg = `${j?.error?.message ?? msg}${j?.error?.errors?.[0]?.reason ? ` (${j.error.errors[0].reason})` : ""}`;
    } catch {
      /* text */
    }
    throw new YouTubeError(`YouTube didn't start the upload (HTTP ${start.status}): ${msg}`, start.status);
  }
  return session;
}

/** One part of an open upload. `received` = bytes YouTube has so far; `id` once the last part is in. */
export async function ytSendPart(accessToken: string, session: string, part: Buffer, from: number, size: number): Promise<{ received: number; id?: string }> {
  // an empty part asks how far the upload got (Content-Range: bytes */size)
  const range = part.length ? `bytes ${from}-${from + part.length - 1}/${size}` : `bytes */${size}`;
  let res: Response;
  try {
    res = await fetch(session, { method: "PUT", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "video/mp4", "Content-Range": range }, body: new Uint8Array(part) });
  } catch (e: any) {
    throw new YouTubeError(`YouTube request failed: ${e?.cause?.code ?? e?.message ?? "network error"}`);
  }
  if (res.status === 200 || res.status === 201) {
    const j: any = await res.json().catch(() => ({}));
    if (!j?.id) throw new YouTubeError("YouTube finished the upload but returned no video id");
    return { received: size, id: String(j.id) };
  }
  if (res.status === 308) {
    const r = res.headers.get("range");
    return { received: r ? Number(r.split("-")[1]) + 1 : 0 };
  }
  const t = await res.text().catch(() => "");
  throw new YouTubeError(res.status === 404 ? "The YouTube upload session expired. Make a new link" : `YouTube upload failed (HTTP ${res.status}): ${t.slice(0, 300)}`, res.status);
}

/** The video's own thumbnail (thumbnails.set: JPEG or PNG up to 2 MB; the youtube.upload scope is enough).
 *  https://developers.google.com/youtube/v3/docs/thumbnails/set */
export async function ytSetThumbnail(accessToken: string, videoId: string, image: Buffer, mime: "image/jpeg" | "image/png"): Promise<void> {
  await call(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?${new URLSearchParams({ videoId, uploadType: "media" })}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": mime },
    body: new Uint8Array(image),
  });
}

/** Resumable upload of one local MP4. Returns the new video id. */
export async function ytUpload(accessToken: string, file: string, meta: YtUploadMeta, o: { notifySubscribers?: boolean } = {}): Promise<string> {
  const size = fs.statSync(file).size;
  const session = await ytStartUpload(accessToken, size, meta, o);
  // streamed from disk: a long video can be hundreds of MB, more than a small server should hold in memory
  const blob = await fs.openAsBlob(file, { type: "video/mp4" });
  let from = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    let res: Response | undefined;
    try {
      res = await fetch(session, {
        method: "PUT",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "video/mp4", ...(from > 0 ? { "Content-Range": `bytes ${from}-${size - 1}/${size}` } : {}) },
        body: from > 0 ? blob.slice(from) : blob,
      });
    } catch {
      res = undefined; // network drop: ask how far it got, then resume
    }
    if (res && (res.status === 200 || res.status === 201)) {
      const j = await res.json().catch(() => ({}));
      if (!j?.id) throw new YouTubeError("YouTube finished the upload but returned no video id");
      return String(j.id);
    }
    if (res && res.status === 404) throw new YouTubeError("The YouTube upload session expired. Publish again", 404);
    if (res && ![308, 500, 502, 503, 504].includes(res.status)) {
      const t = await res.text().catch(() => "");
      let msg = t.slice(0, 300);
      try {
        const j = JSON.parse(t);
        msg = `${j?.error?.message ?? msg}${j?.error?.errors?.[0]?.reason ? ` (${j.error.errors[0].reason})` : ""}`;
      } catch {
        /* text */
      }
      throw new YouTubeError(`YouTube upload failed (HTTP ${res.status}): ${msg}`, res.status);
    }
    await new Promise((r) => setTimeout(r, Math.min(16_000, 1000 * 2 ** attempt)));
    // how many bytes arrived: empty PUT with Content-Range: bytes */size
    try {
      const st = await fetch(session, { method: "PUT", headers: { Authorization: `Bearer ${accessToken}`, "Content-Length": "0", "Content-Range": `bytes */${size}` } });
      if (st.status === 200 || st.status === 201) {
        const j = await st.json().catch(() => ({}));
        if (j?.id) return String(j.id);
      }
      const range = st.headers.get("range");
      from = range ? Number(range.split("-")[1]) + 1 : 0;
    } catch {
      /* try again from where we were */
    }
  }
  throw new YouTubeError("YouTube upload didn't finish after several tries");
}

export const ytWatchUrl = (id: string) => `https://www.youtube.com/shorts/${id}`;
export const ytLongUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
