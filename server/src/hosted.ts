// Hosted mode (STUDIO_ROLE=cloud): the Studio runs on a server that is reachable from the internet.
//  - every /api and /mcp request needs a login cookie or a bearer token; /files stays public (Instagram fetches media from it)
//  - the dashboard is served from web/dist by this process (one port, one origin)
//  - renders are NOT done here: they wait in a queue for the render PC (see remote-render.ts)
// Local mode (the default) is unchanged: no login, renders on this machine.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Express, NextFunction, Request, Response } from "express";
import express from "express";
import { HOSTED, ROOT_DIR, SERVER_URL } from "./config.ts";
import { db, getSetting, setSetting } from "./db.ts";

const env = (k: string) => (process.env[k] ?? "").trim();
const PASSWORD = env("STUDIO_PASSWORD");
const API_TOKEN = env("STUDIO_API_TOKEN");
const WORKER_TOKEN = env("STUDIO_WORKER_TOKEN") || API_TOKEN;
const SESSION_SECRET = env("STUDIO_SESSION_SECRET") || crypto.createHash("sha256").update(`session:${PASSWORD}:${API_TOKEN}`).digest("hex");
const SESSION_DAYS = 30;
const COOKIE = "sms_session";

export const authEnabled = () => HOSTED || !!PASSWORD;

/** Refuse to start a hosted Studio that anyone could open. */
export function assertHostedConfig() {
  if (!HOSTED) return;
  const problems: string[] = [];
  if (PASSWORD.length < 10) problems.push("STUDIO_PASSWORD must be set (10+ characters): the dashboard login");
  if (API_TOKEN.length < 24) problems.push("STUDIO_API_TOKEN must be set (24+ characters): used by the MCP endpoint and API clients");
  if (WORKER_TOKEN.length < 24) problems.push("STUDIO_WORKER_TOKEN must be 24+ characters when set: used by the render PC");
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
const newSession = () => {
  const exp = String(Date.now() + SESSION_DAYS * 86400_000);
  return `${exp}.${sign(exp)}`;
};
const validSession = (v: string | undefined) => {
  if (!v) return false;
  const [exp, sig] = v.split(".");
  return !!exp && !!sig && Number(exp) > Date.now() && safeEq(sig, sign(exp));
};
const cookieOf = (req: Request, name: string) => {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
};
const bearerOf = (req: Request) => {
  const h = String(req.headers.authorization ?? "");
  return /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, "").trim() : undefined;
};

export type Principal = "session" | "api" | "worker";
/** Who is calling, or undefined. The worker token only opens the render-queue API. */
export function principalOf(req: Request): Principal | undefined {
  const b = bearerOf(req);
  if (b) {
    if (API_TOKEN && safeEq(b, API_TOKEN)) return "api";
    if (WORKER_TOKEN && safeEq(b, WORKER_TOKEN)) return "worker";
    return undefined;
  }
  return validSession(cookieOf(req, COOKIE)) ? "session" : undefined;
}
/** Token the in-process MCP endpoint uses to call this server's own API. */
export const internalApiToken = () => API_TOKEN;

// ---- login throttling (per address): 8 wrong passwords lock the address out for 15 minutes
const fails = new Map<string, { n: number; until: number }>();
const WINDOW = 15 * 60_000;
function throttled(ip: string) {
  const f = fails.get(ip);
  if (!f) return false;
  if (Date.now() > f.until) {
    fails.delete(ip);
    return false;
  }
  return f.n >= 8;
}
function recordFail(ip: string) {
  const f = fails.get(ip);
  if (!f || Date.now() > f.until) fails.set(ip, { n: 1, until: Date.now() + WINDOW });
  else f.n++;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const loginPage = (msg = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Social MCP Studio</title><style>
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#0e1116;color:#f4f6fa}
form{width:min(360px,calc(100vw - 32px));background:#171b22;border:1px solid #2a303b;border-radius:16px;padding:28px;box-sizing:border-box}
h1{font-size:20px;margin:0 0 4px}p{margin:0 0 20px;color:#9aa4b2;font-size:14px}label{display:block;font-size:13px;color:#9aa4b2;margin-bottom:6px}
input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:10px;border:1px solid #2a303b;background:#0e1116;color:inherit;font:inherit}
input:focus{outline:2px solid #25d366;outline-offset:1px}button{margin-top:16px;width:100%;padding:12px;border:0;border-radius:10px;background:#25d366;color:#0e1116;font:inherit;font-weight:700;cursor:pointer}
.err{margin:14px 0 0;color:#ff8a80;font-size:14px}</style></head><body>
<form method="post" action="/login"><h1>Social MCP Studio</h1><p>Sign in to continue.</p>
<label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" autofocus required>
<button type="submit">Sign in</button>${msg ? `<div class="err" role="alert">${esc(msg)}</div>` : ""}</form></body></html>`;

/** Paths anyone may reach. Media stays public (Instagram downloads it); the OAuth callback carries its own state check. */
const isPublic = (req: Request) =>
  req.path === "/api/health" || req.path === "/login" || req.path === "/logout" || req.path === "/api/instagram/callback" || req.path.startsWith("/files/") || req.path === "/favicon.ico" || req.path === "/robots.txt";

/** Mount before every route. */
export function installAuth(app: Express) {
  if (!authEnabled()) return;
  if (HOSTED) app.set("trust proxy", 1); // one reverse proxy (Traefik) in front
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  });
  app.get("/robots.txt", (_req, res) => void res.type("text/plain").send("User-agent: *\nDisallow: /\n"));
  app.get("/login", (req, res) => {
    if (principalOf(req) === "session") return res.redirect("/");
    res.setHeader("Cache-Control", "no-store");
    res.type("html").send(loginPage());
  });
  app.post("/login", express.urlencoded({ extended: false, limit: "2kb" }), (req, res) => {
    const ip = req.ip ?? "?";
    res.setHeader("Cache-Control", "no-store");
    if (throttled(ip)) return void res.status(429).type("html").send(loginPage("Too many attempts. Try again in 15 minutes."));
    const given = typeof req.body?.password === "string" ? req.body.password : "";
    if (!PASSWORD || !safeEq(given, PASSWORD)) {
      recordFail(ip);
      console.warn(`[hosted] failed login from ${ip}`);
      return void res.status(401).type("html").send(loginPage("Wrong password."));
    }
    fails.delete(ip);
    const secure = req.secure || HOSTED ? "; Secure" : "";
    res.setHeader("Set-Cookie", `${COOKIE}=${newSession()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
    res.redirect("/");
  });
  app.all("/logout", (_req, res) => {
    res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.redirect("/login");
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isPublic(req)) return next();
    const who = principalOf(req);
    const wantsJson = req.path.startsWith("/api") || req.path.startsWith("/mcp");
    if (!who) return wantsJson ? void res.status(401).json({ error: "Sign in required" }) : res.redirect("/login");
    // the render PC's token opens only the render queue
    if (who === "worker" && !req.path.startsWith("/api/worker/")) return void res.status(403).json({ error: "This token only works for the render queue" });
    // a browser session may only change things from this site's own pages
    if (who === "session" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin && origin !== `${req.protocol}://${req.get("host")}`) return void res.status(403).json({ error: "Cross-site request refused" });
    }
    (req as any).principal = who;
    next();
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
