// The Meta Ad Library for one store lead: how many ads its Facebook page runs now, and how many are video. Decides the
// AI video ads offer (owner, 17 Dec 2026: stores already paying for Meta ads with few or no videos) and gives the writer a
// true first line. Read through Apify only when that offer is on and the token is set; a failed read just leaves it out.
import type { Signals } from "../../../shared/company.ts";
import { ACTORS, apifyAvailable, runActor } from "../research/apify.ts";
import { normalizeMetaAd } from "../research/ads.ts";
import { offerOn } from "./catalog.ts";

/** Re-read after this long; a fresher result is reused when the lead is written. */
const FRESH_DAYS = 14;
/** The actor wants at least 10 results per page; 30 is enough to count videos among the ads running now. */
const MAX_ADS = 30;

export const wantsAds = (s: Signals | undefined, industry: string) => industry === "ecommerce" && !!s?.facebook && offerOn("ai_video") && apifyAvailable();

const fresh = (a: Signals["metaAds"]) => !!a && Date.now() - Date.parse(a.at) < FRESH_DAYS * 86_400_000;

/** The page's ads running now, or undefined when it can't be read. `known`: an earlier result for the same lead. */
export async function metaAdsOf(s: Signals, known?: Signals["metaAds"]): Promise<Signals["metaAds"]> {
  if (fresh(known)) return known;
  if (!s.facebook) return undefined;
  try {
    const r = await runActor<any>(ACTORS.metaAds, { urls: [{ url: s.facebook }], limitPerSource: MAX_ADS, count: MAX_ADS, scrapeAdDetails: false, "scrapePageAds.activeStatus": "active", "scrapePageAds.countryCode": "ALL" }, { timeoutSec: 180, memoryMb: 512, maxItems: MAX_ADS + 10 });
    const ads = r.items.map(normalizeMetaAd).filter((a) => !!a && a.active !== false);
    return { at: new Date().toISOString(), active: ads.length, video: ads.filter((a) => a!.format === "video").length };
  } catch (e: any) {
    console.warn(`[lead-ads] ${s.facebook}: ${e?.message ?? e}`);
    return undefined;
  }
}
