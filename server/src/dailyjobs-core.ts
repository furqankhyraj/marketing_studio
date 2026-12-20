// Pure logic for the daily jobs (dailyjobs.ts): caption templates, queue selection, slot dates, Fajr times and their
// fallback, weekly series alternation and the approval hash. No DB or network, so it's unit-testable.
import crypto from "node:crypto";
import type { LibraryItem, RecurringSeries, SeriesItem, Weekday } from "../../shared/types.ts";
import { tzParts, zonedTime } from "./schedule.ts";
import { DESIRES, type Desire, type PostDesire } from "../../shared/desire.ts";

export const WEEKDAYS: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]; // JS getUTCDay order
export const DEFAULT_LEAD_DAYS = 7;
export const DEFAULT_SLOT = "18:00";
export const DEFAULT_FAJR_OFFSET = 15;
export const IG_DAILY_PUBLISH_LIMIT = 50; // content_publishing_limit reference: quota_total "currently 50" per 24 h

/**
 * Caption for a feed item. Template text is kept as written; {{field}} takes the item's field and {{a|b}} the first
 * non-empty of several fields, so a template can prefer an English field the API doesn't have yet ({{speakerEn|speakerUr}})
 * and switch by itself once it does. A line whose placeholders are all empty is dropped. Nothing is ever made up.
 */
export const DEFAULT_FEED_TEMPLATE = "{{caption|textEn|text|title}}"; // generic; each brand sets its own template

const PLACEHOLDER = /\{\{\s*([\w.|\s]+?)\s*\}\}/g;

function fieldText(item: Record<string, unknown>, key: string): string {
  const v = key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), item);
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return String(v);
  return "";
}

export function renderCaption(template: string, item: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const line of template.split("\n")) {
    let had = 0;
    let filled = 0;
    const out = line.replace(PLACEHOLDER, (_m, expr: string) => {
      had++;
      const val = expr.split("|").map((k) => fieldText(item, k.trim())).find(Boolean) ?? "";
      if (val) filled++;
      return val;
    });
    if (had && !filled) continue; // e.g. no English reference yet: drop the line instead of printing an empty one
    lines.push(out.replace(/\s+$/, ""));
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Fields a template uses that this item doesn't have (to flag, e.g. no English reference in the API yet). */
export function missingFields(template: string, item: Record<string, unknown>): string[] {
  const out = new Set<string>();
  for (const m of template.matchAll(PLACEHOLDER)) for (const k of m[1].split("|").map((x) => x.trim())) if (!fieldText(item, k)) out.add(k);
  return [...out];
}

/**
 * The viewer desire of a feed item (understand the WHY): the first desire whose topics include one of the item's
 * topics, with the owner's line for it. undefined when no desires are set (the job works as before); "none" when
 * they are set but no topic matches.
 */
export function feedDesire(
  item: Record<string, unknown>,
  topicsField = "topics",
  desires?: Partial<Record<Desire, { topics: string[]; line?: string }>>,
): { desire: PostDesire; line?: string } | undefined {
  if (!desires || !Object.values(desires).some((d) => d?.topics?.length)) return undefined;
  const norm = (t: unknown) => String(t ?? "").toLowerCase().replace(/^#+/, "").trim();
  const topics = new Set((topicsField && Array.isArray(item[topicsField]) ? (item[topicsField] as unknown[]) : []).map(norm).filter(Boolean));
  for (const d of DESIRES) {
    const want = desires[d];
    if (want?.topics?.some((t) => topics.has(norm(t)))) return { desire: d, ...(want.line?.trim() ? { line: want.line.trim() } : {}) };
  }
  return { desire: "none" };
}

export function cleanTag(t: unknown): string {
  return String(t ?? "").replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
}

/** Fixed hashtags first, then the item's topics, deduped, at most 5 (Instagram's cap that the studio enforces). */
export function feedHashtags(item: Record<string, unknown>, fixed: string[] = [], topicsField = "topics"): string[] {
  const topics = topicsField && Array.isArray(item[topicsField]) ? (item[topicsField] as unknown[]) : [];
  const out: string[] = [];
  for (const t of [...fixed, ...topics].map(cleanTag)) if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  return out.slice(0, 5);
}

/** The list inside an API response: the named property, else the first array, else the response if it is one. */
export function feedList(json: unknown, listKey?: string): Record<string, unknown>[] {
  const pick = Array.isArray(json)
    ? json
    : json && typeof json === "object"
      ? listKey
        ? (json as Record<string, unknown>)[listKey]
        : Object.values(json as Record<string, unknown>).find(Array.isArray)
      : undefined;
  return Array.isArray(pick) ? pick.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
}

/**
 * A feed item (e.g. a hadith from the brand's own API) as a library item, so a devotional reel can be about it with its
 * exact text and reference. undefined when it has no text. Field names are the hadith API's (textAr/textUr/textEn,
 * speakerUr/En, referenceUr/En, topics); the id is prefixed "feed:" so it never clashes with the content library.
 */
export function feedItemAsLibrary(item: Record<string, unknown>, idField = "id", topicsField = "topics"): LibraryItem | undefined {
  const f = (k: string) => fieldText(item, k);
  const text = f("textAr") || f("textUr") || f("text") || f("textEn");
  const id = f(idField);
  if (!text || !id) return undefined;
  const reference = [f("referenceUr") || f("reference"), f("referenceEn")].filter(Boolean).join(" / ");
  return {
    id: `feed:${id}`,
    title: f("speakerEn") || f("speakerUr") || f("title") || "Hadith",
    ...(f("speakerUr") ? { titleUr: f("speakerUr") } : {}),
    text,
    ...(f("textUr") && f("textUr") !== text ? { translation: f("textUr") } : {}),
    ...(f("textEn") && f("textEn") !== text ? { translationEn: f("textEn") } : {}),
    ...(reference ? { reference } : {}),
    tags: (topicsField && Array.isArray(item[topicsField]) ? (item[topicsField] as unknown[]) : []).map((t) => String(t)).filter(Boolean),
  };
}

/** Next item in API order whose id hasn't been used and that has an image. undefined = the pool is used up. */
export function pickNextItem(items: Record<string, unknown>[], used: Iterable<string>, idField = "id", imageField = "postImage") {
  const seen = new Set([...used].map(String));
  return items.find((it) => {
    const id = fieldText(it, idField);
    return id && !seen.has(id) && /^https:\/\//i.test(fieldText(it, imageField));
  });
}

export function parseHm(s: string | undefined, fallback: string): { h: number; mi: number } {
  const m = String(s ?? "").match(/^(\d{1,2}):(\d{2})$/) ?? fallback.match(/^(\d{1,2}):(\d{2})$/)!;
  return { h: Math.min(23, +m[1]), mi: Math.min(59, +m[2]) };
}

/** YYYY-MM-DD of an instant in tz. */
// a date only changes on a quarter hour in any time zone, and formatting one is slow: asked for every lead on the Outreach page
const dates = new Map<string, string>();
export function localDate(at: Date, tz: string): string {
  const key = `${tz}|${Math.floor(at.getTime() / 900_000)}`;
  const known = dates.get(key);
  if (known) return known;
  const p = tzParts(at, tz);
  const date = `${p.y}-${String(p.mo).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
  if (dates.size > 20_000) dates.clear();
  dates.set(key, date);
  return date;
}
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}
export function atLocal(date: string, hm: { h: number; mi: number }, tz: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return zonedTime(y, m, d, hm.h, hm.mi, tz);
}

/** The next `lead` daily slots: today's if it is still ahead, then one per day. */
export function slotDates(now: Date, slot: string, lead: number, tz: string): { date: string; at: string }[] {
  const hm = parseHm(slot, DEFAULT_SLOT);
  let date = localDate(now, tz);
  if (atLocal(date, hm, tz).getTime() <= now.getTime()) date = addDays(date, 1);
  return Array.from({ length: Math.max(1, Math.min(60, lead)) }, (_, i) => {
    const d = addDays(date, i);
    return { date: d, at: atLocal(d, hm, tz).toISOString() };
  });
}

/** Which series runs in the week holding `date`: weeks start on weekStart; the anchor's week uses series[0]. */
export function seriesIndexFor(date: string, anchorDate: string, count: number, weekStart: Weekday = "sat"): number {
  if (count <= 1) return 0;
  const startOf = (d: string) => addDays(d, -((WEEKDAYS.indexOf(weekdayOf(d)) - WEEKDAYS.indexOf(weekStart) + 7) % 7));
  const days = (Date.parse(startOf(date)) - Date.parse(startOf(anchorDate))) / 86400000;
  const weeks = Math.round(days / 7);
  return ((weeks % count) + count) % count;
}

/** Fajr from the prayer API response: an ISO time in "fajr" (also accepts { data: { fajr } } or { timings: { Fajr } }). */
export function fajrFromResponse(json: any): Date | undefined {
  const v = json?.fajr ?? json?.data?.fajr ?? json?.timings?.Fajr ?? json?.data?.timings?.Fajr;
  if (typeof v !== "string" || !/\d{4}-\d{2}-\d{2}T/.test(v)) return undefined;
  const t = new Date(v);
  return isNaN(t.getTime()) ? undefined : t;
}

/**
 * When the prayer API is down: the nearest known Fajr within 3 days, moved to this date at the same local time (Fajr
 * shifts about a minute a day), else the fixed fallback time. Returns where the time came from, for the log.
 */
export function fallbackFajr(date: string, known: Record<string, string>, tz: string, fixedTime?: string): { at: Date; source: "known" | "fixed" } | undefined {
  for (const off of [-1, 1, -2, 2, -3, 3]) {
    const k = known[addDays(date, off)];
    if (!k) continue;
    const p = tzParts(new Date(k), tz);
    return { at: atLocal(date, { h: p.h, mi: p.mi }, tz), source: "known" };
  }
  if (fixedTime && /^\d{1,2}:\d{2}$/.test(fixedTime)) return { at: atLocal(date, parseHm(fixedTime, "05:30"), tz), source: "fixed" };
  return undefined;
}

/** Hash of everything the owner approves in a series set: images (by file hash), captions, alt text, order. */
export function seriesContentHash(series: RecurringSeries[]): string {
  const canon = series.map((s) => ({
    id: s.id,
    items: [...s.items]
      .sort((a, b) => WEEKDAYS.indexOf(a.weekday) - WEEKDAYS.indexOf(b.weekday))
      .map((i: SeriesItem) => ({ weekday: i.weekday, sha256: i.sha256, caption: i.caption, altText: i.altText ?? "" })),
  }));
  return crypto.createHash("sha256").update(JSON.stringify(canon)).digest("hex");
}

export function sha256File(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}
