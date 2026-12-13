// Heuristic text fitting (no DOM measuring needed, deterministic across frames).
import type React from "react";

// ---- Urdu / RTL ----
// U+FDF0-FDFF (honorific ligatures such as ﷺ) are left out: one "ﷺ" in an English line must not flip it right-to-left
const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDEF\uFE70-\uFEFF]/;
/** True when the text contains Arabic-script (Urdu) letters. */
export const isUrdu = (text: string | undefined | null): boolean => ARABIC_SCRIPT.test(text ?? "");
/**
 * Urdu is drawn in Lateef at 1.3x (size-adjust, see fonts.ts) with line-height 1.45 of that size: 1.45 × 1.3 ≈ 1.9 of
 * the CSS font-size. Callers still pass the taller values tuned for the old Nastaliq font; Lateef doesn't need them.
 */
export const LATEEF_LINE = 1.45;
export const URDU_LINE_HEIGHT = Math.round(LATEEF_LINE * 1.3 * 100) / 100;
/** Arabic posts (spec.language "ar") use Naskh, which needs less line height. Set by loadUrduFonts. */
let arabicMode = false;
/** Average Lateef letter width at 1.3x, as a fraction of the CSS font-size (measured, see renderer test). */
export const URDU_CHAR_W = 0.5;
export function setArabicMode(v: boolean) {
  arabicMode = v;
}
export const isArabicMode = () => arabicMode;
/** Arabic vs Urdu from the letters themselves (for specs without a language): Urdu-only letters (ٹ ڈ ڑ ں ے ھ گ چ پ ژ ک ی ہ) → "ur"; Arabic-only (ة ي ك ى) → "ar". */
/** Arabic dhikr or a verse (also when typed with Urdu letters ہ/ک/ی): at least a fifth of the letters carry harakat. */
export function isRecitation(text: string): boolean {
  const letters = (text.match(/[\u0621-\u064A\u0671-\u06D3]/g) ?? []).length;
  const marks = (text.match(/[\u064B-\u0652\u0670]/g) ?? []).length;
  return letters >= 4 && marks / letters >= 0.2;
}

export function scriptLang(text: string): "ar" | "ur" | undefined {
  if (/[ٹڈڑںےھگچپژکیہ]/.test(text)) return "ur";
  if (/[ةيكى]/.test(text)) return "ar";
  // fully vocalised text (tanwin, sukun, alif wasla) is Arabic: a dhikr or a verse, never everyday Urdu
  if (/[ً-ٍْٱ]/.test(text)) return "ar";
  return undefined;
}
// Urdu: always Lateef's 1.45, whatever the caller asked for; Arabic: Naskh, at most 1.65
const scriptLineHeight = (lh: number) => (arabicMode ? Math.min(lh, 1.65) : URDU_LINE_HEIGHT);

/**
 * Style overrides that make a headline/text block render Urdu correctly: right-to-left, tall line height,
 * no letter-spacing (it breaks the joins between letters), no faux italics. Empty for non-Urdu text, so it
 * can be spread into any style: style={{ ...base, ...urduStyle(text) }}.
 */
export function urduStyle(text: string | undefined | null, lineHeight = URDU_LINE_HEIGHT): React.CSSProperties {
  if (!isUrdu(text)) return {};
  return { direction: "rtl", unicodeBidi: "plaintext", lineHeight: scriptLineHeight(lineHeight), letterSpacing: 0, fontStyle: "normal", textTransform: "none" };
}

/**
 * Choose a font size so `text` fits roughly inside maxW x maxH.
 * charW: average glyph width as a fraction of font size (condensed ~0.45, regular sans ~0.55, wide ~0.62).
 */
const HARAKAT = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;

export function fitText(
  text: string,
  opts: { maxW: number; maxH: number; max: number; min?: number; charW?: number; lineH?: number; uppercase?: boolean },
): number {
  const { maxW, maxH, max } = opts;
  const urdu = isUrdu(text);
  const min = opts.min ?? 28;
  // Lateef at 1.3x is about as wide per letter as Naskh (see urduStyle for the line height).
  const charW = urdu ? (arabicMode ? 0.5 : URDU_CHAR_W) : (opts.charW ?? 0.55) * (opts.uppercase ? 1.12 : 1);
  const lineH = urdu ? scriptLineHeight(URDU_LINE_HEIGHT) : opts.lineH ?? 1.1;
  // harakat (zabar, zer, pesh, shadda…) sit above/below the letter and take no width: count base letters only
  const words = (text || " ").split(/\s+/).filter(Boolean).map((w) => (urdu ? w.replace(HARAKAT, "") || w : w));
  const longest = Math.max(1, ...words.map((w) => w.length));
  for (let size = max; size > min; size -= 4) {
    if (longest * charW * size > maxW) continue;
    // simulate greedy line wrapping
    const perLine = Math.max(1, Math.floor(maxW / (charW * size)));
    let lines = 1;
    let cur = 0;
    for (const w of words) {
      const add = cur === 0 ? w.length : w.length + 1;
      if (cur + add > perLine) {
        lines++;
        cur = w.length;
      } else cur += add;
    }
    if (lines * lineH * size <= maxH) return size;
  }
  return min;
}

export function splitWords(text: string | undefined): string[] {
  return (text ?? "").split(/[^\S\u00a0]+/).filter(Boolean);
}

/** Turn subtext into list items when a scene has no bullets. */
export function toItems(bullets: string[] | undefined, subtext: string | undefined): string[] {
  if (bullets && bullets.length) return bullets.slice(0, 6);
  if (!subtext) return [];
  const parts = subtext
    .split(/(?:\s*[•|;]\s*|\.\s+|\n+)/)
    .map((s) => s.trim().replace(/\.$/, ""))
    .filter(Boolean);
  return parts.length > 1 ? parts.slice(0, 6) : [];
}

export function initials(name: string): string {
  const w = splitWords(name.replace(/[^\p{L}\p{N} ]/gu, " "));
  if (!w.length) return "•";
  return (w.length === 1 ? w[0].slice(0, 2) : w[0][0] + w[1][0]).toUpperCase();
}

export const pad2 = (n: number) => String(n).padStart(2, "0");

/** Urdu/Arabic function words (postpositions, auxiliaries, conjunctions): never the word to highlight. */
const RTL_PARTICLES = new Set(["کی","کا","کے","کو","میں","ہیں","ہے","ہوں","ہو","سے","نے","نہ","بھی","تو","اور","پر","ہی","تک","یا","کہ","جو","اس","ان","یہ","وہ","گا","گی","گے","رہا","رہی","رہے","في","من","على","إلى","عن","أن","و","هو","هي","مع","ثم","قد","لا","ما"]);
/**
 * Which word to highlight. Latin text keeps `preferred`. In Urdu/Arabic a particle (کو، کی، میں، ہیں…) is never
 * the point of a line, so step from `preferred` in `dir` to the nearest content word, then the other way.
 */
export function accentWordIndex(words: string[], preferred: number, dir: 1 | -1 = 1): number {
  if (!words.length) return -1;
  const p = Math.max(0, Math.min(words.length - 1, preferred));
  const clean = (w: string) => w.replace(/[*\u060C\u061B\u061F\u06D4.,!?:;"'()]/g, "");
  if (!/[\u0600-\u06FF]/.test(words.join(""))) return p;
  const ok = (i: number) => clean(words[i]).length > 0 && !RTL_PARTICLES.has(clean(words[i]));
  for (let i = p; i >= 0 && i < words.length; i += dir) if (ok(i)) return i;
  for (let i = p - dir; i >= 0 && i < words.length; i -= dir) if (ok(i)) return i;
  return p;
}
