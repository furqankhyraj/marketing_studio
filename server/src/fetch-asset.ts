// Bring media into a brand's library without file access to the server: download from a public HTTPS URL, or decode a
// base64 upload. Used by the hosted Studio, where an agent's local paths don't exist on the server.
// The URL download only reaches public internet addresses (no localhost, private, link-local or metadata ranges),
// re-checks every redirect, and stops at a size cap. Pages are read (fetchPublic) from the very address that was checked,
// so a name that changes its address in between can't lead inside.
import dns from "node:dns";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

export const MAX_DOWNLOAD_BYTES = 40 * 1024 * 1024;
export const MAX_BASE64_BYTES = 30 * 1024 * 1024; // decoded
const MAX_REDIRECTS = 3;

/** true for addresses a server-side fetch must never reach (loopback, private, link-local, CGNAT, multicast, …). */
export function isPrivateAddress(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b, c] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 || // this-network, private, loopback, multicast/reserved
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local (cloud metadata)
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) || // 192.0.0.0/24 + 192.0.2.0/24 docs (the rest of 192.0/16 is public, e.g. WordPress sites)
      (a === 198 && (b === 18 || b === 19)) // benchmarking
    );
  }
  if (v === 6) {
    // only global addresses (2000::/3), without the ranges that wrap an IPv4 address or are for documentation
    const x = ip.toLowerCase();
    return !/^[23][0-9a-f]{3}:/.test(x) || /^(2002:|2001:(:|0{1,4}:|0?db8:))/.test(x);
  }
  return true; // not an IP at all: refuse
}

function assertPublicUrl(u: URL) {
  if (u.protocol !== "https:") throw new Error("Only https:// links can be downloaded");
  if (u.username || u.password) throw new Error("Links with a user name or password aren't allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host) || (net.isIP(host) && isPrivateAddress(host))) throw new Error("That address isn't on the public internet");
}
/** Looks a name up for a connection; fails if any of its addresses is private. */
export const publicLookup: net.LookupFunction = (host, opts, cb) =>
  dns.lookup(host, { ...opts, all: true }, (err, list) => {
    const bad = err ? new Error(`Couldn't find ${host}`) : list.some((a) => isPrivateAddress(a.address)) ? new Error("That address isn't on the public internet") : null;
    if (bad || !list?.length) return cb(bad ?? new Error(`Couldn't find ${host}`), "", 4);
    return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });

/** A GET to a public https address. Redirects are followed by hand, so every address is checked; `onHop` runs before each request. */
async function open(url: string, headers: Record<string, string>, timeoutMs: number, onHop?: (u: URL) => unknown): Promise<{ url: URL; res: IncomingMessage }> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("Not a valid link");
  }
  for (let hop = 0; ; hop++) {
    assertPublicUrl(u);
    await onHop?.(u);
    const res = await new Promise<IncomingMessage>((ok, no) => https.get(u, { lookup: publicLookup, headers, agent: false, signal: AbortSignal.timeout(timeoutMs) }, ok).on("error", no));
    res.on("error", () => {}); // reported by whoever reads the body
    const to = res.headers.location;
    if (!to || res.statusCode! < 300 || res.statusCode! >= 400) return { url: u, res };
    res.destroy();
    if (hop >= MAX_REDIRECTS) throw new Error("Too many redirects");
    u = new URL(to, u);
  }
}

async function assertPublicHost(u: URL) {
  assertPublicUrl(u);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.promises.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error(`Couldn't find ${host}`);
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new Error("That address isn't on the public internet");
}

export interface Downloaded {
  bytes: number;
  contentType?: string;
  finalUrl: string;
  fileName: string; // from Content-Disposition or the URL path
}

/** Download a public https URL to `dest` (≤ maxBytes), following up to 3 redirects, each re-checked. */
export async function downloadPublic(url: string, dest: string, maxBytes = MAX_DOWNLOAD_BYTES): Promise<Downloaded> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("Not a valid link");
  }
  for (let hop = 0; ; hop++) {
    await assertPublicHost(u);
    const res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(60_000), headers: { "User-Agent": "SocialMCPStudio/1.0" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      if (hop >= MAX_REDIRECTS) throw new Error("Too many redirects");
      u = new URL(res.headers.get("location")!, u);
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
    const len = Number(res.headers.get("content-length"));
    if (len > maxBytes) throw new Error(`File too large (max ${Math.round(maxBytes / 1048576)} MB)`);
    const out = fs.createWriteStream(dest);
    let bytes = 0;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.length;
        if (bytes > maxBytes) throw new Error(`File too large (max ${Math.round(maxBytes / 1048576)} MB)`);
        if (!out.write(chunk)) await new Promise<void>((r) => out.once("drain", () => r()));
      }
      await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));
    } catch (e) {
      out.destroy();
      fs.rmSync(dest, { force: true });
      throw e;
    }
    const cd = res.headers.get("content-disposition") ?? "";
    const fromCd = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)?.[1];
    const fromPath = decodeURIComponent(u.pathname.split("/").pop() || "");
    return { bytes, contentType: res.headers.get("content-type")?.split(";")[0].trim() || undefined, finalUrl: u.toString(), fileName: safeName(fromCd || fromPath || "download") };
  }
}

export interface Fetched { url: string; status: number; type: string; body: string }
/** Read a public https page or feed, whatever its status, with the same address checks on every redirect and a size cap. */
export async function fetchPublic(url: string, o: { maxBytes?: number; timeoutMs?: number; onHop?: (u: URL) => unknown } = {}): Promise<Fetched> {
  const headers = { "User-Agent": "Mozilla/5.0 (compatible; SocialMCPStudio/1.0)", Accept: "text/html,application/xml;q=0.9,*/*;q=0.8", "Accept-Encoding": "gzip, br" };
  const { url: u, res } = await open(url, headers, o.timeoutMs ?? 15_000, o.onHop);
  const enc = res.headers["content-encoding"];
  const unzip = enc === "gzip" ? zlib.createGunzip() : enc === "br" ? zlib.createBrotliDecompress() : undefined;
  if (unzip) res.once("error", (e) => unzip.destroy(e)).pipe(unzip);
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for await (const chunk of unzip ?? res) {
      bytes += chunk.length;
      if (bytes > (o.maxBytes ?? 3 * 1024 * 1024)) throw new Error("Page too large");
      parts.push(chunk);
    }
  } finally {
    res.destroy();
  }
  const raw = Buffer.concat(parts);
  const type = res.headers["content-type"] ?? "";
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /^<\?xml[^>]*encoding=["']([\w-]+)/i.exec(raw.subarray(0, 200).toString("latin1"))?.[1] ?? "utf-8";
  let body: string;
  try {
    body = new TextDecoder(charset).decode(raw);
  } catch {
    body = raw.toString("utf8");
  }
  return { url: u.toString(), status: res.statusCode!, type, body };
}
export async function fetchPublicText(url: string, maxBytes?: number, timeoutMs?: number): Promise<string> {
  const r = await fetchPublic(url, { maxBytes, timeoutMs });
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  return r.body;
}

export function safeName(n: string): string {
  return n.replace(/[\\/\0-\x1f]/g, "_").replace(/^\.+/, "").slice(0, 120) || "file";
}

/** Decode base64 (plain or a data: URL) with a size cap. Returns the bytes and the data URL's mime type if any. */
export function decodeBase64Upload(data: string, maxBytes = MAX_BASE64_BYTES): { buf: Buffer; mime?: string } {
  const m = data.match(/^data:([\w.+-]+\/[\w.+-]+)?(?:;[\w=-]+)*;base64,/);
  const b64 = (m ? data.slice(m[0].length) : data).replace(/\s+/g, "");
  if (!b64 || !/^[A-Za-z0-9+/_-]+=*$/.test(b64)) throw new Error("data must be base64 (or a data: URL)");
  if (Math.floor((b64.length * 3) / 4) > maxBytes + 3) throw new Error(`File too large (max ${Math.round(maxBytes / 1048576)} MB)`);
  const buf = Buffer.from(b64, "base64");
  if (!buf.length) throw new Error("data is empty");
  if (buf.length > maxBytes) throw new Error(`File too large (max ${Math.round(maxBytes / 1048576)} MB)`);
  return { buf, mime: m?.[1] };
}
