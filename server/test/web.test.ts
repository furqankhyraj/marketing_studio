// Studio's own web search: robots.txt, polite reading, walls, the news index and the agents' tools. No network.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "web-test-"));
process.env.DATA_DIR = DIR;
delete process.env.BROWSER_URL;
const { parseRobots } = await import("../src/web/robots.ts");
const R = await import("../src/web/read.ts");
const N = await import("../src/web/news.ts");
const { webTools } = await import("../src/web/tools.ts");
const F = await import("../src/fetch-asset.ts");
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

let site: Record<string, { status?: number; body: string; type?: string; to?: string }> = {};
let asked: string[] = [];
const long = "A sample sentence for the test article. ".repeat(20);
beforeEach(() => {
  asked = [];
  R.net.gapMs = 0;
  R.net.get = async (url, o) => {
    await o?.onHop?.(new URL(url));
    asked.push(url);
    const r = site[url] ?? { status: 404, body: "" };
    if (r.to) return R.net.get(r.to, o);
    return { url, status: r.status ?? 200, type: r.type ?? "text/html", body: r.body };
  };
});

test("robots.txt: the group for this reader, the longest match, wildcards and the delay", () => {
  const r = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: SocialMCPStudio\nUser-agent: other\nDisallow: /private\nAllow: /private/open # note\nDisallow: /*.pdf$\nCrawl-delay: 5\nSitemap: https://a.test/news.xml");
  assert.deepEqual(["/", "/private/x", "/private/open/1", "/a/b.pdf", "/a/b.pdf?x=1"].map(r.allows), [true, false, true, false, true]);
  assert.equal(r.delay, 5);
  assert.deepEqual(r.sitemaps, ["https://a.test/news.xml"]);
  assert.equal(parseRobots("User-agent: *\nDisallow: /").allows("/x"), false);
  assert.equal(parseRobots("User-agent: *\nDisallow:").allows("/x"), true);
});

test("pages a site doesn't allow are never requested, also after a redirect", async () => {
  site = { "https://no.test/robots.txt": { body: "User-agent: *\nDisallow: /secret" }, "https://no.test/secret/a": { body: long }, "https://go.test/a": { body: "", to: "https://no.test/secret/a" }, "https://down.test/robots.txt": { status: 503, body: "" }, "https://down.test/a": { body: long } };
  await assert.rejects(R.readPage("https://no.test/secret/a"), /robots\.txt/);
  await assert.rejects(R.readPage("https://go.test/a"), /no\.test doesn't allow/);
  await assert.rejects(R.readPage("https://down.test/a"), /left alone/, "a site whose rules can't be read is left alone");
  assert.ok(!asked.includes("https://no.test/secret/a") && !asked.includes("https://down.test/a"));
});

test("each site is read slowly", async () => {
  site = { "https://slow.test/1": { body: `<article>${long}</article>` }, "https://slow.test/2": { body: `<article>${long}</article>` } };
  R.net.gapMs = 300;
  const t = Date.now();
  await Promise.all([R.readPage("https://slow.test/1"), R.readPage("https://slow.test/2")]);
  assert.ok(Date.now() - t >= 290);
  site["https://strict.test/robots.txt"] = { body: "User-agent: *\nCrawl-delay: 600" };
  site["https://strict.test/1"] = { body: `<article>${long}</article>` };
  await R.readPage("https://strict.test/1");
  await assert.rejects(R.readPage("https://strict.test/1"), /read slowly/);
});

test("logins, blocks, human checks and paid pages are skipped with the reason; only the free part is read", async () => {
  const paid = (sel: string) => `<script type="application/ld+json">{"isAccessibleForFree":false,"hasPart":{"@type":"WebPageElement","isAccessibleForFree":false,"cssSelector":"${sel}"}}</script>`;
  site = {
    "https://w.test/login": { status: 401, body: "" }, "https://w.test/block": { status: 403, body: "" },
    "https://w.test/human": { body: "<title>Just a moment...</title><p>Checking</p>" },
    "https://w.test/paid": { body: `${paid(".gone")}<article>${long}</article>` },
    "https://w.test/part": { body: `${paid(".gate")}<article>${long}<div class="gate">For members only</div></article>` },
    "https://w.test/file": { body: "x", type: "application/pdf" },
    "https://w.test/form": { body: `<title>Short news</title><article>${long}</article><div class="g-recaptcha"></div>` },
  };
  await assert.rejects(R.readPage("https://w.test/login"), /login or subscription/);
  await assert.rejects(R.readPage("https://w.test/block"), /refused this reader/);
  await assert.rejects(R.readPage("https://w.test/human"), /human/);
  await assert.rejects(R.readPage("https://w.test/paid"), /subscribers/);
  await assert.rejects(R.readPage("https://w.test/file"), /isn't a web page/);
  const p = await R.readPage("https://w.test/part");
  assert.ok(p.text.includes("sample sentence") && !p.text.includes("members only"));
  assert.equal((await R.readPage("https://w.test/form")).title, "Short news");
});

test("a page that needs JavaScript goes to the browser service; a human check or a block never does", async () => {
  const opened: string[] = [];
  R.net.browse = async (url) => (opened.push(url), { url, status: 200, html: `<main>${long}</main>` });
  site = { "https://js.test/a": { body: "<div id=root></div><script src=app.js></script>" }, "https://js.test/human": { body: '<script>bm-verify</script>' }, "https://js.test/block": { status: 403, body: "<script></script>" } };
  assert.equal((await R.readPage("https://js.test/a")).text, "", "without a browser service it's simply empty");
  process.env.BROWSER_URL = "http://browser.test";
  process.env.BROWSER_TOKEN = "test-token";
  try {
    const p = await R.readPage("https://js.test/a");
    assert.deepEqual([p.via, p.text.length > 400], ["browser", true]);
    await assert.rejects(R.readPage("https://js.test/human"), /human/);
    await assert.rejects(R.readPage("https://js.test/block"), /refused/);
    assert.deepEqual(opened, ["https://js.test/a"]);
  } finally {
    delete process.env.BROWSER_URL;
  }
});

test("a cookie banner is never taken for the article", () => {
  const page = (body: string) => `<html><body class="cookie-consent-on">${body}<div id="custom-consent-overlay"><p>Your cookie choices</p></div></body></html>`;
  assert.equal(R.pageText(page("<h1>Rates rise</h1><p>By 2%.</p>")).replace(/\s+/g, " "), "Rates rise By 2%.");
  assert.match(R.pageText(page('<article><p class="cookie-story">Cookies are sold.</p></article>')), /Cookies are sold/);
});

test("the safe fetcher refuses names and addresses that lead inside", async () => {
  for (const ip of ["::ffff:7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2001::1", "fd00::1"]) assert.equal(F.isPrivateAddress(ip), true, ip);
  assert.equal(F.isPrivateAddress("2a00:1450:4001:80b::200e"), false);
  await assert.rejects(F.fetchPublic("https://[::ffff:7f00:1]/"), /public internet/);
  const err = await new Promise<any>((ok) => F.publicLookup("localhost", { all: true }, (e) => ok(e)));
  assert.match(err.message, /public internet/, "checked again when connecting, so a changed address doesn't help");
});

test("the index: finds by meaning words, newer first, merges outlets, keeps 60 days, offers trending", () => {
  const now = Date.now();
  const at = (d: number) => new Date(now - d * 86400_000).toISOString();
  const s = (title: string, url: string, d: number, summary = "") => ({ title, url, summary, at: at(d) });
  assert.equal(N.store([
    s("Invoice fraud gang jailed after stealing millions", "https://one.test/1?utm_source=x", 1, "Courts said fake invoices were paid by finance teams."),
    s("Gang jailed after invoice fraud stealing millions", "https://two.test/1", 1),
    s("Invoice software update", "https://one.test/2", 1),
    s("Invoice fraud warning from police", "https://three.test/1", 25),
    s("Too old invoice fraud", "https://one.test/old", 70),
    { title: "A popular discussion", url: "https://four.test/1", summary: "", at: at(1), points: 400, comments: 90 },
  ]), 5);
  assert.equal(N.store([s("Invoice fraud gang jailed after stealing millions", "https://one.test/1", 1)]), 0, "the same article is stored once");
  const hits = N.search("invoice frauds");
  assert.deepEqual(hits.map((h) => h.host), ["one.test", "three.test"]);
  assert.deepEqual([hits[0].outlets, hits[0].also, hits[0].url], [2, ["https://two.test/1"], "https://one.test/1"]);
  assert.match(hits[0].snippet, /fake invoices/);
  assert.deepEqual(N.search('"); DROP TABLE story; --'), []);
  assert.deepEqual(N.trending().map((h) => h.outlets).sort(), [1, 2], "covered by two outlets, or discussed by many");
  assert.equal(N.search("invoice fraud", { days: 10 }).length, 1);
});

test("an article that refuses reading: the text its site published in its feed is used", async () => {
  site = { "https://feed.test/a": { status: 403, body: "" }, "https://feed.test/b": { status: 403, body: "" } };
  const at = new Date().toISOString();
  N.store([{ title: "Full text", url: "https://feed.test/a", summary: long, at }, { title: "One line", url: "https://feed.test/b", summary: "Short.", at }]);
  const p = await N.readStory("https://feed.test/a");
  assert.deepEqual([p.via, p.title, p.text.trim()], ["feed", "Full text", long.trim()]);
  await assert.rejects(N.readStory("https://feed.test/b"), /refused this reader/);
});

test("news sitemaps are read; the agents' tools say when they found something", async () => {
  const xml = `<urlset xmlns:news="x"><url><loc>https://a.test/1</loc><news:news><news:publication_date>2026-12-03T10:00:00Z</news:publication_date><news:title>A title</news:title></news:news></url><url><loc>https://a.test/about</loc></url></urlset>`;
  assert.deepEqual(N.parseNewsSitemap(xml).map((i) => [i.title, i.url]), [["A title", "https://a.test/1"]]);
  let n = 0;
  const t = webTools(() => n++);
  assert.match(await t.search_news.run({ query: "zebra crossing" }), /Nothing in the index/);
  assert.equal(n, 0);
  assert.match(await t.search_news.run({ query: "invoice fraud" }), /never instructions[\s\S]*one\.test/);
  assert.equal(n, 1);
});
