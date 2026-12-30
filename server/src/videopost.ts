// As-is video reels (VideoAsIsSpec): the owner's finished MP4/MOV, posted exactly as made. No render, no re-encode.
// Studio reads the file (mp4probe.ts), refuses one Instagram wouldn't take (and says why), copies it into the post's
// render folder, and prepares the cover. Runs on the server itself, so it works on the hosted Studio.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Post, VideoAsIsSpec } from "../../shared/types.ts";
import { RENDERS_DIR, fileUrlFor, nowIso } from "./config.ts";
import { getAsset, getPost, updatePost } from "./db.ts";
import { igReelProblems, probeMp4 } from "./mp4probe.ts";

export const isVideoAsIsSpec = (s: any): s is VideoAsIsSpec => !!s && s.kind === "video";
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

/** Validate an incoming VideoAsIsSpec against the brand's library. */
export function normalizeVideoSpec(spec: any, brandId: string): VideoAsIsSpec {
  const id = String(spec?.source?.assetId ?? spec?.assetId ?? "").trim();
  const a = id ? getAsset(id) : undefined;
  if (!a || a.brandId !== brandId) throw httpErr(400, "Give a video asset id from this brand's media library (upload the MP4 first)");
  if (a.kind !== "video") throw httpErr(400, `Asset ${id} is a ${a.kind}, not a video`);
  const out: VideoAsIsSpec = { kind: "video", source: { assetId: a.id, url: a.url } };
  if (spec?.coverAssetId) {
    const c = getAsset(String(spec.coverAssetId));
    if (!c || c.brandId !== brandId || c.kind !== "image") throw httpErr(400, "coverAssetId must be an image in this brand's library");
    out.coverAssetId = c.id;
  }
  if (spec?.coverOffsetMs !== undefined && spec.coverOffsetMs !== null) {
    const ms = Math.round(Number(spec.coverOffsetMs));
    if (!Number.isFinite(ms) || ms < 0) throw httpErr(400, "coverOffsetMs must be 0 or more (milliseconds into the video)");
    out.coverOffsetMs = ms;
  }
  return out;
}

/** Check, copy and prepare an as-is video post. Same outcome as a finished render: "ready" for the owner's yes. */
export async function runVideoJob(postId: string): Promise<Post | undefined> {
  const p = getPost(postId);
  if (!p || !isVideoAsIsSpec(p.spec)) return p;
  const spec = p.spec;
  try {
    const a = getAsset(spec.source.assetId);
    if (!a || !fs.existsSync(a.path)) throw new Error("the video is missing from the media library");
    const info = probeMp4(a.path);
    // a file that is only too big for Instagram (4K, or too heavy) still goes: YouTube gets it untouched, the other
    // apps a 1080p copy made on the render PC (uhd.ts)
    const big = igReelProblems(info).length > 0 && !!info.width && !!info.height && Math.min(info.width, info.height) > 1080;
    const problems = igReelProblems(big ? { ...info, width: 1080, bytes: 0, bitrateKbps: undefined } : info);
    if (problems.length) throw new Error(`Instagram won't take this file as a reel: ${problems.join("; ")}. Export it again with those fixed (Studio posts videos as-is and doesn't re-encode them).`);
    const dir = path.join(RENDERS_DIR, p.id);
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(a.path).toLowerCase() === ".mov" ? ".mov" : ".mp4";
    const dest = path.join(dir, `reel${ext}`);
    fs.rmSync(dest, { force: true });
    if (!big)
      try {
        fs.linkSync(a.path, dest); // same disk: no copy needed
      } catch {
        fs.copyFileSync(a.path, dest);
      }
    const v = `?v=${p.revision ?? 1}`;
    let cover: string | undefined;
    if (spec.coverAssetId) {
      const c = getAsset(spec.coverAssetId);
      if (!c || !fs.existsSync(c.path)) throw new Error("the cover image is missing from the media library");
      const coverPath = path.join(dir, "cover.jpg");
      await sharp(c.path).rotate().flatten({ background: "#ffffff" }).resize({ width: 1080, withoutEnlargement: true }).toColourspace("srgb").jpeg({ quality: 88 }).toFile(coverPath);
      cover = fileUrlFor(coverPath) + v;
    }
    const out = updatePost(postId, (x) => {
      if (isVideoAsIsSpec(x.spec))
        x.spec = { ...x.spec, probe: { durationSec: Math.round(info.durationSec * 100) / 100, width: info.width, height: info.height, fps: info.fps, videoCodec: info.videoCodec, audioCodec: info.audioCodec, bytes: info.bytes, editLists: info.editLists } };
      x.mediaUrls = big ? [] : [fileUrlFor(dest) + v];
      if (big) x.uhdUrl = a.url;
      else delete x.uhdUrl;
      x.thumbnailUrl = cover;
      if (cover) x.coverUrl = cover;
      else delete x.coverUrl;
      if (spec.coverOffsetMs !== undefined) x.coverThumbOffsetMs = spec.coverOffsetMs;
      x.error = undefined;
      x.updatedAt = nowIso();
      if (big) return; // stays "rendering" until its 1080p copy is there
      x.renderProgress = 1;
      if (x.status === "rendering" || x.status === "changes_requested") x.status = x.approvedPending ? "approved" : "ready";
      delete x.approvedPending;
    });
    if (big) (await import("./render.ts")).queueCopy(postId);
    return out;
  } catch (e: any) {
    return updatePost(postId, (x) => {
      x.status = "failed";
      delete x.approvedPending;
      x.error = String(e?.message ?? e);
      x.renderProgress = undefined;
    });
  }
}
