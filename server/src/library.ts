// The brand's own verified content library (Brand brain → Content library URL), e.g. the Azkaar app's published azkaar
// at https://azkaar.org/api/azkaar. Studio never edits it: it reads the list, the owner picks an item on the Weekly
// plan page, and the reel is written around that item's exact text and reference (the writer may not change them).
// Any JSON API works when its items carry a title and a text; the Azkaar field names are read first.
import type { Brand, LibraryItem } from "../../shared/types.ts";

const TTL = 10 * 60_000;
const cache = new Map<string, { at: number; items: LibraryItem[] }>();

const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = (v: unknown) => (Array.isArray(v) ? v.map(s).filter(Boolean) : []);

/** Arabic letters only (no vowel marks, one form per letter), to tell whether two texts are the same. */
export const bareText = (t: string) => t.normalize("NFKC").replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[ةه]/g, "ہ").replace(/[^\p{L}]/gu, "");
/** Everything a reel shows and says, as bareText. */
export const shownText = (p: { hook?: string; caption?: string; spec?: unknown }) => {
  const sp = p.spec as { scenes?: any[]; templateInput?: { scenes?: any[] } } | undefined;
  return bareText([p.hook, p.caption, ...(sp?.templateInput?.scenes ?? sp?.scenes ?? []).flatMap((x) => [x?.headline, x?.subtext, x?.voiceoverText])].filter(Boolean).join(" "));
};
/** Short enough to be recited in a reel, and with a source to show. */
export const reelSized = (it: LibraryItem) => !!it.reference && it.text.trim().split(/\s+/).length <= 30;

/** One item from the API, Azkaar names first, then common ones. Undefined when it has no title or no text. */
export function toLibraryItem(x: any): LibraryItem | undefined {
  if (!x || typeof x !== "object") return undefined;
  const title = s(x.title) || s(x.name);
  const text = s(x.arabicText) || s(x.arabic) || s(x.text) || s(x.body);
  if (!title || !text) return undefined;
  // benefits come as plain lines or as { textAr, textUr, textEn, reference }: the one that is the text itself carries the
  // text's own source (Azkaar's "Keep ties with relatives" lost its al-Kafi reference this way, Dec 2026)
  const said = (Array.isArray(x.benefits) ? x.benefits : []).filter((b: any) => b && typeof b === "object");
  const own = said.find((b: any) => s(b.reference) && s(b.textAr) && bareText(b.textAr) === bareText(text));
  const more = said.find((b: any) => b !== own && (s(b.textUr) || s(b.textEn)));
  const virtue = more ? `${s(more.textUr) || s(more.textEn)}${s(more.reference) ? ` (${s(more.reference)})` : ""}` : "";
  const item: LibraryItem = {
    id: String(x.id ?? title),
    title,
    titleUr: s(x.titleUr) || undefined,
    text,
    translation: s(x.translationUr) || s(x.defaultTranslation) || s(x.translation) || undefined,
    translationEn: s(x.defaultTranslation) || undefined,
    reference: s(x.referenceSource) || s(x.reference) || s(x.source) || s(own?.reference) || undefined,
    virtue: s(x.virtue) || s(x.benefits) || virtue || undefined,
    tags: [...new Set([...arr(x.purposes), ...arr(x.kinds), ...arr(x.times), ...arr(x.tags), s(x.contentType)].filter(Boolean))],
  };
  for (const k of Object.keys(item) as (keyof LibraryItem)[]) if (item[k] === undefined) delete item[k];
  return item;
}

/** The first array in the response (Azkaar: `items`). */
function listOf(json: any): unknown[] {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.items)) return json.items;
  for (const v of Object.values(json ?? {})) if (Array.isArray(v) && v.length && typeof v[0] === "object") return v;
  return [];
}

export async function libraryItems(brand: Brand, fresh = false): Promise<LibraryItem[]> {
  const url = brand.libraryUrl;
  if (!url) return [];
  const hit = cache.get(url);
  if (hit && !fresh && Date.now() - hit.at < TTL) return hit.items;
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw Object.assign(new Error(`The content library answered ${res.status}`), { status: 502 });
  const items = listOf(await res.json()).map(toLibraryItem).filter((x): x is LibraryItem => !!x);
  cache.set(url, { at: Date.now(), items });
  return items;
}

/** Search by words in the title, meaning, tags or reference (all words must match). */
export function searchLibrary(items: LibraryItem[], q?: string, tag?: string): LibraryItem[] {
  const words = (q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((it) => {
    if (tag && !it.tags.includes(tag)) return false;
    const hay = [it.title, it.titleUr, it.translation, it.translationEn, it.reference, it.text, ...it.tags].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The writer's brief for a reel about this item: the text, meaning and reference are fixed. */
export function libraryBrief(it: LibraryItem): string {
  return [
    `This post is about "${it.titleUr || it.title}" from the brand's own verified library.`,
    `Show this text exactly as written (do not change, shorten or re-vocalise it): ${it.text.slice(0, 600)}`,
    it.translation ? `Its meaning: ${it.translation.slice(0, 400)}` : "",
    it.virtue ? `Its virtue: ${it.virtue.slice(0, 300)}` : "",
    it.reference ? `Reference (quote only this, never add another source or hadith): ${it.reference.slice(0, 300)}` : "Do not cite any source.",
  ].filter(Boolean).join("\n");
}

/** The reference line appended to the caption, so every post carries its source as the library states it. */
export function referenceLine(it: LibraryItem): string | undefined {
  return it.reference ? `حوالہ / Reference: ${it.reference}` : undefined;
}
