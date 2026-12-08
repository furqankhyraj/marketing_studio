// Accounts for a hosted Studio: every person signs in as themself and only ever sees their own brands and
// everything that hangs off them (posts, assets, automations, Instagram connection, research, pins, chats).
//
// Two layers keep users apart:
//   1. the data layer (db.ts) hides brands the current user does not own, so their posts, assets… do not exist for them
//   2. ownershipGuard() checks every id in the URL, query and body before a handler runs
// Roles: "owner" runs the server (users, server settings, storage); "member" has a private workspace. An owner does
// not see members' data through the app either.
import crypto from "node:crypto";
import type { Express, NextFunction, Request, Response } from "express";
import { nanoid } from "nanoid";
import { db, canSeeBrand, getSetting, setSetting, type ScopeUser } from "./db.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, pass TEXT NOT NULL, session_ver INTEGER NOT NULL DEFAULT 1, disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT, last_login_at TEXT);
CREATE TABLE IF NOT EXISTS api_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created_at TEXT, last_used_at TEXT);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);
`);

export interface User {
  id: string;
  login: string; // what they type to sign in (an email address or a short name), stored lower-case
  name: string;
  role: "owner" | "member";
  disabled: boolean;
  sessionVer: number;
  createdAt?: string;
  lastLoginAt?: string;
}
type Row = Record<string, any>;
const toUser = (r: Row | undefined): User | undefined =>
  r ? { id: r.id, login: r.login, name: r.name, role: r.role === "owner" ? "owner" : "member", disabled: !!r.disabled, sessionVer: Number(r.session_ver) || 1, createdAt: r.created_at ?? undefined, lastLoginAt: r.last_login_at ?? undefined } : undefined;
export const publicUser = (u: User) => ({ id: u.id, login: u.login, name: u.name, role: u.role, disabled: u.disabled, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt });
export const scopeOf = (u: User): ScopeUser => ({ id: u.id, role: u.role });

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const now = () => new Date().toISOString();
const normLogin = (s: unknown) => String(s ?? "").trim().toLowerCase().slice(0, 120);

// ---- passwords: scrypt with a per-user salt
const SCRYPT = { N: 16384, r: 8, p: 1 };
export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString("base64url")}$${crypto.scryptSync(pw, salt, 32, SCRYPT).toString("base64url")}`;
}
function verifyPassword(pw: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = crypto.scryptSync(pw, Buffer.from(salt, "base64url"), want.length, SCRYPT);
  return crypto.timingSafeEqual(want, got);
}
// spent on unknown logins too, so a wrong name and a wrong password take the same time
const DUMMY = hashPassword(crypto.randomBytes(12).toString("hex"));
export function checkPasswordRules(pw: unknown): string {
  const s = typeof pw === "string" ? pw : "";
  if (s.length < 10) throw httpErr(400, "The password needs at least 10 characters");
  if (s.length > 200) throw httpErr(400, "The password is too long");
  return s;
}

// ---- users
export const getUser = (id: string) => toUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id) as Row | undefined);
export const getUserByLogin = (login: string) => toUser(db.prepare("SELECT * FROM users WHERE login = ?").get(normLogin(login)) as Row | undefined);
export const listUsers = () => (db.prepare("SELECT * FROM users ORDER BY created_at").all() as Row[]).map((r) => toUser(r)!);
export const userCount = () => Number((db.prepare("SELECT count(*) AS c FROM users").get() as Row).c);

export function createUser(input: { login: unknown; name?: unknown; password: unknown; role?: "owner" | "member" }): User {
  const login = normLogin(input.login);
  if (!/^[a-z0-9._%+@-]{3,120}$/.test(login)) throw httpErr(400, "Sign-in name: 3+ characters, letters, digits and . _ - @ only");
  if (getUserByLogin(login)) throw httpErr(409, "That sign-in name is already taken");
  const id = nanoid(12);
  const name = String(input.name ?? "").trim().slice(0, 80) || login;
  db.prepare("INSERT INTO users(id, login, name, role, pass, created_at) VALUES(?, ?, ?, ?, ?, ?)").run(id, login, name, input.role === "owner" ? "owner" : "member", hashPassword(checkPasswordRules(input.password)), now());
  return getUser(id)!;
}
/** Changing a password signs that user out everywhere. */
export function setPassword(userId: string, pw: unknown) {
  db.prepare("UPDATE users SET pass = ?, session_ver = session_ver + 1 WHERE id = ?").run(hashPassword(checkPasswordRules(pw)), userId);
}
export function setDisabled(userId: string, disabled: boolean) {
  db.prepare("UPDATE users SET disabled = ?, session_ver = session_ver + 1 WHERE id = ?").run(disabled ? 1 : 0, userId);
}

/** Check a sign-in name and password. Returns the user, or undefined. */
export function verifyLogin(login: unknown, password: unknown): User | undefined {
  const r = db.prepare("SELECT * FROM users WHERE login = ?").get(normLogin(login)) as Row | undefined;
  const pw = typeof password === "string" ? password : "";
  const ok = verifyPassword(pw, r?.pass ?? DUMMY);
  if (!r || !ok || r.disabled) return undefined;
  db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(now(), r.id);
  return toUser(r);
}

/**
 * First start of a hosted Studio: the owner account is created from STUDIO_OWNER_LOGIN (default "owner") and
 * STUDIO_PASSWORD. After that the password lives (hashed) in the database and is changed in the app.
 * STUDIO_RESET_OWNER_PASSWORD=1 sets it back to STUDIO_PASSWORD once, for a locked-out owner.
 */
export function ensureOwner(envPassword: string): User {
  let owner = listUsers().find((u) => u.role === "owner");
  if (!owner) {
    owner = createUser({ login: process.env.STUDIO_OWNER_LOGIN || "owner", name: "Owner", password: envPassword, role: "owner" });
    console.log(`[accounts] owner account created: sign in as "${owner.login}"`);
  } else if (/^(1|true|yes)$/i.test(process.env.STUDIO_RESET_OWNER_PASSWORD ?? "")) {
    setPassword(owner.id, envPassword);
    setDisabled(owner.id, false);
    console.log(`[accounts] owner password reset from STUDIO_PASSWORD: remove STUDIO_RESET_OWNER_PASSWORD now`);
  }
  // brands made before accounts existed belong to the owner
  if (getSetting("ownerUserId") !== owner.id) setSetting("ownerUserId", owner.id);
  return owner;
}

// ---- personal API tokens (for the MCP endpoint and scripts). Only a hash is stored; the token is shown once.
const tokenHash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
export function createToken(userId: string, name: unknown): { id: string; name: string; token: string } {
  const n = String(name ?? "").trim().slice(0, 60) || "Token";
  const count = Number((db.prepare("SELECT count(*) AS c FROM api_tokens WHERE user_id = ?").get(userId) as Row).c);
  if (count >= 20) throw httpErr(400, "Too many tokens: delete one you no longer use");
  const token = `sms_${crypto.randomBytes(30).toString("base64url")}`;
  const id = nanoid(10);
  db.prepare("INSERT INTO api_tokens(id, user_id, name, hash, created_at) VALUES(?, ?, ?, ?, ?)").run(id, userId, n, tokenHash(token), now());
  return { id, name: n, token };
}
export const listTokens = (userId: string) =>
  (db.prepare("SELECT id, name, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY created_at").all(userId) as Row[]).map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at ?? undefined }));
export function userForToken(token: string): User | undefined {
  if (!token.startsWith("sms_")) return undefined;
  const r = db.prepare("SELECT id, user_id, last_used_at FROM api_tokens WHERE hash = ?").get(tokenHash(token)) as Row | undefined;
  if (!r) return undefined;
  const u = getUser(r.user_id);
  if (!u || u.disabled) return undefined;
  if (!r.last_used_at || Date.now() - Date.parse(r.last_used_at) > 3600_000) db.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").run(now(), r.id);
  return u;
}

// ---- layer 2: every id a request names must belong to the caller
const BY_ID: [RegExp, string][] = [
  [/^\/api\/posts\/([^/]+)/, "posts"],
  [/^\/api\/assets\/([^/]+)/, "assets"],
  [/^\/api\/automations\/([^/]+)/, "automations"],
  [/^\/api\/chat\/sessions\/([^/]+)/, "chat_sessions"],
  [/^\/api\/clips\/jobs\/([^/]+)/, "clip_jobs"],
  [/^\/api\/pinterest\/pins\/([^/]+)/, "pins"],
  [/^\/api\/research\/jobs\/([^/]+)/, "research_jobs"],
  [/^\/api\/research\/reports\/([^/]+)/, "research_reports"],
];
// named in a JSON body or the query string
const BY_FIELD: Record<string, string> = { postId: "posts", sessionId: "chat_sessions", jobId: "clip_jobs", pinId: "pins", reportId: "research_reports", assetId: "assets", mediaAssetId: "assets", automationId: "automations" };
const OWNER_ONLY: [string, RegExp][] = [
  ["PATCH", /^\/api\/settings$/],
  ["PATCH", /^\/api\/limits$/],
  ["POST", /^\/api\/settings\//],
  ["*", /^\/api\/storage/],
  ["POST", /^\/api\/claude-status\/test$/], // one real Claude call on the Studio's own token
  ["*", /^\/api\/company/i],
  ["*", /^\/api\/web\//i], // the server reads web pages for the caller
  ["*", /^\/api\/users/],
  ["*", /^\/api\/mcp\/config$/],
  ["PUT", /^\/api\/linkedin\/app$/], // the Studio's LinkedIn app keys
  ["PUT", /^\/api\/meta-ads\/setup$/], // the Studio-wide business portfolio / app ids
  ["GET", /^\/api\/meta\/webhook\/setup$/], // the Studio's Meta app webhook verify token
];

/** Brand a row belongs to: a string, null when the row has no brand, undefined when there is no such row/table. */
function brandOfRow(table: string, id: string): string | null | undefined {
  try {
    const r = db.prepare(`SELECT brand_id${table === "chat_sessions" ? ", user_id" : ""} FROM ${table} WHERE id = ?`).get(id) as Row | undefined;
    if (!r) return undefined;
    if (table === "chat_sessions" && r.user_id) return `user:${r.user_id}`;
    return r.brand_id ?? null;
  } catch {
    return undefined; // table not created yet
  }
}
function mayUse(u: ScopeUser, table: string, id: string): boolean {
  const b = brandOfRow(table, id);
  if (b === undefined) return true; // nothing there: the handler answers 404 by itself
  if (b === null) return u.role === "owner"; // rows from before accounts, without a brand
  if (b.startsWith("user:")) return b === `user:${u.id}`;
  return canSeeBrand(b, u);
}

export function ownershipGuard(req: Request, res: Response, next: NextFunction) {
  const u = (req as any).user as ScopeUser | undefined;
  if (!u) return next(); // local Studio, or the render machine's token (limited to /api/worker by the auth layer)
  const hide = () => void res.status(404).json({ error: "Not found" });
  if (u.role !== "owner" && OWNER_ONLY.some(([m, re]) => (m === "*" || m === req.method) && re.test(req.path))) return void res.status(403).json({ error: "Only the owner of this Studio can do that" });

  const brand = req.path.match(/^\/api\/brands\/([^/]+)/);
  if (brand && !canSeeBrand(decodeURIComponent(brand[1]), u)) return hide();
  for (const [re, table] of BY_ID) {
    const m = req.path.match(re);
    if (m && !mayUse(u, table, decodeURIComponent(m[1]))) return hide();
  }
  for (const src of [req.query, req.body] as Record<string, unknown>[]) {
    if (!src || typeof src !== "object") continue;
    const bid = src.brandId;
    if (typeof bid === "string" && bid && !canSeeBrand(bid, u)) return hide();
    for (const [field, table] of Object.entries(BY_FIELD)) {
      const v = src[field];
      if (typeof v === "string" && v && !mayUse(u, table, v)) return hide();
    }
  }
  next();
}

// ---- routes: my account, my tokens, and (owner) the team
export function registerAccountRoutes(app: Express, hosted: boolean) {
  const me = (req: Request): User => {
    const id = ((req as any).user as ScopeUser | undefined)?.id;
    const u = id ? getUser(id) : undefined;
    if (!u) throw httpErr(404, "Accounts are only used on a hosted Studio");
    return u;
  };
  const owner = (req: Request) => {
    const u = me(req);
    if (u.role !== "owner") throw httpErr(403, "Only the owner of this Studio can do that");
    return u;
  };
  // browser sessions only: a leaked API token must not be able to change a password or mint more tokens
  const viaBrowser = (req: Request) => {
    if ((req as any).principal !== "session") throw httpErr(403, "Sign in to the dashboard to do this");
  };

  app.get("/api/me", (req, res) => {
    const id = ((req as any).user as ScopeUser | undefined)?.id;
    const u = id ? getUser(id) : undefined;
    res.json(u ? { hosted: true, user: publicUser(u) } : { hosted });
  });
  app.post("/api/me/password", (req, res) => {
    viaBrowser(req);
    const u = me(req);
    if (!verifyLogin(u.login, req.body?.current)) throw httpErr(400, "The current password is wrong");
    setPassword(u.id, req.body?.password);
    res.json({ ok: true, signedOut: true });
  });
  app.get("/api/me/tokens", (req, res) => res.json(listTokens(me(req).id)));
  app.post("/api/me/tokens", (req, res) => {
    viaBrowser(req);
    res.status(201).json(createToken(me(req).id, req.body?.name));
  });
  app.delete("/api/me/tokens/:tokenId", (req, res) => {
    viaBrowser(req);
    db.prepare("DELETE FROM api_tokens WHERE id = ? AND user_id = ?").run(String(req.params.tokenId), me(req).id);
    res.json({ ok: true });
  });

  app.get("/api/users", (req, res) => {
    owner(req);
    const brands = new Map<string, number>();
    for (const r of db.prepare("SELECT data FROM brands").all() as Row[]) {
      const o = JSON.parse(r.data).ownerId ?? getSetting("ownerUserId");
      brands.set(o, (brands.get(o) ?? 0) + 1);
    }
    res.json(listUsers().map((u) => ({ ...publicUser(u), brands: brands.get(u.id) ?? 0 })));
  });
  app.post("/api/users", (req, res) => {
    viaBrowser(req);
    owner(req);
    res.status(201).json(publicUser(createUser({ login: req.body?.login, name: req.body?.name, password: req.body?.password })));
  });
  app.patch("/api/users/:userId", (req, res) => {
    viaBrowser(req);
    const o = owner(req);
    const u = getUser(String(req.params.userId));
    if (!u) throw httpErr(404, "User not found");
    const b = req.body ?? {};
    if (typeof b.disabled === "boolean") {
      if (u.id === o.id) throw httpErr(400, "You cannot disable your own account");
      setDisabled(u.id, b.disabled);
    }
    if (typeof b.name === "string" && b.name.trim()) db.prepare("UPDATE users SET name = ? WHERE id = ?").run(b.name.trim().slice(0, 80), u.id);
    if (typeof b.password === "string") {
      if (u.id === o.id) throw httpErr(400, "Change your own password under Account");
      setPassword(u.id, b.password);
    }
    res.json(publicUser(getUser(u.id)!));
  });
}
