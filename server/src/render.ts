// Render queue: one render at a time. Dispatches to renderer/ (Remotion) or hyperframes/ (HTML) and
// optionally generates a voiceover + word captions with voice/ before rendering Remotion reels.
import path from "node:path";
import fs from "node:fs";
import type { AudioReview, Post, ReelSpec, CarouselSpec, HtmlReelSpec } from "../../shared/types.ts";
import { RENDERS_DIR, DATA_DIR, HOSTED, fileUrlFor, localPathForUrl } from "./config.ts";
import { getPost, updatePost, listPosts, getSettings, secrets, getBrand, outsideUser } from "./db.ts";
import { narrationFor, brandLanguage } from "./language.ts";
import { loadRenderer, loadHyperframes, loadVoice, tryLoad, type VoiceModule } from "./engines.ts";
import { normalizeReelRecipe } from "../../shared/reel-recipe.ts";
import { spawnSync } from "node:child_process";
import { isCarouselSpec, isHtmlSpec } from "./posts.ts";
import { attachAutoMusic, prepareHtmlVoice, rendererSpec, masterRender, FFMPEG } from "./audio.ts";
import { reviewAudio } from "./audio-review.ts";
import { pictureBlock, queuePictureReview } from "./picture-review.ts";
import { audioBlock } from "./audio-review-core.ts";
import { renderImageOutputs } from "./imagepost.ts";
import { isPhotoSpec, runPhotoJob } from "./photopost.ts";
import { isVideoAsIsSpec, runVideoJob } from "./videopost.ts";
import { startJob } from "./core/jobs.ts";
import { goesToYouTube } from "./video-channels.ts";
import { make1080Copy, splitUhd, UHD_SCALE } from "./uhd.ts";
import { freeBytes, noRoom } from "./core/disk.ts";
import { workerMode } from "./cloud-config.ts";
import { asBrandOwner } from "./core/user-settings.ts";
import { isLongSpec, mergeLongVideo, startLongVideo } from "./longvideo.ts";
import { runDone, runFailed, runNote, runProgress, runQueued, runStarted, runStopped, runSuperseded } from "./render-runs.ts";

const queue: string[] = [];
let running: string | undefined;
const rerun = new Set<string>();

/** Put a post in the render queue. `via` names the feature that asked (shown on Company → Renders). */
export const WORKER_JOB = "render worker job";
export function enqueueRender(postId: string, via?: string): Post | undefined {
  const waiting = getPost(postId);
  if (waiting?.drawing) {
    // its world isn't drawn yet (drawn-story.ts): it renders as soon as it is
    return updatePost(postId, (x) => void (x.drawing = { ...waiting.drawing!, render: true }));
  }
  const p = updatePost(postId, (x) => {
    x.status = "rendering";
    x.renderProgress = 0;
    x.error = undefined;
    // a render PC has no channel logins: there the hosted Studio's answer comes with the job
    if (via !== WORKER_JOB) {
      if (x.type === "reel" && !x.chapterOf && goesToYouTube(x)) x.uhd = true;
      else delete x.uhd;
    }
  });
  if (!p) return undefined;
  if (isPhotoSpec(p.spec)) {
    // the owner's own design: converted right here (hosted or not), never sent to the renderer or the render PC
    outsideUser(() => setImmediate(() => void runPhotoJob(postId)));
    return p;
  }
  if (isVideoAsIsSpec(p.spec)) {
    outsideUser(() => setImmediate(() => void runVideoJob(postId))); // own finished video: checked here, never re-rendered
    return p;
  }
  if (isLongSpec(p.spec) && p.spec.stage !== "merge") {
    // a long video renders its chapters first (longvideo.ts); the merge is queued here once they are all done
    outsideUser(() => setImmediate(() => void startLongVideo(postId).catch((e) => console.warn(`[long] ${postId}: ${e?.message ?? e}`))));
    return p;
  }
  runQueued(postId, via);
  if (running === postId || leases.has(postId)) rerun.add(postId); // edited while rendering: render again with the new spec when this one ends
  else if (!queue.includes(postId)) queue.push(postId);
  outsideUser(() => setImmediate(pump));
  return p;
}
/** The owner's own 4K file (videopost.ts) waits here for its 1080p copy: this server may have no ffmpeg, the render PC does. */
export function queueCopy(postId: string) {
  runQueued(postId, "1080p copy of a 4K video");
  if (!queue.includes(postId)) queue.push(postId);
  outsideUser(() => setImmediate(pump));
}

/** Jobs the render PCs hold right now (hosted), or the one this server renders. */
export function activeJobs(): { postId: string; worker: string; since: string; lastHeardAt: string }[] {
  if (HOSTED) return [...leases].map(([postId, l]) => ({ postId, worker: l.worker, since: new Date(l.since).toISOString(), lastHeardAt: new Date(l.at).toISOString() }));
  return running ? [{ postId: running, worker: "this server", since: runningSince, lastHeardAt: new Date().toISOString() }] : [];
}
let runningSince = new Date().toISOString();

export function queueState() {
  if (HOSTED) return { running: [...leases.keys()][0], queued: [...queue], mode: "remote" as const, workerOnline: workerOnline(), workerSeenAt: workerSeenAt ? new Date(workerSeenAt).toISOString() : undefined };
  return { running, queued: [...queue] };
}

// ---- hosted mode: this server does not render. Jobs wait here until the render PC claims them (remote-render.ts).
const leases = new Map<string, { worker: string; at: number; since: number }>();
const took = (since: number) => `${((Date.now() - since) / 60_000).toFixed(1)} min`;
const LEASE_MS = 120_000; // a claimed job with no progress report for this long goes back to the queue
/** Long videos and their chapters are too heavy for the server: they wait for the render PC. */
export const backupCanRender = (p: Post) => !p.chapterOf && !isLongSpec(p.spec);
export const backupWaiting = () => queue.filter((id) => { const p = getPost(id); return p?.status === "rendering" && backupCanRender(p); }).length;
const backupWorkers = new Set<string>();
/** Names the server's own backup worker, so its jobs can be told from the render PC's. */
export const markBackup = (worker: string) => void backupWorkers.add(worker);
// by host name too (set by studio-worker-run): after a restart of this server the worker reports on its running job before
// it claims again, and must not be taken for the render PC
export const isBackup = (worker: string) => backupWorkers.has(worker) || worker.startsWith("studio-server-");
export const backupBusy = () => [...leases.values()].some((l) => isBackup(l.worker));
let workerSeenAt = 0;
export const workerOnline = () => Date.now() - workerSeenAt < 45_000;
function expireLeases() {
  for (const [id, l] of leases) {
    if (Date.now() - l.at < LEASE_MS) continue;
    leases.delete(id);
    rerun.delete(id);
    if (getPost(id)?.status === "rendering" && !queue.includes(id)) queue.unshift(id);
    runNote(id, `No word from ${l.worker} for ${Math.round((Date.now() - l.at) / 1000)} s: job returned to the queue`, "warn", true);
    console.warn(`[render] ${id}: the render PC went quiet, job returned to the queue`);
  }
}
if (HOSTED) startJob({ name: "render-leases", label: "Rendering: take back jobs when the render PC goes quiet", everyMs: 20_000, logTag: "render" }, expireLeases);

/** The render PC asks for work. Returns the next post that needs rendering, or undefined. */
export function claimRemote(worker: string, canRender: (p: Post) => boolean = () => true): Post | undefined {
  workerSeenAt = Date.now();
  expireLeases();
  for (let i = 0; i < queue.length; ) {
    const id = queue[i];
    const p = getPost(id);
    if (!p || p.status !== "rendering") {
      queue.splice(i, 1); // deleted or no longer waiting
      runStopped(id, p ? `Left the queue: the post is no longer waiting to render (now "${p.status}")` : "Left the queue: the post was deleted");
      continue;
    }
    if (!canRender(p)) {
      i++; // stays queued for a machine that can do it
      continue;
    }
    queue.splice(i, 1);
    leases.set(id, { worker, at: Date.now(), since: Date.now() });
    runStarted(id, worker);
    console.log(`[render] ${id}: given to the render worker (${p.type}, brand ${p.brandId}), ${queue.length} more waiting`);
    return p;
  }
  return undefined;
}
/**
 * Does `worker` hold this job? Also renews its lease. A job whose lease was lost while the worker was still on it (a
 * redeploy restarted this server, or a slow upload outlived LEASE_MS and the job went back to the queue) is given back
 * to that worker as long as no other worker took it meanwhile: the render it is about to deliver is not thrown away
 * and done again from the start.
 */
function holds(id: string, worker: string): boolean {
  const l = leases.get(id);
  if (l) {
    if (l.worker !== worker) return false;
    l.at = Date.now();
    return true;
  }
  if (!worker || worker === "worker" || getPost(id)?.status !== "rendering") return false;
  const i = queue.indexOf(id);
  if (i >= 0) queue.splice(i, 1);
  leases.set(id, { worker, at: Date.now(), since: Date.now() });
  console.log(`[render] ${id}: still being rendered by ${worker} after its lease was lost: kept with it`);
  runNote(id, `${worker} was still on it after its lease was lost (server restart or slow upload): kept with it`);
  runStarted(id, worker);
  return true;
}
/** A file of a job arrived from the render PC: the job is alive, keep its lease (older workers send no worker name). */
export function remoteTouch(id: string, worker: string): void {
  workerSeenAt = Date.now();
  const l = leases.get(id);
  if (l && (worker === "worker" || l.worker === worker)) l.at = Date.now();
  else if (!l) holds(id, worker);
}
/** Progress from the render PC. false = the job is no longer its to finish (deleted, taken back). */
export function remoteProgress(id: string, worker: string, p: number): boolean {
  workerSeenAt = Date.now();
  if (!holds(id, worker)) return false;
  progress(id, Math.min(0.99, p));
  return true;
}
export function remoteComplete(id: string, worker: string, r: { revision: number; spec?: unknown; mediaUrls: string[]; thumbnailUrl?: string; coverUrl?: string; audioReview?: AudioReview; previewUrls?: string[]; uhdUrl?: string }): { ok: boolean; requeued?: boolean } {
  workerSeenAt = Date.now();
  if (!holds(id, worker)) return { ok: false };
  console.log(`[render] ${id}: result received after ${took(leases.get(id)!.since)}`);
  leases.delete(id);
  const cur = getPost(id);
  if (!cur) return { ok: false };
  // edited while the PC was rendering: that result is for an older version, render again
  if (rerun.delete(id) || (r.revision && cur.revision !== r.revision)) {
    runSuperseded(id, `Result received, but the post was edited meanwhile (now revision ${cur.revision}): rendering again`);
    enqueueRender(id, "edited while rendering");
    return { ok: true, requeued: true };
  }
  if (r.previewUrls?.length) return finishPreview(id, r.previewUrls), runDone(id, `Preview frames received (${r.previewUrls.length})`), { ok: true };
  if (r.spec) updatePost(id, (x) => void (x.spec = r.spec));
  const verdicts = (r.spec as any)?.mediaSafety;
  if (verdicts && typeof verdicts === "object") import("./image-safety.ts").then((m) => m.rememberVerdicts(cur.brandId, verdicts)).catch(() => undefined);
  // the worker's audio check for this render (an older worker sends none: the reel then can't be approved until rendered again)
  updatePost(id, (x) => {
    if (r.audioReview && r.audioReview.revision === x.revision) x.audioReview = r.audioReview;
    else if (x.audioReview && x.audioReview.revision !== x.revision) delete x.audioReview;
  });
  if (isVideoAsIsSpec(cur.spec)) finish(id, r.mediaUrls, cur.thumbnailUrl, cur.uhdUrl); // only its 1080p copy was made there
  else finish(id, r.mediaUrls, r.thumbnailUrl, r.uhdUrl);
  const after = getPost(id);
  runDone(id, `Result received: ${r.mediaUrls.length} file${r.mediaUrls.length === 1 ? "" : "s"}${r.coverUrl ? " + cover" : ""}${after?.status === "approved" ? ", approved" : ""}${after?.error ? `. Held: ${after.error}` : ""}`);
  // the branded cover the render PC made with this render (newer workers only; older ones send none)
  if (r.coverUrl)
    updatePost(id, (x) => {
      x.coverUrl = r.coverUrl;
      x.coverRevision = x.revision;
    });
  return { ok: true };
}
export function remoteFail(id: string, worker: string, error: string): boolean {
  workerSeenAt = Date.now();
  if (!holds(id, worker)) return false;
  console.warn(`[render] ${id}: failed after ${took(leases.get(id)!.since)}: ${error.slice(0, 300)}`);
  leases.delete(id);
  if (rerun.delete(id)) return runSuperseded(id, `Failed, but the post was edited meanwhile: rendering again. Error: ${error.slice(0, 500)}`), void enqueueRender(id, "edited while rendering"), true;
  runFailed(id, error);
  updatePost(id, (x) => {
    x.status = "failed";
    delete x.approvedPending;
    x.error = `Render failed: ${error}`;
    x.renderProgress = undefined;
  });
  return true;
}

/** On boot: re-queue posts left in "rendering" by a previous process. */
export function resumeRenderQueue() {
  for (const p of listPosts({ status: "rendering", includeChapters: true })) {
    if (workerMode()) {
      // a copy of a job this worker was stopped in: the hosted Studio has given that job out again, and rendering the
      // copy would deliver nothing and keep this worker from asking for work
      updatePost(p.id, (x) => {
        x.status = "draft";
        x.renderProgress = undefined;
      });
      console.log(`[render-worker] dropped the unfinished copy of ${p.id}: the hosted Studio hands that job out again`);
      continue;
    }
    runNote(p.id, "Studio restarted: queued again");
    enqueueRender(p.id, "server restart");
  }
}

/**
 * Posts that say "rendering" but that no queue, lease or render holds: e.g. a /render that reached an old server
 * process during a redeploy, whose in-memory queue went with it. Such a post would wait at 0% forever. Seen twice in
 * a row (so a job being handed over right now isn't counted), it goes back in the queue. Photo / as-is video jobs
 * run in-process and long videos advance in longvideo.ts: those are left alone.
 */
const orphanSuspects = new Set<string>();
export function requeueOrphans(): string[] {
  if (HOSTED) expireLeases();
  const seen = new Set<string>();
  const requeued: string[] = [];
  for (const p of listPosts({ status: "rendering", includeChapters: true })) {
    if (isPhotoSpec(p.spec) || isVideoAsIsSpec(p.spec) || (isLongSpec(p.spec) && p.spec.stage !== "merge")) continue;
    if (queue.includes(p.id) || running === p.id || leases.has(p.id) || rerun.has(p.id)) continue;
    seen.add(p.id);
    if (!orphanSuspects.has(p.id)) continue;
    console.warn(`[render] ${p.id}: was "rendering" with no render job behind it: queued again`);
    runQueued(p.id, "stuck post re-queued");
    runNote(p.id, `Was "rendering" with no job behind it: queued again`, "warn");
    queue.push(p.id);
    requeued.push(p.id);
    seen.delete(p.id);
  }
  orphanSuspects.clear();
  for (const id of seen) orphanSuspects.add(id);
  if (requeued.length) outsideUser(() => setImmediate(pump));
  return requeued;
}
startJob({ name: "render-orphans", label: "Rendering: re-queue posts stuck in \"rendering\" with no job behind them", everyMs: 60_000, logTag: "render" }, () => void requeueOrphans());

async function pump() {
  if (HOSTED) return; // rendered by the render PC
  if (running) return;
  const id = queue.shift();
  if (!id) return;
  running = id;
  runningSince = new Date().toISOString();
  runStarted(id, "this server");
  try {
    await asBrandOwner(getPost(id)?.brandId, () => renderOne(id));
    const p = getPost(id);
    if (p?.status === "failed") runFailed(id, p.error?.replace(/^Render failed: /, "") || "Render failed");
    else if (!rerun.has(id)) runDone(id);
  } catch (e: any) {
    runFailed(id, String(e?.message ?? e));
    console.error(`[render] ${id} failed:`, e?.message ?? e);
    updatePost(id, (x) => {
      x.status = "failed";
      delete x.approvedPending;
      x.error = `Render failed: ${e?.message ?? e}`;
      x.renderProgress = undefined;
    });
  } finally {
    running = undefined;
    if (rerun.delete(id)) {
      runSuperseded(id, "The post was edited while rendering: rendering again");
      enqueueRender(id, "edited while rendering");
    }
    outsideUser(() => setImmediate(pump));
  }
}

let lastProgressWrite = 0;
function progress(id: string, p: number) {
  runProgress(id, p);
  const now = Date.now();
  if (now - lastProgressWrite < 500 && p < 1) return;
  lastProgressWrite = now;
  updatePost(id, (x) => {
    if (x.status === "rendering") x.renderProgress = Math.max(0, Math.min(1, p));
  });
}

export async function configureVoice(v: VoiceModule) {
  try {
    v.configure?.({ pexelsApiKey: secrets.pexels(), pixabayApiKey: secrets.pixabay(), geminiApiKey: secrets.gemini() ?? "", ffmpegPath: FFMPEG, dataDir: DATA_DIR });
  } catch {
    /* optional */
  }
}

/** Synthesize narration for scenes with voiceoverText; stretch durations; add word captions. */
async function addVoiceover(spec: ReelSpec, outDir: string, brandId?: string, fitLength = true): Promise<ReelSpec> {
  const s = getSettings();
  const lines = spec.scenes.filter((sc) => sc.voiceoverText?.trim());
  if (!s.autoVoiceover || !lines.length || spec.voiceover?.src) return spec;
  const v = await tryLoad(loadVoice);
  if (!v) return spec;
  try {
    await configureVoice(v);
    const voDir = path.join(outDir, "voice");
    fs.mkdirSync(voDir, { recursive: true });
    const vo = narrationFor(spec, brandId ? getBrand(brandId) : undefined, s.voice); // always a Google AI Studio voice
    const res = await v.synthesizeScenes(
      lines.map((sc) => ({ id: sc.id, text: sc.voiceoverText!.trim(), captionText: sc.captionText })),
      { voice: vo.voice, lang: vo.lang, style: brandId ? getBrand(brandId)?.brain?.voiceStyle : undefined, outDir: voDir },
    );
    // Move/copy audio into the render dir so it is served under /files
    let audioPath = res.path;
    if (!path.resolve(audioPath).startsWith(path.resolve(DATA_DIR))) {
      const dest = path.join(voDir, "narration" + (path.extname(audioPath) || ".wav"));
      fs.copyFileSync(audioPath, dest);
      audioPath = dest;
    }
    // Keep the reel near the brand's length: a narration that overruns it is sped up a little, at most 1.08x
    // (pitch kept by atempo), and its scene timings are scaled to match. More than that makes the voice sound
    // robotic (owner, Dec 2026), so a longer narration makes a longer reel instead.
    const budgetMs = (normalizeReelRecipe(brandId ? getBrand(brandId)?.reelRecipe : undefined).maxSeconds - 3) * 1000;
    const narrMs = Math.max(0, ...res.scenes.map((t) => t.endMs));
    const tempo = fitLength ? Math.min(1.08, narrMs / budgetMs) : 1; // a long video's chapter is as long as its narration
    if (tempo > 1.03 && FFMPEG) {
      const fast = path.join(voDir, "narration-fit.wav");
      const r = spawnSync(FFMPEG, ["-y", "-v", "error", "-i", audioPath, "-filter:a", `atempo=${tempo.toFixed(3)}`, fast]);
      if (r.status === 0 && fs.existsSync(fast)) {
        audioPath = fast;
        res.scenes = res.scenes.map((t) => ({ ...t, startMs: t.startMs / tempo, endMs: t.endMs / tempo }));
      }
    }
    // Stretch scenes. The narration is concatenated in scene order; scenes without narration keep their
    // duration and are inserted as gaps, so we rebuild the timeline: each narrated scene lasts its span + padding.
    const PAD = 0.35;
    const timing = new Map(res.scenes.map((t) => [t.id, t]));
    const sceneStartMs = new Map<string, number>(); // video timeline start for each scene
    let videoMs = 0;
    const segs: { audioStart: number; audioEnd: number; videoStart: number }[] = [];
    const scenes = spec.scenes.map((sc) => {
      const t = timing.get(sc.id);
      let dur = sc.durationSec;
      if (t) {
        dur = Math.max(1.5, (t.endMs - t.startMs) / 1000 + PAD);
        segs.push({ audioStart: t.startMs, audioEnd: t.endMs, videoStart: videoMs });
      }
      sceneStartMs.set(sc.id, videoMs);
      videoMs += dur * 1000;
      return { ...sc, durationSec: Math.round(dur * 100) / 100 };
    });
    const next: ReelSpec = { ...spec, scenes, voiceover: { src: fileUrlFor(audioPath) } };
    // The renderer plays the narration as one track from t=0, so offsets only line up exactly when
    // narrated scenes are contiguous from the start. That is the planner's normal output.
    try {
      const words = await v.transcribeWords(audioPath, { lang: vo.lang });
      if (Array.isArray(words) && words.length) {
        next.captions = words.map((w) => {
          // map audio time → video time via the segment containing it
          const seg = segs.find((g) => w.startMs >= g.audioStart - 50 && w.startMs <= g.audioEnd + 50);
          const shift = seg ? seg.videoStart - seg.audioStart : 0;
          return { text: w.text, startMs: Math.max(0, w.startMs + shift), endMs: Math.max(0, w.endMs + shift) };
        });
      }
    } catch (e: any) {
      console.warn("[render] transcribeWords failed:", e?.message ?? e);
    }
    return next;
  } catch (e: any) {
    // no fallback voice and no silent reel: the post fails and shows why (owner, 14 Dec 2026)
    throw new Error(`Voice-over failed: ${e?.message ?? e}`);
  }
}

async function renderOne(id: string) {
  const post = getPost(id);
  if (!post) return;
  const outDir = path.join(RENDERS_DIR, post.id, `r${post.revision}`);
  fs.mkdirSync(outDir, { recursive: true });
  let spec = post.spec as any;
  if (isVideoAsIsSpec(spec)) {
    // the owner's own 4K video: YouTube gets it untouched, the other apps this 1080p copy
    const own = localPathForUrl((post.uhdUrl ?? "").split("?")[0]);
    if (!own || !fs.existsSync(own)) throw new Error("the 4K video is missing from the media library");
    const copy = path.join(outDir, "reel.mp4");
    await make1080Copy(FFMPEG, own, copy);
    finish(id, [fileUrlFor(copy)], post.thumbnailUrl, post.uhdUrl);
    return;
  }
  // Arabic brands: stamp the language on the post so the renderer uses Naskh (not the Urdu Lateef) for Arabic script.
  if (spec && typeof spec === "object" && !spec.language && brandLanguage(getBrand(post.brandId)) === "ar") {
    spec.language = "ar";
    updatePost(id, (x) => void (x.spec.language = "ar"));
  }

  // family-safe pictures only: failing pictures are swapped for others of the same post (image-safety.ts)
  if (spec && typeof spec === "object" && !isLongSpec(spec) && !post.previewOnly) {
    const { guardSpecPictures } = await import("./image-safety.ts");
    const safe = await guardSpecPictures(post.brandId, spec);
    if (safe !== spec) {
      spec = safe;
      updatePost(id, (x) => void (x.spec = safe));
    }
  }

  if (isLongSpec(spec)) {
    // long video: join the rendered chapters, add the music bed (longvideo.ts)
    const r = await mergeLongVideo(post, outDir, (p) => progress(id, p));
    finish(id, [fileUrlFor(r.videoPath)], r.thumbPath ? fileUrlFor(r.thumbPath) : undefined);
    return;
  }

  if (post.type === "image") {
    // single 4:5 graphic (Remotion still) → image.jpg + thumb.jpg
    const r = await renderImageOutputs(post, outDir, (p) => progress(id, p));
    finish(id, r.urls, r.thumb);
    return;
  }

  if (post.type === "carousel" || isCarouselSpec(spec)) {
    const r = await loadRenderer();
    progress(id, 0.1);
    const { imagePaths } = await r.renderCarousel(spec as CarouselSpec, outDir);
    if (!imagePaths?.length) throw new Error("renderer returned no slides");
    const urls = imagePaths.map(fileUrlFor);
    finish(id, urls, urls[0]);
    return;
  }

  if (spec?.engine === "clip") {
    // clip cut from a long video (clips agent): ffmpeg cut/reframe → Remotion ClipReel → mastering
    if (post.uhd) roomFor4K(((spec.endMs ?? 0) - (spec.startMs ?? 0)) / 1000, outDir, "this 4K clip");
    const res = await (await import("./clips.ts")).renderClipPost(id, outDir, (p) => progress(id, p), post.uhd ? UHD_SCALE : 1);
    await reviewAudio(id, res.videoPath);
    await finishReel(id, res, !!post.uhd);
    return;
  }

  if (isHtmlSpec(spec)) {
    const h = await loadHyperframes();
    await attachAutoMusic(id);
    const html = await prepareHtmlVoice(id, (getPost(id)?.spec ?? spec) as HtmlReelSpec, outDir, h);
    if (post.uhd) roomFor4K(html.durationSec, outDir, "this 4K reel");
    const res = await h.renderHtmlReel(html, outDir, (p) => progress(id, p * 0.97), post.uhd ? { uhd: true } : undefined);
    await masterRender(id, res.videoPath); // mux voice + music, loudness-normalize
    await reviewAudio(id, res.videoPath); // listen to it before anyone can approve it
    await finishReel(id, res, !!post.uhd);
    return;
  }

  // Remotion reel / story
  const r = await loadRenderer();
  if (getPost(id)?.previewOnly && r.renderPreview) {
    // "Preview frames": a few stills from the written script, so the owner can fix the look before the full render
    const files = await r.renderPreview(rendererSpec((getPost(id)?.spec ?? spec) as ReelSpec), path.join(outDir, "preview"));
    finishPreview(id, files.map((f) => `${fileUrlFor(f)}?v=${post.revision ?? 1}`));
    return;
  }
  await attachAutoMusic(id);
  let reel = (getPost(id)?.spec ?? spec) as ReelSpec;
  const voiced = await addVoiceover(reel, outDir, post.brandId, !post.chapterOf);
  if (voiced !== reel) {
    reel = voiced;
    updatePost(id, (x) => {
      // Save only what the voice step produced, onto the LATEST spec: an edit made while this render ran
      // (style, media, music…) must not be overwritten by the copy this render started with.
      const cur = x.spec as ReelSpec | undefined;
      const same = !!cur && Array.isArray(cur.scenes) && cur.scenes.length === voiced.scenes.length && cur.scenes.every((s, i) => (s.voiceoverText ?? "") === (voiced.scenes[i].voiceoverText ?? ""));
      if (!cur || !Array.isArray(cur.scenes)) x.spec = voiced;
      else if (same) {
        cur.voiceover = voiced.voiceover;
        cur.captions = voiced.captions;
        cur.scenes = cur.scenes.map((s, i) => ({ ...s, durationSec: voiced.scenes[i].durationSec }));
      } // narration text changed meanwhile → keep the edit; the next render makes a fresh voiceover
    });
  }
  // voice + music are mixed after the render (ducking + loudness normalization), not by Remotion
  // 4K: long video chapters by their own renderScale, reels when they go to YouTube (post.uhd)
  const scale = post.chapterOf ? (reel.renderScale && reel.renderScale > 1 ? reel.renderScale : undefined) : post.uhd ? UHD_SCALE : undefined;
  if (scale) roomFor4K(reel.scenes.reduce((n, s) => n + s.durationSec, 0), outDir, post.chapterOf ? "this 4K chapter" : "this 4K reel");
  const res = await r.renderReel({ ...rendererSpec(reel), renderScale: scale }, outDir, (p) => progress(id, p));
  await masterRender(id, res.videoPath);
  await reviewAudio(id, res.videoPath);
  await finishReel(id, res, !!post.uhd && !post.chapterOf);
}

/** About 4 MB per second of 4K, twice (the render and its mastered copy), with 2 GB left over. */
function roomFor4K(seconds: number, dir: string, what: string) {
  const why = noRoom(8 * 1024 ** 2 * Math.max(0, seconds), 2 * 1024 ** 3, freeBytes(dir), what);
  if (why) throw new Error(why);
}

/** A rendered reel is done. Drawn in 4K: that file is kept for YouTube and the post gets a 1080p copy. */
async function finishReel(id: string, res: { videoPath: string; thumbnailPath?: string }, uhd: boolean) {
  const big = uhd ? await splitUhd(FFMPEG, res.videoPath) : undefined;
  finish(id, [fileUrlFor(res.videoPath)], res.thumbnailPath ? fileUrlFor(res.thumbnailPath) : undefined, big ? fileUrlFor(big) : undefined);
}

/** Preview stills are done: back to where the post was (a reel it already had stays ready), nothing to approve yet. */
export function finishPreview(id: string, urls: string[]) {
  updatePost(id, (x) => {
    x.previewFrames = { urls, revision: x.revision ?? 1 };
    delete x.previewOnly;
    x.renderProgress = undefined;
    x.error = undefined;
    if (x.status === "rendering") x.status = x.mediaUrls?.length ? "ready" : "draft";
    delete x.approvedPending;
  });
}

/** A new render writes the same file name: a fresh ?v= so browsers (files are cached for an hour) show the new video. */
const fresh = (u: string | undefined, v: number) => (u && /^https?:\/\//.test(u) ? `${u.split("?")[0]}?v=${v}` : u);
function finish(id: string, mediaUrls: string[], thumb?: string, uhd?: string) {
  const v = Date.now();
  updatePost(id, (x) => {
    delete x.previewOnly;
    x.mediaUrls = mediaUrls.map((u) => fresh(u, v)!);
    x.thumbnailUrl = fresh(thumb, v);
    if (uhd) x.uhdUrl = fresh(uhd, v);
    else delete x.uhdUrl;
    x.renderProgress = 1;
    x.error = undefined;
    // a reel that fails the audio check goes back with the reason, even if it was approved while rendering
    const audio = audioBlock(x, true) ?? pictureBlock(x, false);
    if (x.status === "rendering" || x.status === "changes_requested") x.status = x.approvedPending && !audio ? "approved" : "ready";
    if (audio) x.error = audio;
    delete x.approvedPending;
  });
  // look at its pictures next to its words; a failed check sends an approved post back with the reason
  queuePictureReview(id);
}
