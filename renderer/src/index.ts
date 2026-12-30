// Social MCP Studio renderer — public API (see CONTRACTS.md "Renderer API").
// Importable from other packages (e.g. server/ via `import("../../renderer/src/index.ts")` under tsx):
// all paths are resolved from import.meta.url, never from process.cwd().
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { bundle } from "@remotion/bundler";
import {
  ensureBrowser,
  openBrowser,
  renderMedia,
  renderStill as remotionRenderStill,
  selectComposition,
} from "@remotion/renderer";
import type { CarouselSpec, CaptionStyleMeta, MediaRef, ReelSpec, StyleMeta } from "../../shared/types.ts";
import { openerSeconds } from "../../shared/opener.ts";
import { CAPTION_STYLES, STYLE_LIST } from "./remotion/styles/meta.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(HERE, "remotion", "entry.ts");
const PKG_ROOT = path.resolve(HERE, "..");

const CONCURRENCY = Math.max(1, Math.min(8, Math.floor(os.cpus().length / 2)));
const DELAY_RENDER_TIMEOUT = 90_000;
const VIDEO_RENDER_TIMEOUT = 300_000;
// Remotion sizes its video frame cache from the machine's memory, not the container's limit: on the 3 GB render
// worker the decoder was killed by the kernel (SIGKILL) and every reel with video clips timed out.
const VIDEO_CACHE_BYTES = 256 * 1024 * 1024;
// a decoded 4K frame is ~33 MB: the 4K chapters (render PC only) need room for more than a handful
const VIDEO_CACHE_BYTES_4K = 1024 * 1024 * 1024;

// ---------------------------------------------------------------- metadata

export function listStyles(): StyleMeta[] {
  return STYLE_LIST.map((s) => ({ ...s, tags: [...s.tags], supports: [...s.supports] }));
}

export function listCaptionStyles(): CaptionStyleMeta[] {
  return CAPTION_STYLES.map((c) => ({ ...c }));
}

// ---------------------------------------------------------------- bundling (once per process)

let bundlePromise: Promise<string> | null = null;
let browserReady: Promise<void> | null = null;

export function getServeUrl(): Promise<string> {
  if (!bundlePromise) {
    bundlePromise = bundle({
      entryPoint: ENTRY,
      // rootDir anchors webpack's cache + public dir inside renderer/ regardless of the caller's cwd
      rootDir: PKG_ROOT,
    }).catch((err) => {
      bundlePromise = null; // allow retry on next call
      throw err;
    });
  }
  return bundlePromise;
}

function getBrowserReady(): Promise<void> {
  if (!browserReady) {
    // with RENDER_BROWSER_PATH there is nothing to download
    browserReady = (process.env.RENDER_BROWSER_PATH ? Promise.resolve() : ensureBrowser())
      .then(() => undefined)
      .catch((err) => {
        browserReady = null;
        throw err;
      });
  }
  return browserReady;
}

export async function withBrowser<T>(fn: (browser: Awaited<ReturnType<typeof openBrowser>>) => Promise<T>): Promise<T> {
  await getBrowserReady();
  // RENDER_BROWSER_PATH: another Chrome headless shell, for machines where Remotion's own download doesn't start
  const browser = await openBrowser("chrome", { chromiumOptions: { gl: "angle" }, ...(process.env.RENDER_BROWSER_PATH ? { browserExecutable: process.env.RENDER_BROWSER_PATH } : {}) });
  try {
    return await fn(browser);
  } finally {
    await browser.close({ silent: true }).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- media preflight

const probeCache = new Map<string, { ok: boolean; at: number }>();

/** Returns true if the URL answers with a 2xx within the timeout. Failed media is dropped so renders never crash. */
export async function probe(url: string | undefined, kind: "image" | "video" | "audio"): Promise<boolean> {
  if (!url || typeof url !== "string") return false;
  if (!/^https?:\/\//i.test(url) && !url.startsWith("data:")) return false;
  if (url.startsWith("data:")) return true;
  const cached = probeCache.get(url);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.ok;
  let ok = false;
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Range: "bytes=0-2047" },
      redirect: "follow",
      signal: AbortSignal.timeout(12_000),
    });
    const type = (res.headers.get("content-type") || "").toLowerCase();
    ok = res.ok && !type.startsWith("text/html");
    if (ok && type && !type.includes("octet-stream")) {
      if (kind === "image") ok = type.startsWith("image/");
      else if (kind === "video") ok = type.startsWith("video/") || type.includes("mp4") || type.includes("quicktime");
      else ok = type.startsWith("audio/") || type.startsWith("video/");
    }
    await res.body?.cancel().catch(() => undefined);
  } catch {
    ok = false;
  }
  if (!ok) console.warn(`[renderer] media unavailable, falling back to brand colors: ${url}`);
  probeCache.set(url, { ok, at: Date.now() });
  return ok;
}

async function checkMedia(m: MediaRef | undefined): Promise<MediaRef | undefined> {
  if (!m?.src) return undefined;
  const kind = m.kind === "video" ? "video" : "image";
  if (!(await probe(m.src, kind))) return undefined;
  if (kind === "video") {
    // Keep (or measure) the clip's length: the renderer slows / loops a short clip so it never freezes on its last frame.
    const known = Number(m.durationSec);
    const durationSec = known > 0 ? known : await clipSeconds(m.src);
    const startSec = Number(m.startSec) > 0 ? Number(m.startSec) : 0;
    return { src: m.src, kind, ...(durationSec ? { durationSec } : {}), ...(startSec && (!durationSec || startSec < durationSec - 0.5) ? { startSec } : {}), ...(m.mirror ? { mirror: true } : {}) };
  }
  return { src: m.src, kind, ...(m.frame === "phone" ? { frame: "phone" as const } : {}), ...(m.mirror ? { mirror: true } : {}) };
}

async function clipSeconds(src: string): Promise<number | undefined> {
  // ffprobe reads only the header (moov) of a URL or file; no ffprobe / no answer in 20 s = unknown (plays as before)
  return new Promise((resolve) => {
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", src], { timeout: 20000 }, (err, out) => {
      const sec = Number(String(out ?? "").trim());
      resolve(!err && sec > 0 ? sec : undefined);
    });
  });
}

function clampNum(v: unknown, d: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : d;
}

const fontCache = new Map<string, string | undefined>();
/** A brand font file as a data: URL (the render page can't load a cross-origin font without CORS); undefined if unreachable. */
async function inlineFont(url: string | undefined): Promise<string | undefined> {
  if (!url || !/^https?:\/\//i.test(url)) return url?.startsWith("data:") ? url : undefined;
  if (fontCache.has(url)) return fontCache.get(url);
  let out: string | undefined;
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
    const buf = Buffer.from(await res.arrayBuffer());
    if (res.ok && buf.length > 1000 && buf.length < 15 * 1024 * 1024) {
      const ext = (url.split("?")[0].match(/\.(ttf|otf|woff2?)$/i)?.[1] ?? "ttf").toLowerCase();
      out = `data:font/${ext};base64,${buf.toString("base64")}`;
    }
  } catch {
    out = undefined;
  }
  if (!out) console.warn(`[renderer] brand font not reachable, using Lateef: ${url}`);
  fontCache.set(url, out);
  return out;
}
export async function prepareScriptFonts(f: ReelSpec["brand"]["scriptFonts"]): Promise<ReelSpec["brand"]["scriptFonts"]> {
  if (!f?.urdu && !f?.arabic) return undefined;
  const [urdu, arabic] = await Promise.all([inlineFont(f.urdu), inlineFont(f.arabic)]);
  const out = { ...(urdu ? { urdu, urduScale: f.urduScale } : {}), ...(arabic ? { arabic, arabicScale: f.arabicScale } : {}) };
  return urdu || arabic ? out : undefined;
}

async function prepareReel(spec: ReelSpec): Promise<ReelSpec> {
  const brand = { ...spec.brand, name: spec.brand?.name || "Brand", colors: { ...(spec.brand?.colors ?? ({} as ReelSpec["brand"]["colors"])) } };
  const scenes = (spec.scenes?.length ? spec.scenes : [{ id: "s1", durationSec: 3, headline: brand.name }]).map((s, i) => ({
    ...s,
    id: s.id || `s${i + 1}`,
    headline: String(s.headline ?? ""),
    durationSec: clampNum(s.durationSec, 3, 0.5, 60),
  }));
  const [logoOk, musicOk, voiceOk, medias] = await Promise.all([
    brand.logoUrl ? probe(brand.logoUrl, "image") : Promise.resolve(false),
    spec.music?.src ? probe(spec.music.src, "audio") : Promise.resolve(false),
    spec.voiceover?.src ? probe(spec.voiceover.src, "audio") : Promise.resolve(false),
    Promise.all(scenes.map((s) => checkMedia(s.media))),
  ]);
  // Explainer stickers: keep the ones whose picture loads
  const stickers = await Promise.all(scenes.map(async (s) => (s.stickers?.length ? (await Promise.all(s.stickers.slice(0, 3).map(async (k) => ({ ...k, media: await checkMedia(k.media) })))).filter((k) => k.media) : undefined)));
  const openerMedia = spec.opener?.media ? await checkMedia(spec.opener.media) : undefined;
  const scriptFonts = await prepareScriptFonts(brand.scriptFonts);
  return {
    ...spec,
    opener: spec.opener ? { ...spec.opener, media: openerMedia } : undefined,
    width: Math.round(clampNum(spec.width, 1080, 240, 3840)),
    height: Math.round(clampNum(spec.height, 1920, 240, 3840)),
    fps: Math.round(clampNum(spec.fps, 30, 1, 60)),
    brand: { ...brand, logoUrl: logoOk ? brand.logoUrl : undefined, scriptFonts },
    scenes: scenes.map((s, i) => ({ ...s, media: medias[i], stickers: stickers[i]?.length ? stickers[i] : undefined })),
    music: musicOk && spec.music ? spec.music : undefined,
    voiceover: voiceOk && spec.voiceover ? spec.voiceover : undefined,
    captions: Array.isArray(spec.captions) ? spec.captions : undefined,
  };
}

async function prepareCarousel(spec: CarouselSpec): Promise<CarouselSpec> {
  const brand = { ...spec.brand, name: spec.brand?.name || "Brand" };
  const slides = (spec.slides?.length ? spec.slides : [{ headline: brand.name }]).slice(0, 10);
  const [logoOk, medias] = await Promise.all([
    brand.logoUrl ? probe(brand.logoUrl, "image") : Promise.resolve(false),
    Promise.all(slides.map((s) => checkMedia(s.media))),
  ]);
  return {
    ...spec,
    width: Math.round(clampNum(spec.width, 1080, 240, 3840)),
    height: Math.round(clampNum(spec.height, 1350, 240, 3840)),
    brand: { ...brand, logoUrl: logoOk ? brand.logoUrl : undefined },
    slides: slides.map((s, i) => ({ ...s, headline: String(s.headline ?? ""), media: medias[i] })),
  };
}

// ---------------------------------------------------------------- render API

export async function renderReel(
  spec: ReelSpec,
  outDir: string,
  onProgress?: (p: number) => void,
): Promise<{ videoPath: string; thumbnailPath: string }> {
  const out = path.resolve(outDir);
  await fs.mkdir(out, { recursive: true });
  const prepared = await prepareReel(spec);
  const serveUrl = await getServeUrl();
  const inputProps = { spec: prepared };
  const videoPath = path.join(out, "reel.mp4");
  const thumbnailPath = path.join(out, "thumb.jpg");
  // Video clips (film chapters, slow motion) make the first frame fetches slow on a small server: wait longer and
  // decode fewer clips at once.
  const videos = (prepared.scenes ?? []).filter((s: any) => s.media?.kind === "video").length;
  const timeout = videos ? VIDEO_RENDER_TIMEOUT : DELAY_RENDER_TIMEOUT;
  // Long video chapters and reels for YouTube (renderScale 2): the same layout drawn at twice the pixels, so text, SVG and big pictures are
  // really 4K and nothing is enlarged afterwards. Four times the pixels per browser tab, so fewer tabs at once.
  const scale = Math.max(1, Math.min(2, Number(spec.renderScale) || 1));
  const big = scale > 1;
  const concurrency = videos > 2 || big ? Math.min(CONCURRENCY, 2) : CONCURRENCY;

  await withBrowser(async (browser) => {
    const composition = await selectComposition({ serveUrl, id: "Reel", inputProps, puppeteerInstance: browser, timeoutInMilliseconds: timeout });
    let last = -1;
    await renderMedia({
      composition,
      serveUrl,
      inputProps,
      codec: "h264",
      audioCodec: "aac",
      pixelFormat: "yuv420p",
      enforceAudioTrack: true,
      outputLocation: videoPath,
      overwrite: true,
      concurrency,
      ...(big ? { scale, jpegQuality: 92 } : {}),
      offthreadVideoCacheSizeInBytes: big ? VIDEO_CACHE_BYTES_4K : VIDEO_CACHE_BYTES,
      // with video clips, also: one decoder thread, and encode after the frames instead of alongside them, so
      // ffmpeg's memory doesn't come on top of Chrome's and the decoder's (not for 4K: it would first write every
      // frame to disk, gigabytes per chapter)
      ...(videos && !big ? { offthreadVideoThreads: 1, disallowParallelEncoding: true } : {}),
      puppeteerInstance: browser,
      timeoutInMilliseconds: timeout,
      onProgress: ({ progress }) => {
        const p = Math.round(progress * 0.95 * 100) / 100;
        if (p !== last) {
          last = p;
          onProgress?.(p);
        }
      },
    });
    // thumbnail: ~1.4s in (after the first scene's entrance), clamped to the video
    const frame = Math.min(composition.durationInFrames - 1, Math.round(composition.fps * (1.4 + openerSeconds(prepared.opener))));
    await remotionRenderStill({
      offthreadVideoCacheSizeInBytes: VIDEO_CACHE_BYTES,
      composition,
      serveUrl,
      inputProps,
      frame,
      output: thumbnailPath,
      imageFormat: "jpeg",
      jpegQuality: 88,
      overwrite: true,
      puppeteerInstance: browser,
      timeoutInMilliseconds: timeout,
    });
  });
  onProgress?.(1);
  return { videoPath, thumbnailPath };
}

export async function renderCarousel(spec: CarouselSpec, outDir: string): Promise<{ imagePaths: string[] }> {
  const out = path.resolve(outDir);
  await fs.mkdir(out, { recursive: true });
  const prepared = await prepareCarousel(spec);
  const serveUrl = await getServeUrl();
  const imagePaths: string[] = [];
  await withBrowser(async (browser) => {
    for (let i = 0; i < prepared.slides.length; i++) {
      const inputProps = { spec: prepared, index: i };
      const composition = await selectComposition({ serveUrl, id: "CarouselSlide", inputProps, puppeteerInstance: browser, timeoutInMilliseconds: DELAY_RENDER_TIMEOUT });
      const file = path.join(out, `slide-${String(i + 1).padStart(2, "0")}.png`);
      await remotionRenderStill({
        offthreadVideoCacheSizeInBytes: VIDEO_CACHE_BYTES,
        composition,
        serveUrl,
        inputProps,
        frame: Math.min(composition.durationInFrames - 1, 75), // entrances settled
        output: file,
        imageFormat: "png",
        overwrite: true,
        puppeteerInstance: browser,
        timeoutInMilliseconds: DELAY_RENDER_TIMEOUT,
      });
      imagePaths.push(file);
    }
  });
  return { imagePaths };
}

/**
 * Preview frames before a full render: one still from the middle of each of up to `count` scenes (spread over the reel),
 * in one browser session, no voice-over or music. Returns the JPEG paths in scene order.
 */
export async function renderPreview(spec: ReelSpec, outDir: string, count = 4): Promise<string[]> {
  const dir = path.resolve(outDir);
  await fs.mkdir(dir, { recursive: true });
  const prepared = await prepareReel(spec);
  const fps = prepared.fps || 30;
  const opener = Math.round(openerSeconds(prepared.opener) * fps);
  const starts: number[] = [];
  let at = opener;
  for (const s of prepared.scenes) {
    const len = Math.max(1, Math.round(s.durationSec * fps));
    starts.push(at + Math.round(len * 0.6)); // past the entrance animation
    at += len;
  }
  const n = Math.min(count, starts.length);
  const pick = n <= 1 ? [0] : Array.from({ length: n }, (_, i) => Math.round((i * (starts.length - 1)) / (n - 1)));
  const serveUrl = await getServeUrl();
  const inputProps = { spec: prepared };
  const out: string[] = [];
  await withBrowser(async (browser) => {
    const composition = await selectComposition({ serveUrl, id: "Reel", inputProps, puppeteerInstance: browser, timeoutInMilliseconds: DELAY_RENDER_TIMEOUT });
    for (const [k, i] of [...new Set(pick)].entries()) {
      const file = path.join(dir, `preview-${k + 1}.jpg`);
      await remotionRenderStill({
        offthreadVideoCacheSizeInBytes: VIDEO_CACHE_BYTES,
        composition, serveUrl, inputProps, output: file, imageFormat: "jpeg", jpegQuality: 85, overwrite: true,
        frame: Math.max(0, Math.min(composition.durationInFrames - 1, starts[i])),
        scale: 0.5, puppeteerInstance: browser, timeoutInMilliseconds: DELAY_RENDER_TIMEOUT,
      });
      out.push(file);
    }
  });
  return out;
}

export async function renderStill(spec: ReelSpec, frame: number, outFile: string): Promise<string> {
  const file = path.resolve(outFile);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const prepared = await prepareReel(spec);
  const serveUrl = await getServeUrl();
  const inputProps = { spec: prepared };
  const ext = path.extname(file).toLowerCase();
  const imageFormat = ext === ".jpg" || ext === ".jpeg" ? "jpeg" : ext === ".webp" ? "webp" : "png";
  await withBrowser(async (browser) => {
    const composition = await selectComposition({ serveUrl, id: "Reel", inputProps, puppeteerInstance: browser, timeoutInMilliseconds: DELAY_RENDER_TIMEOUT });
    const f = Math.max(0, Math.min(composition.durationInFrames - 1, Math.round(Number(frame) || 0)));
    await remotionRenderStill({
      offthreadVideoCacheSizeInBytes: VIDEO_CACHE_BYTES,
      composition,
      serveUrl,
      inputProps,
      frame: f,
      output: file,
      imageFormat,
      jpegQuality: imageFormat === "jpeg" ? 90 : undefined,
      overwrite: true,
      puppeteerInstance: browser,
      timeoutInMilliseconds: DELAY_RENDER_TIMEOUT,
    });
  });
  return file;
}

// ---------------------------------------------------------------- single-image feed posts (see ./image.ts)
export { renderImagePost, renderPinImage, IMAGE_DESIGNS } from "./image.ts";

// ---------------------------------------------------------------- clips from long videos (see ./clip.ts)
export { renderClipReel } from "./clip.ts";
