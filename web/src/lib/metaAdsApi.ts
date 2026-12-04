// Meta Ads (server/src/meta-ads/*). Tokens are write-only: the API never returns them.
import { request } from "./api";
import type { MetaAdsSetupGuide, MetaAdsStatus, MetaCampaign, MetaPerformance, MetaWriteResult } from "./types";

export interface EstimateRange { lower: number | null; upper: number | null; ready: boolean; available: boolean }
export interface AudienceEstimate {
  total: EstimateRange;
  breakdown?: { by: string; slices: ({ label: string; sharePct: number | null } & EstimateRange)[] };
  notes: string[];
}
export interface LocationHit { key: string; name: string; type: string; region?: string; country?: string }
export interface InterestHit { id: string; name: string; audienceLow?: number; audienceHigh?: number; path?: string }

const b = (id: string) => `/api/brands/${encodeURIComponent(id)}/meta-ads`;
export const metaAdsApi = {
  status: (brandId: string) => request<MetaAdsStatus>("GET", `${b(brandId)}?check=1`),
  setup: (brandId: string) => request<MetaAdsSetupGuide>("GET", `${b(brandId)}/setup`),
  saveAgency: (body: { businessId?: string; appId?: string }) => request<{ businessId?: string; appId?: string }>("PUT", `/api/meta-ads/setup`, body),
  connect: (brandId: string, body: Record<string, string | undefined>) => request<MetaAdsStatus>("PUT", b(brandId), body),
  performance: (brandId: string, q: { datePreset: string; level: string }) =>
    request<MetaPerformance>("GET", `${b(brandId)}/performance?datePreset=${q.datePreset}&level=${q.level}&limit=50`),
  campaigns: (brandId: string) => request<MetaCampaign[]>("GET", `${b(brandId)}/campaigns`),
  lookup: <T>(brandId: string, kind: string, q: string) => request<T[]>("GET", `${b(brandId)}/lookup?kind=${kind}&q=${encodeURIComponent(q)}`),
  estimate: (brandId: string, body: Record<string, unknown>) => request<AudienceEstimate>("POST", `${b(brandId)}/estimate`, body),
  write: (brandId: string, action: string, body: Record<string, unknown>) => request<MetaWriteResult>("POST", `${b(brandId)}/write/${action}`, body),
};
