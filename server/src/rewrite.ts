// Rewrite suggestions for captions, hooks and narration: stock "machine-written" words and Instagram slop
// ("stop scrolling", "follow for more", "the algorithm loves"), plus invisible characters pasted in from elsewhere.
//
// Suggestions only. suggestRewrites() never changes the text: it returns {find, replace, family, index} items and the
// owner accepts each one, which goes through the normal post edit (PATCH /api/posts/:id), so an approved post goes
// back to review like any other edit. Nothing here is a check: it doesn't feed lintCopy, `clean`, the hook score, the
// company copywriter's gate or the fact checks, and it never runs on email or reply text.
//
// The word list (slop-lexicon.json) is adapted from jakeschincariol/instagram-agent-skill (MIT, see the "license"
// field in the JSON and THIRD_PARTY_NOTICES.md), curated so entries that are wrong without context, or that delete a
// real call to action, are gone. It only runs for English; a brand's "words we keep" list switches matches off.
//
// Invisible characters are reported in every language, but the ones a script needs are left alone: the zero-width
// joiner inside emoji sequences (woman technologist: woman + ZWJ + laptop), tag characters inside flag sequences (the Scotland flag), and ZWNJ, LRM, RLM and ALM (plus the
// other direction controls) in text that has Arabic-script or Hebrew letters (Urdu, Arabic, Persian).
import fs from "node:fs";
import { normalizeLanguage } from "./language.ts";

export interface RewriteSuggestion {
  /** the exact text to replace, as it appears in the text at `index` */
  find: string;
  /** what to put instead ("" = delete) */
  replace: string;
  /** word family from the lexicon (verbs, nouns, openers, closers…) or "invisible" */
  family: string;
  /** UTF-16 offset of `find` in the text */
  index: number;
  /** a short reason, for display ("zero-width space (U+200B)", "generic ask: …") */
  why?: string;
}

interface LexEntry {
  find: string;
  replace: string;
  family: string;
  note?: string;
}

interface Lexicon {
  words: LexEntry[];
  phrases: LexEntry[];
}

let lexicon: { entry: LexEntry; re: RegExp }[] | undefined;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const WORD = /[\p{L}\p{N}_]/u;

function compile(e: LexEntry): RegExp {
  const body = e.find
    .trim()
    .split(/\s+/)
    .map((w) => escapeRe(w).replace(/'/g, "['’]").replace(/-/g, "[-\\u2010\\u2011 ]?"))
    .join("\\s+");
  const pre = WORD.test(e.find[0]) ? "(?<![\\p{L}\\p{N}_])" : "";
  const post = WORD.test(e.find[e.find.length - 1]) ? "(?![\\p{L}\\p{N}_])" : "";
  return new RegExp(pre + body + post, "giu");
}

function loadLexicon() {
  if (lexicon) return lexicon;
  const raw = JSON.parse(fs.readFileSync(new URL("./slop-lexicon.json", import.meta.url), "utf8")) as Lexicon;
  lexicon = [...raw.phrases, ...raw.words]
    .filter((e) => e && typeof e.find === "string" && e.find.trim())
    .sort((a, b) => b.find.length - a.find.length) // longest first, so "delve into" wins over "delve"
    .map((entry) => ({ entry, re: compile(entry) }));
  return lexicon;
}

// Spans never touched: links, emails, @handles and #hashtags.
const PROTECTED = /\bhttps?:\/\/\S+|\bwww\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\p{L}\p{N}_])[@#][\p{L}\p{N}_.]+/gu;

type Span = [number, number];
const overlaps = (spans: Span[], a: number, b: number) => spans.some(([s, e]) => a < e && b > s);

function keepSpans(text: string, keep: string[]): Span[] {
  const out: Span[] = [];
  for (const k of keep) {
    const term = String(k ?? "").trim();
    if (!term) continue;
    for (const m of text.matchAll(compile({ find: term, replace: "", family: "" }))) out.push([m.index!, m.index! + m[0].length]);
  }
  return out;
}

function matchCase(src: string, repl: string): string {
  if (!repl) return repl;
  const letters = src.replace(/[^\p{L}]/gu, "");
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return repl.toUpperCase();
  if (/^\p{Lu}/u.test(src)) return repl[0].toUpperCase() + repl.slice(1);
  return repl;
}

/** A deletion takes the punctuation and spaces after it, and re-capitalises the next word when it started a sentence. */
function deletion(text: string, start: number, end: number, limit = text.length, floor = 0): { start: number; end: number; replace: string } {
  let e = end;
  while (e < limit && /[,.!:;]/.test(text[e])) e++;
  while (e < limit && /[ \t]/.test(text[e])) e++;
  let s = start;
  const atLineEnd = e >= text.length || text[e] === "\n";
  if (atLineEnd) while (s > floor && /[ \t]/.test(text[s - 1])) s--; // "… today. Follow for more." → drop the space before it too
  const before = text.slice(0, start).replace(/[ \t]+$/, "");
  const sentenceStart = !before || /[\n.!?]$/.test(before);
  const next = text[e];
  if (sentenceStart && e < limit && next && /\p{Ll}/u.test(next)) return { start: s, end: e + 1, replace: next.toUpperCase() };
  return { start: s, end: e, replace: "" };
}

// ---------------------------------------------------------------- invisible characters
// a right-to-left letter (not just a direction mark, which would otherwise make itself look needed)
const RTL_SCRIPT = /(?=[\p{L}\p{M}])[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const PICTO = /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F\u20E3]/u;

const NAMES: Record<number, string> = {
  0x200b: "zero-width space",
  0x200c: "zero-width non-joiner",
  0x200d: "zero-width joiner",
  0x2060: "word joiner",
  0xfeff: "byte order mark",
  0x00ad: "soft hyphen",
  0x180e: "Mongolian vowel separator",
  0x061c: "Arabic letter mark",
  0x200e: "left-to-right mark",
  0x200f: "right-to-left mark",
  0x2061: "invisible function application",
  0x2062: "invisible times",
  0x2063: "invisible separator",
  0x2064: "invisible plus",
  0x00a0: "no-break space",
  0x202f: "narrow no-break space",
  0x2009: "thin space",
  0x2007: "figure space",
  0x2003: "em space",
  0x2002: "en space",
};
const SPACES = new Set([0x00a0, 0x202f, 0x2009, 0x2007, 0x2003, 0x2002]);
const DIRECTION = (cp: number) => cp === 0x200e || cp === 0x200f || cp === 0x061c || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069);
const TAG = (cp: number) => cp >= 0xe0000 && cp <= 0xe007f;
const hex = (cp: number) => "U+" + cp.toString(16).toUpperCase().padStart(4, "0");

/** Code points of the text with their UTF-16 offsets. */
function codePoints(text: string): { cp: number; i: number; ch: string }[] {
  const out: { cp: number; i: number; ch: string }[] = [];
  let i = 0;
  for (const ch of text) {
    out.push({ cp: ch.codePointAt(0)!, i, ch });
    i += ch.length;
  }
  return out;
}

/** True for a character to report; false when it is invisible but needed here (or visible). */
function reportable(cps: { cp: number; ch: string }[], k: number, rtl: boolean): boolean {
  const { cp, ch } = cps[k];
  const prev = cps[k - 1]?.ch ?? "";
  const next = cps[k + 1]?.ch ?? "";
  if (cp === 0x200d) {
    if (PICTO.test(prev) || PICTO.test(next)) return false; // emoji ZWJ sequence
    // joiners also shape Arabic-script and Indic letters
    if ((prev && /\p{L}/u.test(prev) && !/\p{Script=Latin}/u.test(prev)) || (next && /\p{L}/u.test(next) && !/\p{Script=Latin}/u.test(next))) return false;
    return true;
  }
  if (cp === 0x200c) {
    if (rtl) return false;
    if ((prev && /\p{L}/u.test(prev) && !/\p{Script=Latin}/u.test(prev)) || (next && /\p{L}/u.test(next) && !/\p{Script=Latin}/u.test(next))) return false;
    return true;
  }
  if (DIRECTION(cp)) return !rtl;
  if (TAG(cp)) {
    // a flag sequence: U+1F3F4, then tag characters, ending with CANCEL TAG U+E007F
    let a = k;
    while (a > 0 && TAG(cps[a - 1].cp)) a--;
    let b = k;
    while (b < cps.length - 1 && TAG(cps[b + 1].cp)) b++;
    return !(a > 0 && cps[a - 1].cp === 0x1f3f4 && cps[b].cp === 0xe007f);
  }
  if (SPACES.has(cp)) return !rtl;
  if (NAMES[cp]) return true;
  // any other invisible format character (Cf); in right-to-left text these are often needed (e.g. Arabic number signs)
  return /\p{Cf}/u.test(ch) && !rtl;
}

function invisibleSuggestions(text: string): RewriteSuggestion[] {
  if (!/[\p{Cf}\u00A0\u202F\u2009\u2007\u2003\u2002\u180E]/u.test(text)) return [];
  const rtl = RTL_SCRIPT.test(text);
  const cps = codePoints(text);
  const out: RewriteSuggestion[] = [];
  for (let k = 0; k < cps.length; k++) {
    if (!reportable(cps, k, rtl)) continue;
    // one suggestion per run of the same character
    let j = k;
    const same = (x: number) => x === cps[k].cp || (TAG(x) && TAG(cps[k].cp));
    while (j + 1 < cps.length && same(cps[j + 1].cp) && reportable(cps, j + 1, rtl)) j++;
    const cp = cps[k].cp;
    const find = text.slice(cps[k].i, cps[j].i + cps[j].ch.length);
    const name = NAMES[cp] ?? (TAG(cp) ? "tag character" : "invisible format character");
    const count = j - k + 1;
    out.push({
      find,
      replace: SPACES.has(cp) ? " ".repeat(count) : "",
      family: "invisible",
      index: cps[k].i,
      why: `${count > 1 ? `${count} × ` : ""}${name} (${hex(cp)}): ${SPACES.has(cp) ? "use a normal space" : "invisible, usually pasted in; remove it"}`,
    });
    k = j;
  }
  return out;
}

// ---------------------------------------------------------------- public API
export interface RewriteOptions {
  /** the brand's "words we keep": never suggested away (case-insensitive, whole words) */
  keep?: string[];
  /** cap on returned items (default 60) */
  max?: number;
}

/** Suggested rewrites for one text. `lang` is the brand or post language; the word list runs only for English,
 *  invisible characters are checked in every language. Never changes the text. */
export function suggestRewrites(text: string, lang?: string, opts: RewriteOptions = {}): RewriteSuggestion[] {
  const src = String(text ?? "");
  if (!src.trim()) return [];
  const out: RewriteSuggestion[] = invisibleSuggestions(src);
  if (normalizeLanguage(lang) === "en") {
    const blocked: Span[] = [...[...src.matchAll(PROTECTED)].map((m): Span => [m.index!, m.index! + m[0].length]), ...keepSpans(src, opts.keep ?? [])];
    const hits: { a: number; b: number; entry: LexEntry }[] = [];
    for (const { entry, re } of loadLexicon()) {
      for (const m of src.matchAll(re)) {
        const a = m.index!;
        const b = a + m[0].length;
        if (overlaps(blocked, a, b) || hits.some((h) => a < h.b && b > h.a)) continue;
        hits.push({ a, b, entry });
      }
    }
    hits.sort((x, y) => x.a - y.a);
    hits.forEach(({ a, b, entry }, k) => {
      const why = entry.note;
      const found = src.slice(a, b);
      if (entry.replace) {
        out.push({ find: found, replace: matchCase(found, entry.replace), family: entry.family, index: a, ...(why ? { why } : {}) });
        return;
      }
      // a deletion may tidy the punctuation and spaces around it, but never reach into a neighbouring suggestion,
      // so every suggestion can be accepted on its own or together with the others
      const d = deletion(src, a, b, hits[k + 1]?.a ?? src.length, hits[k - 1]?.b ?? 0);
      out.push({ find: src.slice(d.start, d.end), replace: d.replace, family: entry.family, index: d.start, why: why ?? "stock phrase: cut it" });
    });
  }
  return out.sort((x, y) => x.index - y.index).slice(0, Math.max(1, opts.max ?? 60));
}

/** Apply one accepted suggestion. Uses `index` when the text there still matches, else the first occurrence of
 *  `find`; returns undefined when `find` is gone (the text was edited since). */
export function applySuggestion(text: string, s: Pick<RewriteSuggestion, "find" | "replace" | "index">): string | undefined {
  const src = String(text ?? "");
  if (!s.find) return undefined;
  const at = src.startsWith(s.find, s.index) ? s.index : src.indexOf(s.find);
  if (at < 0) return undefined;
  return src.slice(0, at) + s.replace + src.slice(at + s.find.length);
}

// ---------------------------------------------------------------- posts
export interface FieldSuggestion extends RewriteSuggestion {
  /** which text the suggestion is in: "hook", "caption", "scenes.2.voiceoverText", "slides.0.body"… */
  field: string;
}

interface PostTexts {
  hook?: string;
  caption?: string;
  spec?: unknown;
}

/** The editable texts of a post, by field path. */
export function postFields(p: PostTexts): { field: string; text: string }[] {
  const out: { field: string; text: string }[] = [];
  if (p.hook) out.push({ field: "hook", text: p.hook });
  if (p.caption) out.push({ field: "caption", text: p.caption });
  const spec = (p.spec ?? {}) as { scenes?: any[]; slides?: any[] };
  if (Array.isArray(spec.scenes))
    spec.scenes.forEach((s, i) => {
      for (const k of ["headline", "subtext", "voiceoverText", "captionText"]) if (typeof s?.[k] === "string" && s[k].trim()) out.push({ field: `scenes.${i}.${k}`, text: s[k] });
    });
  if (Array.isArray(spec.slides))
    spec.slides.forEach((s, i) => {
      for (const k of ["headline", "body"]) if (typeof s?.[k] === "string" && s[k].trim()) out.push({ field: `slides.${i}.${k}`, text: s[k] });
    });
  return out;
}

/** Suggestions for every editable text of a post, each tagged with its field. */
export function suggestForPost(p: PostTexts, lang?: string, opts: RewriteOptions = {}): FieldSuggestion[] {
  const out: FieldSuggestion[] = [];
  for (const f of postFields(p)) for (const s of suggestRewrites(f.text, lang, opts)) out.push({ ...s, field: f.field });
  return out.slice(0, Math.max(1, opts.max ?? 60));
}
