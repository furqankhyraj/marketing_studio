/**
 * "Understand the WHY" for the writers (owner, 20 Dec 2026): every planned post names the viewer desire it speaks to
 * and the payoff the viewer gets, and the hook says that payoff. The levers and their meanings are in shared/desire.ts.
 */
import type { Brand, BrandBrain, LibraryItem, Post } from "../../shared/types.ts";
import { DESIRES, DESIRE_MEANING, DEVOTIONAL_DESIRE_MEANING, normDesire, type Desire, type PostDesire } from "../../shared/desire.ts";
import { isDevotional } from "./reel-craft.ts";

export const WHY_RULE = `Understand the WHY (owner's rule): people follow for what THEY want, not for "value". Before the concepts, pick the one desire from "desires" this post serves (use "desire" when it is given; otherwise take "suggestedDesire" unless it truly can't fit this pillar) and write "payoff": one line (<= 12 words, the brand's language) of what the viewer gains in their own life (a client, money kept, an hour saved, peace, rizq, respect, a loss avoided), never a feature of the app or product. The hook and scene 1 (or slide 1) promise that payoff in the viewer's own words; the post then delivers it. An occasion, story or news post still names what the viewer gets (e.g. a lesson to use, a mistake to avoid, a reward to earn). Only when nothing honest fits, set "desire": "none". Never promise income, results or a reward the facts or the source do not state.`;

/** The writer's input for the WHY rule: the six desires in this brand's terms, and the one to use when it is set. */
export function desireForPrompt(brand: Brand, brain: BrandBrain, target?: Desire, suggested?: Desire): { desires: Record<Desire, string>; desire?: Desire; desireNote?: string; suggestedDesire?: Desire } {
  const meaning = isDevotional(brand, brain) ? DEVOTIONAL_DESIRE_MEANING : DESIRE_MEANING;
  return {
    desires: Object.fromEntries(DESIRES.map((d) => [d, meaning[d]])) as Record<Desire, string>,
    ...(target ? { desire: target, desireNote: `This post speaks to "${target}" (${meaning[target]}).` } : suggested ? { suggestedDesire: suggested } : {}),
  };
}

/** The writer's desire + payoff, cleaned (an unknown desire is dropped; the target wins over "none" only when the writer gave none). */
export function readDesire(raw: { desire?: unknown; payoff?: unknown }, target?: Desire): { desire?: PostDesire; payoff?: string } {
  const desire = normDesire(raw.desire) ?? target;
  const payoff = typeof raw.payoff === "string" && raw.payoff.trim() ? raw.payoff.trim().slice(0, 140) : undefined;
  return { ...(desire ? { desire } : {}), ...(payoff ? { payoff } : {}) };
}

/** The brand's last posts' desires, newest first (for balancing the next one). */
export function recentDesires(posts: Post[], n = 12): (PostDesire | undefined)[] {
  return posts
    .filter((p) => p.status !== "failed")
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, n)
    .map((p) => p.desire);
}

/** The post check's WHY line: advice only, it never blocks a post. */
export function whyCheck(p: Pick<Post, "desire" | "payoff" | "occasion">): { ok: boolean; desire?: PostDesire; payoff?: string; note?: string } {
  if (!p.desire) return { ok: false, note: "No viewer desire set: which of make money, save money, save time, reduce effort, earn status or reduce risk does this post speak to?" };
  if (p.desire === "none") return { ok: false, desire: "none", note: p.occasion ? "Occasion post with no viewer desire: say what the viewer gets from it (a lesson, a reward, a mistake to avoid)." : "This post promises the viewer nothing they want. Give the hook a payoff, or pick another angle." };
  return { ok: true, desire: p.desire, ...(p.payoff ? { payoff: p.payoff } : {}) };
}

/** Words that tie a devotional library item (tags, title, virtue) to a desire. */
const DESIRE_WORDS: Record<Desire, RegExp> = {
  "make money": /rizq|rizk|barakat|barkat|provision|wealth|رزق|برکت|روزی/i,
  "save money": /shukr|qana|contentment|grateful|شکر|قناعت|الحمد/i,
  "save time": /reward|thawab|sawab|fazilat|virtue|ثواب|فضیلت|اجر/i,
  "reduce effort": /zikr|dhikr|tasbih|daily|morning|evening|ذکر|تسبیح|صبح|شام/i,
  "earn status": /ilm|knowledge|akhlaq|character|parents|walidain|honou?r|izzat|علم|اخلاق|والدین|عزت/i,
  "reduce risk": /protect|hifazat|nazar|evil eye|bala|fear|anxiety|worry|shifa|heal|forgive|istighfar|حفاظت|نظر|بلا|خوف|شفا|استغفار|پریشانی/i,
};

/**
 * A devotional reel is about one real item from the brand's verified library (owner, 21 Dec 2026: a sample "about
 * hadith" had no hadith in it). Picks an item not used in the last 30 days, preferring one whose tags, title or
 * virtue fit the desire. undefined when the library has nothing left.
 */
export function pickLibraryItem(items: LibraryItem[], desire: PostDesire | undefined, usedIds: Set<string>): LibraryItem | undefined {
  const free = items.filter((it) => !usedIds.has(it.id) && it.text.trim());
  if (!free.length) return undefined;
  const re = desire && desire !== "none" ? DESIRE_WORDS[desire] : undefined;
  return (re && free.find((it) => re.test([...it.tags, it.title, it.titleUr ?? "", it.virtue ?? ""].join(" ")))) || free[0];
}
