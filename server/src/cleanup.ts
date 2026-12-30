// Storage cleanup: rendered video is only needed until Instagram has it. A set number of days after a post is
// published its video and audio files are deleted; the thumbnail, images and the post itself stay, so the post still
// shows in the dashboard and calendar. Nothing unpublished is ever touched. Uploaded brand assets are never touched.
//   mediaRetentionDays  setting, default 30; 0 = keep everything
//   GET  /api/storage           usage + what a cleanup would free
//   POST /api/storage/cleanup   run it now ({ days } overrides the setting for this run)
//
// Cleanup after publish (cleanupAfterPublish setting, default on): as soon as Instagram has confirmed a publish (it
// returned the media id), the post's render folder is emptied except for a small thumbnail, and the uploaded source
// images of an as-is post are deleted from the library, unless anything else still uses them (another post that isn't
// published yet, an automation, a pin, an Etsy listing or a brand). Brand-library photos used inside template reels
// and carousels are never deleted this way. Failed or unpublished posts are never touched.
// Meta's docs: media must be on a public server "at the time of the attempt", containers expire after 24 hours, and
// nothing says the file must stay hosted after media_publish
// (https://developers.facebook.com/docs/instagram-platform/content-publishing).
import fs from "node:fs";
import path from "node:path";
import type { Express } from "express";
import type { Post } from "../../shared/types.ts";
import { HOSTED, RENDERS_DIR, UPLOADS_DIR, fileUrlFor, localPathForUrl } from "./config.ts";
import * as db from "./db.ts";
import { startJob } from "./core/jobs.ts";

const HEAVY = /\.(mp4|mov|webm|mkv|wav|mp3|m4a|aac)$/i;
const DAY = 86400_000;

export function retentionDays(): number {
  const raw = db.getSetting("mediaRetentionDays");
  const n = Number(raw);
  return raw === undefined || raw === "" || !Number.isFinite(n) ? 30 : Math.max(0, Math.min(3650, Math.round(n)));
}

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const sizeOf = (files: string[]) => files.reduce((n, f) => n + (fs.statSync(f, { throwIfNoEntry: false })?.size ?? 0), 0);

interface Plan {
  posts: { id: string; title: string; postedAt: string; bytes: number; files: string[] }[];
  orphans: { id: string; bytes: number; dir: string }[]; // render folders of posts that no longer exist
  bytes: number;
}

/** What a cleanup would delete for a given age. Read-only. */
export function planCleanup(days: number): Plan {
  const plan: Plan = { posts: [], orphans: [], bytes: 0 };
  const all = db.listPosts();
  const known = new Set(all.map((p) => p.id));
  if (days > 0) {
    const cutoff = Date.now() - days * DAY;
    for (const p of all as (Post & { mediaPurgedAt?: string })[]) {
      // only posts that are live on Instagram and old enough
      if (p.status !== "posted" || !p.postedAt || !(Date.parse(p.postedAt) <= cutoff)) continue;
      const dir = path.join(RENDERS_DIR, p.id);
      const thumb = p.thumbnailUrl ? localPathForUrl(p.thumbnailUrl.split("?")[0]) : undefined;
      const files = walk(dir).filter((f) => HEAVY.test(f) && f !== thumb);
      if (!files.length) continue;
      const bytes = sizeOf(files);
      plan.posts.push({ id: p.id, title: p.title, postedAt: p.postedAt, bytes, files });
      plan.bytes += bytes;
    }
  }
  if (fs.existsSync(RENDERS_DIR)) {
    const inUse = JSON.stringify(all); // a copy of a deleted reel still speaks with its voice file (remove-renders.ts)
    for (const e of fs.readdirSync(RENDERS_DIR, { withFileTypes: true })) {
      // a folder named like a post id whose post is gone, and that nothing has written to for a day
      if (!e.isDirectory() || known.has(e.name) || !/^[A-Za-z0-9_-]{12}$/.test(e.name) || inUse.includes(`/renders/${e.name}/`)) continue;
      const dir = path.join(RENDERS_DIR, e.name);
      const files = walk(dir);
      if (files.some((f) => Date.now() - (fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0) < DAY)) continue;
      const bytes = sizeOf(files);
      plan.orphans.push({ id: e.name, bytes, dir });
      plan.bytes += bytes;
    }
  }
  return plan;
}

export function runCleanup(days = retentionDays()): { posts: number; orphans: number; bytes: number } {
  const plan = planCleanup(days);
  let bytes = 0;
  for (const p of plan.posts) {
    // re-check at the moment of deleting: the post must still be published
    const cur = db.getPost(p.id);
    if (!cur || cur.status !== "posted") continue;
    for (const f of p.files) {
      const s = fs.statSync(f, { throwIfNoEntry: false })?.size ?? 0;
      fs.rmSync(f, { force: true });
      bytes += s;
    }
    db.updatePost(p.id, (x) => void (x.mediaPurgedAt = new Date().toISOString()));
    db.logEvent({ postId: p.id, brandId: cur.brandId, action: "media_cleaned", detail: { bytes: p.bytes, days }, actor: "system" });
  }
  for (const o of plan.orphans) {
    if (db.getPost(o.id)) continue;
    fs.rmSync(o.dir, { recursive: true, force: true });
    bytes += o.bytes;
  }
  if (bytes) console.log(`[cleanup] freed ${(bytes / 1048576).toFixed(1)} MB (${plan.posts.length} published posts, ${plan.orphans.length} leftover folders)`);
  return { posts: plan.posts.length, orphans: plan.orphans.length, bytes };
}

export function cleanupAfterPublishOn(): boolean {
  return db.getSetting("cleanupAfterPublish") !== "false";
}

/**
 * Why a published post's rendered files must stay for now, if they must: Pinterest reuses a post's rendered file for
 * its pin ("pins from posts"), so keep them while a pin for this post is still waiting to go out, or while that brand
 * may still make one. undefined = free to delete.
 */
function renderHold(post: Post): string | undefined {
  let pins: { sourcePostId?: string; status?: string; mediaUrl?: string }[] = [];
  try {
    pins = (db.db.prepare("SELECT data FROM pins").all() as { data: string }[]).map((r) => JSON.parse(r.data));
  } catch {
    /* no pins table: Pinterest never used */
  }
  const mine = pins.filter((p) => p.sourcePostId === post.id || p.mediaUrl?.includes(`/renders/${post.id}/`));
  if (mine.some((p) => p.status !== "published" && p.status !== "skipped" && p.status !== "failed")) return "a Pinterest pin made from this post hasn't been published yet";
  const b = db.getBrand(post.brandId);
  if (b?.pinterest?.enabled && (b.pinterest.fromPosts ?? true) && !mine.length) return "Pinterest makes pins from posts for this brand and hasn't made this one yet";
  return undefined;
}

/** Raw JSON of every stored row that could point at a media file (all users: ownership never limits what "in use" means). */
function referencingRows(skipPostId: string): string[] {
  const rows: string[] = [];
  const read = (sql: string) => {
    try {
      for (const r of db.db.prepare(sql).all() as { id?: string; data: string; status?: string }[]) rows.push(r.data);
    } catch {
      /* table not created yet */
    }
  };
  // posts: any other post that isn't live on Instagram yet (a published one already has its own copy there)
  try {
    for (const r of db.db.prepare("SELECT id, data FROM posts").all() as { id: string; data: string }[]) {
      if (r.id === skipPostId) continue;
      const st = (JSON.parse(r.data) as Post).status;
      if (st !== "posted") rows.push(r.data);
    }
  } catch {
    /* no posts table */
  }
  read("SELECT data FROM automations");
  read("SELECT data FROM pins");
  read("SELECT data FROM etsy_listings");
  read("SELECT data FROM brands");
  return rows;
}

const noQuery = (u: string) => u.split("?")[0];

export interface AfterPublishResult {
  removedFiles: string[];
  removedAssets: string[];
  keptAssets: { id: string; reason: string }[];
  bytes: number;
  thumbnailUrl?: string;
  keptRenders?: string; // why the rendered files were kept (the daily retention cleanup removes videos later)
}

/**
 * Remove a just-published post's media from this server (see the header). Call only after Instagram returned the media
 * id. Never throws: a cleanup problem must not turn a successful publish into a failure.
 */
export async function cleanupAfterPublish(postId: string): Promise<AfterPublishResult | undefined> {
  if (!cleanupAfterPublishOn()) return undefined;
  try {
    return await db.outsideUser(async () => {
      const post = db.getPost(postId);
      if (!post || post.status !== "posted" || !post.igMediaId) return undefined; // only after a confirmed publish
      const out: AfterPublishResult = { removedFiles: [], removedAssets: [], keptAssets: [], bytes: 0, keptRenders: renderHold(post) };
      const dir = path.join(RENDERS_DIR, post.id);

      // 1. a small thumbnail stays for history (Approve / Calendar / Library)
      const thumbSrc = out.keptRenders ? undefined : [post.thumbnailUrl, ...post.mediaUrls].map((u) => (u ? localPathForUrl(noQuery(u)) : undefined)).find((f) => f && /\.(jpe?g|png|webp)$/i.test(f) && fs.existsSync(f));
      const keep = path.join(dir, "thumb-small.jpg");
      if (thumbSrc) {
        try {
          const sharp = (await import("sharp")).default;
          const buf = await sharp(thumbSrc).rotate().resize({ width: 400, withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer();
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(keep, buf);
          out.thumbnailUrl = `${fileUrlFor(keep)}?v=${post.revision ?? 1}`;
        } catch (e: any) {
          console.warn(`[cleanup] ${post.id}: could not make the small thumbnail: ${e?.message ?? e}`);
        }
      }

      // 2. the post's own render folder (converted JPEGs, rendered video, slides, voice), except that thumbnail
      for (const f of out.keptRenders ? [] : walk(dir)) {
        if (f === keep && out.thumbnailUrl) continue;
        out.bytes += fs.statSync(f, { throwIfNoEntry: false })?.size ?? 0;
        fs.rmSync(f, { force: true });
        out.removedFiles.push(path.relative(RENDERS_DIR, f));
      }
      for (const e of !out.keptRenders && fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) if (e.isDirectory()) fs.rmSync(path.join(dir, e.name), { recursive: true, force: true });

      // 3. an as-is post's uploaded originals (images, or the video and its cover), when nothing else uses them
      const sp = post.spec as { kind?: string; sources?: { assetId: string; url: string }[]; source?: { assetId: string; url: string }; coverAssetId?: string };
      const sources = (
        sp.kind === "photo"
          ? sp.sources ?? []
          : sp.kind === "video"
            ? [sp.source, ...(sp.coverAssetId ? [{ assetId: sp.coverAssetId, url: db.getAsset(sp.coverAssetId)?.url ?? "" }] : [])].filter(Boolean)
            : []
      ) as { assetId: string; url: string }[];
      if (sources.length) {
        const rows = referencingRows(post.id);
        for (const s of sources) {
          const a = db.getAsset(s.assetId);
          if (!a) continue;
          const user = rows.find((r) => r.includes(a.id) || r.includes(noQuery(a.url)));
          if (user) {
            out.keptAssets.push({ id: a.id, reason: "still used by something that isn't published yet" });
            continue;
          }
          if (!path.resolve(a.path).startsWith(path.resolve(UPLOADS_DIR))) {
            out.keptAssets.push({ id: a.id, reason: "not a Studio upload" });
            continue;
          }
          out.bytes += fs.statSync(a.path, { throwIfNoEntry: false })?.size ?? 0;
          fs.rmSync(a.path, { force: true });
          db.deleteAssetRow(a.id);
          out.removedAssets.push(a.id);
          out.removedFiles.push(path.relative(UPLOADS_DIR, a.path));
        }
      }

      if (!out.keptRenders)
        db.updatePost(post.id, (x) => {
          delete x.uhdUrl;
          x.mediaUrls = []; // the files are gone; Instagram has the post (igPermalink)
          if (out.thumbnailUrl) x.thumbnailUrl = out.thumbnailUrl;
          else delete x.thumbnailUrl;
          (x as Post & { mediaPurgedAt?: string }).mediaPurgedAt = new Date().toISOString();
        });
      db.logEvent({
        postId: post.id,
        brandId: post.brandId,
        action: "media_cleaned",
        detail: { after: "publish", bytes: out.bytes, files: out.removedFiles, removedAssets: out.removedAssets, keptAssets: out.keptAssets, ...(out.keptRenders ? { keptRenders: out.keptRenders } : {}) },
        actor: "system",
      });
      console.log(
        `[cleanup] ${post.id} published: removed ${out.removedFiles.length} file(s), ${(out.bytes / 1048576).toFixed(1)} MB` +
          (out.removedAssets.length ? `, uploads ${out.removedAssets.join(", ")}` : "") +
          (out.keptAssets.length ? `; kept ${out.keptAssets.map((k) => k.id).join(", ")} (in use)` : "") +
          (out.keptRenders ? `; kept the rendered files: ${out.keptRenders}` : ""),
      );
      return out;
    });
  } catch (e: any) {
    console.warn(`[cleanup] after publish of ${postId} failed (post stays published): ${e?.message ?? e}`);
    return undefined;
  }
}

export function registerStorageRoutes(app: Express) {
  app.get("/api/storage", (_req, res) => {
    const days = retentionDays();
    const plan = planCleanup(days);
    res.json({
      retentionDays: days,
      cleanupAfterPublish: cleanupAfterPublishOn(),
      rendersBytes: sizeOf(walk(RENDERS_DIR)),
      uploadsBytes: sizeOf(walk(UPLOADS_DIR)),
      reclaimable: { bytes: plan.bytes, posts: plan.posts.length, orphans: plan.orphans.length },
    });
  });
  app.patch("/api/storage", (req, res) => {
    const b = req.body ?? {};
    if (b.cleanupAfterPublish !== undefined) {
      if (typeof b.cleanupAfterPublish !== "boolean") throw Object.assign(new Error("cleanupAfterPublish must be true or false"), { status: 400 });
      db.setSetting("cleanupAfterPublish", String(b.cleanupAfterPublish));
    }
    if (b.retentionDays !== undefined) {
      const n = Number(b.retentionDays);
      if (!Number.isFinite(n) || n < 0 || n > 3650) throw Object.assign(new Error("retentionDays must be 0 (keep everything) to 3650"), { status: 400 });
      db.setSetting("mediaRetentionDays", String(Math.round(n)));
    }
    res.json({ retentionDays: retentionDays(), cleanupAfterPublish: cleanupAfterPublishOn() });
  });
  app.post("/api/storage/cleanup", (req, res) => {
    const d = req.body?.days;
    const days = d === undefined ? retentionDays() : Number(d);
    if (!Number.isFinite(days) || days < 0) throw Object.assign(new Error("days must be 0 or more"), { status: 400 });
    res.json(runCleanup(days));
  });
}

/** Once a day, on a hosted Studio. */
export function startCleanupWorker() {
  startJob({ name: "cleanup", label: "Rendering: delete old videos", everyMs: DAY, firstMs: 10 * 60_000 }, () => {
    if (HOSTED && retentionDays() > 0) runCleanup(); // automatic on the server only: a PC keeps its own copies unless you press the button
  });
}
