// Local AI generation through a ComfyUI server on this machine (no paid API):
//   image  FLUX.2 klein 4B (GGUF), 4 steps, about 2 min for 768x1344 on an M1 Pro
//   clip   Wan 2.2 TI2V-5B (GGUF), text-to-video or image-to-video, about 1 min per step at 480x832x49
// Jobs live in table ai_gen_jobs and run one at a time (one GPU). Models are unloaded when the queue switches
// between image and clip, because both together do not fit in 16 GB. Results are saved as brand assets
// (source "ai-local"), so they can be used in reels, carousels and image posts like any upload.
// Model file names can be overridden with env vars (AIGEN_FLUX_UNET, ...) for other machines.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { nanoid } from "nanoid";
import type { Express, Request } from "express";
import type { AiGenAspect, AiGenJob, AiGenKind, AiGenStatusInfo, Asset } from "../../shared/types.ts";
import { UPLOADS_DIR, fileUrlFor, nowIso } from "./config.ts";
import { FFMPEG } from "./audio.ts";
import * as db from "./db.ts";

export const COMFY_URL = (process.env.COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/$/, "");
const env = (k: string, d: string) => process.env[k] || d;
export const MODELS = {
  fluxUnet: env("AIGEN_FLUX_UNET", "flux-2-klein-4b-Q8_0.gguf"),
  fluxClip: env("AIGEN_FLUX_CLIP", "Qwen3-4B-Q8_0.gguf"),
  fluxVae: env("AIGEN_FLUX_VAE", "flux2-vae.safetensors"),
  wanUnet: env("AIGEN_WAN_UNET", "Wan2.2-TI2V-5B-Q5_K_M.gguf"),
  wanClip: env("AIGEN_WAN_CLIP", "umt5-xxl-encoder-Q5_K_M.gguf"),
  wanVae: env("AIGEN_WAN_VAE", "Wan2.2_VAE.safetensors"),
};
const CLIP_FPS = 24;
const DEFAULT_NEGATIVE = "blurry, low quality, distorted, deformed hands, extra fingers, text, watermark, static, jittery, flicker, overexposed";
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

// ---------- sizes ----------
const SIZES: Record<AiGenKind, Record<AiGenAspect, [number, number]>> = {
  image: { "9:16": [768, 1344], "4:5": [1024, 1280], "1:1": [1024, 1024], "16:9": [1344, 768] },
  clip: { "9:16": [480, 832], "4:5": [576, 704], "1:1": [640, 640], "16:9": [832, 480] },
};
const snap = (v: number, m: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v / m) * m));
/** Frames for a clip of `seconds` at 24 fps; Wan needs 4n+1 (1–5 s → 25–121). */
export const framesFor = (seconds: number) => Math.round(Math.min(5, Math.max(1, seconds)) * CLIP_FPS / 4) * 4 + 1;

/** Rough run time before the job starts, from measured M1 Pro timings (refined by finished jobs). */
export function estimateSec(j: Pick<AiGenJob, "kind" | "width" | "height" | "frames" | "steps">): number {
  const px = j.width * j.height;
  if (j.kind === "image") return Math.round(30 + 90 * (px / (768 * 1344)) * (j.steps / 4));
  const work = (px * (j.frames ?? 49)) / (480 * 832 * 49);
  return Math.round(90 + 60 * j.steps * work);
}

// ---------- jobs table ----------
db.db.exec(`CREATE TABLE IF NOT EXISTS ai_gen_jobs (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, status TEXT, data TEXT NOT NULL, created_at TEXT);
CREATE INDEX IF NOT EXISTS idx_ai_gen_jobs_brand ON ai_gen_jobs(brand_id);`);

export function getJob(id: string): AiGenJob | undefined {
  const r = db.db.prepare("SELECT data FROM ai_gen_jobs WHERE id = ?").get(id) as { data: string } | undefined;
  return r ? (JSON.parse(r.data) as AiGenJob) : undefined;
}
export function listJobs(f: { brandId?: string; status?: string; limit?: number } = {}): AiGenJob[] {
  const where: string[] = [];
  const args: string[] = [];
  if (f.brandId) (where.push("brand_id = ?"), args.push(f.brandId));
  if (f.status) (where.push("status = ?"), args.push(f.status));
  const sql = `SELECT data FROM ai_gen_jobs ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT ${Math.max(1, Math.min(500, f.limit ?? 100))}`;
  return (db.db.prepare(sql).all(...args) as { data: string }[]).map((r) => JSON.parse(r.data) as AiGenJob);
}
function saveJob(j: AiGenJob): AiGenJob {
  db.db.prepare("INSERT OR REPLACE INTO ai_gen_jobs(id, brand_id, status, data, created_at) VALUES(?, ?, ?, ?, ?)").run(j.id, j.brandId, j.status, JSON.stringify(j), j.createdAt);
  return j;
}
function updateJob(id: string, fn: (j: AiGenJob) => void): AiGenJob | undefined {
  const j = getJob(id);
  if (!j) return undefined;
  fn(j);
  return saveJob(j);
}

export interface AiGenRequest {
  kind: AiGenKind;
  prompt: string;
  aspect?: AiGenAspect;
  width?: number;
  height?: number;
  seconds?: number;             // clips, 1–5 (default 2)
  steps?: number;
  seed?: number;
  count?: number;               // variations (1–8 images, 1–4 clips)
  startAssetId?: string;        // clips: image asset to animate
  negativePrompt?: string;
}

/** Validate and queue one or more jobs. */
export function enqueue(brandId: string, r: AiGenRequest): AiGenJob[] {
  if (!db.getBrand(brandId)) throw httpErr(404, "Brand not found");
  const kind: AiGenKind = r.kind === "clip" ? "clip" : "image";
  const prompt = String(r.prompt ?? "").trim();
  if (prompt.length < 3) throw httpErr(400, "prompt is required");
  if (prompt.length > 2000) throw httpErr(400, "prompt is too long (max 2000 characters)");
  const aspect: AiGenAspect = r.aspect && SIZES[kind][r.aspect] ? r.aspect : "9:16";
  const m = kind === "image" ? 16 : 32;
  const [dw, dh] = SIZES[kind][aspect];
  const max = kind === "image" ? 1536 : 1024;
  const width = snap(r.width ?? dw, m, 256, max);
  const height = snap(r.height ?? dh, m, 256, max);
  const steps = Math.round(Math.min(kind === "image" ? 8 : 40, Math.max(kind === "image" ? 2 : 8, r.steps ?? (kind === "image" ? 4 : 20))));
  let startAssetId: string | undefined;
  if (kind === "clip" && r.startAssetId) {
    const a = db.getAsset(r.startAssetId);
    if (!a || a.brandId !== brandId) throw httpErr(404, "Start image asset not found for this brand");
    if (a.kind !== "image") throw httpErr(400, "startAssetId must be an image asset");
    startAssetId = a.id;
  }
  const count = Math.round(Math.min(kind === "image" ? 8 : 4, Math.max(1, r.count ?? 1)));
  const jobs: AiGenJob[] = [];
  for (let i = 0; i < count; i++) {
    const j: AiGenJob = {
      id: nanoid(12),
      brandId,
      kind,
      status: "queued",
      prompt,
      negativePrompt: kind === "clip" ? (r.negativePrompt?.trim() || DEFAULT_NEGATIVE) : undefined,
      width,
      height,
      frames: kind === "clip" ? framesFor(r.seconds ?? 2) : undefined,
      steps,
      seed: r.seed !== undefined && count === 1 ? Math.abs(Math.floor(r.seed)) : Math.floor(Math.random() * 2 ** 31),
      startAssetId,
      progress: 0,
      createdAt: new Date(Date.now() + i).toISOString(),
    };
    j.etaSec = estimateSec(j);
    jobs.push(saveJob(j));
  }
  kick();
  return jobs;
}

export function cancelJob(id: string): AiGenJob {
  const j = getJob(id);
  if (!j) throw httpErr(404, "Job not found");
  if (j.status === "queued") return updateJob(id, (x) => void ((x.status = "cancelled"), (x.finishedAt = nowIso())))!;
  if (j.status === "running") {
    cancelRequested.add(id);
    void fetch(`${COMFY_URL}/interrupt`, { method: "POST" }).catch(() => {});
    return j;
  }
  throw httpErr(400, `Job is already ${j.status}`);
}

// ---------- ComfyUI workflows (API format) ----------
type Wf = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

export function imageWorkflow(j: AiGenJob): Wf {
  return {
    "1": { class_type: "UnetLoaderGGUF", inputs: { unet_name: MODELS.fluxUnet } },
    "2": { class_type: "CLIPLoaderGGUF", inputs: { clip_name: MODELS.fluxClip, type: "flux2" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: MODELS.fluxVae } },
    "4": { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: j.prompt } },
    "5": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["4", 0] } },
    "6": { class_type: "CFGGuider", inputs: { model: ["1", 0], positive: ["4", 0], negative: ["5", 0], cfg: 1.0 } },
    "7": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
    "8": { class_type: "Flux2Scheduler", inputs: { steps: j.steps, width: j.width, height: j.height } },
    "9": { class_type: "RandomNoise", inputs: { noise_seed: j.seed } },
    "10": { class_type: "EmptyFlux2LatentImage", inputs: { width: j.width, height: j.height, batch_size: 1 } },
    "11": { class_type: "SamplerCustomAdvanced", inputs: { noise: ["9", 0], guider: ["6", 0], sampler: ["7", 0], sigmas: ["8", 0], latent_image: ["10", 0] } },
    "12": { class_type: "VAEDecode", inputs: { samples: ["11", 0], vae: ["3", 0] } },
    "13": { class_type: "PreviewImage", inputs: { images: ["12", 0] } },
  };
}

export function clipWorkflow(j: AiGenJob, startImage?: string): Wf {
  const wf: Wf = {
    "1": { class_type: "UnetLoaderGGUF", inputs: { unet_name: MODELS.wanUnet } },
    "2": { class_type: "ModelSamplingSD3", inputs: { model: ["1", 0], shift: 8.0 } },
    "3": { class_type: "CLIPLoaderGGUF", inputs: { clip_name: MODELS.wanClip, type: "wan" } },
    "4": { class_type: "VAELoader", inputs: { vae_name: MODELS.wanVae } },
    "5": { class_type: "CLIPTextEncode", inputs: { clip: ["3", 0], text: j.prompt } },
    "6": { class_type: "CLIPTextEncode", inputs: { clip: ["3", 0], text: j.negativePrompt ?? DEFAULT_NEGATIVE } },
    "7": { class_type: "Wan22ImageToVideoLatent", inputs: { vae: ["4", 0], width: j.width, height: j.height, length: j.frames ?? 49, batch_size: 1 } },
    "8": {
      class_type: "KSampler",
      inputs: { model: ["2", 0], seed: j.seed, steps: j.steps, cfg: 5.0, sampler_name: "uni_pc", scheduler: "simple", positive: ["5", 0], negative: ["6", 0], latent_image: ["7", 0], denoise: 1.0 },
    },
    "9": { class_type: "VAEDecode", inputs: { samples: ["8", 0], vae: ["4", 0] } },
    "10": { class_type: "PreviewImage", inputs: { images: ["9", 0] } },
  };
  if (startImage) {
    wf["11"] = { class_type: "LoadImage", inputs: { image: startImage } };
    wf["12"] = { class_type: "ImageScale", inputs: { image: ["11", 0], upscale_method: "lanczos", width: j.width, height: j.height, crop: "center" } };
    wf["7"].inputs.start_image = ["12", 0];
  }
  return wf;
}

// ---------- ComfyUI client ----------
async function comfy<T = any>(p: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  const r = await fetch(COMFY_URL + p, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) {
    const body = await r.text().catch(() => "");
    throw new Error(`ComfyUI ${p} → HTTP ${r.status}${body ? `: ${body.slice(0, 500)}` : ""}`);
  }
  const ct = r.headers.get("content-type") ?? "";
  return (ct.includes("json") ? r.json() : r.arrayBuffer()) as Promise<T>;
}

export async function status(): Promise<AiGenStatusInfo> {
  const queue = { queued: listJobs({ status: "queued", limit: 500 }).length, running: runningId };
  const base: AiGenStatusInfo = { url: COMFY_URL, online: false, ready: { image: false, clip: false }, missing: [], queue };
  try {
    const stats = await comfy("/system_stats", undefined, 4000);
    // Ask each loader node which files it can load (GET /models/<folder> does not list .gguf files).
    const options = async (node: string, input: string): Promise<string[] | undefined> => {
      const info = await comfy<Record<string, any>>(`/object_info/${node}`, undefined, 4000).catch(() => ({}) as Record<string, any>);
      const v = info?.[node]?.input?.required?.[input]?.[0];
      return info?.[node] ? (Array.isArray(v) ? v.map(String) : []) : undefined;
    };
    const [unets, clips, vaes] = await Promise.all([options("UnetLoaderGGUF", "unet_name"), options("CLIPLoaderGGUF", "clip_name"), options("VAELoader", "vae_name")]);
    const have = new Set([...(unets ?? []), ...(clips ?? []), ...(vaes ?? [])]);
    const need = { image: [MODELS.fluxUnet, MODELS.fluxClip, MODELS.fluxVae], clip: [MODELS.wanUnet, MODELS.wanClip, MODELS.wanVae] };
    const missing = [...need.image, ...need.clip].filter((f) => !have.has(f));
    const gguf = unets !== undefined && clips !== undefined;
    if (!gguf) missing.push("custom node ComfyUI-GGUF (city96)");
    return {
      ...base,
      online: true,
      device: stats?.devices?.[0]?.type,
      ready: { image: gguf && need.image.every((f) => have.has(f)), clip: gguf && need.clip.every((f) => have.has(f)) },
      missing,
    };
  } catch (e: any) {
    return { ...base, error: `ComfyUI is not reachable at ${COMFY_URL} (${e?.cause?.code ?? e?.message ?? e}). Start it: cd ~/ComfyUI && .venv/bin/python main.py --listen 127.0.0.1 --port 8188` };
  }
}

/** Refuse a new job when its models are not installed (a queued job would otherwise wait forever).
 *  ComfyUI being offline is allowed: the job stays queued until it starts. */
export async function assertCanQueue(kind: AiGenKind): Promise<void> {
  const s = await status();
  if (s.online && !s.ready[kind]) {
    const need = kind === "image" ? [MODELS.fluxUnet, MODELS.fluxClip, MODELS.fluxVae] : [MODELS.wanUnet, MODELS.wanClip, MODELS.wanVae];
    const missing = s.missing.filter((m) => need.includes(m) || m.startsWith("custom node"));
    throw httpErr(503, `${kind === "clip" ? "AI video clips are" : "AI images are"} not installed on this machine (missing: ${missing.join(", ")}).`);
  }
}

async function uploadImage(file: string): Promise<string> {
  const form = new FormData();
  const name = `studio-${nanoid(8)}${path.extname(file) || ".png"}`;
  form.append("image", new Blob([fs.readFileSync(file)]), name);
  form.append("overwrite", "true");
  const r = await comfy<{ name: string; subfolder?: string }>("/upload/image", { method: "POST", body: form }, 60_000);
  return r.subfolder ? `${r.subfolder}/${r.name}` : r.name;
}

/** Follow progress over the ComfyUI websocket (best effort; the history poll is the source of truth). */
function watchProgress(clientId: string, onStep: (value: number, max: number) => void): () => void {
  if (typeof WebSocket === "undefined") return () => {};
  let ws: WebSocket | undefined;
  try {
    ws = new WebSocket(`${COMFY_URL.replace(/^http/, "ws")}/ws?clientId=${clientId}`);
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      try {
        const m = JSON.parse(ev.data);
        if (m.type === "progress" && m.data?.max) onStep(m.data.value, m.data.max);
      } catch {
        /* ignore */
      }
    };
    ws.onerror = () => {};
  } catch {
    /* no progress, still fine */
  }
  return () => {
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
  };
}

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!FFMPEG) return reject(new Error("ffmpeg-static is not installed (run npm run setup)"));
    const p = spawn(FFMPEG, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${err}`))));
  });
}

// ---------- worker ----------
let runningId: string | undefined;
let lastKind: AiGenKind | undefined;
let busy = false;
const cancelRequested = new Set<string>();

function kick() {
  if (!busy) void loop();
}

async function loop() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const next = listJobs({ status: "queued", limit: 500 }).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      if (!next) break;
      const s = await status();
      if (!s.online || !s.ready[next.kind]) {
        // Leave it queued; retry later (ComfyUI may be starting up).
        updateJob(next.id, (x) => void (x.error = s.error ?? `Not ready: missing ${s.missing.join(", ")}`));
        setTimeout(kick, 60_000);
        break;
      }
      await runJob(next);
    }
  } finally {
    busy = false;
  }
}

async function runJob(j: AiGenJob) {
  runningId = j.id;
  const t0 = Date.now();
  updateJob(j.id, (x) => void ((x.status = "running"), (x.startedAt = nowIso()), (x.error = undefined), (x.progress = 0.01)));
  const clientId = `studio-${j.id}`;
  let stopWatch = () => {};
  try {
    if (lastKind && lastKind !== j.kind) await comfy("/free", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }) }).catch(() => {});
    lastKind = j.kind;
    let startImage: string | undefined;
    if (j.startAssetId) {
      const a = db.getAsset(j.startAssetId);
      if (!a || !fs.existsSync(a.path)) throw new Error("Start image asset no longer exists");
      startImage = await uploadImage(a.path);
    }
    const wf = j.kind === "image" ? imageWorkflow(j) : clipWorkflow(j, startImage);
    let lastWrite = 0;
    stopWatch = watchProgress(clientId, (value, max) => {
      // Sampling is ~90% of the time; the decode at the end is the rest.
      const prog = Math.min(0.92, 0.02 + 0.9 * (value / max));
      const now = Date.now();
      if (now - lastWrite < 3000 && value < max) return;
      lastWrite = now;
      const elapsed = (now - t0) / 1000;
      updateJob(j.id, (x) => void ((x.progress = prog), (x.etaSec = Math.max(5, Math.round((elapsed / prog) * (1 - prog))))));
    });
    const { prompt_id } = await comfy<{ prompt_id: string }>("/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: wf, client_id: clientId }) }, 30_000);
    const outputs = await waitFor(prompt_id, j.id);
    const images = Object.values(outputs).flatMap((o: any) => (o?.images ?? []) as { filename: string; subfolder: string; type: string }[]);
    if (!images.length) throw new Error("ComfyUI finished without output images");
    const dir = path.join(UPLOADS_DIR, j.brandId);
    fs.mkdirSync(dir, { recursive: true });
    const fetchImg = async (im: { filename: string; subfolder: string; type: string }) =>
      Buffer.from(await comfy<ArrayBuffer>(`/view?${new URLSearchParams({ filename: im.filename, subfolder: im.subfolder ?? "", type: im.type ?? "temp" })}`, undefined, 60_000));
    let file: string;
    let mime: string;
    if (j.kind === "image") {
      file = path.join(dir, `ai-${j.id}.png`);
      fs.writeFileSync(file, await fetchImg(images[0]));
      mime = "image/png";
    } else {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `aigen-${j.id}-`));
      try {
        for (let i = 0; i < images.length; i++) fs.writeFileSync(path.join(tmp, `f${String(i).padStart(5, "0")}.png`), await fetchImg(images[i]));
        file = path.join(dir, `ai-${j.id}.mp4`);
        await ffmpeg(["-v", "error", "-y", "-framerate", String(CLIP_FPS), "-i", path.join(tmp, "f%05d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart", file]);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
      mime = "video/mp4";
    }
    const asset: Asset = db.saveAsset({
      id: nanoid(12),
      brandId: j.brandId,
      kind: j.kind === "image" ? "image" : "video",
      url: fileUrlFor(file),
      path: file,
      originalName: `${j.kind === "image" ? "AI image" : "AI clip"} - ${j.prompt.slice(0, 60)}${path.extname(file)}`,
      mime,
      size: fs.statSync(file).size,
      createdAt: nowIso(),
      source: "ai-local",
      aiJobId: j.id,
      prompt: j.prompt,
    });
    updateJob(j.id, (x) => void ((x.status = "done"), (x.progress = 1), (x.etaSec = 0), (x.assetId = asset.id), (x.assetUrl = asset.url), (x.finishedAt = nowIso())));
    console.log(`[aigen] ${j.kind} ${j.id} done in ${Math.round((Date.now() - t0) / 1000)}s`);
  } catch (e: any) {
    const cancelled = cancelRequested.has(j.id);
    updateJob(j.id, (x) => void ((x.status = cancelled ? "cancelled" : "failed"), (x.error = cancelled ? undefined : String(e?.message ?? e)), (x.finishedAt = nowIso())));
    if (!cancelled) console.warn(`[aigen] ${j.kind} ${j.id} failed: ${e?.message ?? e}`);
  } finally {
    stopWatch();
    cancelRequested.delete(j.id);
    runningId = undefined;
  }
}

async function waitFor(promptId: string, jobId: string): Promise<Record<string, unknown>> {
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    const h = await comfy<Record<string, any>>(`/history/${promptId}`).catch(() => ({}) as Record<string, any>);
    const e = h[promptId];
    if (!e) {
      if (cancelRequested.has(jobId)) {
        // Interrupted before it was recorded: drop it from the ComfyUI queue too.
        await comfy("/queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delete: [promptId] }) }).catch(() => {});
        throw new Error("cancelled");
      }
      continue;
    }
    const st = e.status ?? {};
    if (st.status_str === "error") {
      const msg = (st.messages ?? []).find((m: any) => m[0] === "execution_error")?.[1];
      throw new Error(msg ? `${msg.node_type}: ${msg.exception_message}`.trim() : "ComfyUI execution error");
    }
    if (cancelRequested.has(jobId) && (st.messages ?? []).some((m: any) => m[0] === "execution_interrupted")) throw new Error("cancelled");
    if (st.completed) return e.outputs ?? {};
  }
}

/** On boot: jobs that were running when the server stopped go back to the queue. */
export function resumeAfterRestart() {
  for (const j of listJobs({ status: "running", limit: 500 })) updateJob(j.id, (x) => void ((x.status = "queued"), (x.progress = 0)));
  if (listJobs({ status: "queued", limit: 1 }).length) setTimeout(kick, 5000);
}

// ---------- routes ----------
export function registerAiGenRoutes(app: Express) {
  const brandId = (req: Request) => {
    const id = String(req.params.id);
    if (!db.getBrand(id)) throw httpErr(404, "Brand not found");
    return id;
  };
  app.get("/api/ai-gen/status", async (_req, res) => res.json(await status()));
  app.get("/api/ai-gen/jobs", (req, res) =>
    res.json(listJobs({ brandId: typeof req.query.brandId === "string" ? req.query.brandId : undefined, status: typeof req.query.status === "string" ? req.query.status : undefined })),
  );
  app.get("/api/ai-gen/jobs/:jobId", (req, res) => {
    const j = getJob(String(req.params.jobId));
    if (!j) throw httpErr(404, "Job not found");
    res.json(j);
  });
  app.post("/api/ai-gen/jobs/:jobId/cancel", (req, res) => res.json(cancelJob(String(req.params.jobId))));
  app.post("/api/brands/:id/ai-gen", async (req, res) => {
    const b = req.body ?? {};
    await assertCanQueue(b.kind === "clip" ? "clip" : "image");
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
    const jobs = enqueue(brandId(req), {
      kind: b.kind,
      prompt: b.prompt,
      aspect: b.aspect,
      width: num(b.width),
      height: num(b.height),
      seconds: num(b.seconds),
      steps: num(b.steps),
      seed: num(b.seed),
      count: num(b.count),
      startAssetId: typeof b.startAssetId === "string" && b.startAssetId ? b.startAssetId : undefined,
      negativePrompt: typeof b.negativePrompt === "string" ? b.negativePrompt : undefined,
    });
    res.status(201).json(jobs);
  });
  resumeAfterRestart();
}
