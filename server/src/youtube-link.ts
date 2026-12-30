// One-time upload link for a big finished video (4K, 1 GB and more) made on a machine that has no Studio login.
// A signed-in caller makes the link with the title, description and exact size. The other machine then sends the file
// in parts of 8 MB; each part goes straight on to YouTube, so nothing is stored on this server.
//  - The video always arrives PRIVATE; the link can't publish, change or read anything else.
//  - One link = one file of the size given. It ends after 24 hours, when the file is in, or when it is removed.
//  - The same key can set that video's thumbnail once the file is in.
//  - The key is sent in a header (never in the address, which gets logged) and only its hash is kept.
import crypto from "node:crypto";
import express, { type Express, type Request } from "express";
import { SERVER_URL } from "./config.ts";
import * as db from "./db.ts";
import { guardAccount } from "./core/account-guard.ts";
import { seal, unseal } from "./vault.ts";
import { accessToken, youtubeOf } from "./video-channels.ts";
import { YouTubeError, ytDescription, ytLongUrl, ytSendPart, ytSetThumbnail, ytStartUpload, ytTags, ytTitle } from "./youtube.ts";

export const PART_BYTES = 8 * 1024 * 1024; // YouTube wants multiples of 256 KB
const MAX_BYTES = 20 * 1024 ** 3;
const THUMB_BYTES = 2 * 1024 * 1024; // YouTube's limit
const LIFE_MS = 24 * 3600_000;

db.db.exec(`CREATE TABLE IF NOT EXISTS youtube_links (id TEXT PRIMARY KEY, key_hash TEXT NOT NULL, brand_id TEXT NOT NULL, session TEXT NOT NULL, size INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0, video_id TEXT, expires_at INTEGER NOT NULL);`);

interface Row {
  id: string;
  key_hash: string;
  brand_id: string;
  session: string;
  size: number;
  received: number;
  video_id: string | null;
  expires_at: number;
}
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const view = (r: Row) => ({ size: r.size, received: r.received, done: !!r.video_id, partBytes: PART_BYTES, expiresAt: new Date(r.expires_at).toISOString() });

export async function createLink(brandId: string, body: any) {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const size = Number(body?.size);
  if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES) throw httpErr(400, "size must be the file's exact size in bytes (up to 20 GB)");
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title) throw httpErr(400, "title is required");
  const s = youtubeOf(b);
  guardAccount(b.id, "youtube", s.accountId);
  const session = await ytStartUpload(await accessToken(b.id, "youtube"), size, {
    title: ytTitle({ title }),
    description: ytDescription(typeof body?.description === "string" ? body.description : ""),
    tags: ytTags(Array.isArray(body?.tags) ? body.tags.filter((t: unknown) => typeof t === "string") : []),
    categoryId: s.categoryId,
    privacy: "private",
    madeForKids: s.madeForKids,
    ...(typeof body?.aiLabel === "boolean" ? { syntheticMedia: body.aiLabel } : {}),
  });
  const id = crypto.randomBytes(9).toString("base64url");
  const key = crypto.randomBytes(32).toString("base64url");
  const expires = Date.now() + LIFE_MS;
  db.db.prepare("DELETE FROM youtube_links WHERE expires_at < ?").run(Date.now() - 7 * 86400_000);
  db.db.prepare("INSERT INTO youtube_links(id, key_hash, brand_id, session, size, expires_at) VALUES(?, ?, ?, ?, ?, ?)").run(id, hash(key), b.id, seal(session), size, expires);
  db.logEvent({ brandId: b.id, action: "youtube_link_created", detail: { id, title, size } });
  return { id, key, url: `${SERVER_URL}/api/youtube-link/${id}`, size, partBytes: PART_BYTES, expiresAt: new Date(expires).toISOString() };
}

/** The link a request may use: right id, right key, not expired. The same answer for every wrong case. */
function linkFor(req: Request): Row {
  const r = db.db.prepare("SELECT * FROM youtube_links WHERE id = ?").get(String(req.params.id)) as unknown as Row | undefined;
  const given = Buffer.from(hash(String(req.get("x-upload-key") ?? "")));
  const want = Buffer.from(r?.key_hash ?? hash(crypto.randomUUID()));
  if (!crypto.timingSafeEqual(given, want) || !r || r.expires_at < Date.now()) throw httpErr(404, "This upload link doesn't work (wrong key, removed or expired)");
  return r;
}

const busy = new Set<string>();

async function send(r: Row, part: Buffer, from: number): Promise<Row> {
  let out: { received: number; id?: string };
  try {
    out = await ytSendPart(await accessToken(r.brand_id, "youtube"), unseal(r.session), part, from, r.size);
  } catch (e: any) {
    // the uploader asks GET how far it got, then goes on from there
    throw httpErr(502, e instanceof YouTubeError ? e.message : "The part didn't reach YouTube");
  }
  db.db.prepare("UPDATE youtube_links SET received = ?, video_id = ? WHERE id = ?").run(out.received, out.id ?? null, r.id);
  if (out.id) db.logEvent({ brandId: r.brand_id, action: "youtube_link_uploaded", detail: { id: r.id, videoId: out.id, url: ytLongUrl(out.id), size: r.size }, actor: "system" });
  return { ...r, received: out.received, video_id: out.id ?? null };
}

/** Only one request at a time per link: two parts at once would mix up the order. */
async function alone<T>(id: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(id)) throw httpErr(409, "Another part of this file is still on its way");
  busy.add(id);
  try {
    return await fn();
  } finally {
    busy.delete(id);
  }
}

export function registerYouTubeLinkRoutes(app: Express) {
  app.post("/api/brands/:id/youtube-links", async (req, res) => void res.status(201).json(await createLink(String(req.params.id), req.body)));
  app.get("/api/brands/:id/youtube-links", (req, res) => {
    if (!db.getBrand(String(req.params.id))) throw httpErr(404, "Brand not found");
    const rows = db.db.prepare("SELECT * FROM youtube_links WHERE brand_id = ? ORDER BY expires_at DESC").all(String(req.params.id)) as unknown as Row[];
    res.json(rows.map((r) => ({ id: r.id, ...view(r), ...(r.video_id ? { videoId: r.video_id, videoUrl: ytLongUrl(r.video_id) } : {}) })));
  });
  app.delete("/api/brands/:id/youtube-links/:link", (req, res) => {
    if (!db.getBrand(String(req.params.id))) throw httpErr(404, "Brand not found");
    db.db.prepare("DELETE FROM youtube_links WHERE id = ? AND brand_id = ?").run(String(req.params.link), String(req.params.id));
    res.json({ ok: true });
  });

  // ---- the other machine: no login, only the link's own key
  app.get("/api/youtube-link/:id", async (req, res) => {
    const r = linkFor(req);
    res.json(view(r.video_id ? r : await alone(r.id, () => send(r, Buffer.alloc(0), 0))));
  });
  app.put(
    "/api/youtube-link/:id",
    (req, _res, next) => (linkFor(req), next()), // the key first, so nobody else gets a part read into memory
    express.raw({ type: () => true, limit: PART_BYTES }),
    async (req, res) => {
      const out = await alone(String(req.params.id), async () => {
        const r = linkFor(req);
        if (r.video_id) return r;
        const part = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(req.get("content-range") ?? ""));
        if (!m) throw httpErr(400, "Content-Range must be: bytes FIRST-LAST/SIZE");
        const [from, last, size] = m.slice(1).map(Number);
        if (size !== r.size) throw httpErr(400, `This link takes a file of exactly ${r.size} bytes`);
        if (from !== r.received) throw httpErr(409, `The next byte wanted is ${r.received}`);
        if (!part.length || last - from + 1 !== part.length || last >= size) throw httpErr(400, "Content-Range doesn't match the part");
        if (last !== size - 1 && part.length !== PART_BYTES) throw httpErr(400, `Every part but the last is ${PART_BYTES} bytes`);
        return send(r, part, from);
      });
      res.json(view(out));
    },
  );
  app.put(
    "/api/youtube-link/:id/thumbnail",
    (req, _res, next) => (linkFor(req), next()),
    express.raw({ type: () => true, limit: THUMB_BYTES }),
    async (req, res) => {
      const r = linkFor(req);
      if (!r.video_id) throw httpErr(409, "Send the whole video first");
      const img = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const mime = img.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg" : img.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png" : undefined;
      if (!mime) throw httpErr(400, "The thumbnail must be a JPEG or PNG");
      try {
        await ytSetThumbnail(await accessToken(r.brand_id, "youtube"), r.video_id, img, mime);
      } catch (e: any) {
        throw httpErr(502, e instanceof YouTubeError ? e.message : "The thumbnail didn't reach YouTube");
      }
      db.logEvent({ brandId: r.brand_id, action: "youtube_link_thumbnail", detail: { id: r.id, videoId: r.video_id }, actor: "system" });
      res.json({ ok: true });
    },
  );
}
