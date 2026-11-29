// Storage cleanup: rendered video is only needed until Instagram has it. A set number of days after a post is
// published its video and audio files are deleted; the thumbnail, images and the post itself stay, so the post still
// shows in the dashboard and calendar. Nothing unpublished is ever touched. Uploaded brand assets are never touched.
//   mediaRetentionDays  setting, default 30; 0 = keep everything
//   GET  /api/storage           usage + what a cleanup would free
//   POST /api/storage/cleanup   run it now ({ days } overrides the setting for this run)
import fs from "node:fs";
import path from "node:path";
import type { Express } from "express";
import type { Post } from "../../shared/types.ts";
import { HOSTED, RENDERS_DIR, UPLOADS_DIR, localPathForUrl } from "./config.ts";
import * as db from "./db.ts";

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
    for (const e of fs.readdirSync(RENDERS_DIR, { withFileTypes: true })) {
      // a folder named like a post id whose post is gone, and that nothing has written to for a day
      if (!e.isDirectory() || known.has(e.name) || !/^[A-Za-z0-9_-]{12}$/.test(e.name)) continue;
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

export function registerStorageRoutes(app: Express) {
  app.get("/api/storage", (_req, res) => {
    const days = retentionDays();
    const plan = planCleanup(days);
    res.json({
      retentionDays: days,
      rendersBytes: sizeOf(walk(RENDERS_DIR)),
      uploadsBytes: sizeOf(walk(UPLOADS_DIR)),
      reclaimable: { bytes: plan.bytes, posts: plan.posts.length, orphans: plan.orphans.length },
    });
  });
  app.patch("/api/storage", (req, res) => {
    const n = Number(req.body?.retentionDays);
    if (!Number.isFinite(n) || n < 0 || n > 3650) throw Object.assign(new Error("retentionDays must be 0 (keep everything) to 3650"), { status: 400 });
    db.setSetting("mediaRetentionDays", String(Math.round(n)));
    res.json({ retentionDays: retentionDays() });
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
  const tick = () => {
    try {
      if (HOSTED && retentionDays() > 0) runCleanup(); // automatic on the server only: a PC keeps its own copies unless you press the button
    } catch (e: any) {
      console.warn("[cleanup]", e?.message ?? e);
    }
  };
  setTimeout(tick, 10 * 60_000).unref?.();
  setInterval(tick, DAY).unref?.();
}
