// Read-only Meta Ads queries, mapped to compact JSON (shared/types.ts "Meta Ads"). Pure functions over a
// MetaGraph, so tests run them against a fake transport.
import type {
  MetaAd, MetaAdAccount, MetaAdCreative, MetaAdSet, MetaCampaign, MetaLevel, MetaPerformance, MetaPerformanceRow,
} from "../../../shared/types.ts";
import { MetaApiError, type MetaGraph } from "./graph.ts";

// ---------------------------------------------------------------- money + ids
/** Currencies Meta bills in whole units (offset 1); every other currency uses offset 100 (cents/paisa). */
const ZERO_DECIMAL = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);
export const currencyOffset = (currency: string) => (ZERO_DECIMAL.has(currency.toUpperCase()) ? 1 : 100);
/** Budgets / amount_spent / spend_cap come in minor units → major units. */
export const fromMinor = (v: unknown, currency: string): number | undefined => {
  const n = Number(v);
  return v === undefined || v === null || v === "" || !Number.isFinite(n) ? undefined : n / currencyOffset(currency);
};
export const toMinor = (major: number, currency: string): number => Math.round(major * currencyOffset(currency));
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Accepts "act_123", "123" → "act_123". */
export function normalizeAccountId(id: string | undefined): string | undefined {
  const s = String(id ?? "").trim();
  const m = s.match(/^(?:act_)?(\d{5,20})$/);
  return m ? `act_${m[1]}` : undefined;
}
const assertId = (id: string, what: string) => {
  if (!/^\d{1,25}$/.test(id)) throw new MetaApiError("invalid_param", `${what} id must be numeric, got "${id.slice(0, 40)}"`);
  return id;
};

const ACCOUNT_STATUS: Record<number, string> = {
  1: "ACTIVE", 2: "DISABLED", 3: "UNSETTLED", 7: "PENDING_RISK_REVIEW", 8: "PENDING_SETTLEMENT", 9: "IN_GRACE_PERIOD",
  100: "PENDING_CLOSURE", 101: "CLOSED", 201: "ANY_ACTIVE", 202: "ANY_CLOSED",
};

// ---------------------------------------------------------------- accounts
const ACCOUNT_FIELDS = "account_id,name,currency,timezone_name,account_status,amount_spent,spend_cap,business{name}";
export function mapAccount(a: any): MetaAdAccount {
  const currency = String(a.currency ?? "USD");
  return {
    id: `act_${a.account_id ?? String(a.id ?? "").replace(/^act_/, "")}`,
    name: String(a.name ?? ""),
    currency,
    timezone: a.timezone_name ?? undefined,
    status: ACCOUNT_STATUS[Number(a.account_status)] ?? String(a.account_status ?? "UNKNOWN"),
    amountSpent: fromMinor(a.amount_spent, currency),
    spendCap: fromMinor(a.spend_cap, currency) || undefined,
    business: a.business?.name ?? undefined,
  };
}
export async function listAdAccounts(g: MetaGraph): Promise<MetaAdAccount[]> {
  const rows = await g.list(["me", "adaccounts"], { fields: ACCOUNT_FIELDS }, 200);
  return rows.map(mapAccount);
}
const accountCache = new Map<string, { at: number; account: MetaAdAccount }>();
export async function getAdAccount(g: MetaGraph, accountId: string): Promise<MetaAdAccount> {
  const id = normalizeAccountId(accountId);
  if (!id) throw new MetaApiError("invalid_param", `Ad account id must look like act_1234567890, got "${String(accountId).slice(0, 40)}"`);
  const c = accountCache.get(id);
  if (c && Date.now() - c.at < 10 * 60_000) return c.account;
  const account = mapAccount(await g.get([id], { fields: ACCOUNT_FIELDS }));
  accountCache.set(id, { at: Date.now(), account });
  return account;
}
export const clearAccountCache = () => accountCache.clear();

// ---------------------------------------------------------------- performance (insights)
export const DATE_PRESETS = [
  "today", "yesterday", "this_week_mon_today", "last_week_mon_sun", "last_3d", "last_7d", "last_14d", "last_28d", "last_30d",
  "last_90d", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "maximum",
] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

/** First action type present wins, so the same purchase is never counted twice (omni_ already includes pixel + app). */
const PURCHASE_TYPES = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase", "onsite_web_purchase"];
const ATC_TYPES = ["omni_add_to_cart", "add_to_cart", "offsite_conversion.fb_pixel_add_to_cart", "onsite_web_add_to_cart"];
function pickAction(list: any[] | undefined, types: string[]): number {
  if (!Array.isArray(list)) return 0;
  for (const t of types) {
    const hit = list.find((a) => a?.action_type === t);
    if (hit) return num(hit.value);
  }
  return 0;
}

const INSIGHT_FIELDS = [
  "account_currency", "spend", "impressions", "reach", "frequency", "ctr", "cpc", "cpm", "inline_link_clicks",
  "actions", "action_values", "purchase_roas",
];
const LEVEL_FIELDS: Record<MetaLevel, string[]> = {
  account: ["account_id", "account_name"],
  campaign: ["campaign_id", "campaign_name"],
  adset: ["campaign_name", "adset_id", "adset_name"],
  ad: ["campaign_name", "adset_name", "ad_id", "ad_name"],
};

export function mapInsight(r: any, level: MetaLevel): MetaPerformanceRow {
  const spend = num(r.spend);
  const purchaseValue = pickAction(r.action_values, PURCHASE_TYPES);
  const metaRoas = pickAction(r.purchase_roas, PURCHASE_TYPES);
  const id = level === "account" ? r.account_id && `act_${r.account_id}` : r[`${level}_id`];
  const name = level === "account" ? r.account_name : r[`${level}_name`];
  return {
    level,
    id: id ?? undefined,
    name: name ?? undefined,
    campaignName: level === "adset" || level === "ad" ? r.campaign_name : undefined,
    adsetName: level === "ad" ? r.adset_name : undefined,
    dateStart: String(r.date_start ?? ""),
    dateStop: String(r.date_stop ?? ""),
    spend: round(spend),
    impressions: num(r.impressions),
    reach: num(r.reach),
    frequency: round(num(r.frequency)),
    ctr: round(num(r.ctr)),
    cpc: round(num(r.cpc)),
    cpm: round(num(r.cpm)),
    linkClicks: num(r.inline_link_clicks),
    addToCart: pickAction(r.actions, ATC_TYPES),
    purchases: pickAction(r.actions, PURCHASE_TYPES),
    purchaseValue: round(purchaseValue),
    roas: round(metaRoas || (spend > 0 ? purchaseValue / spend : 0)),
  };
}

/** Sums rows; ratios (CTR, CPC, CPM, frequency, ROAS) are recomputed from the sums, never averaged. */
export function totalsOf(rows: MetaPerformanceRow[]): MetaPerformance["totals"] {
  const s = (k: keyof MetaPerformanceRow) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const spend = s("spend"), impressions = s("impressions"), reach = s("reach"), purchaseValue = s("purchaseValue");
  // CTR needs all clicks: recover them from each row's ctr × impressions.
  const clicks = rows.reduce((a, r) => a + (r.ctr / 100) * r.impressions, 0);
  return {
    dateStart: rows.map((r) => r.dateStart).sort()[0] ?? "",
    dateStop: rows.map((r) => r.dateStop).sort().at(-1) ?? "",
    spend: round(spend),
    impressions,
    reach, // note: reach across rows can double-count people; for exact account reach use level "account"
    frequency: reach > 0 ? round(impressions / reach) : 0,
    ctr: impressions > 0 ? round((clicks / impressions) * 100) : 0,
    cpc: clicks > 0 ? round(spend / clicks) : 0,
    cpm: impressions > 0 ? round((spend / impressions) * 1000) : 0,
    linkClicks: s("linkClicks"),
    addToCart: s("addToCart"),
    purchases: s("purchases"),
    purchaseValue: round(purchaseValue),
    roas: spend > 0 ? round(purchaseValue / spend) : 0,
  };
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export interface PerformanceQuery {
  level?: MetaLevel;
  datePreset?: string;
  since?: string;
  until?: string;
  /** Only rows for these ids (campaign/adset/ad, matching the level or a parent). */
  filterIds?: string[];
  limit?: number;
}
export async function getPerformance(g: MetaGraph, accountId: string, q: PerformanceQuery = {}): Promise<MetaPerformance> {
  const account = await getAdAccount(g, accountId);
  const level: MetaLevel = q.level ?? "account";
  if (!LEVEL_FIELDS[level]) throw new MetaApiError("invalid_param", `level must be account, campaign, adset or ad`);
  const params: Record<string, unknown> = { level, fields: [...LEVEL_FIELDS[level], ...INSIGHT_FIELDS].join(",") };
  let range: MetaPerformance["range"];
  if (q.since || q.until) {
    if (!q.since || !q.until || !ISO_DAY.test(q.since) || !ISO_DAY.test(q.until)) throw new MetaApiError("invalid_param", "since and until must both be YYYY-MM-DD");
    if (q.since > q.until) throw new MetaApiError("invalid_param", "since must be on or before until");
    params.time_range = { since: q.since, until: q.until };
    range = { since: q.since, until: q.until };
  } else {
    const preset = q.datePreset ?? "last_7d";
    if (!(DATE_PRESETS as readonly string[]).includes(preset)) throw new MetaApiError("invalid_param", `datePreset must be one of ${DATE_PRESETS.join(", ")}`);
    params.date_preset = preset;
    range = { datePreset: preset };
  }
  if (q.filterIds?.length) {
    const field = level === "account" ? "campaign.id" : `${level}.id`;
    params.filtering = [{ field, operator: "IN", value: q.filterIds.map((x) => assertId(x, level)) }];
  }
  const raw = await g.list([account.id, "insights"], params, Math.min(1000, q.limit ?? 500));
  const rows = raw.map((r) => mapInsight(r, level)).sort((a, b) => b.spend - a.spend);
  return { accountId: account.id, currency: String(raw[0]?.account_currency ?? account.currency), level, range, totals: totalsOf(rows), rows };
}

// ---------------------------------------------------------------- structure
const STATUS_FILTER = new Set(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED", "IN_PROCESS", "WITH_ISSUES", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO"]);
function statusParams(statuses?: string[]) {
  const list = (statuses ?? []).map((s) => s.toUpperCase()).filter((s) => STATUS_FILTER.has(s));
  return list.length ? { effective_status: list } : {};
}

export async function listCampaigns(g: MetaGraph, accountId: string, opts: { statuses?: string[]; limit?: number } = {}): Promise<MetaCampaign[]> {
  const account = await getAdAccount(g, accountId);
  const rows = await g.list([account.id, "campaigns"], { fields: "id,name,status,effective_status,objective,daily_budget,lifetime_budget,bid_strategy,start_time,stop_time", ...statusParams(opts.statuses) }, opts.limit ?? 200);
  return rows.map((c: any) => ({
    id: String(c.id),
    name: String(c.name ?? ""),
    status: String(c.status ?? ""),
    effectiveStatus: String(c.effective_status ?? ""),
    objective: c.objective ?? undefined,
    dailyBudget: fromMinor(c.daily_budget, account.currency),
    lifetimeBudget: fromMinor(c.lifetime_budget, account.currency),
    bidStrategy: c.bid_strategy ?? undefined,
    startTime: c.start_time ?? undefined,
    stopTime: c.stop_time ?? undefined,
  }));
}

const GENDER: Record<number, string> = { 1: "men", 2: "women" };
export function targetingSummary(t: any): string | undefined {
  if (!t || typeof t !== "object") return undefined;
  const bits: string[] = [];
  const geo = t.geo_locations ?? {};
  const places: string[] = [];
  for (const c of geo.countries ?? []) places.push(String(c));
  for (const r of geo.regions ?? []) places.push(String(r.name ?? r.key));
  for (const c of geo.cities ?? []) places.push(`${c.name ?? c.key}${c.radius ? ` +${c.radius}${c.distance_unit === "mile" ? "mi" : "km"}` : ""}`);
  for (const p of geo.custom_locations ?? []) places.push(`${p.name ?? `${p.latitude},${p.longitude}`}${p.radius ? ` +${p.radius}${p.distance_unit === "mile" ? "mi" : "km"}` : ""}`);
  if (places.length) bits.push(places.slice(0, 6).join(", ") + (places.length > 6 ? ` +${places.length - 6} more` : ""));
  if (t.age_min || t.age_max) bits.push(`${t.age_min ?? 18}–${t.age_max ?? 65}${t.age_max >= 65 ? "+" : ""}`);
  bits.push(Array.isArray(t.genders) && t.genders.length ? t.genders.map((x: number) => GENDER[x] ?? x).join(" + ") : "all genders");
  const interests = [...(t.interests ?? []), ...((t.flexible_spec ?? []).flatMap((f: any) => f.interests ?? []))].map((i: any) => i.name).filter(Boolean);
  if (interests.length) bits.push(`interests: ${interests.slice(0, 5).join(", ")}${interests.length > 5 ? "…" : ""}`);
  if (t.custom_audiences?.length) bits.push(`${t.custom_audiences.length} custom audience(s)`);
  const adv = t.targeting_automation?.advantage_audience;
  if (adv !== undefined) bits.push(`Advantage+ audience ${Number(adv) === 1 ? "on" : "off"}`);
  if (Array.isArray(t.publisher_platforms) && t.publisher_platforms.length) bits.push(`placements: ${t.publisher_platforms.join(", ")}`);
  else bits.push("Advantage+ placements");
  return bits.join(" · ");
}

export async function listAdSets(g: MetaGraph, accountId: string, opts: { campaignId?: string; statuses?: string[]; limit?: number } = {}): Promise<MetaAdSet[]> {
  const account = await getAdAccount(g, accountId);
  const parent = opts.campaignId ? [assertId(opts.campaignId, "campaign"), "adsets"] : [account.id, "adsets"];
  const rows = await g.list(parent, { fields: "id,name,campaign_id,status,effective_status,optimization_goal,billing_event,daily_budget,lifetime_budget,bid_amount,start_time,end_time,targeting", ...statusParams(opts.statuses) }, opts.limit ?? 300);
  return rows.map((s: any) => ({
    id: String(s.id),
    name: String(s.name ?? ""),
    campaignId: String(s.campaign_id ?? ""),
    status: String(s.status ?? ""),
    effectiveStatus: String(s.effective_status ?? ""),
    optimizationGoal: s.optimization_goal ?? undefined,
    billingEvent: s.billing_event ?? undefined,
    dailyBudget: fromMinor(s.daily_budget, account.currency),
    lifetimeBudget: fromMinor(s.lifetime_budget, account.currency),
    bidAmount: fromMinor(s.bid_amount, account.currency),
    startTime: s.start_time ?? undefined,
    endTime: s.end_time ?? undefined,
    targetingSummary: targetingSummary(s.targeting),
  }));
}

export async function listAds(g: MetaGraph, accountId: string, opts: { adsetId?: string; campaignId?: string; statuses?: string[]; limit?: number } = {}): Promise<MetaAd[]> {
  const account = await getAdAccount(g, accountId);
  const parent = opts.adsetId ? [assertId(opts.adsetId, "ad set"), "ads"] : opts.campaignId ? [assertId(opts.campaignId, "campaign"), "ads"] : [account.id, "ads"];
  const rows = await g.list(parent, { fields: "id,name,adset_id,campaign_id,status,effective_status,creative{id}", ...statusParams(opts.statuses) }, opts.limit ?? 300);
  return rows.map((a: any) => ({
    id: String(a.id),
    name: String(a.name ?? ""),
    adsetId: String(a.adset_id ?? ""),
    campaignId: String(a.campaign_id ?? ""),
    status: String(a.status ?? ""),
    effectiveStatus: String(a.effective_status ?? ""),
    creativeId: a.creative?.id ?? undefined,
  }));
}

// ---------------------------------------------------------------- creatives
const CREATIVE_FIELDS = "id,name,body,title,image_url,image_hash,thumbnail_url,video_id,call_to_action_type,instagram_permalink_url,object_story_spec,asset_feed_spec";
export function mapCreative(adId: string, c: any): MetaAdCreative & { imageHashes: string[] } {
  const oss = c?.object_story_spec ?? {};
  const link = oss.link_data ?? {};
  const video = oss.video_data ?? {};
  const feed = c?.asset_feed_spec ?? {};
  const hashes = new Set<string>();
  const images = new Set<string>();
  const videoIds = new Set<string>();
  const add = (set: Set<string>, v: unknown) => {
    if (typeof v === "string" && v) set.add(v);
  };
  add(images, c?.image_url);
  add(images, link.picture);
  add(images, video.image_url);
  add(hashes, c?.image_hash);
  add(hashes, link.image_hash);
  for (const ch of link.child_attachments ?? []) {
    add(images, ch.picture);
    add(hashes, ch.image_hash);
    add(videoIds, ch.video_id);
  }
  for (const im of feed.images ?? []) {
    add(hashes, im.hash);
    add(images, im.url);
  }
  add(videoIds, c?.video_id);
  add(videoIds, video.video_id);
  for (const v of feed.videos ?? []) add(videoIds, v.video_id);
  const bodies = (feed.bodies ?? []).map((b: any) => b.text).filter(Boolean);
  const titles = (feed.titles ?? []).map((b: any) => b.text).filter(Boolean);
  return {
    adId,
    creativeId: c?.id ?? undefined,
    name: c?.name ?? undefined,
    primaryText: c?.body ?? link.message ?? video.message ?? bodies[0],
    headline: c?.title ?? link.name ?? video.title ?? titles[0],
    description: link.description ?? (feed.descriptions ?? [])[0]?.text,
    callToAction: c?.call_to_action_type ?? link.call_to_action?.type ?? video.call_to_action?.type ?? (feed.call_to_action_types ?? [])[0],
    linkUrl: link.link ?? video.call_to_action?.value?.link ?? (feed.link_urls ?? [])[0]?.website_url,
    imageUrls: [...images],
    imageHashes: [...hashes],
    videoIds: [...videoIds],
    videoUrls: [],
    thumbnailUrl: c?.thumbnail_url ?? undefined,
    instagramPermalink: c?.instagram_permalink_url ?? undefined,
    variants: bodies.length > 1 || titles.length > 1 ? { primaryText: bodies, headlines: titles } : undefined,
  };
}

/** Text, headline, image and video URLs for one ad (or for every ad in an ad set / campaign, max 25). */
export async function getAdCreatives(g: MetaGraph, accountId: string, opts: { adId?: string; adsetId?: string; campaignId?: string }): Promise<MetaAdCreative[]> {
  const account = await getAdAccount(g, accountId);
  let ads: { id: string; creative?: any }[];
  if (opts.adId) ads = [await g.get([assertId(opts.adId, "ad")], { fields: `id,creative{${CREATIVE_FIELDS}}` })];
  else if (opts.adsetId || opts.campaignId) {
    const parent = opts.adsetId ? assertId(opts.adsetId, "ad set") : assertId(opts.campaignId!, "campaign");
    ads = await g.list([parent, "ads"], { fields: `id,creative{${CREATIVE_FIELDS}}` }, 25);
  } else throw new MetaApiError("invalid_param", "Pass adId, adsetId or campaignId");
  const mapped = ads.map((a) => mapCreative(String(a.id), a.creative));

  // image hashes → URLs (one call for all)
  const hashes = [...new Set(mapped.flatMap((m) => m.imageHashes))];
  if (hashes.length) {
    try {
      const imgs = await g.list([account.id, "adimages"], { hashes, fields: "hash,url,permalink_url" }, 100);
      const byHash = new Map(imgs.map((i: any) => [i.hash, i.permalink_url || i.url]));
      for (const m of mapped) for (const h of m.imageHashes) if (byHash.get(h) && !m.imageUrls.includes(byHash.get(h)!)) m.imageUrls.push(byHash.get(h)!);
    } catch {
      /* image URLs are a nice-to-have; keep the rest */
    }
  }
  // video ids → source URLs (temporary; needs the token to see the Page's videos)
  for (const m of mapped) {
    for (const vid of m.videoIds.slice(0, 3)) {
      try {
        const v = await g.get([assertId(vid, "video")], { fields: "source,picture" });
        if (v?.source) m.videoUrls.push(v.source);
        if (!m.thumbnailUrl && v?.picture) m.thumbnailUrl = v.picture;
      } catch {
        /* no access to the video object: keep the id */
      }
    }
  }
  return mapped.map(({ imageHashes: _h, ...rest }) => rest);
}
