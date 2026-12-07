// Rewrite suggestions: the curated slop list as find/replace suggestions (never applied by itself), the brand's
// "words we keep", English only, and invisible characters that keep emoji, flags and Arabic-script marks intact.
// Also the lint routes' separate `suggestions` field. Run: cd server && node --import tsx --test test/rewrite.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "rewrite-test-"));
process.env.DATA_DIR = DATA;
process.env.AUTO_COVER = "0";
delete process.env.ANTHROPIC_API_KEY;

const { suggestRewrites, applySuggestion, suggestForPost } = await import("../src/rewrite.ts");
const { lintCopy } = await import("../src/copy.ts");

const lexicon = JSON.parse(fs.readFileSync(new URL("../src/slop-lexicon.json", import.meta.url), "utf8"));
const finds = (t: string, lang = "en", keep?: string[]) => suggestRewrites(t, lang, { keep }).map((s) => s.find.toLowerCase().trim());
const applyAll = (t: string, lang = "en") => {
  // apply from the end so earlier offsets stay valid
  let out = t;
  for (const s of suggestRewrites(t, lang).sort((a, b) => b.index - a.index)) out = applySuggestion(out, s)!;
  return out;
};

after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test("the lexicon keeps the MIT notice and leaves out the context-dependent words and the real CTAs", () => {
  assert.match(lexicon.license, /^MIT License\n\nCopyright \(c\) 2026 Jake Schincariol/);
  assert.match(lexicon.license, /THE SOFTWARE IS PROVIDED "AS IS"/);
  const all = new Set([...lexicon.words, ...lexicon.phrases].map((e: { find: string }) => e.find));
  for (const gone of ["harness", "foster", "landscape", "journey", "hack", "arsenal", "stunning", "iconic", "curate", "curated", "bespoke", "unlock", "vital", "remarkable", "save this for later", "let me know in the comments"])
    assert.ok(!all.has(gone), gone);
  for (const kept of ["stop scrolling", "follow for more", "the algorithm loves", "leverage", "delve into"]) assert.ok(all.has(kept), kept);
  assert.ok(fs.existsSync(new URL("../../THIRD_PARTY_NOTICES.md", import.meta.url)));
});

test("returns find/replace/family/index items and never changes the text", () => {
  const text = "We leverage a robust process. Stop scrolling! the algorithm loves this.";
  const copy = String(text);
  const s = suggestRewrites(text, "en");
  assert.equal(text, copy);
  for (const x of s) {
    assert.equal(typeof x.find, "string");
    assert.equal(typeof x.replace, "string");
    assert.equal(typeof x.family, "string");
    assert.equal(text.slice(x.index, x.index + x.find.length), x.find);
  }
  const lev = s.find((x) => x.find === "leverage")!;
  assert.deepEqual([lev.replace, lev.family], ["use", "verbs"]);
  assert.equal(s.find((x) => x.find === "robust")!.replace, "solid");
  // deletion takes the punctuation and the space, and re-capitalises what started the sentence
  const stop = s.find((x) => /stop scrolling/i.test(x.find))!;
  assert.equal(stop.find, "Stop scrolling! "); // stops short of the next suggestion, so each can be accepted alone
  assert.equal(stop.replace, "");
  assert.deepEqual(suggestRewrites("Stop scrolling! here are 3 tips", "en").map((x) => [x.find, x.replace]), [["Stop scrolling! h", "H"]]);
  assert.equal(applyAll(text), "We use a solid process. Instagram pushes this.");
});

test("case is kept, the longest phrase wins, and words inside other words don't match", () => {
  assert.deepEqual(suggestRewrites("Delve into it", "en").map((x) => [x.find, x.replace]), [["Delve into", "Look at"]]);
  assert.deepEqual(suggestRewrites("SEAMLESS checkout", "en").map((x) => x.replace), ["CLEAN"]);
  assert.deepEqual(finds("Leveraged buyouts and a cutting edge tool"), ["cutting edge"]);
  assert.deepEqual(finds("Here’s the thing about prices"), ["here’s the thing a"]);
});

test("context-dependent words are never suggested: a dog harness, foster kittens, landscape photography, Arsenal", () => {
  for (const t of ["New dog harness in stock", "We foster kittens every spring", "Landscape photography prints", "Arsenal fans love this mug", "Bespoke tailoring in Lahore", "Unlock your phone first"])
    assert.deepEqual(finds(t), [], t);
});

test("real calls to action stay: no suggestion deletes 'save this for later' or 'let me know in the comments'", () => {
  assert.deepEqual(finds("Save this for later. Let me know in the comments which one you pick."), []);
  // the generic "follow for more" is suggested, with a note about keeping one specific ask
  const f = suggestRewrites("Three tips for sourdough. Follow for more.", "en");
  assert.equal(f.length, 1);
  assert.equal(f[0].find, " Follow for more.");
  assert.equal(f[0].replace, "");
  assert.match(f[0].why!, /specific ask/);
});

test("links, emails, handles and hashtags are left alone", () => {
  assert.deepEqual(finds("See https://example.com/leverage and #leverage and @robust.shop and robust@example.com"), []);
});

test("the brand's words we keep switch matches off, single words and names", () => {
  assert.deepEqual(finds("Our robust boots", "en", ["robust"]), []);
  assert.deepEqual(finds("Hidden Gem Bakery opens at 8. A hidden gem.", "en", ["Hidden Gem Bakery"]), ["hidden gem"]);
});

test("the word list runs only for English", () => {
  for (const lang of ["ur", "ur-roman", "ar", "urdu"]) assert.deepEqual(suggestRewrites("We leverage robust tools", lang), [], lang);
  assert.equal(suggestRewrites("We leverage robust tools", undefined).length, 2); // no language = English (Studio's default)
});

test("lintCopy's issues and clean are unchanged by the suggestions", () => {
  const t = "Stop scrolling! We leverage robust tools.";
  assert.equal(lintCopy("Stop scrolling! The algorithm loves this.").clean, true);
  assert.deepEqual(lintCopy(t).issues.map((i) => i.phrase), ["leverage", "robust"]);
});

test("invisible characters are suggested for removal; normal spaces for odd spaces", () => {
  const t = "Big\u200B sale\u00A0today\uFEFF and so\u00ADft";
  const s = suggestRewrites(t, "en");
  assert.deepEqual(s.map((x) => [x.find.codePointAt(0)!.toString(16), x.replace, x.family]), [
    ["200b", "", "invisible"],
    ["a0", " ", "invisible"],
    ["feff", "", "invisible"],
    ["ad", "", "invisible"],
  ]);
  assert.match(s[0].why!, /zero-width space \(U\+200B\)/);
  assert.equal(applyAll(t), "Big sale today and soft");
  // a run of the same character is one suggestion
  assert.equal(suggestRewrites("a\u200B\u200B\u200Bb", "en").length, 1);
  // invisible characters are checked in every language
  assert.equal(suggestRewrites("Sale\u200B", "ur").length, 1);
  // stray tag characters (hidden ASCII) and stray direction marks in Latin text are reported
  assert.equal(suggestRewrites("hello\u{E0068}\u{E0069}", "en").length, 1);
  assert.equal(suggestRewrites("price\u200E 40", "en").length, 1);
  assert.equal(suggestRewrites("a\u200Db", "en").length, 1);
});

test("emoji ZWJ sequences, flag tag sequences and keycaps are kept", () => {
  for (const t of ["Coding day \u{1F469}\u200D\u{1F4BB}", "Family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "Hot ❤️\u200D\u{1F525}", "Go \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} team", "Skin \u{1F44B}\u{1F3FD}\u200D"])
    assert.deepEqual(suggestRewrites(t, "en"), [], t);
});

test("ZWNJ, LRM, RLM and ALM are kept in Arabic-script text but reported in Latin text", () => {
  const urdu = "می\u200Cں آپ \u200F40\u200E% \u061Cok";
  assert.deepEqual(suggestRewrites(urdu, "ur"), []);
  assert.deepEqual(suggestRewrites(urdu, "en"), []); // the script decides, not the brand setting
  const persian = "می\u200Cخواهم";
  assert.deepEqual(suggestRewrites(persian, "ar"), []);
  assert.equal(suggestRewrites("plain\u200Ctext", "en").length, 1);
  assert.equal(suggestRewrites("plain \u061C text", "en").length, 1);
  // a zero-width space in Urdu text is still reported
  assert.equal(suggestRewrites("آپ\u200Bآپ", "ur").length, 1);
});

test("applySuggestion uses the index, falls back to the first match, and refuses when the text changed", () => {
  const s = { find: "robust", replace: "solid", index: 4 };
  assert.equal(applySuggestion("Our robust boots", s), "Our solid boots");
  assert.equal(applySuggestion("Now our robust boots", s), "Now our solid boots");
  assert.equal(applySuggestion("Our boots", s), undefined);
});

test("post suggestions are tagged with the field they belong to", () => {
  const s = suggestForPost(
    {
      hook: "Stop scrolling: 3 robust tips",
      caption: "We leverage clay.",
      spec: { scenes: [{ headline: "ok", voiceoverText: "a seamless glaze" }], slides: undefined },
    },
    "en",
  );
  assert.deepEqual(s.map((x) => [x.field, x.find]), [
    ["hook", "Stop scrolling: "],
    ["hook", "robust"],
    ["caption", "leverage"],
    ["scenes.0.voiceoverText", "seamless"],
  ]);
});

test("routes: suggestions are a separate field on POST /api/copy/lint and GET /api/posts/:id/lint", async () => {
  const express = (await import("express")).default;
  const db = await import("../src/db.ts");
  const { newPost } = await import("../src/posts.ts");
  const { registerGrowthRoutes } = await import("../src/growth.ts");
  const app = express();
  app.use(express.json());
  registerGrowthRoutes(app);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status ?? 500).json({ error: err.message }));
  const server = app.listen(0);
  after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as any).port}`;

  const plain = await (await fetch(`${base}/api/copy/lint`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Stop scrolling! We leverage clay." }) })).json();
  assert.deepEqual(plain.issues.map((i: any) => i.phrase), ["leverage"]);
  assert.equal(plain.clean, false);
  assert.deepEqual(plain.suggestions.map((x: any) => x.find), ["Stop scrolling! ", "leverage"]);
  const ur = await (await fetch(`${base}/api/copy/lint`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "We leverage clay.", lang: "ur-roman" }) })).json();
  assert.deepEqual(ur.suggestions, []);

  const now = new Date().toISOString();
  const brand: any = { id: "b1", name: "Clay Co", analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now, brain: { summary: "", products: [], audience: "", voice: "", niche: "pottery", colors: { primary: "#000000", secondary: "#111111", accent: "#ff0000", background: "#000000", text: "#ffffff" }, claimsToAvoid: [], differentiators: [], ctas: [], keywords: [], contentPillars: [], language: "en", wordsWeKeep: ["robust"] } };
  db.saveBrand(brand);
  const kept = await (await fetch(`${base}/api/copy/lint`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "A robust glaze", brandId: "b1" }) })).json();
  assert.deepEqual(kept.suggestions, []);
  const post = newPost({ brandId: "b1", type: "reel", title: "Glaze", hook: "Stop scrolling: robust glaze", caption: "We leverage clay.", hashtags: [], spec: { width: 1080, height: 1920, fps: 30, style: "cinematic", brand: { name: "Clay Co", colors: brand.brain.colors }, scenes: [{ id: "s1", durationSec: 3, headline: "Glaze", voiceoverText: "A seamless finish" }] } as any });
  const r = await (await fetch(`${base}/api/posts/${post.id}/lint`)).json();
  assert.ok("clean" in r && "issues" in r && "caption" in r && "hook" in r);
  assert.deepEqual(r.suggestions.map((x: any) => [x.field, x.find]), [["hook", "Stop scrolling: r"], ["caption", "leverage"], ["scenes.0.voiceoverText", "seamless"]]);
  // the endpoint suggested; the post itself is unchanged
  assert.equal(db.getPost(post.id)!.caption, "We leverage clay.");
});

test("words we keep survive brain normalisation and can be cleared", async () => {
  const { normalizeBrain, heuristicBrain } = await import("../src/brain.ts");
  const fb = { ...heuristicBrain({ id: "x", name: "X", analysisStatus: "idle", igConnected: false, createdAt: "", updatedAt: "" } as any), wordsWeKeep: ["robust", "Hidden Gem"] };
  assert.deepEqual(normalizeBrain({ summary: "new" }, fb).wordsWeKeep, ["robust", "Hidden Gem"]);
  assert.deepEqual(normalizeBrain({ wordsWeKeep: [" journey ", "", "journey"] }, fb).wordsWeKeep, ["journey"]);
  assert.deepEqual(normalizeBrain({ wordsWeKeep: [] }, fb).wordsWeKeep, []);
  assert.equal("wordsWeKeep" in normalizeBrain({}, { ...fb, wordsWeKeep: undefined }), false);
});
