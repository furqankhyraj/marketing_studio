// YouTube Shorts and TikTok for a brand, next to Instagram and the Facebook Page.
//  - Connect: the owner signs in with Google / TikTok from the dashboard (OAuth, state bound to the signed-in user,
//    one use, 15 minutes). Tokens are sealed (vault.ts) in video_accounts and never returned or logged; access tokens
//    are refreshed when they are about to expire and twice a day by a job.
//  - Which channels a post goes to is fixed when the owner approves or publishes it (Post.platforms), from the
//    brand's switches or the platforms named in that approval. Switching a channel on later never adds it to posts
//    approved before. Posts approved before this existed (no Post.platforms) go to Instagram only.
//  - Publishing (instagram.ts → publishToChannels): reels only. Each channel's result is recorded on the post
//    (Post.channels); a failure on one never stops the others or Instagram.
//  - TikTok: "draft" (default) uploads to the creator's TikTok inbox, where the owner finishes the post in the app;
//    "direct" posts straight to the profile with the privacy level the owner chose. Unaudited TikTok apps can only
//    post SELF_ONLY. YouTube: privacy chosen per brand (Google lifted the private-only rule for unverified projects
//    on 2 Nov 2026, see youtube.ts).
// API details and doc links: youtube.ts, tiktok.ts. Setup guide: README, "YouTube Shorts and TikTok setup".
import crypto from "node:crypto";
import fs from "node:fs";
import type { Express, Request } from "express";
import type { Brand, ChannelResult, Post, TikTokChannelSettings, TikTokPostChoice, TikTokPrivacy, VideoPlatform, YouTubeChannelSettings } from "../../shared/types.ts";
import { HOSTED, SERVER_URL, WEB_URL, localPathForUrl, nowIso } from "./config.ts";
import * as db from "./db.ts";
import { guardAccount } from "./core/account-guard.ts";
import { facebookDirect, facebookPageOf } from "./fbpage.ts";
import { probeMp4 } from "./mp4probe.ts";
import { fullCaption, tiktokCaption } from "./posts.ts";
import { DEFAULT_THUMB_OFFSET_MS } from "./igparams.ts";
import { seal, unseal } from "./vault.ts";
import { youtubeFile } from "./uhd.ts";
import { isLongSpec, longDescription } from "./longvideo.ts";
import { shortsTitle } from "./hashtags.ts";
import { shortProblems, ytLongUrl, ytAuthUrl, ytChannel, ytDescription, ytExchangeCode, ytRefresh, ytTags, ytTitle, ytUpload, ytWatchUrl, type OAuthApp, type TokenSet } from "./youtube.ts";
import { TT_PRIVACY, ttAuthUrl, ttCreatorInfo, ttExchangeCode, ttPostVideo, ttRefresh, ttRevoke, ttScopes, ttStatus, ttUser, ttVideoUrl, type TtApp, type TtTokens } from "./tiktok.ts";

export const PLATFORMS: VideoPlatform[] = ["youtube", "tiktok"];
const LABEL: Record<VideoPlatform, string> = { youtube: "YouTube", tiktok: "TikTok" };
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

db.db.exec(`
CREATE TABLE IF NOT EXISTS video_accounts (brand_id TEXT NOT NULL, platform TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (brand_id, platform));
CREATE TABLE IF NOT EXISTS video_oauth_states (state TEXT PRIMARY KEY, brand_id TEXT NOT NULL, platform TEXT NOT NULL, user_id TEXT, expires_at INTEGER NOT NULL);
`);

// ---------- app keys (environment only) ----------
export const redirectUriFor = (p: VideoPlatform) => `${SERVER_URL}/api/${p}/callback`;
const env = (k: string) => (process.env[k] ?? "").trim();
export function appFor(p: "youtube"): OAuthApp & { missing: string[] };
export function appFor(p: "tiktok"): TtApp & { missing: string[] };
export function appFor(p: VideoPlatform): (OAuthApp | TtApp) & { missing: string[] } {
  if (p === "youtube") {
    const a = { clientId: env("YOUTUBE_CLIENT_ID"), clientSecret: env("YOUTUBE_CLIENT_SECRET"), redirectUri: redirectUriFor("youtube") };
    return { ...a, missing: [!a.clientId && "YOUTUBE_CLIENT_ID", !a.clientSecret && "YOUTUBE_CLIENT_SECRET"].filter(Boolean) as string[] };
  }
  const a = { clientKey: env("TIKTOK_CLIENT_KEY"), clientSecret: env("TIKTOK_CLIENT_SECRET"), redirectUri: redirectUriFor("tiktok") };
  return { ...a, missing: [!a.clientKey && "TIKTOK_CLIENT_KEY", !a.clientSecret && "TIKTOK_CLIENT_SECRET"].filter(Boolean) as string[] };
}

// ---------- token store (sealed) ----------
type Stored = { youtube: TokenSet; tiktok: TtTokens };
function getTokens<P extends VideoPlatform>(brandId: string, p: P): Stored[P] | undefined {
  const r = db.db.prepare("SELECT data FROM video_accounts WHERE brand_id = ? AND platform = ?").get(brandId, p) as { data: string } | undefined;
  if (!r) return undefined;
  try {
    return JSON.parse(unseal(r.data));
  } catch {
    console.warn(`[video-channels] the saved ${LABEL[p]} login for brand ${brandId} can't be opened with this server's key; connect again`);
    return undefined;
  }
}
export function saveTokens<P extends VideoPlatform>(brandId: string, p: P, t: Stored[P]) {
  db.db.prepare("INSERT INTO video_accounts(brand_id, platform, data, updated_at) VALUES(?, ?, ?, ?) ON CONFLICT(brand_id, platform) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").run(brandId, p, seal(JSON.stringify(t)), nowIso());
}
const dropTokens = (brandId: string, p: VideoPlatform) => db.db.prepare("DELETE FROM video_accounts WHERE brand_id = ? AND platform = ?").run(brandId, p);
export const isConnected = (brandId: string, p: VideoPlatform) => !!db.db.prepare("SELECT 1 FROM video_accounts WHERE brand_id = ? AND platform = ?").get(brandId, p);

const SOON = 5 * 60_000;
/** A working access token, refreshed (and saved) when it expires within 5 minutes. */
export async function accessToken(brandId: string, p: VideoPlatform, force = false): Promise<string> {
  if (p === "youtube") {
    const t = getTokens(brandId, "youtube");
    if (!t) throw new Error("YouTube isn't connected for this brand");
    if (!force && Date.parse(t.expiresAt) - Date.now() > SOON) return t.accessToken;
    const n = await ytRefresh(appFor("youtube"), t);
    saveTokens(brandId, "youtube", n);
    return n.accessToken;
  }
  const t = getTokens(brandId, "tiktok");
  if (!t) throw new Error("TikTok isn't connected for this brand");
  if (!force && Date.parse(t.expiresAt) - Date.now() > SOON) return t.accessToken;
  if (Date.parse(t.refreshExpiresAt) <= Date.now()) throw new Error("The TikTok login has expired (after 180 days). Connect TikTok again");
  const n = await ttRefresh(appFor("tiktok"), t);
  saveTokens(brandId, "tiktok", n); // TikTok sends a new refresh token every time
  return n.accessToken;
}

/** Job: keep every login fresh (TikTok rotates its refresh token; Google's expire after six months unused). */
export async function refreshAll() {
  const rows = db.db.prepare("SELECT brand_id, platform FROM video_accounts").all() as { brand_id: string; platform: VideoPlatform }[];
  for (const r of rows) {
    try {
      await accessToken(r.brand_id, r.platform, true);
    } catch (e: any) {
      console.warn(`[video-channels] ${LABEL[r.platform]} refresh for brand ${r.brand_id}: ${e?.message}`);
      db.logEvent({ brandId: r.brand_id, action: `${r.platform}_refresh_failed`, detail: { error: String(e?.message ?? e) }, actor: "system" });
    }
  }
}

// ---------- settings ----------
export function youtubeOf(b: Brand): YouTubeChannelSettings {
  return { enabled: false, privacy: "public", madeForKids: false, ...(b.videoChannels?.youtube ?? {}) };
}
export function tiktokOf(b: Brand): TikTokChannelSettings {
  return { enabled: false, mode: "draft", allowComments: false, allowDuet: false, allowStitch: false, yourBrand: false, ...(b.videoChannels?.tiktok ?? {}) };
}

export function setChannelSettings(brandId: string, p: VideoPlatform, body: any): Brand {
  const bad = (m: string) => httpErr(400, m);
  const b0 = db.getBrand(brandId);
  if (!b0) throw httpErr(404, "Brand not found");
  if (p === "youtube") {
    const cur = youtubeOf(b0);
    if (body?.privacy !== undefined && !["public", "unlisted", "private"].includes(body.privacy)) throw bad("privacy must be public, unlisted or private");
    if (body?.categoryId !== undefined && body.categoryId !== "" && !/^\d{1,3}$/.test(String(body.categoryId))) throw bad("categoryId must be a YouTube category number, like 22");
    if (body?.enabled === true && !isConnected(brandId, "youtube")) throw bad("Connect YouTube first");
    const next: YouTubeChannelSettings = {
      ...cur,
      ...(typeof body?.enabled === "boolean" ? { enabled: body.enabled } : {}),
      ...(body?.privacy !== undefined ? { privacy: body.privacy } : {}),
      ...(typeof body?.madeForKids === "boolean" ? { madeForKids: body.madeForKids } : {}),
      ...(body?.categoryId !== undefined ? { categoryId: String(body.categoryId) || undefined } : {}),
    };
    const b = db.updateBrand(brandId, (x) => void (x.videoChannels = { ...(x.videoChannels ?? {}), youtube: next }))!;
    db.logEvent({ brandId, action: "youtube_settings", detail: { enabled: next.enabled, privacy: next.privacy, madeForKids: next.madeForKids } });
    return b;
  }
  const cur = tiktokOf(b0);
  if (body?.mode !== undefined && !["draft", "direct"].includes(body.mode)) throw bad("mode must be draft or direct");
  if (body?.privacyLevel !== undefined && body.privacyLevel !== null && !TT_PRIVACY.includes(body.privacyLevel)) throw bad(`privacyLevel must be one of ${TT_PRIVACY.join(", ")}`);
  if (body?.enabled === true && !isConnected(brandId, "tiktok")) throw bad("Connect TikTok first");
  const next: TikTokChannelSettings = { ...cur };
  if (typeof body?.enabled === "boolean") next.enabled = body.enabled;
  if (body?.mode !== undefined) next.mode = body.mode;
  if (body?.privacyLevel !== undefined) next.privacyLevel = body.privacyLevel ?? undefined;
  for (const k of ["allowComments", "allowDuet", "allowStitch", "yourBrand", "brandedContent"] as const) if (typeof body?.[k] === "boolean") next[k] = body[k];
  if (next.mode === "direct" && next.enabled && !next.privacyLevel) throw bad("For Direct Post, choose who can see the posts (privacyLevel) first");
  if (next.brandedContent && next.privacyLevel === "SELF_ONLY") throw bad("Branded content can't be private (Only me) on TikTok");
  const b = db.updateBrand(brandId, (x) => void (x.videoChannels = { ...(x.videoChannels ?? {}), tiktok: next }))!;
  db.logEvent({ brandId, action: "tiktok_settings", detail: { enabled: next.enabled, mode: next.mode, privacyLevel: next.privacyLevel } });
  return b;
}

// ---------- which channels a post goes to ----------
export type Platform = "instagram" | VideoPlatform;
export const ALL_PLATFORMS: Platform[] = ["instagram", "youtube", "tiktok"];
const isVideo = (p: Post) => p.type === "reel" || p.type === "video";
const isLong = (p: Pick<Post, "type">) => p.type === "video"; // long-form: YouTube only, as a normal video (longvideo.ts)
const igReady = (b: Brand) => !!b.igConnected && !!b.igUserId && !!db.getIgCreds(b.id);
const channelOn = (b: Brand, p: VideoPlatform) => (p === "youtube" ? youtubeOf(b).enabled : tiktokOf(b).enabled) && isConnected(b.id, p);

/**
 * The platforms to freeze on a post at approval / publish time. `asked` (from the approval) wins; otherwise the
 * brand's switches. YouTube and TikTok only for reels.
 */
export function platformsForApproval(post: Post, asked?: unknown): Post["platforms"] {
  const b = db.getBrand(post.brandId);
  if (!b) return { instagram: true };
  if (isLong(post)) {
    // a long video only goes to YouTube; the brand's "reels to Shorts" switch doesn't apply to it
    if (Array.isArray(asked) && asked.some((x) => x !== "youtube")) throw httpErr(400, "A long video goes to YouTube only");
    if (!isConnected(b.id, "youtube")) throw httpErr(400, `YouTube isn't connected for ${b.name}`);
    return { instagram: false, youtube: true, tiktok: false };
  }
  if (asked !== undefined && asked !== null) {
    if (!Array.isArray(asked) || asked.some((x) => !ALL_PLATFORMS.includes(x))) throw httpErr(400, `platforms must be a list of ${ALL_PLATFORMS.join(", ")}`);
    if (!asked.length) throw httpErr(400, "Choose at least one platform");
    for (const p of PLATFORMS) if (asked.includes(p) && !isVideo(post)) throw httpErr(400, `Only reels go to ${LABEL[p]}`);
    for (const p of PLATFORMS) if (asked.includes(p) && !isConnected(b.id, p)) throw httpErr(400, `${LABEL[p]} isn't connected for ${b.name}`);
    return { instagram: asked.includes("instagram"), youtube: asked.includes("youtube"), tiktok: asked.includes("tiktok") };
  }
  const youtube = isVideo(post) && channelOn(b, "youtube");
  const tiktok = isVideo(post) && channelOn(b, "tiktok");
  // Instagram when it's connected, or when there's nowhere else (then the post waits for Instagram as before)
  // Instagram when it's connected, or when there's nowhere else (then the post waits for Instagram as before). A brand
  // whose Facebook Page has its own login and no Instagram posts to the Page instead.
  return { instagram: igReady(b) || (!youtube && !tiktok && !facebookDirect(b)), youtube, tiktok };
}

/** Does this video go to YouTube (as approved, or by the brand's switches before that)? Then it is rendered in 4K. */
export function goesToYouTube(post: Post): boolean {
  try {
    return targetsOf({ ...post, platforms: post.platforms ?? platformsForApproval(post) }).youtube;
  } catch {
    return false;
  }
}

/** Where this post would go right now. A frozen choice still needs the channel to be connected and switched on. */
export function targetsOf(post: Post): { instagram: boolean; youtube: boolean; tiktok: boolean; igMissing: boolean; facebook: boolean } {
  const b = db.getBrand(post.brandId);
  if (!b) return { instagram: false, youtube: false, tiktok: false, igMissing: false, facebook: false };
  const chosen = post.platforms;
  const fb = facebookDirect(b) && post.type !== "story" && !isLong(post); // straight to the Page (no Instagram on the brand)
  return {
    facebook: fb,
    igMissing: chosen?.instagram !== false && !igReady(b) && !fb, // approved for Instagram, which isn't connected now: the post waits
    instagram: chosen?.instagram !== false && igReady(b),
    youtube: !!chosen?.youtube && isVideo(post) && (isLong(post) ? isConnected(b.id, "youtube") : channelOn(b, "youtube")),
    tiktok: !!chosen?.tiktok && isVideo(post) && channelOn(b, "tiktok"),
  };
}

/** "Instagram, YouTube Shorts (public), TikTok (draft in the TikTok inbox)" for approval cards and MCP replies. */
export function describeTargets(post: Post, platforms = post.platforms): string {
  const b = db.getBrand(post.brandId);
  if (!b) return "";
  const out: string[] = [];
  const page = facebookPageOf(b);
  if (facebookDirect(b)) out.push("Facebook Page");
  else if (platforms?.instagram !== false) out.push(igReady(b) ? (page.enabled && page.pageId ? "Instagram, Facebook Page" : "Instagram") : "Instagram (not connected)");
  if (platforms?.youtube) out.push(`${isLong(post) ? "YouTube" : "YouTube Shorts"} (${youtubeOf(b).privacy}${post.uhdUrl ? ", 4K" : ""})`);
  if (platforms?.tiktok) {
    const t = tiktokOf(b);
    out.push(t.mode === "direct" ? (tiktokChoiceFor(post, t) ? `TikTok (posted directly, ${tiktokChoiceFor(post, t)!.privacyLevel})` : "TikTok (draft in the TikTok inbox: no privacy chosen)") : "TikTok (draft in the TikTok inbox)");
  }
  return out.join(", ");
}

// ---------- publishing ----------
function record(post: Post, p: VideoPlatform, r: Omit<ChannelResult, "at">): ChannelResult {
  const res: ChannelResult = { ...r, at: nowIso() };
  db.updatePost(post.id, (x: Post) => void (x.channels = { ...(x.channels ?? {}), [p]: res }));
  db.logEvent({ postId: post.id, brandId: post.brandId, action: `${p}_${r.status}`, detail: { ...r }, actor: "system" });
  if (r.status === "failed" || r.status === "skipped") console.warn(`[${p}] ${post.id}: ${r.error}`);
  return res;
}

const done = (r: ChannelResult | undefined) => !!r && ["posted", "draft", "processing", "scheduled"].includes(r.status);

async function toYouTube(post: Post, b: Brand, file: string, publishAt?: string): Promise<Omit<ChannelResult, "at">> {
  const s = youtubeOf(b);
  const long = isLong(post);
  const problems = long ? [] : shortProblems(probeMp4(file));
  if (problems.length) return { status: "skipped", error: `Not a Short: ${problems.join("; ")}` };
  guardAccount(b.id, "youtube", s.accountId, post.id);
  const token = await accessToken(b.id, "youtube");
  const tags = long && isLongSpec(post.spec) ? [...(post.spec.tags ?? []), ...post.hashtags] : post.hashtags;
  const id = await ytUpload(token, file, {
    title: long ? ytTitle({ title: post.seo?.ytTitle || post.title, hook: post.seo?.ytTitle || post.title }) : ytTitle({ hook: shortsTitle(post) }),
    description: ytDescription(long ? longDescription(post) : fullCaption(post)),
    tags: ytTags(tags),
    categoryId: s.categoryId,
    privacy: s.privacy,
    madeForKids: s.madeForKids,
    ...(post.aiLabel ? { syntheticMedia: true } : {}),
    publishAt,
  });
  const url = long ? ytLongUrl(id) : ytWatchUrl(id);
  return publishAt ? { status: "scheduled", id, url, privacy: "private until publishAt", publishAt } : { status: "posted", id, url, privacy: s.privacy };
}

async function toTikTok(post: Post, b: Brand, file: string): Promise<Omit<ChannelResult, "at">> {
  const s = tiktokOf(b);
  guardAccount(b.id, "tiktok", s.accountId, post.id);
  const info = probeMp4(file);
  if (info.durationSec > 600) return { status: "skipped", error: "TikTok takes videos up to 10 minutes through the API" };
  const token = await accessToken(b.id, "tiktok");
  if (s.mode === "draft") {
    const id = await ttPostVideo(token, file, { mode: "draft" });
    return { status: "processing", id, privacy: "draft" };
  }
  const scopes = getTokens(b.id, "tiktok")?.scopes ?? [];
  if (!scopes.includes("video.publish")) return { status: "failed", error: "TikTok Direct Post needs the video.publish permission: connect TikTok again (the app needs Direct Post turned on)" };
  // The owner's choices for this reel (its review screen), else the brand's TikTok settings, which the owner's
  // approval of the reel agrees to. Without either the reel goes to the TikTok inbox as a draft.
  const ch = tiktokChoiceFor(post, s);
  if (!ch) {
    const id = await ttPostVideo(token, file, { mode: "draft" });
    return { status: "processing", id, privacy: "draft", error: "TikTok settings weren't chosen for this post, so it went to the TikTok inbox as a draft" };
  }
  const c = await ttCreatorInfo(token); // TikTok wants this checked before every post
  if (!c.privacyOptions.includes(ch.privacyLevel))
    return { status: "failed", error: `TikTok doesn't allow ${ch.privacyLevel} for this account right now (allowed: ${c.privacyOptions.join(", ") || "none"}). Until TikTok audits the app, it can only post SELF_ONLY` };
  if (c.maxDurationSec && info.durationSec > c.maxDurationSec) return { status: "skipped", error: `This account can post videos up to ${c.maxDurationSec} s; this one is ${Math.round(info.durationSec)} s` };
  const id = await ttPostVideo(token, file, {
    mode: "direct",
    info: {
      title: tiktokCaption(post),
      privacyLevel: ch.privacyLevel,
      disableComment: !ch.allowComments || c.commentDisabled,
      disableDuet: !ch.allowDuet || c.duetDisabled,
      disableStitch: !ch.allowStitch || c.stitchDisabled,
      yourBrand: ch.yourBrand,
      brandedContent: ch.brandedContent,
      ...(post.aiLabel ? { isAigc: true } : {}),
      // the reel's chosen cover frame (same as Instagram's thumb_offset), never past the end of the video
      coverMs: Math.min(post.coverThumbOffsetMs ?? DEFAULT_THUMB_OFFSET_MS, Math.max(0, info.durationSec * 1000 - 100)),
    },
  });
  return { status: "processing", id, privacy: ch.privacyLevel };
}

/** The TikTok settings a reel posts with: its own, else the brand's (undefined when no privacy was chosen). */
export function tiktokChoiceFor(post: Post, s: TikTokChannelSettings): TikTokPostChoice | undefined {
  if (post.tiktok) return post.tiktok;
  if (!s.privacyLevel) return undefined;
  const branded = !!s.brandedContent && s.privacyLevel !== "SELF_ONLY";
  return { privacyLevel: s.privacyLevel, allowComments: s.allowComments, allowDuet: s.allowDuet, allowStitch: s.allowStitch, yourBrand: s.yourBrand, brandedContent: branded, consentAt: nowIso() };
}

/** Why a per-post TikTok choice can't be used (TikTok content sharing guidelines), or undefined when it's fine. */
export function tiktokChoiceProblem(body: any, privacyOptions?: TikTokPrivacy[]): string | undefined {
  if (!body || typeof body !== "object") return "Send the TikTok settings";
  if (!TT_PRIVACY.includes(body.privacyLevel)) return "Choose who can see this post on TikTok";
  if (privacyOptions && !privacyOptions.includes(body.privacyLevel)) return `This TikTok account can't post as ${body.privacyLevel} right now`;
  for (const k of ["allowComments", "allowDuet", "allowStitch", "yourBrand", "brandedContent"]) if (typeof body[k] !== "boolean") return `${k} must be true or false`;
  if (body.commercial === true && !body.yourBrand && !body.brandedContent) return "You said this post promotes a brand: choose Your brand, Branded content or both";
  if (body.brandedContent && body.privacyLevel === "SELF_ONLY") return "Branded content can't be private (Only me) on TikTok";
  if (body.consent !== true) return "Agree to TikTok's terms for this post first";
  return undefined;
}

/** Save the owner's TikTok choices for one post (from its review screen). null clears them. */
export async function setTikTokChoice(postId: string, body: any): Promise<Post> {
  const post = db.getPost(postId);
  if (!post) throw httpErr(404, "Post not found");
  if (post.status === "posted" || post.status === "publishing") throw httpErr(409, "This post has already gone out");
  if (body === null || body?.clear === true) return db.updatePost(postId, (x: Post) => void delete x.tiktok)!;
  const t = getTokens(post.brandId, "tiktok");
  if (!t) throw httpErr(409, "Connect TikTok first");
  if (!t.scopes.includes("video.publish")) throw httpErr(409, "This TikTok login can only send drafts");
  const c = await ttCreatorInfo(await accessToken(post.brandId, "tiktok"));
  const problem = tiktokChoiceProblem(body, c.privacyOptions);
  if (problem) throw httpErr(400, problem);
  const choice: TikTokPostChoice = {
    privacyLevel: body.privacyLevel,
    allowComments: body.allowComments && !c.commentDisabled,
    allowDuet: body.allowDuet && !c.duetDisabled,
    allowStitch: body.allowStitch && !c.stitchDisabled,
    yourBrand: body.yourBrand,
    brandedContent: body.brandedContent,
    consentAt: nowIso(),
    revision: post.revision,
  };
  const out = db.updatePost(postId, (x: Post) => void (x.tiktok = choice))!;
  db.logEvent({ postId, brandId: post.brandId, action: "tiktok_choice", detail: { ...choice } });
  return out;
}

/**
 * Upload a post to every video channel it should go to and hasn't yet. Never throws: each channel's result is
 * saved on the post. Call it while the rendered file is still on the server (before cleanupAfterPublish).
 */
export async function publishToChannels(postId: string): Promise<Partial<Record<VideoPlatform, ChannelResult>>> {
  const out: Partial<Record<VideoPlatform, ChannelResult>> = {};
  const post = db.getPost(postId);
  if (!post) return out;
  const b = db.getBrand(post.brandId);
  if (!b) return out;
  const t = targetsOf(post);
  for (const p of PLATFORMS) {
    const prev = post.channels?.[p];
    // uploaded ahead of time as a YouTube scheduled video: it goes public by itself, so now it counts as posted
    if (t[p] && prev?.status === "scheduled") {
      out[p] = record(post, p, { ...prev, status: "posted", privacy: youtubeOf(b).privacy });
      continue;
    }
    if (!t[p] || done(prev)) continue;
    try {
      const file = p === "youtube" ? youtubeFile(post) : post.mediaUrls[0] ? localPathForUrl(post.mediaUrls[0].split("?")[0]) : undefined;
      if (!file || !fs.existsSync(file)) {
        out[p] = record(post, p, { status: "failed", error: "the video file isn't on the server any more" });
        continue;
      }
      out[p] = record(post, p, p === "youtube" ? await toYouTube(post, b, file) : await toTikTok(post, b, file));
    } catch (e: any) {
      out[p] = record(post, p, { status: "failed", error: String(e?.message ?? e) });
    }
  }
  if (out.tiktok?.status === "processing") await checkTikTok(postId, 6); // usually done in seconds; the job follows up
  const latest = db.getPost(postId)?.channels ?? {};
  for (const p of PLATFORMS) if (out[p]) out[p] = latest[p] ?? out[p];
  return out;
}

/**
 * Upload an approved, scheduled post to YouTube now as a private video that YouTube makes public at the post's
 * scheduled time, so its link is known in advance (for comment replies, DMs, other posts). When the post publishes
 * at that time, the YouTube part is already done. YouTube can't move the time later from here (that needs the
 * full "youtube" scope), so changing the post's time afterwards doesn't change it on YouTube.
 */
export async function scheduleOnYouTube(postId: string): Promise<Post> {
  const post = db.getPost(postId);
  if (!post) throw httpErr(404, "Post not found");
  const b = db.getBrand(post.brandId);
  if (!b) throw httpErr(404, "Brand not found");
  if (post.status !== "approved") throw httpErr(409, "Approve the post with a date first");
  if (!post.scheduledAt || Date.parse(post.scheduledAt) < Date.now() + 10 * 60_000) throw httpErr(409, "The post needs a scheduled time at least 10 minutes from now");
  if (!targetsOf(post).youtube) throw httpErr(409, "This post doesn't go to YouTube");
  const prev = post.channels?.youtube;
  if (done(prev)) throw httpErr(409, prev?.status === "scheduled" ? "Already uploaded to YouTube" : "Already on YouTube");
  const file = youtubeFile(post);
  if (!file || !fs.existsSync(file)) throw httpErr(409, "The rendered video isn't on the server");
  try {
    record(post, "youtube", await toYouTube(post, b, file, new Date(post.scheduledAt).toISOString()));
  } catch (e: any) {
    throw httpErr(502, `YouTube: ${e?.message ?? e}`);
  }
  return db.getPost(postId)!;
}

/** Follow a TikTok publish until it lands in the inbox, goes live or fails. */
async function checkTikTok(postId: string, tries = 1): Promise<void> {
  for (let i = 0; i < tries; i++) {
    const post = db.getPost(postId);
    const r = post?.channels?.tiktok;
    if (!post || !r?.id || r.status !== "processing") return;
    try {
      const token = await accessToken(post.brandId, "tiktok");
      const s = await ttStatus(token, r.id);
      if (s.status === "FAILED") return void record(post, "tiktok", { ...r, status: "failed", error: `TikTok: ${s.failReason ?? "the post failed"}` });
      if (s.status === "SEND_TO_USER_INBOX") return void record(post, "tiktok", { ...r, status: "draft" }); // keeps the note on why it went to the inbox
      if (s.status === "PUBLISH_COMPLETE") {
        const username = (await ttCreatorInfo(token).catch(() => undefined))?.username;
        const pid = s.publicPostIds[0];
        return void record(post, "tiktok", { ...r, status: "posted", postId: pid, url: pid ? ttVideoUrl(username, pid) : undefined });
      }
    } catch (e: any) {
      if (Date.parse(r.at) < Date.now() - 86400_000) return void record(post, "tiktok", { ...r, status: "failed", error: `TikTok status unknown after a day: ${e?.message ?? e}` });
    }
    if (i < tries - 1) await new Promise((res) => setTimeout(res, 5000));
  }
}

/** Job: follow TikTok posts still processing (status/fetch allows 30 requests a minute per token). */
export async function followTikTok() {
  const since = Date.now() - 3 * 86400_000;
  const open = db.listPosts({ status: "posted" }).concat(db.listPosts({ status: "failed" }))
    .filter((p) => p.channels?.tiktok?.status === "processing" && Date.parse(p.channels.tiktok.at) > since)
    .slice(0, 20);
  for (const p of open) await checkTikTok(p.id).catch(() => undefined);
}

// ---------- view ----------
export function channelsView(brandId: string) {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const yt = appFor("youtube");
  const tt = appFor("tiktok");
  const ytT = getTokens(brandId, "youtube");
  const ttT = getTokens(brandId, "tiktok");
  const ys = youtubeOf(b);
  const ts = tiktokOf(b);
  return {
    youtube: {
      configured: !yt.missing.length,
      missing: yt.missing,
      redirectUri: yt.redirectUri,
      connected: !!ytT,
      account: ytT ? { id: ys.accountId, name: ys.accountName } : null,
      settings: ys,
    },
    tiktok: {
      configured: !tt.missing.length,
      missing: tt.missing,
      redirectUri: tt.redirectUri,
      connected: !!ttT,
      account: ttT ? { id: ts.accountId, name: ts.accountName, directPostAllowed: ttT.scopes.includes("video.publish"), loginExpiresAt: ttT.refreshExpiresAt } : null,
      settings: ts,
    },
  };
}

/** Live account details TikTok wants shown before Direct Post: nickname and the allowed privacy levels. */
export async function tiktokCreator(brandId: string) {
  const t = getTokens(brandId, "tiktok");
  if (!t) throw httpErr(409, "Connect TikTok first");
  if (!t.scopes.includes("video.publish")) return { directPostAllowed: false as const };
  return { directPostAllowed: true as const, ...(await ttCreatorInfo(await accessToken(brandId, "tiktok"))) };
}

// ---------- routes ----------
function dashboardOnly(req: Request) {
  if ((HOSTED && (req as any).principal !== "session") || req.get("x-actor") !== "dashboard") throw httpErr(403, "Connect this yourself in the Studio dashboard");
}
const userId = (r: Request) => String((r as any).user?.id ?? "");
const platformOf = (v: unknown): VideoPlatform => {
  if (v === "youtube" || v === "tiktok") return v;
  throw httpErr(404, "Unknown platform");
};
const back = (brandId: string, p: VideoPlatform, q: Record<string, string>) => `${HOSTED ? SERVER_URL : WEB_URL}/channels?${new URLSearchParams({ brand: brandId, platform: p, ...q })}`;

export function registerVideoChannelRoutes(app: Express) {
  const brandOr404 = (id: string) => {
    const b = db.getBrand(id);
    if (!b) throw httpErr(404, "Brand not found");
    return b;
  };
  app.get("/api/brands/:id/video-channels", (r, res) => res.json(channelsView(brandOr404(String(r.params.id)).id)));
  app.patch("/api/brands/:id/video-channels/:platform", (r, res) => {
    const b = brandOr404(String(r.params.id));
    setChannelSettings(b.id, platformOf(r.params.platform), r.body ?? {});
    res.json(channelsView(b.id));
  });
  app.put("/api/posts/:id/tiktok", async (r, res) => {
    dashboardOnly(r); // the owner's own consent, on the review screen
    res.json(await setTikTokChoice(String(r.params.id), r.body ?? null));
  });
  app.get("/api/brands/:id/video-channels/tiktok/creator", async (r, res) => res.json(await tiktokCreator(brandOr404(String(r.params.id)).id)));

  app.post("/api/brands/:id/video-channels/:platform/connect", (r, res) => {
    dashboardOnly(r);
    const b = brandOr404(String(r.params.id));
    const p = platformOf(r.params.platform);
    const a = appFor(p as any) as { missing: string[] };
    if (a.missing.length) throw httpErr(409, `${LABEL[p]} isn't set up on this Studio yet: the server needs ${a.missing.join(" and ")} (see "YouTube Shorts and TikTok setup" in the README)`);
    const state = crypto.randomBytes(24).toString("base64url");
    db.db.prepare("DELETE FROM video_oauth_states WHERE expires_at < ?").run(Date.now());
    db.db.prepare("INSERT INTO video_oauth_states(state, brand_id, platform, user_id, expires_at) VALUES(?, ?, ?, ?, ?)").run(state, b.id, p, userId(r), Date.now() + 15 * 60_000);
    const url = p === "youtube" ? ytAuthUrl(appFor("youtube"), state) : ttAuthUrl(appFor("tiktok"), state, ttScopes(tiktokOf(b).mode === "direct" || r.body?.directPost === true));
    res.json({ url });
  });

  app.delete("/api/brands/:id/video-channels/:platform", async (r, res) => {
    dashboardOnly(r);
    const b = brandOr404(String(r.params.id));
    const p = platformOf(r.params.platform);
    if (p === "tiktok") {
      const t = getTokens(b.id, "tiktok");
      // TikTok's revoke ends the user's whole grant to the app, so keep it when another brand posts to the same account.
      const mine = b.videoChannels?.tiktok?.accountId;
      const shared = !!mine && db.listBrands().some((o) => o.id !== b.id && o.videoChannels?.tiktok?.accountId === mine && isConnected(o.id, "tiktok"));
      if (t && !shared) await ttRevoke(appFor("tiktok"), t.accessToken);
    }
    dropTokens(b.id, p);
    db.updateBrand(b.id, (x) => {
      const cur = x.videoChannels?.[p];
      if (cur) x.videoChannels = { ...x.videoChannels, [p]: { ...cur, enabled: false, accountId: undefined, accountName: undefined } };
    });
    db.logEvent({ brandId: b.id, action: `${p}_disconnected` });
    res.json(channelsView(b.id));
  });

  // Needs the signed-in browser that started it (state bound to the user), so nobody can be tricked into linking
  // their channel to someone else's brand. One use, 15 minutes.
  for (const p of PLATFORMS) {
    app.get(`/api/${p}/callback`, async (r, res) => {
      if (HOSTED && (r as any).principal !== "session") throw httpErr(403, "Open this from the dashboard");
      const q = (k: string) => (typeof r.query[k] === "string" ? String(r.query[k]) : "");
      const st = db.db.prepare("SELECT * FROM video_oauth_states WHERE state = ?").get(q("state")) as { brand_id: string; platform: string; user_id: string; expires_at: number } | undefined;
      db.db.prepare("DELETE FROM video_oauth_states WHERE state = ?").run(q("state"));
      if (!st || st.platform !== p || st.expires_at < Date.now() || st.user_id !== userId(r) || !db.getBrand(st.brand_id))
        return void res.status(400).type("text").send("This sign-in link has expired. Go back to Studio and press Connect again.");
      const go = (k: Record<string, string>) => res.redirect(back(st.brand_id, p, k));
      if (!q("code")) return void go({ error: (q("error_description") || q("error") || "No sign-in code came back").slice(0, 300) });
      try {
        let accountId: string;
        let accountName: string;
        if (p === "youtube") {
          const t = await ytExchangeCode(appFor("youtube"), q("code"));
          const ch = await ytChannel(t.accessToken);
          accountId = ch.id;
          accountName = ch.title;
          saveTokens(st.brand_id, "youtube", t);
        } else {
          const t = await ttExchangeCode(appFor("tiktok"), q("code"));
          const u = await ttUser(t.accessToken).catch(() => ({ openId: t.openId, name: "" }));
          accountId = t.openId || u.openId;
          accountName = u.name;
          saveTokens(st.brand_id, "tiktok", t);
        }
        db.updateBrand(st.brand_id, (x) => {
          const cur = p === "youtube" ? youtubeOf(x) : tiktokOf(x);
          x.videoChannels = { ...(x.videoChannels ?? {}), [p]: { ...cur, accountId, accountName } };
        });
        db.logEvent({ brandId: st.brand_id, action: `${p}_connected`, detail: { accountId, accountName } });
        go({ connected: "1" });
      } catch (e: any) {
        go({ error: String(e?.message ?? e).slice(0, 300) });
      }
    });
  }
}

/** YouTube numbers for the daily email: the channel's subscribers and total views, and views/likes/comments per video
 *  (youtube.readonly, 1 quota unit per call, up to 50 videos per call). */
export async function youtubeStats(brandId: string, videoIds: string[] = []): Promise<{ subscribers?: number; views?: number; videos: Record<string, { views: number; likes: number; comments: number }> }> {
  const token = await accessToken(brandId, "youtube");
  const get = async (url: string) => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`YouTube ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json() as Promise<any>;
  };
  const ch = (await get("https://www.googleapis.com/youtube/v3/channels?part=statistics&mine=true"))?.items?.[0]?.statistics ?? {};
  const videos: Record<string, { views: number; likes: number; comments: number }> = {};
  const ids = [...new Set(videoIds.filter(Boolean))].slice(0, 50);
  if (ids.length) {
    for (const v of (await get(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${ids.map(encodeURIComponent).join(",")}`))?.items ?? []) {
      videos[v.id] = { views: Number(v.statistics?.viewCount) || 0, likes: Number(v.statistics?.likeCount) || 0, comments: Number(v.statistics?.commentCount) || 0 };
    }
  }
  return { subscribers: ch.hiddenSubscriberCount ? undefined : Number(ch.subscriberCount) || 0, views: Number(ch.viewCount) || 0, videos };
}
