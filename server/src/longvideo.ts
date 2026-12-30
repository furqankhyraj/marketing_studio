// Long-form YouTube videos (Post.type "video", LongVideoSpec in shared/types.ts).
//
// A long video is a parent post plus one 16:9 reel post per chapter (Post.chapterOf = the parent). Chapters are
// ordinary reels, so the scene editor, preview frames, voice-over and the render worker all work on them unchanged,
// and a chapter that fails renders again on its own. Rendering a long video:
//   1. stage "chapters": every chapter without a render of its current version is queued (the render worker takes
//      them one by one between other jobs);
//   2. when all are rendered, the parent is queued (stage "merge"): the worker joins the chapter files without
//      re-encoding the picture, lays one music bed under the whole video, ducked under the narration, and
//      normalizes loudness. The chapter start times go into the YouTube description as chapters.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { Brand, LongVideoChapter, LongVideoSpec, Post, ReelSpec, Scene } from "../../shared/types.ts";
import { COMPARE_WITH, checkLongScript, repeatsOf, type LongScriptNote, type RepeatNote } from "../../shared/long-script.ts";
import { localPathForUrl } from "./config.ts";
import * as db from "./db.ts";
import { FFMPEG, masterAudio, probeMedia } from "./audio.ts";
import { newPost, normalizeSpec } from "./posts.ts";
import { workerMode } from "./cloud-config.ts";
import { startJob } from "./core/jobs.ts";
import { freeBytes, noRoom } from "./core/disk.ts";

export const LONG_WIDTH = 1920;
export const LONG_HEIGHT = 1080;
/** Chapters keep the 1920x1080 layout and are drawn at twice the pixels: a 3840x2160 (4K) file with sharp text and drawings. */
export const LONG_SCALE = 2;
export const MAX_CHAPTERS = 40;
export const YT_MIN_CHAPTERS = 3; // YouTube shows chapters only with at least 3, each 10 s or longer, the first at 0:00
export const YT_MIN_CHAPTER_SEC = 10;

export const isLongSpec = (s: unknown): s is LongVideoSpec => !!s && typeof s === "object" && (s as { engine?: unknown }).engine === "long";
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

/** "1:05" / "1:02:03" as YouTube writes chapter times. */
export function ytTime(sec: number): string {
  const t = Math.max(0, Math.floor(sec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${String(m).padStart(2, "0")}:${s}`;
}

/**
 * The chapter list for the description ("00:00 Hook" …), or "" when YouTube wouldn't show it: fewer than 3 chapters,
 * a chapter under 10 s, or times not known yet (before the merge).
 */
export function chapterLines(chapters: LongVideoChapter[]): string {
  if (chapters.length < YT_MIN_CHAPTERS) return "";
  if (chapters.some((c) => typeof c.startSec !== "number" || typeof c.durationSec !== "number" || c.durationSec < YT_MIN_CHAPTER_SEC)) return "";
  return chapters.map((c, i) => `${ytTime(i === 0 ? 0 : c.startSec!)} ${c.title.replace(/[<>\n]/g, " ").trim()}`).join("\n");
}

/** YouTube description of a long video: the caption, then the chapters, then the hashtags (YouTube shows the first 3 above the title). */
export function longDescription(p: Pick<Post, "caption" | "hashtags" | "spec">): string {
  const parts = [(p.caption ?? "").trim()];
  const ch = isLongSpec(p.spec) ? chapterLines(p.spec.chapters) : "";
  if (ch) parts.push(ch);
  const tags = (p.hashtags ?? []).map((h) => `#${h.replace(/^#+/, "").replace(/\s+/g, "")}`).filter((h) => h.length > 1);
  if (tags.length) parts.push(tags.join(" "));
  return parts.filter(Boolean).join("\n\n");
}

// ------------------------------------------------------------------ creating

export interface ChapterInput {
  title: string;
  scenes: Partial<Scene>[];
  style?: string;
}

/** A chapter's reel spec: 16:9, the brand's look, no hook opener or retention effects (those are for Shorts), no own music. */
function chapterSpec(brand: Brand, c: ChapterInput, style: string, captionStyle: string | undefined, last: boolean): ReelSpec {
  const spec = normalizeSpec("reel", {
    width: LONG_WIDTH,
    height: LONG_HEIGHT,
    renderScale: LONG_SCALE,
    fps: 30,
    style: c.style || style,
    ...(captionStyle ? { captionStyle } : {}),
    scenes: c.scenes,
    hookPunch: false,
    progressBar: false,
    punchZooms: false,
    musicOff: true, // one music bed goes under the whole video at the merge
    ...(last ? {} : { endCardOff: true }), // the brand's end card closes the video, not every chapter
  }, brand) as ReelSpec;
  return spec;
}

function cleanChapters(v: unknown): ChapterInput[] {
  if (!Array.isArray(v) || !v.length) throw httpErr(400, "chapters[] is required: each chapter has a title and scenes[]");
  if (v.length > MAX_CHAPTERS) throw httpErr(400, `At most ${MAX_CHAPTERS} chapters`);
  return v.map((c: any, i: number) => {
    const title = String(c?.title ?? "").trim();
    if (!title) throw httpErr(400, `Chapter ${i + 1} needs a title`);
    if (!Array.isArray(c?.scenes) || !c.scenes.length) throw httpErr(400, `Chapter ${i + 1} ("${title}") needs scenes[]`);
    return { title: title.slice(0, 100), scenes: c.scenes, ...(typeof c.style === "string" && c.style ? { style: c.style } : {}) };
  });
}

/** Create a long video and its chapter posts (all drafts; nothing renders until asked). */
export function createLongVideo(brand: Brand, body: any): { video: Post; chapters: Post[]; scriptNotes: LongScriptNote[] } {
  const title = String(body?.title ?? "").trim();
  if (!title) throw httpErr(400, "title is required");
  const chapters = cleanChapters(body?.chapters);
  const style = typeof body?.style === "string" && body.style ? body.style : "cinematic";
  const captionStyle = typeof body?.captionStyle === "string" && body.captionStyle ? body.captionStyle : undefined;
  const tags = Array.isArray(body?.tags) ? [...new Set(body.tags.map((t: unknown) => String(t).replace(/^#+/, "").trim()).filter(Boolean))].slice(0, 30) as string[] : [];
  const spec: LongVideoSpec = { engine: "long", width: LONG_WIDTH, height: LONG_HEIGHT, chapters: [], ...(tags.length ? { tags } : {}) };
  const video = newPost({
    brandId: brand.id,
    type: "video",
    title: title.slice(0, 100),
    hook: title.slice(0, 100),
    caption: typeof body?.caption === "string" ? body.caption : "",
    hashtags: Array.isArray(body?.hashtags) ? body.hashtags.map(String) : [],
    spec,
    scheduledAt: typeof body?.scheduledAt === "string" && !Number.isNaN(Date.parse(body.scheduledAt)) ? body.scheduledAt : undefined,
  });
  const made = chapters.map((c, i) => {
    const p = newPost({ brandId: brand.id, type: "reel", title: `${title}: ${i + 1}. ${c.title}`.slice(0, 120), hook: c.title, spec: chapterSpec(brand, c, style, captionStyle, i === chapters.length - 1) });
    return db.updatePost(p.id, (x: Post) => {
      x.chapterOf = video.id;
      x.platforms = { instagram: false, youtube: false, tiktok: false }; // a chapter is never published by itself
    })!;
  });
  const saved = db.updatePost(video.id, (x: Post) => void ((x.spec as LongVideoSpec).chapters = made.map((p, i) => ({ postId: p.id, title: chapters[i].title }))))!;
  return { video: saved, chapters: made, scriptNotes: checkLongScript(chapters) };
}

/** The parent with its chapter posts, in order. */
export function longVideoView(id: string): { video: Post; chapters: Post[] } {
  const video = db.getPost(id);
  if (!video || !isLongSpec(video.spec)) throw httpErr(404, "Long video not found");
  const chapters = video.spec.chapters.map((c) => db.getPost(c.postId)).filter((p): p is Post => !!p);
  return { video, chapters };
}

// ------------------------------------------------------------------ not the same video again

const chapterScripts = (spec: LongVideoSpec): ChapterInput[] =>
  spec.chapters.map((c) => ({ title: c.title, scenes: (db.getPost(c.postId)?.spec as ReelSpec | undefined)?.scenes ?? [] }));

/** Where a script repeats the brand's latest approved or posted long videos (`except`: the video itself). */
export function repeatsFor(brandId: string, chapters: ChapterInput[], except?: string): RepeatNote[] {
  const past = db
    .listPosts({ brandId, type: "video" })
    .filter((p) => p.id !== except && ["approved", "publishing", "posted"].includes(p.status) && isLongSpec(p.spec))
    .slice(-COMPARE_WITH);
  return repeatsOf(chapters, past.map((p) => ({ title: p.title, chapters: chapterScripts(p.spec as LongVideoSpec) })));
}

/**
 * Why a long video can't be approved: it repeats one of the channel's last videos, or undefined when it may. YouTube
 * takes monetisation off a whole channel whose videos feel interchangeable, so there is no "approve anyway" (owner,
 * 30 Dec 2026: a strict rule, no way around it). Videos that are already approved are not touched.
 */
export function repeatBlock(p: Post): string | undefined {
  if (!isLongSpec(p.spec)) return undefined;
  const notes = repeatsFor(p.brandId, chapterScripts(p.spec), p.id);
  return notes.length ? `Too close to an earlier video on this channel: ${notes.map((n) => n.message).join(" ")} Rewrite those parts, then render it again` : undefined;
}

// ------------------------------------------------------------------ rendering

/** A chapter whose current version is rendered and can go into the merge. */
export const chapterRendered = (p: Post | undefined): boolean =>
  !!p && !!p.mediaUrls?.[0] && p.status !== "rendering" && p.status !== "failed" && /\.mp4(\?|$)/i.test(p.mediaUrls[0]);

/**
 * Start (or continue) rendering a long video. Called by enqueueRender for a long video that is not at its merge
 * stage. Chapters with no render of their current version are queued; when every chapter is rendered the merge is
 * queued instead. previewOnly: preview frames for every chapter, nothing else.
 */
export async function startLongVideo(id: string): Promise<void> {
  const { enqueueRender } = await import("./render.ts");
  const video = db.getPost(id);
  if (!video || !isLongSpec(video.spec)) return;
  const chapters = video.spec.chapters.map((c) => db.getPost(c.postId));
  if (chapters.some((c) => !c)) {
    db.updatePost(id, (x: Post) => Object.assign(x, { status: "failed", error: "A chapter of this video was deleted", renderProgress: undefined }));
    return;
  }
  if (video.previewOnly) {
    for (const c of chapters as Post[]) {
      db.updatePost(c.id, (x: Post) => void (x.previewOnly = true));
      enqueueRender(c.id, "long video chapter");
    }
    db.updatePost(id, (x: Post) => {
      delete x.previewOnly;
      x.status = x.mediaUrls?.length ? "ready" : "draft";
      x.renderProgress = undefined;
      x.error = undefined;
    });
    return;
  }
  for (const c of chapters as Post[]) if (!chapterRendered(c) && c.status !== "rendering") enqueueRender(c.id, "long video chapter");
  db.updatePost(id, (x: Post) => {
    (x.spec as LongVideoSpec).stage = "chapters";
    x.status = "rendering";
    x.error = undefined;
  });
  await advanceLongVideo(id);
}

/**
 * Move one long video forward: progress while chapters render, fail when one fails, queue the merge when all are
 * rendered. Run every few seconds by the long-videos job (hosted Studio or a Studio that renders itself).
 */
export async function advanceLongVideo(id: string): Promise<void> {
  const video = db.getPost(id);
  const spec = video?.spec;
  if (!video || video.status !== "rendering" || !isLongSpec(spec) || spec.stage !== "chapters") return;
  const chapters = spec.chapters.map((c) => db.getPost(c.postId));
  const i = chapters.findIndex((c) => !c || c.status === "failed");
  if (i >= 0) {
    const failed = chapters[i];
    db.updatePost(id, (x: Post) => {
      x.status = "failed";
      x.renderProgress = undefined;
      delete (x.spec as LongVideoSpec).stage;
      x.error = `Chapter ${i + 1} ("${spec.chapters[i]?.title ?? "?"}") ${failed ? `failed: ${failed.error ?? "render failed"}` : "was deleted"}. Fix it, then render the video again`;
    });
    return;
  }
  const done = chapters.filter(chapterRendered).length;
  if (done < chapters.length) {
    db.updatePost(id, (x: Post) => void (x.renderProgress = Math.min(0.9, (done / chapters.length) * 0.9)));
    return;
  }
  const { enqueueRender } = await import("./render.ts");
  db.updatePost(id, (x: Post) => {
    const s = x.spec as LongVideoSpec;
    s.stage = "merge";
    s.chapters = s.chapters.map((c, i) => ({ postId: c.postId, title: c.title, mediaUrl: (chapters[i] as Post).mediaUrls[0] }));
  });
  enqueueRender(id, "long video merge");
}

/** Job: move every long video that is rendering its chapters. */
export async function advanceLongVideos(): Promise<void> {
  if (workerMode()) return; // a render PC only renders what it's given
  for (const p of db.listPosts({ status: "rendering", type: "video" })) await advanceLongVideo(p.id).catch((e) => console.warn(`[long] ${p.id}: ${e?.message ?? e}`));
}

function ff(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!FFMPEG) return reject(new Error("ffmpeg not found"));
    const p = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", ...args], { windowsHide: true });
    let err = "";
    p.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err.trim()}`))));
  });
}

/** ffmpeg concat-demuxer list: one `file '…'` line per input, quotes escaped. */
export function concatList(files: string[]): string {
  return files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n") + "\n";
}

/**
 * The merge (render worker, or a Studio that renders itself): join the chapters, add the music bed, master,
 * and record where each chapter starts. Returns the finished video and a thumbnail.
 */
export async function mergeLongVideo(post: Post, outDir: string, progress: (p: number) => void): Promise<{ videoPath: string; thumbPath?: string }> {
  if (!isLongSpec(post.spec)) throw new Error("not a long video");
  const spec = post.spec;
  const files = spec.chapters.map((c, i) => {
    const f = c.mediaUrl ? localPathForUrl(c.mediaUrl) : undefined;
    if (!f || !fs.existsSync(f)) throw new Error(`chapter ${i + 1} ("${c.title}") has no rendered video on this machine`);
    return f;
  });
  fs.mkdirSync(outDir, { recursive: true });
  const starts: { startSec: number; durationSec: number }[] = [];
  let t = 0;
  let size = "";
  for (const [i, f] of files.entries()) {
    const info = await probeMedia(f);
    const d = info.durationSec;
    // the picture is copied, not re-encoded: chapters of different sizes would join into a broken file
    const wh = info.width && info.height ? `${info.width}x${info.height}` : "";
    if (size && wh && wh !== size) throw new Error(`chapter ${i + 1} ("${spec.chapters[i].title}") is ${wh} but the chapters before it are ${size}: all chapters need the same renderScale. Fix it, then render the video again`);
    size ||= wh;
    starts.push({ startSec: Math.round(t * 100) / 100, durationSec: Math.round(d * 100) / 100 });
    t += d;
  }
  // the joined file and its mastered copy exist side by side for a while
  const why = noRoom(2 * files.reduce((n, f) => n + fs.statSync(f).size, 0), 2 * 1024 ** 3, freeBytes(outDir), "joining this long video");
  if (why) throw new Error(why);
  progress(0.92);
  const list = path.join(outDir, "chapters.txt");
  fs.writeFileSync(list, concatList(files));
  const joined = path.join(outDir, "video.joined.mp4");
  const videoPath = path.join(outDir, "video.mp4");
  // same renderer, size, fps and audio format for every chapter: the streams are copied, nothing re-encoded
  await ff(["-f", "concat", "-safe", "0", "-i", list, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", "-y", joined]);
  progress(0.95);
  let music: { path: string; volume: number } | undefined;
  if (!spec.musicOff) {
    const { autoMusicFor, musicFileFor } = await import("./music.ts");
    const ref = spec.music?.src || spec.music?.trackId ? spec.music : await autoMusicFor(post).catch(() => undefined);
    const mp = ref ? await musicFileFor(ref, outDir).catch(() => undefined) : undefined;
    if (mp) music = { path: mp, volume: typeof ref?.volume === "number" ? ref.volume : db.getSettings().musicVolume };
  }
  if (music) await masterAudio({ videoPath: joined, outPath: videoPath, music, duckUnderVideo: true });
  else fs.renameSync(joined, videoPath);
  fs.rmSync(joined, { force: true });
  progress(0.99);
  const thumbPath = path.join(outDir, "thumb.jpg");
  await ff(["-ss", String(Math.min(2, Math.max(0, t / 2))), "-i", videoPath, "-frames:v", "1", "-vf", "scale=640:-2", "-y", thumbPath]).catch(() => undefined);
  db.updatePost(post.id, (x: Post) => {
    const s = x.spec as LongVideoSpec;
    s.chapters = s.chapters.map((c, i) => ({ ...c, ...(starts[i] ?? {}) }));
    delete s.stage;
  });
  return { videoPath, thumbPath: fs.existsSync(thumbPath) ? thumbPath : undefined };
}


// ------------------------------------------------------------------ routes

/** /api/long-videos: list, create, read. Rendering, preview frames, approval and publishing use the normal post routes. */
export function registerLongVideoRoutes(app: import("express").Express) {
  const brandOr404 = (id: string) => {
    const b = db.getBrand(id);
    if (!b) throw httpErr(404, "Brand not found");
    return b;
  };
  app.get("/api/long-videos", (req, res) => {
    const brandId = typeof req.query.brandId === "string" ? req.query.brandId : undefined;
    const list = db.listPosts({ type: "video", ...(brandId ? { brandId } : {}) }).reverse(); // newest first
    res.json(
      list.map((video) => {
        const chapters = isLongSpec(video.spec) ? video.spec.chapters.map((c) => db.getPost(c.postId)) : [];
        return { video, chapterCount: chapters.length, renderedChapters: chapters.filter(chapterRendered).length };
      }),
    );
  });
  app.post("/api/long-videos", async (req, res) => {
    const b = brandOr404(String(req.body?.brandId ?? ""));
    const made = createLongVideo(b, req.body ?? {});
    if (req.body?.render === true || req.body?.preview === true) {
      const { enqueueRender } = await import("./render.ts");
      if (req.body?.preview === true) db.updatePost(made.video.id, (x: Post) => void (x.previewOnly = true));
      enqueueRender(made.video.id, "long video");
    }
    res.status(201).json({ ...longVideoView(made.video.id), scriptNotes: made.scriptNotes }); // advice only: nothing is refused
  });
  // a script being written, against the channel's last videos (plain text comparison, nothing is saved)
  app.post("/api/long-videos/compare", (req, res) => {
    const b = brandOr404(String(req.body?.brandId ?? ""));
    res.json({ repeats: repeatsFor(b.id, cleanChapters(req.body?.chapters)) });
  });
  app.get("/api/long-videos/:id", (req, res) => {
    const v = longVideoView(String(req.params.id));
    const open = !["approved", "publishing", "posted"].includes(v.video.status);
    res.json({ ...v, ...(open ? { held: repeatBlock(v.video) } : {}) });
  });
  startJob({ name: "long-videos", label: "Long videos: queue the merge when every chapter is rendered", everyMs: 10_000, logTag: "long", skipsOnRenderPc: true }, advanceLongVideos);
}

/** Delete a long video's chapter posts and their renders (the video itself is deleted by the caller). */
export function deleteChapters(video: Post, rendersDir: string) {
  if (!isLongSpec(video.spec)) return;
  for (const c of video.spec.chapters) {
    const p = db.getPost(c.postId);
    if (!p || p.chapterOf !== video.id) continue;
    db.deletePostRow(p.id);
    fs.rmSync(path.join(rendersDir, p.id), { recursive: true, force: true });
  }
}
