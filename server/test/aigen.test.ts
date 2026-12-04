// Local AI generation (aigen.ts) against a stub ComfyUI HTTP server (never touches a real ComfyUI).
// Run: cd server && npm test   (throwaway DATA_DIR in the OS temp folder)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "aigen-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "http://localhost:4397";

// ---------- tiny PNG (16x16 solid colour) ----------
function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
function png(r: number, g: number, b: number, size = 16): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ---------- stub ComfyUI ----------
const prompts: { id: string; prompt: any; outputs: number; fail?: boolean }[] = [];
const uploads: string[] = [];
let freed = 0;
let haveModels = true;
let failNext = false;
const stub = http.createServer((req, res) => {
  const url = new URL(req.url!, "http://x");
  const json = (v: unknown, code = 200) => (res.writeHead(code, { "Content-Type": "application/json" }), res.end(JSON.stringify(v)));
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (url.pathname === "/system_stats") return json({ devices: [{ type: "mps" }] });
    // Like real ComfyUI: /models/<folder> never lists .gguf files; the loader nodes' options do.
    if (url.pathname.startsWith("/models/")) return json(url.pathname.endsWith("/vae") ? ["flux2-vae.safetensors", "Wan2.2_VAE.safetensors"] : []);
    const opts = (node: string, input: string, files: string[]) => json({ [node]: { input: { required: { [input]: [haveModels ? files : []] } } } });
    if (url.pathname === "/object_info/UnetLoaderGGUF") return opts("UnetLoaderGGUF", "unet_name", ["Wan2.2-TI2V-5B-Q5_K_M.gguf", "flux-2-klein-4b-Q8_0.gguf"]);
    if (url.pathname === "/object_info/CLIPLoaderGGUF") return opts("CLIPLoaderGGUF", "clip_name", ["Qwen3-4B-Q8_0.gguf", "umt5-xxl-encoder-Q5_K_M.gguf"]);
    if (url.pathname === "/object_info/VAELoader") return opts("VAELoader", "vae_name", ["Wan2.2_VAE.safetensors", "flux2-vae.safetensors"]);
    if (url.pathname === "/free") return (freed++, json({}));
    if (url.pathname === "/upload/image") {
      const m = body.match(/filename="([^"]+)"/);
      uploads.push(m?.[1] ?? "?");
      return json({ name: m?.[1] ?? "x.png", subfolder: "" });
    }
    if (url.pathname === "/prompt") {
      const p = JSON.parse(body).prompt;
      const id = `p${prompts.length + 1}`;
      const isClip = Object.values(p).some((n: any) => n.class_type === "Wan22ImageToVideoLatent");
      prompts.push({ id, prompt: p, outputs: isClip ? 5 : 1, fail: failNext });
      failNext = false;
      return json({ prompt_id: id });
    }
    if (url.pathname.startsWith("/history/")) {
      const p = prompts.find((x) => x.id === url.pathname.split("/")[2]);
      if (!p) return json({});
      if (p.fail) return json({ [p.id]: { status: { status_str: "error", completed: false, messages: [["execution_error", { node_type: "KSampler", exception_message: "MPS backend out of memory" }]] }, outputs: {} } });
      const images = Array.from({ length: p.outputs }, (_, i) => ({ filename: `${p.id}_${i}.png`, subfolder: "", type: "temp" }));
      return json({ [p.id]: { status: { status_str: "success", completed: true, messages: [] }, outputs: { "13": { images } } } });
    }
    if (url.pathname === "/view") {
      const i = Number((url.searchParams.get("filename") ?? "").match(/_(\d+)\.png$/)?.[1] ?? 0);
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end(png(40 * i, 120, 200));
    }
    json({ error: "not found" }, 404);
  });
});

let ai: typeof import("../src/aigen.ts");
let db: typeof import("../src/db.ts");
let brandId: string;

before(async () => {
  await new Promise<void>((r) => stub.listen(0, "127.0.0.1", r));
  process.env.COMFYUI_URL = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  db = await import("../src/db.ts");
  ai = await import("../src/aigen.ts");
  brandId = "brand-ai";
  const now = new Date().toISOString();
  db.saveBrand({ id: brandId, name: "Test Brand", instagramHandle: "test", analysisStatus: "idle", igConnected: false, createdAt: now, updatedAt: now } as any);
});
after(() => {
  stub.close();
  fs.rmSync(DATA, { recursive: true, force: true });
});

async function waitDone(id: string, ms = 20_000) {
  const t0 = Date.now();
  for (;;) {
    const j = ai.getJob(id)!;
    if (["done", "failed", "cancelled"].includes(j.status)) return j;
    if (Date.now() - t0 > ms) throw new Error(`timeout, job is ${j.status}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

test("framesFor gives 4n+1 frames at 24 fps, clamped to 1–5 s", () => {
  assert.equal(ai.framesFor(2), 49);
  assert.equal(ai.framesFor(0.2), 25);
  assert.equal(ai.framesFor(9), 121);
  for (const s of [1, 1.5, 2, 3, 4, 5]) assert.equal((ai.framesFor(s) - 1) % 4, 0);
});

test("workflows use the installed models and the right nodes", () => {
  const base = { id: "x", brandId, status: "queued", progress: 0, createdAt: "", seed: 7, prompt: "a mug" } as const;
  const img = ai.imageWorkflow({ ...base, kind: "image", width: 768, height: 1344, steps: 4 });
  assert.equal(img["1"].inputs.unet_name, "flux-2-klein-4b-Q8_0.gguf");
  assert.equal(img["2"].inputs.type, "flux2");
  assert.equal(img["8"].inputs.steps, 4);
  assert.equal(img["9"].inputs.noise_seed, 7);
  const t2v = ai.clipWorkflow({ ...base, kind: "clip", width: 480, height: 832, frames: 49, steps: 20 });
  assert.equal(t2v["7"].inputs.length, 49);
  assert.equal(t2v["7"].inputs.start_image, undefined);
  const i2v = ai.clipWorkflow({ ...base, kind: "clip", width: 480, height: 832, frames: 49, steps: 20 }, "start.png");
  assert.deepEqual(i2v["7"].inputs.start_image, ["12", 0]);
  assert.equal(i2v["11"].inputs.image, "start.png");
});

test("enqueue validates input and snaps sizes", () => {
  assert.throws(() => ai.enqueue(brandId, { kind: "image", prompt: "" }), /prompt is required/);
  assert.throws(() => ai.enqueue("nope", { kind: "image", prompt: "a mug" }), /Brand not found/);
  assert.throws(() => ai.enqueue(brandId, { kind: "clip", prompt: "move", startAssetId: "missing" }), /Start image asset not found/);
});

test("status reports ready models and missing ones", async () => {
  let s = await ai.status();
  assert.equal(s.online, true);
  assert.deepEqual(s.ready, { image: true, clip: true });
  haveModels = false;
  s = await ai.status();
  assert.equal(s.ready.image, false);
  assert.ok(s.missing.includes("flux-2-klein-4b-Q8_0.gguf"));
  haveModels = true;
});

test("image job runs end to end and becomes a brand asset", async () => {
  const [j] = ai.enqueue(brandId, { kind: "image", prompt: "Realistic photo of a handmade mug", aspect: "1:1", width: 1000 });
  assert.equal(j.width % 16, 0);
  const done = await waitDone(j.id);
  assert.equal(done.status, "done", done.error);
  const a = db.getAsset(done.assetId!)!;
  assert.equal(a.kind, "image");
  assert.equal(a.source, "ai-local");
  assert.equal(a.prompt, "Realistic photo of a handmade mug");
  assert.ok(fs.existsSync(a.path));
  assert.deepEqual(fs.readFileSync(a.path).subarray(1, 4).toString(), "PNG");
});

test("ComfyUI errors fail the job with the node message", async () => {
  failNext = true;
  const [j] = ai.enqueue(brandId, { kind: "image", prompt: "will fail" });
  const done = await waitDone(j.id);
  assert.equal(done.status, "failed");
  assert.match(done.error!, /KSampler: MPS backend out of memory/);
});

test("queued jobs can be cancelled", () => {
  const jobs = ai.enqueue(brandId, { kind: "image", prompt: "three variations", count: 3 });
  const last = jobs[2];
  const c = ai.cancelJob(last.id);
  assert.equal(c.status, "cancelled");
  assert.throws(() => ai.cancelJob(last.id), /already cancelled/);
});

test("image-to-video clip uploads the start image, frees models on kind switch and encodes an mp4", async (t) => {
  const { FFMPEG } = await import("../src/audio.ts");
  if (!FFMPEG) return t.skip("ffmpeg-static not installed");
  // wait for the image jobs from the previous test to drain
  for (const j of ai.listJobs({ brandId })) if (j.status === "queued" || j.status === "running") await waitDone(j.id);
  const startFile = path.join(DATA, "start.png");
  fs.writeFileSync(startFile, png(200, 100, 50));
  const asset = db.saveAsset({ id: "start-asset", brandId, kind: "image", url: "http://x/start.png", path: startFile, originalName: "start.png", mime: "image/png", size: 1, createdAt: new Date().toISOString() });
  const freedBefore = freed;
  const [j] = ai.enqueue(brandId, { kind: "clip", prompt: "steam rises slowly", startAssetId: asset.id, seconds: 1 });
  assert.equal(j.frames, 25);
  const done = await waitDone(j.id, 60_000);
  assert.equal(done.status, "done", done.error);
  assert.ok(freed > freedBefore, "models freed when switching image → clip");
  assert.ok(uploads.length >= 1);
  const a = db.getAsset(done.assetId!)!;
  assert.equal(a.kind, "video");
  assert.equal(a.mime, "video/mp4");
  assert.ok(fs.statSync(a.path).size > 0);
  const wf = prompts.at(-1)!.prompt;
  assert.equal(wf["7"].inputs.length, 25);
  assert.ok(wf["11"], "LoadImage node present for image-to-video");
});

test("assertCanQueue refuses kinds whose models are not installed", async () => {
  await ai.assertCanQueue("image");
  haveModels = false;
  await assert.rejects(ai.assertCanQueue("clip"), /AI video clips are not installed.*Wan2\.2-TI2V-5B-Q5_K_M\.gguf/);
  haveModels = true;
});
