// Craft decisions for planned reels, driven by the brand's reel recipe: which visual style fits the brand,
// which hook opener to play, and trimming scenes so the reel stays inside the owner's length limit.
import type { BrandBrain, ReelOpener, StyleMeta } from "../../shared/types.ts";
import type { ReelRecipe } from "../../shared/reel-recipe.ts";

/** Styles made for devotional / cultural content: only for brands whose brain is about that. */
const DEVOTIONAL_STYLES = new Set(["persian", "noor", "pukaar"]);
const DEVOTIONAL = /\b(islam\w*|muslim|quran|qur'an|dhikr|tasbih|hadith|imam|shia|sunni|persian|iran\w*|mosque|ramadan|muharram|dua|naat|devotional|faith)\b/i;
/** Styles with the most motion, preferred when nothing in the brand points elsewhere. */
const HIGH_ENERGY = ["bold", "velocity", "pulse", "product-drop", "neon", "zine", "cinematic", "clarity"];

const brainText = (b: BrandBrain) => [b.niche, b.summary, b.voice, ...(b.products ?? []), ...(b.keywords ?? [])].join(" ").toLowerCase();

/**
 * The style for reel number idx: the owner's allowed styles if set, otherwise styles whose tags match the brand
 * (devotional styles only for devotional brands), rotating so a week of reels doesn't look the same.
 * An id the writer asked for wins when it is in the allowed pool.
 */
export function pickStyle(styles: StyleMeta[], kind: "reel" | "story" | "carousel", brain: BrandBrain, recipe: ReelRecipe, idx: number, wanted?: string): string {
  const supported = styles.filter((s) => s.supports.includes(kind as any));
  const all = supported.length ? supported : styles;
  if (!all.length) return "bold";
  const text = brainText(brain);
  const devotional = DEVOTIONAL.test(text);
  let pool = recipe.styles.length ? all.filter((s) => recipe.styles.includes(s.id)) : all.filter((s) => devotional || !DEVOTIONAL_STYLES.has(s.id));
  if (!pool.length) pool = all;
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
 * The hook opener for reel number idx, or undefined. "auto" = an opener on every other reel, alternating a short
 * fakeout (the reel scrolls itself away, then snaps back on the hook) and a loading bar that stalls at 99% until
 * the brand drops in as the missing piece.
 */
export function reelOpener(recipe: ReelRecipe, idx: number, hook: string, brandName: string): ReelOpener | undefined {
  if (recipe.opener === "off") return undefined;
  let kind: "fakeout" | "loading";
  if (recipe.opener === "auto") {
    if (idx % 2 === 1) return undefined;
    kind = idx % 4 === 0 ? "fakeout" : "loading";
  } else kind = recipe.opener;
  const text = hook.trim().slice(0, 70);
  if (!text) return undefined;
  const fast = recipe.pacing === "fast";
  if (kind === "fakeout") return { kind, durationSec: fast ? 3 : 4.2, text };
  return { kind, durationSec: fast ? 4.5 : 6, label: "Loading the fix", reveal: "Stuck at 99%.", text: brandName.slice(0, 24), payoff: text };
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
