// Draws a feed image (1080×1350) on the server from a headline, a line of text and the brand's own colours, so the
// team doesn't depend on the render PC. Latin text uses Archivo, Urdu and Arabic use Lateef, about 1.3× larger.
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { ROOT_DIR } from "../config.ts";
import type { BrandColors } from "../../../shared/types.ts";
import type { PostDesign } from "../../../shared/company.ts";

if (process.platform === "darwin") process.env.PANGOCAIRO_BACKEND = "fontconfig"; // otherwise macOS ignores our font files
const FONTS = path.join(ROOT_DIR, "server", "assets", "fonts");
const W = 1080;
const H = 1350;
const M = 96;
const GAP = 60;

export const isRtl = (s: string) => /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(s);
const hex = (v: string | undefined, fallback: string) => (/^#[0-9a-f]{6}$/i.test(v ?? "") ? v! : fallback);
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const readable = (bg: string) => (contrast("#ffffff", bg) >= contrast("#111111", bg) ? "#ffffff" : "#111111");
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

interface Block { png: Buffer; w: number; h: number }
/** Text at the largest size (from `size` down to `min`) that fits the box. Throws rather than cut words off. */
async function text(s: string, o: { size: number; min: number; width: number; height: number; colour: string; bold?: boolean }): Promise<Block> {
  const rtl = isRtl(s);
  const [font, file] = rtl ? ["Lateef Bold", "Lateef-Bold.ttf"] : o.bold ? ["Archivo ExtraBold", "Archivo-ExtraBold.ttf"] : ["Archivo Medium", "Archivo-Medium.ttf"];
  for (let size = o.size; size >= o.min; size -= 4) {
    const px = Math.round(size * (rtl ? 1.3 : 1));
    const { data, info } = await sharp({
      text: { text: `<span foreground="${o.colour}">${esc(s)}</span>`, font: `${font} ${px}`, fontfile: path.join(FONTS, file), width: o.width, dpi: 72, align: "left" /* start of the line: Pango flips it for right-to-left text */, spacing: Math.round(px * (rtl ? 0.02 : 0.08)), rgba: true, wrap: "word" },
    }).png().toBuffer({ resolveWithObject: true });
    if (info.height <= o.height && info.width <= o.width) return { png: data, w: info.width, h: info.height };
  }
  throw new Error(`Text doesn't fit the image, shorten it: “${s.slice(0, 60)}”`);
}

export async function drawPost(x: { headline: string; text: string; brandName: string; colors?: BrandColors; layout: PostDesign["layout"]; tone: PostDesign["tone"]; photo?: string }): Promise<Buffer> {
  const brand = hex(x.colors?.primary, "#1f2937");
  const bg = x.tone === "brand" ? brand : x.tone === "dark" ? "#111418" : "#ffffff";
  const fg = readable(bg);
  const accent = [x.colors?.accent, x.colors?.secondary, x.colors?.primary].map((c) => hex(c, "")).find((c) => c && contrast(c, bg) >= 3) ?? fg;
  const photo = x.layout === "photo" && x.photo;
  const split = x.layout === "split" || x.layout === "photo";
  const top = split ? (photo ? 680 : 760) : 0; // height of the photo or colour band
  const layers: OverlayOptions[] = [];
  const put = (b: Block, y: number, rtl: boolean) => layers.push({ input: b.png, left: rtl ? W - M - b.w : M, top: Math.round(y) });
  const foot = await text(x.brandName, { size: 34, min: 20, width: W - M * 2, height: 64, colour: fg, bold: true });
  const floor = H - M - foot.h - 56; // text stays above the brand name
  put(foot, H - M - foot.h, isRtl(x.headline));

  if (split && !photo) {
    // headline on the colour band, the rest below it
    const band = accent === fg ? brand : accent;
    const head = await text(x.headline, { size: 120, min: 48, width: W - M * 2, height: top - M * 2, colour: readable(band), bold: true });
    layers.push({ input: { create: { width: W, height: top, channels: 3, background: band } }, left: 0, top: 0 });
    put(head, top - M * 0.75 - head.h, isRtl(x.headline));
    if (x.text) put(await text(x.text, { size: 52, min: 32, width: W - M * 2, height: floor - top - 72, colour: fg }), top + 72, isRtl(x.text));
  } else {
    if (photo) layers.push({ input: await sharp(photo).rotate().resize(W, top, { fit: "cover", position: "attention" }).toBuffer(), left: 0, top: 0 });
    const room = floor - top - M * (photo ? 0.7 : 1);
    const head = await text(x.headline, { size: photo ? 84 : 128, min: 48, width: W - M * 2, height: room * (x.text ? 0.64 : 1), colour: fg, bold: true });
    const body = x.text ? await text(x.text, { size: photo ? 42 : 50, min: 30, width: W - M * 2, height: room - head.h - GAP, colour: fg }) : undefined;
    const block = head.h + (body ? body.h + GAP : 0);
    const y = photo ? top + M * 0.7 : M + Math.max(0, room - block) / 2;
    put(head, y, isRtl(x.headline));
    if (body) put(body, y + head.h + GAP, isRtl(x.text));
  }
  return sharp({ create: { width: W, height: H, channels: 3, background: bg } }).composite(layers).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
}
