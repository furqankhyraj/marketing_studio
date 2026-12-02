// Audience size check before spending: Meta's reach estimate for a targeting spec, optionally split by age band,
// gender or city (one estimate per slice, since Meta returns one range per targeting spec). Read-only.
//
// Endpoint (verified against developers.facebook.com, Graph API reference v27.0, 2026-11-21):
//   GET act_<id>/reachestimate  targeting_spec=<Targeting>
//   → data: AdAccountReachEstimate { estimate_ready: bool, users_lower_bound: int, users_upper_bound: int }
//   users_* = people active in the past month who match; -1 when Meta can't estimate (not an empty audience).
import type { MetaAdAccount } from "../../../shared/types.ts";
import { MetaApiError, type MetaGraph } from "./graph.ts";
import { buildTargeting, type AdSetInput } from "./write.ts";

export type Breakdown = "none" | "age" | "gender" | "city";
export const AGE_BANDS: [number, number][] = [[18, 24], [25, 34], [35, 44], [45, 65]];

export interface EstimateRange { lower: number | null; upper: number | null; ready: boolean; available: boolean }
export interface AudienceEstimate {
  accountId: string;
  total: EstimateRange;
  breakdown?: { by: Exclude<Breakdown, "none">; slices: ({ label: string; sharePct: number | null } & EstimateRange)[] };
  targeting: Record<string, unknown>;
  notes: string[];
}

function parse(res: any): EstimateRange {
  const node = Array.isArray(res?.data) ? res.data[0] : res?.data ?? res;
  const lo = Number(node?.users_lower_bound);
  const hi = Number(node?.users_upper_bound);
  const available = Number.isFinite(lo) && Number.isFinite(hi) && lo >= 0 && hi >= 0;
  return { lower: available ? lo : null, upper: available ? hi : null, ready: node?.estimate_ready !== false, available };
}

async function one(g: MetaGraph, account: MetaAdAccount, targeting: Record<string, unknown>): Promise<EstimateRange> {
  return parse(await g.get([account.id, "reachestimate"], { targeting_spec: targeting }));
}

export async function estimateAudience(g: MetaGraph, account: MetaAdAccount, input: Omit<AdSetInput, "campaignId" | "name"> & { breakdown?: Breakdown }): Promise<AudienceEstimate> {
  const { targeting } = buildTargeting({ ...input, campaignId: "0", name: "estimate" });
  const notes: string[] = ["Ranges are Meta's estimate of people active in the past month who match, not guaranteed reach."];
  if ((targeting.targeting_automation as any)?.advantage_audience === 1)
    notes.push("Advantage+ audience is on: Meta may deliver beyond these limits, so the real reach can be larger than this range.");
  const total = await one(g, account, targeting);
  if (!total.available) notes.push("Meta returned no estimate (-1) for this targeting; this does not mean the audience is empty.");
  if (!total.ready) notes.push("Meta says the estimate is not ready yet; try again shortly.");

  const by = input.breakdown ?? "none";
  if (by === "none") return { accountId: account.id, total, targeting, notes };

  const slices: { label: string; t: Record<string, unknown> }[] = [];
  if (by === "age") {
    const min = Number(targeting.age_min), max = Number(targeting.age_max);
    for (const [a, b] of AGE_BANDS) {
      const lo = Math.max(a, min), hi = Math.min(b, max);
      if (lo <= hi) slices.push({ label: `${lo}–${hi}${hi === 65 ? "+" : ""}`, t: { ...targeting, age_min: lo, age_max: hi } });
    }
  } else if (by === "gender") {
    slices.push({ label: "men", t: { ...targeting, genders: [1] } }, { label: "women", t: { ...targeting, genders: [2] } });
  } else if (by === "city") {
    const geo = targeting.geo_locations as Record<string, any>;
    const cities: any[] = geo.cities ?? [];
    if (cities.length < 2) throw new MetaApiError("invalid_param", "City breakdown needs at least two cities in the targeting");
    for (const c of cities) slices.push({ label: (input.cities ?? []).find((x) => x.key === c.key)?.name ?? `city ${c.key}`, t: { ...targeting, geo_locations: { cities: [c] } } });
  } else throw new MetaApiError("invalid_param", "breakdown must be none, age, gender or city");
  if (slices.length > 8) throw new MetaApiError("invalid_param", "Too many slices (max 8)");

  const out: ({ label: string; sharePct: number | null } & EstimateRange)[] = [];
  for (const s of slices) out.push({ label: s.label, sharePct: null, ...(await one(g, account, s.t)) });
  const mids = out.map((s) => (s.available ? ((s.lower ?? 0) + (s.upper ?? 0)) / 2 : null));
  const sum = mids.reduce<number>((a, m) => a + (m ?? 0), 0);
  if (sum > 0 && mids.every((m) => m !== null)) out.forEach((s, i) => (s.sharePct = Math.round((mids[i]! / sum) * 1000) / 10));
  notes.push(`Shares are computed from the midpoint of each slice's range, so treat them as approximate.${by === "city" ? " City radii can overlap." : ""}`);
  return { accountId: account.id, total, breakdown: { by, slices: out }, targeting, notes };
}
