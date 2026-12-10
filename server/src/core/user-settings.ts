// Personal settings for each login on a hosted Studio: their own Claude token and keys, which AI to use, and their
// voice and music defaults. Anything a person leaves empty falls back to the company value (Settings → company tabs).
//
// Secrets are sealed with the vault (AES-256-GCM), never returned (only whether one is set and its last 4 characters),
// and never written to a log. Error messages name the setting, never its value.
//
// Which person's values apply:
//  - a request: the signed-in person (db.currentUser())
//  - a background job working on one brand: that brand's owner, via asBrandOwner(brandId, fn)
//  - shared jobs (agent team, outreach, mailbox, reports): nobody, so the company values. db.companyView() forces that.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Express, Request } from "express";
import * as db from "../db.ts";
import { seal, unseal } from "../vault.ts";
import { llmAvailable } from "../llm.ts";
import { jobNote } from "./jobs.ts";

db.db.exec(`CREATE TABLE IF NOT EXISTS user_settings (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT, PRIMARY KEY (user_id, key))`);

export const SECRET_KEYS = ["claudeOauthToken", "anthropicApiKey", "apifyToken", "pexelsApiKey", "pixabayApiKey", "etsyApiKey"] as const;
export const PLAIN_KEYS = ["llmProvider", "anthropicModel", "voice", "autoVoiceover", "autoMusic", "musicVolume", "defaultMusicMood"] as const;
type SecretKey = (typeof SECRET_KEYS)[number];
type PlainKey = (typeof PLAIN_KEYS)[number];
const isSecret = (k: string): k is SecretKey => (SECRET_KEYS as readonly string[]).includes(k);
const isPlain = (k: string): k is PlainKey => (PLAIN_KEYS as readonly string[]).includes(k);

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const actingFor = new AsyncLocalStorage<string>();
/** Whose personal values apply right now, if anyone's. */
export const actingUserId = (): string | undefined => actingFor.getStore() ?? db.currentUser()?.id;

/** The brand's owner: brands made before accounts existed belong to the Studio's owner. */
function ownerOf(brandId: string): string | undefined {
  const r = db.db.prepare("SELECT data FROM brands WHERE id = ?").get(brandId) as { data: string } | undefined;
  if (!r) return undefined;
  return (JSON.parse(r.data).ownerId as string | undefined) ?? db.getSetting("ownerUserId") ?? undefined;
}
/** Runs fn with the brand owner's personal token and defaults (a brand's background job). */
export function asBrandOwner<T>(brandId: string | undefined, fn: () => T): T {
  const owner = brandId ? ownerOf(brandId) : undefined;
  return owner ? actingFor.run(owner, fn) : fn();
}

/** Whether a brand's background job can write with Claude: its owner's token or key, else the company's. When neither
 *  exists the running job's Health row says so (a note, not an error), so a skipped or template-only run is never silent. */
export function claudeReady(brandId: string, available: () => boolean = llmAvailable): boolean {
  if (asBrandOwner(brandId, available)) return true;
  const r = db.db.prepare("SELECT data FROM brands WHERE id = ?").get(brandId) as { data: string } | undefined;
  jobNote(`${r ? JSON.parse(r.data).name : brandId}: no Claude token or API key for its owner or the company`);
  return false;
}

let read: ReturnType<typeof db.db.prepare> | undefined; // prepared once: settings are read very often
function readRaw(userId: string, key: string): string | undefined {
  const r = (read ??= db.db.prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = ?")).get(userId, key) as { value: string } | undefined;
  return r?.value;
}
/** One personal value, opened when it is a secret. A secret sealed with an older server key reads as not set. */
export function userValue(userId: string, key: string): string | undefined {
  const raw = readRaw(userId, key);
  if (raw === undefined) return undefined;
  if (!isSecret(key)) return raw;
  try {
    return unseal(raw);
  } catch {
    return undefined;
  }
}
// The owner has one Claude token (and one API key) for everything: Outreach, the agent team, their brands and the status
// test. Saved as theirs, it is the company's (owner, 10 Dec 2026: "there are no different claude session token").
const SHARED = ["claudeOauthToken", "anthropicApiKey"] as const;
const isShared = (userId: string, k: string) => (SHARED as readonly string[]).includes(k) && userId === db.getSetting("ownerUserId");
/** Once: a token the owner saved as their own before this moves to the company setting, and their own copy goes. The value isn't logged. */
export function moveOwnerTokens(copy = true) {
  const owner = db.getSetting("ownerUserId");
  if (!owner) return;
  for (const k of SHARED) {
    const v = copy ? userValue(owner, k) : undefined; // after the company value was just saved, the old copy only goes
    if (v) db.setSetting(k, v);
    if (readRaw(owner, k) !== undefined) db.db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key = ?").run(owner, k);
  }
}
moveOwnerTokens();
db.setUserValueResolver((key) => {
  if (!isSecret(key) && !isPlain(key)) return undefined;
  const u = actingUserId();
  return u ? userValue(u, key) : undefined;
});

export interface SecretView {
  set: boolean;
  last4?: string;
}
export type UserSettingsView = Record<SecretKey, SecretView> & Partial<Record<PlainKey, string>>;
/** What the settings page shows: for a secret, only whether it is set and its last 4 characters. */
export function viewFor(userId: string): UserSettingsView {
  const out: Record<string, unknown> = {};
  for (const k of SECRET_KEYS) {
    const v = isShared(userId, k) ? db.getSetting(k) || undefined : userValue(userId, k);
    out[k] = v ? { set: true, last4: v.slice(-4) } : { set: false };
  }
  for (const k of PLAIN_KEYS) {
    const v = readRaw(userId, k);
    if (v !== undefined) out[k] = v;
  }
  return out as UserSettingsView;
}

const TOKEN = /^sk-ant-oat\d*-[A-Za-z0-9_-]{20,}$/;
const MODEL = /^claude-[a-z0-9.-]{3,60}$/;
/** Saves the fields present in the patch. An empty string clears a value, so the company value applies again. */
export function updateFor(userId: string, patch: Record<string, unknown>): UserSettingsView {
  const writes: [string, string | undefined][] = [];
  for (const [k, raw] of Object.entries(patch ?? {})) {
    if (isSecret(k)) {
      if (typeof raw !== "string") throw httpErr(400, `${k} must be text`);
      const v = k === "claudeOauthToken" ? raw.replace(/\s+/g, "") : raw.trim(); // terminals wrap the long token across lines
      if (v && k === "claudeOauthToken" && !TOKEN.test(v)) throw httpErr(400, "That doesn't look like a Claude Code token (it starts with sk-ant-oat01-). Run `claude setup-token` to get one.");
      if (v.length > 4000) throw httpErr(400, `${k} is too long`);
      if (isShared(userId, k)) {
        db.setSetting(k, v); // the company's: one token for everything
        writes.push([k, undefined]);
      } else writes.push([k, v ? seal(v) : undefined]);
    } else if (isPlain(k)) {
      let v = raw === null ? "" : String(raw).trim();
      if (k === "llmProvider" && v && !["auto", "api", "subscription"].includes(v)) throw httpErr(400, "llmProvider must be auto, api or subscription");
      if (k === "llmProvider" && v === "auto") v = "";
      if (k === "anthropicModel" && v && !MODEL.test(v)) throw httpErr(400, "That isn't a Claude model name");
      if ((k === "autoVoiceover" || k === "autoMusic") && v && !["true", "false"].includes(v)) throw httpErr(400, `${k} must be true or false`);
      if (k === "musicVolume" && v) {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 1) throw httpErr(400, "musicVolume must be a number between 0 and 1");
        v = String(Math.round(n * 100) / 100);
      }
      if ((k === "voice" || k === "defaultMusicMood") && v.length > 60) throw httpErr(400, `${k} is too long`);
      writes.push([k, v || undefined]);
    } else {
      throw httpErr(400, `${k} isn't a personal setting`);
    }
  }
  const put = db.db.prepare("INSERT INTO user_settings(user_id, key, value, updated_at) VALUES(?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at");
  const del = db.db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key = ?");
  const at = new Date().toISOString();
  for (const [k, v] of writes) v === undefined ? del.run(userId, k) : put.run(userId, k, v, at);
  return viewFor(userId);
}

/** GET/PATCH /api/me/settings: a signed-in person's own settings. Changing them needs the dashboard, not an API token. */
export function registerUserSettingsRoutes(app: Express) {
  const me = (req: Request): string => {
    const id = ((req as any).user as db.ScopeUser | undefined)?.id;
    if (!id) throw httpErr(404, "Personal settings are for signed-in accounts on a hosted Studio");
    return id;
  };
  app.get("/api/me/settings", (req, res) => res.json(viewFor(me(req))));
  app.patch("/api/me/settings", (req, res) => {
    const id = me(req);
    if ((req as any).principal !== "session") throw httpErr(403, "Sign in to the dashboard to do this");
    res.json(updateFor(id, req.body ?? {}));
  });
}
