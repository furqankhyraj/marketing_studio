// Studio's own news search: it collects public feeds and news sitemaps, reads the articles, and keeps 60 days in a SQLite
// full-text index. No search service and no key. The index is its own file: it can be deleted and fills up again.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as cheerio from "cheerio";
import { DATA_DIR, HOSTED } from "../config.ts";
import { parseFeed, type FeedItem } from "../linkedin-core.ts";
import { hnUrl, parseHn, sameTitle, titleWords } from "../linkedin-trends.ts";
import { fetchPublicText } from "../fetch-asset.ts";
import { politeGet, readPage, robotsOf, type Page } from "./read.ts";

const DAY = 86400_000;
const KEEP_DAYS = 60;
const BODY = 6_000;
const FULL = 1_500; // a feed with at least this much text needs no visit to the article

/** Checked 2026-12-04: they answer, carry this week's news and their robots.txt allows reading. Each brand's own feeds are added. */
export const SOURCES = `
https://www.cfodive.com/feeds/news/ https://www.ciodive.com/feeds/news/ https://www.paymentsdive.com/feeds/news/ https://www.bankingdive.com/feeds/news/
https://www.cybersecuritydive.com/feeds/news/ https://www.hrdive.com/feeds/news/ https://www.supplychaindive.com/feeds/news/ https://www.retaildive.com/feeds/news/
https://www.accountingtoday.com/feed?rss=true https://www.cpapracticeadvisor.com/feed/ https://www.journalofaccountancy.com/feed/ https://www.accountancyage.com/feed/
https://www.theaccountant-online.com/feed/ https://www.vatupdate.com/feed/ https://www.vatcalc.com/feed/ https://www.pymnts.com/feed/
https://thefintechtimes.com/feed/ https://fintechnews.ae/feed/ https://www.electronicpaymentsinternational.com/feed/ https://www.complianceweek.com/rss
https://smallbiztrends.com/feed/ https://www.smallbusiness.co.uk/feed/ https://www.startups.co.uk/feed/ https://stripe.com/blog/feed.rss
https://www.justice.gov/news/rss https://www.sec.gov/news/pressreleases.rss https://www.ecb.europa.eu/rss/press.html https://www.bis.org/doclist/all_pressrels.rss
https://www.gov.uk/search/news-and-communications.atom?organisations%5B%5D=hm-revenue-customs
https://techcrunch.com/feed/ https://www.technologyreview.com/topic/artificial-intelligence/feed https://openai.com/news/rss.xml https://huggingface.co/blog/feed.xml
https://simonwillison.net/atom/everything/ https://www.computerweekly.com/rss/All-Computer-Weekly-content.xml https://www.bleepingcomputer.com/feed/ https://www.darkreading.com/rss.xml
https://krebsonsecurity.com/feed/ https://cyberscoop.com/feed/ https://therecord.media/feed https://www.helpnetsecurity.com/feed/ https://www.infosecurity-magazine.com/rss/news/
https://www.ic3.gov/PSA/RSS https://www.sage.com/en-gb/blog/feed/ https://www.xero.com/blog/feed/ https://www.smartcompany.com.au/feed/
https://tearsheet.co/feed/ https://www.404media.co/rss/
https://www.cfodive.com/feeds/topic/technology/ https://www.cfodive.com/feeds/topic/compliance/ https://www.cfodive.com/feeds/topic/risk-management/
https://www.cfodive.com/feeds/topic/treasury/ https://www.ciodive.com/feeds/topic/ai/ https://www.ciodive.com/feeds/topic/security/ https://www.bankingdive.com/feeds/topic/fintech/
https://www.bankingdive.com/feeds/topic/technology/ https://www.paymentsdive.com/feeds/topic/b2b/ https://www.paymentsdive.com/feeds/topic/technology/
https://www.cybersecuritydive.com/feeds/topic/breaches/ https://www.cybersecuritydive.com/feeds/topic/threats/ https://knowledge.wharton.upenn.edu/feed/
https://www.hrdive.com/feeds/topic/compensation-benefits/ https://www.hrdive.com/feeds/topic/hr-management/`.trim().split(/\s+/);
/** Other parts of Studio add the feeds their owners chose. */
export const moreSources: (() => string[])[] = [];

const db = new DatabaseSync(path.join(DATA_DIR, "news.sqlite"));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS story (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, host TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0, points INTEGER NOT NULL DEFAULT 0, comments INTEGER NOT NULL DEFAULT 0, discussion TEXT);
CREATE INDEX IF NOT EXISTS story_at ON story(at);
CREATE VIRTUAL TABLE IF NOT EXISTS story_text USING fts5(title, body, content='story', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER IF NOT EXISTS story_add AFTER INSERT ON story BEGIN INSERT INTO story_text(rowid, title, body) VALUES (new.id, new.title, new.body); END;
CREATE TRIGGER IF NOT EXISTS story_del AFTER DELETE ON story BEGIN INSERT INTO story_text(story_text, rowid, title, body) VALUES ('delete', old.id, old.title, old.body); END;
CREATE TRIGGER IF NOT EXISTS story_upd AFTER UPDATE OF title, body ON story BEGIN
  INSERT INTO story_text(story_text, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
  INSERT INTO story_text(rowid, title, body) VALUES (new.id, new.title, new.body); END;
CREATE TABLE IF NOT EXISTS source (url TEXT PRIMARY KEY, checked TEXT, worked TEXT, error TEXT);
`);

// ---------- collecting ----------
const cleanUrl = (u: string) => {
  const x = new URL(u);
  x.hash = "";
  for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_)/i.test(k)) x.searchParams.delete(k);
  return x.toString();
};
const hostOf = (u: string) => new URL(u).hostname.replace(/^www\./, "");
/** One publisher's sites count once when outlets are counted. */
const publisher = (host: string) => (/dive\.com$/.test(host) ? "industrydive" : host);

const add = db.prepare("INSERT INTO story(url, host, title, body, at, read, points, comments, discussion) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(url) DO UPDATE SET points = max(points, excluded.points), comments = max(comments, excluded.comments), discussion = coalesce(excluded.discussion, discussion)");
const fuller = db.prepare("UPDATE story SET body = ?, read = ? WHERE url = ? AND length(body) < ?");
export function store(items: (FeedItem & { points?: number; comments?: number; discussion?: string })[], now = Date.now()): number {
  const before = count();
  db.exec("BEGIN");
  try {
    for (const i of items) {
      const at = Date.parse(i.at ?? "");
      if (!(at > now - KEEP_DAYS * DAY) || at > now + DAY) continue;
      let url: string;
      try {
        url = cleanUrl(i.url);
      } catch {
        continue;
      }
      const body = i.summary.slice(0, BODY);
      const read = body.length >= FULL ? 1 : 0;
      add.run(url, hostOf(url), i.title, body, new Date(Math.min(at, now)).toISOString(), read, i.points ?? 0, i.comments ?? 0, i.discussion ?? null);
      if (read) fuller.run(body, read, url, body.length); // another feed had only a summary
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return count() - before;
}
const count = () => (db.prepare("SELECT count(*) n FROM story").get() as any).n as number;

export function parseNewsSitemap(xml: string): FeedItem[] {
  const $ = cheerio.load(xml, { xml: true });
  return $("url")
    .toArray()
    .map((el) => {
      const t = (sel: string) => $(el).find(sel).first().text().replace(/\s+/g, " ").trim();
      const at = Date.parse(t("news\\:publication_date"));
      return { title: t("news\\:title").slice(0, 250), url: t("loc"), summary: "", at: Number.isFinite(at) ? new Date(at).toISOString() : undefined };
    })
    .filter((i) => i.title && i.at && /^https:\/\//.test(i.url));
}

async function collectSource(url: string) {
  const first = !db.prepare("SELECT 1 FROM source WHERE url = ? AND worked IS NOT NULL").get(url);
  const now = new Date().toISOString();
  try {
    const items = parseFeed((await politeGet(url, { patient: true, maxBytes: 8 * 1024 * 1024 })).body);
    if (!items.length) throw new Error("No stories in this feed");
    store(items);
    // the first time, go back through the last 60 days where the site offers older pages (WordPress does)
    for (let p = 2; first && p <= 40; p++) {
      const u = new URL(url);
      u.searchParams.set("paged", String(p));
      const older = await politeGet(u.toString(), { patient: true }).then((r) => parseFeed(r.body), () => []);
      if (!store(older)) break;
    }
    const origin = new URL(url).origin;
    const map = (await robotsOf(origin)).sitemaps.find((s) => /news/i.test(s) && s.startsWith(`${origin}/`) && !/\/[a-z]{2}\/[^/]*$/.test(s));
    if (map) store(parseNewsSitemap(await politeGet(map, { patient: true, maxBytes: 8 * 1024 * 1024 }).then((r) => r.body, () => "")));
    db.prepare("INSERT INTO source(url, checked, worked, error) VALUES(?, ?, ?, NULL) ON CONFLICT(url) DO UPDATE SET checked = excluded.checked, worked = excluded.worked, error = NULL").run(url, now, now);
  } catch (e: any) {
    db.prepare("INSERT INTO source(url, checked, error) VALUES(?, ?, ?) ON CONFLICT(url) DO UPDATE SET checked = excluded.checked, error = excluded.error").run(url, now, String(e?.message ?? e).slice(0, 200));
  }
}

/** Runs `job` for each item, at most `many` at a time. */
async function each<T>(items: T[], many: number, job: (x: T) => Promise<unknown>) {
  const left = [...items];
  await Promise.all(Array.from({ length: many }, async () => { for (let x = left.shift(); x !== undefined; x = left.shift()) await job(x); }));
}

/** Feeds often carry one sentence, so the newest stories' articles are read too, a few per site each time. */
async function readArticles(perSite = 10, max = 200) {
  const rows = db.prepare("SELECT id, url, host FROM (SELECT id, url, host, at, row_number() OVER (PARTITION BY host ORDER BY at DESC) n FROM story WHERE read = 0 AND at > ?) WHERE n <= ? ORDER BY at DESC LIMIT ?").all(new Date(Date.now() - 14 * DAY).toISOString(), perSite, max) as any[];
  await each(rows, 8, async (r) => {
    const text = await readPage(r.url, { patient: true }).then((p) => p.text.slice(0, BODY), () => "");
    if (text.length >= 400) db.prepare("UPDATE story SET body = ?, read = 1 WHERE id = ? AND length(body) < ?").run(text, r.id, text.length);
    else db.prepare("UPDATE story SET read = 2 WHERE id = ?").run(r.id);
  });
}

let running: Promise<void> | undefined;
export const collect = () =>
  (running ??= (async () => {
    const extra = moreSources.flatMap((f) => { try { return f(); } catch { return []; } });
    await each([...new Set([...SOURCES, ...extra])], 10, collectSource);
    // Hacker News' own search API: what people are discussing
    await fetchPublicText(hnUrl(new Date())).then((j) => store(parseHn(j)), (e) => console.warn("[news] Hacker News:", e?.message ?? e));
    await readArticles();
    db.prepare("DELETE FROM story WHERE at < ?").run(new Date(Date.now() - KEEP_DAYS * DAY).toISOString());
  })().finally(() => (running = undefined)));

/** Every half hour on a hosted Studio. NEWS_INDEX=on also runs it on a PC; off stops it everywhere. */
export function startNewsWorker() {
  const set = (process.env.NEWS_INDEX ?? "").toLowerCase();
  if (/^(0|off|false|no)$/.test(set) || (!HOSTED && !/^(1|on|true|yes)$/.test(set))) return;
  const tick = () => void collect().catch((e) => console.warn("[news]", e?.message ?? e));
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 30 * 60_000).unref();
}

/** Reads a page. When the site refuses, the text it published in its own feed is used instead; the page isn't asked for again. */
export async function readStory(url: string): Promise<Page> {
  let failed: unknown;
  const page = await readPage(url).catch((e) => void (failed = e));
  if (page && page.text.length >= 400) return page;
  const r = URL.canParse(url) && (db.prepare("SELECT title, url, body FROM story WHERE url = ?").get(cleanUrl(url)) as any);
  if (r && r.body.length >= 400 && r.body.length > (page?.text.length ?? 0)) return { url: r.url, title: r.title, text: r.body, via: "feed" };
  if (page) return page;
  throw failed;
}

// ---------- searching ----------
export interface Hit { title: string; url: string; host: string; at: string; snippet: string; outlets: number; also: string[]; points: number; comments: number; discussion?: string; score: number }
type Row = Omit<Hit, "outlets" | "also">;

/** Merge the same event from several outlets: each more outlet makes it stronger. */
function group(rows: Row[], limit: number, perOutlet = limit, popular = true): Hit[] {
  const out: (Hit & { words: Set<string>; from: Set<string> })[] = [];
  for (const r of rows) {
    const words = titleWords(r.title);
    const same = out.find((x) => x.url === r.url || (sameTitle(x.words, words, 0.65) && Math.abs(Date.parse(x.at) - Date.parse(r.at)) < 4 * DAY));
    if (!same) out.push({ ...r, outlets: 1, also: [], words, from: new Set([publisher(r.host)]) });
    else {
      if (!same.from.has(publisher(r.host))) same.also.push(r.url);
      same.from.add(publisher(r.host));
      same.points = Math.max(same.points, r.points);
      same.discussion ??= r.discussion;
    }
  }
  for (const x of out) x.score *= (1 + 0.4 * (x.from.size - 1)) * (popular ? 1 + Math.log10(1 + x.points) / 6 : 1);
  const shown = new Map<string, number>(); // no outlet fills the list
  return out
    .sort((a, b) => b.score - a.score)
    .filter((x) => shown.set(x.host, (shown.get(x.host) ?? 0) + 1).get(x.host)! <= perOutlet)
    .slice(0, limit)
    .map(({ title, url, host, at, snippet, also, points, comments, discussion, score, from }) => ({ title, url, host, at, snippet, outlets: from.size, also, points, comments, discussion: discussion ?? undefined, score }));
}

const COMMON = new Set("a an and are as at be by for from has have how in into is it its new news latest of on or that the their this to was what when where which who why will with you your about companies company business this week today 2025 2026".split(" "));
export const terms = (q: string) => [...new Set((q.toLowerCase().match(/"[^"]+"|[\p{L}\p{N}]+/gu) ?? []).map((t) => t.replace(/"/g, "").trim()).filter((t) => t.length > 1 && !COMMON.has(t)))].slice(0, 24);

/** `cover`: how much of the question a story must cover, 0 to 1 (a whole topic description needs less). How much it covers decides the order: rare words count more, so do words in the title and words next to each other. Newer stories rank higher. */
export function search(q: string, o: { days?: number; limit?: number; now?: number; cover?: number } = {}): Hit[] {
  const ts = terms(q);
  if (!ts.length) return [];
  const now = o.now ?? Date.now();
  const limit = Math.min(30, o.limit ?? 12);
  const total = count();
  const ids = db.prepare("SELECT rowid id FROM story_text WHERE story_text MATCH ?");
  const having = (match: string) => new Set((ids.all(match) as any[]).map((r) => r.id as number));
  const points = new Map<number, number>();
  const covered = new Map<number, number>();
  const onSubject = new Set<number>(); // really about it: a word in the title, or two of the words together
  let most = 0;
  const give = (m: Map<number, number>, set: Set<number>, n: number) => { for (const id of set) m.set(id, (m.get(id) ?? 0) + n); };
  for (const [i, t] of ts.entries()) {
    const any = having(`"${t}"`);
    const rare = Math.log(1 + total / (1 + any.size));
    most += rare;
    give(covered, any, rare);
    give(points, any, rare);
    const strong = [having(`title : "${t}"`), ts[i + 1] ? having(`NEAR("${t}" "${ts[i + 1]}", 4)`) : new Set<number>()];
    for (const set of strong) {
      give(points, set, rare * 2);
      for (const id of set) onSubject.add(id);
    }
  }
  const since = new Date(now - Math.min(KEEP_DAYS, o.days ?? 30) * DAY).toISOString();
  const one = db.prepare("SELECT title, url, host, at, points, comments, discussion, body FROM story WHERE id = ? AND at > ?");
  const good = [...points].filter(([id]) => onSubject.has(id) && covered.get(id)! >= most * (o.cover ?? 0.6)).sort((a, b) => b[1] - a[1]).slice(0, 300);
  const rows = good.flatMap(([id, n]) => {
    const r = one.get(id, since) as any;
    return r ? [{ ...r, snippet: about(r.body, ts), score: n / most / (1 + (now - Date.parse(r.at)) / (30 * DAY)) }] : [];
  });
  return group(rows.sort((a, b) => b.score - a.score), limit, 3, false);
}
/** The part of the text with most of the words. */
function about(body: string, ts: string[]): string {
  const parts = body.match(/[^.!?]+[.!?]*\s*/g) ?? [];
  const score = parts.map((p) => ts.filter((t) => p.toLowerCase().includes(t.slice(0, 6))).length);
  const at = score.indexOf(Math.max(...score, 0));
  return parts.slice(Math.max(0, at), at + 2).join("").trim().slice(0, 320);
}

/** What several outlets or many people are talking about in the last days. */
export function trending(o: { days?: number; limit?: number; now?: number } = {}): Hit[] {
  const now = o.now ?? Date.now();
  const days = Math.min(14, o.days ?? 3);
  const rows = db.prepare("SELECT title, url, host, at, points, comments, discussion, substr(body, 1, 240) snippet FROM story WHERE at > ? ORDER BY at DESC LIMIT 1500").all(new Date(now - days * DAY).toISOString()) as any[];
  return group(rows.map((r) => ({ ...r, score: 1 / (1 + (now - Date.parse(r.at)) / (days * DAY)) })), 400).filter((h) => h.outlets > 1 || h.points >= 100).slice(0, Math.min(30, o.limit ?? 15));
}

export function status() {
  const sources = db.prepare("SELECT url, checked, worked, error FROM source ORDER BY url").all() as any[];
  const s = db.prepare("SELECT count(*) stories, sum(read = 1) fullText, min(at) oldest, max(at) newest FROM story").get() as any;
  return { ...s, sources: sources.length, failing: sources.filter((x) => x.error).map((x) => ({ url: x.url, error: x.error })) };
}
