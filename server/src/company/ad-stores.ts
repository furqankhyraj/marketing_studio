// Online stores found from their ads, not from a map (owner, 18 Dec 2026: "ads-first finder" for the AI video ads offer).
// The Meta Ad Library is searched for shopping words with image ads only, running now, in one country. Every page that turns
// up is already paying for Meta ads, which the map leads mostly weren't (3 of 31 checked on 18 Dec). Big brands are left out
// by their page likes. The rest goes through the Finder like any other lead: website read, Shopify or WooCommerce, an email on
// their own site, then the page's own ads are counted (lead-ads.ts) and the AI video ads offer decides.
import * as db from "../db.ts";
import { limit as lim } from "../core/limits.ts";
import { ACTORS, apifyAvailable, runActor } from "../research/apify.ts";
import { offerOn } from "./catalog.ts";
import { ownDomain } from "./lead-site.ts";
import type { Place } from "./lead-source.ts";

/** Words shops put in their ads. One search per round, the next word each time, per country. */
export const AD_WORDS = ["free shipping", "shop now", "new arrivals", "new collection", "handmade", "limited stock", "order today", "back in stock", "best seller", "gift for her", "gift for him", "small business", "sale ends", "use code"];
/** Above this many page likes it's a big brand with its own video team. */
export const MAX_LIKES = 50_000;
/** Ads read per search: about 15 to 20 different pages. */
const PER_SEARCH = 60;
/** The Ad Library's country codes: ISO 3166, so the UK is GB. */
const adCountry = (country: string) => (country === "UK" ? "GB" : country);

export const searchUrl = (country: string, words: string) =>
  `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${adCountry(country)}&q=${encodeURIComponent(words)}&search_type=keyword_unordered&media_type=image`;

/** Ads-first is on while the AI video ads offer is on, an Apify token is set and online stores are on the trade list. */
export const adsFirst = (trades: string[]) => trades.some((t) => /^online store$/i.test(t)) && offerOn("ai_video") && apifyAvailable() && searchesLeft() > 0;

const today = () => new Date().toISOString().slice(0, 10);
const usedKey = () => `adStoresSearches:${today()}`;
export const searchesLeft = () => lim("finder.adSearchesPerDay") - Number(db.getSetting(usedKey()) ?? 0);
const nextWord = (country: string) => {
  const key = `adStoresWord:${country}`;
  const i = Number(db.getSetting(key) ?? 0) || 0;
  db.setSetting(key, String((i + 1) % AD_WORDS.length));
  return AD_WORDS[i % AD_WORDS.length];
};

/** One store per page: its own website from the ad's link, its Facebook page, small enough. */
export function storesFrom(items: any[], country: string): Place[] {
  const out = new Map<string, Place>();
  for (const x of items) {
    const s = x?.snapshot ?? {};
    const page = String(x?.page_id ?? s.page_id ?? "");
    const name = String(x?.page_name ?? s.page_name ?? "").trim();
    const likes = Number(s.page_like_count ?? 0);
    const link = String(s.link_url ?? s.cards?.[0]?.link_url ?? "");
    if (!page || !name || out.has(page) || likes > MAX_LIKES || x?.page_is_deleted) continue;
    let host = "";
    try {
      host = new URL(link).hostname.replace(/^www\./, "");
    } catch {}
    if (!host || !ownDomain(`https://${host}`) || /(?:^|\.)(?:fb|facebook|instagram|amazon|etsy|ebay|tiktok|linktr|shopify)\.[a-z.]+$/.test(host) || host.endsWith(".myshopify.com")) continue;
    const facebook = String(s.page_profile_uri ?? "") || `https://www.facebook.com/${page}`;
    out.set(page, { name, website: `https://${host}`, city: "", country, trade: "Online store", id: `fb:${page}`, category: "meta_ads_advertiser", facebook });
  }
  return [...out.values()];
}

/** Stores from one Ad Library search in this country. Counts against the day's searches (Settings → Limits). */
async function read(country: string): Promise<Place[]> {
  if (searchesLeft() <= 0) return [];
  db.setSetting(usedKey(), String(Number(db.getSetting(usedKey()) ?? 0) + 1));
  const words = nextWord(country);
  const r = await runActor<any>(ACTORS.metaAds, { urls: [{ url: searchUrl(country, words) }], count: PER_SEARCH, limitPerSource: PER_SEARCH, scrapeAdDetails: false }, { timeoutSec: 180, memoryMb: 512, maxItems: PER_SEARCH + 10 });
  const stores = storesFrom(r.items, country);
  console.log(`[ad stores] ${country} "${words}": ${r.items.length} ads, ${stores.length} stores, $${r.costUsd.toFixed(3)}`);
  return stores;
}
export const adStores = { read };
