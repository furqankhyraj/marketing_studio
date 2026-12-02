// Meta Ads writes, phases 2 and 3. Every write is planned first:
//   preview (default)  → the exact change (before → after, the request that would be sent) + a changeId
//   confirm: true      → re-plans from live state, refuses if it no longer matches the previewed changeId,
//                        then applies it.
// Rules: everything is created PAUSED; going live is only ever an explicit set_status ACTIVE with confirm;
// every target is checked to belong to THIS brand's ad account first, so one client's ads cannot be touched
// while working on another brand.
import { createHash } from "node:crypto";
import type { MetaAdAccount, MetaAdsBrandConfig, MetaWriteResult } from "../../../shared/types.ts";
import { MetaApiError, type MetaGraph } from "./graph.ts";
import { fromMinor, toMinor } from "./read.ts";

export interface PlannedWrite {
  action: string;
  summary: string;
  target?: { type: string; id?: string; name?: string };
  before: unknown;
  after: unknown;
  warnings: string[];
  request: { method: "POST"; path: string[]; params: Record<string, unknown> };
  /** Turns Meta's response into the compact result (may make follow-up calls, e.g. copying ads). */
  finish?: (res: any) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

export function changeIdOf(p: Pick<PlannedWrite, "action" | "target" | "before" | "after">): string {
  return createHash("sha256").update(JSON.stringify([p.action, p.target?.id ?? null, p.before, p.after])).digest("hex").slice(0, 12);
}

export async function runWrite(g: MetaGraph, plan: PlannedWrite, opts: { confirm?: boolean; changeId?: string }): Promise<MetaWriteResult> {
  const changeId = changeIdOf(plan);
  const base = { action: plan.action, changeId, summary: plan.summary, target: plan.target, before: plan.before, after: plan.after, warnings: plan.warnings };
  if (!opts.confirm) return { ...base, mode: "preview", request: { method: plan.request.method, path: plan.request.path.join("/"), params: plan.request.params } };
  if (opts.changeId && opts.changeId !== changeId)
    throw new MetaApiError("invalid_param", `This no longer matches the preview (changeId ${opts.changeId}, now ${changeId}): something changed in the ad account since. Preview again and show the user the new change.`, undefined, undefined, 409);
  const res = await g.call(plan.request.method, plan.request.path, plan.request.params);
  const result = plan.finish ? await plan.finish(res) : { id: res?.id ?? null, success: res?.success ?? true };
  return { ...base, mode: "applied", result };
}

// ---------------------------------------------------------------- helpers
const NUMERIC = /^\d{1,25}$/;
function id(v: unknown, what: string): string {
  const s = String(v ?? "").trim();
  if (!NUMERIC.test(s)) throw new MetaApiError("invalid_param", `${what} id must be numeric, got "${s.slice(0, 40)}"`);
  return s;
}
function text(v: unknown, what: string, max: number, required = true): string | undefined {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) {
    if (required) throw new MetaApiError("invalid_param", `${what} is required`);
    return undefined;
  }
  if (s.length > max) throw new MetaApiError("invalid_param", `${what} is too long (${s.length} > ${max} characters)`);
  return s;
}
function httpsUrl(v: unknown, what: string): string {
  const s = String(v ?? "").trim();
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") throw new Error();
    return u.toString();
  } catch {
    throw new MetaApiError("invalid_param", `${what} must be a full https:// URL`);
  }
}
function money(v: unknown, what: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new MetaApiError("invalid_param", `${what} must be a positive amount in the account currency`);
  return n;
}

/** Loads an object and makes sure it belongs to this brand's ad account. */
async function owned(g: MetaGraph, account: MetaAdAccount, objectId: string, fields: string, what: string): Promise<any> {
  const o = await g.get([objectId], { fields: `${fields},account_id` });
  if (!o || `act_${o.account_id}` !== account.id)
    throw new MetaApiError("permission", `${what} ${objectId} belongs to a different ad account than this brand's (${account.id}). Check you picked the right brand.`, undefined, undefined, 403);
  return o;
}

// ---------------------------------------------------------------- phase 2: status, budget, duplicate
export type ObjectType = "campaign" | "adset" | "ad";
const OBJ_NAME: Record<ObjectType, string> = { campaign: "Campaign", adset: "Ad set", ad: "Ad" };

export async function planSetStatus(g: MetaGraph, account: MetaAdAccount, input: { objectType: ObjectType; id: string; status: "ACTIVE" | "PAUSED" }): Promise<PlannedWrite> {
  const type = input.objectType;
  if (!OBJ_NAME[type]) throw new MetaApiError("invalid_param", "objectType must be campaign, adset or ad");
  if (input.status !== "ACTIVE" && input.status !== "PAUSED") throw new MetaApiError("invalid_param", "status must be ACTIVE or PAUSED");
  const oid = id(input.id, OBJ_NAME[type]);
  const o = await owned(g, account, oid, "id,name,status,effective_status", OBJ_NAME[type]);
  if (o.status === input.status) throw new MetaApiError("invalid_param", `${OBJ_NAME[type]} "${o.name}" is already ${o.status}.`);
  const warnings: string[] = [];
  if (input.status === "ACTIVE") {
    warnings.push(`This makes "${o.name}" eligible to deliver and spend money from ${account.name} (${account.currency}).`);
    if (/CAMPAIGN_PAUSED|ADSET_PAUSED/.test(String(o.effective_status))) warnings.push(`Its parent is paused (${o.effective_status}), so it will not deliver until the parent is resumed too.`);
    if (account.status !== "ACTIVE") warnings.push(`The ad account status is ${account.status}; ads will not deliver until that is fixed (often a payment method).`);
  }
  return {
    action: "set_status",
    summary: `${input.status === "ACTIVE" ? "Resume" : "Pause"} ${OBJ_NAME[type].toLowerCase()} "${o.name}": ${o.status} → ${input.status}`,
    target: { type, id: oid, name: o.name },
    before: { status: o.status, effectiveStatus: o.effective_status },
    after: { status: input.status },
    warnings,
    request: { method: "POST", path: [oid], params: { status: input.status } },
    finish: (r) => ({ success: r?.success ?? true }),
  };
}

export async function planDailyBudget(g: MetaGraph, account: MetaAdAccount, input: { objectType: "campaign" | "adset"; id: string; dailyBudget: number }): Promise<PlannedWrite> {
  const type = input.objectType;
  if (type !== "campaign" && type !== "adset") throw new MetaApiError("invalid_param", "objectType must be campaign or adset");
  const oid = id(input.id, OBJ_NAME[type]);
  const amount = money(input.dailyBudget, "dailyBudget");
  const o = await owned(g, account, oid, "id,name,daily_budget,lifetime_budget,status", OBJ_NAME[type]);
  const cur = account.currency;
  const before = fromMinor(o.daily_budget, cur);
  if (!before) {
    if (Number(o.lifetime_budget) > 0) throw new MetaApiError("invalid_param", `"${o.name}" uses a lifetime budget, not a daily one.`);
    throw new MetaApiError("invalid_param", type === "adset" ? `"${o.name}" has no budget of its own: its campaign sets the budget (campaign budget). Change the campaign's daily budget instead.` : `"${o.name}" has no campaign budget: budgets are set on its ad sets.`);
  }
  if (Math.abs(before - amount) < 0.01) throw new MetaApiError("invalid_param", `Daily budget is already ${before} ${cur}.`);
  const warnings: string[] = [];
  const ratio = amount / before;
  if (ratio >= 2) warnings.push(`That is ${ratio.toFixed(1)}× the current budget. Big jumps can restart Meta's learning phase; +20–30% steps are gentler.`);
  if (ratio <= 0.5) warnings.push(`That cuts the budget by ${Math.round((1 - ratio) * 100)}%; delivery may drop and learning can restart.`);
  return {
    action: "update_daily_budget",
    summary: `Daily budget of ${OBJ_NAME[type].toLowerCase()} "${o.name}": ${before} → ${amount} ${cur}`,
    target: { type, id: oid, name: o.name },
    before: { dailyBudget: before, currency: cur },
    after: { dailyBudget: amount, currency: cur },
    warnings,
    request: { method: "POST", path: [oid], params: { daily_budget: toMinor(amount, cur) } },
    finish: (r) => ({ success: r?.success ?? true }),
  };
}

export async function planDuplicateAdset(g: MetaGraph, account: MetaAdAccount, input: { adsetId: string; campaignId?: string; nameSuffix?: string }): Promise<PlannedWrite> {
  const sid = id(input.adsetId, "Ad set");
  const s = await owned(g, account, sid, "id,name,campaign_id,status,ads.limit(50){id,name}", "Ad set");
  const toCampaign = input.campaignId ? id(input.campaignId, "Campaign") : undefined;
  if (toCampaign) await owned(g, account, toCampaign, "id,name", "Campaign");
  const suffix = text(input.nameSuffix, "nameSuffix", 40, false) ?? " - copy";
  const ads: { id: string; name: string }[] = s.ads?.data ?? [];
  // Meta copies at most 3 child objects synchronously; beyond that copy the ad set, then each ad.
  const deep = ads.length <= 3;
  return {
    action: "duplicate_adset",
    summary: `Duplicate ad set "${s.name}" with its ${ads.length} ad(s)${toCampaign ? ` into campaign ${toCampaign}` : ""}; the copy is created PAUSED`,
    target: { type: "adset", id: sid, name: s.name },
    before: { adset: s.name, ads: ads.length },
    after: { name: `${s.name}${suffix}`, status: "PAUSED", ads: ads.length, campaignId: toCampaign ?? s.campaign_id },
    warnings: ads.length >= 50 ? ["Only the first 50 ads are copied."] : [],
    request: { method: "POST", path: [sid, "copies"], params: { deep_copy: deep, status_option: "PAUSED", rename_options: { rename_suffix: suffix }, ...(toCampaign ? { campaign_id: toCampaign } : {}) } },
    finish: async (r) => {
      const newId = String(r?.copied_adset_id ?? r?.id ?? "");
      let adIds: string[] = (r?.ad_object_ids ?? []).map((x: any) => String(x?.copied_id ?? x));
      if (!deep && newId) {
        adIds = [];
        for (const a of ads) {
          const c = await g.call("POST", [a.id, "copies"], { adset_id: newId, status_option: "PAUSED" });
          adIds.push(String(c?.copied_ad_id ?? c?.id ?? ""));
        }
      }
      return { adsetId: newId, adIds, status: "PAUSED" };
    },
  };
}

// ---------------------------------------------------------------- phase 3: create (always PAUSED)
export const OBJECTIVES = ["OUTCOME_SALES", "OUTCOME_TRAFFIC", "OUTCOME_AWARENESS", "OUTCOME_ENGAGEMENT"] as const;
export type Objective = (typeof OBJECTIVES)[number];

export function planCreateCampaign(account: MetaAdAccount, input: { name: string; objective: Objective; dailyBudget?: number; specialAdCategories?: string[] }): PlannedWrite {
  const name = text(input.name, "name", 200)!;
  if (!(OBJECTIVES as readonly string[]).includes(input.objective)) throw new MetaApiError("invalid_param", `objective must be one of ${OBJECTIVES.join(", ")}`);
  const cbo = input.dailyBudget !== undefined ? money(input.dailyBudget, "dailyBudget") : undefined;
  const special = (input.specialAdCategories ?? []).map((s) => String(s).toUpperCase()).filter((s) => ["CREDIT", "EMPLOYMENT", "HOUSING", "ISSUES_ELECTIONS_POLITICS", "FINANCIAL_PRODUCTS_SERVICES"].includes(s));
  const params: Record<string, unknown> = { name, objective: input.objective, status: "PAUSED", special_ad_categories: special, buying_type: "AUCTION" };
  if (cbo) {
    params.daily_budget = toMinor(cbo, account.currency);
    params.bid_strategy = "LOWEST_COST_WITHOUT_CAP";
  } else params.is_adset_budget_sharing_enabled = false; // required by the API when the budget lives on the ad sets
  return {
    action: "create_campaign",
    summary: `Create campaign "${name}" (${input.objective}, ${cbo ? `campaign budget ${cbo} ${account.currency}/day` : "budget set per ad set"}) in ${account.name}, PAUSED`,
    target: { type: "campaign", name },
    before: null,
    after: { name, objective: input.objective, status: "PAUSED", dailyBudget: cbo, specialAdCategories: special },
    warnings: [],
    request: { method: "POST", path: [account.id, "campaigns"], params },
    finish: (r) => ({ campaignId: String(r?.id ?? ""), status: "PAUSED" }),
  };
}

export interface AdSetInput {
  campaignId: string;
  name: string;
  dailyBudget?: number;
  optimizationGoal?: string;
  pixelId?: string;
  conversionEvent?: string;
  countries?: string[];
  cities?: { key: string; name?: string; radiusKm?: number }[];
  customLocations?: { latitude: number; longitude: number; radiusKm: number; name?: string }[];
  ageMin?: number;
  ageMax?: number;
  genders?: ("men" | "women")[];
  interests?: { id: string; name?: string }[];
  advantageAudience?: boolean;
  placements?: "automatic" | { platforms: ("facebook" | "instagram" | "audience_network" | "messenger")[]; instagramPositions?: string[]; facebookPositions?: string[] };
  startTime?: string;
  endTime?: string;
  /** Where a click goes. Messaging destinations open a chat with the brand (click-to-message ads). Default website. */
  destination?: MessageDestination | "website";
  whatsappPhoneNumber?: string;  // optional, for WhatsApp: the number linked to the Page
  customAudiences?: { id: string; name?: string }[];      // e.g. an Instagram engagement audience (retargeting)
  excludedAudiences?: { id: string; name?: string }[];
}
export const MESSAGE_DESTINATIONS = ["instagram_direct", "whatsapp", "messenger"] as const;
export type MessageDestination = (typeof MESSAGE_DESTINATIONS)[number];
// Meta docs (checked 2026-12-02): ad set destination_type INSTAGRAM_DIRECT / WHATSAPP / MESSENGER, optimization_goal
// CONVERSATIONS, billing_event IMPRESSIONS, promoted_object { page_id } (+ whatsapp_phone_number); objectives
// OUTCOME_ENGAGEMENT, OUTCOME_SALES, OUTCOME_TRAFFIC. Creative CTA INSTAGRAM_MESSAGE / WHATSAPP_MESSAGE (link
// https://api.whatsapp.com/send) / MESSAGE_PAGE with value.app_destination.
// https://developers.facebook.com/docs/marketing-api/ad-creative/messaging-ads/click-to-instagram , …/click-to-whatsapp , …/click-to-messenger
const DEST_TYPE: Record<MessageDestination, string> = { instagram_direct: "INSTAGRAM_DIRECT", whatsapp: "WHATSAPP", messenger: "MESSENGER" };
const MESSAGE_OBJECTIVES = ["OUTCOME_ENGAGEMENT", "OUTCOME_SALES", "OUTCOME_TRAFFIC"];
const GOAL_BY_OBJECTIVE: Record<string, string> = { OUTCOME_SALES: "OFFSITE_CONVERSIONS", OUTCOME_TRAFFIC: "LINK_CLICKS", OUTCOME_AWARENESS: "REACH", OUTCOME_ENGAGEMENT: "POST_ENGAGEMENT" };

export function buildTargeting(input: AdSetInput): { targeting: Record<string, unknown>; warnings: string[] } {
  const warnings: string[] = [];
  const geo: Record<string, unknown> = {};
  const countries = (input.countries ?? []).map((c) => String(c).trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
  if (countries.length) geo.countries = countries;
  if (input.cities?.length)
    geo.cities = input.cities.map((c) => {
      const key = String(c.key ?? "").trim();
      if (!/^\d{1,15}$/.test(key)) throw new MetaApiError("invalid_param", `city key must come from meta_ads_lookup (kind "locations"), got "${key.slice(0, 30)}"`);
      const r = c.radiusKm === undefined ? undefined : Number(c.radiusKm);
      if (r !== undefined && (!Number.isFinite(r) || r < 1 || r > 80)) throw new MetaApiError("invalid_param", "city radiusKm must be between 1 and 80");
      return { key, ...(r !== undefined ? { radius: Math.round(r), distance_unit: "kilometer" } : {}) };
    });
  if (input.customLocations?.length)
    geo.custom_locations = input.customLocations.map((p) => {
      const lat = Number(p.latitude), lng = Number(p.longitude), r = Number(p.radiusKm);
      if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw new MetaApiError("invalid_param", "custom location latitude/longitude out of range");
      if (!(r >= 1 && r <= 80)) throw new MetaApiError("invalid_param", "custom location radiusKm must be between 1 and 80");
      return { latitude: lat, longitude: lng, radius: r, distance_unit: "kilometer", ...(p.name ? { name: String(p.name).slice(0, 80) } : {}) };
    });
  if (!Object.keys(geo).length) throw new MetaApiError("invalid_param", "Give at least one location: countries, cities (from meta_ads_lookup) or customLocations");
  const t: Record<string, unknown> = { geo_locations: geo };
  const amin = input.ageMin ?? 18, amax = input.ageMax ?? 65;
  if (!(amin >= 13 && amax <= 65 && amin <= amax)) throw new MetaApiError("invalid_param", "ages must be 13–65 with ageMin ≤ ageMax");
  t.age_min = amin;
  t.age_max = amax;
  if (input.genders?.length && input.genders.length < 2) t.genders = input.genders.map((g) => (g === "men" ? 1 : 2));
  if (input.customAudiences?.length) t.custom_audiences = input.customAudiences.map((a) => ({ id: id(a.id, "custom audience") }));
  if (input.excludedAudiences?.length) t.excluded_custom_audiences = input.excludedAudiences.map((a) => ({ id: id(a.id, "custom audience") }));
  if (input.interests?.length) t.flexible_spec = [{ interests: input.interests.map((i) => ({ id: id(i.id, "interest"), ...(i.name ? { name: i.name } : {}) })) }];
  const adv = input.advantageAudience ?? false;
  t.targeting_automation = { advantage_audience: adv ? 1 : 0 };
  if (adv) warnings.push("Advantage+ audience is on: ages, genders and interests become suggestions and Meta may reach beyond them (locations stay hard limits).");
  const pl = input.placements ?? "automatic";
  if (pl !== "automatic") {
    const platforms = (pl.platforms ?? []).filter((p) => ["facebook", "instagram", "audience_network", "messenger"].includes(p));
    if (!platforms.length) throw new MetaApiError("invalid_param", "placements.platforms needs at least one of facebook, instagram, audience_network, messenger");
    t.publisher_platforms = platforms;
    if (pl.instagramPositions?.length) t.instagram_positions = pl.instagramPositions;
    if (pl.facebookPositions?.length) t.facebook_positions = pl.facebookPositions;
  }
  return { targeting: t, warnings };
}

export async function planCreateAdSet(g: MetaGraph, account: MetaAdAccount, cfg: MetaAdsBrandConfig, input: AdSetInput): Promise<PlannedWrite> {
  const cid = id(input.campaignId, "Campaign");
  const camp = await owned(g, account, cid, "id,name,objective,daily_budget,lifetime_budget", "Campaign");
  const name = text(input.name, "name", 200)!;
  const objective = String(camp.objective ?? "");
  const dest = input.destination && input.destination !== "website" ? input.destination : undefined;
  if (dest && !(MESSAGE_DESTINATIONS as readonly string[]).includes(dest)) throw new MetaApiError("invalid_param", `destination must be website, ${MESSAGE_DESTINATIONS.join(", ")}`);
  if (dest && !MESSAGE_OBJECTIVES.includes(objective)) throw new MetaApiError("invalid_param", `Message ads need a campaign objective of ${MESSAGE_OBJECTIVES.join(", ")} (this one is ${objective || "?"}).`);
  const goal = input.optimizationGoal ?? (dest ? "CONVERSATIONS" : GOAL_BY_OBJECTIVE[objective]);
  if (!goal) throw new MetaApiError("invalid_param", `Campaign objective ${objective || "?"} is not supported for ad set creation here yet; use OUTCOME_SALES, OUTCOME_TRAFFIC, OUTCOME_AWARENESS or OUTCOME_ENGAGEMENT.`);
  const cbo = Number(camp.daily_budget) > 0 || Number(camp.lifetime_budget) > 0;
  const { targeting, warnings } = buildTargeting(input);
  const params: Record<string, unknown> = { name, campaign_id: cid, status: "PAUSED", optimization_goal: goal, billing_event: "IMPRESSIONS", targeting };
  let budget: number | undefined;
  if (cbo) {
    if (input.dailyBudget !== undefined) throw new MetaApiError("invalid_param", `Campaign "${camp.name}" has a campaign budget, so the ad set can't have its own. Leave dailyBudget out.`);
  } else {
    budget = money(input.dailyBudget, "dailyBudget (the campaign has no campaign budget)");
    params.daily_budget = toMinor(budget, account.currency);
    params.bid_strategy = "LOWEST_COST_WITHOUT_CAP";
  }
  if (dest) {
    const pageId = id(cfg.pageId, "Page (message ads need the brand's Page: set it with meta_ads_connect)");
    const phone = input.whatsappPhoneNumber ? String(input.whatsappPhoneNumber).replace(/[^\d+]/g, "") : undefined;
    params.destination_type = DEST_TYPE[dest];
    params.promoted_object = { page_id: pageId, ...(dest === "whatsapp" && phone ? { whatsapp_phone_number: phone } : {}) };
    if (dest === "whatsapp") warnings.push("WhatsApp ads need a WhatsApp Business number connected to the Page (Page settings → WhatsApp).");
    if (dest === "instagram_direct") warnings.push("Instagram Direct ads need the Instagram account connected to the Page and messages access allowed (Instagram settings → Messages → Connected tools).");
  } else if (goal === "OFFSITE_CONVERSIONS") {
    const pixel = input.pixelId ?? cfg.pixelId;
    if (!pixel) throw new MetaApiError("invalid_param", "A sales campaign needs the brand's Meta Pixel/dataset: pass pixelId (meta_ads_lookup kind \"pixels\") or save it with meta_ads_connect.");
    params.promoted_object = { pixel_id: id(pixel, "Pixel"), custom_event_type: (input.conversionEvent ?? "PURCHASE").toUpperCase() };
  }
  if (!dest && (objective === "OUTCOME_SALES" || objective === "OUTCOME_TRAFFIC")) params.destination_type = "WEBSITE";
  if (input.startTime) params.start_time = input.startTime;
  if (input.endTime) params.end_time = input.endTime;
  return {
    action: "create_adset",
    summary: `Create ad set "${name}" in campaign "${camp.name}" (${goal}${dest ? `, opens ${dest.replace("_", " ")}` : ""}${budget ? `, ${budget} ${account.currency}/day` : ", campaign budget"}), PAUSED`,
    target: { type: "adset", name },
    before: null,
    after: { name, campaignId: cid, status: "PAUSED", optimizationGoal: goal, dailyBudget: budget, targeting, ...(dest ? { destination: dest } : {}) },
    warnings,
    request: { method: "POST", path: [account.id, "adsets"], params },
    finish: (r) => ({ adsetId: String(r?.id ?? ""), status: "PAUSED" }),
  };
}

export const CTAS = ["SHOP_NOW", "LEARN_MORE", "ORDER_NOW", "BUY_NOW", "SIGN_UP", "CONTACT_US", "SEND_WHATSAPP_MESSAGE", "MESSAGE_PAGE", "GET_OFFER", "SUBSCRIBE", "DOWNLOAD", "BOOK_NOW", "WATCH_MORE", "WHATSAPP_MESSAGE", "INSTAGRAM_MESSAGE"] as const;
const MESSAGE_CTA: Record<MessageDestination, { type: string; value: Record<string, string> }> = {
  instagram_direct: { type: "INSTAGRAM_MESSAGE", value: { app_destination: "INSTAGRAM_DIRECT" } },
  whatsapp: { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP", link: "https://api.whatsapp.com/send" } },
  messenger: { type: "MESSAGE_PAGE", value: { app_destination: "MESSENGER" } },
};
export interface CreativeInput {
  name?: string;
  imageHash?: string;
  videoId?: string;
  thumbnailHash?: string;
  primaryText: string;
  headline?: string;
  description?: string;
  link: string;
  callToAction?: (typeof CTAS)[number];
  pageId?: string;
  instagramUserId?: string;
  /** Click-to-message creative: the button opens a chat (use with an ad set of the same destination). */
  messageApp?: MessageDestination;
  greeting?: string;             // Messenger only: the welcome message (≤ 300 characters)
}

export async function planCreateCreative(g: MetaGraph, account: MetaAdAccount, cfg: MetaAdsBrandConfig, input: CreativeInput, lint?: (t: string) => string[]): Promise<PlannedWrite> {
  const pageId = id(input.pageId ?? cfg.pageId, "Page (set it with meta_ads_connect)");
  const message = text(input.primaryText, "primaryText", 2200)!;
  const headline = text(input.headline, "headline", 255, false);
  const description = text(input.description, "description", 255, false);
  const link = httpsUrl(input.link, "link");
  if (input.messageApp && !(MESSAGE_DESTINATIONS as readonly string[]).includes(input.messageApp)) throw new MetaApiError("invalid_param", `messageApp must be one of ${MESSAGE_DESTINATIONS.join(", ")}`);
  const msg = input.messageApp ? MESSAGE_CTA[input.messageApp] : undefined;
  const cta = msg?.type ?? input.callToAction ?? "SHOP_NOW";
  const ctaObj = msg ? { type: msg.type, value: msg.value } : { type: cta, value: { link } };
  const greeting = input.messageApp === "messenger" ? text(input.greeting, "greeting", 300, false) : undefined;
  if (!(CTAS as readonly string[]).includes(cta)) throw new MetaApiError("invalid_param", `callToAction must be one of ${CTAS.join(", ")}`);
  if (!!input.imageHash === !!input.videoId) throw new MetaApiError("invalid_param", "Give exactly one of imageHash (from meta_ads_upload_media) or videoId");
  const warnings: string[] = [];
  let igUser = input.instagramUserId ?? cfg.instagramUserId;
  if (!igUser) {
    try {
      const p = await g.get([pageId], { fields: "instagram_business_account{id,username}" });
      igUser = p?.instagram_business_account?.id;
      if (igUser) warnings.push(`Instagram placements will run as @${p.instagram_business_account.username ?? igUser} (linked to the Page).`);
    } catch {
      /* fall through */
    }
  }
  if (!igUser) warnings.push("No Instagram account found for this Page: Instagram placements will show the Page name instead of an @handle.");
  if (input.messageApp === "instagram_direct" && !igUser) throw new MetaApiError("invalid_param", "Instagram Direct ads need the brand's Instagram account (instagramUserId, or connect it to the Page).");
  if (headline && headline.length > 40) warnings.push(`Headline is ${headline.length} characters; feeds cut it around 40.`);
  if (message.length > 125) warnings.push(`Primary text is ${message.length} characters; only about the first 125 show before "See more".`);
  for (const issue of lint?.(`${headline ?? ""}\n${message}`) ?? []) warnings.push(`Copy: ${issue}`);

  const spec: Record<string, unknown> = { page_id: pageId, ...(igUser ? { instagram_user_id: id(igUser, "Instagram account") } : {}) };
  if (input.imageHash) {
    spec.link_data = { link, message, image_hash: String(input.imageHash).trim(), call_to_action: ctaObj, ...(headline ? { name: headline } : {}), ...(description ? { description } : {}), ...(greeting ? { page_welcome_message: greeting } : {}) };
  } else {
    const vid = id(input.videoId, "Video");
    let thumb: Record<string, string>;
    if (input.thumbnailHash) thumb = { image_hash: String(input.thumbnailHash).trim() };
    else {
      const v = await g.get([vid], { fields: "picture,status" });
      if (v?.status?.video_status && v.status.video_status !== "ready") warnings.push(`The video is still ${v.status.video_status} at Meta; the ad can be created but will wait for it.`);
      if (!v?.picture) throw new MetaApiError("invalid_param", "The video has no thumbnail yet; pass thumbnailHash (upload an image first) or try again once processing finishes.");
      thumb = { image_url: v.picture };
    }
    spec.video_data = { video_id: vid, message, call_to_action: ctaObj, ...(greeting ? { page_welcome_message: greeting } : {}), ...thumb, ...(headline ? { title: headline } : {}), ...(description ? { link_description: description } : {}) };
  }
  const name = text(input.name, "name", 200, false) ?? `${headline ?? message.slice(0, 40)} · ${new Date().toISOString().slice(0, 10)}`;
  return {
    action: "create_creative",
    summary: `Create ${input.videoId ? "video" : "image"} creative "${name}" for Page ${pageId}: "${(headline ?? message).slice(0, 60)}" → ${cta} ${msg ? `(opens ${input.messageApp!.replace("_", " ")})` : link}`,
    target: { type: "creative", name },
    before: null,
    after: { name, objectStorySpec: spec },
    warnings,
    request: { method: "POST", path: [account.id, "adcreatives"], params: { name, object_story_spec: spec } },
    finish: (r) => ({ creativeId: String(r?.id ?? "") }),
  };
}

// ---------------------------------------------------------------- Instagram engagement audience (retargeting)
// POST /act_{id}/customaudiences { name, rule, prefill } with rule.inclusions.rules[{ event_sources: [{ id: <IG account>,
// type: "ig_business" }], retention_seconds, filter: { field: "event", operator: "eq", value } }]. Max 730 days; the ad
// account must have accepted the Custom Audiences terms. Creating an audience spends nothing.
// https://developers.facebook.com/docs/marketing-api/audiences/guides/engagement-custom-audiences
export const IG_ENGAGEMENT_EVENTS = [
  "ig_business_profile_all", "ig_business_profile_engaged", "ig_user_messaged_business", "ig_business_profile_visit", "ig_business_profile_ad_saved",
  "ig_organic_like", "ig_organic_comment", "ig_organic_share", "ig_organic_save", "ig_ad_like", "ig_ad_comment", "ig_ad_share", "ig_ad_save", "ig_ad_cta_click",
] as const;
export async function planCreateIgEngagementAudience(g: MetaGraph, account: MetaAdAccount, cfg: MetaAdsBrandConfig, input: { name: string; days?: number; events?: string[]; instagramUserId?: string }): Promise<PlannedWrite> {
  const name = text(input.name, "name", 200)!;
  const days = Math.round(Number(input.days ?? 30));
  if (!(days >= 1 && days <= 730)) throw new MetaApiError("invalid_param", "days must be 1–730 (Meta's limit for Instagram engagement)");
  const events = input.events?.length ? input.events : ["ig_business_profile_engaged"];
  const bad = events.filter((e) => !(IG_ENGAGEMENT_EVENTS as readonly string[]).includes(e));
  if (bad.length) throw new MetaApiError("invalid_param", `Unknown Instagram engagement event(s): ${bad.join(", ")}. Use ${IG_ENGAGEMENT_EVENTS.join(", ")}`);
  let ig = input.instagramUserId ?? cfg.instagramUserId;
  if (!ig && cfg.pageId) {
    try {
      ig = (await g.get([cfg.pageId], { fields: "instagram_business_account{id}" }))?.instagram_business_account?.id;
    } catch {
      /* fall through */
    }
  }
  const igId = id(ig, "Instagram account (instagramUserId, or connect the Instagram account to the brand's Page)");
  const rule = {
    inclusions: {
      operator: "or",
      rules: events.map((e) => ({ event_sources: [{ id: igId, type: "ig_business" }], retention_seconds: days * 86400, filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: e }] } })),
    },
  };
  return {
    action: "create_audience",
    summary: `Create Instagram engagement audience "${name}": people who ${events.join(" or ")} in the last ${days} days (account ${igId}). Costs nothing; target it from a PAUSED ad set.`,
    target: { type: "audience", name },
    before: null,
    after: { name, instagramAccount: igId, days, events },
    warnings: ["The ad account must have accepted Meta's Custom Audiences terms (Ads Manager → Audiences) or Meta refuses this.", "Meta fills the audience over a few hours; small audiences (under ~1,000 people) may not deliver."],
    request: { method: "POST", path: [account.id, "customaudiences"], params: { name, rule: JSON.stringify(rule), prefill: 1 } },
    finish: (r) => ({ audienceId: String(r?.id ?? "") }),
  };
}

export async function planCreateAd(g: MetaGraph, account: MetaAdAccount, input: { adsetId: string; creativeId: string; name: string }): Promise<PlannedWrite> {
  const sid = id(input.adsetId, "Ad set");
  const s = await owned(g, account, sid, "id,name,status", "Ad set");
  const cid = id(input.creativeId, "Creative");
  await owned(g, account, cid, "id,name", "Creative");
  const name = text(input.name, "name", 200)!;
  return {
    action: "create_ad",
    summary: `Create ad "${name}" in ad set "${s.name}" with creative ${cid}, PAUSED`,
    target: { type: "ad", name },
    before: null,
    after: { name, adsetId: sid, creativeId: cid, status: "PAUSED" },
    warnings: ["It goes to Meta's ad review once it is resumed; nothing delivers while it is paused."],
    request: { method: "POST", path: [account.id, "ads"], params: { name, adset_id: sid, creative: { creative_id: cid }, status: "PAUSED" } },
    finish: (r) => ({ adId: String(r?.id ?? ""), status: "PAUSED" }),
  };
}
