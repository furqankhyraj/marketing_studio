// Node side of the frame runtime: bundles the compositions for the browser (esbuild) and captures
// frames in headless Chrome (puppeteer, the same browser build HyperFrames uses). No Remotion involved.
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(HERE, "..", "..");
const CACHE = path.join(PKG_ROOT, ".frames-cache");
const TIMEOUT = 90_000;

let bundled: Promise<string> | null = null;

/** Builds .frames-cache/index.html + bundle.js once per process; returns the file:// URL of the page. */
export function getPageUrl(): Promise<string> {
  if (!bundled) {
    bundled = (async () => {
      await fs.mkdir(CACHE, { recursive: true });
      await build({
        entryPoints: [path.join(HERE, "browser.tsx")],
        outfile: path.join(CACHE, "bundle.js"),
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "chrome120",
        jsx: "automatic",
        // The compositions still import from "remotion" (so the old engine keeps working during the
        // migration); in this bundle that name resolves to our own runtime.
        alias: { remotion: path.join(HERE, "index.tsx") },
        define: { "process.env.NODE_ENV": '"production"' },
        minify: true,
        logLevel: "silent",
      });
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent}</style></head><body><div id="root"></div><script src="bundle.js"></script></body></html>`;
      await fs.writeFile(path.join(CACHE, "index.html"), html);
      return pathToFileURL(path.join(CACHE, "index.html")).href;
    })().catch((e) => {
      bundled = null;
      throw e;
    });
  }
  return bundled;
}

export async function withBrowser<T>(fn: (browser: Browser) => Promise<T>): Promise<T> {
  const browser = await puppeteer.launch({
    headless: true,
    args: ["--allow-file-access-from-files", "--autoplay-policy=no-user-gesture-required", "--hide-scrollbars", "--font-render-hinting=none"],
  });
  try {
    return await fn(browser);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export interface Mounted {
  page: Page;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
}

/** Opens the page, mounts composition `id` with `props` and returns its resolved size and duration. */
export async function mount(browser: Browser, id: string, props: Record<string, unknown>): Promise<Mounted> {
  const url = await getPageUrl();
  const page = await browser.newPage();
  page.setDefaultTimeout(TIMEOUT);
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warn") console.warn(`[frames:${id}] ${m.text()}`);
  });
  page.on("pageerror", (e) => console.warn(`[frames:${id}] ${(e as Error).message}`));
  await page.setViewport({ width: 1080, height: 1920, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: "load" });
  const meta = await page.evaluate((cid, p) => (window as any).__frames.mount(cid, p), id, props as any);
  await page.setViewport({ width: meta.width, height: meta.height, deviceScaleFactor: 1 });
  return { page, ...meta };
}

export async function seek(m: Mounted, frame: number): Promise<void> {
  await m.page.evaluate((f) => (window as any).__frames.seek(f), frame);
}

/** Screenshots the mounted composition; `scale` < 1 makes a downscaled copy (thumbnails). */
export async function capture(m: Mounted, output: string, opts: { format: "jpeg" | "png" | "webp"; quality?: number; scale?: number }): Promise<string> {
  await fs.mkdir(path.dirname(output), { recursive: true });
  await m.page.screenshot({
    path: output as `${string}.png`,
    type: opts.format,
    quality: opts.format === "png" ? undefined : opts.quality ?? 90,
    clip: { x: 0, y: 0, width: m.width, height: m.height, scale: opts.scale ?? 1 },
    omitBackground: false,
  });
  return output;
}

/** One still of composition `id` at `frame`, written to each of `outputs`. */
export async function renderStillFrames(
  id: string,
  props: Record<string, unknown>,
  frame: number | ((durationInFrames: number) => number),
  outputs: { file: string; format: "jpeg" | "png" | "webp"; quality?: number; scale?: number }[],
  browser?: Browser,
): Promise<string[]> {
  const run = async (b: Browser) => {
    const m = await mount(b, id, props);
    try {
      const f = typeof frame === "function" ? frame(m.durationInFrames) : frame;
      await seek(m, Math.max(0, Math.min(m.durationInFrames - 1, Math.round(f))));
      const files: string[] = [];
      for (const o of outputs) files.push(await capture(m, path.resolve(o.file), o));
      return files;
    } finally {
      await m.page.close().catch(() => undefined);
    }
  };
  return browser ? run(browser) : withBrowser(run);
}
