// Bring media into a brand's library without file access to the server: download from a public HTTPS URL, or decode a
// base64 upload. Used by the hosted Studio, where an agent's local paths don't exist on the server.
// The URL download only reaches public internet addresses (no localhost, private, link-local or metadata ranges),
// re-checks every redirect, and stops at a size cap.
import dns from "node:dns/promises";
import net from "node:net";
import fs from "node:fs";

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
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x); // unique-local, link-local, multicast
  }
  return true; // not an IP at all: refuse
}

async function assertPublicHost(u: URL) {
  if (u.protocol !== "https:") throw new Error("Only https:// links can be downloaded");
  if (u.username || u.password) throw new Error("Links with a user name or password aren't allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new Error("That address isn't on the public internet");
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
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

/** Read a public https page or feed as text, with the same address checks on every redirect and a size cap. */
export async function fetchPublicText(url: string, maxBytes = 3 * 1024 * 1024, timeoutMs = 15_000): Promise<string> {
  let u = new URL(url);
  for (let hop = 0; ; hop++) {
    await assertPublicHost(u);
    const res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": "Mozilla/5.0 (compatible; SocialMCPStudio/1.0)", Accept: "text/html,application/xml;q=0.9,*/*;q=0.8" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      if (hop >= MAX_REDIRECTS) throw new Error("Too many redirects");
      u = new URL(res.headers.get("location")!, u);
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const parts: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      bytes += chunk.length;
      if (bytes > maxBytes) throw new Error("Page too large");
      parts.push(chunk);
    }
    return Buffer.concat(parts).toString("utf8");
  }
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
