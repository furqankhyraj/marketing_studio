// Which of the brand's own pictures fits a scene? The planner used to hand out the brand's uploads in turn, whatever
// the scene said, and fill stickers with stock found by one word ("laptop", "microphone"): Furqan called the Saqqa
// reels "dummy" (18 Dec 2026). Now each scene's search words are matched against what each picture shows: the
// owner's own description (Asset.about, Brand brain) or else the words in its file name (Magnific downloads and
// most uploads are named after what they show). No match → stock for those words, unless the brand turned stock off.
import type { Asset } from "../../shared/types.ts";

const STOP = new Set(
  "a an and the of in on at to for with from by or is are be this that it its as up out off into over under photo image picture pic img jpg jpeg png webp mp4 mov final copy new v1 v2 v3 edit edited isolated background top view close vector premium free stock concept"
    .split(" "),
);

const stem = (w: string) => w.replace(/(ies)$/, "y").replace(/(ing|ers|er|es|s)$/, "");

/** Meaningful words of a text or file name ("mg-H1-stressed-person-sits-front-laptop_482257.jpg" → stressed, person, sits, front, laptop). */
export function words(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .replace(/\.[a-z0-9]{2,4}$/, "")
        .split(/[^a-z\u0600-\u06ff]+/)
        .filter((w) => w.length > 2 && !STOP.has(w) && !/^[a-z]\d*$/.test(w))
        .map(stem)
        .filter((w) => w.length > 2),
    ),
  ];
}

export function assetWords(a: Pick<Asset, "originalName"> & { about?: string }): string[] {
  return words(`${a.about ?? ""} ${a.about ? "" : a.originalName}`);
}

/** How well a picture's words fit the search words: each shared word counts, a partial word ("lesson" / "lessons page") half. */
export function matchScore(query: string[], pic: string[]): number {
  let s = 0;
  for (const q of query) {
    if (pic.includes(q)) s += 1;
    else if (q.length >= 4 && pic.some((p) => p.length >= 4 && (p.startsWith(q) || q.startsWith(p)))) s += 0.5;
  }
  return s;
}

/** The best-fitting item for the query, preferring ones not used yet. Undefined unless it shares two words (one for a one-word query). */
export function bestMatch<T>(query: string, items: { item: T; words: string[]; key: string }[], used: Map<string, number>): T | undefined {
  const q = words(query);
  if (!q.length) return undefined;
  let best: { item: T; score: number; uses: number } | undefined;
  for (const it of items) {
    const score = matchScore(q, it.words);
    // one shared word is not a fit: "photo becomes a video" picked a 3D "video player" icon (18 Dec 2026)
    if (score < Math.min(2, q.length)) continue;
    const uses = used.get(it.key) ?? 0;
    // a fresh picture beats a better-scoring one already shown twice
    const rank = score - uses * 0.75;
    if (!best || rank > best.score - best.uses * 0.75) best = { item: it.item, score, uses };
  }
  if (!best) return undefined;
  return best.item;
}
