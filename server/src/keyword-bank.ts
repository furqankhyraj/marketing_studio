// Keyword bank: once a week per brand, the words people really type and what is trending in the brand's country, so the
// post writer can put real search phrases in captions, titles and hashtags. No AI run, no key, a few small requests:
//  - YouTube search suggestions (Google's autocomplete, ds=yt) for the brand's content pillars and keywords, in its
//    country (gl) and language (hl). Returns ["seed", ["suggestion", ...]].
//  - Google Trends "Trending now" RSS for the country (https://trends.google.com/trending/rss?geo=PK): today's rising
//    searches. Used only when a post is about the same thing.
// TikTok Creative Center's trending hashtags don't cover Pakistan (27 markets, checked 2026-12-15), so they aren't read.
// All requests go through politeGet (robots.txt, one request at a time per site). Runs on the hosted Studio only.
import { nanoid } from "nanoid";
import type { Brand } from "../../shared/types.ts";
import { nowIso } from "./config.ts";
import * as db from "./db.ts";
import { politeGet } from "./web/read.ts";
import { listReports, saveReport } from "./trends.ts";
import { workerMode } from "./cloud-config.ts";
import { brandLanguage } from "./language.ts";
import { normTag } from "./hashtags.ts";

const WEEK = 7 * 86400_000;
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

export interface KeywordBankSettings {
  enabled: boolean; // default on
  country: string; // ISO-2, e.g. "PK"
  seeds: string[]; // extra search starts from the owner (the brand's pillars and keywords are always used)
}
export interface KeywordBank {
  id: string;
  createdAt: string;
  country: string;
  searches: { seed: string; phrases: string[]; error?: string }[];
  trending: { title: string; traffic?: string }[];
  notes: string[];
}

// ---------- settings ----------
/** Country from the brand's timezone when the owner hasn't set one (Asia/Karachi → PK). */
const TZ_COUNTRY: Record<string, string> = { "Asia/Karachi": "PK", "Asia/Dubai": "AE", "Asia/Riyadh": "SA", "Europe/London": "GB", "Asia/Kolkata": "IN", "Europe/Warsaw": "PL", "Europe/Berlin": "DE", "Europe/Amsterdam": "NL" };
export function bankSettings(b: Brand): KeywordBankSettings {
  const s = (b as Brand & { keywordBank?: Partial<KeywordBankSettings> }).keywordBank;
  const tz = (b as Brand & { timezone?: string }).timezone || db.timezone();
  const lang = brandLanguage(b);
  const country = s?.country && /^[A-Z]{2}$/.test(s.country) ? s.country : TZ_COUNTRY[tz] ?? (lang === "ur" || lang === "ur-roman" ? "PK" : "US");
  return { enabled: s?.enabled !== false, country, seeds: Array.isArray(s?.seeds) ? s.seeds : [] };
}
export function setBankSettings(brandId: string, body: any): Brand {
  if (body?.country !== undefined && !/^[A-Za-z]{2}$/.test(String(body.country))) throw httpErr(400, "country must be a 2-letter code, e.g. PK");
  const b = db.updateBrand(brandId, (x) => {
    const s = bankSettings(x);
    if (typeof body?.enabled === "boolean") s.enabled = body.enabled;
    if (body?.country !== undefined) s.country = String(body.country).toUpperCase();
    if (Array.isArray(body?.seeds)) s.seeds = [...new Set(body.seeds.map((t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean))].slice(0, 10) as string[];
    (x as Brand & { keywordBank?: KeywordBankSettings }).keywordBank = s;
  });
  if (!b) throw httpErr(404, "Brand not found");
  return b;
}

// ---------- pure helpers ----------
/** "nazarKiDua" / "nazar_ki_dua" → "nazar ki dua", "aivideo" → "ai video"; Urdu stays as it is. */
export const humanize = (k: string) => String(k ?? "").replace(/^#+/, "").replace(/^ai(?=[a-z]{3,}$)/i, "ai ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-&/,.:;|+]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();

/** Up to 6 search starts: the owner's seeds, then content pillars, then brand keywords. */
export function seedsFor(b: Brand, extra: string[] = []): string[] {
  const brain = b.brain;
  const out: string[] = [];
  for (const s of [...extra, ...(brain?.contentPillars ?? []), ...(brain?.keywords ?? [])].map(humanize)) {
    const words = s.split(" ").filter(Boolean);
    if (!s || words.length > 5 || s.length < 3 || out.includes(s)) continue;
    out.push(words.slice(0, 4).join(" "));
    if (out.length >= 6) break;
  }
  return out;
}

/** Another Roman Urdu spelling of the same word ("azkar"/"azkaar", "ziarat"/"ziyarat"): 1 letter off, 2 for long words. */
function near(a: string, b: string): boolean {
  if (b.length < 5 || Math.abs(a.length - b.length) > 2) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= (b.length >= 8 ? 2 : 1);
}

/**
 * Google autocomplete JSON: ["seed", ["a", "b", ...], ...] → ["a", "b"] (lowercased, deduped, ≤ 10). With a seed, a
 * suggestion must keep the seed's first word as a word, or another spelling of it ("shia" drops "shikadai", "duas" keeps
 * "dua song" but drops "duasol injection", "azkaar" keeps "azkar subha"), and one about a past year ("islamic calendar 2002") is dropped.
 */
export function parseSuggest(body: string, seed = "", year = new Date().getFullYear()): string[] {
  try {
    const j = JSON.parse(body);
    const list = Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
    const first = humanize(seed).split(" ")[0] ?? "";
    const stem = first.length > 3 ? first.replace(/s$/, "") : first;
    const keeps = (p: string) => {
      if ((p.match(/\b(19|20)\d{2}\b/g) ?? []).some((y) => Number(y) < year)) return false;
      return !stem || p.split(" ").some((w) => w === first || w === stem || near(w, first));
    };
    return [...new Set(list.map((s: unknown) => String(Array.isArray(s) ? s[0] : s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().toLowerCase()).filter((s: string) => s.length >= 3 && s.length <= 80 && keeps(s)))].slice(0, 10) as string[];
  } catch {
    return [];
  }
}

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
/** Google Trends "Trending now" RSS → [{title, traffic}] (≤ 20). */
export function parseTrendsRss(xml: string): { title: string; traffic?: string }[] {
  const out: { title: string; traffic?: string }[] = [];
  for (const m of String(xml ?? "").matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const title = decode(m[1].match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
    const traffic = decode(m[1].match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/)?.[1] ?? "");
    if (title && !out.some((o) => o.title.toLowerCase() === title.toLowerCase())) out.push({ title: title.slice(0, 100), ...(traffic ? { traffic } : {}) });
    if (out.length >= 20) break;
  }
  return out;
}

/** Tag form of a search phrase: "nazar ki dua" → "nazarkidua" ("" when too long or not a word). */
export const phraseTag = (p: string) => {
  const t = normTag(p.replace(/\s+/g, ""));
  return t.length >= 4 && t.length <= 30 && !/^\d+$/.test(t) ? t : "";
};

/** What the post writer gets: every phrase people search (≤ 30) and today's trending searches (≤ 10). */
export function bankForPrompt(bank: KeywordBank | undefined): { searchPhrases: string[]; trendingNow: string[]; note: string } | undefined {
  if (!bank) return undefined;
  const phrases = [...new Set(bank.searches.flatMap((s) => s.phrases))].slice(0, 30);
  const trending = bank.trending.map((t) => t.title).slice(0, 10);
  if (!phrases.length && !trending.length) return undefined;
  return { searchPhrases: phrases, trendingNow: trending, note: `What people in ${bank.country} type into YouTube search for this brand's topics, and today's trending searches there. Use a phrase as seo.keyword, in the caption or as a hashtag only when it is about this post. Trending searches are usually about something else: ignore them unless the post is truly about one.` };
}

// ---------- run ----------
export const latestBank = (brandId: string) => listReports<KeywordBank>(brandId, "keyword-bank", 1)[0];

export async function runKeywordBank(brandId: string): Promise<KeywordBank> {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const s = bankSettings(b);
  const lang = brandLanguage(b);
  const notes: string[] = [];
  const searches: KeywordBank["searches"] = [];
  const seeds = seedsFor(b, s.seeds);
  if (!seeds.length) notes.push("No content pillars or keywords in Brand brain yet: add some so Studio knows what to look up.");
  for (const seed of seeds) {
    const hl = /[؀-ۿ]/.test(seed) ? (lang === "ar" ? "ar" : "ur") : "en";
    const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&ie=utf-8&oe=utf-8&hl=${hl}&gl=${s.country}&q=${encodeURIComponent(seed)}`;
    try {
      const r = await politeGet(url, { patient: true, maxBytes: 64 * 1024, maxWaitMs: 60_000 });
      searches.push({ seed, phrases: parseSuggest(r.body, seed) });
    } catch (e: any) {
      searches.push({ seed, phrases: [], error: String(e?.message ?? e).slice(0, 200) });
    }
  }
  let trending: KeywordBank["trending"] = [];
  try {
    const r = await politeGet(`https://trends.google.com/trending/rss?geo=${s.country}`, { patient: true, maxBytes: 512 * 1024, maxWaitMs: 60_000 });
    trending = parseTrendsRss(r.body);
  } catch (e: any) {
    notes.push(`Trending searches weren't read: ${String(e?.message ?? e).slice(0, 200)}`);
  }
  if (searches.length && searches.every((x) => x.error)) notes.push(`Search suggestions weren't read: ${searches[0].error}`);
  const bank: KeywordBank = { id: nanoid(12), createdAt: nowIso(), country: s.country, searches, trending, notes };
  saveReport(brandId, "keyword-bank", bank);
  return bank;
}

let busy = false;
/** Weekly, one brand per tick (the hosted Studio shares 2 CPU cores): the brand whose bank is oldest goes next. */
export async function keywordBankTick(now = Date.now()) {
  if (busy || workerMode()) return;
  busy = true;
  try {
    for (const b of db.listBrands()) {
      if (!bankSettings(b).enabled || !b.brain) continue;
      const last = latestBank(b.id);
      if (last && now - Date.parse(last.createdAt) < WEEK) continue;
      await runKeywordBank(b.id).catch((e) => console.warn(`[keyword-bank] ${b.id}: ${e?.message ?? e}`));
      break;
    }
  } finally {
    busy = false;
  }
}
