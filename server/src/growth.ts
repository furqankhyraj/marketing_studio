// Instagram growth features: hook A/B variants, alt text, branded reel covers, trial reels / collaborators /
// audio name options, and a publish preview of the container params. Routes: registerGrowthRoutes(app).
import path from "node:path";
import fs from "node:fs";
import type { Express, Request } from "express";
import type { Brand, BrandBrain, HookScores, HookVariant, Post, ReelSpec, TrialReelOptions } from "../../shared/types.ts";
import { COPY_RULES, HOOK_FORMULAS, formulaOf, hasNumber, isWeakOpener, lintCopy } from "./copy.ts";
import { checkCaption } from "./caption-check.ts";
import { beatSheet } from "./beats.ts";
import { suggestForPost, suggestRewrites } from "./rewrite.ts";
import { measuredRate, ownVoiceForPrompt, OWN_VOICE_RULE } from "./voice-profile.ts";
import { normalizeLanguage, specLanguage } from "./language.ts";
import { HOSTED, RENDERS_DIR, fileUrlFor, localPathForUrl, publicUrlFor } from "./config.ts";
import { getBrand, getPost, getSettings, listPosts, updatePost } from "./db.ts";
import { askJson, llmAvailable } from "./llm.ts";
import { loadRenderer, tryLoad } from "./engines.ts";
import { fullCaption, isCarouselSpec, isReelSpec } from "./posts.ts";
import { ensureBrain } from "./brain.ts";
import { requestChange } from "./change.ts";
import { queueState } from "./render.ts";
import { countHashtags, MAX_HASHTAGS, mainKeyword, shortTopic, smartLower } from "./hashtags.ts";
import { heuristicAltText } from "./alttext.ts";
import {
  carouselItemExtras, carouselParentExtras, cleanAudioName, cleanCollaborators, disabledFromEnv, reelContainerExtras, shareToFeed,
  singleImageExtras, imageContainerBody, MAX_ALT_TEXT, type IgParamOptions,
} from "./igparams.ts";
import { startJob } from "./core/jobs.ts";
import { whyCheck } from "./desire.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
function postOr404(id: string): Post {
  const p = getPost(id);
  if (!p) throw httpErr(404, "Post not found");
  return p;
}
const brainOf = (p: Post): { brand: Brand; brain: BrandBrain } => {
  const brand = getBrand(p.brandId);
  if (!brand) throw httpErr(404, "Brand not found");
  return { brand, brain: ensureBrain(brand) };
};

// ================= Hook A/B =================
const CURIOSITY = /\b(don'?t|until|nobody|secret|stop|mistake|mistakes|why|never|truth|actually|wrong|before you|this is why|didn't know|hidden|lied|myth|wish i)\b|\?|…|\.\.\./i;
const VAGUE = /\b(things|stuff|something|amazing|awesome|great|best ever)\b/i;

export function scoreHookHeuristic(text: string, keyword = ""): { score: number; scores: HookScores; why: string; formula?: string; flags?: string[] } {
  const t = text.trim();
  const words = t.split(/\s+/).filter(Boolean).length;
  const kw = keyword.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const kwHit = kw.length ? kw.filter((w) => t.toLowerCase().includes(w)).length / kw.length : 0;
  let curiosity = 4 + (CURIOSITY.test(t) ? 3 : 0) + (/^(pov|you|your|if you)\b/i.test(t) ? 1 : 0) + (/\b(you|your)\b/i.test(t) ? 1 : 0);
  let specificity = 3 + (hasNumber(t) ? 2 : 0) + Math.round(kwHit * 3) + (VAGUE.test(t) ? -2 : 0) + (words >= 5 ? 1 : 0);
  let clarity = words <= 7 ? 9 : words <= 10 ? 7 : words <= 14 ? 5 : 3;
  if (t.length > 60) clarity -= 2;
  const formula = formulaOf(t);
  const weak = isWeakOpener(t);
  const tells = lintCopy(t).issues;
  const flags: string[] = [];
  if (formula) curiosity += 1;
  if (weak) {
    // "Hey guys, in this video…" spends the first second on the creator: nothing to stay for
    curiosity = 1;
    specificity = Math.min(specificity, 2);
    flags.push("opens with a greeting or an announcement");
  }
  if (tells.length) {
    specificity -= 2;
    flags.push(...tells.map((x) => `"${x.phrase}": ${x.why}`));
  }
  const c = (n: number) => Math.max(1, Math.min(10, Math.round(n)));
  curiosity = c(curiosity);
  specificity = c(specificity);
  clarity = c(clarity);
  const mean = Math.round(((curiosity + specificity + clarity) / 3) * 10) / 10;
  const score = weak ? Math.min(mean, 1) : mean;
  const why = weak
    ? "opens with a greeting or an announcement: no reason to keep watching"
    : [
    curiosity >= 7 ? "opens a curiosity gap" : "low curiosity",
    specificity >= 7 ? "specific (number/keyword)" : "could be more specific",
    clarity >= 7 ? "readable in 3s" : "too long for the first 3s",
      ].join(", ");
  return { score, scores: { curiosity, specificity, clarity }, why, ...(formula ? { formula: formula.name } : {}), ...(flags.length ? { flags } : {}) };
}

const HOOK_TEMPLATES: ((t: string, brand: string) => string)[] = HOOK_FORMULAS.map((f) => f.make);

function hashStr(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}

function postTopic(p: Post, brain: BrandBrain): string {
  const fromTitle = shortTopic(p.title.replace(/^(\d+\s+)?(quick tips|mistakes with|behind the scenes|myth vs fact|why|is)\b[:\s]*/i, ""), 4);
  return smartLower(fromTitle && fromTitle.split(" ").length <= 4 ? fromTitle : mainKeyword(brain, brain.products?.[0] ?? ""));
}

export function heuristicHooks(p: Post, brand: Brand, brain: BrandBrain, n = 3): HookVariant[] {
  const topic = postTopic(p, brain);
  const start = hashStr(p.id + (p.hookVariants?.length ?? 0) + p.revision);
  const out: HookVariant[] = [];
  for (let k = 0; out.length < n && k < HOOK_TEMPLATES.length; k++) {
    const text = HOOK_TEMPLATES[(start + k * 7) % HOOK_TEMPLATES.length](topic, brand.name).replace(/\s+/g, " ").trim();
    if (text.toLowerCase() === p.hook.toLowerCase() || out.some((o) => o.text === text)) continue;
    out.push({ text, ...scoreHookHeuristic(text, topic), source: "heuristic" });
  }
  return out.sort((a, b) => b.score - a.score);
}

const HOOK_SYSTEM = `You write and score Instagram reel hooks (the on-screen + spoken first line, first 3 seconds).
Input: {brand, post: {type, title, hook, caption, scenes}, count}.
Write "count" NEW hook variants (each <= 10 words, different angles: curiosity gap, specific number/result, direct callout).
Include the main search keyword of the post naturally. Respect claimsToAvoid; no fake numbers or promises.
Score each 1-10 on: curiosity (makes you need the next second), specificity (concrete, keyword, number),
clarity (instantly readable in the first 3 seconds). Be a strict judge.
${COPY_RULES}
Return {"variants":[{"text":string,"scores":{"curiosity":n,"specificity":n,"clarity":n},"why":string (<= 15 words)}]}`;

/** HOOK_SYSTEM plus, when the current hook follows a known formula, that formula's trap as a note for the writer.
 *  The note is only there to steer the writing: it is not a scoring rule. */
export function hookSystemFor(currentHook: string, ownVoice = false): string {
  const f = currentHook ? formulaOf(currentHook) : undefined;
  const base = ownVoice ? `${HOOK_SYSTEM}\n${OWN_VOICE_RULE}` : HOOK_SYSTEM;
  if (!f) return base;
  return `${base}
Writer note (for writing only; never score against it): the current hook uses the "${f.name}" shape. How that shape gets ruined: ${f.trap}. If a variant uses the same shape, avoid that.`;
}

export async function generateHooks(postId: string, count = 3): Promise<{ variants: HookVariant[]; post: Post }> {
  const p = postOr404(postId);
  const { brand, brain } = brainOf(p);
  const n = Math.max(2, Math.min(5, Math.round(count) || 3));
  let variants: HookVariant[] = [];
  if (llmAvailable()) {
    try {
      const scenes = isReelSpec(p.spec) ? p.spec.scenes.map((s) => s.headline) : isCarouselSpec(p.spec) ? p.spec.slides.map((s) => s.headline) : [];
      const raw = await askJson<any>(
        hookSystemFor(p.hook, !!ownVoiceForPrompt(brain)),
        JSON.stringify({
          brand: { name: brand.name, niche: brain.niche, audience: brain.audience, voice: brain.voice, keywords: brain.keywords, claimsToAvoid: brain.claimsToAvoid, ...(ownVoiceForPrompt(brain) ? { ownVoice: ownVoiceForPrompt(brain) } : {}) },
          post: { type: p.type, title: p.title, hook: p.hook, caption: p.caption, scenes },
          count: n,
        }),
        2000,
      );
      const c = (x: any) => Math.max(1, Math.min(10, Math.round(Number(x) || 5)));
      variants = (Array.isArray(raw?.variants) ? raw.variants : [])
        .filter((v: any) => typeof v?.text === "string" && v.text.trim())
        .slice(0, n)
        .map((v: any) => {
          const scores = { curiosity: c(v.scores?.curiosity), specificity: c(v.scores?.specificity), clarity: c(v.scores?.clarity) };
          return {
            text: v.text.trim().slice(0, 120),
            scores,
            score: Math.round(((scores.curiosity + scores.specificity + scores.clarity) / 3) * 10) / 10,
            why: typeof v.why === "string" ? v.why.slice(0, 160) : undefined,
            source: "llm" as const,
          };
        });
    } catch (e: any) {
      console.warn("[growth] LLM hooks failed, using templates:", e?.message ?? e);
    }
  }
  if (variants.length < n) variants.push(...heuristicHooks(p, brand, brain, n - variants.length));
  variants.sort((a, b) => b.score - a.score);
  const post = updatePost(p.id, (x) => {
    x.hookVariants = variants;
  })!;
  return { variants, post };
}

/** Apply a hook through the normal change-request path (revises spec, regenerates voiceover, re-renders). */
export async function applyHook(postId: string, input: { text?: string; index?: number }): Promise<Post> {
  const p = postOr404(postId);
  if (["posted", "publishing"].includes(p.status)) throw httpErr(409, `Post is already ${p.status}`);
  const text = (typeof input.text === "string" && input.text.trim()) || (Number.isInteger(input.index) ? p.hookVariants?.[input.index!]?.text : undefined);
  if (!text) throw httpErr(400, "text or a valid index (from POST /hooks) is required");
  const clean = text.replace(/["“”]/g, "'").trim().slice(0, 120);
  return requestChange(p.id, `Change the hook to "${clean}"`);
}

// ================= Alt text =================
const ALT_SYSTEM = `You write Instagram image alt text (accessibility + search). One entry per image, in order.
Each: 1-2 plain sentences, <= 300 characters, describe what is visible (graphic style, product/photo, the on-image text
quoted briefly), include the post's main keyword naturally, no hashtags, no "image of".
Input: {brand, keyword, slides:[{headline, body, hasPhoto}]}. Return {"altText": string[]}`;

export async function generateAltText(postId: string): Promise<Post> {
  const p = postOr404(postId);
  if (p.type !== "carousel" && p.type !== "image") throw httpErr(400, "Alt text is only supported for image/carousel posts (Instagram ignores it on reels and stories)");
  const { brand, brain } = brainOf(p);
  let alt = heuristicAltText(p, brand.name);
  if (llmAvailable() && isCarouselSpec(p.spec)) {
    try {
      const raw = await askJson<any>(
        ALT_SYSTEM,
        JSON.stringify({
          brand: { name: brand.name, niche: brain.niche },
          keyword: mainKeyword(brain, p.title),
          slides: p.spec.slides.map((s) => ({ headline: s.headline, body: s.body, hasPhoto: s.media?.kind === "image" })),
        }),
        2000,
      );
      if (Array.isArray(raw?.altText)) alt = alt.map((h, i) => (typeof raw.altText[i] === "string" && raw.altText[i].trim() ? raw.altText[i].trim().slice(0, MAX_ALT_TEXT) : h));
    } catch (e: any) {
      console.warn("[growth] LLM alt text failed, using heuristic:", e?.message ?? e);
    }
  }
  return updatePost(p.id, (x) => {
    x.altText = alt;
  })!;
}

// ================= Reel covers =================
/** Cover spec: the hook as a single title-card scene (no audio, captions or end card). */
export function coverSpec(p: Post, brandName?: string): ReelSpec | undefined {
  if (!isReelSpec(p.spec)) return undefined;
  const s = p.spec;
  const first = s.scenes[0];
  const hook = (p.hook || first?.headline || p.title).trim();
  return {
    width: s.width || 1080,
    height: s.height || 1920,
    fps: s.fps || 30,
    style: s.style,
    brand: s.brand,
    scenes: [
      {
        id: "cover",
        durationSec: 3,
        headline: hook,
        subtext: brandName ?? s.brand?.name, // most styles already show the @handle in the header
        ...(first?.media ? { media: first.media } : {}),
      },
    ],
  };
}

/** What a hosted Studio answers when asked to render a cover: it has no renderer, the render PC makes covers. */
export const HOSTED_COVER_MESSAGE =
  "This Studio is hosted, so covers are made by the render PC together with each reel render. Re-render the reel (or apply a new hook) and the PC sends a fresh cover with it.";

// One cover at a time. The render PC's job runner and the cover watcher can both ask for one: they wait their turn.
let coverBusy = false;
let coverChain: Promise<unknown> = Promise.resolve();
export async function renderCover(postId: string): Promise<Post> {
  const p = postOr404(postId);
  if (p.type !== "reel") throw httpErr(400, "Covers are for reels only");
  const spec = coverSpec(p, getBrand(p.brandId)?.name);
  if (!spec) throw httpErr(400, "Branded covers need a Remotion reel spec (HyperFrames reels use thumb_offset instead)");
  if (HOSTED) throw httpErr(409, HOSTED_COVER_MESSAGE);
  const r = await tryLoad(loadRenderer);
  if (!r?.renderStill) throw httpErr(503, "Renderer with renderStill is not available");
  const turn = coverChain.then(() => renderCoverNow(p.id, r.renderStill!));
  coverChain = turn.catch(() => undefined);
  return turn;
}

async function renderCoverNow(postId: string, renderStill: NonNullable<Awaited<ReturnType<typeof loadRenderer>>["renderStill"]>): Promise<Post> {
  const p = postOr404(postId); // re-read: it may have changed while waiting
  const spec = coverSpec(p, getBrand(p.brandId)?.name);
  if (!spec) throw httpErr(400, "Branded covers need a Remotion reel spec (HyperFrames reels use thumb_offset instead)");
  coverBusy = true;
  try {
    const out = path.join(RENDERS_DIR, p.id, `r${p.revision}`, "cover.jpg");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const file = await renderStill(spec, Math.round(spec.fps * 1.6), out); // 1.6s: entrance animations have settled
    const url = fileUrlFor(file) + `?v=${Date.now().toString(36)}`;
    return updatePost(p.id, (x) => {
      x.coverUrl = url;
      x.coverRevision = p.revision;
    })!;
  } finally {
    coverBusy = false;
  }
}

/** Minimal post-render hook without touching render.ts: when the render queue is idle, render a cover for one
 *  finished Remotion reel whose cover is missing/stale. Disable with AUTO_COVER=0.
 *  Not on a hosted Studio: it has no renderer, and the render PC sends the cover with each reel it renders
 *  (remote-render.ts). A local Studio without a renderer stops looking after the first try instead of retrying.
 *  Returns false when the watcher doesn't run. */
const coverFailed = new Set<string>();
export function startCoverWatcher(intervalMs = 45_000, o: { hosted?: boolean; renderer?: () => Promise<{ renderStill?: unknown } | undefined> } = {}): boolean {
  if (/^(0|false|off|no)$/i.test(process.env.AUTO_COVER ?? "")) return false;
  if (o.hosted ?? HOSTED) {
    console.log("[growth] hosted: reel covers come from the render PC with each render");
    return false;
  }
  const renderer = o.renderer ?? (() => tryLoad(loadRenderer));
  let stop: (() => void) | undefined;
  const tick = async () => {
    if (coverBusy) return;
    if (!(await renderer())?.renderStill) {
      // no renderer on this machine: trying again every 45 s would only fill the log
      stop?.();
      console.warn("[growth] auto covers are off: this machine has no renderer with renderStill");
      return;
    }
    const q = queueState();
    if (q.running || q.queued.length) return;
    const due = listPosts({ type: "reel" }).find(
      (p) =>
        ["ready", "approved"].includes(p.status) &&
        p.mediaUrls?.length &&
        isReelSpec(p.spec) &&
        p.coverRevision !== p.revision &&
        !coverFailed.has(`${p.id}:${p.revision}`),
    );
    if (!due) return;
    try {
      await renderCover(due.id);
    } catch (e: any) {
      coverFailed.add(`${due.id}:${due.revision}`);
      console.warn(`[growth] auto cover failed for ${due.id}: ${e?.message ?? e}`);
    }
  };
  stop = startJob({ name: "covers", label: "Rendering: make reel covers (local Studio only)", everyMs: intervalMs, logTag: "growth" }, tick);
  return true;
}

// ================= Options + preview =================
export function updateGrowth(postId: string, body: any): Post {
  const p = postOr404(postId);
  if (["posted", "publishing"].includes(p.status)) throw httpErr(409, `Post is already ${p.status}`);
  const b = body ?? {};
  if (b.trial !== undefined && b.trial !== null && p.type !== "reel") throw httpErr(400, "Trial reels are only available for reels");
  if (b.collaborators !== undefined && b.collaborators !== null) {
    if (!Array.isArray(b.collaborators)) throw httpErr(400, "collaborators must be an array of usernames");
    if (p.type === "story" && b.collaborators.length) throw httpErr(400, "Instagram does not support collaborators on stories");
    if (b.collaborators.filter((u: any) => String(u ?? "").trim()).length > 3) throw httpErr(400, "Instagram allows at most 3 collaborators");
  }
  if (b.aiLabel !== undefined && b.aiLabel !== null && typeof b.aiLabel !== "boolean") throw httpErr(400, "aiLabel must be true or false");
  if (b.aiLabel === true && p.type === "story") throw httpErr(400, "The AI label isn't available for stories");
  return updatePost(p.id, (x: Post) => {
    if (b.aiLabel === true) x.aiLabel = true;
    else if (b.aiLabel !== undefined) delete x.aiLabel;
    if (b.trial === null) delete x.trial;
    else if (b.trial !== undefined) {
      const t: TrialReelOptions = { enabled: !!b.trial.enabled, graduation: b.trial.graduation === "SS_PERFORMANCE" ? "SS_PERFORMANCE" : "MANUAL" };
      x.trial = t;
    }
    if (b.collaborators === null) delete x.collaborators;
    else if (b.collaborators !== undefined) x.collaborators = cleanCollaborators(b.collaborators);
    if (b.audioName === null) delete x.audioName;
    else if (b.audioName !== undefined) x.audioName = cleanAudioName(b.audioName) ?? "";
    if (b.altText === null) delete x.altText;
    else if (Array.isArray(b.altText)) x.altText = b.altText.map((a: any) => String(a ?? "").slice(0, MAX_ALT_TEXT));
    if (b.coverThumbOffsetMs === null) delete x.coverThumbOffsetMs;
    else if (b.coverThumbOffsetMs !== undefined) x.coverThumbOffsetMs = Math.max(0, Math.round(Number(b.coverThumbOffsetMs) || 0));
    if (b.coverUrl === null) {
      delete x.coverUrl;
      delete x.coverRevision;
    }
  })!;
}

/** The container bodies publishPost would send (access token omitted), for the UI and tests. */
export function publishPreview(p: Post) {
  const s = getSettings();
  const brandName = getBrand(p.brandId)?.name;
  const opts: IgParamOptions = { publicBaseUrl: s.publicBaseUrl, brandName, disabled: disabledFromEnv() };
  const caption = fullCaption(p);
  const pa = { ...p, altText: p.altText?.some((a) => a?.trim()) ? p.altText : heuristicAltText(p, brandName) };
  const pub = (u: string) => (s.publicBaseUrl ? publicUrlFor(u, s.publicBaseUrl) : u);
  const containers: Record<string, unknown>[] = [];
  const notes: string[] = [];
  if (p.type === "image") {
    if (!s.publicBaseUrl) notes.push("Image posts need publicBaseUrl so Instagram can fetch the image.");
    containers.push(imageContainerBody(pa, p.mediaUrls[0] ? pub(p.mediaUrls[0]) : "<render first>", caption, opts));
  } else if (p.type === "carousel") {
    if (!s.publicBaseUrl) notes.push("Carousels need publicBaseUrl so Instagram can fetch the images.");
    const urls = p.mediaUrls.slice(0, 10);
    if (urls.length <= 1) containers.push({ image_url: pub(urls[0] ?? "<render first>"), caption, ...singleImageExtras(pa, opts) });
    else {
      urls.forEach((u, i) => containers.push({ image_url: pub(u), is_carousel_item: true, ...carouselItemExtras(pa, i, opts) }));
      containers.push({ media_type: "CAROUSEL", children: "<child ids>", caption, ...carouselParentExtras(pa, opts) });
    }
  } else {
    const local = p.mediaUrls[0] ? localPathForUrl(p.mediaUrls[0]) : undefined;
    const resumable = !!(local && fs.existsSync(local));
    const base: Record<string, unknown> = {
      media_type: p.type === "story" ? "STORIES" : "REELS",
      ...(resumable ? { upload_type: "resumable" } : { video_url: p.mediaUrls[0] ? pub(p.mediaUrls[0]) : "<render first>" }),
    };
    if (p.type === "reel") {
      Object.assign(base, { caption, ...(shareToFeed(p, opts) ? { share_to_feed: true } : {}), ...reelContainerExtras(p, opts) });
      if (p.coverUrl && !s.publicBaseUrl) notes.push("Cover rendered, but cover_url needs publicBaseUrl — sending thumb_offset instead.");
    }
    containers.push(base);
  }
  // advisory only: what the feed shows before "more", links, asks and filler tags (stories carry no caption)
  if (p.type !== "story" && caption.trim()) notes.push(...checkCaption(caption).warnings.map((w) => `Caption: ${w.message}`));
  const hashtagsInCaption = countHashtags(caption);
  return { containers, caption, hashtagsInCaption, maxHashtags: MAX_HASHTAGS, disabledParams: [...disabledFromEnv()], notes };
}

// ================= routes =================
export function registerGrowthRoutes(app: Express) {
  const id = (req: Request) => String(req.params.id);
  app.get("/api/posts/:id/growth", (req, res) => {
    const p = postOr404(id(req));
    res.json({
      trial: p.trial ?? null,
      collaborators: p.collaborators ?? [],
      audioName: p.audioName ?? null,
      altText: p.altText ?? [],
      coverUrl: p.coverUrl ?? null,
      coverStale: !!p.coverUrl && p.coverRevision !== p.revision,
      hookVariants: p.hookVariants ?? [],
      preview: publishPreview(p),
    });
  });
  app.patch("/api/posts/:id/growth", (req, res) => res.json(updateGrowth(id(req), req.body)));
  // hook craft without a post: score any line, list the formulas, check copy for machine-sounding phrases
  app.post("/api/hooks/score", (req, res) => {
    const text = String(req.body?.text ?? "").trim();
    if (!text) throw httpErr(400, "text is required");
    res.json({ text, ...scoreHookHeuristic(text, String(req.body?.keyword ?? "")) });
  });
  app.get("/api/hooks/formulas", (_req, res) =>
    res.json(HOOK_FORMULAS.map((f) => ({ id: f.id, name: f.name, pattern: f.pattern, template: f.make("your topic", "your brand"), example: f.example, bestFor: f.bestFor, trap: f.trap }))),
  );
  // suggestions: optional find/replace rewrites (slop words in English, invisible characters in any language). A separate
  // field: they never change "clean" or "issues", and nothing is applied until the owner accepts one.
  app.post("/api/copy/lint", (req, res) => {
    const text = String(req.body?.text ?? "");
    const brand = typeof req.body?.brandId === "string" ? getBrand(req.body.brandId) : undefined;
    const lang = typeof req.body?.lang === "string" && req.body.lang.trim() ? normalizeLanguage(req.body.lang) : normalizeLanguage(brand?.brain?.language);
    res.json({ ...lintCopy(text), suggestions: suggestRewrites(text, lang, { keep: brand?.brain?.wordsWeKeep }) });
  });
  app.get("/api/posts/:id/lint", (req, res) => {
    const p = getPost(id(req));
    if (!p) throw httpErr(404, "Post not found");
    const scenes = Array.isArray((p.spec as ReelSpec).scenes) ? (p.spec as ReelSpec).scenes : [];
    const parts = [p.hook, p.caption, ...scenes.flatMap((s) => [s.headline, s.subtext ?? "", s.voiceoverText ?? ""])];
    // caption: advisory warnings on the caption as published; they never change "clean"
    const brand = getBrand(p.brandId);
    const suggestions = suggestForPost(p, specLanguage(p.spec as { language?: string }, brand), { keep: brand?.brain?.wordsWeKeep });
    res.json({ hook: { text: p.hook, ...scoreHookHeuristic(p.hook) }, ...lintCopy(parts.filter(Boolean).join("\n")), caption: checkCaption(fullCaption(p)), suggestions, why: whyCheck(p) });
  });
  // timed beat sheet for a reel: estimates before a render, real scene lengths after it. Advice only.
  app.get("/api/posts/:id/beats", (req, res) => {
    const p = postOr404(id(req));
    if (!isReelSpec(p.spec)) throw httpErr(400, "Beat sheets are for scene-based reels and stories (not carousels, images or HTML reels)");
    // the owner's measured speaking rate (approved voice profile) for the estimate, when there is one
    const wps = measuredRate(getBrand(p.brandId)?.brain);
    res.json(beatSheet(p.spec, { hook: p.hook, targetSec: Number(req.query.target) || undefined, ...(wps ? { wps } : {}) }));
  });
  app.post("/api/beats", (req, res) => {
    const spec = req.body?.spec;
    if (!spec || !Array.isArray(spec.scenes) || !spec.scenes.length) throw httpErr(400, "spec with scenes is required");
    const wps = Number(req.body?.wps) > 0 ? Number(req.body.wps) : typeof req.body?.brandId === "string" ? measuredRate(getBrand(req.body.brandId)?.brain) : undefined;
    res.json(beatSheet(spec, { hook: typeof req.body?.hook === "string" ? req.body.hook : undefined, targetSec: Number(req.body?.targetSec) || undefined, ...(wps ? { wps } : {}) }));
  });
  app.post("/api/posts/:id/hooks", async (req, res) => res.json(await generateHooks(id(req), Number(req.body?.count) || 3)));
  app.post("/api/posts/:id/hooks/apply", async (req, res) => res.json(await applyHook(id(req), { text: req.body?.text, index: req.body?.index })));
  app.post("/api/posts/:id/alt-text", async (req, res) => res.json(await generateAltText(id(req))));
  app.post("/api/posts/:id/cover", async (req, res) => res.json(await renderCover(id(req))));
}
