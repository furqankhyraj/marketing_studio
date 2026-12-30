// Hosted mode (STUDIO_ROLE=cloud): the Studio runs on a server that is reachable from the internet.
//  - every /api and /mcp request needs a signed-in user (cookie) or a bearer token; /files stays public
//    (Instagram fetches media from it)
//  - each user only sees their own brands and what belongs to them (accounts.ts)
//  - the dashboard is served from web/dist by this process (one port, one origin)
//  - renders are NOT done here: they wait in a queue for a render machine (remote-render.ts)
// Local mode (the default) is unchanged: no login, renders on this machine.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Express, NextFunction, Request, Response } from "express";
import express from "express";
import { HOSTED, ROOT_DIR, SERVER_URL } from "./config.ts";
import { db, getSetting, setSetting, userStore } from "./db.ts";
import { ensureOwner, getUser, listUsers, scopeOf, userForToken, verifyLogin, type User } from "./accounts.ts";
import { homePage, iconTags, privacyPage, site, termsPage } from "./site-pages.ts";

const env = (k: string) => (process.env[k] ?? "").trim();
const PASSWORD = env("STUDIO_PASSWORD");
const API_TOKEN = env("STUDIO_API_TOKEN");
const WORKER_TOKEN = env("STUDIO_WORKER_TOKEN") || API_TOKEN;
const FIXER_TOKEN = env("STUDIO_FIXER_TOKEN"); // the fixer container: only its two endpoints. Never falls back to another token
const SESSION_SECRET = env("STUDIO_SESSION_SECRET") || crypto.createHash("sha256").update(`session:${PASSWORD}:${API_TOKEN}`).digest("hex");
const SESSION_DAYS = 30;
const COOKIE = "sms_session";

export const authEnabled = () => HOSTED;

/** Refuse to start a hosted Studio that anyone could open. */
export function assertHostedConfig() {
  if (!HOSTED) return;
  const problems: string[] = [];
  if (PASSWORD.length < 10) problems.push("STUDIO_PASSWORD must be set (10+ characters): the owner's first password");
  if (API_TOKEN.length < 24) problems.push("STUDIO_API_TOKEN must be set (24+ characters): the owner's token for the MCP endpoint and API clients");
  if (FIXER_TOKEN && FIXER_TOKEN.length < 32) problems.push("STUDIO_FIXER_TOKEN must be 32+ characters when set: used by the fixer");
  if (WORKER_TOKEN.length < 24) problems.push("STUDIO_WORKER_TOKEN must be 24+ characters when set: used by the render machines");
  if (!/^https:\/\//.test(SERVER_URL) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(SERVER_URL)) problems.push("SERVER_URL must be the public https address of this Studio");
  if (problems.length) {
    console.error("[hosted] refusing to start:\n  - " + problems.join("\n  - "));
    process.exit(1);
  }
}

const safeEq = (a: string, b: string) => {
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
};
const sign = (payload: string) => crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
// a session names its user and that user's session version: a password change or a disabled account ends it
const newSession = (u: User) => {
  const payload = `${u.id}.${u.sessionVer}.${Date.now() + SESSION_DAYS * 86400_000}`;
  return `${payload}.${sign(payload)}`;
};
function sessionUser(v: string | undefined): User | undefined {
  if (!v) return undefined;
  const parts = v.split(".");
  if (parts.length !== 4) return undefined;
  const [id, ver, exp, sig] = parts;
  if (!(Number(exp) > Date.now()) || !safeEq(sig, sign(`${id}.${ver}.${exp}`))) return undefined;
  const u = getUser(id);
  return u && !u.disabled && String(u.sessionVer) === ver ? u : undefined;
}
const cookieOf = (req: Request, name: string) => {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
};
export const bearerOf = (req: Request) => {
  const h = String(req.headers.authorization ?? "");
  return /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, "").trim() : undefined;
};

export type Principal = "session" | "api" | "worker" | "fixer";
export interface Caller {
  kind: Principal;
  user?: User; // absent for a render machine
}
/** Who is calling, or undefined. A render machine's token only opens the render queue and belongs to no user. */
export function callerOf(req: Request): Caller | undefined {
  const b = bearerOf(req);
  if (b) {
    if (API_TOKEN && safeEq(b, API_TOKEN)) {
      const owner = listUsers().find((u) => u.role === "owner" && !u.disabled);
      return owner ? { kind: "api", user: owner } : undefined;
    }
    if (FIXER_TOKEN && safeEq(b, FIXER_TOKEN)) return { kind: "fixer" };
    if (WORKER_TOKEN && safeEq(b, WORKER_TOKEN)) return { kind: "worker" };
    const u = userForToken(b);
    return u ? { kind: "api", user: u } : undefined;
  }
  const u = sessionUser(cookieOf(req, COOKIE));
  return u ? { kind: "session", user: u } : undefined;
}
export const principalOf = (req: Request): Principal | undefined => callerOf(req)?.kind;

// ---- sign-in throttling: 8 wrong tries lock that address (and that sign-in name) out for 15 minutes
const fails = new Map<string, { n: number; until: number }>();
const WINDOW = 15 * 60_000;
function throttled(key: string) {
  const f = fails.get(key);
  if (!f) return false;
  if (Date.now() > f.until) {
    fails.delete(key);
    return false;
  }
  return f.n >= 8;
}
function recordFail(key: string) {
  const f = fails.get(key);
  if (!f || Date.now() > f.until) fails.set(key, { n: 1, until: Date.now() + WINDOW });
  else f.n++;
  if (fails.size > 5000) for (const [k, v] of fails) if (Date.now() > v.until) fails.delete(k);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Where to go after signing in: a page of this dashboard only (links in emails open on a signed-out phone). */
export const safeNext = (v: unknown): string => (typeof v === "string" && v.length < 500 && /^\/(?![/\\])[\w\-./?=&%~]*$/.test(v) && !/^\/(api|mcp|files|log(in|out))(\W|$)/.test(v) ? v : "/");
const loginPage = (msg = "", login = "", next = "/") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><link rel="manifest" href="/manifest.webmanifest">${iconTags}<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Studio"><meta name="theme-color" content="#7c3aed">
<title>Sign in | ${esc(site().app)}</title><style>
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#0e1116;color:#f4f6fa}
form{width:min(360px,calc(100vw - 32px));background:#171b22;border:1px solid #2a303b;border-radius:16px;padding:28px;box-sizing:border-box}
h1{font-size:20px;margin:0 0 4px}p{margin:0 0 20px;color:#9aa4b2;font-size:14px}label{display:block;font-size:13px;color:#9aa4b2;margin:14px 0 6px}
input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:10px;border:1px solid #2a303b;background:#0e1116;color:inherit;font:inherit}
input:focus{outline:2px solid #25d366;outline-offset:1px}button{margin-top:20px;width:100%;padding:12px;border:0;border-radius:10px;background:#25d366;color:#0e1116;font:inherit;font-weight:700;cursor:pointer}
.err{margin:14px 0 0;color:#ff8a80;font-size:14px}.logo{display:flex;align-items:center;gap:10px;margin:0 0 14px}.logo img{width:44px;height:44px;border-radius:11px}
.links{margin:16px 0 0;text-align:center;font-size:13px;color:#9aa4b2}.links a{color:#c4b5fd}</style></head><body>
<form method="post" action="/login"><input type="hidden" name="next" value="${esc(next)}"><div class="logo"><img src="/icons/icon-192.png" alt="${esc(site().app)} app icon" width="44" height="44"><h1>${esc(site().app)}</h1></div><p>Sign in to your workspace.</p>
<label for="l">Sign-in name</label><input id="l" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(login)}" ${login ? "" : "autofocus "}required>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" ${login ? "autofocus " : ""}required>
<button type="submit">Sign in</button>${msg ? `<div class="err" role="alert">${esc(msg)}</div>` : ""}<p class="links"><a href="/">Home</a> · <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a></p></form></body></html>`;

/** Paths anyone may reach. Media stays public (Instagram downloads it); the OAuth callback carries its own state check;
 *  a YouTube upload link checks its own key (youtube-link.ts). */
const isPublic = (req: Request) =>
  req.path === "/api/health" || req.path === "/login" || req.path === "/logout" || req.path === "/api/instagram/callback" || req.path.startsWith("/api/shopify/webhooks/") || req.path === "/api/meta/webhook" || /^\/api\/whatsapp\/webhook\/[^/]+$/.test(req.path) || /^\/api\/youtube-link\/[\w-]+(\/thumbnail)?$/.test(req.path) || req.path.startsWith("/files/") || req.path === "/favicon.ico" || req.path === "/favicon.svg" || req.path === "/privacy" || req.path === "/terms" || req.path === "/robots.txt" || req.path === "/manifest.webmanifest" || req.path.startsWith("/icons/");

/** Mount before every route. */
export function installAuth(app: Express) {
  if (!authEnabled()) return;
  ensureOwner(PASSWORD);
  app.set("trust proxy", 1); // one reverse proxy (Traefik) in front
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  });
  // the public site: homepage for signed-out visitors, policies, the rest stays out of search engines
  app.get("/robots.txt", (_req, res) => void res.type("text/plain").send("User-agent: *\nAllow: /$\nAllow: /privacy\nAllow: /terms\nAllow: /icons/\nDisallow: /\n"));
  app.get("/", (req, res, next) => {
    if (callerOf(req)?.kind === "session") return next(); // signed in: the dashboard
    res.setHeader("Cache-Control", "no-cache");
    res.type("html").send(homePage());
  });
  app.get("/privacy", (_req, res) => void res.setHeader("Cache-Control", "no-cache").type("html").send(privacyPage()));
  app.get("/terms", (_req, res) => void res.setHeader("Cache-Control", "no-cache").type("html").send(termsPage()));
  app.get("/login", (req, res) => {
    const next = safeNext(req.query.next);
    if (callerOf(req)?.kind === "session") return res.redirect(next);
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(loginPage("", "", next));
  });
  app.post("/login", express.urlencoded({ extended: false, limit: "2kb" }), (req, res) => {
    const ip = `ip:${req.ip ?? "?"}`;
    const login = typeof req.body?.login === "string" ? req.body.login.trim().slice(0, 120) : "";
    const name = `login:${login.toLowerCase()}`;
    const next = safeNext(req.body?.next);
    res.setHeader("Cache-Control", "no-store");
    if (throttled(ip) || throttled(name)) return void res.status(429).type("html").send(loginPage("Too many attempts. Try again in 15 minutes.", login, next));
    const u = verifyLogin(login, req.body?.password);
    if (!u) {
      recordFail(ip);
      recordFail(name);
      console.warn(`[hosted] failed sign-in from ${req.ip}`);
      return void res.status(401).type("html").send(loginPage("Wrong sign-in name or password.", login, next));
    }
    fails.delete(ip);
    fails.delete(name);
    res.setHeader("Set-Cookie", `${COOKIE}=${newSession(u)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}; Secure`);
    res.redirect(next);
  });
  app.all("/logout", (_req, res) => {
    res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`);
    res.redirect("/login");
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isPublic(req)) return next();
    const who = callerOf(req);
    const wantsJson = req.path.startsWith("/api") || req.path.startsWith("/mcp");
    if (!who) return wantsJson ? void res.status(401).json({ error: "Sign in required" }) : res.redirect(safeNext(req.originalUrl) === "/" ? "/login" : `/login?next=${encodeURIComponent(safeNext(req.originalUrl))}`);
    // a render machine's token opens only the render queue
    if (who.kind === "worker") {
      if (!req.path.startsWith("/api/worker/")) return void res.status(403).json({ error: "This token only works for the render queue" });
      (req as any).principal = "worker";
      return next();
    }
    // the fixer's token opens only the fixer's endpoints: the next problem, and its report
    if (who.kind === "fixer") {
      if (!req.path.startsWith("/api/fixer/")) return void res.status(403).json({ error: "This token only works for the fixer" });
      (req as any).principal = "fixer";
      return next();
    }
    if (req.path.startsWith("/api/fixer/")) return void res.status(403).json({ error: "Only the fixer's token works here" });
    // the render queue and the data import belong to the server, not to a user's workspace
    if (req.path.startsWith("/api/worker/")) return void res.status(403).json({ error: "Only a render machine's token works here" });
    // a browser session may only change things from this site's own pages
    if (who.kind === "session" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin && origin !== `${req.protocol}://${req.get("host")}`) return void res.status(403).json({ error: "Cross-site request refused" });
    }
    const scope = scopeOf(who.user!);
    (req as any).principal = who.kind;
    (req as any).user = scope;
    // everything this request does in the data layer is limited to this user's brands
    userStore.run(scope, () => next());
  });
}

/** Serve the built dashboard (web/dist) with a single-page fallback. Mount after the API routes. */
export function installDashboard(app: Express) {
  if (!HOSTED) return;
  const dist = path.join(ROOT_DIR, "web", "dist");
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    console.warn("[hosted] web/dist is missing: the dashboard will not load (run `npm run build` in web/)");
    return;
  }
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.use((req, res, next) => {
    if (req.method !== "GET" || /^\/(api|files|mcp)(\/|$)/.test(req.path)) return next();
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(path.join(dist, "index.html"));
  });
}

/**
 * Media URLs are stored absolute (http://localhost:4300/files/…). When the Studio's address changes (a local
 * database moved to the server, or a new domain), rewrite them once so every stored link points at this server.
 */
export function migrateBaseUrl() {
  if (!HOSTED) return;
  const hasData = !!(db.prepare("SELECT 1 AS x FROM brands LIMIT 1").get() as { x?: number } | undefined);
  const stored = getSetting("baseUrl") || (hasData ? "http://localhost:4300" : SERVER_URL);
  if (stored === SERVER_URL) return void setSetting("baseUrl", SERVER_URL);
  let changed = 0;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  for (const { name } of tables) {
    if (name === "users" || name === "api_tokens") continue;
    const cols = db.prepare(`PRAGMA table_info("${name.replace(/"/g, '""')}")`).all() as { name: string; type: string }[];
    for (const c of cols) {
      if (!/TEXT|CHAR|CLOB|^$/i.test(c.type)) continue;
      const t = `"${name.replace(/"/g, '""')}"`;
      const col = `"${c.name.replace(/"/g, '""')}"`;
      const r = db.prepare(`UPDATE ${t} SET ${col} = replace(${col}, ?, ?) WHERE ${col} LIKE ?`).run(stored + "/files/", SERVER_URL + "/files/", `%${stored}/files/%`);
      changed += Number(r.changes ?? 0);
    }
  }
  setSetting("baseUrl", SERVER_URL);
  console.log(`[hosted] media links moved from ${stored} to ${SERVER_URL} (${changed} rows)`);
}
