// As-is posts (PhotoSpec): the owner's own finished designs, posted unchanged. No template, no renderer and no render
// PC: the server only converts each source image into what Instagram accepts, with sharp (libvips), so this works on
// the hosted Studio too.
//
// Instagram's image rules (checked 2026-12-01):
//  - https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media ("Image Specifications"):
//      Format JPEG · File size 8 MB maximum · aspect ratio "within a 4:5 to 1.91:1 range" · minimum width 320, maximum
//      width 1440 (scaled otherwise) · colour space sRGB (others are converted).
//  - https://developers.facebook.com/docs/instagram-platform/content-publishing ("Limitations"): "JPEG is the only image
//      format supported"; carousel images "are all cropped based on the first image in the carousel, with the default
//      being a 1:1 aspect ratio"; up to 20 items (Studio publishes at most 10, see instagram.ts).
// So: JPEG, sRGB, width ≤ 1440 (downscaled only), ratio outside 4:5–1.91:1 is padded (never cropped), and every
// carousel slide is padded to the first slide's ratio so Instagram has nothing to crop.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Brand, PhotoSource, PhotoSpec, Post } from "../../shared/types.ts";
import { RENDERS_DIR, fileUrlFor, localPathForUrl, nowIso } from "./config.ts";
import { getAsset, getPost, updatePost } from "./db.ts";

export const IG_MIN_RATIO = 4 / 5; // width / height, tallest allowed
export const IG_MAX_RATIO = 1.91; // widest allowed
export const IG_MAX_WIDTH = 1440;
export const IG_MIN_WIDTH = 320;
export const IG_MAX_BYTES = 8 * 1024 * 1024;
export const MAX_PHOTO_SLIDES = 10;
export const DEFAULT_PAD = "#ffffff";
const JPEG_QUALITIES = [95, 90, 85, 80, 72, 64];

export const isPhotoSpec = (s: any): s is PhotoSpec => !!s && s.kind === "photo";

export function clampRatio(r: number): number {
  return Math.min(IG_MAX_RATIO, Math.max(IG_MIN_RATIO, r));
}

export interface PhotoLayout {
  width: number; // output canvas
  height: number;
  contentWidth: number; // the source after scaling (1:1 when no scaling is needed)
  contentHeight: number;
  left: number; // padding
  top: number;
  right: number;
  bottom: number;
  scaled: boolean;
  padded: boolean;
}

/**
 * Where a w×h source goes on an Instagram-safe canvas. The canvas ratio is the source's own ratio clamped to
 * 4:5–1.91:1 (or `targetRatio`, e.g. a carousel's first slide); extra room is padding, centred. Downscaled to
 * ≤ 1440 px wide; upscaled only below Instagram's 320 px minimum.
 */
export function photoLayout(w: number, h: number, targetRatio?: number): PhotoLayout {
  if (!(w > 0 && h > 0)) throw new Error("image has no size");
  const r = w / h;
  const t = clampRatio(targetRatio ?? r);
  // canvas at source scale: widen (taller-than-target source) or heighten (wider-than-target source)
  const cw = r < t ? h * t : w;
  const ch = r > t ? w / t : h;
  let scale = Math.min(1, IG_MAX_WIDTH / cw);
  if (cw * scale < IG_MIN_WIDTH) scale = IG_MIN_WIDTH / cw;
  const width = Math.round(cw * scale);
  const height = Math.round(ch * scale);
  const contentWidth = Math.min(width, Math.round(w * scale));
  const contentHeight = Math.min(height, Math.round(h * scale));
  const left = Math.floor((width - contentWidth) / 2);
  const top = Math.floor((height - contentHeight) / 2);
  return {
    width,
    height,
    contentWidth,
    contentHeight,
    left,
    top,
    right: width - contentWidth - left,
    bottom: height - contentHeight - top,
    scaled: scale !== 1,
    padded: width !== contentWidth || height !== contentHeight,
  };
}

export function cleanPadColor(v: unknown): string | undefined {
  return typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()) ? v.trim().toLowerCase() : undefined;
}

/** Pixel size after EXIF orientation (orientations 5–8 swap width and height). */
async function orientedSize(src: string): Promise<{ width: number; height: number }> {
  const m = await sharp(src, { limitInputPixels: 200_000_000 }).metadata();
  if (!m.width || !m.height) throw new Error(`Not a readable image: ${path.basename(src)}`);
  return (m.orientation ?? 1) >= 5 ? { width: m.height, height: m.width } : { width: m.width, height: m.height };
}

export interface NormalizedPhoto {
  path: string;
  width: number;
  height: number;
  bytes: number;
  quality: number;
  srcWidth: number;
  srcHeight: number;
  padded: boolean;
  scaled: boolean;
}

/** Convert one image to an Instagram-safe JPEG at `out` (see photoLayout). Transparent areas are filled with padColor. */
export async function normalizePhoto(src: string, out: string, o: { targetRatio?: number; padColor?: string } = {}): Promise<NormalizedPhoto> {
  const { width: srcWidth, height: srcHeight } = await orientedSize(src);
  const L = photoLayout(srcWidth, srcHeight, o.targetRatio);
  const background = cleanPadColor(o.padColor) ?? DEFAULT_PAD;
  const base = () => {
    let img = sharp(src, { limitInputPixels: 200_000_000 }).rotate(); // apply EXIF orientation
    if (L.scaled) img = img.resize(L.contentWidth, L.contentHeight, { fit: "fill", kernel: "lanczos3" });
    img = img.flatten({ background });
    if (L.padded) img = img.extend({ top: L.top, bottom: L.bottom, left: L.left, right: L.right, background });
    return img.toColourspace("srgb");
  };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  for (const quality of JPEG_QUALITIES) {
    const buf = await base().jpeg({ quality, chromaSubsampling: quality >= 90 ? "4:4:4" : "4:2:0", mozjpeg: true }).toBuffer();
    if (buf.length <= IG_MAX_BYTES || quality === JPEG_QUALITIES[JPEG_QUALITIES.length - 1]) {
      if (buf.length > IG_MAX_BYTES) throw new Error(`${path.basename(src)} is still over Instagram's 8 MB limit as a JPEG`);
      fs.writeFileSync(out, buf);
      return { path: out, width: L.width, height: L.height, bytes: buf.length, quality, srcWidth, srcHeight, padded: L.padded, scaled: L.scaled };
    }
  }
  throw new Error("unreachable");
}

/** Local file for a source: its asset's stored path, else one of this server's /files URLs. */
function sourcePath(s: PhotoSource): string {
  const a = s.assetId ? getAsset(s.assetId) : undefined;
  const p = a?.path && fs.existsSync(a.path) ? a.path : localPathForUrl(s.url);
  if (!p || !fs.existsSync(p)) throw new Error(`The original image for this post is missing from the media library (${s.assetId || s.url})`);
  return p;
}

/** Validate an incoming PhotoSpec (or asset ids) against the brand's image library. Throws readable errors. */
export function normalizePhotoSpec(spec: any, brand: Pick<Brand, "id">): PhotoSpec {
  const ids: string[] = Array.isArray(spec?.sources) ? spec.sources.map((s: any) => String(s?.assetId ?? "")) : Array.isArray(spec?.assetIds) ? spec.assetIds.map(String) : [];
  return { kind: "photo", sources: photoSources(ids, brand.id), ...(cleanPadColor(spec?.padColor) ? { padColor: cleanPadColor(spec.padColor) } : {}) };
}

export function photoSources(assetIds: string[], brandId: string): PhotoSource[] {
  const ids = assetIds.map((x) => String(x ?? "").trim()).filter(Boolean);
  if (!ids.length) throw new Error("Give at least one image asset id (mediaAssetIds). Upload the image to the brand's media library first.");
  if (ids.length > MAX_PHOTO_SLIDES) throw new Error(`At most ${MAX_PHOTO_SLIDES} images per post`);
  return ids.map((id) => {
    const a = getAsset(id);
    if (!a || a.brandId !== brandId) throw new Error(`Image asset ${id} is not in this brand's media library`);
    if (a.kind !== "image") throw new Error(`Asset ${id} is a ${a.kind}, not an image`);
    return { assetId: a.id, url: a.url };
  });
}

/** Normalise every source of a PhotoSpec post into outDir → JPEG urls + thumb, and the spec with sizes filled in. */
export async function renderPhotoOutputs(post: Pick<Post, "id" | "spec" | "revision">, outDir: string): Promise<{ urls: string[]; thumb: string; spec: PhotoSpec }> {
  const spec = post.spec as PhotoSpec;
  if (!isPhotoSpec(spec) || !spec.sources?.length) throw new Error("as-is post has no images");
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) if (/^(photo-\d+|thumb)\.jpg$/.test(f)) fs.rmSync(path.join(outDir, f), { force: true });
  const v = `?v=${post.revision ?? 1}`;
  const urls: string[] = [];
  const sources: PhotoSource[] = [];
  let target: number | undefined;
  let first: NormalizedPhoto | undefined;
  for (const [i, s] of spec.sources.slice(0, MAX_PHOTO_SLIDES).entries()) {
    const src = sourcePath(s);
    const r = await normalizePhoto(src, path.join(outDir, `photo-${i + 1}.jpg`), { targetRatio: target, padColor: spec.padColor });
    if (i === 0) {
      first = r;
      target = r.width / r.height; // carousel: later slides padded to the first slide's (Instagram-safe) ratio
    }
    urls.push(fileUrlFor(r.path) + v);
    sources.push({ ...s, width: r.srcWidth, height: r.srcHeight });
  }
  const thumbPath = path.join(outDir, "thumb.jpg");
  await sharp(first!.path).resize({ width: 480 }).jpeg({ quality: 82 }).toFile(thumbPath);
  return { urls, thumb: fileUrlFor(thumbPath) + v, spec: { ...spec, sources, width: first!.width, height: first!.height } };
}

/**
 * Normalise an as-is post now (on this server, hosted or not). Same outcome as a finished render: "ready" (waiting for
 * the owner's yes), or "approved" only if the owner had already approved this post while it was processing.
 */
export async function runPhotoJob(postId: string): Promise<Post | undefined> {
  const p = getPost(postId);
  if (!p || !isPhotoSpec(p.spec)) return p;
  try {
    const r = await renderPhotoOutputs(p, path.join(RENDERS_DIR, p.id));
    return updatePost(postId, (x) => {
      if (isPhotoSpec(x.spec)) x.spec = { ...r.spec, padColor: x.spec.padColor };
      x.mediaUrls = r.urls;
      x.thumbnailUrl = r.thumb;
      x.renderProgress = 1;
      x.error = undefined;
      if (x.status === "rendering" || x.status === "changes_requested") x.status = x.approvedPending ? "approved" : "ready";
      delete x.approvedPending;
      x.updatedAt = nowIso();
    });
  } catch (e: any) {
    return updatePost(postId, (x) => {
      x.status = "failed";
      delete x.approvedPending;
      x.error = `Could not prepare the image: ${e?.message ?? e}`;
      x.renderProgress = undefined;
    });
  }
}
