// Planner: post ideas → full ReelSpec / CarouselSpec / HtmlReelSpec, scheduled into best-time slots.
import type { Brand, BrandBrain, Post, PostType, ReelSpec, CarouselSpec, Scene, MediaRef, Sticker, StyleMeta, CaptionStyleMeta } from "../../shared/types.ts";
import { COPY_RULES, REEL_STRUCTURE } from "./copy.ts";
import { brainForPrompt, OWN_VOICE_RULE } from "./voice-profile.ts";
import { provenHooks } from "./research/outliers.ts";
import { getBrand, listAssets, listAutomations, listPosts, getSettings, savePost } from "./db.ts";
import { ensureBrain, brandStyleRef, topKeywords } from "./brain.ts";
import { askJson, llmAvailable } from "./llm.ts";
import { getStyles, loadHyperframes, loadVoice, tryLoad } from "./engines.ts";
import { nextSlots, takenSlots } from "./schedule.ts";
import { newPost, type AnySpec } from "./posts.ts";
import { enqueueRender, configureVoice } from "./render.ts";
import { brandLanguage, languageGuide } from "./language.ts";
import { capHashtags, heuristicHashtags, keywordFirstCaption, normSeo, SEO_RULE, shortTopic, smartLower, type Seo } from "./hashtags.ts";
import { planImageIdeas, imageSpecFromIdea, brandPhotos, type ImageIdea } from "./imagepost.ts";
import { REJECTED_RULE, rejectedForPrompt } from "./rejections.ts";
import { heuristicScript } from "./reel-formats.ts";
import { AUTO_CAPTION_STYLES, normalizeReelRecipe, recipePrompt, sceneSeconds, type ReelRecipe } from "../../shared/reel-recipe.ts";
import { pickStyle, reelOpener, fitToLength, contentStyle, isCreatorTech, isDevotional, usedLooks, variedOpener, recentOpeners, openerChoices, type OpenerAsk } from "./reel-craft.ts";
import { dhikrVisual, DHIKR_VISUAL_RULE } from "./dhikr-visuals.ts";
import { bankForPrompt, latestBank } from "./keyword-bank.ts";
import { usableAsset } from "./image-safety.ts";
import { assetWords, bestMatch } from "./asset-match.ts";
import { desireForPrompt, readDesire, recentDesires, WHY_RULE } from "./desire.ts";
import { DESIRES, nextDesire, type Desire, type PostDesire } from "../../shared/desire.ts";
import { EFFECT_DEMO_RULE, EFFECT_IDS, effectInfo, effectNamed, type EffectId } from "../../shared/effect-demos.ts";

export interface Idea {
  type: PostType;
  title: string;
  hook: string;
  caption: string;
  hashtags: string[];
  style?: string;
  captionStyle?: string;
  scenes?: { headline: string; subtext?: string; bullets?: string[]; voiceoverText?: string; captionText?: string; durationSec?: number; mediaQuery?: string; stickers?: { query?: string; label?: string }[]; panel?: { kind?: string; label?: string; title?: string }; demo?: { effect?: string }; mediaQuery2?: string }[];
  /** the reel's shape: "designed" (a visual style) or a HyperFrames template id from SHAPES */
  reelShape?: string;
  slides?: { headline: string; body?: string }[];
  cta?: { text: string; keyword?: string };
  seo?: Seo;
  image?: ImageIdea["image"]; // type "image" (imagepost.ts)
  usePhoto?: boolean;
  /** the writer's pick for the hook opener (non-devotional brands) */
  opener?: OpenerAsk;
  /** the viewer desire the post speaks to and its one-line payoff (WHY_RULE) */
  desire?: PostDesire;
  payoff?: string;
}

const pick = <T>(arr: T[], i: number): T => arr[((i % arr.length) + arr.length) % arr.length];

/** Comment keywords that already send an automatic reply/DM on every post of the brand (enabled, not tied to one post).
 *  A CTA must use one of these, or "Comment X" promises a DM that never comes. Latin keywords first. */
export function liveCtaKeywords(brandId: string): string[] {
  const kws = listAutomations(brandId)
    .filter((a) => a.enabled && !a.postId && a.keyword.trim())
    .map((a) => a.keyword.trim().toUpperCase());
  return [...new Set([...kws.filter((k) => /^[A-Z0-9]+$/.test(k)), ...kws])];
}

/** Point a post's CTA at a live automation keyword: swaps an unknown keyword in the CTA text and caption. */
export function lockCta<T extends { caption?: string; cta?: { text: string; keyword?: string } }>(idea: T, keywords: string[]): T {
  if (!keywords.length) return idea;
  const want = keywords[0];
  const cur = idea.cta?.keyword?.trim().toUpperCase();
  if (cur && keywords.includes(cur)) return idea;
  // the keyword as people are told to type it (upper case); the same word in a sentence ("the plan") stays
  const swap = (t: string) => (cur ? t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${cur.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu"), want) : t);
  const text = idea.cta?.text ? swap(idea.cta.text) : "";
  return {
    ...idea,
    ...(typeof idea.caption === "string" ? { caption: swap(idea.caption) } : {}),
    cta: { text: text && text.toUpperCase().includes(want) ? text : `Comment ${want} 👇`, keyword: want },
  };
}

function ctaFor(brain: BrandBrain, keywords: string[] = []): { text: string; keyword: string } {
  if (keywords.length) {
    const c = brain.ctas.find((x) => x.toUpperCase().includes(keywords[0]));
    return { text: c ?? `Comment ${keywords[0]} 👇`, keyword: keywords[0] };
  }
  for (const c of brain.ctas) {
    const m = c.match(/comment\s+["']?([A-Z0-9]{3,12})["']?/i);
    if (m) return { text: c, keyword: m[1].toUpperCase() };
  }
  const kw = /course|class|learn|academy/i.test(brain.niche + brain.summary) ? "LEARN" : /shop|etsy|handmade|gift/i.test(brain.niche + brain.summary) ? "SHOP" : "INFO";
  return { text: `Comment ${kw} and we'll DM you the link`, keyword: kw };
}

/** Max 5 specific niche hashtags (Instagram limit since Dec 2025), topic-aware. */
function hashtagsFor(brain: BrandBrain, topic = ""): string[] {
  return heuristicHashtags(brain, topic);
}

// ---------- heuristic ideas ----------
const topicOf = (b: BrandBrain, i: number) => smartLower(shortTopic(pick(b.products, i) || b.niche) || b.niche);

function heuristicIdea(type: PostType, brain: BrandBrain, brand: Brand, i: number, recipe: ReelRecipe): Idea {
  const tpl = heuristicScript(brain, brand.name, i, recipe.formats);
  const cta = recipe.cta ?? ctaFor(brain, liveCtaKeywords(brand.id));
  let scenes = tpl.scenes!;
  if (scenes.length < 5) scenes = [...scenes, { headline: brain.products[0] ?? brand.name, voiceoverText: brain.products[0] }];
  if (type === "story") scenes = [scenes[0], scenes[scenes.length - 1]];
  const idea: Idea = {
    type,
    title: tpl.title,
    hook: tpl.hook,
    // search-first caption: line 1 = hook containing the main keyword, then value, then one CTA
    caption: keywordFirstCaption({
      hook: tpl.hook,
      keyword:
        [i, i + 1, i + 2].map((k) => topicOf(brain, k)).find((t) => tpl.hook.toLowerCase().includes(t.toLowerCase())) ??
        (shortTopic(brain.products[0] ?? "") || topicOf(brain, i)),
      body: tpl.captionLead,
      cta: cta.text,
    }),
    hashtags: hashtagsFor(brain, `${topicOf(brain, i)} ${tpl.title}`),
    scenes: scenes.map((s, k) => ({ ...s, durationSec: sceneSeconds(recipe.pacing, k) })),
    cta,
  };
  if (type === "carousel") {
    idea.slides = [
      { headline: tpl.hook, body: `Swipe →` },
      ...scenes.slice(1).map((s) => ({ headline: s.headline, body: s.subtext ?? s.bullets?.join(" · ") ?? s.voiceoverText })),
      { headline: "Save this post", body: cta.text },
    ].slice(0, 8);
    while (idea.slides.length < 5) idea.slides.splice(idea.slides.length - 1, 0, { headline: pick(brain.differentiators, idea.slides.length), body: brain.summary.slice(0, 120) });
    delete idea.scenes;
  }
  return idea;
}

// ---------- LLM ideas ----------
/** Explainer stickers: up to 3 objects per scene, each with a stock photo (one without a photo is dropped). */
async function stickersFor(raw: { query?: string; label?: string }[] | undefined, media: { next(q: string, kind?: "image" | "video"): Promise<MediaRef | undefined> }): Promise<Sticker[]> {
  const out: Sticker[] = [];
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, 3)) {
    const query = String(r?.query ?? "").trim().slice(0, 60);
    if (!query) continue;
    const m = await media.next(query, "image");
    if (m) out.push({ query, ...(r.label ? { label: String(r.label).trim().slice(0, 30) } : {}), media: m });
  }
  return out;
}

const PLAN_SYSTEM = `You are the creative director of an Instagram autopilot. You write scroll-stopping short-form content.
Return JSON: {"posts": [ { "type": "reel"|"carousel"|"story", "title": string, "hook": string (<= 10 words),
 "caption": string (search-first: line 1 = the hook and contains the main keyword people would type into Instagram search; then 1-3 short value lines with natural keywords; last line = one clear CTA; no hashtags),
 "hashtags": string[] (3-5, no #, MAX 5 = Instagram's limit; specific niche keywords, no generic tags like love/instagood/reels),
 "style": one of the given style ids, "captionStyle": one of the given caption style ids,
 "scenes": [ {"headline": string (<= 7 words, big on-screen text), "subtext"?: string, "bullets"?: string[],
              "voiceoverText": string (a short spoken line, <= 12 words; "" on a scene the pictures and music carry), "durationSec": number (2-5), "mediaQuery": string (2-4 words for stock b-roll of the thing being shown),
              "demo"?: {"effect": string} (only on a scene that teaches a video effect: see the teach-by-showing rule), "mediaQuery2"?: string,
              "stickers"?: [ {"query": string (1-3 words: a concrete object or place, never a person's face), "label"?: string (<= 3 words)} ] (for a story, history or explanation, whatever the style: 1-3 objects that tell this beat of the story as paper cut-outs)} ],
 "slides": [ {"headline": string, "body"?: string} ],
 "cta": {"text": string, "keyword": string (one UPPERCASE word people comment)},
 "seo": {"keyword": string, "alt": string[]},
 "desire": one of the keys of desires, or "none", "payoff": string (<= 12 words: what the viewer gets),
 "concepts": [ {"shape": string (the script shape, e.g. "myth vs fact", "POV story", "split-screen test", "quiz", "one-object demo"), "visual": string (what the viewer SEES, scene by scene, in one line), "typicality": number (0-1: how often reels in this niche look like this)} ] (4 clearly different concepts, written BEFORE the post; build the post from the least typical one that still fits the brand and its pillar),
 "opener": {"kind": one of openerKinds, "text"?: string (quiz: the question; search: what is typed; others: the first line), "options"?: string[] (quiz: 2-4 answers; search: 1-4 suggestions), "answer"?: number (quiz: index of the right answer)} (reels only, when openerKinds is given),
 "reelShape"?: string (reels only, when shapes is given: the id of one shape; each scene then also gets "panel" as that shape says) } ] }
${SEO_RULE}
Reels: 4-7 scenes. Scene 1 is a selling hook with the proof visible (product in use, the result, a before/after), not an intro. Show, don't explain: short on-screen headlines, few narrated words, music-led where the pictures carry it, one clear CTA. Numbered lists and "wait for the last one" loops are one option among several, not the default. Stories: 1-3 scenes. Carousels: 5-8 slides (no scenes), slide 1 = hook, last = CTA.
${DHIKR_VISUAL_RULE}
${EFFECT_DEMO_RULE}
Match the brand voice, respect claimsToAvoid, vary formats (demos, before/after, behind-the-scenes, social proof, offers, myths, tips). Never repeat existing titles.
No repeats (owner's firm rule): recentReels lists the brand's last reels (hook, opener, script beats). A new post must not reuse their script shape (e.g. question hook → "Wajah 1/2/3" or "Fix 1/2" list → comment CTA), their opener kind, or their first-scene idea. Every scene names something that can be SHOWN (a hand with six fingers, a misspelled poster, a phone screen), so the mediaQuery finds a real picture of it; never a scene that is only words.
When "format" is given, build the post on that trending format: its hook, its beats and its visual idea, adapted to this brand's pillar in your own words.
${WHY_RULE}
${REEL_STRUCTURE}
${COPY_RULES}
${OWN_VOICE_RULE}
${REJECTED_RULE}`;

/**
 * Reel shapes beyond the designed styles (Furqan, 20 Dec 2026: "hamari post q ik hai pattern per bani"): every designed
 * style is a headline card per scene, so creator reels also rotate through HyperFrames templates that change what the
 * viewer SEES. Only shapes that work with one picture per scene from search are offered here.
 */
export const SHAPES: { id: string; use: string; scenes: string }[] = [
  { id: "designed", use: "tips, explainers, lists, myths", scenes: "headline cards over pictures (the chosen style)" },
  { id: "news-howto", use: "a platform rule, update or tool launch + what to do now", scenes: 'scene 1 panel {"kind":"news","label":"<date, e.g. 2 DEC 2026>"}, subtext = the source name; the "do this" scene has a phone screen (mediaQuery names the app screen); other scenes are numbered rule/tip cards' },
  { id: "pov-skit", use: "a relatable family/office moment where the AI skill saves the day", scenes: 'each scene one POV shot (hands, phone, room; never faces) with panel {"label":"<who speaks, e.g. Ammi>"} and the headline = their line; a phone call scene has panel {"kind":"call","title":"<caller>"}; last scene = the how-to tip (bullets = steps)' },
  { id: "chat-skit", use: "a friend asks on chat, the reply shows the prompt and the result", scenes: 'chat scenes have panel {"kind":"chat","title":"<friend name>","items":["them|...","me|prompt:...","them|..."]}; then 1-2 reveal cards' },
];
const SHAPE_IDS = new Set(SHAPES.map((x) => x.id));
const PANEL_KINDS: Record<string, string[]> = { "news-howto": ["news"], "pov-skit": ["call"], "chat-skit": ["chat"] };
/** The writer's panel, kept only for the template that reads it. */
function shapePanel(shape: string | undefined, p: any): any {
  if (!shape || shape === "designed" || !p || typeof p !== "object") return undefined;
  const kind = typeof p.kind === "string" && PANEL_KINDS[shape]?.includes(p.kind) ? p.kind : undefined;
  const out: any = { ...(kind ? { kind } : { kind: "chips" }) };
  if (typeof p.label === "string" && p.label.trim()) out.label = p.label.trim().slice(0, 40);
  if (typeof p.title === "string" && p.title.trim()) out.title = p.title.trim().slice(0, 40);
  if (Array.isArray(p.items)) out.items = p.items.map((x: unknown) => String(x).slice(0, 300)).slice(0, 10);
  return kind || out.label || out.title ? out : undefined;
}
/** The shapes of the brand's last reels, newest first ("designed" for style reels). */
export function recentShapes(brandId: string, n = 3): string[] {
  return listPosts({ brandId })
    .filter((p) => p.type === "reel" && p.status !== "failed")
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, n)
    .map((p) => ((p.spec as any)?.engine === "hyperframes" ? String((p.spec as any).template ?? "html") : "designed"));
}
/** Shapes the next reel may take: none of the last two (designed may repeat only when nothing else is left). */
export function allowedShapes(brandId: string): string[] {
  const last = recentShapes(brandId, 2);
  const ok = SHAPES.map((x) => x.id).filter((id) => !last.includes(id));
  return ok.length ? ok : ["designed"];
}
/** Rebuild a planned reel as a HyperFrames template reel (same scenes, pictures, CTA and audio settings). */
export async function asShape(spec: any, shape: string, brand: Brand): Promise<any> {
  if (!shape || shape === "designed" || !SHAPE_IDS.has(shape) || !Array.isArray(spec?.scenes)) return spec;
  try {
    const h = await loadHyperframes();
    const hf: any = h.buildFromTemplate(shape, { brand: brandStyleRef(brand), scenes: spec.scenes, cta: spec.cta });
    for (const k of ["voice", "voicePitch", "voiceRoom", "voiceStyle", "runningText", "music", "musicOff"]) if (spec[k] !== undefined) hf[k] = spec[k];
    return hf;
  } catch (e: any) {
    console.warn(`[plan] shape ${shape} failed, keeping the designed reel: ${e?.message ?? e}`);
    return spec;
  }
}

/**
 * Creator / AI-skills brands: every reel hands over one concrete, usable thing, and claims proof only with real proof
 * (Furqan, 20 Dec 2026: "kisi ko bhi faida nahi hoga in reel se... value add karni hai, just reel nahi banani";
 * "Day 1 vs aaj" failed because its after picture looked like the before).
 */
export const VALUE_RULE = `Value first: after watching, the viewer can DO one specific thing they could not guess. Put it on screen in full: the exact prompt written out, the exact place of a setting (App > menu > option), the tool's real name with the real steps, or a real side-by-side result. No teasers ("seekho", "jano", "3 cheezein") without the thing itself. If the topic gives nothing concrete to hand over, pick another angle of it. Proof only with proof: no before/after, "Day 1 vs aaj", "my result" or test-result reel unless ownPictures holds two DIFFERENT "ai output" pictures that clearly show the difference; never one picture as both before and after.`;

/** What the brand's own pictures show (owner's description or file-name words), for the writer to aim scenes at. */
function ownPictures(brandId: string): string[] {
  return [
    ...new Set(
      listAssets(brandId)
        .filter((a) => (a.kind === "image" || a.kind === "video") && !/logo/i.test(a.originalName) && !/^(sfx|music|vo)[-_ ]/i.test(a.originalName) && usableAsset(a))
        .map((a) => assetWords(a as any).join(" "))
        .filter((w) => w.split(" ").length >= 2),
    ),
  ].slice(0, 60);
}

/** The brand's last reels and carousels as the writer must NOT repeat them: hook, look, opener and the first beats. */
function recentReels(brandId: string, n = 12): { type: string; hook: string; style?: string; opener?: string; beats: string[] }[] {
  return listPosts({ brandId })
    .filter((p) => (p.type === "reel" || p.type === "carousel") && p.status !== "failed")
    .slice(-n)
    .map((p) => {
      const sp = p.spec as { style?: string; opener?: { kind?: string }; scenes?: { headline?: string }[]; slides?: { headline?: string }[] } | undefined;
      return {
        type: p.type,
        hook: p.hook ?? p.title,
        ...(sp?.style ? { style: sp.style } : {}),
        ...(sp?.opener?.kind ? { opener: sp.opener.kind } : {}),
        beats: (sp?.scenes ?? sp?.slides ?? []).map((x) => String(x?.headline ?? "")).filter(Boolean).slice(0, 5),
      };
    });
}

async function llmIdeas(brand: Brand, brain: BrandBrain, counts: Record<PostType, number>, styles: StyleMeta[], captionStyles: CaptionStyleMeta[], ctx: PlanContext = {}, recipe: ReelRecipe = normalizeReelRecipe(undefined)): Promise<Idea[]> {
  const proven = provenHooks(brand.id);
  const existing = [...listPosts({ brandId: brand.id }).slice(-30).map((p) => p.title), ...(ctx.avoidTitles ?? []).slice(-40)];
  const input = {
    brand: { name: brand.name, website: brand.website, instagram: brand.instagramHandle },
    brain: brainForPrompt(brain), // the approved voice profile as brain.ownVoice; never a draft
    ...(rejectedForPrompt(brand.id).length ? { rejectedBefore: rejectedForPrompt(brand.id) } : {}), // what the owner rejected, and why
    make: { reel: counts.reel, carousel: counts.carousel, story: counts.story },
    ...(ctx.pillar ? { pillar: ctx.pillar, pillarNote: "Every post must be about this content pillar." } : {}),
    // no desire given (manual planning): suggest the one the brand used least lately, so it isn't always "earn status"
    ...desireForPrompt(brand, brain, ctx.desire, ctx.desire ? undefined : nextDesire(recentDesires(listPosts({ brandId: brand.id })), DESIRES, listPosts({ brandId: brand.id }).length)),
    ...(ctx.news ? { news: ctx.news, newsNote: "Make the post about the one new thing in this story (e.g. the new tool): say its exact name, what it does and how to try it, using only facts from the story. If the story names no tool or product, cover what changed for the audience. Never invent prices, features or results." } : {}),
    ...(ctx.occasion ? { occasion: ctx.occasion, occasionNote: "Make the post timely for this occasion (no invented discounts)." } : {}),
    ...(ctx.format ? { format: { name: ctx.format.name, whatViewerSees: ctx.format.summary, hook: ctx.format.hook, beats: ctx.format.structure, ...(ctx.format.example ? { idea: ctx.format.example } : {}) } } : {}),
    ...(recentReels(brand.id).length ? { recentReels: recentReels(brand.id) } : {}),
    ...(!isDevotional(brand, brain) && recipe.opener === "auto" && counts.reel ? { openerKinds: openerChoices(true), openerKindsNote: `Hook openers Studio can play: quiz (question + answer options), search (a search bar types the query), spill (paint spills over the headline), fakeout (feed scrolls away, snaps back), loading (bar stuck at 99%), prompt (a prompt is typed, the result appears), comment (a comment bubble asks), beforeafter / realai (need a picture). Don't pick ${recentOpeners(listPosts({ brandId: brand.id })).join(", ") || "-"}: the last reels opened with them.` } : {}),
    styles: styles.filter((s) => !recipe.styles.length || recipe.styles.includes(s.id)).map((s) => ({ id: s.id, description: s.description, supports: s.supports })),
    captionStyles: recipe.captionStyle !== "auto" ? [recipe.captionStyle] : captionStyles.map((c) => c.id),
    existingTitles: existing,
    ...(bankForPrompt(latestBank(brand.id)) ? { keywordBank: bankForPrompt(latestBank(brand.id)) } : {}),
    ...(isCreatorTech(brand, brain) ? { demoFirst: "Scene 1 SHOWS the finished AI result this post is about (the picture, video or answer the tip produces), before any explanation; how it was made comes after. Its mediaQuery names that result. When an ownPictures entry starts with \"ai output\" and fits, use its words for scene 1." } : {}),
    ...(isCreatorTech(brand, brain) ? { valueRule: VALUE_RULE } : {}),
    ...(isCreatorTech(brand, brain) && counts.reel ? { shapes: SHAPES.filter((x) => allowedShapes(brand.id).includes(x.id)), shapesNote: 'Reels: set "reelShape" to the id of one of shapes (the one that fits the topic best; the brand\'s last two reels used the others) and fill each scene\'s "panel" the way that shape says.' } : {}),
    ...(ctx.ctaMode === "soft" ? { ctaNote: "This post must NOT ask for a comment keyword and must not mention, pitch or link the course or any offer. cta.keyword = \"\". cta.text = a save or send ask that fits this post, in the brand's language (e.g. \"Save karo, agli video mein kaam aayega\", \"Us dost ko bhejo jo AI seekh raha hai\"). The caption's last line is that same ask." } : {}),
    ...(ctx.ctaMode !== "soft" && liveCtaKeywords(brand.id).length ? { ctaKeywords: liveCtaKeywords(brand.id), ctaKeywordsNote: "cta.keyword MUST be one of ctaKeywords: each one sends an automatic DM. Never invent another comment keyword in the CTA or caption." } : {}),
    ...(ownPictures(brand.id).length ? { ownPictures: ownPictures(brand.id), ownPicturesNote: recipe.stockPictures === false ? "The brand's own pictures (what each shows). Scenes can only show these: write each mediaQuery and sticker query with words from the one that fits the scene." : "The brand's own pictures (what each shows). When one fits a scene, write its mediaQuery (and sticker query) with that picture's words so the reel shows the brand's real work; otherwise describe stock footage." } : {}),
    ...(proven.length ? { provenHooks: proven, provenHooksNote: "Hooks and openers that beat their account's average in this niche (multiple = times the usual reel). Reuse the SHAPE for this brand's own topics. Never copy the wording, the claims or the brand names." } : {}),
  };
  const guide = languageGuide(brandLanguage(brand)); // Urdu brands: Urdu-script narration (+ Roman Urdu on screen if chosen)
  const system = [PLAN_SYSTEM, recipePrompt(recipe), guide].filter(Boolean).join("\n");
  const out = await askJson<{ posts: Idea[] }>(system, JSON.stringify(input), 12000);
  const posts = Array.isArray(out?.posts) ? out.posts : Array.isArray(out) ? (out as any) : [];
  return posts
    .filter((p: any) => p && ["reel", "carousel", "story"].includes(p.type))
    .map((p: any) => ({
      ...p,
      title: String(p.title ?? p.hook ?? "Untitled"),
      hook: String(p.hook ?? p.title ?? ""),
      caption: String(p.caption ?? ""),
      hashtags: Array.isArray(p.hashtags) && capHashtags(p.hashtags).length ? capHashtags(p.hashtags) : hashtagsFor(brain, String(p.title ?? "")),
      seo: normSeo(p.seo),
      ...readDesire(p, ctx.desire),
    }))
    .map((p: Idea) => (ctx.ctaMode === "soft" ? softenCta(p, brain) : lockCta(p, liveCtaKeywords(brand.id))));
}

const SALES_PILLAR = /\b(course|enrol\w*|admission|offer|sale|discount|shop|buy|pricing|price|order)\b|کورس|داخلہ/i;
const SOFT_ASK = /\b(save|send|share|bhejo|bhejein|forward|tag)\b|محفوظ|بھیج/i;

/** Keyword or soft CTA for the next post: with keywordCtaEvery = N, a comment keyword only when none of the brand's last
 *  N-1 reels asked for one; course / offer pillars always ask (owner, Dec 2026: "Comment AI" on every reel read as a pitch). */
export function ctaModeFor(recipe: ReelRecipe, pillar: string | undefined, recent: { type: string; status: string; spec?: unknown }[]): "keyword" | "soft" {
  const n = recipe.keywordCtaEvery ?? 0;
  if (n < 2 || SALES_PILLAR.test(pillar?.split("\n")[0] ?? "")) return "keyword";
  const last = recent.filter((p) => p.type === "reel" && p.status !== "failed").slice(-(n - 1));
  return last.some((p) => (p.spec as { cta?: { keyword?: string } } | undefined)?.cta?.keyword) ? "soft" : "keyword";
}

/** A save / send ask instead of a comment keyword: the writer's own when it is one, else one from the brand brain. */
export function softenCta<T extends { cta?: { text: string; keyword?: string } }>(idea: T, brain: BrandBrain): T {
  const own = idea.cta?.text && !idea.cta.keyword && SOFT_ASK.test(idea.cta.text) && !/comment|کمنٹ/i.test(idea.cta.text) ? idea.cta.text : undefined;
  const text = own ?? brain.ctas?.find((c) => SOFT_ASK.test(c) && !/comment|link|enrol|course/i.test(c)) ?? "Save this for later 🔖";
  return { ...idea, cta: { text } };
}

// ---------- media ----------
interface MediaPool {
  next(query: string, kind?: "image" | "video"): Promise<MediaRef | undefined>;
  /** Stock search only (for stickers), when the pool otherwise hands out the brand's own uploads. */
  stock?: () => Promise<MediaPool>;
}
/** Pictures (path, no query) the brand's last `n` reels / carousels / stories showed, stickers included. */
export function recentPictures(brandId: string, n = 8): Set<string> {
  const out = new Set<string>();
  const posts = listPosts({ brandId }).filter((p) => p.type !== "image" && p.status !== "failed").slice(-n);
  for (const p of posts) {
    const sp = p.spec as { opener?: { media?: { src?: string } }; scenes?: { media?: { src?: string }; stickers?: { media?: { src?: string } }[] }[] } | undefined;
    if (sp?.opener?.media?.src) out.add(sp.opener.media.src.split("?")[0]);
    for (const sc of sp?.scenes ?? []) {
      if (sc.media?.src) out.add(sc.media.src.split("?")[0]);
      for (const st of sc.stickers ?? []) if (st.media?.src) out.add(st.media.src.split("?")[0]);
    }
  }
  return out;
}

async function mediaPool(brand: Brand, brain: BrandBrain, recipe?: ReelRecipe): Promise<MediaPool> {
  const own = listAssets(brand.id)
    .filter((a) => (a.kind === "image" || a.kind === "video") && !/logo/i.test(a.originalName) && !/^(sfx|music|vo)[-_ ]/i.test(a.originalName) && usableAsset(a))
    .map((a) => ({ item: { src: a.url, kind: a.kind as "image" | "video" } as MediaRef, words: assetWords(a as any), key: a.id }));
  if (!own.length) return stockPool(brain);
  // no picture twice in one post, and none the brand's last posts showed (owner, Dec 2026: the same blue course-page
  // screenshot came back in reel after reel, "bohat martaba post ho chuka hai")
  const recent = recentPictures(brand.id);
  const fresh = (o: { item: MediaRef; key: string }) => !recent.has(o.item.src.split("?")[0]) && !(used.get(o.key) ?? 0);
  // each scene gets the brand picture that shows what its words say; no fitting picture → stock for those words
  // (unless the brand keeps stock out: then the least-used own picture)
  const stockOff = recipe?.stockPictures === false;
  const used = new Map<string, number>();
  let stock: Promise<MediaPool> | undefined;
  const getStock = () => (stock ??= stockPool(brain));
  const take = (m: MediaRef) => {
    const k = own.find((o) => o.item.src === m.src)?.key;
    if (k) used.set(k, (used.get(k) ?? 0) + 1);
    return m;
  };
  const leastUsed = (kind?: "image" | "video") => {
    const pool = kind === "image" ? own.filter((o) => o.item.kind === "image") : own;
    const list = pool.length ? pool : own;
    return [...list].sort((a, b) => (used.get(a.key) ?? 0) - (used.get(b.key) ?? 0))[0]?.item;
  };
  const pick = async (q: string, kind?: "image" | "video", forSticker = false) => {
    const pool = (kind === "image" ? own.filter((o) => o.item.kind === "image") : own).filter((o) => stockOff || fresh(o));
    const hit = bestMatch(q, pool, used);
    if (hit) return take(hit);
    if (!stockOff) {
      const m = await (await getStock()).next(q, kind);
      if (m) return m;
    }
    // no fitting picture: a scene shows none rather than a random one ("dummy" pictures, 18 Dec 2026), unless the
    // brand keeps stock out on purpose (then its own pictures are all it has)
    return forSticker || !stockOff ? undefined : (m => m && take(m))(leastUsed(kind));
  };
  return {
    next: (q, kind) => pick(q, kind),
    stock: async () => ({ next: (q: string, kind?: "image" | "video") => pick(q, kind ?? "image", true) }),
  };
}

/**
 * A picture for one scene whose picture failed the picture check (picture-review.ts fixPictures): the brand's own picture
 * that fits the words best, else a stock photo for them (unless the brand keeps stock out). Never one in `exclude`.
 */
export async function replacementPicture(brandId: string, query: string, exclude: Set<string>): Promise<MediaRef | undefined> {
  const brand = getBrand(brandId);
  if (!brand || !query.trim()) return undefined;
  const recent = recentPictures(brandId);
  const out = (src: string) => exclude.has(src.split("?")[0]) || recent.has(src.split("?")[0]);
  const own = listAssets(brandId)
    .filter((a) => a.kind === "image" && !/logo/i.test(a.originalName) && usableAsset(a) && !out(a.url))
    .map((a) => ({ item: { src: a.url, kind: "image" } as MediaRef, words: assetWords(a as any), key: a.id }));
  const hit = bestMatch(query, own, new Map());
  if (hit) return hit;
  if (normalizeReelRecipe(brand.reelRecipe).stockPictures === false) return undefined;
  const stock = await stockPool(ensureBrain(brand));
  for (let i = 0; i < 6; i++) {
    const m = await stock.next(query, "image");
    if (!m) return undefined;
    if (!out(m.src)) return m;
  }
  return undefined;
}

/**
 * No stock key: photos from Openverse (openly licensed images allowed for commercial use, Wikimedia Commons, Flickr and others), which needs no key.
 * Images only: a request for video footage gets a photo of the same thing.
 */
function openversePool(): MediaPool {
  const used = new Set<string>();
  const cache = new Map<string, MediaRef[]>();
  return {
    async next(query: string, kind: "image" | "video" = "video") {
      const q = query.trim().slice(0, 60);
      // Openverse has photos only: a scene that wanted footage gets a photo (the renderer moves it), never nothing
      if (!q) return undefined;
      try {
        if (!cache.has(q)) {
          const r = await fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=8&mature=false&license_type=commercial`, { headers: { "User-Agent": "SocialMCPStudio/0.1" }, signal: AbortSignal.timeout(15_000) });
          const j: any = r.ok ? await r.json() : {};
          cache.set(q, (j.results ?? []).filter((x: any) => typeof x.url === "string" && /^https:/.test(x.url) && !/\.(svg|gif|tiff?)$/i.test(x.url)).map((x: any) => ({ src: x.url, kind: "image" as const })));
        }
        const list = cache.get(q)!;
        const m = list.find((x) => !used.has(x.src)) ?? list[0];
        if (m) used.add(m.src);
        return m;
      } catch {
        return undefined;
      }
    },
  };
}

/** Stock search by query (Pexels / Pixabay; Openverse when there is no key). Stickers always use this: the brand's own uploads don't match an object. */
async function stockPool(brain: BrandBrain): Promise<MediaPool> {
  const s = getSettings();
  if (!(s.pexelsApiKeySet || s.pixabayApiKeySet)) return openversePool();
  const v = await tryLoad(loadVoice);
  if (!v) return openversePool();
  await configureVoice(v);
  const used = new Set<string>();
  const cache = new Map<string, MediaRef[]>();
  return {
    async next(query: string, kind: "image" | "video" = "video") {
      const q = (query || brain.niche).trim().slice(0, 60) || brain.niche;
      try {
        if (!cache.has(q)) {
          const items = await v.searchStock(q, { kind, orientation: "portrait", perPage: 6 });
          cache.set(q, (items ?? []).map((it) => ({ src: it.url, kind: it.kind })));
        }
        const list = cache.get(q)!;
        const m = list.find((x) => !used.has(x.src)) ?? list[0];
        if (m) used.add(m.src);
        return m;
      } catch {
        return undefined;
      }
    },
  };
}

// ---------- assembly ----------
/**
 * The effect a scene plays (shared/effect-demos.ts): the writer's pick, else the effect its headline names (Furqan,
 * 21 Dec 2026: a reel teaching speed ramp / whip pan / match cut only named them on text cards). Needs the scene's
 * picture; two-shot effects get a second, different picture.
 */
export async function sceneDemo(
  raw: { headline?: string; subtext?: string; demo?: { effect?: string }; mediaQuery2?: string },
  scene: Scene,
  media: { next(q: string, kind?: "image" | "video"): Promise<MediaRef | undefined> },
  q: string,
): Promise<Scene["demo"] | undefined> {
  const asked = raw.demo?.effect && EFFECT_IDS.has(raw.demo.effect) ? (raw.demo.effect as EffectId) : undefined;
  const info = effectInfo(asked) ?? effectNamed(raw.headline);
  if (!info || !scene.media) return undefined;
  const out: NonNullable<Scene["demo"]> = { effect: info.id };
  if (info.two) {
    const q2 = String(raw.mediaQuery2 ?? "").trim() || `${q} close up`;
    const same = scene.media.src.split("?")[0];
    for (const w of [q2, `${q2} different`, q]) {
      const m2 = await media.next(w, "video");
      if (m2 && m2.src.split("?")[0] !== same) {
        out.media2 = m2;
        out.mediaQuery2 = q2.slice(0, 80);
        break;
      }
    }
  }
  return out;
}

async function ideaToSpec(
  idea: Idea,
  brand: Brand,
  brain: BrandBrain,
  idx: number,
  styles: StyleMeta[],
  captionStyles: CaptionStyleMeta[],
  media: MediaPool,
  recipe: ReelRecipe,
  pillar?: string,
  format?: PlanContext["format"],
): Promise<AnySpec> {
  if (idea.type === "image" && idea.image) {
    // single 4:5 graphic: brand photo (own image assets first, else stock image) for product/offer designs
    let photo: MediaRef | undefined;
    if (idea.usePhoto || idea.image.design === "product") {
      const own = brandPhotos(brand.id);
      photo = own.length ? own[idx % own.length] : await media.next(topKeywords(`${idea.image.headline} ${brain.niche}`, 3).join(" "), "image");
      if (photo?.kind !== "image") photo = undefined;
    }
    return imageSpecFromIdea({ title: idea.title, hook: idea.hook, caption: idea.caption, hashtags: idea.hashtags, image: idea.image, usePhoto: idea.usePhoto }, brand, brain, idx, styles, photo);
  }
  const ref = brandStyleRef(brand);
  const kind = idea.type === "carousel" ? "carousel" : idea.type === "story" ? "story" : "reel";
  // the content picks the reel type (storm-to-calm for trust, explainer for meanings, pukaar for a plea) unless the writer chose
  // the owner's topic counts too (its first line), and a content rule beats the writer's own pick
  const fit = kind === "carousel" ? undefined : contentStyle([pillar?.split("\n")[0], idea.title, idea.hook, ...(idea.scenes ?? []).map((s) => `${s.headline} ${s.subtext ?? ""}`)].join(" "), brain);
  const brandPosts = listPosts({ brandId: brand.id });
  // carousels: the last 4 carousels' looks go to the back of the queue (they were nearly all one text-list card, Dec 2026)
  const used = kind === "carousel"
    ? new Set(brandPosts.filter((p) => p.type === "carousel" && p.status !== "failed").slice(-4).map((p) => (p.spec as { style?: string } | undefined)?.style).filter((x): x is string => !!x))
    : new Set(Object.keys(usedLooks(brandPosts).styles));
  // a Format lab format that Studio can already play brings its own look
  const formatStyle = format?.studioStyle && styles.some((s) => s.id === format.studioStyle && s.supports.includes(kind as any)) ? format.studioStyle : undefined;
  const want = fit?.style ?? formatStyle ?? idea.style;
  const style = pickStyle(styles, kind, brain, recipe, idx, want && want !== formatStyle && used?.has(want) ? undefined : want, used);
  if (idea.type === "carousel") {
    const slides = (idea.slides?.length ? idea.slides : (idea.scenes ?? []).map((s) => ({ headline: s.headline, body: s.subtext })))
      .slice(0, 8)
      .map((s) => ({ headline: s.headline, body: s.body }));
    const out: CarouselSpec = { width: 1080, height: 1350, style, brand: ref, slides: [] };
    for (let k = 0; k < slides.length; k++) {
      const m = k === 0 || k === slides.length - 1 || k % 2 === 1 ? await media.next(topKeywords(slides[k].headline + " " + brain.niche, 3).join(" "), "image") : undefined;
      out.slides.push({ ...slides[k], ...(m ? { media: m } : {}) });
    }
    return out;
  }
  let raw = idea.scenes?.length ? idea.scenes : [{ headline: idea.hook }];
  raw = idea.type === "story" ? raw.slice(0, 3) : raw.slice(0, 7);
  const scenes: Scene[] = [];
  for (let k = 0; k < raw.length; k++) {
    const s = raw[k];
    // a dhikr line gets footage of its meaning; other scenes use the writer's query or the headline's keywords
    const q = dhikrVisual(`${s.headline} ${s.subtext ?? ""} ${s.voiceoverText ?? ""}`, k) || s.mediaQuery || topKeywords(`${s.headline} ${s.subtext ?? ""} ${brain.niche}`, 3).join(" ");
    // no picture for the writer's words → the headline's own words → the reel's topic: a scene that is only text
    // looks like every other reel (owner, Dec 2026: "AI haath" reel talked about six fingers and showed none)
    let m = await media.next(q, "video");
    for (const alt of [topKeywords(`${s.headline} ${s.subtext ?? ""}`, 3).join(" "), topKeywords(idea.title, 3).join(" ")]) {
      if (m || !alt.trim() || alt === q) continue;
      m = await media.next(alt, "video");
    }
    const pace = sceneSeconds(recipe.pacing, k);
    scenes.push({
      id: `s${k + 1}`,
      // the recipe's pacing sets the length; a writer's own number may stretch a scene a little, never drag it
      durationSec: Math.max(1.2, Math.min(pace * 1.5, Number(s.durationSec) || pace)),
      headline: s.headline,
      ...(s.subtext ? { subtext: s.subtext } : {}),
      ...(s.bullets?.length ? { bullets: s.bullets.slice(0, 4) } : {}),
      ...(s.voiceoverText ? { voiceoverText: s.voiceoverText } : {}),
      ...(s.captionText ? { captionText: s.captionText } : {}),
      ...(q ? { mediaQuery: q.slice(0, 80) } : {}),
      ...(shapePanel(idea.reelShape, s.panel) ? { panel: shapePanel(idea.reelShape, s.panel)! } : {}),
      ...(m && !(style === fit?.style && fit?.backdrop) ? { media: m } : {}),
      ...(style === fit?.style && fit?.backdrop ? { backdrop: fit.backdrop } : {}),
      ...(style === "vox" ? { stickers: await stickersFor(s.stickers, media.stock ? await media.stock() : media) } : {}),
    });
    if (style === "vox" && !scenes[scenes.length - 1].stickers?.length) delete scenes[scenes.length - 1].stickers;
    if (kind === "reel") {
      const demo = await sceneDemo(s, scenes[scenes.length - 1], media, q);
      if (demo) scenes[scenes.length - 1].demo = demo;
    }
  }
  const cta = recipe.cta ?? (idea.cta?.text ? { text: idea.cta.text, ...(idea.cta.keyword ? { keyword: idea.cta.keyword.toUpperCase() } : {}) } : ctaFor(brain, liveCtaKeywords(brand.id)));
  // the opener fits the content: a story gets the crack of light, an Arabic dhikr is written in ink, an everyday dua arrives as a message
  const lang = brain.language ?? "";
  const devotional = isDevotional(brand, brain);
  const octx = {
    devotional,
    story: style === "vox" || /\b(story|history|birth|born|waqia)\b|واقعہ|ولادت|تاریخ|قصہ/i.test(`${pillar ?? ""} ${idea.title}`),
    lines: scenes.flatMap((s) => [s.headline, s.subtext ?? "", s.voiceoverText ?? ""]),
    urdu: /^ur/i.test(lang),
    creator: isCreatorTech(brand, brain),
    media: scenes.find((s) => s.media?.kind === "image")?.media ?? scenes[0]?.media,
  };
  const hookLine = idea.hook || scenes[0]?.headline || "";
  // devotional brands keep their content-fitted openers; others never open like the last few reels
  const ask: OpenerAsk | undefined = idea.opener ?? (format?.studioOpener ? { kind: format.studioOpener } : undefined);
  const opener = idea.type !== "reel"
    ? undefined
    : !devotional && recipe.opener === "auto"
      ? variedOpener(ask, { recipe, idx, hook: hookLine, brandName: brand.name, recent: recentOpeners(brandPosts), ctx: octx })
      : reelOpener(recipe, idx, hookLine, brand.name, octx);
  // the reel (opener + scenes + 3 s end card) stays inside the owner's limit
  const fitted = (fitToLength(scenes, Math.max(6, recipe.maxSeconds - 3 - (opener?.durationSec ?? 0))));
  const captionPool = recipe.captionStyle !== "auto" ? captionStyles.filter((c) => c.id === recipe.captionStyle) : captionStyles.filter((c) => AUTO_CAPTION_STYLES.includes(c.id));
  const captionStyle = (captionPool.find((c) => c.id === idea.captionStyle) ?? pick(captionPool.length ? captionPool : captionStyles, idx))?.id;
  const spec: ReelSpec = {
    width: 1080,
    height: 1920,
    fps: 30,
    style,
    // the explainer already shows its text as headlines: word captions on top would only repeat it (owner, Dec 2026)
    ...(style === "vox" ? {} : { captionStyle }),
    brand: ref,
    scenes: fitted,
    cta,
    ...(opener ? { opener } : {}),
    ...(recipe.hookPunch ? { hookPunch: true } : {}),
    ...(recipe.progressBar ? { progressBar: true } : {}),
    ...(recipe.punchZooms ? { punchZooms: true } : {}),
    ...(brandLanguage(brand) !== "en" ? { language: brandLanguage(brand) } : {}),
  };
  return spec;
}

/** Extra planning context (autopilot): content pillar, occasion, titles to avoid. */
export interface PlanContext {
  pillar?: string;
  occasion?: { name: string; date: string; angle?: string };
  avoidTitles?: string[];
  /** a fresh news story the post must be about (autopilot news pillar, e.g. a new AI tool) */
  news?: { title: string; url: string; at: string; snippet: string; host: string };
  /** "soft": the CTA asks for a save or a send, never a comment keyword or the course (reel recipe keywordCtaEvery) */
  ctaMode?: "keyword" | "soft";
  /** a trending format from Format lab the post is built on (autopilot) */
  format?: { id: string; name: string; summary: string; hook: string; structure: string[]; example?: string; studioStyle?: string; studioOpener?: string };
  /** the viewer desire the post must speak to (autopilot: the pillar's desire, else the one used least lately) */
  desire?: Desire;
}

export interface PlanOptions extends PlanContext {
  reels?: number;
  carousels?: number;
  stories?: number;
  images?: number;              // single-image feed posts (type "image")
  startDate?: string;
  render?: boolean;
  slots?: string[];             // explicit ISO slots (autopilot); otherwise next best-time slots
  extra?: Partial<Post>;        // fields merged into every new post (e.g. { autopilot: true, pillar })
}

const normTitle = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export async function planPosts(brand: Brand, opts: PlanOptions): Promise<Post[]> {
  const brain = ensureBrain(brand);
  const counts: Record<PostType, number> = {
    reel: clampN(opts.reels ?? (opts.images || opts.carousels || opts.stories ? 0 : 3)),
    carousel: clampN(opts.carousels ?? 0),
    story: clampN(opts.stories ?? 0),
    image: clampN(opts.images ?? 0),
    video: 0, // long videos are made on their own page (longvideo.ts), never planned here
  };
  const total = counts.reel + counts.carousel + counts.story + counts.image;
  if (!total) return [];
  const { styles, captionStyles } = await getStyles();
  const recipe = normalizeReelRecipe(brand.reelRecipe);
  const ctaMode = opts.ctaMode ?? ctaModeFor(recipe, opts.pillar, listPosts({ brandId: brand.id }));
  const ctx: PlanContext = { pillar: opts.pillar, occasion: opts.occasion, avoidTitles: opts.avoidTitles, news: opts.news, format: opts.format, ctaMode, desire: opts.desire };
  // heuristic brain variant that talks about the pillar
  const hBrain: BrandBrain = opts.pillar ? { ...brain, products: [opts.pillar, ...(brain.products ?? [])] } : brain;

  let ideas: Idea[] = [];
  if (llmAvailable() && counts.reel + counts.carousel + counts.story > 0) {
    try {
      ideas = await llmIdeas(brand, brain, counts, styles, captionStyles, ctx, recipe);
    } catch (e: any) {
      console.warn("[plan] LLM planning failed, using heuristic:", e?.message ?? e);
    }
  }
  // top up / trim per type with heuristics (skipping titles we already have)
  const offset = listPosts({ brandId: brand.id }).length;
  const seen = new Set([...listPosts({ brandId: brand.id }).slice(-60).map((p) => normTitle(p.title)), ...(opts.avoidTitles ?? []).map(normTitle)]);
  const final: Idea[] = [];
  for (const type of ["reel", "carousel", "story"] as PostType[]) {
    const ofType = ideas.filter((x) => x.type === type).slice(0, counts[type]);
    for (let k = ofType.length, tries = 0; ofType.length < counts[type]; k++, tries++) {
      const idea = heuristicIdea(type, hBrain, brand, offset + final.length + k, recipe);
      if (tries < 12 && seen.has(normTitle(idea.title))) continue;
      seen.add(normTitle(idea.title));
      ofType.push(idea);
    }
    final.push(...ofType);
  }
  if (ctaMode === "soft") for (let k = 0; k < final.length; k++) if (final[k].cta?.keyword) final[k] = softenCta(final[k], brain);
  if (counts.image) {
    const imgs = await planImageIdeas(brand, brain, counts.image, offset + final.length, { existingTitles: [...seen], pillar: opts.pillar, occasion: opts.occasion, desire: opts.desire });
    final.push(...imgs.map((x): Idea => ({ type: "image", title: x.title, hook: x.hook, caption: x.caption, hashtags: x.hashtags, image: x.image, usePhoto: x.usePhoto, seo: x.seo, desire: x.desire, payoff: x.payoff })));
  }

  const from = opts.startDate && !isNaN(Date.parse(opts.startDate)) ? new Date(opts.startDate) : new Date();
  const slots = opts.slots?.length ? opts.slots : nextSlots(brain.bestTimes, final.length, from, takenSlots(brand.id));
  const media = await mediaPool(brand, brain, recipe);
  const posts: Post[] = [];
  let reelIdx = 0;
  for (let k = 0; k < final.length; k++) {
    const idea = final[k];
    const idx = idea.type === "reel" ? offset + reelIdx++ : offset + k;
    let spec = await ideaToSpec(idea, brand, brain, idx, styles, captionStyles, media, recipe, opts.pillar, idea.type === "reel" || idea.type === "story" ? opts.format : undefined);
    // a reel that plays effects stays a designed reel: the HyperFrames templates can't play them
    const plays = ((spec as ReelSpec).scenes ?? []).some((sc) => sc?.demo);
    if (idea.type === "reel" && idea.reelShape && !plays && allowedShapes(brand.id).includes(idea.reelShape)) spec = await asShape(spec, idea.reelShape, brand);
    let p = newPost({
      brandId: brand.id,
      type: idea.type,
      title: idea.title,
      hook: idea.hook,
      caption: idea.caption,
      hashtags: idea.hashtags,
      spec,
      scheduledAt: slots[k],
      seo: idea.seo,
    });
    const why = { ...(idea.desire ? { desire: idea.desire } : {}), ...(idea.payoff ? { payoff: idea.payoff } : {}) };
    if (opts.extra || why.desire) p = savePost({ ...p, ...why, ...opts.extra });
    posts.push(p);
  }
  if (opts.render !== false) return posts.map((p) => enqueueRender(p.id, "planner") ?? p);
  return posts;
}

function clampN(n: unknown): number {
  const x = Math.floor(Number(n) || 0);
  return Math.max(0, Math.min(20, x));
}
