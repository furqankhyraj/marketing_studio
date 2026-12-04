// Draws an e-book as a phone-size PDF with real text and links. The server has no browser, so this doesn't go through HTML.
import path from "node:path";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import type { Ebook, EbookPage } from "../../../shared/company.ts";
import { ROOT_DIR } from "../config.ts";
import { contrast } from "./design.ts";
import { cover, foot, mix, OBJECTS, PLACES, scene, type Art, type Palette, type Place } from "./ebook-art.ts";
import { httpErr } from "./store.ts";

const FONTS = path.join(ROOT_DIR, "server", "assets", "fonts");
const W = 540, H = 960, M = 40, FLOOR = H - 64; // text ends above the page number
const BODY = "Archivo-Medium.ttf", BOLD = "archivo-latin-700-normal.woff", HEAD = "Archivo-ExtraBold.ttf";
const INK = "#15222d", CREAM = "#fffaf0";
type Doc = PDFKit.PDFDocument;

/** The book's colours, dark enough to read white text on. */
export function palette(c: Ebook["colors"]): Palette {
  let dark = mix(c.main, "#000000", 0.1);
  while (contrast(dark, "#ffffff") < 10) dark = mix(dark, "#000000", 0.12);
  let main = mix(dark, c.main, 0.4);
  main = mix(main, "#ffffff", 0.14);
  while (contrast(main, "#ffffff") < 5) main = mix(main, "#000000", 0.1);
  return { dark, main, accent: c.accent, light: mix(c.accent, "#ffffff", 0.45), pale: mix(dark, "#ffffff", 0.95) };
}

// ---------- text ----------
interface Run { t: string; bold?: boolean; ref?: number; blank?: boolean }
interface Ink { text: string; strong: string; refBg: string; refText: string }
/** Curly quotes, and a source number right after its sentence. */
const tidy = (s: string) => s.replace(/(^|[\s([*])"/g, "$1“").replace(/"/g, "”").replace(/(^|[\s([“*])'(?=\w)/g, "$1‘").replace(/'/g, "’").replace(/\s+(?=\[\d+\])/g, "");
const runs = (s: string): Run[] =>
  tidy(s).split(/(\*\*.+?\*\*|\[\d+\]|_{3,})/).filter(Boolean).map((t) => (/^\*\*.+\*\*$/.test(t) ? { t: t.slice(2, -2), bold: true } : /^\[\d+\]$/.test(t) ? { t: t.slice(1, -1), ref: Number(t.slice(1, -1)) } : /^_{3,}$/.test(t) ? { t: "", blank: true } : { t }));
const font = (d: Doc, r: Run, size: number, all?: string) => d.font(all ?? (r.ref || r.bold ? BOLD : BODY)).fontSize(r.ref ? size * 0.62 : size);
const width = (d: Doc, r: Run, size: number, all?: string) => (r.blank ? 84 : font(d, r, size, all).widthOfString(r.t) + (r.ref ? size * 0.55 : 0));
/** Breaks text into lines of words; a word is one or more runs without a space between them. */
function wrap(d: Doc, s: string, size: number, max: number, all?: string): Run[][][] {
  const words: Run[][] = [];
  let open = false;
  for (const r of runs(s)) {
    if (r.ref || r.blank) {
      open && (r.ref || /\S$/.test(s)) ? words.at(-1)!.push(r) : words.push([r]);
      open = true;
      continue;
    }
    r.t.split(/(\s+)/).filter(Boolean).forEach((t) => {
      if (/^\s/.test(t)) open = false;
      else {
        open ? words.at(-1)!.push({ ...r, t }) : words.push([{ ...r, t }]);
        open = true;
      }
    });
  }
  const gap = d.font(all ?? BODY).fontSize(size).widthOfString(" ");
  const out: Run[][][] = [];
  let x = 0;
  for (const w of words) {
    const n = w.reduce((sum, r) => sum + width(d, r, size, all), 0);
    if (!out.length || x + gap + n > max) {
      out.push([w]);
      x = n;
    } else {
      out.at(-1)!.push(w);
      x += gap + n;
    }
  }
  return out;
}
const LEAD = 1.36;
/** Draws (or only measures) text and returns its height. */
function para(d: Doc, s: string, x: number, y: number, max: number, size: number, ink: Ink, draw: boolean, o: { all?: string; lead?: number; center?: boolean; colour?: string } = {}): number {
  const lines = wrap(d, s, size, max, o.all);
  const step = size * (o.lead ?? LEAD);
  if (draw) {
    const gap = d.font(o.all ?? BODY).fontSize(size).widthOfString(" ");
    lines.forEach((line, i) => {
      const total = line.reduce((n, w) => n + w.reduce((m, r) => m + width(d, r, size, o.all), 0) + gap, -gap);
      let at = x + (o.center ? (max - total) / 2 : 0);
      const top = y + i * step + (step - size) / 2;
      for (const w of line) {
        for (const r of w) {
          const n = width(d, r, size, o.all);
          if (r.blank) d.rect(at, top + size, n, 1.5).fill(ink.text);
          else if (r.ref) {
            const h = size * 0.84;
            d.roundedRect(at + 2, top - 1, n - 2, h, h / 2).fill(ink.refBg);
            font(d, r, size).fillColor(ink.refText).text(r.t, at + 2 + (n - 2 - d.widthOfString(r.t)) / 2, top - 1 + (h - size * 0.62) / 2, { lineBreak: false });
            d.goTo(at, top - 4, n, h + 8, "sources");
          } else font(d, r, size, o.all).fillColor(o.colour ?? (r.bold ? ink.strong : ink.text)).text(r.t, at, top, { lineBreak: false });
          at += n;
        }
        at += gap;
      }
    });
  }
  return lines.length * step;
}

interface Block { kind: "text" | "bullet" | "step" | "check" | "line" | "head" | "box"; text: string; n?: number; inside?: Block[] }
function blocks(text: string): Block[] {
  const out: Block[] = [];
  let box: string[] = [];
  const close = () => {
    if (box.length) out.push({ kind: "box", text: "", inside: blocks(box.join("\n")) });
    box = [];
  };
  for (const raw of text.split("\n")) {
    const l = raw.trim();
    if (l.startsWith(">")) {
      box.push(l.slice(1).trim());
      continue;
    }
    close();
    let m;
    if (!l) continue;
    if (/^_{3,}$/.test(l)) out.push({ kind: "line", text: "" });
    else if ((m = /^#{1,4} (.+)/.exec(l))) out.push({ kind: "head", text: m[1] });
    else if ((m = /^\[ ?\] (.+)/.exec(l))) out.push({ kind: "check", text: m[1] });
    else if ((m = /^[-•*] (.+)/.exec(l))) out.push({ kind: "bullet", text: m[1] });
    else if ((m = /^(\d+)[.)] (.+)/.exec(l))) out.push({ kind: "step", text: m[2], n: Number(m[1]) });
    else out.push({ kind: "text", text: l });
  }
  close();
  return out;
}
interface Look { ink: Ink; head: string; mark: string; rule: string; box: string; boxInk: Ink; boxHead: string }
function body(d: Doc, list: Block[], x: number, top: number, max: number, size: number, k: Look, draw: boolean): number {
  let y = top;
  list.forEach((b, i) => {
    const same = list[i + 1]?.kind === b.kind;
    if (b.kind === "box") {
      const pad = size;
      const inner = { ...k, ink: k.boxInk, head: k.boxHead, mark: k.boxHead, rule: k.boxInk.text };
      const h = body(d, b.inside!, x + pad, 0, max - pad * 2, size, inner, false) + pad * 1.5;
      if (draw) {
        d.roundedRect(x, y, max, h, 14).fill(k.box);
        body(d, b.inside!, x + pad, y + pad * 0.85, max - pad * 2, size, inner, true);
      }
      y += h + size * 0.8;
    } else if (b.kind === "line") {
      y += size * 1.55;
      if (draw) d.rect(x, y, max, 1.5).fill(k.ink.text);
      y += size * (same ? 0.35 : 0.9);
    } else if (b.kind === "head") {
      if (i) y += size * 0.2;
      y += para(d, b.text, x, y, max, size * 1.1, k.ink, draw, { all: HEAD, lead: 1.2, colour: k.head }) + size * 0.2;
    } else if (b.kind === "check") {
      const s = size * 1.3, in_ = s + size * 0.75, pad = size * 0.5;
      const h = para(d, b.text, x + in_, y + pad, max - in_, size * 1.04, k.ink, draw, { lead: 1.28 });
      if (draw) {
        d.roundedRect(x + 1.5, y + pad, s - 3, s - 3, 5).lineWidth(2.6).stroke(k.mark);
        d.save().opacity(0.25).rect(x, y + h + pad * 2, max, 1).fill(k.ink.text).restore();
      }
      y += h + pad * 2 + 1 + (same ? 0 : size * 0.8);
    } else if (b.kind === "bullet" || b.kind === "step") {
      const in_ = size * 1.45;
      if (draw && b.kind === "bullet") d.circle(x + size * 0.45, y + (size * LEAD) / 2, size * 0.2).fill(k.mark);
      if (draw && b.kind === "step") d.font(BOLD).fontSize(size).fillColor(k.mark).text(`${b.n}.`, x, y + (size * LEAD - size) / 2, { lineBreak: false });
      y += para(d, b.text, x + in_, y, max - in_, size, k.ink, draw) + size * (same ? 0.25 : 0.7);
    } else y += para(d, b.text, x, y, max, size, k.ink, draw) + size * 0.65;
  });
  return y - top - (list.length ? size * 0.3 : 0);
}

// ---------- pages ----------
const picture = (svg: string) => sharp(Buffer.from(svg)).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
const looks = (p: Palette): Record<EbookPage["look"], Look & { bg: string }> => {
  const ink: Ink = { text: INK, strong: INK, refBg: mix(p.main, "#ffffff", 0.84), refText: p.main };
  const white: Ink = { text: "#ffffff", strong: "#ffffff", refBg: "#ffffff", refText: p.dark };
  const light = { ink, head: p.main, mark: p.main, rule: p.main, box: p.dark, boxInk: white, boxHead: p.light, bg: p.pale };
  return { chapter: { ...light, bg: "#ffffff" }, light, card: { ...light, bg: mix(p.main, "#ffffff", 0.8), box: mix(p.light, "#ffffff", 0.35), boxInk: ink, boxHead: p.main }, dark: { ...light, ink: white, head: p.light, mark: p.light, bg: p.dark, box: mix(p.dark, "#ffffff", 0.12) } };
};
/** The largest text that fits, or why it doesn't. */
function fit(d: Doc, list: Block[], max: number, room: number, k: Look, name: string, most = 25): number {
  for (let size = most; size >= 17; size -= 0.5) if (body(d, list, 0, 0, max, size, k, false) <= room) return size;
  const over = Math.ceil((body(d, list, 0, 0, max, 17, k, false) / room - 1) * 100);
  throw httpErr(400, `${name} is too long by about ${Math.max(5, over)}%. Shorten it or move part of it to a new page`);
}
const TITLE = { all: HEAD, lead: 1.06 };
const BAD = /[^\n\x20-\x7e -ÿ‘’“”–—…•€™]/u; // the fonts have no other characters

export async function ebookPdf(b: Ebook): Promise<Buffer> {
  b = { ...b, pages: b.pages.map((x) => ({ ...x, title: x.title.replace(/^(?:part|chapter) \w+[:.] */i, "") })) }; // the page itself says which part it is
  const p = palette(b.colors);
  const L = looks(p);
  const place = (PLACES as readonly string[]).includes(b.place) ? (b.place as Place) : "office";
  const art = (a: string) => ((OBJECTS as readonly string[]).includes(a) ? (a as Art) : "notepad");
  const odd = BAD.exec([b.title, b.subtitle, b.ending, ...Object.values({ ...b.coach, photo: "" }), ...b.pages.flatMap((x) => [x.title, x.text]), ...b.sources.map((s) => s.title)].join("\n"));
  if (odd) throw httpErr(400, `The book's font has no “${odd[0]}”. Use plain English letters and punctuation`);
  const missing = runs(b.pages.map((x) => x.text).join("\n")).find((r) => r.ref && !b.sources[r.ref - 1]);
  if (missing) throw httpErr(400, `There is no source number ${missing.ref}`);

  const d: Doc = new PDFDocument({ size: [W, H], margin: 0, autoFirstPage: false, lang: "en-US", pdfVersion: "1.7", displayTitle: true, info: { Title: b.title, Author: b.coach.business || b.coach.name || "Sample", Subject: b.subtitle } });
  for (const f of [BODY, BOLD, HEAD]) d.registerFont(f, path.join(FONTS, f));
  const parts: Buffer[] = [];
  const end = new Promise<Buffer>((ok, no) => d.on("data", (x) => parts.push(x)).on("end", () => ok(Buffer.concat(parts))).on("error", no));
  let n = 0;
  const page = (bg: string, name: string, number?: string) => {
    d.addPage();
    n++;
    d.rect(0, 0, W, H).fill(bg);
    d.addNamedDestination(`p${n}`);
    d.outline.addItem(name);
    if (number) d.font(BODY).fontSize(15).fillColor(number).text(String(n), W - M - 30, H - 36, { width: 30, align: "right", lineBreak: false });
  };
  const title = (s: string, y: number, colour: string, size = 38, draw = true) => para(d, s, M, y, W - M * 2, size, L.light.ink, draw, { ...TITLE, colour }) + size * 0.42;

  // cover
  page(p.dark, b.title);
  d.image(await picture(cover(p, place, art(b.pages.find((x) => x.look === "chapter")?.art ?? "idea"))), 0, 0, { width: W, height: H });
  let size = 112;
  const longest = () => Math.max(...b.title.split(/\s+/).map((w) => d.font(HEAD).fontSize(size).widthOfString(w)));
  while (size > 40 && (longest() > W - M * 2 || para(d, b.title, 0, 0, W - M * 2, size, L.dark.ink, false, { all: HEAD, lead: 0.96 }) > 350)) size -= 2;
  const under = 44 + para(d, b.title, M, 44, W - M * 2, size, L.dark.ink, true, { all: HEAD, lead: 0.96, colour: CREAM }) + 16;
  para(d, b.subtitle, M, under, 430, 23, L.dark.ink, true, { lead: 1.25, colour: CREAM });
  d.rect(0, H - 54, W, 54).fill(CREAM);
  para(d, b.coach.business || b.coach.name || "Sample: your business name goes here", M, H - 44, W - M * 2, 18, L.light.ink, true, { all: BOLD, colour: p.dark, center: true });

  // contents
  const chapters = b.pages.flatMap((x, i) => (x.look === "chapter" ? [{ title: x.title, page: i + 3 }] : []));
  page(L.light.bg, "Contents", p.main);
  let y = 52 + title("What's inside", 52, p.dark);
  const each = Math.min(92, (FLOOR - y) / Math.max(1, chapters.length));
  const ball = Math.min(29, each * 0.36);
  chapters.forEach((c, i) => {
    const mid = y + each / 2;
    if (i < chapters.length - 1) for (let k = mid + ball + 5; k < mid + each - ball - 2; k += 9) d.circle(M + ball, k, 2.4).fill(p.accent);
    d.circle(M + ball, mid, ball).fill(p.main);
    d.font(HEAD).fontSize(ball).fillColor("#ffffff").text(String(i + 1), M, mid - ball * 0.5, { width: ball * 2, align: "center", lineBreak: false });
    const x = M + ball * 2 + 18;
    const h = para(d, c.title, x, 0, W - M - x, 21, L.light.ink, false, { all: BOLD, lead: 1.15 });
    para(d, c.title, x, mid - (h + 19) / 2, W - M - x, 21, L.light.ink, true, { all: BOLD, lead: 1.15 });
    d.font(BODY).fontSize(15).fillColor(p.main).text(`page ${c.page}`, x, mid - (h + 19) / 2 + h + 3, { lineBreak: false });
    d.goTo(M, y, W - M * 2, each, `p${c.page}`);
    y += each;
  });

  // the pages themselves
  let chapter = 0;
  for (const x of b.pages) {
    const k = L[x.look] ?? L.light;
    const list = blocks(x.text);
    const name = `Page ${n + 1} (“${x.title}”)`;
    page(k.bg, x.title, x.look === "dark" ? p.light : p.main);
    if (x.look === "chapter") {
      d.image(await picture(scene(p, place, art(x.art), chapter++)), 0, 0, { width: W });
      d.font(BOLD).fontSize(19).fillColor(p.main).text(`Part ${chapter}`, M, 396, { lineBreak: false });
      const top = 420 + title(x.title, 420, p.dark, 34);
      body(d, list, M, top, W - M * 2, fit(d, list, W - M * 2, FLOOR - top, k, name, 23), k, true);
    } else if (x.look === "card") {
      const in_ = M + 12;
      const top = 100 + para(d, x.title, in_, 100, W - in_ * 2, 33, k.ink, false, TITLE) + 14;
      const s = fit(d, list, W - in_ * 2, FLOOR - top - 24, k, name, 21.5);
      d.roundedRect(M - 10, 56, W - M * 2 + 20, Math.min(FLOOR, top + body(d, list, 0, 0, W - in_ * 2, s, k, false) + 34) - 56, 12).fill(CREAM);
      d.roundedRect(W / 2 - 70, 34, 140, 44, 12).fill(p.accent);
      para(d, x.title, in_, 100, W - in_ * 2, 33, k.ink, true, { ...TITLE, colour: p.dark });
      body(d, list, in_, top, W - in_ * 2, s, k, true);
    } else {
      const top = 52 + title(x.title, 52, x.look === "dark" ? p.light : p.dark);
      const s = fit(d, list, W - M * 2, FLOOR - top, k, name);
      const h = body(d, list, M, top, W - M * 2, s, k, true);
      if (x.look === "light" && top + h < H - 230) {
        d.image(await picture(foot(p, place, n)), 0, H - 190, { width: W });
        d.font(BODY).fontSize(15).fillColor("#ffffff").text(String(n), W - M - 30, H - 30, { width: 30, align: "right", lineBreak: false });
      }
    }
  }

  // sources
  if (b.sources.length) {
    page("#ffffff", "Sources", p.main);
    d.addNamedDestination("sources");
    y = 52 + title("Sources", 52, p.dark);
    const day = new Date(b.readAt ?? b.at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
    y += para(d, `Read on ${day}. Tap a title to open it. Rules can change, so check again before you rely on one.`, M, y, W - M * 2, 18, L.light.ink, true) + 12;
    b.sources.forEach((s, i) => {
      d.font(BODY).fontSize(17).fillColor(INK).text(`${i + 1}.`, M, y + 2, { width: 24, align: "right", lineBreak: false });
      const h = para(d, s.title, M + 34, y, W - M * 2 - 34, 17.5, L.light.ink, true, { all: BOLD, lead: 1.22, colour: p.main });
      d.font(BODY).fontSize(14).fillColor("#4a6272").text(new URL(s.url).hostname.replace(/^www\./, ""), M + 34, y + h + 1, { lineBreak: false });
      d.link(M + 34, y, W - M * 2 - 34, h + 17, s.url);
      y += h + 28;
    });
    const note = "Everything without a source number is practical advice, not a rule. This book is general information. For tax or legal questions, ask your accountant or lawyer.";
    if (y + 10 + para(d, note, M, 0, W - M * 2, 15.5, L.light.ink, false) > FLOOR + 14) throw httpErr(400, "There are too many sources for one page. Use at most 10, with short titles");
    para(d, note, M, y + 6, W - M * 2, 15.5, L.light.ink, true, { colour: "#4a6272" });
  }

  // the coach
  const c = b.coach;
  const empty = !c.name || !c.business || !c.about || !c.link;
  page(mix(p.light, "#ffffff", 0.6), b.ending);
  if (empty) {
    d.roundedRect(M, 48, 330, 34, 8).fill(p.dark);
    d.font(BOLD).fontSize(16).fillColor("#ffffff").text("Placeholder: fill in the [brackets]", M + 14, 57, { lineBreak: false });
  }
  y = (empty ? 104 : 60) + title(b.ending, empty ? 104 : 60, p.dark);
  if (c.photo) {
    const img = await sharp(Buffer.from(c.photo.split(",").at(-1)!, "base64")).rotate().resize(450, 450, { fit: "cover" }).jpeg({ quality: 88 }).toBuffer();
    d.save().circle(M + 75, y + 75, 75).clip().image(img, M, y, { width: 150 }).restore();
  } else {
    d.circle(M + 75, y + 75, 73).lineWidth(3.5).dash(9, { space: 7 }).stroke(p.dark).undash();
    d.font(BODY).fontSize(16).fillColor(INK).text("[Your photo]", M, y + 66, { width: 150, align: "center", lineBreak: false });
  }
  let t = y + 30;
  for (const [s, f] of [[c.name || "[Your name]", BOLD], [c.business || "[Your business]", BODY], [c.place, BODY]] as const) if (s) t += para(d, s, M + 172, t, W - M * 2 - 172, 20, L.light.ink, true, { all: f, lead: 1.3 });
  y = Math.max(t, y + 150) + 26;
  y += para(d, c.about || "[Two lines about who you help and how.]", M, y, W - M * 2, 20.5, L.light.ink, true) + 22;
  const link = /^https?:\/\//i.test(c.link) ? c.link : /@/.test(c.link) ? `mailto:${c.link}` : c.link && `https://${c.link}`;
  const label = c.link ? c.link.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") : "[Your booking link or email]";
  const bh = para(d, label, 0, 0, W - M * 2 - 32, 20, L.light.ink, false, { all: BOLD }) + 30;
  if (link) d.roundedRect(M, y, W - M * 2, bh, 14).fill(p.dark), d.link(M, y, W - M * 2, bh, link);
  else d.roundedRect(M, y, W - M * 2, bh, 14).lineWidth(3.5).dash(9, { space: 7 }).stroke(p.dark).undash();
  para(d, label, M + 16, y + 15, W - M * 2 - 32, 20, L.light.ink, true, { all: BOLD, center: true, colour: link ? "#ffffff" : INK });
  if (y + bh > H - 250) throw httpErr(400, "The coach's details don't fit on the last page. Shorten “About”");
  const last = (await picture(foot({ ...p, pale: mix(p.light, "#ffffff", 0.6) }, place, 1)));
  d.image(last, 0, H - 190, { width: W });
  d.end();
  return end;
}
