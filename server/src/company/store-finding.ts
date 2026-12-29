// Quality emails (owner, 24 Dec 2026): a few emails a day to online stores, each about one real gap found on that store, instead of
// hundreds that open with any fact from the website. The gap is found by code, not guessed by a writer: a product the store itself
// puts first, whose page has photos but no video. It comes from Shopify's own public product data, so it can be proven. Nothing
// found, no email.
import * as cheerio from "cheerio";
import { htmlToText } from "../answer-core.ts";
import type { Lead, StoreFinding } from "../../../shared/company.ts";
import { politeGet } from "../web/read.ts";
import { domainOf } from "./lead-site.ts";

/** Countries a quality email goes to: English-speaking ones Studio may already email. */
export const QUALITY_COUNTRIES = ["US", "UK", "CA", "AU", "NZ", "IE"];
export const qualityFits = (l: Pick<Lead, "trade" | "country" | "signals">) => /^online store$/i.test(l.trade) && l.signals?.platform === "Shopify" && QUALITY_COUNTRIES.includes(l.country);

const CCTLD: Record<string, RegExp> = { UK: /\.uk$/, CA: /\.ca$/, AU: /\.au$/, NZ: /\.nz$/, IE: /\.ie$/ };
/** Where the store itself is, from Shopify's public shop data ("UK" for GB). A store found through its ads only carries the country the ads
 *  run in: on 28 Dec 2026 shops in Italy, India and Slovenia were written to as US ones. Without that data, its own country domain counts;
 *  otherwise "?", which fits no lead. Throws when it couldn't be read this time. */
export async function storeCountry(website: string): Promise<string> {
  const { origin, hostname } = new URL(website.replace(/^http:/i, "https:"));
  const own = Object.keys(CCTLD).find((c) => CCTLD[c].test(hostname)) ?? "?";
  const r = await politeGet(`${origin}/meta.json`, { patient: true, maxWaitMs: 30_000 }).catch((e) => {
    if (own !== "?") return undefined;
    throw e;
  });
  try {
    const c = JSON.parse(r!.body).country;
    if (typeof c === "string" && /^[A-Z]{2}$/.test(c)) return c === "GB" ? "UK" : c;
  } catch {}
  return own;
}

/** Products read per store, the store's own first ones. */
const LOOK_AT = 6;
const MIN_PHOTOS = 3;
const MIN_ABOUT = 80; // characters: less than this says too little about the product for an idea of its own
/** Not a product a video ad could show. */
const NOT_A_PRODUCT = /\b(?:gift ?cards?|e-?gift|vouchers?|samples?|swatch(?:es)?|grab bag|mystery|bundle|deposit|warranty|insurance|protection|shipping|donation|subscription|club|tickets?|seconds)\b/i;
/** A video in the page itself, which the product data doesn't list: a player, a file or a shoppable-video app. */
const VIDEO = /<video\b|<model-viewer\b|youtube(?:-nocookie)?\.com\/(?:embed|watch)|youtu\.be\/|player\.vimeo\.com|\.(?:mp4|m3u8|webm)\b|tolstoy|videowise|firework|vidjet|tiktok\.com\/embed/i;

type Product = { title: string; photos: number; video: boolean; about: string; available: boolean };
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** One product from the store's public product data, or undefined when the data can't show whether it has a video. */
export function productFrom(body: string): Product | undefined {
  let p: any;
  try {
    p = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!p?.title || !Array.isArray(p.media)) return undefined; // no media list: "no video" couldn't be proven
  return {
    title: clean(String(p.title)),
    photos: p.media.filter((m: any) => m?.media_type === "image").length,
    video: p.media.some((m: any) => m?.media_type && m.media_type !== "image"),
    about: clean(htmlToText(String(p.description ?? ""))).slice(0, 1200),
    available: p.available === true,
  };
}
/** Product addresses on a page, in the page's order. */
export function handlesOn(html: string): string[] {
  const $ = cheerio.load(html);
  const out = new Set<string>();
  for (const a of $("a[href*='/products/']").toArray()) {
    const h = /\/products\/([^/?#]+)/.exec($(a).attr("href") ?? "")?.[1];
    if (h && !/^(?:account|orders|checkout)$/.test(h)) out.add(h);
  }
  return [...out];
}
/** The best-seller page their home page links to. */
export function bestSellers(html: string, base: string): string | undefined {
  const $ = cheerio.load(html);
  for (const a of $("a[href*='/collections/']").toArray()) {
    const href = $(a).attr("href") ?? "";
    if (!/best-?sell|top-?sell|most-?popular/i.test(href) || !URL.canParse(href, base)) continue;
    const u = new URL(href, base);
    if (domainOf(u.hostname) === domainOf(new URL(base).hostname) && /^\/collections\/[^/]+\/?$/.test(u.pathname)) return `${u.origin}${u.pathname}`;
  }
}

/** The gap, or undefined when there is none that can be proven. Throws only when their website can't be read at all. */
export async function findGap(website: string): Promise<StoreFinding | undefined> {
  const home = await politeGet(website.replace(/^http:/i, "https:"), { patient: true, maxWaitMs: 120_000 });
  const origin = new URL(home.url).origin;
  const read = async (url: string) => {
    try {
      const r = await politeGet(url, { patient: true, maxWaitMs: 30_000 });
      return domainOf(new URL(r.url).hostname) === domainOf(new URL(origin).hostname) ? r.body : undefined;
    } catch {
      return undefined; // one page that won't load only means one product less to look at
    }
  };
  const best = bestSellers(home.body, home.url);
  const top = best ? handlesOn((await read(best)) ?? "") : [];
  const from: StoreFinding["from"] = top.length ? "best sellers" : "home page";
  const handles = (top.length ? top : handlesOn(home.body)).slice(0, LOOK_AT);
  let gap: (Product & { url: string }) | undefined;
  let other: string | undefined; // a product of theirs that does have a video: they already see the use of one
  for (const h of handles) {
    if (gap && other) break;
    const p = productFrom((await read(`${origin}/products/${h}.js`)) ?? "");
    if (!p || NOT_A_PRODUCT.test(p.title)) continue;
    if (p.video) {
      other ??= p.title;
      continue;
    }
    if (gap || !p.available || p.photos < MIN_PHOTOS || p.about.length < MIN_ABOUT) continue;
    const page = await read(`${origin}/products/${h}`);
    if (page === undefined || VIDEO.test(page)) continue; // unsure counts as "has one"
    gap = { ...p, url: `${origin}/products/${h}` };
  }
  return gap && { at: new Date().toISOString(), product: gap.title, url: gap.url, photos: gap.photos, about: gap.about, from, ...(other ? { other } : {}) };
}
/** What was found, in plain sentences: all the writer may say about the store, and what the check compares the email with. */
export const findingNotes = (f: StoreFinding) => [
  `The product: ${f.product}`,
  f.from === "best sellers" ? "It is one of the first products on the store's own best sellers page." : "It is one of the products on the store's home page.",
  `Its page has ${f.photos} photos and no video.`,
  f.other ? `Another product of theirs, ${f.other}, does have a video on its page.` : "",
  `What the store says about it: ${f.about}`,
].filter(Boolean).join("\n");
