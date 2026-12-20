// Craft decisions for planned reels, driven by the brand's reel recipe: which visual style fits the brand,
// which hook opener to play, and trimming scenes so the reel stays inside the owner's length limit.
import type { BrandBrain, MediaRef, ReelOpener, StyleMeta } from "../../shared/types.ts";
import type { ReelRecipe } from "../../shared/reel-recipe.ts";

/** Styles made for devotional / cultural content: only for brands whose brain is about that. */
const DEVOTIONAL_STYLES = new Set(["persian", "noor", "pukaar"]);
const DEVOTIONAL = /\b(islam\w*|muslim|quran|qur'an|dhikr|zikr|azkaar|adhkar|azkar|tasbih|hadith|imam|shia|sunni|persian|iran\w*|mosque|ramadan|muharram|dua|naat|devotional|faith)\b/i;
/** Styles with the most motion, preferred when nothing in the brand points elsewhere. */
const HIGH_ENERGY = ["bold", "velocity", "pulse", "product-drop", "neon", "zine", "cinematic", "clarity"];

const brainText = (b: BrandBrain) => [b.niche, b.summary, b.voice, ...(b.products ?? []), ...(b.keywords ?? [])].join(" ").toLowerCase();

/** AI / tech / creator brands (e.g. an AI content-creator academy): they get the creator hooks on every reel. */
const CREATOR = /\b(ai|a\.i\.|chatgpt|gpt|gemini|midjourney|prompts?|prompting|creators?|content creat\w*|automation|tech|saas|software|startup|coding|developer|freelanc\w*|digital marketing|youtube growth)\b/i;
export function isCreatorTech(brand: { name?: string }, brain: BrandBrain): boolean {
  return CREATOR.test(`${brand.name ?? ""} ${brainText(brain)}`);
}

/** True for Islamic / devotional brands (from the brand name and its brain). */
export function isDevotional(brand: { name?: string }, brain: BrandBrain): boolean {
  return DEVOTIONAL.test(`${brand.name ?? ""} ${brainText(brain)}`);
}

/**
 * The style for reel number idx: the owner's allowed styles if set, otherwise styles whose tags match the brand
 * (devotional styles only for devotional brands), rotating so a week of reels doesn't look the same.
 * An id the writer asked for wins when it is in the allowed pool.
 */
export function pickStyle(styles: StyleMeta[], kind: "reel" | "story" | "carousel", brain: BrandBrain, recipe: ReelRecipe, idx: number, wanted?: string, used?: Set<string>): string {
  // "film" needs footage for every scene (long YouTube films): only when asked for by name
  const supported = styles.filter((s) => s.supports.includes(kind as any) && (s.id !== "film" || s.id === wanted));
  const all = supported.length ? supported : styles;
  if (!all.length) return "bold";
  const text = brainText(brain);
  const devotional = DEVOTIONAL.test(text);
  let pool = recipe.styles.length ? all.filter((s) => recipe.styles.includes(s.id)) : all.filter((s) => devotional || !DEVOTIONAL_STYLES.has(s.id));
  if (!pool.length) pool = all;
  // no repeat formats (owner, Dec 2026): looks the brand has already used go to the back of the queue
  if (used?.size) {
    const fresh = pool.filter((s) => !used.has(s.id));
    if (fresh.length) pool = fresh;
  }
  if (wanted && pool.some((s) => s.id === wanted)) return wanted;
  if (recipe.styles.length) return pool[idx % pool.length].id;
  const score = (s: StyleMeta) =>
    (s.tags ?? []).reduce((n, t) => n + (text.includes(t.toLowerCase()) ? 2 : 0), 0) +
    (HIGH_ENERGY.includes(s.id) ? 1.5 - HIGH_ENERGY.indexOf(s.id) * 0.1 : 0) +
    (devotional && DEVOTIONAL_STYLES.has(s.id) ? 3 : 0);
  const ranked = [...pool].sort((a, b) => score(b) - score(a)).slice(0, Math.min(5, pool.length));
  return ranked[idx % ranked.length].id;
}

/**
 * The reel type the content itself asks for, so Studio picks the look without the owner choosing:
 *  - trust / worry ("Hasbunallah", tawakkul): noor with the storm-to-calm backdrop
 *  - meaning, word-by-word, virtue or source of something: the explainer (vox)
 *  - a call or plea (dua, "Ya Rabb", calling the Imam of the time): pukaar
 * Devotional looks only for devotional brands; undefined = let pickStyle rotate.
 */
export function contentStyle(text: string, brain: BrandBrain): { style: string; backdrop?: "storm-calm" } | undefined {
  const t = text.toLowerCase();
  const devotional = DEVOTIONAL.test(brainText(brain)) || DEVOTIONAL.test(t);
  if (/(meaning|means|matlab|مطلب|معنی|explained|word by word|لفظ بہ لفظ|fazilat|fazeelat|فضیلت|reference|حوالہ|story|history|birth|born|waqia|waqeya|ولادت|واقعہ|تاریخ|قصہ|where (does|did) .* come from|کہاں سے)/i.test(t)) return { style: "vox" };
  if (!devotional) return undefined;
  if (/(hasbun|حسبنا|حَسْبُنَا|tawakkul|توکل|وکیل|wakeel|worr|پریشان|anxiety|storm)/i.test(t)) return { style: "noor", backdrop: "storm-calm" };
  if (/(یا رب|یا اللہ|ya rabb|ya allah|پکار|pukaar|calling|cry|imam (e )?zaman|صاحب الزمان|mahdi|مہدی|آقا جان)/i.test(t)) return { style: "pukaar" };
  return undefined;
}

/** Arabic with harakat (a verse or dhikr as recited), not plain Urdu. */
const recited = (text: string) => {
  const letters = (text.match(/[\u0621-\u064A\u0671-\u06D3]/g) ?? []).length;
  const marks = (text.match(/[\u064B-\u0652\u0670]/g) ?? []).length;
  return letters >= 4 && marks / letters >= 0.2;
};

/** What the reel is, so a devotional brand's opener fits it (owner, Dec 2026: crack of light for stories, ink for dhikr, a message for everyday duas). */
export interface OpenerContext {
  devotional?: boolean;
  /** a story / history reel (the explainer) */
  story?: boolean;
  /** the scenes' lines, to find an Arabic dhikr for the ink opener */
  lines?: string[];
  urdu?: boolean;
  /** an AI / tech / creator brand */
  creator?: boolean;
  /** the reel's first picture (before/after and real-or-AI need one) */
  media?: MediaRef;
}

/** The creator hook that fits the reel's words (owner, Dec 2026: "top-creator level" hooks for Sacca Academy). */
function creatorHook(hook: string, text: string, hasImage: boolean): "prompt" | "beforeafter" | "realai" | "comment" {
  if (hasImage && /\b(real|fake|deepfake|can you tell|spot the|ai[- ]generated|is this ai)\b|اصلی|نقلی/i.test(text)) return "realai";
  if (hasImage && /\b(before|after|transform\w*|turn(ed|s)? (a |an |your |this )?\w+ into|glow[- ]?up|enhanc\w*|upscal\w*|restor\w*|edit(ed|ing)?|makeover)\b|پہلے|بعد میں/i.test(text)) return "beforeafter";
  if (/\b(how (did|do|to|can) (you|i)|you asked|asked me|comments?|kaise|kese|kaisay)\b|کیسے/i.test(text) || /\?\s*$/.test(hook.trim())) return "comment";
  return "prompt";
}
const quotedPrompt = (lines: string[]) => {
  for (const l of lines) {
    const m = l.match(/prompt\s*[:：]\s*(.{8,140})/i) ?? l.match(/[“"]([^”"]{12,140})[”"]/);
    if (m) return m[1].trim();
  }
  return undefined;
};

/**
 * The hook opener for reel number idx, or undefined. "auto" = for devotional brands an opener that fits the content
 * on every reel (light for stories, ink when there is an Arabic dhikr, otherwise a message); for others an opener on
 * every other reel, alternating a short fakeout and a loading bar that stalls at 99% until the brand drops in.
 * AI / creator brands get a creator hook on every reel: real-or-AI scan, before/after wipe, a comment reply, or prompt → result.
 */
export function reelOpener(recipe: ReelRecipe, idx: number, hook: string, brandName: string, ctx: OpenerContext = {}): ReelOpener | undefined {
  if (recipe.opener === "off") return undefined;
  const text = hook.trim().slice(0, 70);
  if (!text) return undefined;
  const fast = recipe.pacing === "fast";
  const dhikr = (ctx.lines ?? []).map((l) => l.trim()).find((l) => recited(l) && l.length <= 60);
  let kind: ReelOpener["kind"];
  if (recipe.opener === "auto") {
    if (ctx.devotional) kind = ctx.story ? "light" : dhikr ? "ink" : "message";
    else if (ctx.creator) kind = creatorHook(hook, [hook, ...(ctx.lines ?? [])].join(" \n "), ctx.media?.kind === "image");
    else {
      if (idx % 2 === 1) return undefined;
      kind = idx % 4 === 0 ? "fakeout" : "loading";
    }
  } else kind = recipe.opener;
  if (kind === "light") return { kind, durationSec: fast ? 2.5 : 3, text };
  if (kind === "ink") return dhikr ? { kind, durationSec: fast ? 3 : 3.6, text: dhikr, payoff: text } : { kind: "light", durationSec: fast ? 2.5 : 3, text };
  if (kind === "message") return { kind, durationSec: fast ? 2.6 : 3.2, label: ctx.urdu ? "امی ❤️" : "Mom ❤️", text };
  if (kind === "prompt") {
    const p = quotedPrompt([hook, ...(ctx.lines ?? [])]);
    return { kind, durationSec: fast ? 2.8 : 3.2, text: p ?? text, ...(p ? { payoff: text } : {}), ...(ctx.media ? { media: ctx.media } : {}) };
  }
  if (kind === "beforeafter") return ctx.media ? { kind, durationSec: fast ? 2.6 : 3, text, media: ctx.media } : { kind: "prompt", durationSec: 3.2, text };
  if (kind === "realai") return ctx.media ? { kind, durationSec: fast ? 3 : 3.4, text, reveal: "AI", media: ctx.media } : { kind: "prompt", durationSec: 3.2, text };
  if (kind === "comment") {
    const q = /\?\s*$/.test(text) ? text : ctx.urdu ? "Bhai yeh kaise banaya? 😳" : "How did you make this? 😳";
    return { kind, durationSec: fast ? 2.6 : 3, label: "ali.creates", text: q, ...(q !== text ? { payoff: text } : {}), ...(ctx.media ? { media: ctx.media } : {}) };
  }
  if (kind === "fakeout") return { kind, durationSec: fast ? 3 : 4.2, text };
  return { kind: "loading", durationSec: fast ? 4.5 : 6, label: "Loading the fix", reveal: "Stuck at 99%.", text: brandName.slice(0, 24), payoff: text };
}

/**
 * Keep the scenes inside `budgetSec`: shorten every scene toward its floor first (hook 1.2 s, others 1.5 s),
 * then drop middle scenes (never the hook or the last scene, which sets up the CTA). Keeps at least 3 scenes.
 */
export function fitToLength<T extends { durationSec: number }>(scenes: T[], budgetSec: number): T[] {
  let out = scenes.map((s) => ({ ...s }));
  const total = () => out.reduce((a, s) => a + s.durationSec, 0);
  if (total() <= budgetSec) return out;
  const floor = (k: number) => (k === 0 ? 1.2 : 1.5);
  const over = total() - budgetSec;
  const slack = out.reduce((a, s, k) => a + Math.max(0, s.durationSec - floor(k)), 0);
  const f = slack > 0 ? Math.min(1, over / slack) : 0;
  out = out.map((s, k) => ({ ...s, durationSec: Math.round((s.durationSec - Math.max(0, s.durationSec - floor(k)) * f) * 10) / 10 }));
  while (total() > budgetSec + 0.05 && out.length > 3) out.splice(out.length - 2, 1);
  return out;
}

/**
 * Reel looks a brand has already used: style id → how many reels, opener kind → how many reels.
 * The owner never wants two reels in the same format (Dec 2026), so pickers and the planner steer away from these.
 * Translations of one reel (same title before " EN"/" UR"/"(") count once.
 */
export function usedLooks(posts: { id: string; type: string; status: string; title?: string; spec?: unknown }[], excludeId?: string): { styles: Record<string, number>; openers: Record<string, number> } {
  const styles: Record<string, number> = {};
  const openers: Record<string, number> = {};
  const seen = new Set<string>();
  for (const p of posts) {
    if (p.id === excludeId || (p.type !== "reel" && p.type !== "story") || p.status === "failed") continue;
    const sp = p.spec as { style?: string; opener?: { kind?: string }; engine?: string } | undefined;
    if (!sp?.style || sp.engine) continue;
    const key = `${(p.title ?? p.id).replace(/\s*(\(|\b(EN|UR|english|urdu)\b).*$/i, "").trim().toLowerCase()}|${sp.style}`;
    if (seen.has(key)) continue;
    seen.add(key);
    styles[sp.style] = (styles[sp.style] ?? 0) + 1;
    if (sp.opener?.kind) openers[sp.opener.kind] = (openers[sp.opener.kind] ?? 0) + 1;
  }
  return { styles, openers };
}

/** What the writer asked the opener to be (planner JSON): a kind plus its words. */
export interface OpenerAsk {
  kind?: string;
  text?: string;
  options?: string[];
  answer?: number;
}

/** Opener kinds a non-devotional reel can use; the picture ones only when the reel has a picture to show. */
export function openerChoices(hasImage: boolean): ReelOpener["kind"][] {
  return ["quiz", "search", "spill", "fakeout", "loading", "prompt", "comment", ...(hasImage ? (["beforeafter", "realai"] as const) : [])];
}

/** Opener kinds of the brand's last `n` reels, newest last (so the next reel can open differently). */
export function recentOpeners(posts: { type: string; status: string; spec?: unknown }[], n = 3): string[] {
  return posts
    .filter((p) => p.type === "reel" && p.status !== "failed")
    .map((p) => (p.spec as { opener?: { kind?: string } } | undefined)?.opener?.kind)
    .filter((k): k is string => !!k)
    .slice(-n);
}

/**
 * The opener for a non-devotional reel when the owner left it on "auto": the writer's own choice when it is a kind
 * Studio can play and none of the last few reels opened with it, else the first kind the recent reels didn't use.
 * Never the same opener on every reel (owner, Dec 2026: every Saqqa reel opened with the same comment bubble).
 */
export function variedOpener(ask: OpenerAsk | undefined, o: { recipe: ReelRecipe; idx: number; hook: string; brandName: string; recent: string[]; ctx: OpenerContext }): ReelOpener | undefined {
  const hasImage = o.ctx.media?.kind === "image";
  const choices = openerChoices(hasImage);
  const fast = o.recipe.pacing === "fast";
  const hook = o.hook.trim().slice(0, 70);
  if (!hook) return undefined;
  const build = (kind: ReelOpener["kind"], a: OpenerAsk = {}): ReelOpener | undefined => {
    const text = String(a.text ?? "").trim().slice(0, 70) || hook;
    const opts = (Array.isArray(a.options) ? a.options : []).map((x) => String(x ?? "").trim().slice(0, 40)).filter(Boolean);
    if (kind === "quiz") {
      if (opts.length < 2) return undefined;
      const options = opts.slice(0, 4);
      const answer = Math.max(0, Math.min(options.length - 1, Math.round(Number(a.answer)) || 0));
      return { kind, durationSec: fast ? 4.2 : 4.6, text, options, answer, payoff: hook };
    }
    if (kind === "search") {
      const options = (opts.length ? opts : [text]).slice(0, 4);
      return { kind, durationSec: fast ? 4.2 : 4.6, text, options, answer: 0, payoff: hook };
    }
    if (kind === "spill") return { kind, durationSec: fast ? 3.6 : 4.5, text: hook };
    if (kind === "fakeout") return { kind, durationSec: fast ? 3 : 4.2, text: hook };
    if (kind === "loading") return { kind, durationSec: fast ? 4.5 : 6, label: "Loading the fix", reveal: "Stuck at 99%.", text: o.brandName.slice(0, 24), payoff: hook };
    if (kind === "comment") {
      const q = /\?\s*$/.test(text) ? text : o.ctx.urdu ? "Bhai yeh kaise banaya? 😳" : "How did you make this? 😳";
      return { kind, durationSec: fast ? 2.6 : 3, label: "ali.creates", text: q, ...(q !== hook ? { payoff: hook } : {}), ...(o.ctx.media ? { media: o.ctx.media } : {}) };
    }
    // prompt / beforeafter / realai: the existing builders
    return reelOpener({ ...o.recipe, opener: kind as ReelRecipe["opener"] }, o.idx, text !== hook ? text : hook, o.brandName, { ...o.ctx, lines: [text, ...(o.ctx.lines ?? [])] });
  };
  const wanted = ask?.kind as ReelOpener["kind"] | undefined;
  if (wanted && choices.includes(wanted) && !o.recent.includes(wanted)) {
    const b = build(wanted, ask);
    if (b) return b;
  }
  const auto = reelOpener(o.recipe, o.idx, o.hook, o.brandName, o.ctx);
  if (auto && !o.recent.includes(auto.kind)) return auto;
  // rotate: start at idx so two brands don't walk the list in the same order
  for (let k = 0; k < choices.length; k++) {
    const kind = choices[(o.idx + k) % choices.length];
    if (o.recent.includes(kind)) continue;
    const b = build(kind, kind === "quiz" ? undefined : { text: hook });
    if (b) return b;
  }
  return auto;
}
