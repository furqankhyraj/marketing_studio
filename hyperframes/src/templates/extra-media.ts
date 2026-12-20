// Extra pictures/clips a scene names by URL (panel.items), beyond its one `media`.
import type { Ctx } from "./common.ts";

export interface ExtraMedia {
  path: string;
  kind: "image" | "video";
}

const VIDEO = /\.(mp4|mov|webm|m4v)(\?|#|$)/i;

/** Register `url` as an asset of the reel and return its local path; undefined when it isn't an http(s) URL. */
export function extraMedia(ctx: Ctx, url: string | undefined, name: string): ExtraMedia | undefined {
  const u = String(url ?? "").trim();
  if (!/^https?:\/\//i.test(u)) return undefined;
  const kind = VIDEO.test(u) ? "video" : "image";
  let ext = kind === "video" ? "mp4" : "jpg";
  try {
    const m = new URL(u).pathname.toLowerCase().match(/\.(png|jpe?g|webp|gif|avif|mp4|mov|webm|m4v)$/);
    if (m) ext = m[1] === "jpeg" ? "jpg" : m[1];
  } catch {
    /* keep default */
  }
  const file = `${name}.${ext}`;
  if (!ctx.assets.some((a) => a.name === file)) ctx.assets.push({ name: file, src: u });
  return { path: `./assets/${file}`, kind };
}

/** <img> or a muted <video> timed to [start, start+dur). */
export function extraTag(m: ExtraMedia, cls: string, start: number, dur: number, id: string): string {
  if (m.kind === "video") return `<video id="${id}" class="${cls}" src="${m.path}" muted playsinline data-start="${start}" data-duration="${dur}" data-track-index="4"></video>`;
  return `<img class="${cls}" src="${m.path}" alt="" />`;
}
