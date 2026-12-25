// Autopilot: keeps each enabled brand's next `leadDays` filled with posts. When the upcoming schedule has fewer
// posts than the weekly target, it plans new ones (rotating content pillars, formats and timely occasions,
// avoiding duplicate topics) into free best-time slots and queues their renders through the normal single render
// queue, a couple at a time. approval "manual" (default) → posts land in "Waiting for your yes";
// approval "auto" (explicit opt-in) → approved automatically and published at their time when autoPublish is on.
import { normalizeReelRecipe } from "../../shared/reel-recipe.ts";
import type { AutopilotDigest, AutopilotNewsPillar, AutopilotSettings, Brand, LibraryItem, Post, PostType } from "../../shared/types.ts";
import { DEFAULT_BEST_TIMES, nowIso } from "./config.ts";
import { getBrand, getSettings, listBrands, listPosts, updateBrand, updatePost } from "./db.ts";
import { ensureBrain, parseSlot } from "./brain.ts";
import { nextSlots, takenSlots } from "./schedule.ts";
import { planPosts } from "./planner.ts";
import { pickLibraryItem, recentDesires } from "./desire.ts";
import { bareText, libraryBrief, libraryItems, reelSized, referenceLine, shownText } from "./library.ts";
import { drawsStories } from "./drawn-story.ts";
import { feedLibraryItems } from "./dailyjobs.ts";

const HADITH_PILLAR = /hadith|hadees|hadis|حدیث/i;
import { nextDesire, normDesire, type Desire } from "../../shared/desire.ts";
import { scoutTopic, topicBrief, topicLeads, usedTopics, type TopicLead } from "./topic-scout.ts";
import { isDevotional } from "./reel-craft.ts";
import { listFormats, updateFormat, type TrendFormat } from "./formats.ts";
import { enqueueRender, queueState } from "./render.ts";
import { upcomingOccasions, type Occasion } from "./occasions.ts";
import { startJob } from "./core/jobs.ts";
import { asBrandOwner } from "./core/user-settings.ts";
import { limit } from "./core/limits.ts";

export const FORMATS = ["reel", "carousel", "image", "story"] as const;
type Format = (typeof FORMATS)[number];

export const AUTOPILOT_DEFAULTS: AutopilotSettings = {
  enabled: false,
  postsPerWeek: { reel: 3, carousel: 1, image: 2, story: 0 },
  approval: "manual",
  leadDays: 7,
  occasions: true,
  render: true,
};
const QUEUE_LOW_WATER = 2;       // only feed the render queue when it has fewer than this many waiting

export function autopilotOf(brand: Brand): AutopilotSettings {
  const a = brand.autopilot ?? ({} as Partial<AutopilotSettings>);
  return {
    ...AUTOPILOT_DEFAULTS,
    ...a,
    postsPerWeek: { ...AUTOPILOT_DEFAULTS.postsPerWeek, ...(a.postsPerWeek ?? {}) },
  };
}

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const clampInt = (v: unknown, min: number, max: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : d;
};

/** Validate + save a partial autopilot patch. approval "auto" needs acknowledgeAutoApprove: true. */
export function setAutopilot(brandId: string, patch: any): Brand {
  const brand = getBrand(brandId);
  if (!brand) throw httpErr(404, "Brand not found");
  const p = patch ?? {};
  if (p.approval !== undefined && p.approval !== "manual" && p.approval !== "auto") throw httpErr(400, 'approval must be "manual" or "auto"');
  if (p.approval === "auto" && autopilotOf(brand).approval !== "auto" && p.acknowledgeAutoApprove !== true)
    throw httpErr(400, 'approval "auto" publishes posts without your review. Send acknowledgeAutoApprove: true to confirm.');
  const cur = autopilotOf(brand);
  const next: AutopilotSettings = { ...cur };
  if (typeof p.enabled === "boolean") next.enabled = p.enabled;
  if (p.postsPerWeek && typeof p.postsPerWeek === "object") {
    for (const f of FORMATS) if (p.postsPerWeek[f] !== undefined) next.postsPerWeek[f] = clampInt(p.postsPerWeek[f], 0, limit("brands.maxPostsPerWeek"), cur.postsPerWeek[f]);
  }
  if (p.approval) next.approval = p.approval;
  if (p.leadDays !== undefined) next.leadDays = clampInt(p.leadDays, 1, 21, cur.leadDays);
  if (p.minPerDay !== undefined) next.minPerDay = clampInt(p.minPerDay, 0, 3, cur.minPerDay ?? 0);
  if (p.pillars !== undefined) next.pillars = Array.isArray(p.pillars) ? p.pillars.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 12) : undefined;
  if (p.pillarCaps !== undefined) next.pillarCaps = normCaps(p.pillarCaps);
  if (p.pillarDesires !== undefined) next.pillarDesires = normPillarDesires(p.pillarDesires);
  if (p.newsPillar !== undefined) next.newsPillar = normNewsPillar(p.newsPillar);
  if (typeof p.occasions === "boolean") next.occasions = p.occasions;
  if (typeof p.formatLab === "boolean") next.formatLab = p.formatLab;
  if (typeof p.topicScout === "boolean") next.topicScout = p.topicScout;
  if (typeof p.render === "boolean") next.render = p.render;
  const total = FORMATS.reduce((s, f) => s + next.postsPerWeek[f], 0);
  if (next.enabled && total === 0) throw httpErr(400, "Set at least one post per week before turning autopilot on");
  return updateBrand(brand.id, (b) => {
    b.autopilot = next;
  })!;
}

/** The pillar's name: the first line (more lines are a note for the writer). */
export const pillarName = (p: string) => p.split("\n")[0].trim();
const samePillar = (a?: string, b?: string) => !!a && !!b && pillarName(a).toLowerCase() === pillarName(b).toLowerCase();

function normCaps(v: any): Record<string, number> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) {
    const name = pillarName(String(k));
    if (name && n !== null && n !== "" && Number.isFinite(Number(n))) out[name] = clampInt(n, 0, 21, 1);
  }
  return Object.keys(out).length ? out : undefined;
}

/** pillar name → desire; unknown desires and "none" are dropped (a pillar with no desire takes the least-used one). */
function normPillarDesires(v: any): Record<string, Desire> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, Desire> = {};
  for (const [k, d] of Object.entries(v)) {
    const name = pillarName(String(k));
    const desire = normDesire(d);
    if (name && desire && desire !== "none") out[name] = desire;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The desire set for a pillar, if any (matched by name, any case). */
export function pillarDesireOf(ap: AutopilotSettings, pillar?: string): Desire | undefined {
  if (!pillar) return undefined;
  const map = ap.pillarDesires ?? {};
  const k = Object.keys(map).find((x) => samePillar(x, pillar));
  return k === undefined ? undefined : map[k];
}

function normNewsPillar(v: any): AutopilotNewsPillar | undefined {
  if (!v || typeof v !== "object") return undefined;
  const pillar = pillarName(String(v.pillar ?? ""));
  const query = String(v.query ?? "").trim().slice(0, 200);
  if (!pillar || !query) return undefined;
  const feeds = (Array.isArray(v.feeds) ? v.feeds : [])
    .map((f: any) => String(f).trim())
    .filter((f: string) => /^https:\/\/[^\s]+$/i.test(f))
    .slice(0, 10);
  return { pillar, query, days: clampInt(v.days, 1, 60, 14), ...(feeds.length ? { feeds } : {}) };
}

/** The cap for a pillar, if any (matched by name, any case). */
function capOf(ap: AutopilotSettings, pillar: string): number | undefined {
  const caps = ap.pillarCaps ?? {};
  const k = Object.keys(caps).find((x) => samePillar(x, pillar));
  return k === undefined ? undefined : caps[k];
}

// ---------------------------------------------------------------- time helpers

function tz() {
  return getSettings().timezone;
}
function dayKey(iso: string | number | Date, zone = tz()): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: zone });
}
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Monday (YYYY-MM-DD, brand time zone) of the week an instant falls in. */
export function weekKey(iso: string | number | Date, zone = tz()): string {
  const d = new Date(`${dayKey(iso, zone)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
const hhmm = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

/** One free slot on each thin day (a day with fewer posts than minPerDay), at the brand's own clock times first. */
export function thinDaySlots(brand: Brand, thinDays: string[], from: Date, until: Date): string[] {
  if (!thinDays.length) return [];
  const taken = new Set(takenSlots(brand.id));
  const best = brand.brain?.bestTimes?.length ? brand.brain.bestTimes : DEFAULT_BEST_TIMES;
  const clock = [...new Set([...best.map(parseSlot).filter(Boolean).map((s) => hhmm(s!.h, s!.m)), "19:00", "13:00", "21:00", "10:00"])];
  const cands = nextSlots(DOW.flatMap((d) => clock.map((c) => `${d} ${c}`)), 7 * clock.length * 4, from, taken).filter((t) => Date.parse(t) <= until.getTime());
  const out: string[] = [];
  for (const day of thinDays) {
    const i = cands.findIndex((t) => dayKey(t) === day);
    if (i >= 0) out.push(cands.splice(i, 1)[0]);
  }
  return out;
}

/**
 * `count` free slots in (from, until]: the brand's best times first; if they run out, the same clock times on
 * every day, then a few sensible extra times — always picking the least-busy day so posts spread out.
 */
export function autopilotSlots(brand: Brand, count: number, from: Date, until: Date, busy: string[] = []): string[] {
  if (count <= 0) return [];
  const end = until.getTime();
  const taken = new Set([...takenSlots(brand.id), ...busy]);
  const best = brand.brain?.bestTimes?.length ? brand.brain.bestTimes : DEFAULT_BEST_TIMES;
  const out = nextSlots(best, count, from, taken).filter((t) => Date.parse(t) <= end);
  if (out.length >= count) return out.slice(0, count);
  const clock = [...new Set(best.map(parseSlot).filter(Boolean).map((s) => hhmm(s!.h, s!.m)))];
  const extraClock = ["10:00", "13:00", "19:00", "21:00"].filter((c) => !clock.includes(c));
  const perDay = new Map<string, number>();
  for (const t of [...taken].filter((t) => Date.parse(t) > from.getTime() && Date.parse(t) <= end)) perDay.set(dayKey(t), (perDay.get(dayKey(t)) ?? 0) + 1);
  for (const t of out) perDay.set(dayKey(t), (perDay.get(dayKey(t)) ?? 0) + 1);
  for (const times of [clock, extraClock]) {
    const ext = DOW.flatMap((d) => times.map((c) => `${d} ${c}`));
    const cands = nextSlots(ext, 7 * times.length * 3, from, new Set([...taken, ...out])).filter((t) => Date.parse(t) <= end);
    while (out.length < count && cands.length) {
      // least busy day first, then earliest
      cands.sort((a, b) => (perDay.get(dayKey(a)) ?? 0) - (perDay.get(dayKey(b)) ?? 0) || Date.parse(a) - Date.parse(b));
      const t = cands.shift()!;
      out.push(t);
      perDay.set(dayKey(t), (perDay.get(dayKey(t)) ?? 0) + 1);
    }
    if (out.length >= count) break;
  }
  return out.sort((a, b) => Date.parse(a) - Date.parse(b)).slice(0, count);
}

// ---------------------------------------------------------------- planning

export interface AutopilotPlanItem {
  type: Format;
  slot: string;
  pillar?: string;
  occasion?: { name: string; date: string; angle?: string };
}

export interface AutopilotStatus {
  windowStart: string;
  windowEnd: string;
  targets: Record<Format, number>;
  scheduled: Record<Format, number>;
  deficit: Record<Format, number>;
  /** days in the window (YYYY-MM-DD, brand time zone) with fewer posts than minPerDay, once per missing post */
  thinDays: string[];
  occasions: Occasion[];
}

/** A render that failed only because the voice-over's daily quota ran out: it is retried, not replaced by a new post. */
export const voiceQuotaFailed = (p: Post) => p.status === "failed" && !!p.autopilot && /Voice-over failed:.*(daily limit|quota|429|rate limit)/i.test(p.error ?? "");
const ACTIVE_OR_POSTED = (p: Post) => p.status !== "failed" || voiceQuotaFailed(p);
const ACTIVE = (p: Post) => !["failed", "posted", "publishing"].includes(p.status) || voiceQuotaFailed(p);

/** Put quota-failed autopilot drafts back in line once an hour (the render queue takes them a couple at a time). */
export function requeueVoiceQuotaFailures(now = new Date(), everyMs = 3600_000): number {
  let n = 0;
  for (const p of listPosts({ status: "failed" })) {
    if (!voiceQuotaFailed(p) || !p.scheduledAt || Date.parse(p.scheduledAt) <= now.getTime()) continue;
    if (now.getTime() - Date.parse(p.updatedAt) < everyMs) continue;
    updatePost(p.id, (x) => {
      x.status = "draft";
      x.error = undefined;
    });
    n++;
  }
  return n;
}

export function autopilotStatus(brand: Brand, now = new Date(), override: Partial<AutopilotSettings> = {}): AutopilotStatus {
  const ap = { ...autopilotOf(brand), ...override };
  const until = new Date(now.getTime() + ap.leadDays * 86400000);
  const upcoming = listPosts({ brandId: brand.id }).filter((p) => p.scheduledAt && ACTIVE(p) && !p.twinOf && Date.parse(p.scheduledAt) > now.getTime() && Date.parse(p.scheduledAt) <= until.getTime());
  const targets = {} as Record<Format, number>;
  const scheduled = {} as Record<Format, number>;
  const deficit = {} as Record<Format, number>;
  for (const f of FORMATS) {
    targets[f] = Math.round((ap.postsPerWeek[f] * ap.leadDays) / 7);
    scheduled[f] = upcoming.filter((p) => p.type === f).length;
    deficit[f] = Math.max(0, targets[f] - scheduled[f]);
  }
  const thinDays: string[] = [];
  const min = ap.minPerDay ?? 0;
  if (min > 0) {
    const perDay = new Map<string, number>();
    for (const p of upcoming) perDay.set(dayKey(p.scheduledAt!), (perDay.get(dayKey(p.scheduledAt!)) ?? 0) + 1);
    const days = new Set<string>();
    // today counts only while a later hour is left to post in
    for (let t = now.getTime() + 3600_000; t <= until.getTime(); t += 3600_000) days.add(dayKey(t));
    for (const d of days) for (let k = perDay.get(d) ?? 0; k < min; k++) thinDays.push(d);
  }
  const brain = ensureBrain(brand);
  const occasions = ap.occasions === false ? [] : upcomingOccasions(brain, now, until, brand.website);
  return { windowStart: now.toISOString(), windowEnd: until.toISOString(), targets, scheduled, deficit, thinDays, occasions };
}

/** Interleave formats so a week reads reel, image, carousel, reel… instead of four reels in a row. */
function interleave(deficit: Record<Format, number>): Format[] {
  const left = { ...deficit };
  const total = FORMATS.reduce((s, f) => s + left[f], 0);
  const out: Format[] = [];
  const done: Record<string, number> = {};
  while (out.length < total) {
    let bestF: Format | undefined;
    let bestScore = -1;
    for (const f of FORMATS) {
      if (left[f] <= 0) continue;
      const score = left[f] / (deficit[f] || 1) - (out[out.length - 1] === f ? 0.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestF = f;
      }
    }
    if (!bestF) break;
    out.push(bestF);
    left[bestF]--;
    done[bestF] = (done[bestF] ?? 0) + 1;
  }
  return out;
}

export function planAutopilot(brand: Brand, now = new Date(), override: Partial<AutopilotSettings> = {}, maxPosts = limit("brands.maxPostsPerRun")): { items: AutopilotPlanItem[]; status: AutopilotStatus; pillarCursor: number } {
  const ap = { ...autopilotOf(brand), ...override };
  const status = autopilotStatus(brand, now, override);
  let formats = interleave(status.deficit);
  // no empty days: thin days get their slots first; the weekly targets fill the rest. If the targets don't cover every
  // thin day, the extra posts are the brand's main format (only ever on a thin day)
  const until = new Date(status.windowEnd);
  const thin = thinDaySlots(brand, status.thinDays, now, until).slice(0, maxPosts);
  const rest = autopilotSlots(brand, Math.min(maxPosts, formats.length) - thin.length, now, until, thin);
  const slots = [...thin, ...rest].sort((a, b) => Date.parse(a) - Date.parse(b));
  const main = [...FORMATS].sort((a, b) => ap.postsPerWeek[b] - ap.postsPerWeek[a])[0];
  while (formats.length < slots.length) formats.push(main);
  formats = formats.slice(0, slots.length);
  const items: AutopilotPlanItem[] = formats.map((type, i) => ({ type, slot: slots[i] }));
  // occasions: one post per not-yet-covered occasion, in a slot inside its lead window (prefer an image post)
  const covered = new Set([...(listPosts({ brandId: brand.id }).map((p) => p.occasion).filter(Boolean) as string[]), ...(brand.skippedOccasions ?? [])]);
  for (const o of status.occasions) {
    if (covered.has(o.name)) continue;
    const endOfDay = Date.parse(`${o.date}T23:59:59Z`);
    const startWin = Date.parse(`${o.date}T00:00:00Z`) - (o.leadDays ?? 3) * 86400000;
    const fits = items.filter((it) => !it.occasion && it.type !== "story" && Date.parse(it.slot) >= startWin && Date.parse(it.slot) <= endOfDay);
    const it = fits.filter((x) => x.type === "image").pop() ?? fits.pop();
    if (it) it.occasion = { name: o.name, date: o.date, angle: o.angle };
  }
  // pillars rotate across the remaining items
  const brain = ensureBrain(brand);
  const pillars = (ap.pillars?.length ? ap.pillars : brain.contentPillars ?? []).filter(Boolean);
  let cursor = ap.pillarCursor ?? 0;
  // a capped pillar (e.g. course marketing: 1 a week) is skipped once its week is full, counting posts already made
  const used = new Map<string, number>(); // `${pillar}|${week}` → posts
  const key = (p: string, slot: string) => `${pillarName(p).toLowerCase()}|${weekKey(slot)}`;
  if (ap.pillarCaps) for (const p of listPosts({ brandId: brand.id })) {
    const at = p.scheduledAt ?? p.createdAt;
    if (p.pillar && at && ACTIVE_OR_POSTED(p)) used.set(key(p.pillar, at), (used.get(key(p.pillar, at)) ?? 0) + 1);
  }
  const fits = (p: string, slot: string) => {
    const cap = capOf(ap, p);
    return cap === undefined || (used.get(key(p, slot)) ?? 0) < cap;
  };
  if (pillars.length) for (const it of items) {
    if (it.occasion) continue;
    for (let k = 0; k < pillars.length; k++) {
      const p = pillars[(cursor + k) % pillars.length];
      if (!fits(p, it.slot)) continue;
      it.pillar = p;
      used.set(key(p, it.slot), (used.get(key(p, it.slot)) ?? 0) + 1);
      cursor += k + 1;
      break;
    }
  }
  return { items, status, pillarCursor: cursor };
}

// ---------------------------------------------------------------- run

export interface AutopilotRunResult {
  brandId: string;
  created: Post[];
  plan: AutopilotPlanItem[];
  status: AutopilotStatus;
  summary: string;
  dryRun: boolean;
}

const COUNT_KEY: Record<Format, "reels" | "carousels" | "images" | "stories"> = { reel: "reels", carousel: "carousels", image: "images", story: "stories" };
const label = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Feed autopilot drafts into the render queue, a couple at a time (renders stay staggered). */
export function feedRenderQueue(): number {
  const q = queueState();
  let room = Math.max(0, QUEUE_LOW_WATER - q.queued.length - (q.running ? 0 : 0));
  if (room <= 0) return 0;
  const now = Date.now();
  const drafts = listPosts({ status: "draft" })
    .filter((p) => p.autopilot && !p.drawing && p.scheduledAt && Date.parse(p.scheduledAt) > now)
    .filter((p) => {
      const b = getBrand(p.brandId);
      return b && autopilotOf(b).enabled && autopilotOf(b).render !== false;
    })
    .sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!));
  let n = 0;
  for (const p of drafts) {
    if (room-- <= 0) break;
    const auto = autopilotOf(getBrand(p.brandId)!).approval === "auto";
    enqueueRender(p.id, "autopilot");
    if (auto) updatePost(p.id, (x) => void (x.approvedPending = true));
    n++;
  }
  return n;
}

export async function runAutopilot(
  brandId: string,
  opts: { now?: Date; dryRun?: boolean; render?: boolean; leadDays?: number; force?: boolean; maxPosts?: number } = {},
): Promise<AutopilotRunResult> {
  const brand = getBrand(brandId);
  if (!brand) throw httpErr(404, "Brand not found");
  const ap = autopilotOf(brand);
  const now = opts.now ?? new Date();
  const override: Partial<AutopilotSettings> = opts.leadDays ? { leadDays: clampInt(opts.leadDays, 1, 21, ap.leadDays) } : {};
  const { items, status, pillarCursor } = planAutopilot(brand, now, override, opts.maxPosts ?? limit("brands.maxPostsPerRun"));
  if (opts.dryRun) {
    return { brandId, created: [], plan: items, status, dryRun: true, summary: items.length ? `Would make ${items.length} post(s)` : "Schedule is full — nothing to make" };
  }
  if (!ap.enabled && !opts.force) throw httpErr(409, "Autopilot is off for this brand");
  const created: Post[] = [];
  const recent = listPosts({ brandId }).slice(-80);
  const avoid = [...recent.map((p) => p.title), ...recent.map((p) => p.hook)].filter(Boolean);
  const errors: string[] = [];
  const usedFormats = new Set<string>();
  const usedNews = new Set(listPosts({ brandId }).flatMap((p) => (p.newsSource ? [p.newsSource.url, normT(p.newsSource.title)] : [])));
  // topic scout: each post starts from a real lead, not the writer's guess (owner, Dec 2026: "content ka masla hai")
  const brain = ensureBrain(brand);
  const scout = ap.topicScout ?? !isDevotional(brand, brain);
  let leads: TopicLead[] | undefined;
  const used = usedTopics(listPosts({ brandId }), now.getTime());
  const takenLeads: string[] = listPosts({ brandId }).flatMap((p) => (p.topic ? [p.topic.text] : []));
  // understand the WHY (owner, 20 Dec 2026): each post speaks to one viewer desire, the pillar's or the least used lately
  const desires = recentDesires(listPosts({ brandId }));
  // devotional brands with a verified library: every non-occasion post carries one real item (text + reference), never an invented one
  const devotional = isDevotional(brand, brain);
  let library: LibraryItem[] | undefined;
  const recipe = normalizeReelRecipe(brand.reelRecipe);
  // a drawn story never repeats a text a reel of the brand already showed (also the reels made by hand, which carry no item id)
  const shown = listPosts({ brandId }).filter((p) => p.type === "reel" && p.status !== "failed").map(shownText);
  const alreadyShown = (x: LibraryItem) => shown.some((t) => t.includes(bareText(x.text)));
  let hadith: LibraryItem[] | undefined;
  const usedItems = new Set(listPosts({ brandId }).filter((p) => p.libraryItemId && Date.parse(p.createdAt) > now.getTime() - 30 * 86400000).map((p) => p.libraryItemId!));
  for (const it of items) {
    try {
      const desire = pillarDesireOf(ap, it.pillar) ?? nextDesire(desires, undefined, desires.length);
      desires.unshift(desire);
      // the scout goes first (its web scan finds this week's launches; the news index matched finance stories like
      // "Ramp raises $3bn" for "new AI tool"); the news pillar's story is the fallback
      let topic: Awaited<ReturnType<typeof scoutTopic>>;
      if (scout && !it.occasion && !SALES_PILLAR.test(it.pillar?.split("\n")[0] ?? "")) {
        leads ??= await topicLeads(brand, brain, now).catch(() => []);
        topic = await scoutTopic(brand, brain, it.pillar, leads, used, takenLeads);
        if (topic) used.push(topic.picked.topic), takenLeads.push(topic.picked.lead.text);
      }
      const news = !topic && ap.newsPillar && it.pillar && samePillar(it.pillar, ap.newsPillar.pillar) ? await freshStory(ap.newsPillar, usedNews, now) : undefined;
      if (news) usedNews.add(news.url).add(normT(news.title));
      let item: LibraryItem | undefined;
      const drawnReel = devotional && drawsStories(recipe, it.type);
      // a hadith pillar takes its hadith from the brand's daily feed API (owner, 21 Dec 2026); other pillars from the content library
      const hadithPillar = HADITH_PILLAR.test(it.pillar ?? "") && !!brand.dailyJobs?.feed?.sourceUrl;
      if (devotional && !it.occasion && (hadithPillar || brand.libraryUrl)) {
        const pool = hadithPillar ? (hadith ??= await feedLibraryItems(brand).catch(() => [])) : (library ??= await libraryItems(brand).catch(() => []));
        item = pickLibraryItem(drawnReel ? pool.filter((x) => reelSized(x) && !alreadyShown(x)) : pool, desire, usedItems);
        if (!item) throw new Error(`the brand's ${hadithPillar ? "hadith feed" : "library"} has no unused item to make this post about (devotional posts never invent a text)`);
        usedItems.add(item.id);
      }
      const counts = { reels: 0, carousels: 0, images: 0, stories: 0, [COUNT_KEY[it.type]]: 1 };
      // a drawn story brings its own shape: Format lab's feed trends ("Comment-keyword opener") gave Azkaar a promise it had no reply for
      // each other reel is built on a trending format nobody used yet (Format lab research used to sit unread, Dec 2026)
      const format = it.type === "reel" && !drawnReel && ap.formatLab !== false ? nextFormat(brandId, usedFormats) : undefined;
      if (format) usedFormats.add(format.id);
      const [p] = await planPosts(brand, {
        ...counts,
        slots: [it.slot],
        render: false,
        pillar: [item ? libraryBrief(item) : "", topic ? topicBrief(it.pillar, topic.picked, topic.research) : it.pillar].filter(Boolean).join("\n"),
        occasion: it.occasion,
        news,
        format,
        desire,
        item,
        avoidTitles: avoid,
        extra: { autopilot: true, ...(item ? { libraryItemId: item.id } : {}), ...(it.pillar ? { pillar: it.pillar } : {}), ...(it.occasion ? { occasion: it.occasion.name } : {}), ...(news ? { newsSource: { title: news.title, url: news.url } } : {}) },
      });
      const ref = item ? referenceLine(item) : undefined;
      if (p && ref && !p.caption.includes(ref)) updatePost(p.id, (x) => void (x.caption = `${x.caption.trim()}\n\n${ref}`));
      if (p) {
        created.push(p);
        avoid.push(p.title, p.hook);
        if (topic) {
          const lead = topic.picked.lead;
          updatePost(p.id, (x) => {
            x.topic = { text: topic.picked.topic, source: lead.source, ...(lead.url ? { url: lead.url } : {}) };
            if (topic.research) x.research = topic.research;
          });
          // a reel about a tool shows the tool itself: its site's pictures and demo clips, not stock (Dec 2026)
          if (p.type === "reel" && normalizeReelRecipe(brand.reelRecipe).toolScreens !== false)
            await (await import("./tool-screens.ts")).addToolScreens(p.id).catch((e) => console.warn(`[tool-screens] ${p.id}: ${e?.message ?? e}`));
        }
        if (format) {
          updateFormat(format.id, { usedIn: p.id });
          updatePost(p.id, (x) => void (x.trendFormat = { id: format.id, name: format.name }));
        }
      }
    } catch (e: any) {
      errors.push(`${it.type}: ${e?.message ?? e}`);
    }
  }
  const wantRender = opts.render ?? ap.render !== false;
  if (wantRender) feedRenderQueue();
  const byType: Record<string, number> = {};
  for (const p of created) byType[p.type] = (byType[p.type] ?? 0) + 1;
  const what = Object.entries(byType).map(([t, n]) => label(n, t)).join(", ");
  const summary = created.length
    ? `Made ${what} for the next ${override.leadDays ?? ap.leadDays} days${ap.approval === "auto" ? " (auto-approved)" : " — waiting for your yes"}${errors.length ? `; ${errors.length} failed` : ""}`
    : errors.length
      ? `Failed: ${errors.join("; ").slice(0, 300)}`
      : "Schedule is full — nothing to make";
  updateBrand(brandId, (b) => {
    b.autopilot = { ...autopilotOf(b), pillarCursor, lastRunAt: nowIso(), lastResult: summary };
  });
  if (created.length) console.log(`[autopilot] ${brand.name}: ${summary}`);
  return { brandId, created: created.map((p) => listPosts({ brandId }).find((x) => x.id === p.id) ?? p), plan: items, status, summary, dryRun: false };
}

/** The next Format lab format for a reel: ones the owner saved first, then new ones; "ready" (Studio can play it) before
 *  "needs-build"; oldest first. Used and rejected formats never come back. */
export function nextFormat(brandId: string, skip: Set<string> = new Set()): TrendFormat | undefined {
  const rank = (f: TrendFormat) => (f.status === "saved" ? 0 : 2) + (f.fit === "ready" ? 0 : 1);
  return listFormats(brandId)
    .filter((f) => (f.status === "saved" || f.status === "new") && !f.usedIn?.length && !skip.has(f.id))
    .sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt))[0];
}

/** Course / offer pillars are about the brand's own product: no outside topic. */
const SALES_PILLAR = /\b(course|enrol\w*|admission|offer|sale|discount|shop|buy|order)\b|کورس|داخلہ/i;

const normT = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The best fresh story for a news pillar that no earlier post used (undefined → the post is a normal pillar post). */
export async function freshStory(np: AutopilotNewsPillar, used: Set<string>, now = new Date()): Promise<NewsStory | undefined> {
  try {
    const { search } = await import("./web/news.ts");
    const hits = search(np.query, { days: np.days ?? 14, limit: 15, now: now.getTime(), cover: 0.34 });
    const h = hits.find((x) => !used.has(x.url) && !used.has(normT(x.title)));
    return h ? { title: h.title, url: h.url, at: h.at, snippet: h.snippet, host: h.host } : undefined;
  } catch (e: any) {
    console.warn(`[autopilot] news pillar: ${e?.message ?? e}`);
    return undefined;
  }
}
export interface NewsStory { title: string; url: string; at: string; snippet: string; host: string }

// ---------------------------------------------------------------- worker

let busy = false;
export async function autopilotTick(now = new Date()) {
  if ((await import("./cloud-config.ts")).workerMode()) return; // a render PC plans nothing: the hosted Studio does
  if (busy) return;
  busy = true;
  try {
    for (const b of listBrands()) {
      const ap = autopilotOf(b);
      if (!ap.enabled) continue;
      try {
        const st = autopilotStatus(b, now);
        const missing = Math.max(FORMATS.reduce((s, f) => s + st.deficit[f], 0), st.thinDays.length);
        if (missing > 0) await asBrandOwner(b.id, () => runAutopilot(b.id, { now }));
      } catch (e: any) {
        console.warn(`[autopilot] ${b.name}: ${e?.message ?? e}`);
      }
    }
    requeueVoiceQuotaFailures(now);
    feedRenderQueue();
  } finally {
    busy = false;
  }
}

/** Started from workers.ts. Disable with AUTOPILOT=0; interval via AUTOPILOT_INTERVAL_MS (default 10 min). */
export function startAutopilot() {
  if (/^(0|false|off|no)$/i.test(process.env.AUTOPILOT ?? "")) return;
  // the feeds each brand's news pillar asked for are collected with the rest of the news
  void import("./web/news.ts").then((m) => m.moreSources.push(() => listBrands().flatMap((b) => autopilotOf(b).newsPillar?.feeds ?? [])));
  const every = Math.max(30_000, Number(process.env.AUTOPILOT_INTERVAL_MS) || 10 * 60_000);
  startJob({ name: "autopilot", label: "Autopilot: plan posts", everyMs: every, firstMs: 90_000, skipsOnRenderPc: true }, autopilotTick);
  // keep the render queue fed between planning runs (staggered renders); a failure here is kept on the list, not logged
  startJob({ name: "render-feeder", label: "Rendering: feed the render queue", everyMs: 60_000, logTag: "render-feeder" }, () => feedRenderQueue());
}

// ---------------------------------------------------------------- digest

export function autopilotDigest(brandId?: string, now = new Date()): AutopilotDigest {
  const zone = tz();
  const today = dayKey(now, zone);
  const in7 = now.getTime() + 7 * 86400000;
  const brands = listBrands().filter((b) => !brandId || b.id === brandId);
  return {
    generatedAt: now.toISOString(),
    brands: brands.map((b) => {
      const ap = autopilotOf(b);
      const posts = listPosts({ brandId: b.id });
      const brain = ensureBrain(b);
      const upcoming = posts.filter((p) => p.scheduledAt && ACTIVE(p) && Date.parse(p.scheduledAt) > now.getTime() && Date.parse(p.scheduledAt) <= in7);
      return {
        brandId: b.id,
        brandName: b.name,
        enabled: ap.enabled,
        approval: ap.approval,
        lastRunAt: ap.lastRunAt,
        lastResult: ap.lastResult,
        target: FORMATS.reduce((s, f) => s + ap.postsPerWeek[f], 0),
        scheduledNext7: upcoming.length,
        madeToday: posts
          .filter((p) => p.autopilot && dayKey(p.createdAt, zone) === today)
          .map((p) => ({ id: p.id, title: p.title, type: p.type, status: p.status })),
        waiting: posts
          .filter((p) => p.status === "ready")
          .sort((a, c) => Date.parse(a.scheduledAt ?? a.createdAt) - Date.parse(c.scheduledAt ?? c.createdAt))
          .map((p) => ({ id: p.id, title: p.title, type: p.type, scheduledAt: p.scheduledAt, autopilot: !!p.autopilot })),
        scheduled: posts
          .filter((p) => p.status === "approved" && p.scheduledAt && Date.parse(p.scheduledAt) > now.getTime())
          .sort((a, c) => Date.parse(a.scheduledAt!) - Date.parse(c.scheduledAt!))
          .slice(0, 12)
          .map((p) => ({ id: p.id, title: p.title, type: p.type, scheduledAt: p.scheduledAt!, status: p.status })),
        upcomingOccasions: (ap.occasions === false ? [] : upcomingOccasions(brain, now, new Date(now.getTime() + 30 * 86400000), b.website)).map((o) => ({ name: o.name, date: o.date })),
      };
    }),
  };
}

export type { Format as AutopilotFormat };
export const formatOfType = (t: PostType): Format | undefined => (FORMATS as readonly string[]).includes(t) ? (t as Format) : undefined;
