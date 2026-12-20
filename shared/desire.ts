/**
 * "Understand the WHY" (owner, 20 Dec 2026, from @wiserwithakshay): every post speaks to one thing the viewer wants,
 * not just "gives value". Each post names its desire and the one-line payoff the viewer gets; a post with none is
 * flagged in the post check. Devotional brands use the same six levers in their own words (rizq, protection, sukoon…),
 * and only with a benefit the source itself states.
 */
export const DESIRES = ["make money", "save money", "save time", "reduce effort", "earn status", "reduce risk"] as const;
export type Desire = (typeof DESIRES)[number];
/** A post's desire: one of the six, or "none" (a story, occasion or announcement that promises the viewer nothing). */
export type PostDesire = Desire | "none";

/** What each desire means for a business / creator audience (writer prompt, Autopilot page). */
export const DESIRE_MEANING: Record<Desire, string> = {
  "make money": "earn more: get clients, sell more, get paid faster, a skill that pays",
  "save money": "spend less: free tools, fewer wasted credits or fees, no need to hire for it",
  "save time": "get it done faster: a shortcut, template, workflow or automation",
  "reduce effort": "make it easy: fewer steps, no camera, no skill needed, done for you",
  "earn status": "look good and be respected: pro-looking work, better marks, recognition, being the one who knows",
  "reduce risk": "avoid a loss or mistake: scams, failed launches, fines, wasted work, bad decisions",
};

/** The same six levers for a devotional (religious) brand: what a believer seeks, never a worldly promise the source doesn't make. */
export const DEVOTIONAL_DESIRE_MEANING: Record<Desire, string> = {
  "make money": "rizq and barakat: a dua or amal the source ties to provision",
  "save money": "qana'at and shukr: contentment and barakat in what one already has",
  "save time": "a small amal with a big reward: a short dhikr the source says equals much more",
  "reduce effort": "an easy daily habit: one line, one count, the app keeps the count",
  "earn status": "izzat, ilm and character: worth, respect, being a better child, parent or student",
  "reduce risk": "protection and peace: from nazar, bala, fear, anger, worry, sin and the akhirah",
};

export const isDesire = (v: unknown): v is Desire => typeof v === "string" && (DESIRES as readonly string[]).includes(v);

/** Normalise free text from a writer or a form to a desire ("Reduce Risk", "risk" → "reduce risk"); "none" stays "none". */
export function normDesire(v: unknown): PostDesire | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return undefined;
  if (s === "none") return "none";
  if (isDesire(s)) return s;
  const hit = DESIRES.find((d) => d.split(" ")[1] === s || d.replace(" ", "") === s.replace(/ /g, ""));
  return hit;
}

/**
 * The desire for the next post when its pillar sets none: the one the brand's recent posts used least
 * (ties rotate with seed), so a brand is not all "save time" or all "reduce risk".
 */
export function nextDesire(recent: (PostDesire | undefined)[], allowed: readonly Desire[] = DESIRES, seed = 0): Desire {
  const pool = allowed.length ? allowed : DESIRES;
  const count = new Map<Desire, number>(pool.map((d) => [d, 0]));
  for (const d of recent) if (d && d !== "none" && count.has(d)) count.set(d, count.get(d)! + 1);
  // ties start at a different desire each time (seed, e.g. the brand's post count), so a new brand doesn't always get the first one
  const order = pool.map((_, i) => pool[(i + Math.abs(Math.floor(seed))) % pool.length]);
  let best = order[0];
  for (const d of order) if (count.get(d)! < count.get(best)!) best = d;
  return best;
}

/** How many posts speak to each desire (and how many to none / not set yet). */
export function desireMix(posts: { desire?: PostDesire }[]): Record<PostDesire | "unset", number> {
  const out = { ...Object.fromEntries(DESIRES.map((d) => [d, 0])), none: 0, unset: 0 } as Record<PostDesire | "unset", number>;
  for (const p of posts) out[p.desire ?? "unset"]++;
  return out;
}
