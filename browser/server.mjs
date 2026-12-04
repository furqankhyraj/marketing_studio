// POST /read {"url"} with the shared token → {"url","status","html"}. One fresh, empty browser profile per page: no logins,
// no saved cookies, no downloads, no forms (only GET requests leave), no images or video. Studio decides what may be opened
// (robots.txt, walls); this only opens it.
import crypto from "node:crypto";
import http from "node:http";
import { chromium } from "playwright-core";
import { startGate } from "./gate.mjs";

const SKIP = new Set(["image", "media", "font", "websocket", "eventsource", "manifest"]);
const MAX_HTML = 3 * 1024 * 1024;
const PAGES = 2; // at the same time
const UA = "Mozilla/5.0 (compatible; SocialMCPStudio/1.0)";

/** Gives a document back with the sandbox rule. Chrome only applies it to a full answer, not to edited headers. */
async function sandbox(cdp, requestId, code, headers) {
  if (code >= 300 && code < 400) return cdp.send("Fetch.continueResponse", { requestId }); // a redirect shows nothing itself
  const b = await cdp.send("Fetch.getResponseBody", { requestId });
  const responseHeaders = [...headers.filter((h) => !/^content-(encoding|length)$/i.test(h.name)), { name: "Content-Security-Policy", value: "sandbox allow-scripts allow-same-origin" }];
  await cdp.send("Fetch.fulfillRequest", { requestId, responseCode: code, responseHeaders, body: b.base64Encoded ? b.body : Buffer.from(b.body).toString("base64") });
}

export async function startBrowser({ token, port = 0, host = "0.0.0.0", gate, launch = {} }) {
  if (!token || token.length < 24) throw new Error("BROWSER_TOKEN must be set (24+ characters)");
  const want = crypto.createHash("sha256").update(`Bearer ${token}`).digest();
  const out = gate ?? (await startGate());
  let browser;
  const getBrowser = async () => {
    if (browser?.isConnected()) return browser;
    browser = await chromium.launch({
      ...launch,
      proxy: { server: `http://${out.host ?? "127.0.0.1"}:${out.port}`, bypass: "<-loopback>" }, // the machine's own addresses go through the gate too
      args: ["--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-dev-shm-usage", "--disable-background-networking", ...(launch.args ?? [])],
    });
    return browser;
  };

  async function read(url) {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password) throw new Error("Only plain https:// pages can be opened");
    const ctx = await (await getBrowser()).newContext({ acceptDownloads: false, serviceWorkers: "block", userAgent: UA, permissions: [], viewport: { width: 1200, height: 1600 } });
    try {
      await ctx.route("**/*", (r) => (r.request().method() !== "GET" || SKIP.has(r.request().resourceType()) ? r.abort() : r.continue()));
      const page = await ctx.newPage();
      // the browser's own sandbox: no pop-ups, forms or downloads, for this page and every frame in it
      const cdp = await ctx.newCDPSession(page);
      cdp.on("Fetch.requestPaused", ({ requestId, responseStatusCode: code = 0, responseHeaders = [] }) => sandbox(cdp, requestId, code, responseHeaders).catch(() => cdp.send("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {})));
      await cdp.send("Fetch.enable", { patterns: [{ resourceType: "Document", requestStage: "Response" }] });
      page.on("dialog", (d) => d.dismiss().catch(() => {}));
      const res = await page.goto(u.toString(), { waitUntil: "domcontentloaded", timeout: 20_000 });
      await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => {});
      const html = await page.content();
      return { url: page.url(), status: res?.status() ?? 0, html: html.slice(0, MAX_HTML) };
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  let busy = 0;
  const srv = http.createServer(async (req, res) => {
    const reply = (status, body) => void res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (req.method === "GET" && req.url === "/health") return reply(200, { ok: true });
    if (!crypto.timingSafeEqual(crypto.createHash("sha256").update(req.headers.authorization ?? "").digest(), want)) return reply(401, { error: "Not allowed" });
    if (req.method !== "POST" || req.url !== "/read") return reply(404, { error: "Not found" });
    if (busy >= PAGES) return reply(503, { error: "The browser is busy: try again in a moment" });
    busy++;
    try {
      let raw = "";
      for await (const d of req) if ((raw += d).length > 10_000) throw new Error("Request too large");
      reply(200, await read(String(JSON.parse(raw).url)));
    } catch (e) {
      reply(422, { error: String(e?.message ?? e).split("\n")[0].slice(0, 200) });
    } finally {
      busy--;
    }
  });
  await new Promise((ok) => srv.listen(port, host, ok));
  return { port: srv.address().port, close: async () => { srv.close(); srv.closeAllConnections(); await browser?.close(); out.close(); } };
}

if (import.meta.main) {
  // in its own container the gate is elsewhere (door.mjs): this container has no other way out
  const [host, port] = (process.env.GATE ?? "").split(":");
  const gate = host ? { host, port: Number(port), close() {} } : undefined;
  const b = await startBrowser({ gate, token: process.env.BROWSER_TOKEN, port: Number(process.env.PORT) || 4400, launch: { executablePath: process.env.CHROME_PATH, chromiumSandbox: process.env.CHROMIUM_SANDBOX !== "off" } });
  console.log(`Browser service on port ${b.port}`);
}
