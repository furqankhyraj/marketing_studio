// The picture check: before a reel or story can be approved, Claude looks at every picture it shows, numbered, next to
// the words of its scene, and fails the post when a picture is a placeholder (3D icon, clip art, a stock mock-up), has
// nothing to do with what the scene says, is blank or broken, or is not family-safe. Until 18 Dec 2026 the only checks
// were the sound check and CLIP's family-safe check, so Saqqa reels with a "video player" 3D icon and a laptop photo
// for "send it on WhatsApp" reached the owner's approvals marked "pass" (owner: "is video ko kisi ne audit kia hai??").
//
// One contact sheet per post (sharp, on the hosted Studio: no render engines needed), one vision call. The verdict is
// stored on the post for that revision; a failed check blocks approval (finish() and both approve routes) unless the
// owner approves anyway. An approved post that fails goes back to "ready" with the reason.
//
// A failed reel fixes itself (Furqan, 18 Dec 2026: "audit khud comment pass kar raha hai, to video approval per kaisay
// agai"): each failed picture is swapped for a brand picture or stock photo that fits the scene (never one that failed
// before), the reel renders again and is checked again. Until it passes it stays out of Approvals; after MAX_FIXES
// rounds the failed pictures are dropped, and only a reel that still fails then waits in the Library for the owner.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { MediaRef, Post, PictureReview } from "../../shared/types.ts";
import { localPathForUrl, nowIso } from "./config.ts";
import { getBrand, getPost, listAssets, listPosts, saveAsset, updatePost } from "./db.ts";
import { askJsonWithImage, llmAvailable } from "./llm.ts";
import { effectNamed } from "../../shared/effect-demos.ts";

export interface ScenePicture {
  n: number;
  src: string;
  where: string; // "opener", "scene 3", "scene 3 sticker"
  words: string; // what the scene says on screen / in the voice-over
  at: (string | number)[][]; // where it sits in the spec (one path per place it is shown), for swapping it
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
  const add = (m: MediaRef | undefined, where: string, words: string, at: (string | number)[]) => {
    if (!isPicture(m)) return;
    const key = m.src.split("?")[0];
    const w = words.replace(/\s+/g, " ").trim().slice(0, 220);
    const had = byKey.get(key);
    if (had) {
      had.where += `, ${where}`;
      had.words += ` | ${where}: ${w || "(no words)"}`;
      had.at.push(at);
      return;
    }
    const pic = { n: out.length + 1, src: m.src, where, words: w, at: [at] };
    byKey.set(key, pic);
    out.push(pic);
  };
  const sceneWords = (s: any) => [s?.headline, s?.subtext, s?.captionText ?? s?.voiceoverText].filter(Boolean).join(" · ");
  const o = spec?.opener;
  if (o) {
    add(o.before, "opener (before)", [o.text, o.label, post.title].filter(Boolean).join(" · "), ["opener", "before"]);
    add(o.media, "opener", [o.text, o.reveal, post.title].filter(Boolean).join(" · "), ["opener", "media"]);
  }
  const base = spec?.engine === "hyperframes" ? ["templateInput", "scenes"] : ["scenes"];
  scenes.forEach((s, i) => {
    add(s?.media, `scene ${i + 1}`, sceneWords(s), [...base, i, "media"]);
    (s?.stickers ?? []).forEach((st: any, k: number) => add(st?.media, `scene ${i + 1} sticker`, [st?.label, st?.query, sceneWords(s)].filter(Boolean).join(" · "), [...base, i, "stickers", k, "media"]));
  });
  return out;
}

// ---- coverage: a reel that is mostly text cards (Furqan, 20 Dec 2026: "reels totally text hain, viewer jab tak real
// screen nahi dekhta nahi rukta"). With reelRecipe.pictureGate set, scene 1 and that share of scenes must show a real
// picture or clip; Studio first fills the empty scenes itself (brand picture, else stock), then holds the reel.
const SCREEN_TEMPLATES = new Set(["chat-skit", "drawn-story", "one-take", "desk-editor", "doorway"]);
const URL_IN = /https?:\/\/\S+/i;
const scenesOf = (spec: any): any[] => (spec?.engine === "hyperframes" ? spec?.templateInput?.scenes ?? [] : Array.isArray(spec?.scenes) ? spec.scenes : []);
/** Does this scene show a real picture or clip (its media, or a picture/clip URL in its panel items)? */
export function scenePictured(s: any): boolean {
  if (s?.media?.src) return true;
  return (s?.panel?.items ?? []).some((it: unknown) => URL_IN.test(String(it ?? "")));
}
export function pictureCoverage(post: Pick<Post, "spec">): { scenes: number; pictured: number; first: boolean; empty: number[] } {
  const spec = post.spec as any;
  const sc = scenesOf(spec);
  const empty = sc.map((s, i) => (scenePictured(s) ? -1 : i)).filter((i) => i >= 0);
  const first = !!spec?.opener?.media?.src || (sc.length > 0 && scenePictured(sc[0]));
  return { scenes: sc.length, pictured: sc.length - empty.length, first, empty };
}
/** Why the reel fails the brand's picture gate, or undefined (no gate, not a reel, or enough pictures). */
export function coverageGap(post: Pick<Post, "type" | "spec"> & { brandId?: string; title?: string; hook?: string }): string | undefined {
  if (post.type !== "reel") return undefined;
  // a chat skit IS a phone screen (its bubbles carry the story); a drawn story, a one-take and a doorway are one long picture; the desk editor plays its clip on every shot: none is a text-card reel
  if (SCREEN_TEMPLATES.has(String((post.spec as any)?.template ?? ""))) return undefined;
  const unshown = demoGap(post);
  if (unshown) return unshown;
  const gate = post.brandId ? getBrand(post.brandId)?.reelRecipe?.pictureGate : undefined;
  if (!gate || !(gate > 0)) return undefined;
  const c = pictureCoverage(post);
  if (!c.scenes) return undefined;
  const same = sameProof(post);
  if (same) return same;
  const need = Math.ceil(c.scenes * gate);
  if (c.first && c.pictured >= need) return undefined;
  return `Too much text, too few real pictures: ${c.pictured} of ${c.scenes} scenes show a picture or clip${c.first ? "" : " and scene 1 shows none"} (needs scene 1 + ${need}). Add real screens or pictures to scenes ${c.empty.map((i) => i + 1).join(", ")}`;
}

/**
 * Teach by showing (Furqan, 21 Dec 2026: "jo hum keh rahay hai woh khud video may ho"): a reel scene whose headline
 * names a video effect must play it (only the headline: a subtext may quote an example prompt that mentions one) (scene.demo on a designed reel), not only name it on a text card.
 */
export function demoGap(post: Pick<Post, "type" | "spec">): string | undefined {
  if (post.type !== "reel") return undefined;
  const hf = (post.spec as any)?.engine === "hyperframes";
  const bad = scenesOf(post.spec as any)
    .map((s, i) => ({ i, e: effectNamed(s?.headline), plays: !hf && !!s?.demo && !!s?.media?.src }))
    .filter((x) => x.e && !x.plays);
  if (!bad.length) return undefined;
  return `The reel names an effect but doesn't show it: ${bad.map((x) => `scene ${x.i + 1} (${x.e!.name})`).join(", ")}. Set that scene's effect demo (Reel editor → scene → Effect) so it plays on screen`;
}

const PROOF = /\b(before|after|pehle|baad|day\s*1|vs\.?\s*(aaj|today|now)|farq|then\s+vs\s+now)\b/i;
/** A before/after reel whose "after" is the same picture as its "before" proves nothing ("Day 1 vs aaj", 20 Dec 2026). */
export function sameProof(post: Pick<Post, "spec"> & { title?: string; hook?: string }): string | undefined {
  if (!PROOF.test(`${post.title ?? ""} ${post.hook ?? ""}`)) return undefined;
  const srcs = scenesOf(post.spec as any).map((s) => String(s?.media?.src ?? "").split("?")[0]).filter(Boolean);
  if (new Set(srcs).size >= 2) return undefined;
  return "A before/after reel needs two different real pictures (the after must look different): it shows the same picture or only one";
}

/**
 * Fill the empty scenes of a reel that fails the picture gate (brand picture, else stock, by the scene's search words or
 * headline), then render again. Uses the same rounds as fixPictures; returns the scenes filled, or undefined.
 */
export async function fillEmptyScenes(postId: string, find?: Finder, rerender?: (id: string) => unknown): Promise<string[] | undefined> {
  const post = getPost(postId);
  if (!post || !coverageGap(post)) return undefined;
  if (post.status !== "ready" && post.status !== "approved") return undefined;
  const round = (post.pictureFixes ?? 0) + 1;
  if (round > MAX_FIXES) return undefined;
  find ??= (await import("./planner.ts")).replacementPicture;
  const spec = structuredClone(post.spec) as any;
  const sc = scenesOf(spec);
  const exclude = new Set([...(post.pictureRejected ?? []), ...sc.map((s) => String(s?.media?.src ?? "").split("?")[0]).filter(Boolean)]);
  const done: string[] = [];
  for (const i of pictureCoverage(post).empty) {
    const s = sc[i];
    const query = String(s?.mediaQuery || plainWords(s?.headline) || "").trim();
    if (!query) continue;
    const m = await find(post.brandId, query, exclude).catch(() => undefined);
    if (!m) continue;
    exclude.add(m.src.split("?")[0]);
    s.media = m;
    done.push(`scene ${i + 1} (${query})`);
  }
  if (!done.length) return undefined;
  const updated = updatePost(postId, (x) => {
    x.spec = spec;
    x.pictureFixes = round;
    if (x.status === "approved") x.status = "ready";
    x.error = `Adding real pictures to text-only scenes (round ${round} of ${MAX_FIXES}): ${done.join("; ")}`;
  });
  console.log(`[picture-fill] ${postId} round ${round}: ${done.join("; ")}`);
  if (updated) await (rerender ?? (async (id: string) => (await import("./render.ts")).enqueueRender(id, "picture gate fill")))(postId);
  return done;
}
/** Posts whose current version already had a fill attempt (so the sweep doesn't search again every 10 minutes). */
const fillTried = new Set<string>();
const plainWords = (s: unknown) => String(s ?? "").replace(/\*/g, "").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 5).join(" ");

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
For each picture give ok and, when not ok, the problem in a few plain words and what would fit instead, plus "query": 2 to 5 plain English words to search a stock photo library for a real photo that would fit (e.g. "smartphone instagram comment", "same man several photos").`;

/** What the checker answers when it couldn't open the sheet: no verdict on any picture. */
export const UNSEEN = /(couldn't|could not|can't|cannot|unable to) (open|read|find|load|access) (the|this) (picture|image|file|sheet)/i;

/** Run the check on one post (current revision) and store it. Returns the review, or undefined when nothing to check. */
export async function reviewPictures(postId: string): Promise<PictureReview | undefined> {
  const post = getPost(postId);
  if (!post || !post.mediaUrls?.length) return undefined;
  const gap = coverageGap(post);
  if (gap) {
    fillTried.add(`${post.id}:${post.revision}`);
    // fill the empty scenes first (the new render is checked again); when nothing fits, it waits with the reason
    const filled = await fillEmptyScenes(postId).catch((e) => (console.warn("[picture-fill]", postId, e?.message ?? e), undefined));
    if (!filled) updatePost(postId, (x) => {
      if (x.status === "approved") x.status = "ready";
      if (x.status === "ready") x.error = gap;
    });
    return undefined;
  }
  const pics = scenePictures(post);
  const revision = post.revision;
  const media = post.mediaUrls[0];
  if (!pics.length) return undefined;
  if (!llmAvailable()) return undefined;
  const brand = getBrand(post.brandId);
  const file = path.join(os.tmpdir(), `picture-check-${post.id}-${revision}-${Math.random().toString(36).slice(2, 8)}.jpg`); // its own name: two checks of one post can overlap
  let review: PictureReview;
  try {
    await contactSheet(pics, file);
    const user = `Brand: ${brand?.name ?? ""}${brand?.brain?.niche ? ` (${brand.brain.niche})` : ""}. Video: "${post.title ?? ""}".
The sheet shows ${pics.length} picture${pics.length === 1 ? "" : "s"}, numbered. Each one and the words of the scene it is shown with:
${pics.map((p) => `${p.n}. ${p.where}: ${p.words || "(no words)"}`).join("\n")}

Reply as {"pictures":[{"n":1,"ok":true},{"n":2,"ok":false,"problem":"...","query":"..."}]} with one entry per number.`;
    const res = await askJsonWithImage<{ pictures?: { n: number; ok: boolean; problem?: string; query?: string }[] }>(SYSTEM, user, file);
    const got = new Map((res?.pictures ?? []).map((x) => [Number(x.n), x]));
    const bad = pics
      .map((p) => ({ p, v: got.get(p.n) }))
      .filter(({ v }) => v && v.ok === false)
      .map(({ p, v }) => ({ n: p.n, where: p.where, src: p.src, problem: String(v!.problem ?? "doesn't fit").slice(0, 200), ...(typeof v!.query === "string" && v!.query.trim() ? { query: v!.query.trim().slice(0, 60) } : {}) }));
    // the sheet itself wasn't seen (25 Dec 2026: every picture of a reel was swapped over this): nothing is known about the pictures
    if (bad.length && bad.every((b) => UNSEEN.test(b.problem))) throw new Error("the picture sheet couldn't be opened");
    review = { revision, media, checkedAt: nowIso(), status: bad.length ? "fail" : "pass", checked: pics.length, problems: bad };
  } catch (e: any) {
    review = { revision, media, checkedAt: nowIso(), status: "error", checked: pics.length, problems: [], error: String(e?.message ?? e).slice(0, 300) };
  } finally {
    fs.rm(file, { force: true }, () => undefined);
  }
  let stored = false;
  updatePost(postId, (x) => {
    if (x.revision !== revision || x.mediaUrls?.[0] !== media) return; // edited or rendered again meanwhile: that one gets its own check
    stored = true;
    x.pictureReview = review;
    if (review.status === "pass") delete x.pictureFixes; // a later edit that fails again gets its own rounds
    const block = pictureBlock(x, true);
    if (block && x.status === "approved") {
      x.status = "ready"; // approved while the check ran (or before it existed): back to the owner with the reason
      x.error = block;
    } else if (block && x.status === "ready") x.error = block;
  });
  console.log(`[picture-check] ${postId} r${revision}: ${review.status}${review.problems.length ? ` (${review.problems.map((p) => p.where).join(", ")})` : ""}${review.error ? `: ${review.error}` : ""}`);
  if (stored && review.status === "fail") await fixPictures(postId).catch((e) => console.warn("[picture-fix]", postId, e?.message ?? e));
  return review;
}

/** Rounds of automatic swaps for one post before it waits for the owner; the last round drops the failed pictures. */
export const MAX_FIXES = 3;
type Finder = (brandId: string, query: string, exclude: Set<string>) => Promise<MediaRef | undefined>;
const bare = (src: string) => src.split("?")[0];
function setAt(obj: any, path: (string | number)[], v: MediaRef | undefined) {
  let o = obj;
  for (const k of path.slice(0, -1)) {
    if (o?.[k] == null) return;
    o = o[k];
  }
  if (v) o[path[path.length - 1]] = v;
  else delete o[path[path.length - 1]];
}

/**
 * A failed check swaps the failed pictures in the spec and renders again (the new render is checked again). Each round
 * remembers the pictures that failed so none comes back; a watermarked brand picture is kept out of every reel. Round
 * MAX_FIXES leaves the failed scenes without a picture (a plain scene beats a wrong one). Returns what changed, or
 * undefined when nothing was done (owner approved anyway, rounds used up, post busy, or no failed picture is in the spec).
 */
export async function fixPictures(postId: string, find?: Finder, rerender?: (id: string) => unknown): Promise<string[] | undefined> {
  const post = getPost(postId);
  const r = post?.pictureReview;
  if (!post || !r || r.status !== "fail" || !current(post) || post.pictureCheckOverride === post.revision) return undefined;
  if (post.status !== "ready" && post.status !== "approved") return undefined;
  const round = (post.pictureFixes ?? 0) + 1;
  if (round > MAX_FIXES) {
    updatePost(postId, (x) => {
      if (x.status === "ready") x.error = `The picture check still fails after ${MAX_FIXES} automatic picture swaps: ${pictureProblemText(r)}. Swap those pictures yourself and render again, or approve anyway`;
    });
    return undefined;
  }
  find ??= (await import("./planner.ts")).replacementPicture;
  const pics = scenePictures(post);
  const rejected = new Set([...(post.pictureRejected ?? []), ...r.problems.map((p) => bare(p.src))]);
  const spec = structuredClone(post.spec) as any;
  const done: string[] = [];
  const taken = new Set<string>();
  for (const prob of r.problems) {
    const pic = pics.find((p) => bare(p.src) === bare(prob.src));
    if (!pic) continue;
    if (/watermark|stock-site logo|stock site logo/i.test(prob.problem)) {
      // a watermarked preview is wrong for every scene, not just this one
      const a = listAssets(post.brandId).find((x) => bare(x.url) === bare(prob.src));
      if (a && !a.noReels) saveAsset({ ...a, noReels: true });
    }
    const query = prob.query || pic.words.split(/[·|]/)[0];
    const next = round < MAX_FIXES ? await find(post.brandId, query, new Set([...rejected, ...taken])).catch(() => undefined) : undefined;
    if (next) taken.add(bare(next.src));
    for (const at of pic.at) setAt(spec, at, next);
    done.push(`${prob.where}: ${next ? `new picture (${query})` : "picture taken out"}`);
  }
  if (!done.length) return undefined;
  const updated = updatePost(postId, (x) => {
    x.spec = spec;
    x.pictureRejected = [...rejected].slice(-200);
    x.pictureFixes = round;
    if (x.status === "approved") x.status = "ready";
    x.error = `Fixing the pictures by itself (round ${round} of ${MAX_FIXES}): ${done.join("; ")}`;
  });
  console.log(`[picture-fix] ${postId} round ${round}: ${done.join("; ")}`);
  if (updated) await (rerender ?? (async (id: string) => (await import("./render.ts")).enqueueRender(id, "picture check fix")))(postId);
  return done;
}

/** The stored check is for this exact render (same revision and same rendered file). */
export const current = (p: { revision: number; mediaUrls?: string[]; pictureReview?: PictureReview }) =>
  !!p.pictureReview && p.pictureReview.revision === p.revision && (!p.pictureReview.media || p.pictureReview.media === p.mediaUrls?.[0]);

export const pictureProblemText = (r: PictureReview) => r.problems.map((p) => `${p.where}: ${p.problem}`).join("; ");

/** Keep it out of Approvals: its pictures failed (and it is being fixed, or waits in the Library) or are being checked. */
export const pictureHeld = (p: Parameters<typeof pictureBlock>[0]) => !!pictureBlock(p, true);

/**
 * Why this post can't be approved because of its pictures, or undefined. No check yet (and one can run) blocks approval
 * while it runs; a check that couldn't run doesn't block (it is shown as a warning), so a Claude outage never stops posting.
 */
export function pictureBlock(p: Pick<Post, "type" | "revision" | "mediaUrls" | "spec" | "title"> & { brandId?: string } & { pictureReview?: PictureReview; pictureCheckOverride?: number }, forApproval: boolean): string | undefined {
  if (p.type !== "reel" && p.type !== "story") return undefined;
  if (p.mediaUrls?.length && p.pictureCheckOverride !== p.revision) {
    const gap = coverageGap(p);
    if (gap) return gap;
  }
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
    .filter((p) => (p.type === "reel" || p.type === "story") && p.mediaUrls?.length)
    .filter((p) => (!current(p) && scenePictures(p).length && !coverageGap(p)) || (coverageGap(p) && !fillTried.has(`${p.id}:${p.revision}`) && (p.pictureFixes ?? 0) < MAX_FIXES))
    .slice(0, max);
  due.forEach((p) => queuePictureReview(p.id));
  return due.length;
}
export function startPictureReviews(): void {
  setTimeout(() => sweepPictureReviews(), 60_000);
  setInterval(() => sweepPictureReviews(), 10 * 60_000).unref?.();
}
