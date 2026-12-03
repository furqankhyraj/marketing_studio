// Draws the LinkedIn post image on the server itself (1080×1350 PNG). The hosted Studio has no render engine and its
// container has no fonts, so text is turned into vector paths from the bundled Archivo files (OFL) and sharp
// rasterises the SVG. Latin letters only (cleanCard checks that).
import fs from "node:fs";
import path from "node:path";
import opentype, { type Font, type Path } from "opentype.js";
import sharp from "sharp";
import type { BrandColors, LinkedInCard } from "../../shared/types.ts";
import { SERVER_DIR } from "./config.ts";

const W = 1080;
const H = 1350;
const M = 84;
const fonts = new Map<number, Font>();
function font(weight: 500 | 700 | 800): Font {
  let f = fonts.get(weight);
  if (!f) {
    const b = fs.readFileSync(path.join(SERVER_DIR, "assets", "fonts", `archivo-latin-${weight}-normal.woff`));
    f = opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    f.tables.gsub = undefined; // ligature lookups this library can't read; the card doesn't need them
    fonts.set(weight, f);
  }
  return f;
}

// ---------- colour ----------
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c: number[]) => `#${c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: string, b: string, t: number) => hex(rgb(a).map((x, i) => x + (rgb(b)[i] - x) * t));
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const HEX = /^#[0-9a-f]{6}$/i;
/** Background and accent from the brand's colours, moved until text is readable on them. */
export function palette(c?: Partial<BrandColors>) {
  const own = [c?.accent, c?.primary, c?.secondary].filter((x): x is string => !!x && HEX.test(x));
  let bg = own.length ? mix(own[0], "#080a0f", 0.88) : "#0d1117";
  while (contrast(bg, "#f6f4ee") < 12) bg = mix(bg, "#000000", 0.2);
  let accent = own.find((x) => contrast(x, bg) >= 4.5) ?? own[0] ?? "#f2b84b";
  while (contrast(accent, bg) < 4.5) accent = mix(accent, "#ffffff", 0.15);
  return { bg, accent, ink: "#f6f4ee", soft: mix(bg, "#f6f4ee", 0.66), line: mix(bg, "#f6f4ee", 0.2), panel: mix(bg, "#f6f4ee", 0.07) };
}

// ---------- text ----------
interface Word { text: string; hot: boolean }
function wrap(words: Word[], f: Font, size: number, width: number, ls: number): Word[][] {
  const lines: Word[][] = [[]];
  for (const w of words) {
    const line = lines.at(-1)!;
    if (line.length && f.getAdvanceWidth([...line, w].map((x) => x.text).join(" "), size, { letterSpacing: ls }) > width) lines.push([w]);
    else line.push(w);
  }
  return lines;
}
/** The largest size at which the text fits the box; words never overflow the width. */
function fit(words: Word[], f: Font, box: { w: number; h: number; max: number; min: number; lh: number; ls: number }) {
  for (let size = box.max; ; size -= 2) {
    const lines = wrap(words, f, size, box.w, box.ls);
    const wide = lines.some((l) => f.getAdvanceWidth(l.map((x) => x.text).join(" "), size, { letterSpacing: box.ls }) > box.w);
    if ((!wide && lines.length * size * box.lh <= box.h) || size <= box.min) return { size, lines };
  }
}
// built from the raw commands: the library's own toPathData() breaks some glyphs when it rounds
const n = (v: number) => v.toFixed(2);
const pathData = (p: Path) =>
  p.commands.map((c) => (c.type === "Z" ? "Z" : c.type === "C" ? `C${n(c.x1!)} ${n(c.y1!)} ${n(c.x2!)} ${n(c.y2!)} ${n(c.x!)} ${n(c.y!)}` : c.type === "Q" ? `Q${n(c.x1!)} ${n(c.y1!)} ${n(c.x!)} ${n(c.y!)}` : `${c.type}${n(c.x!)} ${n(c.y!)}`)).join("");
const draw = (f: Font, t: string, x: number, y: number, size: number, fill: string, ls = 0) => `<path fill="${fill}" d="${pathData(f.getPath(t, x, y, size, { letterSpacing: ls }))}"/>`;
function block(lines: Word[][], f: Font, x: number, top: number, size: number, lh: number, ls: number, ink: string, hot: string): string {
  let out = "";
  lines.forEach((line, i) => {
    let cx = x;
    for (const w of line) {
      out += draw(f, w.text, cx, top + size * 0.78 + i * size * lh, size, w.hot ? hot : ink, ls);
      cx += f.getAdvanceWidth(`${w.text} `, size, { letterSpacing: ls });
    }
  });
  return out;
}
const toWords = (t: string): Word[] => t.split(/\s+/).filter(Boolean).map((text) => ({ text, hot: false }));
function headlineWords(c: LinkedInCard): Word[] {
  const words = toWords(c.headline);
  const at = c.highlight ? c.headline.indexOf(c.highlight) : -1;
  if (at < 0) return words;
  const first = toWords(c.headline.slice(0, at)).length;
  const n = toWords(c.highlight!).length;
  return words.map((w, i) => ({ ...w, hot: i >= first && i < first + n }));
}

export function cardSvg(c: LinkedInCard, o: { signature: string; colors?: Partial<BrandColors> }): string {
  const p = palette(o.colors);
  const bold = font(800), mid = font(700), body = font(500);
  const points = c.layout === "statement" ? [] : (c.points ?? []);
  let s = `<rect width="${W}" height="${H}" fill="${p.bg}"/>`;
  if (c.eyebrow) s += `<rect x="${M}" y="${M + 4}" width="56" height="12" fill="${p.accent}"/>` + draw(mid, c.eyebrow, M + 78, M + 24, 34, p.soft);

  const listH = c.layout === "points" ? points.length * 132 : c.layout === "contrast" ? 430 : 0;
  const headTop = M + 96;
  const footTop = H - M - 40;
  const headH = footTop - headTop - 70 - (listH ? listH + 50 : 0);
  const h = fit(headlineWords(c), bold, { w: W - M * 2, h: headH, max: 172, min: 54, lh: 1.02, ls: -0.025 });
  const used = h.lines.length * h.size * 1.02;
  // a headline alone sits on the bottom like a poster; with points it starts at the top
  const top = listH ? headTop : footTop - 90 - used;
  s += block(h.lines, bold, M, top, h.size, 1.02, -0.025, p.ink, p.accent);

  const listTop = footTop - 50 - listH;
  if (c.layout === "points")
    points.forEach((t, i) => {
      const y = listTop + i * 132;
      const f = fit(toWords(t), body, { w: W - M * 2, h: 100, max: 44, min: 30, lh: 1.15, ls: 0 });
      s += `<rect x="${M}" y="${y}" width="${W - M * 2}" height="2" fill="${p.line}"/>`;
      s += block(f.lines, body, M, y + (132 - f.lines.length * f.size * 1.15) / 2 + 2, f.size, 1.15, 0, p.ink, p.accent);
    });
  if (c.layout === "contrast")
    points.forEach((t, i) => {
      const y = listTop + i * 220;
      const f = fit(toWords(t), mid, { w: W - M * 2 - 88, h: 130, max: 50, min: 30, lh: 1.14, ls: -0.01 });
      s += `<rect x="${M}" y="${y}" width="${W - M * 2}" height="200" fill="${i ? p.accent : p.panel}"/>`;
      s += block(f.lines, mid, M + 44, y + (200 - f.lines.length * f.size * 1.14) / 2 + 4, f.size, 1.14, -0.01, i ? (contrast(p.accent, p.bg) >= contrast(p.accent, "#ffffff") ? p.bg : "#ffffff") : p.soft, p.ink);
    });
  if (o.signature) s += draw(mid, o.signature, M, H - M, 32, p.soft);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${s}</svg>`;
}

export async function renderCard(c: LinkedInCard, o: { signature: string; colors?: Partial<BrandColors> }): Promise<Buffer> {
  return sharp(Buffer.from(cardSvg(c, o))).png().toBuffer();
}
