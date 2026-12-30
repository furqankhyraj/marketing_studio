// Split setup: the hosted Studio (always on, small CPU) keeps posts, schedule and publishing; a PC with the
// render engines pulls render jobs from it, renders locally and uploads the result.
//
//   hosted side  registerWorkerRoutes()  /api/worker/*   (bearer STUDIO_WORKER_TOKEN)
//   PC side      startRenderWorker()     polls the hosted Studio when CLOUD_URL + CLOUD_WORKER_TOKEN are set
//
// A job is a whole post. The PC mirrors the media the post refers to, renders with the unchanged local pipeline,
// then uploads the files the finished post points at and hands back the spec (voiceover, captions, durations).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Express, Request } from "express";
import type { AudioReview, Brand, Post } from "../../shared/types.ts";
import { DATA_DIR, HOSTED, SERVER_URL, localPathForUrl } from "./config.ts";
import { rawPathFor } from "./audio.ts";
import { isVideoAsIsSpec } from "./videopost.ts";
import * as db from "./db.ts";
import { cloudConfig } from "./cloud-config.ts";
import { WORKER_JOB, backupCanRender, claimRemote, enqueueRender, isBackup, markBackup, queueCopy, queueState, remoteComplete, remoteFail, remoteProgress, remoteTouch } from "./render.ts";
import { getStyles, loadVoice, tryLoad } from "./engines.ts";
import { isReelSpec } from "./posts.ts";
import { startJob } from "./core/jobs.ts";
import { checkIncoming, MAX_VIDEO_BYTES } from "./core/disk.ts";
import { runLines } from "./render-runs.ts";
import { format } from "node:util";
import { asBrandOwner } from "./core/user-settings.ts";
import { fallbackState, primaryContact } from "./render-fallback.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
/** The audio check a worker sends with a render: kept only when it has the shape the gate reads. */
function audioReviewOf(v: unknown): AudioReview | undefined {
  const r = v as AudioReview | undefined;
  if (!r || typeof r !== "object" || !Number.isFinite(r.revision) || !["pass", "warn", "fail", "error"].includes(r.status) || !Array.isArray(r.reasons) || !Array.isArray(r.warnings)) return undefined;
  const json = JSON.stringify(r);
  return json.length <= 200_000 ? (JSON.parse(json) as AudioReview) : undefined;
}
const MAX_FILE = MAX_VIDEO_BYTES; // per file: a 10-minute 4K video is 1-3 GB

/** A path sent by a client, resolved inside `root`; throws when it tries to leave it. */
function safeJoin(root: string, rel: string): string {
  if (!rel || rel.includes("\0") || path.isAbsolute(rel)) throw httpErr(400, "Bad path");
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw httpErr(400, "Bad path");
  return abs;
}

/**
 * Receive a file sent in parts (?part=0..parts-1, in order). Parts keep every request short: reverse proxies cut
 * a request whose body takes longer than their read timeout (60 s by default in Traefik), which a 100 MB video
 * on a home connection would exceed. The file appears under its real name only when the last part has arrived.
 */
async function receiveFile(req: Request, abs: string) {
  const parts = Math.max(1, Math.min(4000, Number(req.query.parts) || 1));
  const part = Number(req.query.part) || 0;
  if (!Number.isInteger(part) || part < 0 || part >= parts) throw httpErr(400, "Bad part number");
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.uploading`;
  const have = part === 0 ? 0 : fs.existsSync(tmp) ? fs.statSync(tmp).size : -1;
  if (have < 0) throw httpErr(409, "Earlier parts are missing: start again from part 0");
  if (part === 0) checkIncoming(Number(req.headers["content-length"] ?? 0) * parts, path.dirname(abs)); // the first part tells about how big it gets
  let size = have;
  req.on("data", (c: Buffer) => {
    size += c.length;
    if (size > MAX_FILE) req.destroy(new Error("File too large"));
  });
  try {
    await pipeline(req, fs.createWriteStream(tmp, { flags: part === 0 ? "w" : "a" }));
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  if (part === parts - 1) fs.renameSync(tmp, abs);
  return size;
}

// ------------------------------------------------------------------ hosted side

export interface WorkerCaps {
  styles?: unknown[];
  captionStyles?: unknown[];
  htmlTemplates?: unknown[];
  voices?: unknown[];
}
/** What the render PC last said it can do (styles, caption styles, voices): the hosted Studio has no engines of its own. */
export function workerCaps(): WorkerCaps | undefined {
  try {
    const raw = db.getSetting("workerCaps");
    return raw ? (JSON.parse(raw) as WorkerCaps) : undefined;
  } catch {
    return undefined;
  }
}

/** A cover the render PC uploaded with a job: only a file that arrived inside that post's own render folder. Anything
 *  else is ignored (the render still counts; the post just keeps its previous cover). */
export function coverUrlOf(postId: string, v: unknown): string | undefined {
  if (typeof v !== "string" || !v.startsWith(`${SERVER_URL}/files/renders/${postId}/`)) return undefined;
  try {
    const rel = decodeURIComponent(v.slice((SERVER_URL + "/files/").length).split(/[?#]/)[0]);
    const abs = safeJoin(DATA_DIR, rel);
    const own = path.resolve(DATA_DIR, "renders", postId) + path.sep; // after resolving: no ".." into another post's folder
    return abs.startsWith(own) && fs.existsSync(abs) ? v : undefined;
  } catch {
    return undefined;
  }
}

// Render workers seen polling this server (in memory; they poll every few seconds), so the dashboard can show which
// commit each render PC runs next to the server's own.
const seenWorkers = new Map<string, { commit?: string; lastSeenAt: number; firstSeenAt: number; updatingTo?: string; updateAskedAt?: number; platform?: string; busyWith?: string; lastJobAt?: number; backup?: boolean }>();
const hostOf = (id: string) => id.replace(/-\d+$/, "") || "worker"; // WORKER_ID is hostname-pid: one row per machine
function noteWorker(id: string, commit: string, platform?: unknown, backup?: boolean) {
  const host = hostOf(id);
  const c = commit.trim().toLowerCase();
  const prev = seenWorkers.get(host);
  const sha = /^[0-9a-f]{7,40}$/.test(c) ? c : undefined;
  seenWorkers.set(host, {
    ...prev,
    commit: sha,
    backup,
    lastSeenAt: Date.now(),
    firstSeenAt: prev && Date.now() - prev.lastSeenAt < 5 * 60_000 ? prev.firstSeenAt : Date.now(),
    ...(typeof platform === "string" ? { platform: platform.slice(0, 20) } : {}),
    ...(prev?.updatingTo && sha === prev.updatingTo ? { updatingTo: undefined, updateAskedAt: undefined } : {}),
  });
}
/** A worker said something about a job (claim, progress, file, result): it is busy with that post. */
function noteBusy(id: string, postId: string | undefined) {
  const w = seenWorkers.get(hostOf(id));
  if (!w) return;
  w.lastSeenAt = Date.now();
  w.busyWith = postId;
  if (postId) w.lastJobAt = Date.now();
}
/** Workers that polled in the last 15 minutes, most recent first. */
export function workersSeen() {
  const since = Date.now() - 15 * 60_000;
  return [...seenWorkers.entries()]
    .filter(([, w]) => w.lastSeenAt >= since)
    .sort((a, b) => b[1].lastSeenAt - a[1].lastSeenAt)
    .map(([name, w]) => ({ name, commit: w.commit, lastSeenAt: new Date(w.lastSeenAt).toISOString() }));
}
const t = (ms?: number) => (ms ? new Date(ms).toISOString() : undefined);
/** Every worker seen in the last day, with what it is doing (for Company → Renders). */
export function workersDetail() {
  const since = Date.now() - 24 * 3600_000;
  return [...seenWorkers.entries()]
    .filter(([, w]) => w.lastSeenAt >= since)
    .sort((a, b) => b[1].lastSeenAt - a[1].lastSeenAt)
    .map(([name, w]) => ({
      name,
      commit: w.commit,
      platform: w.platform,
      ...(w.backup ? { backup: true } : {}),
      lastSeenAt: t(w.lastSeenAt)!,
      upSince: t(w.firstSeenAt),
      updatingTo: w.updatingTo,
      updateAskedAt: t(w.updateAskedAt),
      busyWith: w.busyWith,
      lastJobAt: t(w.lastJobAt),
    }));
}

/** Which code this process runs: the commit baked into the image (hosted) or the git checkout's HEAD (local), when it was built, and since when it runs. */
const STARTED_AT = new Date().toISOString();
export function buildInfo() {
  let builtAt: string | undefined;
  try {
    builtAt = fs.readFileSync(path.join(REPO, ".build-time"), "utf8").trim() || undefined; // written by the Dockerfile
  } catch {}
  return { commit: serverCommit() || localCommit() || undefined, builtAt, startedAt: STARTED_AT };
}

export function registerWorkerRoutes(app: Express) {
  if (!HOSTED) return;
  const worker = (req: Request) => String(req.body?.worker ?? req.query.worker ?? "").slice(0, 80) || "worker";

  app.post("/api/worker/claim", async (req, res) => {
    const backup = req.body?.role === "backup";
    noteWorker(worker(req), String(req.body?.commit ?? ""), req.body?.capabilities?.platform, backup);
    if (backup) markBackup(worker(req));
    else primaryContact();
    const caps = req.body?.capabilities;
    if (caps && typeof caps === "object" && !backup) {
      const json = JSON.stringify({ styles: caps.styles, captionStyles: caps.captionStyles, htmlTemplates: caps.htmlTemplates, voices: caps.voices });
      if (json.length < 400_000 && json !== db.getSetting("workerCaps")) db.setSetting("workerCaps", json);
    }
    // a worker that can update itself and runs other code than this server gets no job: it updates first, then claims
    const live = serverCommit();
    // the server's backup worker: only while the render PC is away, and only on exactly this server's code
    if (backup) {
      const commit = String(req.body?.commit ?? "").trim().toLowerCase();
      if (!/^[0-9a-f]{7,40}$/.test(commit) || !live.startsWith(commit) || !fallbackState().active) return void res.json({ job: null });
    }
    const theirs = String(req.body?.commit ?? "").trim().toLowerCase();
    if (live && theirs && req.body?.autoUpdate === true && theirs !== live) {
      const w = seenWorkers.get(hostOf(worker(req)));
      if (w && w.updatingTo !== live) Object.assign(w, { updatingTo: live, updateAskedAt: Date.now() });
      return void res.json({ job: null, update: live });
    }
    const claimed = claimRemote(worker(req), backup ? backupCanRender : undefined);
    noteBusy(worker(req), claimed?.id);
    if (!claimed) return void res.json({ job: null });
    // music and sound pack are picked here, where every earlier video of the brand is known (the PC has only this job)
    await asBrandOwner(claimed.brandId, async () => (await import("./audio.ts")).attachAutoMusic(claimed.id)).catch((e: any) =>
      console.warn(`[render] ${claimed.id}: music/sound pick skipped:`, e?.message ?? e),
    );
    const post = db.getPost(claimed.id) ?? claimed;
    const s = asBrandOwner(post.brandId, () => db.getSettings()); // the brand owner's voice and music defaults
    res.json({
      job: {
        post,
        brand: db.getBrand(post.brandId),
        base: SERVER_URL,
        // the worker keeps no keys of its own: the brand owner's Google AI Studio key travels with the job (its voice-over)
        geminiApiKey: asBrandOwner(post.brandId, () => db.secrets.gemini()),
        settings: { voice: s.voice, autoVoiceover: s.autoVoiceover, autoMusic: s.autoMusic, musicVolume: s.musicVolume, defaultMusicMood: s.defaultMusicMood },
      },
    });
  });

  // the start/stop script on the server asks this every minute (scripts/render-fallback)
  app.get("/api/worker/fallback", (_req, res) => void res.json({ ...fallbackState(), commit: serverCommit() || undefined }));

  app.post("/api/worker/jobs/:id/progress", (req, res) => {
    const id = String(req.params.id);
    noteBusy(worker(req), id);
    if (!isBackup(worker(req))) primaryContact();
    const keep = remoteProgress(id, worker(req), Number(req.body?.progress) || 0);
    if (keep) runLines(id, req.body?.lines); // what the render PC printed since its last report
    res.json({ keep });
  });

  // one output file of a claimed job: only inside that post's own render folder
  app.put("/api/worker/jobs/:id/file", async (req, res) => {
    const id = String(req.params.id);
    if (!db.getPost(id)) throw httpErr(404, "Post not found");
    const rel = String(req.query.path ?? "").replace(/\\/g, "/");
    if (!rel.startsWith(`renders/${id}/`)) throw httpErr(400, "Files of a job go under its own render folder");
    const abs = safeJoin(DATA_DIR, rel);
    // checked again after resolving, so "renders/<id>/../<other>/" can't write into another post's folder
    if (!abs.startsWith(path.resolve(DATA_DIR, "renders", id) + path.sep)) throw httpErr(400, "Files of a job go under its own render folder");
    remoteTouch(id, worker(req));
    if (!isBackup(worker(req)) && worker(req) !== "worker") primaryContact();
    const size = await receiveFile(req, abs);
    remoteTouch(id, worker(req)); // a big part over a slow line can take a while: count the job alive when it lands
    res.json({ ok: true, size });
  });

  app.post("/api/worker/jobs/:id/complete", (req, res) => {
    const b = req.body ?? {};
    const ours = (a: unknown) => (Array.isArray(a) ? a.filter((u: unknown): u is string => typeof u === "string" && u.startsWith(SERVER_URL + "/files/")) : []);
    const mediaUrls = ours(b.mediaUrls);
    const previewUrls = ours(b.previewUrls);
    if (!mediaUrls.length && !previewUrls.length) throw httpErr(400, "mediaUrls is required");
    const [uhdUrl] = ours([b.uhdUrl]); // the 4K file for YouTube, when the reel goes there
    for (const u of [...mediaUrls, ...previewUrls, ...(uhdUrl ? [uhdUrl] : [])]) {
      const rel = decodeURIComponent(u.slice((SERVER_URL + "/files/").length).split(/[?#]/)[0]); // ignore cache-busting ?v=…, as the upload does
      if (!fs.existsSync(safeJoin(DATA_DIR, rel))) throw httpErr(400, `Missing uploaded file: ${rel}`);
    }
    runLines(String(req.params.id), b.lines);
    noteBusy(worker(req), undefined);
    if (!isBackup(worker(req))) primaryContact(true);
    const out = remoteComplete(String(req.params.id), worker(req), {
      revision: Number(b.revision) || 0,
      spec: b.spec && typeof b.spec === "object" ? b.spec : undefined,
      mediaUrls,
      ...(uhdUrl ? { uhdUrl } : {}),
      ...(previewUrls.length ? { previewUrls } : {}),
      thumbnailUrl: typeof b.thumbnailUrl === "string" && b.thumbnailUrl.startsWith(SERVER_URL + "/files/") ? b.thumbnailUrl : undefined,
      coverUrl: coverUrlOf(String(req.params.id), b.coverUrl),
      audioReview: audioReviewOf(b.audioReview),
    });
    res.json(out);
  });

  app.post("/api/worker/jobs/:id/fail", (req, res) => {
    runLines(String(req.params.id), req.body?.lines);
    noteBusy(worker(req), undefined);
    res.json({ ok: remoteFail(String(req.params.id), worker(req), String(req.body?.error ?? "Render failed").slice(0, 600)) });
  });

  // ---- one-time move of a local Studio to this server (only while STUDIO_ALLOW_IMPORT=1)
  const importOpen = () => /^(1|true|yes)$/i.test(process.env.STUDIO_ALLOW_IMPORT ?? "");
  app.get("/api/worker/import", (_req, res) => void res.json({ open: importOpen() }));
  app.put("/api/worker/import/file", async (req, res) => {
    if (!importOpen()) throw httpErr(403, "Import is closed. Set STUDIO_ALLOW_IMPORT=1 on the server to move a Studio here.");
    const rel = String(req.query.path ?? "").replace(/\\/g, "/");
    let abs: string;
    if (rel === "db.sqlite") abs = path.join(DATA_DIR, "import", "db.sqlite");
    else if (/^(uploads|renders|music\/library)\//.test(rel)) abs = safeJoin(DATA_DIR, rel);
    else throw httpErr(400, "Only db.sqlite, uploads/, renders/ and music/library/ can be imported");
    const size = await receiveFile(req, abs);
    res.json({ ok: true, size });
  });
  app.post("/api/worker/import/apply", (_req, res) => {
    if (!importOpen()) throw httpErr(403, "Import is closed.");
    if (!fs.existsSync(path.join(DATA_DIR, "import", "db.sqlite"))) throw httpErr(400, "Upload db.sqlite first");
    res.json({ ok: true, restarting: true });
    console.log("[hosted] imported database received: restarting to load it");
    setTimeout(() => process.exit(0), 600); // the process manager starts it again; config.ts swaps the database in
  });
}

// ------------------------------------------------------------------ PC side
const WORKER_ID = `${os.hostname()}-${process.pid}`;
const UPLOAD_PART = Math.max(1, Number(process.env.UPLOAD_PART_MB) || 4) * 1024 * 1024; // 4 MB per request
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T>(cfg: { url: string; token: string }, method: string, p: string, body?: unknown): Promise<T> {
  const res = await fetch(cfg.url + p, {
    method,
    headers: { authorization: `Bearer ${cfg.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`hosted Studio ${method} ${p}: ${res.status} ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

async function capabilities() {
  const s = await getStyles();
  const v = await tryLoad(loadVoice);
  let voices: unknown[] = [];
  try {
    voices = v?.listVoices() ?? [];
  } catch {
    /* none */
  }
  return { ...s, voices, platform: process.platform };
}

/** Every one of the hosted Studio's /files URLs inside a JSON text. */
function fileRefs(json: string, base: string): string[] {
  const out = new Set<string>();
  const prefix = base + "/files/";
  let i = 0;
  while ((i = json.indexOf(prefix, i)) >= 0) {
    let j = i + prefix.length;
    while (j < json.length && !'"\\ \n)'.includes(json[j])) j++;
    out.add(json.slice(i + prefix.length, j).split(/[?#]/)[0]);
    i = j;
  }
  return [...out];
}

async function mirror(cfg: { url: string; token: string }, base: string, rel: string) {
  const local = decodeURIComponent(rel);
  if (local.startsWith("music/builtin/")) return; // generated on each machine
  let abs: string;
  try {
    abs = safeJoin(DATA_DIR, local);
  } catch {
    return;
  }
  if (fs.existsSync(abs) && fs.statSync(abs).size > 0) return;
  const res = await fetch(`${base}/files/${rel}`, { headers: { authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`could not fetch ${rel} from the hosted Studio (${res.status})`);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = abs + ".part";
  await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(tmp));
  fs.renameSync(tmp, abs);
}

async function upload(cfg: { url: string; token: string }, postId: string, rel: string) {
  const abs = safeJoin(DATA_DIR, decodeURIComponent(rel));
  if (!fs.existsSync(abs)) return false;
  // in parts, so no single request outlives a reverse proxy's read timeout
  const blob = await fs.openAsBlob(abs);
  const parts = Math.max(1, Math.ceil(blob.size / UPLOAD_PART));
  const target = `${cfg.url}/api/worker/jobs/${encodeURIComponent(postId)}/file?path=${encodeURIComponent(decodeURIComponent(rel))}&parts=${parts}&worker=${encodeURIComponent(WORKER_ID)}`;
  for (let i = 0; i < parts; i++) {
    const body = blob.slice(i * UPLOAD_PART, (i + 1) * UPLOAD_PART);
    let lastErr = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`${target}&part=${i}`, { method: "PUT", headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/octet-stream" }, body, signal: AbortSignal.timeout(50_000) });
        if (res.ok) {
          lastErr = "";
          break;
        }
        lastErr = `${res.status} ${(await res.text()).slice(0, 160)}`;
        if (res.status === 409 || res.status < 500) break; // not worth repeating this part
      } catch (e: any) {
        lastErr = String(e?.message ?? e);
      }
      await sleep(1500 * (attempt + 1));
    }
    if (lastErr) throw new Error(`upload of ${rel} failed at part ${i + 1}/${parts}: ${lastErr}`);
  }
  return true;
}

/**
 * While a job runs, every line this process prints is also kept, so it can go to the hosted Studio with the next
 * progress report (Company → Renders shows it as the job's log). Only one job runs at a time on a worker.
 */
type JobLine = { at: string; level: "info" | "warn" | "error"; text: string };
let jobLines: JobLine[] | undefined;
const SECRETISH = /(bearer\s+)[\w.~+/-]{8,}|((?:key|token|secret|password)=)[^\s&]+/gi;
function captureConsole(): () => void {
  const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const keep = (level: JobLine["level"]) => (...a: unknown[]) => {
    if (jobLines && jobLines.length < 2000) jobLines.push({ at: new Date().toISOString(), level, text: format(...a).replace(SECRETISH, "$1$2…").slice(0, 1000) });
  };
  const wrap = (k: keyof typeof orig, level: JobLine["level"]) =>
    (console[k] = (...a: unknown[]) => {
      orig[k](...a);
      keep(level)(...a);
    });
  wrap("log", "info");
  wrap("info", "info");
  wrap("warn", "warn");
  wrap("error", "error");
  jobLines = [];
  return () => {
    Object.assign(console, orig);
    jobLines = undefined;
  };
}
const takeLines = () => (jobLines?.length ? jobLines.splice(0, jobLines.length) : undefined);

async function runJob(cfg: { url: string; token: string }, job: { post: Post; brand?: Brand; base: string; geminiApiKey?: string }) {
  const stopCapture = captureConsole();
  try {
    await runJobLogged(cfg, job);
  } finally {
    stopCapture();
  }
}

async function runJobLogged(cfg: { url: string; token: string }, job: { post: Post; brand?: Brand; base: string; geminiApiKey?: string }) {
  const id = job.post.id;
  const base = job.base.replace(/\/$/, "");
  const jobPath = `/api/worker/jobs/${encodeURIComponent(id)}`;
  console.log(`[render-worker] job ${id} (${job.post.type}${job.brand?.name ? `, ${job.brand.name}` : ""}) from ${cfg.url}`); // the VPS updater reads "job … from" as busy: other lines must not start "job … from"
  const began = Date.now();
  const took = () => `${((Date.now() - began) / 60_000).toFixed(1)} min`;
  let percent = 0;
  try {
    // 1. bring the media the post refers to onto this machine, and point the post at the local copies
    const raw = JSON.stringify({ post: job.post, brand: job.brand });
    const asIs = isVideoAsIsSpec(job.post.spec); // the owner's own 4K file: only its 1080p copy is made here
    const ownFile = asIs && job.post.uhdUrl ? localPathForUrl(job.post.uhdUrl.split("?")[0].split(base + "/files/").join(SERVER_URL + "/files/")) : undefined;
    const hadOwn = !!ownFile && fs.existsSync(ownFile);
    for (const rel of fileRefs(raw, base)) await mirror(cfg, base, rel);
    const local = JSON.parse(raw.split(base + "/files/").join(SERVER_URL + "/files/")) as { post: Post; brand?: Brand };
    if (local.brand) db.saveBrand(local.brand);
    const post = local.post as Post & { approvedPending?: boolean };
    // the copy on this machine is only a render job: it must never be scheduled or published from here
    delete post.scheduledAt;
    delete post.approvedPending;
    post.status = asIs ? "rendering" : "draft";
    post.mediaUrls = [];
    if (!asIs) delete post.uhdUrl;
    db.savePost(post);
    db.setJobGeminiKey(job.geminiApiKey);
    if (asIs) queueCopy(id);
    else enqueueRender(id, WORKER_JOB);

    // 2. render with the normal local pipeline, reporting progress
    let last = -1;
    let sentAt = 0;
    for (;;) {
      await sleep(1500);
      const cur = db.getPost(id);
      if (!cur) throw new Error("the post disappeared from this machine during the render");
      if (cur.status !== "rendering") break;
      const p = cur.renderProgress ?? 0;
      if (Math.floor(p * 10) > Math.floor(percent / 10)) {
        percent = Math.floor(p * 10) * 10;
        console.log(`[render-worker] progress ${id}: ${percent}% after ${took()}`);
      }
      // report changes, and at least every 30 s so a long quiet step (first-run model downloads) keeps the lease
      if (p !== last || Date.now() - sentAt > 30_000 || (jobLines?.length && Date.now() - sentAt > 5000)) {
        last = p;
        sentAt = Date.now();
        const lines = takeLines();
        await call(cfg, "POST", `${jobPath}/progress`, { worker: WORKER_ID, progress: p, ...(lines ? { lines } : {}) }).catch(() => {
          if (lines && jobLines) jobLines.unshift(...lines); // try again with the next report
        });
      }
    }
    const done = db.getPost(id)!;
    if (job.post.previewOnly && done.status !== "failed" && done.previewFrames?.urls.length) {
      // preview stills only: upload them and hand them back (no video, no cover)
      const result = JSON.stringify({ previewUrls: done.previewFrames.urls });
      for (const rel of fileRefs(result, SERVER_URL)) if (decodeURIComponent(rel).startsWith(`renders/${id}/`)) await upload(cfg, id, rel);
      const back = JSON.parse(result.split(SERVER_URL + "/files/").join(base + "/files/"));
      console.log(`[render-worker] job ${id} preview frames uploaded (${took()})`);
      await call(cfg, "POST", `${jobPath}/complete`, { worker: WORKER_ID, revision: job.post.revision, ...back, lines: takeLines() });
      return;
    }
    if (done.status === "failed" || !done.mediaUrls?.length) throw new Error(done.error || "render produced no media");

    // 3. the branded reel cover: the hosted Studio has no renderer, so it is made here with the render. A cover that
    //    fails doesn't fail the job: the post goes back without one and Instagram uses a frame of the video.
    console.log(`[render-worker] progress ${id}: video ready after ${took()}, making the cover and uploading`);
    const coverUrl = await coverFor(done);

    // 4. upload what the finished post points at, then hand the post back with the server's addresses. An older
    //    hosted Studio ignores coverUrl (the uploaded cover file just sits in the post's render folder).
    const result = JSON.stringify({ spec: done.spec, mediaUrls: done.mediaUrls, ...(done.uhdUrl && !asIs ? { uhdUrl: done.uhdUrl } : {}), thumbnailUrl: done.thumbnailUrl, ...(coverUrl ? { coverUrl } : {}), ...(done.audioReview ? { audioReview: done.audioReview } : {}) });
    for (const rel of fileRefs(result, SERVER_URL)) if (decodeURIComponent(rel).startsWith(`renders/${id}/`)) await upload(cfg, id, rel);
    const back = JSON.parse(result.split(SERVER_URL + "/files/").join(base + "/files/"));
    console.log(`[render-worker] job ${id}: files uploaded after ${took()}, handing the result back`);
    const r = await call<{ ok: boolean; requeued?: boolean }>(cfg, "POST", `${jobPath}/complete`, { worker: WORKER_ID, revision: job.post.revision, ...back, lines: takeLines() });
    console.log(`[render-worker] job ${id} ${r.requeued ? "was edited meanwhile: it will render again" : "delivered"} (${took()})`);
    // 4K files are big and Studio has them now: this job's own copies don't stay on the render PC
    if (done.uhdUrl && !asIs) {
      const uhd = localPathForUrl(done.uhdUrl.split("?")[0]);
      const video = localPathForUrl(done.mediaUrls[0].split("?")[0]);
      for (const f of [uhd, video && rawPathFor(video)]) if (f) fs.rmSync(f, { force: true });
    }
    if (ownFile && !hadOwn) fs.rmSync(ownFile, { force: true });
  } catch (e: any) {
    console.warn(`[render-worker] job ${id} failed after ${took()} at ${percent}%: ${e?.message ?? e}`);
    await call(cfg, "POST", `${jobPath}/fail`, { worker: WORKER_ID, error: String(e?.message ?? e), lines: takeLines() }).catch(() => undefined);
  }
}

async function coverFor(done: Post): Promise<string | undefined> {
  if (done.type !== "reel" || !isReelSpec(done.spec) || /^(0|false|off|no)$/i.test(process.env.AUTO_COVER ?? "")) return undefined;
  try {
    const { renderCover } = await import("./growth.ts");
    const withCover = await renderCover(done.id);
    return withCover.coverRevision === done.revision ? withCover.coverUrl : undefined;
  } catch (e: any) {
    console.warn(`[render-worker] cover for ${done.id} skipped: ${e?.message ?? e}`);
    return undefined;
  }
}

let busy = false;
let lastError = "";
let lastOkAt = 0;
export const renderWorkerState = () => ({ configured: !!cloudConfig(), busy, lastOkAt: lastOkAt ? new Date(lastOkAt).toISOString() : undefined, lastError: lastError || undefined });

async function tick() {
  const cfg = cloudConfig();
  if (!cfg || busy) return;
  const q = queueState();
  if (q.running || q.queued.length) return; // this machine's own renders first
  busy = true;
  try {
    const mine = localCommit() || serverCommit(); // the worker image has no git checkout: its commit comes as STUDIO_COMMIT
    const r = await call<{ job: { post: Post; brand?: Brand; base: string; geminiApiKey?: string } | null; update?: string }>(cfg, "POST", "/api/worker/claim", { worker: WORKER_ID, ...(process.env.WORKER_ROLE === "backup" ? { role: "backup" } : {}), capabilities: await capabilities(), ...(mine ? { commit: mine, autoUpdate: autoUpdateOn() && !updateFailedFor } : {}) });
    lastOkAt = Date.now();
    if (lastError) console.log("[render-worker] connected to the hosted Studio again");
    lastError = "";
    if (r.update) await selfUpdate(r.update);
    else if (r.job) await runJob(cfg, r.job);
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    if (msg !== lastError) console.warn(`[render-worker] ${msg}`);
    lastError = msg;
  } finally {
    db.setJobGeminiKey(undefined);
    busy = false;
  }
}

/** PC side: pull render jobs from the hosted Studio (does nothing until CLOUD_URL + CLOUD_WORKER_TOKEN are set). */
export function startRenderWorker() {
  if (HOSTED) return;
  if (cloudConfig()) console.log(`[render-worker] rendering for ${cloudConfig()!.url}: scheduling and publishing are left to that server`);
  startJob({ name: "render-pull", label: "Rendering: render PC picks up jobs", everyMs: 5_000, logTag: "render-worker" }, tick);
}

// ---------- self-update (render PC) ----------
// The hosted Studio says which commit it runs; a worker started from a git checkout (npm start) follows it: it pulls
// that commit (fast-forward only, never over local changes), runs setup, and exits with code 75 so scripts/start.mjs
// starts the server again on the new code. AUTO_UPDATE=0 turns it off.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const serverCommit = () => (process.env.STUDIO_COMMIT || process.env.SOURCE_COMMIT || "").trim().toLowerCase();
const autoUpdateOn = () => !/^(0|false|off|no)$/i.test(process.env.AUTO_UPDATE ?? "") && process.env.STUDIO_SUPERVISED === "1";
let commitCache: string | undefined;
function localCommit(): string {
  if (commitCache !== undefined) return commitCache;
  try {
    commitCache = fs.existsSync(path.join(REPO, ".git")) ? execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim().toLowerCase() : "";
  } catch {
    commitCache = "";
  }
  return commitCache;
}
let updateFailedFor = "";
async function selfUpdate(target: string) {
  if (!/^[0-9a-f]{7,40}$/.test(target) || updateFailedFor === target) return;
  const git = (...a: string[]) => execFileSync("git", a, { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 }).trim();
  try {
    console.log(`[render-worker] the hosted Studio runs ${target.slice(0, 7)}, this PC ${localCommit().slice(0, 7)}: updating`);
    git("fetch", "origin", "main");
    git("merge", "--ff-only", target);
    execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "setup"], { cwd: REPO, stdio: "inherit", timeout: 20 * 60_000 });
    console.log("[render-worker] updated: restarting on the new code");
    process.exit(75);
  } catch (e: any) {
    updateFailedFor = target; // e.g. local changes or a diverged branch: keep rendering on this code, say why once
    console.warn(`[render-worker] could not update to ${target.slice(0, 7)} (${String(e?.stderr || e?.message || e).split("\n")[0]}); rendering on the current code`);
  }
}
