// Real screens for tool / launch reels. A reel about a new AI tool used to search stock for "laptop browser video" and,
// finding nothing, came out as text cards (Furqan, 20 Dec 2026: "viewer jab tak kuch real screen nahi dekhta nahi
// rukta"). Now the tool's own pages give the pictures: the official site is found among the lead and research links,
// and its share image, product shots and demo clips (og:image, large <img>, <video>) go into the brand library and
// onto the reel's scenes: scene 1 first, then scenes with no picture.
import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";
import { nanoid } from "nanoid";
import type { Asset, MediaRef, Post } from "../../shared/types.ts";
import { UPLOADS_DIR, fileUrlFor, nowIso } from "./config.ts";
import { getPost, listAssets, saveAsset, updatePost } from "./db.ts";
import { downloadPublic } from "./fetch-asset.ts";

/** News, social and press hosts: a link there is about the tool, not the tool itself. */
const NOT_TOOL = /(^|\.)(globenewswire|prnewswire|businesswire|techcrunch|theverge|wired|engadget|venturebeat|reuters|bloomberg|cnbc|forbes|zdnet|cnet|digitaltrends|wccftech|unite|letsdatascience|technode|producthunt|medium|substack|reddit|youtube|youtu|instagram|facebook|x|twitter|tiktok|linkedin|threads|news\.ycombinator|wikipedia|google|apple|github|bing|yahoo|msn)\.[a-z.]+$/i;
const BAD_PIC = /(logo|icon|favicon|avatar|sprite|badge|pixel|spacer|emoji|flag|arrow|button|placeholder|loader|spinner)/i;
const VIDEO = /\.(mp4|webm|mov)(\?|#|$)/i;
const IMAGE = /\.(jpe?g|png|webp)(\?|#|$)/i;

/** The tool's name words from a topic line ("Remipop: browser mein free AI video" → ["remipop"]). */
export function toolWords(topic: string): string[] {
  const head = topic.split(/[:(,–—-]/)[0];
  return [...new Set((head.match(/[A-Za-z][A-Za-z0-9.]{2,}/g) ?? []).map((w) => w.toLowerCase().replace(/\.(ai|com|io|app)$/, "")))]
    .filter((w) => !/^(the|and|new|free|tool|app|apps|launch\w*|update|video|image|photo|browser|mein|aur|kya|naya|nayi|ab|for|with|ai)$/.test(w))
    .slice(0, 3);
}

/** The official site among the links: a host that carries the tool's name first, else the first non-news host. */
export function pickToolSite(urls: string[], words: string[]): string | undefined {
  const ok = urls
    .map((u) => {
      try {
        const x = new URL(u);
        return x.protocol === "https:" ? x : undefined;
      } catch {
        return undefined;
      }
    })
    .filter((x): x is URL => !!x);
  const named = ok.find((x) => words.some((w) => x.hostname.replace(/^www\./, "").includes(w)));
  if (named) return named.toString();
  return ok.find((x) => !NOT_TOOL.test(x.hostname.replace(/^www\./, "")))?.toString();
}

export interface PageMedia {
  images: string[];
  videos: string[];
  links: string[]; // outbound https links (to find the official site from an article)
}

/** Share image, big product shots and demo clips of a page, best first. */
export function pageMedia(html: string, base: string): PageMedia {
  const $ = cheerio.load(html);
  const abs = (u: string | undefined) => {
    if (!u) return undefined;
    try {
      const x = new URL(u.trim(), base);
      return x.protocol === "https:" ? x.toString() : undefined;
    } catch {
      return undefined;
    }
  };
  const images: string[] = [];
  const videos: string[] = [];
  const addImg = (u: string | undefined) => {
    const a = abs(u);
    if (a && !BAD_PIC.test(a) && !/\.(svg|gif|ico)(\?|#|$)/i.test(a) && !images.includes(a)) images.push(a);
  };
  const addVid = (u: string | undefined) => {
    const a = abs(u);
    if (a && VIDEO.test(a) && !videos.includes(a)) videos.push(a);
  };
  addImg($('meta[property="og:image"]').attr("content"));
  addImg($('meta[name="twitter:image"]').attr("content"));
  addVid($('meta[property="og:video"]').attr("content"));
  $("video").each((_, el) => {
    addVid($(el).attr("src"));
    $(el).find("source").each((__, s) => addVid($(s).attr("src")));
    // (the poster is a frame of the same clip: using both shows one picture twice)
  });
  $("img").each((_, el) => {
    const e = $(el);
    const w = Number(e.attr("width") || 0);
    if (w && w < 500) return; // icons, avatars, small logos
    if (BAD_PIC.test(`${e.attr("alt") ?? ""} ${e.attr("class") ?? ""}`)) return;
    const set = (e.attr("srcset") || e.attr("data-srcset") || "").split(",").map((x) => x.trim().split(/\s+/)[0]).filter(Boolean);
    addImg(set[set.length - 1] || e.attr("data-src") || e.attr("src"));
  });
  const links: string[] = [];
  $("a[href]").each((_, el) => {
    const a = abs($(el).attr("href"));
    if (a && !links.includes(a)) links.push(a);
  });
  return { images: images.filter((u) => IMAGE.test(u) || !/\.[a-z0-9]{2,4}(\?|#|$)/i.test(u)).slice(0, 12), videos: videos.slice(0, 3), links: links.slice(0, 200) };
}

export interface ScreenDeps {
  html: (url: string) => Promise<{ url: string; html: string }>;
  save: (brandId: string, url: string, about: string, name: string) => Promise<MediaRef | undefined>;
}

const MIN_SIDE = 480;
/** Download a page picture/clip into the brand library (pictures smaller than MIN_SIDE or unreadable are dropped). */
async function saveToLibrary(brandId: string, url: string, about: string, name: string): Promise<MediaRef | undefined> {
  const known = listAssets(brandId).find((a) => (a as any).sourceUrl === url);
  if (known) return { src: known.url, kind: known.kind === "video" ? "video" : "image" };
  const dir = path.join(UPLOADS_DIR, brandId);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `dl-${nanoid(10)}.part`);
  try {
    const d = await downloadPublic(url, tmp, 30 * 1024 * 1024);
    const video = VIDEO.test(d.finalUrl) || /^video\//.test(d.contentType ?? "");
    const sharp = (await import("sharp")).default;
    let file: string;
    if (video) {
      file = path.join(dir, `${nanoid(10)}.mp4`);
      fs.renameSync(tmp, file);
    } else {
      const m = await sharp(tmp).metadata();
      if (!m.width || !m.height || Math.min(m.width, m.height) < MIN_SIDE) return undefined;
      // a page decoration (blurred colour blob, blank banner) is not a screen: real UI shots measured entropy 6.3-7.6,
      // sharpness 2-3; Remipop's yellow glow 3.3 / 0.08 (20 Dec 2026)
      const st = await sharp(tmp).resize(400, 400, { fit: "inside" }).greyscale().stats();
      if (!plainPicture(st)) return undefined;
      file = path.join(dir, `${nanoid(10)}.jpg`);
      await sharp(tmp).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 86 }).toFile(file);
    }
    const a = saveAsset({
      id: nanoid(12),
      brandId,
      kind: video ? "video" : "image",
      url: fileUrlFor(file),
      path: file,
      originalName: `${name}.${video ? "mp4" : "jpg"}`,
      mime: video ? "video/mp4" : "image/jpeg",
      size: fs.statSync(file).size,
      createdAt: nowIso(),
      about: about.slice(0, 120),
      sourceUrl: url,
    } as Asset);
    return { src: a.url, kind: video ? "video" : "image" };
  } catch {
    return undefined;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function fetchHtml(url: string): Promise<{ url: string; html: string }> {
  const { politeGet, robotsOf, net, browserReady } = await import("./web/read.ts");
  const u = new URL(url);
  if (!(await robotsOf(u.origin)).allows(u.pathname + u.search)) throw new Error(`${u.hostname} doesn't allow automated reading (robots.txt)`);
  const r = await politeGet(url);
  // a script-built site gives an empty shell: the server browser renders it
  if (browserReady() && /<script/i.test(r.body) && pageMedia(r.body, r.url).images.length < 2) {
    const b = await net.browse(r.url).catch(() => undefined);
    if (b?.status === 200) return { url: b.url, html: b.html };
  }
  return { url: r.url, html: r.body };
}

/**
 * Up to `max` real pictures/clips of the tool a post is about, saved in the brand library. `links` = the lead and
 * research URLs; when none of them is the tool's own site, the first article's outbound links are searched for it.
 */
export async function toolScreens(brandId: string, topic: string, links: string[], max = 4, deps: Partial<ScreenDeps> = {}): Promise<MediaRef[]> {
  const html = deps.html ?? fetchHtml;
  const save = deps.save ?? saveToLibrary;
  const words = toolWords(topic);
  let site = pickToolSite(links, words);
  const pages: { url: string; html: string }[] = [];
  if (!site || !words.some((w) => new URL(site!).hostname.includes(w))) {
    // the official site is usually linked from the article
    for (const l of links.slice(0, 2)) {
      const p = await html(l).catch(() => undefined);
      if (!p) continue;
      pages.push(p);
      const found = pickToolSite(pageMedia(p.html, p.url).links, words);
      if (found && words.some((w) => new URL(found).hostname.includes(w))) {
        site = found;
        break;
      }
    }
  }
  const out: MediaRef[] = [];
  const name = words[0] || "tool";
  if (site) {
    const p = await html(new URL("/", site).toString()).catch(() => undefined);
    if (p) pages.unshift(p);
  }
  for (const p of pages) {
    const host = new URL(p.url).hostname.replace(/^www\./, "");
    if (NOT_TOOL.test(host) && pages.length > 1) continue; // article pictures only when the site gave nothing
    const m = pageMedia(p.html, p.url);
    for (const u of [...m.videos.slice(0, 1), ...m.images]) {
      if (out.length >= max) break;
      const ref = await save(brandId, u, `${name} official screen ${host}`, `screen-${host}-${out.length + 1}`);
      if (ref && !out.some((x) => x.src === ref.src)) out.push(ref);
    }
    if (out.length >= max) break;
  }
  return out;
}

const scenesOf = (spec: any): any[] => (spec?.engine === "hyperframes" ? spec?.templateInput?.scenes ?? [] : Array.isArray(spec?.scenes) ? spec.scenes : []);

/** Put the screens on the reel: scene 1 always (a real screen first), then the scenes with no picture, in order. */
export function placeScreens(spec: any, screens: MediaRef[]): number {
  const sc = scenesOf(spec);
  const used = new Set(sc.slice(1).map((s) => s?.media?.src).filter(Boolean));
  const fresh = screens.filter((m, i) => !used.has(m.src) && screens.findIndex((x) => x.src === m.src) === i); // one picture, one scene
  if (!sc.length || !fresh.length) return 0;
  let k = 0;
  sc[0].media = fresh[k++];
  for (let i = 1; i < sc.length && k < fresh.length; i++) if (!sc[i]?.media?.src) sc[i].media = fresh[k++];
  return k;
}

/** Enough detail to be a screen or photo, not a blank or blurred decoration (sharp greyscale stats). */
export const plainPicture = (st: { entropy: number; sharpness: number }) => st.entropy >= 4.5 && st.sharpness >= 0.4;

/** Fetch the tool's screens for a post that has a topic and put them on its scenes. Returns how many were placed. */
export async function addToolScreens(postId: string, deps: Partial<ScreenDeps> = {}, extraLinks: string[] = []): Promise<number> {
  const post = getPost(postId);
  if (!post || post.type !== "reel") return 0;
  const topic = post.topic?.text ?? post.title ?? "";
  const links = [...extraLinks, ...(post.topic?.url ? [post.topic.url] : []), ...(post.research?.facts ?? []).flatMap((f) => f.urls ?? [])];
  if (!links.length) return 0;
  const screens = await toolScreens(post.brandId, topic, links, Math.min(4, scenesOf(post.spec).length), deps);
  if (!screens.length) return 0;
  const spec = structuredClone(post.spec) as any;
  const n = placeScreens(spec, screens);
  updatePost(postId, (x: Post) => void (x.spec = spec));
  console.log(`[tool-screens] ${postId}: ${n} real screen${n === 1 ? "" : "s"} of "${topic.slice(0, 60)}"`);
  return n;
}
