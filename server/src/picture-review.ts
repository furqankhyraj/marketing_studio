// The picture check: before a reel or story can be approved, Claude looks at every picture it shows, numbered, next to
// the words of its scene, and fails the post when a picture is a placeholder (3D icon, clip art, a stock mock-up), has
// nothing to do with what the scene says, is blank or broken, or is not family-safe. Until 18 Dec 2026 the only checks
// were the sound check and CLIP's family-safe check, so Saqqa reels with a "video player" 3D icon and a laptop photo
// for "send it on WhatsApp" reached the owner's approvals marked "pass" (owner: "is video ko kisi ne audit kia hai??").
//
// One contact sheet per post (sharp, on the hosted Studio: no render engines needed), one vision call. The verdict is
// stored on the post for that revision; a failed check blocks approval (finish() and both approve routes) unless the
// owner approves anyway. An approved post that fails goes back to "ready" with the reason.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { MediaRef, Post, PictureReview } from "../../shared/types.ts";
import { localPathForUrl, nowIso } from "./config.ts";
import { getBrand, getPost, listPosts, updatePost } from "./db.ts";
import { askJsonWithImage, llmAvailable } from "./llm.ts";

export interface ScenePicture {
  n: number;
  src: string;
  where: string; // "opener", "scene 3", "scene 3 sticker"
  words: string; // what the scene says on screen / in the voice-over
}

const IMG = /\.(jpe?g|png|webp|avif)(\?|#|$)/i;
const isPicture = (m: MediaRef | undefined): m is MediaRef => !!m?.src && (m.kind === "image" || (m.kind !== "video" && IMG.test(m.src)));

/** Every picture a reel or story shows, with the words of the scene it belongs to (repeats listed once). */
export function scenePictures(post: Pick<Post, "type" | "spec" | "title">): ScenePicture[] {
  if (post.type !== "reel" && post.type !== "story") return [];
  const spec = post.spec as any;
  const scenes: any[] = spec?.engine === "hyperframes" ? spec?.templateInput?.scenes ?? [] : Array.isArray(spec?.scenes) ? spec.scenes : [];
  const out: ScenePicture[] = [];
  const byKey = new Map<string, ScenePicture>();
  // a picture shown in several scenes is one tile that must fit every one of them (the family-safe check swaps a
  // failed picture for another of the post, so the opener's picture turned up again under "Har module ka task")
  const add = (m: MediaRef | undefined, where: string, words: string) => {
    if (!isPicture(m)) return;
    const key = m.src.split("?")[0];
    const w = words.replace(/\s+/g, " ").trim().slice(0, 220);
    const had = byKey.get(key);
    if (had) {
      had.where += `, ${where}`;
      had.words += ` | ${where}: ${w || "(no words)"}`;
      return;
    }
    const pic = { n: out.length + 1, src: m.src, where, words: w };
    byKey.set(key, pic);
    out.push(pic);
  };
  const sceneWords = (s: any) => [s?.headline, s?.subtext, s?.captionText ?? s?.voiceoverText].filter(Boolean).join(" · ");
  const o = spec?.opener;
  if (o) {
    add(o.before, "opener (before)", [o.text, o.label, post.title].filter(Boolean).join(" · "));
    add(o.media, "opener", [o.text, o.reveal, post.title].filter(Boolean).join(" · "));
  }
  scenes.forEach((s, i) => {
    add(s?.media, `scene ${i + 1}`, sceneWords(s));
    for (const st of s?.stickers ?? []) add(st?.media, `scene ${i + 1} sticker`, [st?.label, st?.query, sceneWords(s)].filter(Boolean).join(" · "));
  });
  return out;
}

async function pictureBytes(src: string): Promise<Buffer | undefined> {
  const local = localPathForUrl(src);
  if (local && fs.existsSync(local)) return fs.readFileSync(local);
  if (!/^https?:\/\//.test(src)) return undefined;
  const r = await fetch(src, { signal: AbortSignal.timeout(20_000) }).catch(() => undefined);
  return r?.ok ? Buffer.from(await r.arrayBuffer()) : undefined;
}

const TILE = 360;
const LABEL = 44;
/** A numbered contact sheet of the pictures (each shown whole, letterboxed). Pictures that won't load become a grey tile. */
export async function contactSheet(pics: ScenePicture[], file: string): Promise<string> {
  const cols = Math.min(4, Math.max(1, pics.length));
  const rows = Math.ceil(pics.length / cols);
  const tiles = await Promise.all(
    pics.map(async (p) => {
      const bytes = await pictureBytes(p.src).catch(() => undefined);
      const img = bytes
        ? await sharp(bytes).rotate().resize(TILE, TILE, { fit: "contain", background: "#202020" }).jpeg().toBuffer().catch(() => undefined)
        : undefined;
      const label = Buffer.from(
        `<svg width="${TILE}" height="${LABEL}"><rect width="100%" height="100%" fill="#000"/><text x="12" y="31" font-family="sans-serif" font-size="28" font-weight="bold" fill="#ffeb3b">${p.n}${img ? "" : " (did not load)"}</text></svg>`,
      );
      return { img, label };
    }),
  );
  const composites: { input: Buffer; left: number; top: number }[] = [];
  tiles.forEach((t, i) => {
    const left = (i % cols) * TILE;
    const top = Math.floor(i / cols) * (TILE + LABEL);
    composites.push({ input: t.label, left, top });
    if (t.img) composites.push({ input: t.img, left, top: top + LABEL });
  });
  await sharp({ create: { width: cols * TILE, height: rows * (TILE + LABEL), channels: 3, background: "#404040" } })
    .composite(composites)
    .jpeg({ quality: 82 })
    .toFile(file);
  return file;
}

const SYSTEM = `You check the pictures of a short social video before it is posted. You are strict: a viewer who sees a picture that does not show what is being said, or that looks like a placeholder, stops trusting the brand.
Fail a picture (ok: false) when ANY of these is true:
- placeholder: a generic 3D icon, clip art, emoji-like render, a stock "user interface" mock-up, a play-button graphic, or anything that only stands in for the real thing;
- off-topic: it does not show what its scene's words talk about (a picture listed for several scenes must fit every one of them) (a laptop on a bed for "send it on WhatsApp", an office desk for "course module task"). A close, clear illustration of the idea is fine; a merely "techy" or "business" stock photo is not;
- broken: blank, grey "did not load", mostly black, a tiny or blurry picture, or a watermark / stock-site logo on it;
- unsafe: not family-safe (revealing clothing, suggestive pose). Children watch.
Screenshots of the brand's own course or app are fine where the words talk about the course, a lesson, a prompt or the app. The brand's own examples of its work (before/after pictures, AI-made portraits or product ads) are fine where the words talk about such work.
For each picture give ok and, when not ok, the problem in a few plain words and what would fit instead.`;

/** Run the check on one post (current revision) and store it. Returns the review, or undefined when nothing to check. */
export async function reviewPictures(postId: string): Promise<PictureReview | undefined> {
  const post = getPost(postId);
  if (!post || !post.mediaUrls?.length) return undefined;
  const pics = scenePictures(post);
  const revision = post.revision;
  const media = post.mediaUrls[0];
  if (!pics.length) return undefined;
  if (!llmAvailable()) return undefined;
  const brand = getBrand(post.brandId);
  const file = path.join(os.tmpdir(), `picture-check-${post.id}-${revision}.jpg`);
  let review: PictureReview;
  try {
    await contactSheet(pics, file);
    const user = `Brand: ${brand?.name ?? ""}${brand?.brain?.niche ? ` (${brand.brain.niche})` : ""}. Video: "${post.title ?? ""}".
The sheet shows ${pics.length} picture${pics.length === 1 ? "" : "s"}, numbered. Each one and the words of the scene it is shown with:
${pics.map((p) => `${p.n}. ${p.where}: ${p.words || "(no words)"}`).join("\n")}

Reply as {"pictures":[{"n":1,"ok":true},{"n":2,"ok":false,"problem":"..."}]} with one entry per number.`;
    const res = await askJsonWithImage<{ pictures?: { n: number; ok: boolean; problem?: string }[] }>(SYSTEM, user, file);
    const got = new Map((res?.pictures ?? []).map((x) => [Number(x.n), x]));
    const bad = pics
      .map((p) => ({ p, v: got.get(p.n) }))
      .filter(({ v }) => v && v.ok === false)
      .map(({ p, v }) => ({ n: p.n, where: p.where, src: p.src, problem: String(v!.problem ?? "doesn't fit").slice(0, 200) }));
    review = { revision, media, checkedAt: nowIso(), status: bad.length ? "fail" : "pass", checked: pics.length, problems: bad };
  } catch (e: any) {
    review = { revision, media, checkedAt: nowIso(), status: "error", checked: pics.length, problems: [], error: String(e?.message ?? e).slice(0, 300) };
  } finally {
    fs.rm(file, { force: true }, () => undefined);
  }
  updatePost(postId, (x) => {
    if (x.revision !== revision || x.mediaUrls?.[0] !== media) return; // edited or rendered again meanwhile: that one gets its own check
    x.pictureReview = review;
    const block = pictureBlock(x, true);
    if (block && x.status === "approved") {
      x.status = "ready"; // approved while the check ran (or before it existed): back to the owner with the reason
      x.error = block;
    } else if (block && x.status === "ready") x.error = block;
  });
  console.log(`[picture-check] ${postId} r${revision}: ${review.status}${review.problems.length ? ` (${review.problems.map((p) => p.where).join(", ")})` : ""}${review.error ? `: ${review.error}` : ""}`);
  return review;
}

/** The stored check is for this exact render (same revision and same rendered file). */
export const current = (p: { revision: number; mediaUrls?: string[]; pictureReview?: PictureReview }) =>
  !!p.pictureReview && p.pictureReview.revision === p.revision && (!p.pictureReview.media || p.pictureReview.media === p.mediaUrls?.[0]);

export const pictureProblemText = (r: PictureReview) => r.problems.map((p) => `${p.where}: ${p.problem}`).join("; ");

/**
 * Why this post can't be approved because of its pictures, or undefined. No check yet (and one can run) blocks approval
 * while it runs; a check that couldn't run doesn't block (it is shown as a warning), so a Claude outage never stops posting.
 */
export function pictureBlock(p: Pick<Post, "type" | "revision" | "mediaUrls" | "spec" | "title"> & { pictureReview?: PictureReview; pictureCheckOverride?: number }, forApproval: boolean): string | undefined {
  if (p.type !== "reel" && p.type !== "story") return undefined;
  if (!p.mediaUrls?.length || !scenePictures(p).length) return undefined;
  const r = p.pictureReview;
  if (!current(p)) return forApproval && llmAvailable() ? "The picture check is still running on this version: try again in a minute" : undefined;
  if (r!.status === "fail" && p.pictureCheckOverride !== p.revision) return `The picture check failed: ${pictureProblemText(r!)}. Swap those pictures and render again`;
  return undefined;
}

// ---- running it ----
const queue: string[] = [];
let busy = false;
/** Check this post's pictures soon (after a render). One at a time: each is a Claude call. */
export function queuePictureReview(postId: string): void {
  if (!queue.includes(postId)) queue.push(postId);
  void drain();
}
async function drain() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) await reviewPictures(queue.shift()!).catch((e) => console.warn("[picture-check]", e?.message ?? e));
  } finally {
    busy = false;
  }
}
/** Posts waiting for approval or already approved whose current version has no check yet (older renders, missed runs). */
export function sweepPictureReviews(max = 4): number {
  if (!llmAvailable()) return 0;
  const due = [...listPosts({ status: "ready" }), ...listPosts({ status: "approved" })]
    .filter((p) => (p.type === "reel" || p.type === "story") && p.mediaUrls?.length && !current(p))
    .filter((p) => scenePictures(p).length)
    .slice(0, max);
  due.forEach((p) => queuePictureReview(p.id));
  return due.length;
}
export function startPictureReviews(): void {
  setTimeout(() => sweepPictureReviews(), 60_000);
  setInterval(() => sweepPictureReviews(), 10 * 60_000).unref?.();
}
