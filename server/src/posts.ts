import { cleanBoxes, cleanLines } from "./rebrand.ts";
import { nanoid } from "nanoid";
import { normalizeReelRecipe } from "../../shared/reel-recipe.ts";
import type { Post, PostType, ReelSpec, CarouselSpec, HtmlReelSpec, ImageSpec, PhotoSpec, VideoAsIsSpec, Brand, LongVideoSpec } from "../../shared/types.ts";
import { isPhotoSpec, normalizePhotoSpec } from "./photopost.ts";
import { isVideoAsIsSpec, normalizeVideoSpec } from "./videopost.ts";
import { isImageSpec, normalizeImageSpec } from "./imagepost.ts";
import { nowIso } from "./config.ts";
import { savePost , listAssets } from "./db.ts";
import { brandStyleRef } from "./brain.ts";
import { capHashtags, composeCaption, keywordLine, normSeo, type Seo } from "./hashtags.ts";

export type AnySpec = ReelSpec | CarouselSpec | HtmlReelSpec | ImageSpec | PhotoSpec | VideoAsIsSpec | LongVideoSpec;
export { isImageSpec, isPhotoSpec };

export const isHtmlSpec = (s: any): s is HtmlReelSpec => !!s && s.engine === "hyperframes";
export const isCarouselSpec = (s: any): s is CarouselSpec => !!s && Array.isArray(s.slides) && !isImageSpec(s);
export const isReelSpec = (s: any): s is ReelSpec => !!s && Array.isArray(s.scenes) && !isHtmlSpec(s) && !isImageSpec(s);

/** Validate and fill defaults on an incoming spec for a given post type. Throws with a readable message. */
/** App screenshots (Play Store imports, or any tall portrait image the caller marked) are shown in a phone frame. */
function framePhones(spec: any, brandId: string) {
  const screens = new Set(listAssets(brandId).filter((a) => a.source === "playstore" && !/icon/i.test(a.originalName)).map((a) => a.url));
  if (!screens.size) return;
  const tag = (m: any) => {
    if (m && typeof m.src === "string" && m.kind === "image" && !m.frame && screens.has(m.src)) m.frame = "phone";
  };
  for (const s of spec.scenes ?? []) tag(s.media);
  for (const s of spec.slides ?? []) tag(s.media);
}

export function normalizeSpec(type: PostType, spec: any, brand: Brand): AnySpec {
  if (!spec || typeof spec !== "object") throw new Error("spec is required");
  if (type === "video" || spec.engine === "long") {
    // long video (longvideo.ts): its chapters are their own posts; here only the list, titles and music change
    if (type !== "video" || spec.engine !== "long") throw new Error("a long video is a video post with engine 'long'");
    return normalizeLongSpec(spec);
  }
  if (isVideoAsIsSpec(spec)) {
    // the owner's own finished video, posted as-is (videopost.ts)
    if (type !== "reel") throw new Error("an as-is video is a reel post");
    return normalizeVideoSpec(spec, brand.id);
  }
  if (isPhotoSpec(spec)) {
    // the owner's own design, posted as-is (photopost.ts): only its images can change, never a template
    if (type !== "image" && type !== "carousel") throw new Error("as-is images can only be image or carousel posts");
    const out = normalizePhotoSpec(spec, brand);
    if (type === "image" && out.sources.length !== 1) throw new Error("an as-is image post has exactly one image; use a carousel for several");
    if (type === "carousel" && out.sources.length < 2) throw new Error("an as-is carousel needs 2–10 images");
    return out;
  }
  framePhones(spec, brand.id);
  const brandRef = brandStyleRef(brand);
  if (type === "image") return normalizeImageSpec(spec, brand); // single 4:5 graphic (imagepost.ts)
  if (type === "carousel") {
    if (!Array.isArray(spec.slides) || spec.slides.length < 1) throw new Error("carousel spec needs slides[]");
    if (spec.slides.length > 10) spec.slides = spec.slides.slice(0, 10);
    return {
      width: spec.width || 1080,
      height: spec.height || 1350,
      style: spec.style || "bold-pop",
      brand: { ...brandRef, ...(spec.brand ?? {}), colors: { ...brandRef.colors, ...(spec.brand?.colors ?? {}) } },
      slides: spec.slides.map((s: any) => ({ headline: String(s.headline ?? ""), body: s.body, media: s.media })),
    } satisfies CarouselSpec;
  }
  if (spec.engine === "clip") {
    // clip from a long video (server/src/clips.ts); edited via /clip-adjust. A rebrand (rebrand.ts) edits its lines,
    // hide boxes and end card here: cleaned, the rest kept as it is.
    if (Array.isArray(spec.lines)) {
      const max = Math.max(0, Number(spec.endMs) - Number(spec.startMs || 0)) || 600_000;
      spec.lines = cleanLines(spec.lines, max);
      spec.hide = cleanBoxes(spec.hide);
      spec.lineLook = spec.lineLook === "glow" ? "glow" : "card";
      if (spec.endCard) spec.endCard = { atMs: Math.max(0, Math.min(max, Math.round(Number(spec.endCard.atMs) || 0))), ...(spec.endCard.line ? { line: String(spec.endCard.line).slice(0, 120) } : {}) };
    }
    return spec as AnySpec;
  }
  if (isHtmlSpec(spec)) {
    if (typeof spec.html !== "string" || !spec.html.trim()) throw new Error("hyperframes spec needs html");
    return {
      ...spec,
      engine: "hyperframes",
      width: spec.width || 1080,
      height: spec.height || 1920,
      fps: spec.fps || 30,
      durationSec: Number(spec.durationSec) || 15,
      brand: spec.brand ?? brandRef,
    } satisfies HtmlReelSpec;
  }
  if (!Array.isArray(spec.scenes) || spec.scenes.length < 1) throw new Error("reel/story spec needs scenes[] (or engine:'hyperframes' + html)");
  // reels get the brand's retention effects unless the spec says otherwise (false stays false)
  const recipe = normalizeReelRecipe(brand.reelRecipe);
  const effects = type === "reel" ? { hookPunch: spec.hookPunch ?? recipe.hookPunch, progressBar: spec.progressBar ?? recipe.progressBar, punchZooms: spec.punchZooms ?? recipe.punchZooms } : {};
  return {
    ...spec,
    ...effects,
    width: spec.width || 1080,
    height: spec.height || 1920,
    fps: spec.fps || 30,
    style: spec.style || "cinematic",
    brand: { ...brandRef, ...(spec.brand ?? {}), colors: { ...brandRef.colors, ...(spec.brand?.colors ?? {}) } },
    scenes: spec.scenes.map((s: any, i: number) => ({
      ...s,
      id: String(s.id ?? `s${i + 1}`),
      durationSec: Math.max(1, Math.min(30, Number(s.durationSec) || 3)),
      headline: String(s.headline ?? ""),
    })),
  } satisfies ReelSpec;
}

function normalizeLongSpec(spec: any): LongVideoSpec {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  const chapters = (Array.isArray(spec.chapters) ? spec.chapters : [])
    .filter((c: any) => c && typeof c.postId === "string" && c.postId)
    .map((c: any) => {
      const startSec = num(c.startSec);
      const durationSec = num(c.durationSec);
      return {
        postId: c.postId,
        title: String(c.title ?? "").replace(/\s+/g, " ").trim().slice(0, 100),
        ...(typeof c.mediaUrl === "string" && c.mediaUrl ? { mediaUrl: c.mediaUrl } : {}),
        ...(startSec !== undefined ? { startSec } : {}),
        ...(durationSec !== undefined ? { durationSec } : {}),
      };
    });
  return {
    engine: "long",
    width: 1920,
    height: 1080,
    chapters,
    ...(spec.stage === "chapters" || spec.stage === "merge" ? { stage: spec.stage } : {}),
    ...(spec.music && typeof spec.music === "object" ? { music: spec.music } : {}),
    ...(spec.musicOff ? { musicOff: true } : {}),
    ...(Array.isArray(spec.tags) ? { tags: [...new Set(spec.tags.map((t: unknown) => String(t).replace(/^#+/, "").trim()).filter(Boolean))].slice(0, 30) as string[] } : {}),
  };
}

export function hookOf(spec: AnySpec): string {
  if (isCarouselSpec(spec)) return spec.slides[0]?.headline ?? "";
  if (isReelSpec(spec)) return spec.scenes[0]?.headline ?? "";
  if (isImageSpec(spec)) return spec.headline ?? "";
  return "";
}

export function newPost(input: {
  brandId: string;
  type: PostType;
  title?: string;
  hook?: string;
  caption?: string;
  hashtags?: string[];
  spec: AnySpec;
  scheduledAt?: string;
  seo?: Seo;
}): Post {
  const now = nowIso();
  const p: Post = {
    id: nanoid(12),
    brandId: input.brandId,
    type: input.type,
    status: "draft",
    title: input.title?.trim() || hookOf(input.spec) || `New ${input.type}`,
    hook: input.hook?.trim() || hookOf(input.spec),
    caption: input.caption ?? "",
    hashtags: capHashtags(input.hashtags ?? []),
    ...(normSeo(input.seo) ? { seo: normSeo(input.seo) } : {}),
    spec: input.spec,
    scheduledAt: input.scheduledAt,
    mediaUrls: [],
    revision: 1,
    changeRequests: [],
    createdAt: now,
    updatedAt: now,
  };
  return savePost(p);
}

/** Caption as published: max 5 hashtags in total (inline + list), max 2200 chars. */
/**
 * The caption TikTok gets: TikTok search weighs the opening words most and shows only the first line before "more",
 * so when the caption's first line doesn't already say the post's search keyword, the keyword leads on its own line.
 * The rest is fullCaption (other search words above the hashtags, up to 5 tags).
 */
export function tiktokCaption(p: Post): string {
  const full = fullCaption(p);
  const kw = (p.seo?.keyword ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!kw) return full;
  const fold = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  const first = full.split("\n").find((l) => l.trim()) ?? "";
  if (fold(first).includes(fold(kw))) return full;
  // drop the keyword from the search-words line further down so it isn't said twice
  const body = full.split("\n").map((l) => (l.includes(" · ") || fold(l) === fold(kw) ? l.split(" · ").filter((w) => fold(w) !== fold(kw)).join(" · ") : l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return `${kw.charAt(0).toLocaleUpperCase()}${kw.slice(1)}\n${body}`;
}

export function fullCaption(p: Post): string {
  const credit = (p.spec as { music?: { credit?: string } })?.music?.credit?.trim();
  const caption = credit && !(p.caption ?? "").includes(credit) ? `${(p.caption ?? "").trimEnd()}\n\nMusic: ${credit}` : p.caption ?? "";
  const kw = keywordLine(caption, p.seo); // search words the caption doesn't say yet (e.g. Roman Urdu under an Urdu caption)
  return composeCaption(kw ? `${caption.trimEnd()}\n\n${kw}` : caption, p.hashtags ?? []);
}
