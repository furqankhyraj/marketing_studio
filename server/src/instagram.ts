// Instagram publishing, comments and insights for two connection methods (per brand, Brand.igAuthMode):
//  - "instagram_login" (default): Instagram API with Instagram Login → graph.instagram.com
//  - "facebook_login": Instagram API with Unified Login / Facebook Login for Business → graph.facebook.com
// Doc sources: igauth.ts header. Tokens are stored in the DB and never logged or returned; error messages are
// built from API error bodies only (never URLs with tokens).
import { audioBlock } from "./audio-review-core.ts";
import fs from "node:fs";
import type { Post } from "../../shared/types.ts";
import { IG_API_VERSION, IG_REDIRECT_URI, localPathForUrl, publicUrlFor, nowIso } from "./config.ts";
import { getIgCreds, setIgCreds, getSettings, secrets, updateBrand, getBrand, updatePost, getPost, listBrands, listPosts } from "./db.ts";
import { fullCaption } from "./posts.ts";
import {
  reelContainerExtras, shareToFeed, singleImageExtras, carouselItemExtras, carouselParentExtras,
  stripOptional, looksLikeParamError, disabledFromEnv, imageContainerBody, type IgParamOptions,
} from "./igparams.ts";
import { heuristicAltText } from "./alttext.ts";
import { cleanupAfterPublish } from "./cleanup.ts";
import { crossPostToPage } from "./fbpage.ts";
import { publishToChannels, targetsOf } from "./video-channels.ts";
import { guardAccount, WrongAccountError } from "./core/account-guard.ts";
import { blockedReason } from "./company/guard.ts";
import {
  type IgAuthMode, normalizeMode, graphBase, buildState, fbLoginDialogUrl, fbCodeExchangeUrl, appSecretProof,
  accountsFromAssigned, accountsFromPages, pickIgAccount, expiryIso, type IgAccountRef,
} from "./igauth.ts";

export type { IgAuthMode } from "./igauth.ts";
export const IG_SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages",
  "instagram_business_manage_insights", // views, reach, shares, saves, watch time per post
];

class IgError extends Error {}

async function igFetch(url: string, init: RequestInit = {}): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e: any) {
    throw new IgError(`Instagram request failed: ${e?.cause?.code ?? e?.message ?? "network error"}`);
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
    const msg = e?.error_user_msg || e?.message || json?.error_message || json?.raw || `HTTP ${res.status}`;
    throw new IgError(`Instagram API error: ${msg}${e?.code ? ` (code ${e.code})` : ""}`);
  }
  return json;
}

function qs(params: Record<string, string | number | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.set(k, String(v));
  return u.toString();
}

/** A token plus the host it belongs to. Every Graph call goes through one of these. */
export interface IgCtx {
  token: string;
  mode: IgAuthMode;
}

function ctxFor(token: string, mode: IgAuthMode | undefined): IgCtx {
  return { token, mode: normalizeMode(mode) };
}

function creds(brandId: string) {
  const c = getIgCreds(brandId);
  const b = getBrand(brandId);
  if (!c || !b?.igUserId) throw new IgError("Instagram is not connected for this brand");
  return { ctx: ctxFor(c.token, b.igAuthMode), token: c.token, igUserId: b.igUserId, username: c.username, mode: normalizeMode(b.igAuthMode) };
}

/** appsecret_proof for graph.facebook.com calls when the Unified-login app secret is saved (required if the app enforces it). */
function proof(ctx: IgCtx): Record<string, string> {
  if (ctx.mode !== "facebook_login") return {};
  const secret = secrets.fbAppSecret();
  return secret ? { appsecret_proof: appSecretProof(ctx.token, secret) } : {};
}

const get = (path: string, ctx: IgCtx, params: Record<string, string | number | undefined> = {}) =>
  igFetch(`${graphBase(ctx.mode, IG_API_VERSION)}/${path}?${qs({ ...params, ...proof(ctx), access_token: ctx.token })}`);
const post = (path: string, ctx: IgCtx, params: Record<string, any> = {}) =>
  igFetch(`${graphBase(ctx.mode, IG_API_VERSION)}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctx.token}` },
    body: JSON.stringify({ ...params, ...proof(ctx), access_token: ctx.token }),
  });

/** Graph base URL, token and IG account for a connected brand (used by research's business_discovery). */
export function brandGraph(brandId: string): { base: string; igUserId: string; query: Record<string, string> } | undefined {
  try {
    const { ctx, igUserId } = creds(brandId);
    return { base: graphBase(ctx.mode, IG_API_VERSION), igUserId, query: { ...proof(ctx), access_token: ctx.token } };
  } catch {
    return undefined;
  }
}

// ---------- auth ----------
/**
 * The mode to use when the caller doesn't say: the brand's current one, else Instagram Login. Unified login is
 * strictly opt-in (the owner picks it), so existing and new brands never switch method on their own.
 */
export function defaultMode(brandId: string): IgAuthMode {
  const b = getBrand(brandId);
  return b?.igConnected ? normalizeMode(b.igAuthMode) : "instagram_login";
}

export const PASTE_TOKEN_STEPS =
  "In Meta Business settings → Users → System users: assign the app (Manage app) and the Instagram account to a system user, " +
  "click Generate token, pick the app, choose an expiry and tick instagram_basic, instagram_content_publish, instagram_manage_comments, instagram_manage_messages. " +
  "Then the owner pastes the token in Studio → Instagram → \"Paste a token\" with method \"Unified login (Facebook)\". Never paste tokens into a chat.";

export interface ConnectInfo {
  mode: IgAuthMode;
  url?: string;          // open in a browser to log in
  instructions?: string; // when the mode needs a token pasted by the owner instead
}

/** How to connect a brand: a login URL when the app is set up for it, else plain instructions (never asks an agent for tokens). */
export function connectInfo(brandId: string, mode?: IgAuthMode): ConnectInfo {
  const m = mode ? normalizeMode(mode) : defaultMode(brandId);
  if (m === "instagram_login") return { mode: m, url: authUrl(brandId, m) };
  const s = getSettings();
  if (s.fbAppId && secrets.fbAppSecret())
    return {
      mode: m,
      url: authUrl(brandId, m),
      instructions: s.fbConfigId ? undefined : "No Facebook Login for Business configuration id is set, so the login asks for scopes directly. For a never-expiring system-user token, add the configuration id in Settings or paste a system-user token. " + PASTE_TOKEN_STEPS,
    };
  return {
    mode: m,
    instructions:
      "This brand uses Unified login (graph.facebook.com). Either add the Meta App ID and App Secret (and optional Configuration ID) under Settings → Instagram app → Unified login to get a login link, or connect with a system-user token. " +
      PASTE_TOKEN_STEPS,
  };
}

export function authUrl(brandId: string, mode?: IgAuthMode): string {
  const s = getSettings();
  const m = mode ? normalizeMode(mode) : defaultMode(brandId);
  if (m === "facebook_login") {
    if (!s.fbAppId || !secrets.fbAppSecret())
      throw new IgError("Set the Unified login App ID and App Secret in Settings first (Meta app → Instagram → API setup with Unified login), or paste a system-user token on the Instagram page");
    return fbLoginDialogUrl({ appId: s.fbAppId, redirectUri: IG_REDIRECT_URI, state: buildState(brandId, m), version: IG_API_VERSION, configId: s.fbConfigId });
  }
  if (!s.igAppId)
    throw new IgError(
      "Set igAppId and igAppSecret in Settings first (Meta app → Instagram → API setup with Instagram login). Newer Meta apps only offer Unified login: choose that method instead (mode facebook_login).",
    );
  return (
    "https://www.instagram.com/oauth/authorize?" +
    qs({
      enable_fb_login: 0,
      force_authentication: 1,
      client_id: s.igAppId,
      redirect_uri: IG_REDIRECT_URI,
      response_type: "code",
      scope: IG_SCOPES.join(","),
      state: brandId,
    })
  );
}

export async function exchangeCode(brandId: string, code: string, mode: IgAuthMode = "instagram_login") {
  if (normalizeMode(mode) === "facebook_login") return exchangeFbCode(brandId, code);
  const s = getSettings();
  const secret = secrets.igAppSecret();
  if (!s.igAppId || !secret) throw new IgError("igAppId / igAppSecret missing in Settings");
  const clean = code.replace(/#_$/, "");
  const short = await igFetch("https://api.instagram.com/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: qs({ client_id: s.igAppId, client_secret: secret, grant_type: "authorization_code", redirect_uri: IG_REDIRECT_URI, code: clean }),
  });
  const shortToken: string = short.access_token ?? short.data?.[0]?.access_token;
  if (!shortToken) throw new IgError("No access token returned by Instagram");
  const long = await igFetch(
    `https://graph.instagram.com/access_token?${qs({ grant_type: "ig_exchange_token", client_secret: secret, access_token: shortToken })}`,
  );
  await connectWithToken(brandId, long.access_token, undefined, long.expires_in);
}

/** Facebook Login for Business code → token. User tokens (short expiry) are swapped for a ~60-day one; system-user tokens are kept as is. */
async function exchangeFbCode(brandId: string, code: string) {
  const s = getSettings();
  const secret = secrets.fbAppSecret();
  if (!s.fbAppId || !secret) throw new IgError("Unified login App ID / App Secret missing in Settings");
  const r = await igFetch(fbCodeExchangeUrl({ appId: s.fbAppId, appSecret: secret, redirectUri: IG_REDIRECT_URI, code: code.replace(/#_$/, ""), version: IG_API_VERSION }));
  let token: string = r.access_token;
  let expiresIn: number | undefined = r.expires_in;
  if (!token) throw new IgError("No access token returned by Facebook");
  if (expiresIn && expiresIn < 7 * 86400) {
    try {
      const long = await igFetch(
        `https://graph.facebook.com/${IG_API_VERSION}/oauth/access_token?${qs({ grant_type: "fb_exchange_token", client_id: s.fbAppId, client_secret: secret, fb_exchange_token: token })}`,
      );
      if (long.access_token) {
        token = long.access_token;
        expiresIn = long.expires_in;
      }
    } catch (e: any) {
      console.warn(`[ig] long-lived token exchange failed for brand ${brandId}: ${e?.message}`);
    }
  }
  await connectWithToken(brandId, token, undefined, expiresIn, "facebook_login");
}

/** IG professional accounts a graph.facebook.com token can reach: assigned accounts (Unified Login), else Pages' linked accounts. */
async function fbAccounts(ctx: IgCtx): Promise<IgAccountRef[]> {
  let assigned: IgAccountRef[] = [];
  let firstErr: unknown;
  try {
    assigned = accountsFromAssigned(await get("me/assigned_instagram_accounts", ctx, { fields: "id,username", limit: 100 }));
  } catch (e) {
    firstErr = e;
  }
  if (assigned.length) return assigned;
  try {
    return accountsFromPages(await get("me/accounts", ctx, { fields: "id,name,instagram_business_account{id,username}", limit: 100 }));
  } catch (e) {
    throw firstErr ?? e;
  }
}

/** Token expiry via debug_token (needs the app id + secret); undefined = never expires or unknown. */
async function fbTokenExpiry(token: string): Promise<string | undefined> {
  const s = getSettings();
  const secret = secrets.fbAppSecret();
  if (!s.fbAppId || !secret) return undefined;
  try {
    const r = await igFetch(`https://graph.facebook.com/${IG_API_VERSION}/debug_token?${qs({ input_token: token, access_token: `${s.fbAppId}|${secret}` })}`);
    return expiryIso({ expiresAt: r?.data?.expires_at });
  } catch {
    return undefined;
  }
}

async function connectFb(brandId: string, token: string, igUserId?: string, expiresIn?: number) {
  const ctx = ctxFor(token, "facebook_login");
  const brand = getBrand(brandId);
  let accounts: IgAccountRef[] = [];
  try {
    accounts = await fbAccounts(ctx);
  } catch (e: any) {
    if (!igUserId) throw new IgError(`${e?.message ?? e}. Check the token has instagram_basic and the Instagram account is assigned to it.`);
  }
  let acct: IgAccountRef;
  try {
    acct = pickIgAccount(accounts, { wantedId: igUserId, handle: brand?.instagramHandle });
  } catch (e: any) {
    throw new IgError(e.message);
  }
  // Confirms the token can read the account (and gets the username when the list didn't include it).
  const prof = await get(acct.id, ctx, { fields: "id,username" });
  const username: string | undefined = prof.username ?? acct.username;
  const expires = expiresIn ? expiryIso({ expiresIn }) : await fbTokenExpiry(token);
  setIgCreds(brandId, { token, expires, username });
  return updateBrand(brandId, (b) => {
    b.igConnected = true;
    b.igUserId = String(prof.id ?? acct.id);
    b.igAuthMode = "facebook_login";
    if (!b.instagramHandle && username) b.instagramHandle = username;
  });
}

/** Store a token, resolving the IG professional account id + username. mode picks the host the token belongs to. */
export async function connectWithToken(brandId: string, token: string, igUserId?: string, expiresIn?: number, mode: IgAuthMode = "instagram_login") {
  if (!token || token.length < 20) throw new IgError("accessToken looks invalid");
  if (normalizeMode(mode) === "facebook_login") return connectFb(brandId, token, igUserId, expiresIn);
  const me = await get("me", ctxFor(token, "instagram_login"), { fields: "user_id,username" });
  const userId = igUserId || me.user_id || me.id;
  if (!userId) throw new IgError("Could not resolve Instagram user id from token");
  const expires = new Date(Date.now() + (Number(expiresIn) || 60 * 86400) * 1000).toISOString();
  setIgCreds(brandId, { token, expires, username: me.username });
  return updateBrand(brandId, (b) => {
    b.igConnected = true;
    b.igUserId = String(userId);
    b.igAuthMode = "instagram_login";
    if (!b.instagramHandle && me.username) b.instagramHandle = me.username;
  });
}

export function disconnect(brandId: string) {
  setIgCreds(brandId, null);
  return updateBrand(brandId, (b) => {
    b.igConnected = false;
    b.igUserId = undefined;
    b.igAuthMode = undefined;
  });
}

/**
 * Refresh Instagram Login tokens that expire within 10 days (tokens must be >24h old). Unified / Facebook Login
 * tokens have no refresh call: system-user tokens set to "Never" don't expire; others need a new token or login.
 */
export async function refreshTokens() {
  for (const b of listBrands()) {
    const c = getIgCreds(b.id);
    if (!c?.expires) continue;
    const left = Date.parse(c.expires) - Date.now();
    if (left > 10 * 86400000) continue;
    if (normalizeMode(b.igAuthMode) === "facebook_login") {
      console.warn(`[ig] brand ${b.id}: the Unified login token ${left > 0 ? "expires soon" : "has expired"}; generate a new token or log in again`);
      continue;
    }
    try {
      const r = await igFetch(`https://graph.instagram.com/refresh_access_token?${qs({ grant_type: "ig_refresh_token", access_token: c.token })}`);
      setIgCreds(b.id, { ...c, token: r.access_token, expires: new Date(Date.now() + (r.expires_in ?? 5184000) * 1000).toISOString() });
    } catch (e: any) {
      console.warn(`[ig] token refresh failed for brand ${b.id}: ${e?.message}`);
    }
  }
}

// ---------- insights ----------
export interface Insights {
  followers?: number;
  mediaCount?: number;
  recent: InsightMedia[];
  /** Why views/reach/shares could not be read (usually the login lacks the insights permission: reconnect Instagram). */
  metricsError?: string;
}
export interface InsightMedia {
  id: string; caption: string; likeCount: number; commentsCount: number; permalink: string; timestamp: string;
  mediaType?: string; isReel?: boolean;
  views?: number; reach?: number; shares?: number; saves?: number; avgWatchSec?: number;
}
/**
 * Per-post numbers: GET /{ig-media-id}/insights?metric=views,reach,shares,saved,total_interactions, and for reels
 * ig_reels_avg_watch_time (ms). Needs instagram_business_manage_insights (Instagram Login) / instagram_manage_insights.
 * https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights
 */
async function mediaMetrics(m: InsightMedia, ctx: IgCtx): Promise<void> {
  const val = (r: any, name: string) => (r.data ?? []).find((d: any) => d.name === name)?.values?.[0]?.value ?? (r.data ?? []).find((d: any) => d.name === name)?.total_value?.value;
  const r = await get(`${m.id}/insights`, ctx, { metric: "views,reach,shares,saved,total_interactions" });
  m.views = val(r, "views"); m.reach = val(r, "reach"); m.shares = val(r, "shares"); m.saves = val(r, "saved");
  if (m.isReel) {
    const w = await get(`${m.id}/insights`, ctx, { metric: "ig_reels_avg_watch_time" }).catch(() => null);
    const ms = w ? val(w, "ig_reels_avg_watch_time") : undefined;
    if (typeof ms === "number") m.avgWatchSec = Math.round(ms / 100) / 10;
  }
}
export async function getInsights(brandId: string): Promise<Insights> {
  const { ctx, igUserId, mode } = creds(brandId);
  const fields = "followers_count,media_count,username";
  const me = await get(igUserId, ctx, { fields }).catch((e) => (mode === "instagram_login" ? get("me", ctx, { fields }) : Promise.reject(e)));
  const mediaFields = "id,caption,like_count,comments_count,permalink,timestamp,media_type,media_product_type";
  // Meta's IG Media reference marks caption "Facebook Login only"; if a Unified-login token is refused it, read without it.
  const media = await get(`${igUserId}/media`, ctx, { fields: mediaFields, limit: 25 }).catch((e) =>
    mode === "facebook_login" ? get(`${igUserId}/media`, ctx, { fields: mediaFields.replace("caption,", ""), limit: 25 }) : Promise.reject(e),
  );
  const recent: InsightMedia[] = (media.data ?? []).map((m: any) => ({
    id: m.id,
    caption: m.caption ?? "",
    likeCount: m.like_count ?? 0,
    commentsCount: m.comments_count ?? 0,
    permalink: m.permalink ?? "",
    timestamp: m.timestamp ?? "",
    mediaType: m.media_type,
    isReel: m.media_product_type === "REELS",
  }));
  let metricsError: string | undefined;
  const results = await Promise.allSettled(recent.map((m) => mediaMetrics(m, ctx)));
  const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  if (failed && results.every((r) => r.status === "rejected")) metricsError = String(failed.reason?.message ?? failed.reason);
  return { followers: me.followers_count, mediaCount: me.media_count, recent, metricsError };
}

// ---------- publishing ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForContainer(id: string, ctx: IgCtx, timeoutMs = 10 * 60 * 1000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = await get(id, ctx, { fields: "status_code,status" });
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new IgError(`Instagram could not process the media: ${s.status ?? s.status_code}`);
    await sleep(5000);
  }
  throw new IgError("Timed out waiting for Instagram to process the media");
}

/** Create a media container; if Instagram rejects one of the optional growth params, retry once without them. */
async function createContainer(igUserId: string, ctx: IgCtx, body: Record<string, unknown>, warnings: string[]) {
  try {
    return await post(`${igUserId}/media`, ctx, body);
  } catch (e: any) {
    const { body: plain, removed } = stripOptional(body);
    if (!removed.length || !(e instanceof IgError) || !looksLikeParamError(e.message)) throw e;
    warnings.push(`Instagram rejected optional ${removed.join(", ")} (${e.message}); retried without them`);
    return post(`${igUserId}/media`, ctx, plain);
  }
}

async function createVideoContainer(
  igUserId: string,
  ctx: IgCtx,
  mediaType: "REELS" | "STORIES",
  videoUrl: string,
  caption?: string,
  extras: Record<string, unknown> = {},
  warnings: string[] = [],
  shareFeed = true,
) {
  const local = localPathForUrl(videoUrl);
  const s = getSettings();
  const reelFields = caption !== undefined && mediaType === "REELS" ? { caption, ...(shareFeed ? { share_to_feed: true } : {}), ...extras } : {};
  if (local && fs.existsSync(local)) {
    const size = fs.statSync(local).size;
    const c = await createContainer(igUserId, ctx, {
      media_type: mediaType,
      upload_type: "resumable",
      ...reelFields,
    }, warnings);
    if (!c.uri) throw new IgError("Instagram did not return an upload uri");
    const buf = fs.readFileSync(local);
    const up = await fetch(c.uri, {
      method: "POST",
      headers: { Authorization: `OAuth ${ctx.token}`, offset: "0", file_size: String(size), "Content-Type": "application/octet-stream" },
      body: buf,
    });
    if (!up.ok) {
      const t = await up.text().catch(() => "");
      let msg = t.slice(0, 300);
      try {
        msg = JSON.parse(t)?.debug_info?.message ?? JSON.parse(t)?.error?.message ?? msg;
      } catch {
        /* text */
      }
      const why = `Video upload failed (HTTP ${up.status}): ${msg}`;
      // Instagram's upload host sometimes refuses a file it would take by URL: let Instagram fetch it from the public link instead
      if (!s.publicBaseUrl) throw new IgError(why);
      warnings.push(`${why}; sent the video by its public link instead`);
    } else {
      return c.id as string;
    }
  }
  if (!s.publicBaseUrl) throw new IgError("Rendered video file not found locally and no publicBaseUrl is set");
  const c = await createContainer(igUserId, ctx, {
    media_type: mediaType,
    video_url: publicUrlFor(videoUrl, s.publicBaseUrl),
    ...reelFields,
  }, warnings);
  return c.id as string;
}

export async function publishPost(postId: string): Promise<Post> {
  const p0 = getPost(postId);
  if (!p0) throw new IgError("Post not found");
  if (!p0.mediaUrls.length) throw new IgError("Post has no rendered media yet — render it first");
  // a reel whose audio check failed never goes out: it goes back to Ready with the reason
  const audio = audioBlock(p0, false);
  if (audio) {
    if (p0.status === "approved") updatePost(postId, (x) => Object.assign(x, { status: "ready", error: audio }));
    throw new IgError(audio);
  }
  const notApproved = blockedReason(p0);
  if (notApproved) {
    if (p0.status === "approved" && !/scheduled time/.test(notApproved)) updatePost(postId, (x) => Object.assign(x, { status: "ready", error: notApproved }));
    throw new IgError(notApproved);
  }
  const targets = targetsOf(p0);
  if (targets.igMissing) creds(p0.brandId); // approved for Instagram: throws "Instagram is not connected for this brand", nothing goes out
  if (!targets.instagram) {
    if (!targets.youtube && !targets.tiktok && !targets.facebook) throw new IgError("None of the channels chosen for this post is connected and switched on");
    return publishVideoOnly(postId);
  }
  const { ctx, igUserId } = creds(p0.brandId); // the brand comes from the stored post, never from the request
  try {
    guardAccount(p0.brandId, "instagram", igUserId, postId);
  } catch (e) {
    if (e instanceof WrongAccountError) updatePost(postId, (x) => Object.assign(x, { status: "ready", error: e.message })); // back to Approvals, so the scheduler doesn't try again
    throw e;
  }
  updatePost(postId, (x) => {
    x.status = "publishing";
    x.error = undefined;
  });
  try {
    const caption = fullCaption(p0);
    const warnings: string[] = [];
    const opts: IgParamOptions = {
      publicBaseUrl: getSettings().publicBaseUrl,
      brandName: getBrand(p0.brandId)?.name,
      disabled: disabledFromEnv(),
    };
    // Alt text: stored (LLM or user-edited) or a heuristic description of each slide.
    const pa = { ...p0, altText: p0.altText?.some((a) => a?.trim()) ? p0.altText : heuristicAltText(p0, opts.brandName) };
    let creationId: string;
    if (p0.type === "image") {
      // single-image feed post: Instagram fetches the JPEG from a public URL
      const s = getSettings();
      if (!s.publicBaseUrl)
        throw new IgError("Image posts need a public URL so Instagram can fetch the image. Set publicBaseUrl in Settings (e.g. a cloudflared tunnel to http://localhost:4300).");
      creationId = (await createContainer(igUserId, ctx, imageContainerBody(pa, publicUrlFor(p0.mediaUrls[0], s.publicBaseUrl), caption, opts), warnings)).id;
    } else if (p0.type === "carousel") {
      const s = getSettings();
      if (!s.publicBaseUrl)
        throw new IgError(
          "Carousels need a public URL so Instagram can fetch the images. Set publicBaseUrl in Settings (e.g. a cloudflared tunnel to http://localhost:4300).",
        );
      const urls = p0.mediaUrls.slice(0, 10).map((u) => publicUrlFor(u, s.publicBaseUrl!));
      if (urls.length === 1) {
        creationId = (await createContainer(igUserId, ctx, { image_url: urls[0], caption, ...singleImageExtras(pa, opts) }, warnings)).id;
      } else {
        const children: string[] = [];
        for (const [i, u] of urls.entries())
          children.push((await createContainer(igUserId, ctx, { image_url: u, is_carousel_item: true, ...carouselItemExtras(pa, i, opts) }, warnings)).id);
        for (const c of children) await waitForContainer(c, ctx, 2 * 60 * 1000);
        creationId = (
          await createContainer(igUserId, ctx, { media_type: "CAROUSEL", children: children.join(","), caption, ...carouselParentExtras(p0, opts) }, warnings)
        ).id;
      }
    } else {
      const video = p0.mediaUrls[0];
      creationId = await createVideoContainer(
        igUserId,
        ctx,
        p0.type === "story" ? "STORIES" : "REELS",
        video,
        p0.type === "story" ? undefined : caption,
        reelContainerExtras(p0, opts),
        warnings,
        shareToFeed(p0, opts),
      );
    }
    await waitForContainer(creationId, ctx);
    guardAccount(getPost(postId)?.brandId ?? "", "instagram", igUserId, postId); // again, right before it goes out
    const pub = await post(`${igUserId}/media_publish`, ctx, { creation_id: creationId });
    let permalink: string | undefined;
    try {
      permalink = (await get(pub.id, ctx, { fields: "permalink" })).permalink;
    } catch {
      /* stories may not have permalinks */
    }
    const done = updatePost(postId, (x) => {
      x.status = "posted";
      x.postedAt = nowIso();
      x.igMediaId = pub.id;
      x.igPermalink = permalink;
      x.error = undefined;
      x.publishWarnings = warnings.length ? warnings : undefined;
    })!;
    // Instagram confirmed it (media id returned): copy it to the linked Facebook Page if that's on (never affects the
    // Instagram post), then free this server's copy of the media (setting cleanupAfterPublish)
    if (pub.id && getPost(postId)?.firstComment?.trim()) {
      await postFirstComment(postId).catch((e) =>
        updatePost(postId, (x) => void (x.publishWarnings = [...(x.publishWarnings ?? []), `First comment not posted: ${e?.message ?? e}`])),
      );
    }
    const fbDone = pub.id ? await crossPostToPage(postId) : undefined;
    const vDone = pub.id ? await publishToChannels(postId) : undefined; // YouTube / TikTok, while the file is still here
    // a YouTube / TikTok upload that failed keeps the video on the server, so it can be sent again
    const vFailed = Object.values(vDone ?? {}).some((c) => c?.status === "failed");
    const cleaned = pub.id && !vFailed ? await cleanupAfterPublish(postId) : undefined;
    return cleaned || fbDone || vDone ? (getPost(postId) ?? done) : done;
  } catch (e: any) {
    updatePost(postId, (x) => {
      x.status = "failed";
      x.error = String(e?.message ?? e);
    });
    // an Instagram failure doesn't hold back YouTube / TikTok; publishing again later skips the ones already done
    await publishToChannels(postId);
    throw e;
  }
}

/** A post going only to YouTube / TikTok / the Facebook Page (Instagram not chosen or not connected). Posted when at least one channel took it. */
async function publishVideoOnly(postId: string): Promise<Post> {
  const toPage = targetsOf(getPost(postId)!).facebook;
  const pageBefore = getPost(postId)?.fbPostId;
  updatePost(postId, (x) => {
    x.status = "publishing";
    x.error = undefined;
  });
  try {
    const r = await publishToChannels(postId);
    const fbr = toPage ? await crossPostToPage(postId, true) : undefined;
    const results = Object.entries(r);
    const ok = results.some(([, c]) => c && c.status !== "failed" && c.status !== "skipped") || !!fbr?.id || !!pageBefore;
    const why =
      [...results.map(([k, c]) => `${k === "youtube" ? "YouTube" : "TikTok"}: ${c?.error}`), ...(fbr && !fbr.id ? [`Facebook: ${fbr.error ?? fbr.skipped}`] : [])].join("; ") ||
      "Nothing was published";
    const done = updatePost(postId, (x) => {
      x.status = ok ? "posted" : "failed";
      if (ok) x.postedAt = nowIso();
      x.error = ok ? undefined : why;
    })!;
    if (!ok) throw new IgError(why);
    return (await cleanupAfterPublish(postId)) ? (getPost(postId) ?? done) : done;
  } catch (e: any) {
    if (getPost(postId)?.status === "publishing") updatePost(postId, (x) => Object.assign(x, { status: "failed", error: String(e?.message ?? e) }));
    throw e;
  }
}

// ---------- comments / DMs ----------
export async function listRecentMedia(brandId: string, limit = 10): Promise<{ id: string; timestamp: string }[]> {
  const { ctx, igUserId } = creds(brandId);
  const r = await get(`${igUserId}/media`, ctx, { fields: "id,timestamp", limit });
  return r.data ?? [];
}
export async function listMediaComments(brandId: string, mediaId: string) {
  const { ctx } = creds(brandId);
  const r = await get(`${mediaId}/comments`, ctx, { fields: "id,text,username,timestamp,from", limit: 50 });
  return (r.data ?? []) as { id: string; text: string; username?: string; timestamp: string; from?: { id: string; username: string } }[];
}
export async function replyToComment(brandId: string, commentId: string, message: string) {
  const { ctx } = creds(brandId);
  return post(`${commentId}/replies`, ctx, { message });
}
/** A top-level comment from the brand on its own media: POST /{ig-media-id}/comments (instagram_manage_comments). */
export async function commentOnMedia(brandId: string, mediaId: string, message: string) {
  const { ctx } = creds(brandId);
  return post(`${mediaId}/comments`, ctx, { message }) as Promise<{ id: string }>;
}
/** Post the post's first comment once (after Instagram published it). Returns the post; throws when Instagram refuses. */
export async function postFirstComment(postId: string): Promise<Post | undefined> {
  const p = getPost(postId);
  const text = p?.firstComment?.trim();
  if (!p || !text || !p.igMediaId || p.firstCommentId) return p;
  const r = await commentOnMedia(p.brandId, p.igMediaId, text);
  return updatePost(postId, (x) => void (x.firstCommentId = r.id));
}
/** Delete a comment or reply on the brand's own media (DELETE /{ig-comment-id}; instagram_manage_comments). */
export async function deleteComment(brandId: string, commentId: string) {
  const { ctx } = creds(brandId);
  return igFetch(`${graphBase(ctx.mode, IG_API_VERSION)}/${commentId}?${qs({ ...proof(ctx), access_token: ctx.token })}`, { method: "DELETE" });
}
/** A DM to someone who messaged the brand (inside Meta's messaging window): POST /{ig-user-id}/messages. */
export async function sendDm(brandId: string, recipientId: string, text: string) {
  const { ctx, igUserId } = creds(brandId);
  return post(`${igUserId}/messages`, ctx, { recipient: { id: recipientId }, message: { text } });
}
/** Subscribe the brand's Instagram account to the app's webhooks (messages): POST /{ig-user-id}/subscribed_apps. */
export async function subscribeWebhooks(brandId: string, fields = ["messages"]) {
  const { ctx, igUserId } = creds(brandId);
  return post(`${igUserId}/subscribed_apps`, ctx, { subscribed_fields: fields.join(",") });
}
export async function privateReply(brandId: string, commentId: string, text: string) {
  const { ctx, igUserId } = creds(brandId);
  return post(`${igUserId}/messages`, ctx, { recipient: { comment_id: commentId }, message: { text } });
}
/**
 * How much of Instagram's 24-hour publishing quota is used: GET /{ig-user-id}/content_publishing_limit
 * (quota_usage + config.quota_total, "currently 50" per 24 h per Meta's reference). If that call fails, Studio counts
 * its own posts from the last 24 hours against 50.
 */
export async function publishingQuota(brandId: string): Promise<{ used: number; total: number; source: "api" | "studio" }> {
  try {
    const { ctx, igUserId } = creds(brandId);
    const r = await get(`${igUserId}/content_publishing_limit`, ctx, { fields: "quota_usage,config" });
    const d = r?.data?.[0];
    const used = Number(d?.quota_usage);
    const total = Number(d?.config?.quota_total);
    if (Number.isFinite(used) && Number.isFinite(total) && total > 0) return { used, total, source: "api" };
    throw new IgError("no quota in the response");
  } catch {
    const since = Date.now() - 86400_000;
    const used = listPosts({ brandId }).filter((p) => p.status === "posted" && p.postedAt && Date.parse(p.postedAt) > since).length;
    return { used, total: 50, source: "studio" };
  }
}

export function igUsername(brandId: string) {
  return getIgCreds(brandId)?.username;
}

