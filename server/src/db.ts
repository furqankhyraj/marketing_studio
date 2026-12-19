// SQLite storage (Node 24 built-in node:sqlite). Each entity is stored as a JSON document (TEXT)
// plus a few indexed columns used for filtering. Secrets (tokens, API keys) live in separate columns
// / keys and are never part of the returned documents.
import { DatabaseSync } from "node:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { DB_PATH, DEFAULT_MODEL, IG_REDIRECT_URI } from "./config.ts";
import { capHashtags } from "./hashtags.ts";
import { seal, unseal } from "./vault.ts";
import type { Brand, Asset, Audit, Post, Automation, CommentLog, Settings, PostEvent } from "../../shared/types.ts";

export const db = new DatabaseSync(DB_PATH);
db.exec(`
PRAGMA busy_timeout = 5000; -- during a deploy the old and new container share this file: wait for the lock, don't fail
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS brands (id TEXT PRIMARY KEY, data TEXT NOT NULL, ig_token TEXT, ig_token_expires TEXT, ig_username TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT);
CREATE TABLE IF NOT EXISTS audits (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT);
CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, status TEXT, type TEXT, scheduled_at TEXT, data TEXT NOT NULL, created_at TEXT);
CREATE TABLE IF NOT EXISTS automations (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT);
CREATE TABLE IF NOT EXISTS comment_log (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, ig_comment_id TEXT UNIQUE, data TEXT NOT NULL, created_at TEXT);
CREATE TABLE IF NOT EXISTS post_events (id TEXT PRIMARY KEY, post_id TEXT, brand_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS idx_events_post ON post_events(post_id);
CREATE INDEX IF NOT EXISTS idx_events_brand ON post_events(brand_id, at);
CREATE INDEX IF NOT EXISTS idx_assets_brand ON assets(brand_id);
CREATE INDEX IF NOT EXISTS idx_posts_brand ON posts(brand_id);
CREATE INDEX IF NOT EXISTS idx_posts_sched ON posts(scheduled_at);
CREATE INDEX IF NOT EXISTS idx_comments_brand ON comment_log(brand_id);
`);

// ---------- who is asking (accounts on a hosted Studio; see accounts.ts) ----------
// A request runs inside userStore.run(user). Everything below then behaves as if other users' brands, and all
// that belongs to them, did not exist. Outside a request (schedulers, the render queue, a local Studio) there is
// no user and nothing is hidden.
export interface ScopeUser {
  id: string;
  role: "owner" | "member";
}
export const userStore = new AsyncLocalStorage<ScopeUser>();
export const currentUser = () => userStore.getStore();
const brandOwners = new Map<string, string | null>(); // brand id → owner user id (null = no such brand)
function ownerOfBrand(brandId: string): string | null {
  if (!brandOwners.has(brandId)) {
    const r = db.prepare("SELECT data FROM brands WHERE id = ?").get(brandId) as Record<string, any> | undefined;
    // brands from before accounts existed belong to the Studio's owner
    brandOwners.set(brandId, r ? (JSON.parse(r.data).ownerId ?? getSetting("ownerUserId") ?? null) : null);
  }
  return brandOwners.get(brandId) ?? null;
}
/** May this user (default: the one making the current request) see the brand? Always true when there is no user. */
export function canSeeBrand(brandId: string | undefined | null, u: ScopeUser | undefined = currentUser()): boolean {
  if (!u) return true;
  if (!brandId) return false;
  return ownerOfBrand(brandId) === u.id;
}
const denied = () => Object.assign(new Error("Not found"), { status: 404 });
const mine = <T extends { brandId: string }>(x: T | undefined): T | undefined => (x && canSeeBrand(x.brandId) ? x : undefined);

type Row = Record<string, any>;
const parse = <T>(r: Row | undefined): T | undefined => (r ? (JSON.parse(r.data) as T) : undefined);
const parseAll = <T>(rows: Row[]): T[] => rows.map((r) => JSON.parse(r.data) as T);

// ---------- settings ----------
/** Settings plus server-side extras (voice / stock). Secrets are only exposed as *Set booleans. */
export interface ServerSettings extends Settings {
  cloudUrl?: string;            // PC side of the split setup: the hosted Studio this machine renders for
  cloudWorkerTokenSet?: boolean;
  voice: string;
  autoVoiceover: boolean;
  pexelsApiKeySet: boolean;
  pixabayApiKeySet: boolean;
  geminiApiKeySet?: boolean;
}

let readSetting: ReturnType<typeof db.prepare> | undefined; // prepared once: settings are read very often
// the company's Claude token and API key are kept sealed (vault.ts): see settingValue()
const SEALED = "sealed:";
const SEALED_SETTINGS = new Set(["claudeOauthToken", "anthropicApiKey"]);
/** The value as stored: a sealed key stays sealed. Only this file and sealCompanySecrets need it. */
function rawSetting(key: string): string | undefined {
  const r = (readSetting ??= db.prepare("SELECT value FROM settings WHERE key = ?")).get(key) as Row | undefined;
  return r?.value ?? undefined;
}
/** A setting's value. The company's Claude token and API key are stored sealed and come back opened, so every reader
 *  gets the real value without knowing they are encrypted. */
export function getSetting(key: string): string | undefined {
  if (SEALED_SETTINGS.has(key)) return settingValue(key);
  if (!memo) return rawSetting(key);
  if (!memo.has(key)) memo.set(key, rawSetting(key));
  return memo.get(key);
}
let memo: Map<string, string | undefined> | undefined;
/** For work that asks the same setting once per lead: each is read from the database once while `fn` runs. `fn` must not be async. */
export function reading<T>(fn: () => T): T {
  if (memo) return fn();
  memo = new Map();
  try {
    return fn();
  } finally {
    memo = undefined;
  }
}
export function setSetting(key: string, value: string | undefined | null) {
  if (key === "timezone") tz = undefined;
  memo?.delete(key);
  if (value === undefined || value === null || value === "") db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  else {
    if (SEALED_SETTINGS.has(key) && !value.startsWith(SEALED)) value = SEALED + seal(value);
    db.prepare("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }
}
// ---------- the company's Claude token and API key: encrypted in the database (vault.ts), opened only when used ----------
const unreadable = new Set<string>();
/** A setting that may be sealed. One that can't be opened (the server key changed) reads as not set, with one warning
 *  that names the setting and never its value. */
function settingValue(key: string): string | undefined {
  const raw = rawSetting(key);
  if (!raw || !raw.startsWith(SEALED)) return raw;
  try {
    return unseal(raw.slice(SEALED.length));
  } catch {
    if (!unreadable.has(key)) console.warn(`[settings] the company ${key} can't be opened with this server's key: enter it again in Settings`);
    unreadable.add(key);
    return undefined;
  }
}
/** Seals company keys still stored as plain text (from before they were encrypted). The value itself doesn't change. */
export function sealCompanySecrets(): string[] {
  const done: string[] = [];
  for (const k of SEALED_SETTINGS) {
    const raw = rawSetting(k);
    if (!raw || raw.startsWith(SEALED)) continue;
    setSetting(k, raw);
    if (settingValue(k) !== raw) {
      db.prepare("UPDATE settings SET value = ? WHERE key = ?").run(raw, k); // couldn't read it back: leave it as it was
      continue;
    }
    done.push(k);
  }
  return done;
}
// ---------- per-user values ----------
// A signed-in person can keep their own Claude token, keys and defaults (core/user-settings.ts fills in this resolver).
// While a request or a brand's job runs for that person, their value wins; without one, the company value below is used.
type UserValue = (key: string) => string | undefined;
let userValue: UserValue = () => undefined;
export const setUserValueResolver = (fn: UserValue) => void (userValue = fn);
const companyStore = new AsyncLocalStorage<boolean>();
/** Reads inside fn (and anything it awaits) see only the company's own values: shared jobs such as the agent team, and
 *  the company settings page. */
export const companyView = <T>(fn: () => T): T => companyStore.run(true, fn);
const mineOr = (key: string): string | undefined => (companyStore.getStore() ? undefined : userValue(key)) || getSetting(key) || undefined;
/** The Studio owner's Claude token or API key, kept sealed with their settings, is the company's too: one token for everything
 *  (owner, 10 Dec 2026). Set by core/user-settings.ts. */
let ownerValue: UserValue = () => undefined;
export const setOwnerValueResolver = (fn: UserValue) => void (ownerValue = fn);
const sharedOr = (key: string): string | undefined => (companyStore.getStore() ? undefined : userValue(key)) || ownerValue(key) || getSetting(key) || undefined;

export function anthropicKey(): string | undefined {
  return sharedOr("anthropicApiKey") || process.env.ANTHROPIC_API_KEY || undefined;
}
// On a render worker: the Google AI Studio key the hosted Studio sent with the job being rendered. Kept in memory only.
let jobGeminiKey: string | undefined;
export const setJobGeminiKey = (key?: string) => void (jobGeminiKey = key || undefined);
export const secrets = {
  igAppSecret: () => getSetting("igAppSecret") || process.env.IG_APP_SECRET || undefined,
  fbAppSecret: () => getSetting("fbAppSecret") || process.env.FB_APP_SECRET || undefined,
  pexels: () => mineOr("pexelsApiKey") || process.env.PEXELS_API_KEY || undefined,
  pixabay: () => mineOr("pixabayApiKey") || process.env.PIXABAY_API_KEY || undefined,
  gemini: () => jobGeminiKey || mineOr("geminiApiKey") || process.env.GEMINI_API_KEY || undefined, // Google AI Studio key: the only voice-over
  etsy: () => mineOr("etsyApiKey") || process.env.ETSY_API_KEY || undefined,
  apify: () => sharedOr("apifyToken") || process.env.APIFY_TOKEN || undefined, // personal, else the owner's (background jobs, company pages)
  claudeOauth: () => sharedOr("claudeOauthToken") || process.env.CLAUDE_CODE_OAUTH_TOKEN || undefined, // `claude setup-token` (Claude Pro/Max subscription)
};
/** The owner's time zone. Read often (every date Studio works out), so it is kept until the setting changes. */
let tz: string | undefined;
export const timezone = (): string => (tz ??= getSetting("timezone") || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
export function getSettings(): ServerSettings {
  return {
    anthropicApiKeySet: !!anthropicKey(),
    claudeSubscriptionSet: !!secrets.claudeOauth(),
    apifyTokenSet: !!secrets.apify(),
    llmProvider: (["api", "subscription"].includes(mineOr("llmProvider") ?? "") ? mineOr("llmProvider") : "auto") as "auto" | "api" | "subscription",
    anthropicModel: mineOr("anthropicModel") || DEFAULT_MODEL,
    igAppId: getSetting("igAppId") || process.env.IG_APP_ID || undefined,
    igAppSecretSet: !!secrets.igAppSecret(),
    fbAppId: getSetting("fbAppId") || process.env.FB_APP_ID || undefined,
    fbAppSecretSet: !!secrets.fbAppSecret(),
    fbConfigId: getSetting("fbConfigId") || process.env.FB_CONFIG_ID || undefined,
    igRedirectUri: IG_REDIRECT_URI,
    publicBaseUrl: getSetting("publicBaseUrl") || undefined,
    timezone: timezone(),
    autoPublish: getSetting("autoPublish") !== "false",
    voice: (mineOr("voice") ?? "").startsWith("gemini:") ? mineOr("voice")! : "gemini:Algenib",
    autoVoiceover: mineOr("autoVoiceover") !== "false",
    autoMusic: mineOr("autoMusic") !== "false",
    musicVolume: (() => {
      const v = Number(mineOr("musicVolume"));
      return mineOr("musicVolume") !== undefined && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.3;
    })(),
    defaultMusicMood: mineOr("defaultMusicMood") || undefined,
    ...(() => {
      const num = (k: string, d: number, lo: number, hi: number) => {
        const v = Number(getSetting(k));
        return getSetting(k) !== undefined && getSetting(k) !== "" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d;
      };
      return { musicTakes: num("musicTakes", 12, 1, 60), soundNoRepeat: num("soundNoRepeat", 15, 0, 200), sfxPacks: num("sfxPacks", 12, 1, 60), sfxTransitions: num("sfxTransitions", 2, 0, 20) };
    })(),
    pexelsApiKeySet: !!secrets.pexels(),
    pixabayApiKeySet: !!secrets.pixabay(),
    geminiApiKeySet: !!secrets.gemini(),
    etsyApiKeySet: !!secrets.etsy(),
    cloudUrl: process.env.CLOUD_URL || getSetting("cloudUrl") || undefined,
    cloudWorkerTokenSet: !!(process.env.CLOUD_WORKER_TOKEN || getSetting("cloudWorkerToken")),
  };
}

// ---------- brands ----------
export function listBrands(): Brand[] {
  const all = parseAll<Brand>(db.prepare("SELECT data FROM brands ORDER BY created_at").all() as Row[]);
  return currentUser() ? all.filter((b) => canSeeBrand(b.id)) : all;
}
export function getBrand(id: string): Brand | undefined {
  if (!canSeeBrand(id)) return undefined;
  return parse<Brand>(db.prepare("SELECT data FROM brands WHERE id = ?").get(id) as Row | undefined);
}
export function saveBrand(b: Brand): Brand {
  const u = currentUser();
  if (u) {
    const exists = !!db.prepare("SELECT 1 FROM brands WHERE id = ?").get(b.id);
    if (exists && !canSeeBrand(b.id)) throw denied();
    if (!exists) b.ownerId = u.id; // a new brand belongs to whoever made it
  }
  brandOwners.delete(b.id);
  db.prepare("INSERT INTO brands(id, data, created_at) VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").run(
    b.id,
    JSON.stringify(b),
    b.createdAt,
  );
  return b;
}
export function updateBrand(id: string, fn: (b: Brand) => void): Brand | undefined {
  const b = getBrand(id);
  if (!b) return undefined;
  fn(b);
  b.updatedAt = new Date().toISOString();
  return saveBrand(b);
}
export function deleteBrand(id: string) {
  if (!canSeeBrand(id)) throw denied();
  for (const t of ["company_tasks", "company_docs"]) try { db.prepare(`DELETE FROM ${t} WHERE brand_id = ?`).run(id); } catch { /* table not created yet */ }
  brandOwners.delete(id);
  for (const t of ["assets", "audits", "posts", "automations", "comment_log"]) db.prepare(`DELETE FROM ${t} WHERE brand_id = ?`).run(id);
  for (const t of ["pins", "etsy_listings", "linkedin_accounts", "linkedin_settings", "linkedin_drafts", "linkedin_notes", "linkedin_runs", "wa_accounts", "wa_contacts", "wa_messages"]) try { db.prepare(`DELETE FROM ${t} WHERE brand_id IN (?, ?)`).run(id, `${id}:page`); } catch { /* table not created yet */ }
  db.prepare("DELETE FROM brands WHERE id = ?").run(id);
}
export interface IgCreds {
  token: string;
  expires?: string;
  username?: string;
}
export function getIgCreds(brandId: string): IgCreds | undefined {
  if (!canSeeBrand(brandId)) return undefined;
  const r = db.prepare("SELECT ig_token, ig_token_expires, ig_username FROM brands WHERE id = ?").get(brandId) as Row | undefined;
  if (!r?.ig_token) return undefined;
  return { token: r.ig_token, expires: r.ig_token_expires ?? undefined, username: r.ig_username ?? undefined };
}
export function setIgCreds(brandId: string, c: IgCreds | null) {
  if (!canSeeBrand(brandId)) throw denied();
  db.prepare("UPDATE brands SET ig_token = ?, ig_token_expires = ?, ig_username = ? WHERE id = ?").run(
    c?.token ?? null,
    c?.expires ?? null,
    c?.username ?? null,
    brandId,
  );
}

// ---------- assets ----------
export function listAssets(brandId: string): Asset[] {
  if (!canSeeBrand(brandId)) return [];
  return parseAll<Asset>(db.prepare("SELECT data FROM assets WHERE brand_id = ? ORDER BY created_at").all(brandId) as Row[]);
}
export function getAsset(id: string): Asset | undefined {
  return mine(parse<Asset>(db.prepare("SELECT data FROM assets WHERE id = ?").get(id) as Row | undefined));
}
export function saveAsset(a: Asset): Asset {
  if (!canSeeBrand(a.brandId)) throw denied();
  db.prepare("INSERT OR REPLACE INTO assets(id, brand_id, data, created_at) VALUES(?, ?, ?, ?)").run(a.id, a.brandId, JSON.stringify(a), a.createdAt);
  return a;
}
export function deleteAssetRow(id: string) {
  db.prepare("DELETE FROM assets WHERE id = ?").run(id);
}

// ---------- audits ----------
export function listAudits(brandId: string): Audit[] {
  if (!canSeeBrand(brandId)) return [];
  return parseAll<Audit>(db.prepare("SELECT data FROM audits WHERE brand_id = ? ORDER BY created_at DESC").all(brandId) as Row[]);
}
export function saveAudit(a: Audit): Audit {
  if (!canSeeBrand(a.brandId)) throw denied();
  db.prepare("INSERT OR REPLACE INTO audits(id, brand_id, data, created_at) VALUES(?, ?, ?, ?)").run(a.id, a.brandId, JSON.stringify(a), a.createdAt);
  return a;
}

// ---------- posts ----------
/** Posts, oldest first. Chapters of long videos (Post.chapterOf) are left out unless includeChapters: they belong to their video. */
export function listPosts(f: { brandId?: string; status?: string; type?: string; includeChapters?: boolean } = {}): Post[] {
  const where: string[] = [];
  const args: string[] = [];
  if (f.brandId) {
    where.push("brand_id = ?");
    args.push(f.brandId);
  }
  if (f.status) {
    where.push("status = ?");
    args.push(f.status);
  }
  if (f.type) {
    where.push("type = ?");
    args.push(f.type);
  }
  if (f.brandId && !canSeeBrand(f.brandId)) return [];
  const sql = `SELECT data FROM posts ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY COALESCE(scheduled_at, created_at)`;
  const rows = parseAll<Post>(db.prepare(sql).all(...args) as Row[]);
  const all = f.includeChapters ? rows : rows.filter((p) => !p.chapterOf);
  return currentUser() ? all.filter((p) => canSeeBrand(p.brandId)) : all;
}
export function getPost(id: string): Post | undefined {
  return mine(parse<Post>(db.prepare("SELECT data FROM posts WHERE id = ?").get(id) as Row | undefined));
}
export function savePost(p: Post): Post {
  if (!canSeeBrand(p.brandId)) throw denied();
  if (Array.isArray(p.hashtags)) p.hashtags = capHashtags(p.hashtags); // Instagram: max 5 hashtags
  db.prepare("INSERT OR REPLACE INTO posts(id, brand_id, status, type, scheduled_at, data, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)").run(
    p.id,
    p.brandId,
    p.status,
    p.type,
    p.scheduledAt ?? null,
    JSON.stringify(p),
    p.createdAt,
  );
  return p;
}
/** Read-modify-write a post (always starts from the latest DB state). Status / schedule changes are written to the action history. */
export function updatePost(id: string, fn: (p: any) => void): Post | undefined {
  const p = getPost(id);
  if (!p) return undefined;
  const before = { status: p.status, scheduledAt: p.scheduledAt };
  fn(p);
  p.updatedAt = new Date().toISOString();
  const saved = savePost(p);
  if (before.status !== p.status) logEvent({ postId: p.id, brandId: p.brandId, action: "status", detail: { from: before.status, to: p.status } });
  if (before.scheduledAt !== p.scheduledAt && p.status !== "rendering") logEvent({ postId: p.id, brandId: p.brandId, action: "rescheduled", detail: { from: before.scheduledAt ?? null, to: p.scheduledAt ?? null } });
  return saved;
}
export function deletePostRow(id: string) {
  if (currentUser() && !getPost(id)) return; // not theirs: nothing to delete
  db.prepare("DELETE FROM posts WHERE id = ?").run(id);
}

// ---------- action history ----------
// The actor is set per HTTP request (x-actor header, see index.ts); background workers run as "system".
export const actorStore = new AsyncLocalStorage<string>();
export const currentActor = () => actorStore.getStore() ?? "system";
export function logEvent(e: { postId?: string; brandId: string; action: string; detail?: Record<string, unknown>; actor?: string }): PostEvent {
  const ev: PostEvent = { id: randomBytes(8).toString("base64url"), postId: e.postId, brandId: e.brandId, at: new Date().toISOString(), actor: e.actor ?? currentActor(), action: e.action, detail: e.detail };
  db.prepare("INSERT INTO post_events(id, post_id, brand_id, at, actor, action, detail) VALUES(?, ?, ?, ?, ?, ?, ?)").run(ev.id, ev.postId ?? null, ev.brandId, ev.at, ev.actor, ev.action, ev.detail ? JSON.stringify(ev.detail) : null);
  return ev;
}
const rowToEvent = (r: Row): PostEvent => ({ id: r.id, postId: r.post_id ?? undefined, brandId: r.brand_id, at: r.at, actor: r.actor, action: r.action, detail: r.detail ? JSON.parse(r.detail) : undefined });
export function listPostEvents(postId: string): PostEvent[] {
  if (currentUser() && !getPost(postId)) return [];
  return (db.prepare("SELECT * FROM post_events WHERE post_id = ? ORDER BY at DESC LIMIT 200").all(postId) as Row[]).map(rowToEvent);
}
export function listBrandEvents(brandId: string, limit = 100): PostEvent[] {
  if (!canSeeBrand(brandId)) return [];
  return (db.prepare("SELECT * FROM post_events WHERE brand_id = ? ORDER BY at DESC LIMIT ?").all(brandId, limit) as Row[]).map(rowToEvent);
}

// ---------- automations ----------
export function listAutomations(brandId?: string): Automation[] {
  const rows = brandId
    ? db.prepare("SELECT data FROM automations WHERE brand_id = ? ORDER BY created_at").all(brandId)
    : db.prepare("SELECT data FROM automations ORDER BY created_at").all();
  const all = parseAll<Automation>(rows as Row[]);
  return currentUser() ? all.filter((a) => canSeeBrand(a.brandId)) : all;
}
export function getAutomation(id: string): Automation | undefined {
  return mine(parse<Automation>(db.prepare("SELECT data FROM automations WHERE id = ?").get(id) as Row | undefined));
}
export function saveAutomation(a: Automation): Automation {
  if (!canSeeBrand(a.brandId)) throw denied();
  db.prepare("INSERT OR REPLACE INTO automations(id, brand_id, data, created_at) VALUES(?, ?, ?, ?)").run(a.id, a.brandId, JSON.stringify(a), a.createdAt);
  return a;
}
export function deleteAutomationRow(id: string) {
  db.prepare("DELETE FROM automations WHERE id = ?").run(id);
}

// ---------- comment log ----------
export function listComments(brandId: string): CommentLog[] {
  if (!canSeeBrand(brandId)) return [];
  return parseAll<CommentLog>(
    db.prepare("SELECT data FROM comment_log WHERE brand_id = ? ORDER BY created_at DESC LIMIT 500").all(brandId) as Row[],
  );
}
export function hasComment(igCommentId: string): boolean {
  return !!db.prepare("SELECT 1 FROM comment_log WHERE ig_comment_id = ?").get(igCommentId);
}
export function saveComment(c: CommentLog): CommentLog {
  db.prepare("INSERT OR REPLACE INTO comment_log(id, brand_id, ig_comment_id, data, created_at) VALUES(?, ?, ?, ?, ?)").run(
    c.id,
    c.brandId,
    c.igCommentId,
    JSON.stringify(c),
    c.createdAt,
  );
  return c;
}

/**
 * Run something outside the current user's scope. Shared background queues (renders, clip jobs, pin images) are
 * often kicked by a request; without this they would keep that one user's scope and skip everyone else's work.
 */
export const outsideUser = <T>(fn: () => T): T => userStore.exit(fn);
