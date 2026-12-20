// Daily jobs per brand, run by the server on its own (no AI, no render PC): both make as-is image posts (photopost.ts).
//
// 1. Daily feed (FeedJob): items from a JSON API (e.g. a hadith list with a finished image per item) become drafts for
//    the next N days, one per day at the slot time. Each draft waits for the owner's approval; one that isn't approved
//    by its slot never posts ("skip" frees the item for later, "roll" moves the draft to the next free day). Items are
//    never repeated until the pool is used up, which is reported (exhaustedAt), not looped.
// 2. Recurring series (SeriesJob): a fixed image + caption per weekday, the same every week (normally one series; with
//    several, they alternate week by week), posted at
//    Fajr + offset (or a fixed time). The owner approves the whole set once in the dashboard (who/when stored); each
//    day's post is created already approved, and right before publishing it is checked byte-for-byte (image file hash,
//    caption) against what was approved. Any change to the set needs a new approval; enabled = false pauses it.
// Every created, skipped, rolled, held and published instance is logged as a post event.
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import sharp from "sharp";
import type { Express, Request } from "express";
import type { Asset, Brand, DailyJobs, FeedJob, LibraryItem, Post, RecurringSeries, SeriesItem, SeriesJob, Weekday } from "../../shared/types.ts";
import { HOSTED, UPLOADS_DIR, fileUrlFor, nowIso } from "./config.ts";
import * as db from "./db.ts";
import { createPhotoPost } from "./autopost-routes.ts";
import { composeCaption } from "./hashtags.ts";
import { downloadPublic, safeName } from "./fetch-asset.ts";
import {
  DEFAULT_FAJR_OFFSET, DEFAULT_FEED_TEMPLATE, DEFAULT_LEAD_DAYS, DEFAULT_SLOT, WEEKDAYS, addDays, atLocal, fajrFromResponse,
  fallbackFajr, feedDesire, feedHashtags, feedItemAsLibrary, feedList, localDate, missingFields, parseHm, pickNextItem, renderCaption, seriesContentHash,
  seriesIndexFor, sha256File, slotDates, weekdayOf,
} from "./dailyjobs-core.ts";
import { startJob } from "./core/jobs.ts";
import { normDesire } from "../../shared/desire.ts";
import { asBrandOwner } from "./core/user-settings.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const PENDING = new Set(["draft", "rendering", "ready", "changes_requested"]);

// ---------- settings ----------
export function feedOf(b: Brand): FeedJob {
  const f = b.dailyJobs?.feed;
  return {
    enabled: !!f?.enabled,
    sourceUrl: f?.sourceUrl,
    listKey: f?.listKey,
    idField: f?.idField || "id",
    imageField: f?.imageField || "postImage",
    captionTemplate: f?.captionTemplate || DEFAULT_FEED_TEMPLATE,
    hashtags: f?.hashtags ?? [],
    topicsField: f?.topicsField ?? "topics",
    ...(f?.desires ? { desires: f.desires } : {}),
    leadDays: Math.max(1, Math.min(30, Number(f?.leadDays) || DEFAULT_LEAD_DAYS)),
    slot: f?.slot && /^\d{1,2}:\d{2}$/.test(f.slot) ? f.slot : DEFAULT_SLOT,
    timezone: f?.timezone || db.timezone(),
    missed: f?.missed === "roll" ? "roll" : "skip",
    usedIds: f?.usedIds ?? [],
    exhaustedAt: f?.exhaustedAt,
    lastRunAt: f?.lastRunAt,
    lastError: f?.lastError,
  };
}
export function seriesOf(b: Brand): SeriesJob {
  const s = b.dailyJobs?.series;
  return {
    enabled: !!s?.enabled,
    series: s?.series ?? [],
    anchorDate: s?.anchorDate,
    weekStart: s?.weekStart && WEEKDAYS.includes(s.weekStart) ? s.weekStart : "sat",
    timezone: s?.timezone || db.timezone(),
    timing: {
      mode: s?.timing?.mode === "fixed" ? "fixed" : "fajr",
      offsetMin: Number.isFinite(Number(s?.timing?.offsetMin)) ? Math.max(-120, Math.min(240, Math.round(Number(s!.timing!.offsetMin)))) : DEFAULT_FAJR_OFFSET,
      prayerApiUrl: s?.timing?.prayerApiUrl,
      fixedTime: s?.timing?.fixedTime,
    },
    approval: s?.approval,
    knownFajr: s?.knownFajr ?? {},
    lastRunAt: s?.lastRunAt,
    lastError: s?.lastError,
  };
}
function saveJobs(brandId: string, fn: (j: DailyJobs) => void): Brand {
  const b = db.updateBrand(brandId, (x) => {
    x.dailyJobs = x.dailyJobs ?? {};
    fn(x.dailyJobs);
  });
  if (!b) throw httpErr(404, "Brand not found");
  return b;
}
const brandOr404 = (id: string) => {
  const b = db.getBrand(id);
  if (!b) throw httpErr(404, "Brand not found");
  return b;
};
const httpsUrl = (v: unknown, what: string) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return "";
  if (typeof v !== "string" || !/^https:\/\//i.test(v.trim())) throw httpErr(400, `${what} must be an https:// URL`);
  return v.trim();
};
const hm = (v: unknown, what: string) => {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(v.trim())) throw httpErr(400, `${what} must be HH:MM (24-hour)`);
  return v.trim();
};
const tzOk = (v: unknown) => {
  if (v === undefined || v === "") return undefined;
  try {
    new Intl.DateTimeFormat("en", { timeZone: String(v) });
    return String(v);
  } catch {
    throw httpErr(400, `Unknown timezone: ${v}`);
  }
};

/** desire → { topics, line }: unknown desires dropped, topics trimmed (max 30 each), line max 200 characters. */
function normFeedDesires(v: any): FeedJob["desires"] {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: NonNullable<FeedJob["desires"]> = {};
  for (const [k, x] of Object.entries(v)) {
    const d = normDesire(k);
    if (!d || d === "none" || !x || typeof x !== "object") continue;
    const topics = (Array.isArray((x as any).topics) ? (x as any).topics : []).map((t: unknown) => String(t).replace(/^#+/, "").trim()).filter(Boolean).slice(0, 30);
    const line = typeof (x as any).line === "string" ? (x as any).line.trim().slice(0, 200) : "";
    if (topics.length || line) out[d] = { topics, ...(line ? { line } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

export function setFeed(brandId: string, body: any): Brand {
  brandOr404(brandId);
  const src = httpsUrl(body?.sourceUrl, "sourceUrl");
  const slot = hm(body?.slot, "slot");
  const tz = tzOk(body?.timezone);
  return saveJobs(brandId, (j) => {
    const f = (j.feed = j.feed ?? { enabled: false });
    if (typeof body?.enabled === "boolean") f.enabled = body.enabled;
    if (src !== undefined) f.sourceUrl = src || undefined;
    for (const k of ["listKey", "idField", "imageField", "topicsField"] as const) if (typeof body?.[k] === "string") f[k] = body[k].trim();
    if (typeof body?.captionTemplate === "string") f.captionTemplate = body.captionTemplate.slice(0, 2200);
    if (Array.isArray(body?.hashtags)) f.hashtags = body.hashtags.map((h: unknown) => String(h).replace(/^#+/, "").trim()).filter(Boolean).slice(0, 5);
    if (body?.leadDays !== undefined) f.leadDays = Math.max(1, Math.min(30, Math.round(Number(body.leadDays) || DEFAULT_LEAD_DAYS)));
    if (slot) f.slot = slot;
    if (tz) f.timezone = tz;
    if (body?.missed === "skip" || body?.missed === "roll") f.missed = body.missed;
    if (body?.desires !== undefined) f.desires = normFeedDesires(body.desires);
  });
}

export function setSeriesSettings(brandId: string, body: any): Brand {
  brandOr404(brandId);
  const url = httpsUrl(body?.timing?.prayerApiUrl, "timing.prayerApiUrl");
  if (url && !url.includes("{date}")) throw httpErr(400, "timing.prayerApiUrl needs {date} where the YYYY-MM-DD date goes");
  const fixed = hm(body?.timing?.fixedTime, "timing.fixedTime");
  const tz = tzOk(body?.timezone);
  if (body?.anchorDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.anchorDate))) throw httpErr(400, "anchorDate must be YYYY-MM-DD");
  return saveJobs(brandId, (j) => {
    const s = (j.series = j.series ?? { enabled: false, series: [], timing: { mode: "fajr" } });
    s.timing = s.timing ?? { mode: "fajr" };
    if (typeof body?.enabled === "boolean") s.enabled = body.enabled; // the pause switch: never touches the approval
    if (body?.timing?.mode === "fajr" || body?.timing?.mode === "fixed") s.timing.mode = body.timing.mode;
    if (body?.timing?.offsetMin !== undefined) s.timing.offsetMin = Math.max(-120, Math.min(240, Math.round(Number(body.timing.offsetMin) || 0)));
    if (url !== undefined) s.timing.prayerApiUrl = url || undefined;
    if (fixed) s.timing.fixedTime = fixed;
    if (body?.anchorDate) s.anchorDate = String(body.anchorDate);
    if (WEEKDAYS.includes(body?.weekStart)) s.weekStart = body.weekStart;
    if (tz) s.timezone = tz;
  });
}

// ---------- media ----------
async function saveImageAsset(brandId: string, abs: string, originalName: string): Promise<Asset> {
  const m = await sharp(abs).metadata().catch(() => undefined);
  if (!m?.width || !m.format || !["jpeg", "png", "webp"].includes(m.format)) {
    fs.rmSync(abs, { force: true });
    throw new Error(`${originalName} isn't a JPEG, PNG or WebP image`);
  }
  const mime = m.format === "png" ? "image/png" : m.format === "webp" ? "image/webp" : "image/jpeg";
  return db.saveAsset({ id: nanoid(12), brandId, kind: "image", url: fileUrlFor(abs), path: abs, originalName, mime, size: fs.statSync(abs).size, createdAt: nowIso() });
}
async function downloadImage(brandId: string, url: string): Promise<Asset> {
  const dir = path.join(UPLOADS_DIR, brandId);
  fs.mkdirSync(dir, { recursive: true });
  const ext = (path.extname(new URL(url).pathname).toLowerCase().match(/^\.(jpe?g|png|webp)$/)?.[0] ?? ".jpg").replace(".jpeg", ".jpg");
  const dest = path.join(dir, `${nanoid(10)}${ext}`);
  const d = await downloadPublic(url, dest);
  return saveImageAsset(brandId, dest, safeName(d.fileName));
}

// ---------- 1. daily feed ----------
const feedPosts = (brandId: string) => db.listPosts({ brandId }).filter((p) => p.daily?.kind === "feed");

async function fetchJson(url: string): Promise<unknown> {
  if (!/^https:\/\//i.test(url)) throw new Error("source URL must be https");
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { Accept: "application/json", "User-Agent": "SocialMCPStudio/1.0" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
}

/** The brand's daily feed (e.g. its hadith API) as library items, for devotional reels about one real hadith. [] when no feed is set. */
export async function feedLibraryItems(brand: Brand): Promise<LibraryItem[]> {
  const f = feedOf(brand);
  if (!f.sourceUrl) return [];
  return feedList(await fetchJson(f.sourceUrl), f.listKey).flatMap((it) => feedItemAsLibrary(it, f.idField, f.topicsField) ?? []);
}

export interface FeedRun {
  created: { postId: string; date: string; itemId: string }[];
  exhausted: boolean;
  missingFields: string[];
  error?: string;
}

/** Top up drafts for the next leadDays days. Safe to run any time: a day that already has a feed post is left alone. */
export async function runFeed(brandId: string, now = new Date()): Promise<FeedRun> {
  const b = brandOr404(brandId);
  const f = feedOf(b);
  const out: FeedRun = { created: [], exhausted: false, missingFields: [] };
  if (!f.enabled || !f.sourceUrl) return out;
  try {
    const items = feedList(await fetchJson(f.sourceUrl), f.listKey);
    if (!items.length) throw new Error("the source returned no items");
    const taken = new Set(feedPosts(brandId).filter((p) => p.status !== "failed" || !p.error?.startsWith("Skipped")).map((p) => p.daily!.date));
    const used = new Set(f.usedIds);
    const pool = new Set(items.map((it) => String(it[f.idField!] ?? "")));
    if (f.exhaustedAt && [...pool].some((id) => id && !used.has(id))) saveJobs(brandId, (j) => void delete j.feed!.exhaustedAt); // new items arrived
    for (const slot of slotDates(now, f.slot!, f.leadDays!, f.timezone!)) {
      if (taken.has(slot.date)) continue;
      const item = pickNextItem(items, used, f.idField, f.imageField);
      if (!item) {
        out.exhausted = true;
        if (!feedOf(db.getBrand(brandId)!).exhaustedAt) {
          saveJobs(brandId, (j) => void (j.feed!.exhaustedAt = nowIso()));
          console.warn(`[daily-feed] ${b.name}: every item from the source has been used (${used.size}); no new drafts until it has new ones`);
        }
        break;
      }
      const id = String(item[f.idField!]);
      const asset = await downloadImage(brandId, String(item[f.imageField!]));
      const why = feedDesire(item, f.topicsField, f.desires);
      const caption = renderCaption(f.captionTemplate!, { ...item, desireLine: why?.line ?? "" });
      for (const k of missingFields(f.captionTemplate!, item)) if (k !== "desireLine" && !out.missingFields.includes(k)) out.missingFields.push(k);
      const p = await createPhotoPost(brandId, {
        mediaAssetIds: [asset.id],
        caption,
        hashtags: feedHashtags(item, f.hashtags, f.topicsField),
        scheduledAt: slot.at,
        title: `Daily ${slot.date}: ${String(item[f.idField!])}`,
      });
      db.updatePost(p.id, (x) => {
        x.daily = { kind: "feed", date: slot.date, itemId: id };
        if (why) x.desire = why.desire;
        if (why?.line) x.payoff = why.line;
      });
      db.logEvent({ postId: p.id, brandId, action: "daily_draft", detail: { date: slot.date, itemId: id, needsApproval: true }, actor: "system" });
      used.add(id);
      taken.add(slot.date);
      saveJobs(brandId, (j) => void (j.feed!.usedIds = [...(j.feed!.usedIds ?? []), id]));
      out.created.push({ postId: p.id, date: slot.date, itemId: id });
    }
    saveJobs(brandId, (j) => {
      j.feed!.lastRunAt = nowIso();
      delete j.feed!.lastError;
    });
  } catch (e: any) {
    out.error = String(e?.message ?? e);
    saveJobs(brandId, (j) => {
      j.feed!.lastRunAt = nowIso();
      j.feed!.lastError = out.error;
    });
    console.warn(`[daily-feed] ${b.name}: ${out.error}`);
  }
  return out;
}

/**
 * Feed drafts whose slot has passed without the owner's approval: never posted. "skip" marks the draft skipped and frees
 * its item for a later day; "roll" moves it to the first later day that has no feed post. Runs every scheduler tick.
 */
export function enforceFeedDeadlines(now = new Date()): { skipped: string[]; rolled: string[] } {
  const out = { skipped: [] as string[], rolled: [] as string[] };
  for (const p of db.listPosts().filter((x) => x.daily?.kind === "feed" && PENDING.has(x.status) && x.scheduledAt && Date.parse(x.scheduledAt) <= now.getTime())) {
    const b = db.getBrand(p.brandId);
    if (!b) continue;
    const f = feedOf(b);
    if (f.missed === "roll") {
      const taken = new Set(feedPosts(b.id).filter((x) => x.id !== p.id && !(x.status === "failed" && x.error?.startsWith("Skipped"))).map((x) => x.daily!.date));
      let date = localDate(now, f.timezone!);
      const slot = parseHm(f.slot, DEFAULT_SLOT);
      if (atLocal(date, slot, f.timezone!).getTime() <= now.getTime()) date = addDays(date, 1);
      while (taken.has(date)) date = addDays(date, 1);
      const at = atLocal(date, slot, f.timezone!).toISOString();
      db.updatePost(p.id, (x) => {
        x.scheduledAt = at;
        x.daily = { ...x.daily!, date };
      });
      db.logEvent({ postId: p.id, brandId: b.id, action: "daily_rolled", detail: { from: p.daily!.date, to: date, reason: "not approved by its slot" }, actor: "system" });
      out.rolled.push(p.id);
    } else {
      db.updatePost(p.id, (x) => {
        x.status = "failed";
        delete x.approvedPending;
        x.error = `Skipped: not approved before its slot (${p.daily!.date} ${f.slot})`;
      });
      if (p.daily!.itemId) saveJobs(b.id, (j) => void (j.feed!.usedIds = (j.feed!.usedIds ?? []).filter((id) => id !== p.daily!.itemId))); // back in the pool
      db.logEvent({ postId: p.id, brandId: b.id, action: "daily_skipped", detail: { date: p.daily!.date, itemId: p.daily!.itemId, reason: "not approved by its slot" }, actor: "system" });
      out.skipped.push(p.id);
    }
  }
  return out;
}

// ---------- 2. recurring series ----------
/** Add or replace one weekday's image + caption in a series. Changes the content, so the set needs a new approval. */
export async function setSeriesItem(brandId: string, body: any): Promise<Brand> {
  const b = brandOr404(brandId);
  const seriesId = String(body?.seriesId ?? "").trim().slice(0, 20);
  const weekday = String(body?.weekday ?? "").toLowerCase().slice(0, 3) as Weekday;
  if (!seriesId) throw httpErr(400, "seriesId is required (e.g. A or B)");
  if (!WEEKDAYS.includes(weekday)) throw httpErr(400, `weekday must be one of ${WEEKDAYS.join(", ")}`);
  const caption = typeof body?.caption === "string" ? body.caption.replace(/\r\n/g, "\n") : "";
  if (!caption.trim()) throw httpErr(400, "caption is required (the exact caption, hashtags included)");
  if (composeCaption(caption, []) !== caption)
    throw httpErr(400, "Studio would change this caption before posting (over 2,200 characters, more than 5 hashtags, a repeated hashtag or trailing spaces). Fix it so it posts exactly as written.");
  let asset: Asset | undefined;
  if (body?.assetId) {
    asset = db.getAsset(String(body.assetId));
    if (!asset || asset.brandId !== b.id || asset.kind !== "image") throw httpErr(400, "assetId must be an image in this brand's library");
  } else if (body?.url) {
    try {
      asset = await downloadImage(b.id, String(body.url));
    } catch (e: any) {
      throw httpErr(400, `Couldn't add the image: ${e?.message ?? e}`);
    }
  } else throw httpErr(400, "Give assetId (an image in the library) or url (a public https image)");
  const item: SeriesItem = { weekday, assetId: asset.id, url: asset.url, sha256: sha256File(fs.readFileSync(asset.path)), caption, ...(typeof body?.altText === "string" && body.altText.trim() ? { altText: body.altText.trim().slice(0, 1000) } : {}), ...(normDesire(body?.desire) ? { desire: normDesire(body.desire) } : {}) };
  return saveJobs(b.id, (j) => {
    const s = (j.series = j.series ?? { enabled: false, series: [], timing: { mode: "fajr" } });
    let set = s.series.find((x) => x.id === seriesId);
    if (!set) s.series.push((set = { id: seriesId, items: [] }));
    if (typeof body?.name === "string") set.name = body.name.slice(0, 60);
    set.items = [...set.items.filter((i) => i.weekday !== weekday), item];
    if (!s.anchorDate) s.anchorDate = localDate(new Date(), s.timezone || db.timezone());
  });
}

export function seriesNeedsApproval(s: SeriesJob): boolean {
  return !s.approval || s.approval.contentHash !== seriesContentHash(s.series);
}

/** The owner approves the whole set (every image and caption as it is now). */
export function approveSeries(brandId: string, by: string): Brand {
  const b = brandOr404(brandId);
  const s = seriesOf(b);
  if (!s.series.length || s.series.some((x) => !x.items.length)) throw httpErr(400, "Add the images and captions first");
  const hash = seriesContentHash(s.series);
  const out = saveJobs(brandId, (j) => void (j.series!.approval = { by, at: nowIso(), contentHash: hash }));
  db.logEvent({ brandId, action: "series_approved", detail: { by, contentHash: hash, series: s.series.map((x) => ({ id: x.id, days: x.items.map((i) => i.weekday) })) } });
  return out;
}

/** The series item for a date (alternating by week), if that weekday has one. */
export function seriesItemFor(s: SeriesJob, date: string): { set: RecurringSeries; item: SeriesItem } | undefined {
  if (!s.series.length) return undefined;
  const set = s.series[seriesIndexFor(date, s.anchorDate ?? date, s.series.length, s.weekStart)];
  const item = set.items.find((i) => i.weekday === weekdayOf(date));
  return item ? { set, item } : undefined;
}

/** Posting time for a date: Fajr (prayer API) + offset, with the fallbacks; or the fixed time. */
export async function seriesTimeFor(brandId: string, date: string): Promise<{ at: Date; source: "api" | "known" | "fixed"; note?: string } | undefined> {
  const s = seriesOf(brandOr404(brandId));
  const tz = s.timezone!;
  if (s.timing.mode === "fixed") return s.timing.fixedTime ? { at: atLocal(date, parseHm(s.timing.fixedTime, "06:00"), tz), source: "fixed" } : undefined;
  const offset = (s.timing.offsetMin ?? DEFAULT_FAJR_OFFSET) * 60_000;
  let note: string | undefined;
  if (s.timing.prayerApiUrl) {
    try {
      const fajr = fajrFromResponse(await fetchJson(s.timing.prayerApiUrl.replace("{date}", date)));
      if (!fajr) throw new Error("no fajr time in the response");
      saveJobs(brandId, (j) => {
        const k = { ...(j.series!.knownFajr ?? {}), [date]: fajr.toISOString() };
        j.series!.knownFajr = Object.fromEntries(Object.entries(k).sort().slice(-14));
      });
      return { at: new Date(fajr.getTime() + offset), source: "api" };
    } catch (e: any) {
      note = `prayer times API failed (${e?.message ?? e})`;
    }
  } else note = "no prayer times API set";
  const fb = fallbackFajr(date, s.knownFajr ?? {}, tz, s.timing.fixedTime);
  if (!fb) return undefined;
  console.warn(`[daily-series] ${date}: ${note}; using ${fb.source === "known" ? "the last known Fajr time" : "the fixed fallback time"}`);
  return { at: fb.source === "known" ? new Date(fb.at.getTime() + offset) : fb.at, source: fb.source, note };
}

/** Make today's and tomorrow's series posts (already approved) when the set is enabled and approved as it is. */
export async function runSeries(brandId: string, now = new Date()): Promise<{ created: { postId: string; date: string; seriesId: string; at: string }[]; held?: string }> {
  const b = brandOr404(brandId);
  const s = seriesOf(b);
  const out: { created: { postId: string; date: string; seriesId: string; at: string }[]; held?: string } = { created: [] };
  if (!s.enabled) return { ...out, held: "paused" };
  if (seriesNeedsApproval(s)) return { ...out, held: "the series changed or was never approved: approve it in the dashboard" };
  const have = new Set(db.listPosts({ brandId }).filter((p) => p.daily?.kind === "series").map((p) => p.daily!.date));
  const today = localDate(now, s.timezone!);
  for (const date of [today, addDays(today, 1)]) {
    if (have.has(date)) continue;
    const pick = seriesItemFor(s, date);
    if (!pick) continue;
    const when = await seriesTimeFor(brandId, date);
    if (!when) {
      saveJobs(brandId, (j) => void (j.series!.lastError = `${date}: no posting time (prayer API down and no fallback time set)`));
      continue;
    }
    if (when.at.getTime() <= now.getTime()) continue; // too late for today
    const a = db.getAsset(pick.item.assetId);
    if (!a || !fs.existsSync(a.path) || sha256File(fs.readFileSync(a.path)) !== pick.item.sha256) {
      saveJobs(brandId, (j) => void (j.series!.lastError = `${date}: the ${pick.set.id}/${pick.item.weekday} image is missing or changed; re-add it and approve again`));
      continue;
    }
    const p = await createPhotoPost(brandId, { mediaAssetIds: [a.id], caption: pick.item.caption, hashtags: [], ...(pick.item.altText ? { altText: pick.item.altText } : {}), scheduledAt: when.at.toISOString(), title: `Series ${pick.set.id} ${pick.item.weekday} ${date}` });
    if (p.status !== "ready") {
      saveJobs(brandId, (j) => void (j.series!.lastError = `${date}: ${p.error ?? "image could not be prepared"}`));
      continue;
    }
    db.updatePost(p.id, (x) => {
      x.daily = { kind: "series", date, seriesId: pick.set.id, weekday: pick.item.weekday, contentHash: s.approval!.contentHash };
      x.status = "approved"; // pre-approved: the owner approved this exact image + caption as part of the series
      if (pick.item.desire) x.desire = pick.item.desire;
    });
    db.logEvent({ postId: p.id, brandId, action: "series_instance", detail: { date, seriesId: pick.set.id, weekday: pick.item.weekday, at: when.at.toISOString(), timeSource: when.source, ...(when.note ? { note: when.note } : {}), approvedBy: s.approval!.by, approvedAt: s.approval!.at }, actor: "system" });
    out.created.push({ postId: p.id, date, seriesId: pick.set.id, at: when.at.toISOString() });
  }
  saveJobs(brandId, (j) => {
    j.series!.lastRunAt = nowIso();
    if (out.created.length) delete j.series!.lastError;
  });
  return out;
}

/** Right before publishing a series post: still enabled, still approved, and byte-identical to the approved item. */
export function verifySeriesPost(p: Post): { ok: true } | { ok: false; reason: string } {
  const b = db.getBrand(p.brandId);
  if (!b || !p.daily || p.daily.kind !== "series") return { ok: false, reason: "not a series post" };
  const s = seriesOf(b);
  if (!s.enabled) return { ok: false, reason: "the series is paused" };
  const hash = seriesContentHash(s.series);
  if (!s.approval || s.approval.contentHash !== hash || p.daily.contentHash !== hash) return { ok: false, reason: "the series changed since it was approved" };
  const set = s.series.find((x) => x.id === p.daily!.seriesId);
  const item = set?.items.find((i) => i.weekday === p.daily!.weekday);
  if (!item) return { ok: false, reason: "this day's item is no longer in the series" };
  if (p.caption !== item.caption || (p.hashtags?.length ?? 0) > 0) return { ok: false, reason: "the caption differs from the approved one" };
  const src = (p.spec as { kind?: string; sources?: { assetId: string }[] }).kind === "photo" ? (p.spec as any).sources : [];
  if (src.length !== 1 || src[0].assetId !== item.assetId) return { ok: false, reason: "the image differs from the approved one" };
  const a = db.getAsset(item.assetId);
  if (!a || !fs.existsSync(a.path) || sha256File(fs.readFileSync(a.path)) !== item.sha256) return { ok: false, reason: "the approved image file is missing or changed" };
  return { ok: true };
}

/** Hold a series post that failed the check: back to review, never published. */
export function holdSeriesPost(p: Post, reason: string) {
  db.updatePost(p.id, (x) => {
    x.status = "ready";
    x.error = `Held: ${reason}. Approve this post yourself, or fix and re-approve the series.`;
  });
  db.logEvent({ postId: p.id, brandId: p.brandId, action: "series_held", detail: { reason }, actor: "system" });
  console.warn(`[daily-series] held post ${p.id}: ${reason}`);
}

// ---------- status + worker ----------
export function dailyStatus(brandId: string, now = new Date()) {
  const b = brandOr404(brandId);
  const f = feedOf(b);
  const s = seriesOf(b);
  const posts = db.listPosts({ brandId }).filter((p) => p.daily);
  const today = localDate(now, s.timezone!);
  const nextDates = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  return {
    feed: {
      settings: f,
      queue: posts
        .filter((p) => p.daily!.kind === "feed" && Date.parse(p.scheduledAt ?? p.createdAt) >= now.getTime() - 86400000)
        .sort((a, c) => a.daily!.date.localeCompare(c.daily!.date))
        .map((p) => ({ postId: p.id, date: p.daily!.date, itemId: p.daily!.itemId, status: p.status, scheduledAt: p.scheduledAt, error: p.error })),
      usedCount: f.usedIds!.length,
    },
    series: {
      settings: { ...s, knownFajr: undefined },
      needsApproval: seriesNeedsApproval(s),
      upcoming: nextDates.map((d) => {
        const pick = seriesItemFor(s, d);
        const post = posts.find((p) => p.daily!.kind === "series" && p.daily!.date === d);
        return { date: d, weekday: weekdayOf(d), seriesId: pick?.set.id, hasItem: !!pick, postId: post?.id, status: post?.status, scheduledAt: post?.scheduledAt };
      }),
    },
  };
}

let busy = false;
/** Every 15 minutes: top up feed drafts and make the next series posts, for every brand that uses them. */
export async function dailyJobsTick(now = new Date()) {
  if (busy) return;
  busy = true;
  try {
    for (const b of db.listBrands()) {
      if (feedOf(b).enabled) await asBrandOwner(b.id, () => runFeed(b.id, now)).catch((e) => console.warn(`[daily-feed] ${b.id}: ${e?.message ?? e}`));
      if (seriesOf(b).enabled) await asBrandOwner(b.id, () => runSeries(b.id, now)).catch((e) => console.warn(`[daily-series] ${b.id}: ${e?.message ?? e}`));
    }
  } finally {
    busy = false;
  }
}
export function startDailyJobs() {
  startJob({ name: "daily-jobs", label: "Autopilot: daily feed drafts and series", everyMs: 15 * 60_000, firstMs: 20_000 }, () => db.outsideUser(() => dailyJobsTick()));
}

// ---------- routes ----------
export function registerDailyJobRoutes(app: Express) {
  const id = (req: Request) => String(req.params.id);
  app.get("/api/brands/:id/daily-jobs", (req, res) => res.json(dailyStatus(id(req))));
  app.patch("/api/brands/:id/daily-jobs/feed", (req, res) => {
    setFeed(id(req), req.body ?? {});
    res.json(dailyStatus(id(req)));
  });
  app.patch("/api/brands/:id/daily-jobs/series", (req, res) => {
    setSeriesSettings(id(req), req.body ?? {});
    res.json(dailyStatus(id(req)));
  });
  app.put("/api/brands/:id/daily-jobs/series/items", async (req, res) => {
    await setSeriesItem(id(req), req.body ?? {});
    res.json(dailyStatus(id(req)));
  });
  app.post("/api/brands/:id/daily-jobs/series/approve", (req, res) => {
    // only the owner, from the dashboard: an API or MCP token can't pre-approve posts
    const principal = (req as any).principal as string | undefined;
    if (HOSTED && principal !== "session") throw httpErr(403, "Approve the series yourself in the Studio dashboard");
    if (req.get("x-actor") !== "dashboard") throw httpErr(403, "Approve the series yourself in the Studio dashboard");
    const by = HOSTED ? ((req as any).user?.id ?? "owner") : "owner (local Studio)";
    approveSeries(id(req), String(by));
    res.json(dailyStatus(id(req)));
  });
  app.post("/api/brands/:id/daily-jobs/run", async (req, res) => {
    const b = brandOr404(id(req));
    const feed = feedOf(b).enabled ? await runFeed(b.id) : undefined;
    const series = seriesOf(b).enabled ? await runSeries(b.id) : undefined;
    res.json({ feed, series, status: dailyStatus(b.id) });
  });
}
