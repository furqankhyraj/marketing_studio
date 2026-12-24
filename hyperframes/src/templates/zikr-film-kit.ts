// Shared pieces of the "zikr-film" template: one drawn world per film that lives for the whole reel, with text scenes on top.
import { at, esc, fit, plain, rgba, round, W, type Ctx, type TimedScene } from "./common.ts";

import { markWords } from "./running-text.ts";

export { rng } from "./recite-worlds.ts";

/** A scene plus the shot name from its panel title ("film:shot"). */
export type Shot = TimedScene & { shot: string };
export interface FilmInput {
  ctx: Ctx;
  shots: Shot[];
  total: number;
  /** Shots with this name, in order (a recited line has one shot per repetition). */
  all(name: string): Shot[];
}
export interface FilmParts {
  css: string;
  /** Drawn world: stays on screen for the whole reel, under the text. */
  world: string;
  /** One text layer per shot, in the order of `shots`. */
  texts: string[];
  js: string;
}
export interface Film {
  cta: { bg: string; fg: string; pillBg: string; pillFg: string };
  /** Where the running captions sit (css), when the usual place above the app's buttons covers the story. */
  captions?: string;
  draw(f: FilmInput): FilmParts;
}

/** Vowelled text without Urdu-only letters is a dhikr or a verse (short ones like "la ilaha illallah" have no Arabic-only letter). */
export const isArabic = (t: string) => /[\u064B-\u0652]/.test(t) && !/[ٹڈڑںےھگچپژکہی]/.test(t);
/** Time n seconds into a shot, as source text. */
export const T = (s: { start: number }, n = 0) => at(s, n);

/** Lines split at "|", *accent* words wrapped. */
function lines(t: string): string {
  return t
    .split("|")
    .map((l) => `<div>${l.trim().split("*").map((x, i) => (i % 2 ? `<span class="acc">${markWords(x)}</span>` : markWords(x))).join("")}</div>`)
    .join("");
}
/** Text block: Arabic goes to the Quran font, Urdu to the brand's Urdu font. Every ".in" block animates in, in order. */
export function text(t: string | undefined, max: number, min: number, chars: number, cls = ""): string {
  if (!t?.trim()) return "";
  const longest = Math.max(...plain(t).split("|").map((l) => l.trim().length));
  return `<div class="in ${isArabic(t) ? "ar" : "ur"} ${cls}" style="font-size:${fit("x".repeat(longest), max, min, chars)}px">${lines(t)}</div>`;
}

export const svgOpen = (defs: string, cls = "world") => `<svg class="${cls}" viewBox="0 0 ${W} 1920" preserveAspectRatio="xMidYMid slice"><defs>${defs}</defs>`;
export const grad = (id: string, ...stops: string[]) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map((c, i) => `<stop offset="${round(i / (stops.length - 1))}" stop-color="${c}"/>`).join("")}</linearGradient>`;
export const glow = (id: string, c: string, strength = 0.9) =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity="${strength}"/><stop offset=".4" stop-color="${c}" stop-opacity="${round(strength * 0.4)}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
export const loop = (sel: string, vars: string, dur: number, total: number, start = 0) =>
  `tl.to("${sel}",{${vars},duration:${dur},ease:"sine.inOut",yoyo:true,repeat:${Math.ceil((total - start) / dur) + 1}},${start});`;
export const starDots = (r: () => number, n: number, y0: number, y1: number, fill = "#FFFFFF") =>
  Array.from({ length: n }, () => `<circle cx="${round(r() * W)}" cy="${round(y0 + r() * (y1 - y0))}" r="${round(1.4 + r() * 3)}" fill="${fill}" opacity="${round(0.4 + r() * 0.6)}"/>`).join("");

/** A number that counts from `from` to `to` over `dur`: stacked spans, one shown at a time, so any frame can be sought. */
export function countUp(id: string, values: string[], start: number, dur: number, before = ""): { html: string; js: string } {
  const all = before ? [before, ...values] : values;
  const step = dur / Math.max(1, values.length);
  const js: string[] = [`tl.set("#${id} i",{opacity:0},0);tl.set("#${id} .k0",{opacity:1},0);`];
  all.forEach((_, i) => {
    if (!i) return;
    const t = round(start + (before ? i - 1 : i) * step);
    js.push(`tl.set("#${id} .k${i - 1}",{opacity:0},${t});tl.set("#${id} .k${i}",{opacity:1},${t});`);
  });
  return { html: `<b id="${id}" class="cnt">${all.map((v, i) => `<i class="k${i}">${esc(v)}</i>`).join("")}</b>`, js: js.join("") };
}

export const baseFilmCss = (arabicFamily: string) => `
.world{position:absolute;inset:0;width:${W}px;height:1920px}
.ar{font-family:${arabicFamily}!important;direction:rtl;letter-spacing:0!important;word-spacing:.14em}
#root .scene .ar,#root .scene .ar *,#rings .ar{line-height:1.75!important}#root .scene .ur,#root .scene .ur *{line-height:1.62!important}
.ur{font-family:var(--fh);font-weight:700}
.cnt{position:relative;display:inline-grid;font-variant-numeric:tabular-nums;direction:ltr}
.cnt i{grid-area:1/1;font-style:normal;text-align:center}
.box{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
`;
export { esc, fit, plain, rgba, round, W };
