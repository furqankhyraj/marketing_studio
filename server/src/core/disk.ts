// Room on disk for big video files (4K long videos are 1-3 GB). A full disk stops the database, so a big file is
// refused, or a render not started, while there is still room to spare. Small files are never checked.
import fs from "node:fs";

const GB = 1024 ** 3;
/** Biggest video file Studio takes: the render PC's finished videos, library uploads, clip sources. */
export const MAX_VIDEO_BYTES = 4 * GB;
/** Files up to this size are taken without looking at the disk. */
export const BIG_FILE_BYTES = 500 * 1024 * 1024;
/** What must stay free after a big file is stored on the server. */
export const KEEP_FREE_BYTES = 10 * GB;

export function freeBytes(dir: string): number | undefined {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return undefined; // unknown: don't block on it
  }
}

const gb = (n: number) => `${(n / GB).toFixed(1)} GB`;

/** Why `bytes` can't be written with `keep` bytes left over, or undefined when they fit. */
export function noRoom(bytes: number, keep: number, free: number | undefined, what: string): string | undefined {
  if (free === undefined || free - bytes >= keep) return undefined;
  return `Not enough disk space for ${what}: it needs ${gb(bytes)} with ${gb(keep)} left over, and ${gb(free)} is free. Free up space, then try again`;
}

/** Refuses (507) a big incoming file that would leave the server short of space. */
export function checkIncoming(bytes: number, dir: string, keep = KEEP_FREE_BYTES) {
  if (!(bytes > BIG_FILE_BYTES)) return;
  const why = noRoom(bytes, keep, freeBytes(dir), "this file");
  if (why) throw Object.assign(new Error(why), { status: 507 });
}
