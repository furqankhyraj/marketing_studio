// Reads public web pages for the agents. A plain request first; a page that only works with JavaScript goes to the separate
// browser service (browser/), if there is one. It follows robots.txt, reads each site slowly, and never works around a
// login, a paywall, a CAPTCHA or a block: the page is skipped and the reason is given.
import * as cheerio from "cheerio";
import { htmlToText } from "../answer-core.ts";
import { fetchPublic, type Fetched } from "../fetch-asset.ts";
import { parseRobots, type Robots } from "./robots.ts";

export interface Page { url: string; title: string; text: string; via: "page" | "browser" | "feed" }
/** Swappable in tests. */
export const net = { get: fetchPublic as (url: string, o?: Parameters<typeof fetchPublic>[1]) => Promise<Fetched>, browse: askBrowser, gapMs: 2_000 };

const HOUR = 3600_000;
const ENOUGH = 400; // characters: less than this isn't an article
const MAX_WAIT = 30_000;
const robots = new Map<string, { at: number; rules: Promise<Robots> }>();
const UNKNOWN: Robots = { allows: () => false, delay: 0, sitemaps: [] };

export function robotsOf(origin: string): Promise<Robots> {
  const known = robots.get(origin);
  if (known && Date.now() - known.at < 24 * HOUR) return known.rules;
  // no robots.txt means no rules; a server in trouble means stay away for now (RFC 9309)
  const rules = net.get(`${origin}/robots.txt`, { maxBytes: 1024 * 1024 }).then((r) => {
    if (r.status >= 500 || r.status === 429) throw new Error(`HTTP ${r.status}`);
    return parseRobots(r.status === 200 && !/^\s*</.test(r.body) ? r.body : "");
  }).catch(() => (robots.set(origin, { at: Date.now() - 23 * HOUR, rules: Promise.resolve(UNKNOWN) }), UNKNOWN));
  if (robots.size > 2000) robots.clear();
  robots.set(origin, { at: Date.now(), rules });
  return rules;
}

const next = new Map<string, number>(); // when each site may be asked again
/** Before every request: is it allowed, and is it this site's turn? */
async function knock(u: URL, patient: boolean, maxWaitMs = Infinity) {
  const r = await robotsOf(u.origin);
  if (r === UNKNOWN) throw new Error(`Couldn't check whether ${u.hostname} allows automated reading, so it's left alone`);
  if (!r.allows(u.pathname + u.search)) throw new Error(`${u.hostname} doesn't allow automated reading of this page (robots.txt)`);
  const now = Date.now();
  const at = Math.max(now, next.get(u.hostname) ?? 0);
  if (at - now > (patient ? maxWaitMs : MAX_WAIT)) throw new Error(`${u.hostname} wants to be read slowly: try again later`);
  if (next.size > 5000) for (const [h, t] of next) if (t < now) next.delete(h);
  next.set(u.hostname, at + Math.max(net.gapMs, r.delay * 1000));
  if (at > now) await new Promise((ok) => setTimeout(ok, at - now));
}

/** Any public text (a feed, a sitemap, a page's HTML), politely. `patient`: background work that can wait its turn. */
export async function politeGet(url: string, o: { patient?: boolean; maxBytes?: number; maxWaitMs?: number } = {}): Promise<Fetched> {
  const r = await net.get(url, { maxBytes: o.maxBytes, onHop: (u) => knock(u, !!o.patient, o.maxWaitMs) });
  const host = new URL(r.url).hostname;
  if (r.status === 401 || r.status === 402) throw new Error(`${host} needs a login or subscription`);
  if ([403, 429, 451, 503].includes(r.status)) throw new Error(`${host} refused this reader (HTTP ${r.status})`);
  if (r.status !== 200) throw new Error(`HTTP ${r.status} from ${host}`);
  return r;
}

const WALL = /cf-chl-|challenge-platform|<title>\s*(just a moment|attention required|access denied|are you a robot)|captcha-delivery|px-captcha|_Incapsula_Resource|g-recaptcha|h-captcha|bm-verify|_abck/i;
const PAID = /"isAccessibleForFree"\s*:\s*"?false/i;

/** The readable part of a page (`whole`: everything on it, not only its first article). Through HTML, not .text(): that glues neighbouring elements together and breaks word-for-word quotes. */
export function pageText(html: string, $ = cheerio.load(html), whole = false): string {
  $("script,style,noscript,nav,header,footer,aside,form,svg,template,[role=dialog]").remove();
  $("[id*=cookie i],[class*=cookie i],[id*=consent i],[class*=consent i]").not("html,body,:has(h1,article,main)").not("article *,main *").remove(); // cookie banners
  const text = (sel: string) => htmlToText($(sel).first().html() ?? "").replace(/\s+/g, " ").trim();
  return (!whole && text("article")) || text("main") || text("body");
}
/** Publishers mark the part that is for subscribers (schema.org). Only the free part is read. */
function dropPaidPart(html: string, $: cheerio.CheerioAPI): boolean {
  if (!PAID.test(html)) return true;
  const parts = (html.match(/\{[^{}]*"isAccessibleForFree"\s*:\s*"?false[^{}]*\}/gi) ?? []).map((p) => /"cssSelector"\s*:\s*"([^"]+)"/.exec(p)?.[1]).filter((x): x is string => !!x);
  let found = 0;
  for (const p of parts) {
    try {
      found += $(p).length;
      $(p).remove();
    } catch {
      /* not a selector */
    }
  }
  return found > 0;
}
function article(url: string, html: string, via: Page["via"]): Page {
  const host = new URL(url).hostname;
  const $ = cheerio.load(html);
  const title = ($('meta[property="og:title"]').attr("content") || $("title").first().text()).replace(/\s+/g, " ").trim().slice(0, 250);
  const free = dropPaidPart(html, $);
  const text = pageText(html, $);
  if (!free || (text.length < ENOUGH && PAID.test(html))) throw new Error(`${host} keeps this page for subscribers`);
  if (text.length < ENOUGH && WALL.test(html)) throw new Error(`${host} asks visitors to prove they're human`);
  return { url, title, text, via };
}

const env = (k: string) => (process.env[k] ?? "").trim();
export const browserReady = () => !!env("BROWSER_URL") && !!env("BROWSER_TOKEN");
/** The browser service opens the page and returns its HTML. It has no access to Studio. */
async function askBrowser(url: string): Promise<{ url: string; status: number; html: string }> {
  const res = await fetch(new URL("/read", env("BROWSER_URL")), { method: "POST", headers: { Authorization: `Bearer ${env("BROWSER_TOKEN")}`, "Content-Type": "application/json" }, body: JSON.stringify({ url }), signal: AbortSignal.timeout(45_000) });
  const r: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(r.error || `The browser couldn't open the page (HTTP ${res.status})`);
  return r;
}

export async function readPage(url: string, o: { patient?: boolean } = {}): Promise<Page> {
  const r = await politeGet(url, o);
  if (r.type && !/html|xml|text\/plain/i.test(r.type)) throw new Error(`This isn't a web page (${r.type.split(";")[0]})`);
  if (/text\/plain/i.test(r.type)) return { url: r.url, title: "", text: r.body.trim(), via: "page" };
  const page = article(r.url, r.body, "page");
  if (page.text.length >= ENOUGH || !browserReady() || !/<script/i.test(r.body)) return page;
  await knock(new URL(r.url), !!o.patient);
  const b = await net.browse(r.url);
  const to = new URL(b.url);
  if (!(await robotsOf(to.origin)).allows(to.pathname + to.search)) throw new Error(`${to.hostname} doesn't allow automated reading of this page (robots.txt)`);
  if (b.status !== 200) throw new Error(`HTTP ${b.status} from ${to.hostname}`);
  return article(b.url, b.html, "browser");
}
