// Reach: search words on a post (keyword line in the caption, keyword-first YouTube Shorts title) and the weekly
// keyword bank's parsers and run (the web is stubbed). No AI run anywhere.
// Run: cd server && node --import tsx --test test/reach.test.ts
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "reach-test-"));

const h = await import("../src/hashtags.ts");
const posts = await import("../src/posts.ts");
const kb = await import("../src/keyword-bank.ts");
const read = await import("../src/web/read.ts");
const db = await import("../src/db.ts");

test("normSeo: one line each, alt deduped against the keyword and capped at 3, empty → undefined", () => {
  assert.equal(h.normSeo(undefined), undefined);
  assert.equal(h.normSeo({ keyword: "  " }), undefined);
  const s = h.normSeo({ keyword: "Nazar ki dua\n", alt: ["nazar KI dua", "evil eye #protection", "نظر بد", "a", "b"], ytTitle: "<x> title" });
  assert.deepEqual(s, { keyword: "Nazar ki dua", alt: ["evil eye protection", "نظر بد", "a"], ytTitle: "x title" });
});

test("keywordLine: only the words the caption doesn't already say", () => {
  const seo = { keyword: "nazar ki dua", alt: ["evil eye protection", "نظر بد"] };
  assert.equal(h.keywordLine("نظر بد سے حفاظت کی دعا", seo), "nazar ki dua · evil eye protection");
  assert.equal(h.keywordLine("Nazar ki dua for your home. Evil eye protection. نظر بد", seo), "");
  assert.equal(h.keywordLine("anything", undefined), "");
});

test("fullCaption: keyword line sits between the caption and the hashtags; no seo = unchanged", () => {
  const base = { caption: "نظر بد سے حفاظت\n\nComment DUA", hashtags: ["nazarkidua", "evileye"], spec: {} } as any;
  assert.equal(posts.fullCaption(base), "نظر بد سے حفاظت\n\nComment DUA\n\n#nazarkidua #evileye");
  assert.equal(posts.fullCaption({ ...base, seo: { keyword: "nazar ki dua", alt: ["evil eye protection"] } }), "نظر بد سے حفاظت\n\nComment DUA\n\nnazar ki dua · evil eye protection\n\n#nazarkidua #evileye");
});

test("shortsTitle: keyword first unless it's already in the first 40 characters; ytTitle wins", () => {
  assert.equal(h.shortsTitle({ hook: "نظر لگ جائے تو یہ پڑھیں", seo: { keyword: "nazar ki dua" } }), "Nazar ki dua | نظر لگ جائے تو یہ پڑھیں");
  assert.equal(h.shortsTitle({ hook: "The nazar ki dua most people forget", seo: { keyword: "nazar ki dua" } }), "The nazar ki dua most people forget");
  assert.equal(h.shortsTitle({ hook: "Hook", seo: { keyword: "k", ytTitle: "Own title" } }), "Own title");
  assert.equal(h.shortsTitle({ hook: "Just the hook" }), "Just the hook");
  const long = h.shortsTitle({ hook: "word ".repeat(40), seo: { keyword: "nazar ki dua" } });
  assert.ok(long.length <= 100 && long.startsWith("Nazar ki dua | "));
});

test("parseSuggest and parseTrendsRss", () => {
  assert.deepEqual(kb.parseSuggest('["nazar",["nazar ki dua","Nazar Ki Dua","nazar utarne ka tarika","ab"]]'), ["nazar ki dua", "nazar utarne ka tarika"]);
  assert.deepEqual(kb.parseSuggest("not json"), []);
  assert.deepEqual(kb.parseSuggest('["shia",["shia azan","shikadai","shia namaz"]]', "shia"), ["shia azan", "shia namaz"]);
  assert.deepEqual(kb.parseSuggest('["duas",["duas for kids","duasol injection","dua song"]]', "duas"), ["duas for kids", "dua song"]);
  assert.deepEqual(kb.parseSuggest('["x",["islamic calendar 2002","islamic calendar 2027","islamic calendar now"]]', "islamic calendar", 2026), ["islamic calendar 2027", "islamic calendar now"]);
  assert.deepEqual(kb.parseSuggest('["x",["azkar subha","ziarat e ashura","azkaar"]]', "azkaar"), ["azkar subha", "azkaar"]);
  assert.deepEqual(kb.parseSuggest('["x",["ziarat e ashura","ziyarat arbaeen"]]', "ziyarat"), ["ziarat e ashura", "ziyarat arbaeen"]);
  assert.equal(kb.humanize("Dua & Ziyarat fazilat"), "dua ziyarat fazilat");
  const rss = `<rss><channel><item><title>Pakistan vs <![CDATA[South Africa]]></title><ht:approx_traffic>200K+</ht:approx_traffic></item><item><title>13 Rajab &amp; more</title></item></channel></rss>`;
  assert.deepEqual(kb.parseTrendsRss(rss), [{ title: "Pakistan vs South Africa", traffic: "200K+" }, { title: "13 Rajab & more" }]);
  assert.equal(kb.phraseTag("nazar ki dua"), "nazarkidua");
  assert.equal(kb.humanize("nazarKiDua"), "nazar ki dua");
  assert.equal(kb.humanize("aivideo"), "ai video");
  assert.equal(kb.humanize("aid"), "aid");
  assert.deepEqual(kb.parseSuggest('["x",["aids gay","ai ads generator"]]', "ai ads"), ["ai ads generator"]);
});

let brandId = "";
before(() => {
  brandId = "reachbrand";
  db.saveBrand({ id: brandId, name: "Azkaar", analysisStatus: "done", igConnected: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as any);
  db.updateBrand(brandId, (x: any) => {
    x.timezone = "Asia/Karachi";
    x.brain = { niche: "dhikr", summary: "", products: [], audience: "", voice: "", keywords: ["nazarKiDua"], contentPillars: ["Daily dhikr"], ctas: [], differentiators: [], claimsToAvoid: [], bestTimes: [], language: "ur" };
  });
});

test("keyword bank: seeds from pillars and keywords, country from the timezone, saved and given to the writer", async () => {
  const b = db.getBrand(brandId)!;
  assert.deepEqual(kb.seedsFor(b), ["daily dhikr", "nazar ki dua"]);
  assert.equal(kb.bankSettings(b).country, "PK");
  const seen: string[] = [];
  const orig = read.net.get;
  read.net.get = (async (url: string) => {
    seen.push(url);
    if (url.endsWith("/robots.txt")) return { url, status: 404, type: "text/plain", body: "" };
    if (url.includes("suggestqueries")) return { url, status: 200, type: "application/json", body: JSON.stringify([new URL(url).searchParams.get("q"), ["nazar ki dua for kids", "nazar ki dua in urdu"]]) };
    return { url, status: 200, type: "application/rss+xml", body: "<rss><item><title>Rajab</title></item></rss>" };
  }) as any;
  const gap = read.net.gapMs;
  read.net.gapMs = 0;
  try {
    const bank = await kb.runKeywordBank(brandId);
    assert.equal(bank.country, "PK");
    assert.equal(bank.searches.length, 2);
    assert.deepEqual(bank.trending, [{ title: "Rajab" }]);
    assert.ok(seen.some((u) => u.includes("gl=PK") && u.includes("ds=yt")));
    assert.ok(seen.some((u) => u.includes("trending/rss?geo=PK")));
    assert.equal(kb.latestBank(brandId)?.id, bank.id);
    const p = kb.bankForPrompt(bank)!;
    assert.deepEqual(p.searchPhrases, ["nazar ki dua for kids", "nazar ki dua in urdu"]);
    assert.deepEqual(p.trendingNow, ["Rajab"]);
  } finally {
    read.net.get = orig;
    read.net.gapMs = gap;
  }
  kb.setBankSettings(brandId, { enabled: false, country: "gb", seeds: ["ayatul kursi", "ayatul kursi"] });
  assert.deepEqual(kb.bankSettings(db.getBrand(brandId)!), { enabled: false, country: "GB", seeds: ["ayatul kursi"] });
  assert.throws(() => kb.setBankSettings(brandId, { country: "PAK" }), /2-letter/);
});
