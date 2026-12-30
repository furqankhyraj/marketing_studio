// YouTube gets every video in 4K (owner, 30 Dec 2026). A reel that goes to YouTube is drawn once at 2160x3840; that file
// (post.uhdUrl) is for YouTube only, and a 1080x1920 copy made from it stays the post's normal video (mediaUrls[0]) for
// the preview, Instagram, Facebook, TikTok and Pinterest: Instagram refuses anything wider than 1920 px
// (https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media).
// Long videos are 4K through their chapters' renderScale (longvideo.ts) and have no copy.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { Post } from "../../shared/types.ts";
import { localPathForUrl } from "./config.ts";

export const UHD_SCALE = 2;
export const UHD_NAME = "reel-4k.mp4";

/** The 1080p copy of a 4K video: same frames and sound. Written under a temporary name, so a failure leaves no half file. */
export async function make1080Copy(ffmpeg: string | undefined, from: string, to: string): Promise<void> {
  if (!ffmpeg) throw new Error("ffmpeg not found: can't make the 1080p copy of the 4K video");
  const tmp = `${to}.part.mp4`;
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", from, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale='if(gt(iw,ih),-2,1080)':'if(gt(iw,ih),1080,-2)':flags=lanczos", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-maxrate", "20M", "-bufsize", "40M", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", tmp];
  try {
    await new Promise<void>((resolve, reject) => {
      const p = spawn(ffmpeg, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      p.stderr.on("data", (d) => (err = (err + d).slice(-1000)));
      p.on("error", reject);
      p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`the 1080p copy failed (ffmpeg ${code}): ${err}`))));
    });
    fs.renameSync(tmp, to);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** A finished 4K render at `videoPath` becomes reel-4k.mp4 next to it, and `videoPath` its 1080p copy. Returns the 4K file. */
export async function splitUhd(ffmpeg: string | undefined, videoPath: string): Promise<string> {
  const uhd = path.join(path.dirname(videoPath), UHD_NAME);
  fs.renameSync(videoPath, uhd);
  await make1080Copy(ffmpeg, uhd, videoPath);
  return uhd;
}

const localFile = (u: string | undefined) => (u ? localPathForUrl(u.split("?")[0]) : undefined);

/** The file YouTube gets: the 4K one when this render has it, else the post's normal video. */
export function youtubeFile(post: Pick<Post, "mediaUrls" | "uhdUrl" | "spec">): string | undefined {
  const normal = localFile(post.mediaUrls[0]);
  const uhd = localFile(post.uhdUrl);
  if (!uhd || !fs.existsSync(uhd)) return normal;
  // a 4K file left from another revision is another video; the owner's own 4K file sits in the library instead
  const asIs = (post.spec as { kind?: string } | undefined)?.kind === "video";
  return asIs || (normal && path.dirname(uhd) === path.dirname(normal)) ? uhd : normal;
}
