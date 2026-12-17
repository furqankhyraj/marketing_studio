// Draws the LinkedIn post image on the server itself (1080×1350 PNG). The hosted Studio has no render engine and its
// container has no fonts, so text becomes vector paths from the bundled fonts (Anton and Archivo, both OFL) and sharp
// rasterises the SVG. The 3D objects in assets/objects were modelled and rendered for Studio. Latin letters only
// (cleanCard checks that).
import fs from "node:fs";
import path from "node:path";
import opentype, { type Font, type Path } from "opentype.js";
import sharp from "sharp";
import type { BrandColors, LinkedInCard } from "../../shared/types.ts";
import { SERVER_DIR } from "./config.ts";

const W = 1080;
const H = 1350;
const M = 64;
const fonts = new Map<string, Font>();
function font(name: "anton" | "500" | "700" | "800"): Font {
  let f = fonts.get(name);
  if (!f) {
    const b = fs.readFileSync(path.join(SERVER_DIR, "assets", "fonts", name === "anton" ? "anton-latin-400-normal.woff" : `archivo-latin-${name}-normal.woff`));
    f = opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    f.tables.gsub = undefined; // ligature lookups this library can't read; the picture doesn't need them
    fonts.set(name, f);
  }
  return f;
}
const CAP = 0.865; // Anton's capital height

// ---------- 3D objects ----------
const OBJECTS_DIR = path.join(SERVER_DIR, "assets", "objects");
export const OBJECTS = fs.readdirSync(OBJECTS_DIR).filter((f) => /^[a-z].*\.webp$/.test(f)).map((f) => f.slice(0, -5)).sort();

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
const vivid = (h: string) => Math.max(...rgb(h)) - Math.min(...rgb(h));
const hue = (h: string) => {
  const [r, g, b] = rgb(h), d = vivid(h) || 1, x = Math.max(r, g, b);
  return ((x === r ? (g - b) / d : x === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360;
};
/** A bold background from the brand's own colours, always dark enough for white text, and a highlight that stands out on it. */
export function palette(c?: Partial<BrandColors>) {
  const own = [c?.primary, c?.accent, c?.secondary].filter((x): x is string => !!x && HEX.test(x) && vivid(x) > 60);
  let bg = own[0] ?? "#4f2bd9";
  while (contrast(bg, "#ffffff") < 6) bg = mix(bg, "#000000", 0.08);
  const second = own.find((x) => x !== own[0]) ?? mix(bg, "#ffffff", 0.25);
  const h = hue(bg);
  let hot = h > 25 && h < 95 ? "#ffffff" : "#ffdd2d"; // yellow, except on a yellow or olive brand
  while (contrast(hot, bg) < 4.5) hot = mix(hot, "#ffffff", 0.2);
  const deep = mix(bg, "#05030a", 0.62);
  const glow = mix(bg, second, 0.75);
  return { bg, deep, glow, hot, text: "#ffffff", from: mix(bg, glow, 0.45), to: mix(bg, deep, 0.75), disc: glow };
}
export type Palette = ReturnType<typeof palette>;
/** The same colours turned around: a bright background with the brand's colour on top, so the feed doesn't look the same every day. */
export function flipped(p: Palette): Palette {
  const bg = p.hot === "#ffffff" ? "#f4f0e6" : p.hot;
  let hot = p.bg;
  while (contrast(hot, bg) < 4.5) hot = mix(hot, "#000000", 0.1);
  return { ...p, bg, hot, text: "#17121c", from: mix(bg, "#ffffff", 0.35), to: mix(bg, "#ff9d00", p.hot === "#ffffff" ? 0.12 : 0.4), disc: p.bg };
}
/** Which way round: follows from the words, so redrawing the same card gives the same picture. */
const isFlipped = (c: LinkedInCard) => c.layout === "paper" || ["number", "object"].includes(c.layout) && [...c.headline].reduce((t, ch) => t + ch.charCodeAt(0), 0) % 2 === 1;

// ---------- text ----------
interface Word { text: string; hot: boolean }
function wrap(words: Word[], f: Font, size: number, width: number): Word[][] {
  const lines: Word[][] = [[]];
  for (const w of words) {
    const line = lines.at(-1)!;
    if (line.length && f.getAdvanceWidth([...line, w].map((x) => x.text).join(" "), size) > width) lines.push([w]);
    else line.push(w);
  }
  return lines;
}
/** The largest size at which the text fits the box; words never overflow the width. */
function fit(words: Word[], f: Font, box: { w: number; h: number; max: number; min: number; lh: number }) {
  for (let size = box.max; ; size -= 2) {
    const lines = wrap(words, f, size, box.w);
    const wide = lines.some((l) => f.getAdvanceWidth(l.map((x) => x.text).join(" "), size) > box.w);
    if ((!wide && lines.length * size * box.lh <= box.h) || size <= box.min) return { size, lines, h: lines.length * size * box.lh };
  }
}
// built from the raw commands: the library's own toPathData() breaks some glyphs when it rounds
const n = (v: number) => v.toFixed(2);
const pathData = (p: Path) =>
  p.commands.map((c) => (c.type === "Z" ? "Z" : c.type === "C" ? `C${n(c.x1!)} ${n(c.y1!)} ${n(c.x2!)} ${n(c.y2!)} ${n(c.x!)} ${n(c.y!)}` : c.type === "Q" ? `Q${n(c.x1!)} ${n(c.y1!)} ${n(c.x!)} ${n(c.y!)}` : `${c.type}${n(c.x!)} ${n(c.y!)}`)).join("");
const draw = (f: Font, t: string, x: number, y: number, size: number, fill: string) => `<path fill="${fill}" d="${pathData(f.getPath(t, x, y, size))}"/>`;
function block(lines: Word[][], f: Font, x: number, top: number, size: number, lh: number, cap: number, ink: string, hot: string): string {
  return lines.map((line, i) => {
    let cx = x;
    return line.map((w) => {
      const s = draw(f, w.text, cx, top + size * cap + i * size * lh, size, w.hot ? hot : ink);
      cx += f.getAdvanceWidth(`${w.text} `, size);
      return s;
    }).join("");
  }).join("");
}
const toWords = (t: string): Word[] => t.split(/\s+/).filter(Boolean).map((text) => ({ text, hot: false }));
function marked(text: string, highlight?: string): Word[] {
  const words = toWords(text);
  const at = highlight ? text.indexOf(highlight) : -1;
  if (at < 0) return words;
  const first = toWords(text.slice(0, at)).length;
  const count = toWords(highlight!).length;
  return words.map((w, i) => ({ ...w, hot: i >= first && i < first + count }));
}
const upper = (w: Word[]) => w.map((x) => ({ ...x, text: x.text.toUpperCase() }));
/** Poster lettering: Anton, capitals, as large as the box allows. */
const poster = (words: Word[], box: { w: number; h: number; max: number }) => fit(upper(words), font("anton"), { ...box, min: 48, lh: 1.04 });
const posterBlock = (p: ReturnType<typeof fit>, x: number, top: number, ink: string, hot: string) => block(p.lines, font("anton"), x, top, p.size, 1.04, CAP, ink, hot);

// ---------- pictures ----------
interface Placed { name?: string; w: number; h: number; cx: number; cy: number; rot?: number; grey?: boolean; blur?: number; foot?: boolean }
/** An object fitted into a w×h box around (cx, cy), with a soft shadow under it. */
async function place(o: Placed): Promise<string> {
  const name = o.name && OBJECTS.includes(o.name) ? o.name : "";
  if (!name) return "";
  let img = sharp(path.join(OBJECTS_DIR, `${name}.webp`)).resize({ width: Math.round(o.w), height: Math.round(o.h), fit: "inside" });
  if (o.grey) img = img.modulate({ saturation: 0.08, brightness: 0.82 });
  if (o.blur) img = sharp(await img.extend({ top: 60, bottom: 60, left: 60, right: 60, background: "#00000000" }).png().toBuffer()).blur(o.blur);
  const { data, info } = await img.png().toBuffer({ resolveWithObject: true });
  return `<g transform="translate(${n(o.cx)} ${n(o.foot ? o.cy - info.height / 2 : o.cy)}) rotate(${o.rot ?? 0})"${o.blur ? "" : ' filter="url(#lift)"'}><image x="${-info.width / 2}" y="${-info.height / 2}" width="${info.width}" height="${info.height}" href="data:image/png;base64,${data.toString("base64")}"/></g>`;
}
/** Things that look natural in numbers: out-of-focus copies behind and in front give the picture depth. */
const MANY = new Set(["coins", "cash", "key", "receipt", "card", "lock", "unlocked", "calendar", "clock", "phone", "chip"]);
async function hero(o: Placed): Promise<string> {
  const many = !!o.name && MANY.has(o.name);
  const back = many ? (await place({ ...o, w: o.w * 0.26, h: o.h * 0.3, cx: M + 120, cy: o.cy - o.h * 0.06, rot: -24, blur: 5 })) + (await place({ ...o, w: o.w * 0.2, h: o.h * 0.22, cx: W - 80, cy: o.cy - o.h * 0.36, rot: 28, blur: 7 })) : "";
  const front = many ? await place({ ...o, w: o.w * 0.5, h: o.h * 0.5, cx: W - 10, cy: H - 60, rot: 34, blur: 13 }) : "";
  return back + (await place(o)) + front;
}
/** A 3D column of any height: the rendered one is cut into cap, middle and foot, and only the middle is stretched. */
const U = 1 / 2.227; // one model unit, as a share of the column's width
async function column(kind: "white" | "yellow", w: number, h: number): Promise<{ svg: (x: number, base: number) => string; top: number }> {
  const u = w * U;
  const { data, info } = await sharp(path.join(OBJECTS_DIR, `_${kind}.webp`)).resize({ width: Math.round(w) }).png().toBuffer({ resolveWithObject: true });
  const cap = Math.round(u * 1.02), foot = Math.round(u * 0.52);
  const total = Math.max(cap + foot + 2, Math.round(h + u * 0.74));
  const part = (top: number, height: number, to: number) => sharp(data).extract({ left: 0, top, width: info.width, height }).resize({ width: info.width, height: to, fit: "fill" }).png().toBuffer();
  const img = await sharp({ create: { width: info.width, height: total, channels: 4, background: "#00000000" } })
    .composite([{ input: await part(0, cap, cap), top: 0, left: 0 }, { input: await part(cap, info.height - cap - foot, total - cap - foot), top: cap, left: 0 }, { input: await part(info.height - foot, foot, foot), top: total - foot, left: 0 }])
    .png().toBuffer();
  return { top: total, svg: (x, base) => `<image filter="url(#lift)" x="${n(x)}" y="${n(base - total)}" width="${info.width}" height="${total}" href="data:image/png;base64,${img.toString("base64")}"/>` };
}
const DEFS = (p: Palette) => `<defs>
<radialGradient id="bg" cx="0.24" cy="0.16" r="1.1"><stop offset="0" stop-color="${p.from}"/><stop offset="0.45" stop-color="${p.bg}"/><stop offset="1" stop-color="${p.to}"/></radialGradient>
<radialGradient id="disc" cx="0.35" cy="0.25" r="0.85"><stop offset="0" stop-color="${mix(p.disc, "#ffffff", 0.18)}"/><stop offset="1" stop-color="${p.disc}"/></radialGradient>
<filter id="lift" x="-30%" y="-30%" width="160%" height="170%"><feGaussianBlur in="SourceAlpha" stdDeviation="26"/><feOffset dx="10" dy="44"/><feComponentTransfer><feFuncA type="linear" slope="0.46"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>`;

async function numberCard(c: LinkedInCard, p: Palette) {
  const f = font("anton");
  const text = (c.number ?? "").toUpperCase();
  const size = Math.min(640, (1000 * (W - M * 2)) / f.getAdvanceWidth(text, 1000));
  const top = M + 10;
  const numH = size * CAP;
  const label = fit(marked(c.headline, c.highlight), font("800"), { w: W - M * 2, h: 230, max: 86, min: 44, lh: 1.08 });
  const y = top + numH + (/[,;]/.test(text) ? size * 0.12 : 0) + 46;
  const room = H - (y + label.h) - 20;
  return `<rect width="${W}" height="${H}" fill="url(#bg)"/><circle cx="${W * 0.66}" cy="${H - room * 0.34}" r="${Math.max(330, room * 0.62)}" fill="url(#disc)"/>` + draw(f, text, M - size * 0.02, top + numH, size, p.hot) + block(label.lines, font("800"), M, y, label.size, 1.08, 0.74, p.text, p.hot) + (await hero({ name: c.object, w: 780, h: room * 1.02, cx: W * 0.64, cy: H - room * 0.47, rot: -4 }));
}
async function objectCard(c: LinkedInCard, p: Palette) {
  const t = poster(marked(c.headline, c.highlight), { w: W - M * 2, h: 590, max: 250 });
  const room = H - M - t.h - 10;
  return `<rect width="${W}" height="${H}" fill="url(#bg)"/><circle cx="${W * 0.61}" cy="${H - room * 0.36}" r="${room * 0.6}" fill="url(#disc)"/>` + posterBlock(t, M, M + 6, p.text, p.hot) + (await hero({ name: c.object, w: 800, h: room * 1.0, cx: W * 0.6, cy: H - room * 0.46, rot: 3 }));
}
async function versusCard(c: LinkedInCard, p: Palette) {
  const [a, b] = c.points ?? [];
  const cut = [640, 770]; // the diagonal: left and right height
  const A = poster(toWords(a ?? ""), { w: 560, h: 440, max: 190 });
  const B = poster(toWords(b ?? ""), { w: 560, h: 440, max: 190 });
  return `<rect width="${W}" height="${H}" fill="#24222a"/><polygon points="0,${cut[1]} ${W},${cut[0]} ${W},${H} 0,${H}" fill="url(#bg)"/><polygon points="0,${cut[1] - 12} ${W},${cut[0] - 12} ${W},${cut[0] + 8} 0,${cut[1] + 8}" fill="${p.hot}"/>` +
    (await place({ name: c.object, w: 440, h: 500, cx: W - 250, cy: 320, rot: 6, grey: true })) + (await place({ name: c.object2, w: 470, h: 540, cx: W - 260, cy: 1010, rot: -5 })) +
    posterBlock(A, M, 92, "#a9a6b3", "#a9a6b3") + posterBlock(B, M, H - M - 70 - B.h, p.text, p.hot);
}
async function chartCard(c: LinkedInCard, p: Palette) {
  const bars = c.bars ?? [];
  const v = bars.map((b) => barValue(b.value));
  const top = Math.max(...v, 1);
  const money = ["cash", "coins"].includes(c.object ?? ""); // a pile of money belongs on the highest bar
  const on = v.indexOf(money ? top : Math.min(...v));
  const t = poster(marked(c.headline, c.highlight), { w: W - M * 2, h: 340, max: 200 });
  const base = H - 176;
  const gap = bars.length > 2 ? 22 : 90;
  const w = Math.min(400, (W - M * 2 - gap * (bars.length - 1)) / bars.length);
  const left = (W - w * bars.length - gap * (bars.length - 1)) / 2;
  const u = w * U;
  const full = base - (M + t.h + 40) - u * 0.74 - (money ? w * 0.62 : 0);
  const best = p.hot === "#ffffff" ? "white" : "yellow";
  let s = `<rect width="${W}" height="${H}" fill="url(#bg)"/><ellipse cx="${W / 2}" cy="${base - 10}" rx="${W * 0.56}" ry="90" fill="#000000" opacity="0.2"/>` + posterBlock(t, M, M + 6, p.text, p.hot);
  for (const [i, b] of bars.entries()) {
    const h = Math.max(u * 0.9, (v[i] / top) * full);
    const x = left + i * (w + gap);
    const bar = await column(v[i] === top ? best : best === "yellow" ? "white" : "yellow", w, h);
    s += bar.svg(x, base);
    // the figure is printed on the front face, which leans by the same angle as the column
    const f = poster(toWords(b.value), { w: w * 0.6, h: h - w * 0.16, max: 150 });
    const fw = font("anton").getAdvanceWidth(f.lines[0].map((l) => l.text).join(" "), f.size);
    s += `<g transform="translate(${n(x + w * 0.352 - (fw * 0.92) / 2)} ${n(base - bar.top + u * 0.72 + w * 0.05)}) skewY(8) scale(0.92 1)">${posterBlock(f, 0, 0, "#1a0f1f", "#1a0f1f")}</g>`;
    if (i === on && c.object && (money || v[i] < top)) s += await place({ name: c.object, w: w * 1.05, h: Math.min(360, base - bar.top - (M + t.h + 30)), cx: x + w * 0.5, cy: base - bar.top + u * 0.5, foot: true });
    const l = fit(toWords(b.label), font("700"), { w, h: 80, max: 40, min: 24, lh: 1.1 });
    s += block(l.lines, font("700"), x + 4, base + 22, l.size, 1.1, 0.74, p.text, p.text);
  }
  return s;
}
/** A torn piece of paper with the source's exact words, the key ones marked with a highlighter. */
async function quoteCard(c: LinkedInCard, p: Palette) {
  const t = poster(marked(c.headline, c.highlight), { w: W - M * 2, h: 330, max: 190 });
  const pw = 900, pad = 66;
  const q = fit(toWords(`“${c.quote ?? ""}”`), font("700"), { w: pw - pad * 2, h: 440, max: 88, min: 34, lh: 1.24 });
  const ph = q.h + pad * 2 + 80;
  let seed = 5;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const edge = (y: number, flip: boolean) => {
    const pts = Array.from({ length: 46 }, (_, i) => `${n((i / 45) * pw)},${n(y + (rnd() - 0.5) * 20)}`);
    return (flip ? pts.reverse() : pts).join(" ");
  };
  const top = M + t.h + Math.max(40, (H - M - t.h - ph - 400) / 2);
  const paper = `${edge(0, false)} ${edge(ph, true)}`;
  const marks = q.lines.map((l, i) => {
    const w = font("700").getAdvanceWidth(l.map((x) => x.text).join(" "), q.size);
    const y = pad + i * q.size * 1.24 + q.size * 0.02;
    return `<path d="M${pad - 12} ${n(y + 4)} L${n(pad + w + 14)} ${n(y - 3)} L${n(pad + w + 8)} ${n(y + q.size * 0.96)} L${pad - 8} ${n(y + q.size)} Z" fill="${p.hot === "#ffffff" ? "#ffdd2d" : p.hot}"/>`;
  }).join("");
  return `<rect width="${W}" height="${H}" fill="url(#bg)"/>` + posterBlock(t, M, M + 6, p.text, p.hot) +
    `<g transform="translate(${(W - pw) / 2 - 6} ${n(top)}) rotate(-3 ${pw / 2} ${ph / 2})"><g filter="url(#lift)"><polygon points="${paper}" fill="#fffdf5"/></g>${marks}${block(q.lines, font("700"), pad, pad, q.size, 1.24, 0.78, "#16131a", "#16131a")}${draw(font("500"), c.source ?? "", pad, ph - pad + 14, 34, "#6a6570")}</g>` +
    (await place({ name: c.object, w: 520, h: 470, cx: W - 270, cy: H - 235, rot: 6 }));
}
/** An everyday document with one line nobody filled in, circled in red with the answer written next to it. */
async function paperCard(c: LinkedInCard, p: Palette) {
  const t = poster(marked(c.headline, c.highlight), { w: W - M * 2, h: 400, max: 260 });
  const bold = font("800"), mid = font("500"), ink = "#17121c", red = "#e0142b";
  const rows = c.rows ?? [];
  const pw = 900, pad = 56, rowH = 92, first = 190;
  const ph = first + rows.length * rowH + 268;
  const top = M + t.h + Math.max(34, (H - M - t.h - ph - 190) / 2);
  const line = (text: string, f: Font, w: number, max: number) => fit([{ text, hot: false }], f, { w, h: max * 1.2, max, min: 18, lh: 1 }).size;
  const title = (c.title ?? "").toUpperCase();
  let s = `<rect width="${pw}" height="${ph}" rx="6" fill="#fffdf5" filter="url(#lift)"/><rect x="16" y="16" width="${pw - 32}" height="${ph - 32}" fill="none" stroke="${p.disc}" stroke-opacity="0.35" stroke-width="3"/>` + draw(bold, title, pad, 112, line(title, bold, 420, 56), p.disc);
  if (c.stamp) {
    const word = c.stamp.toUpperCase();
    const tint = /LATE|LAST|OVERDUE|UNPAID|DENIED|REJECT|MISSING|VOID|EXPIRED|FRAUD|STOLEN|DELAY|NOT/.test(word) ? red : "#1b8a52";
    const size = line(word, font("anton"), 290, 74);
    const w = font("anton").getAdvanceWidth(word, size) + 48;
    s += `<g transform="translate(${n(pw - w - 34)} 34) rotate(4)" opacity="0.88"><rect width="${n(w)}" height="${n(size * CAP + 44)}" rx="10" fill="none" stroke="${tint}" stroke-width="9"/>${draw(font("anton"), word, 24, size * CAP + 22, size, tint)}</g>`;
  }
  rows.forEach((r, i) => {
    const y = first + i * rowH + 46;
    const v = line(r.value, bold, 400, 42);
    s += draw(mid, r.label, pad, y, line(r.label, mid, 360, 40), ink) + draw(bold, r.value, pw - pad - bold.getAdvanceWidth(r.value, v), y, v, ink) + `<path d="M${pad} ${y + 20}H${pw - pad}" stroke="#b9b2a4" stroke-width="3" stroke-dasharray="9 7"/>`;
  });
  const by = first + rows.length * rowH + 100;
  const label = line(c.blank ?? "", mid, 430, 38);
  s += `<path d="M${pad + 20} ${by}H${pad + 450}" stroke="${ink}" stroke-width="5"/>` + draw(mid, c.blank ?? "", pad + 20, by + 48, label, ink) +
    `<path d="M${pad + 150} ${by - 74}C${pad + 330} ${by - 98} ${pad + 520} ${by - 62} ${pad + 508} ${by + 12}C${pad + 496} ${by + 96} ${pad + 150} ${by + 112} ${pad + 20} ${by + 70}C${pad - 70} ${by + 34} ${pad - 10} ${by - 62} ${pad + 200} ${by - 84}" fill="none" stroke="${red}" stroke-width="13" stroke-linecap="round"/>`;
  const note = (c.note ?? "").toUpperCase();
  const ns = line(note, font("anton"), 280, 110);
  const nx = pw - 40 - font("anton").getAdvanceWidth(note, ns);
  s += `<path d="M${pad + 700} ${by + 12}C${pad + 680} ${by - 44} ${pad + 610} ${by - 52} ${pad + 540} ${by - 24}M${pad + 574} ${by - 62}L${pad + 538} ${by - 23}L${pad + 588} ${by - 4}" fill="none" stroke="${red}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/><g transform="rotate(-4 ${n(nx)} ${by + 80})">${draw(font("anton"), note, nx, by + 40 + ns * CAP, ns, red)}</g>`;
  return `<rect width="${W}" height="${H}" fill="url(#bg)"/>` + posterBlock(t, M, M + 6, p.text, p.hot) + `<g transform="translate(${(W - pw) / 2} ${n(top)}) rotate(-3.5 ${pw / 2} ${ph / 2})">${s}</g>`;
}
/** The story's own process: numbered boxes joined by arrows, the step where it goes wrong outlined in red with a note. */
async function stepsCard(c: LinkedInCard, p: Palette) {
  const t = poster(marked(c.headline, c.highlight), { w: W - M * 2, h: 380, max: 200 });
  const steps = c.steps ?? [];
  const bold = font("800"), mid = font("500"), ink = "#17121c", red = "#e0142b";
  const top = M + t.h + 56, bottom = H - 120, gap = 54;
  const bh = Math.min(200, (bottom - top - gap * (steps.length - 1)) / Math.max(1, steps.length));
  const bw = W - M * 2 - 40, x = M + 20;
  const line = (text: string, f: Font, w: number, max: number) => fit([{ text, hot: false }], f, { w, h: max * 1.2, max, min: 22, lh: 1 }).size;
  let s = `<rect width="${W}" height="${H}" fill="url(#bg)"/>` + posterBlock(t, M, M + 6, p.text, p.hot);
  const r0 = bh * 0.3, room0 = bw - 34 - r0 * 2 - 32 - 30;
  const ls = Math.min(...steps.map((st) => line(st.label, bold, st.value ? room0 * 0.6 : room0, Math.min(60, bh * 0.32)))); // one size for every step
  steps.forEach((st, i) => {
    const y = top + i * (bh + gap);
    const bad = c.mark === i + 1;
    const r = bh * 0.3, cx = x + 34 + r, cy = y + bh / 2;
    const num = String(i + 1);
    const ns = r * 1.3;
    const lx = cx + r + 32, room = x + bw - lx - 30;
    const hasValue = !!st.value;
    const vs = hasValue ? line(st.value, mid, room * 0.36, Math.min(40, bh * 0.22)) : 0;
    s += `<g filter="url(#lift)"><rect x="${x}" y="${n(y)}" width="${bw}" height="${n(bh)}" rx="26" fill="#fffdf5"/></g>`;
    if (bad) s += `<rect x="${x - 8}" y="${n(y - 8)}" width="${bw + 16}" height="${n(bh + 16)}" rx="32" fill="none" stroke="${red}" stroke-width="12"/>`;
    s += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${bad ? red : p.disc}"/>` + draw(font("anton"), num, cx - font("anton").getAdvanceWidth(num, ns) / 2, cy + (ns * CAP) / 2, ns, "#ffffff");
    s += draw(bold, st.label, lx, cy + ls * 0.36, ls, ink);
    if (hasValue) s += draw(mid, st.value, x + bw - 30 - mid.getAdvanceWidth(st.value, vs), cy + vs * 0.36, vs, "#5d5866");
    if (i < steps.length - 1) {
      const ay = y + bh + 8, by = y + bh + gap - 8, ax = cx;
      s += `<path d="M${n(ax)} ${n(ay)}V${n(by - 14)}M${n(ax - 18)} ${n(by - 26)}L${n(ax)} ${n(by - 6)}L${n(ax + 18)} ${n(by - 26)}" fill="none" stroke="${p.text}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    if (bad && c.note) {
      const note = c.note.toUpperCase();
      const ws = line(note, font("anton"), 320, 64);
      const nw = font("anton").getAdvanceWidth(note, ws);
      const ny = y + bh + (ws * CAP) / 2 - 6; // a red label stuck on the box's lower corner
      s += `<g transform="rotate(-4 ${n(W - M - nw)} ${n(ny)})"><rect x="${n(W - M - nw - 22)}" y="${n(ny - ws * CAP - 14)}" width="${n(nw + 44)}" height="${n(ws * CAP + 28)}" rx="8" fill="${red}"/>${draw(font("anton"), note, W - M - nw, ny, ws, "#ffffff")}</g>`;
    }
  });
  return s;
}
/** "1.2M" and "41%" as numbers, to size the bars. */
export function barValue(s: string): number {
  const m = s.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k|m|bn|b|tn|t)?/i);
  return m ? Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, bn: 1e9, t: 1e12, tn: 1e12 }[(m[2] ?? "").toLowerCase()] ?? 1) : 0;
}

const LAYOUTS = { number: numberCard, object: objectCard, paper: paperCard, versus: versusCard, chart: chartCard, quote: quoteCard, steps: stepsCard };
export async function cardSvg(c: LinkedInCard, o: { signature: string; colors?: Partial<BrandColors> }): Promise<string> {
  const brand = palette(o.colors);
  const p = isFlipped(c) ? flipped(brand) : brand;
  const body = await (LAYOUTS[c.layout] ?? objectCard)(c, p);
  const f = font("700");
  const sign = o.signature ? draw(f, o.signature, M, H - 48, 32, p.text) : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${DEFS(p)}${body}${sign}</svg>`;
}
export async function renderCard(c: LinkedInCard, o: { signature: string; colors?: Partial<BrandColors> }): Promise<Buffer> {
  return sharp(Buffer.from(await cardSvg(c, o)), { unlimited: true }).png().toBuffer();
}
