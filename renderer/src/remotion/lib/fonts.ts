// Google fonts loaded from the Google Fonts CSS API by the headless browser at render time.
// Rendering waits (delayRender) until the faces are loaded; if offline, it falls back to system stacks after a timeout.
import { continueRender, delayRender } from "remotion";
import type { ScriptFonts } from "../../../../shared/types.ts";
import { setArabicMode, scriptLang } from "./text.ts";

const FAMILIES: { css: string; name: string; faces: string[] }[] = [
  { css: "Anton", name: "Anton", faces: ["400"] },
  { css: "Bebas+Neue", name: "Bebas Neue", faces: ["400"] },
  { css: "Playfair+Display:ital,wght@0,400;0,700;1,400;1,700", name: "Playfair Display", faces: ["400", "700", "italic 400"] },
  { css: "Bodoni+Moda:ital,wght@0,400;0,700;1,400;1,700", name: "Bodoni Moda", faces: ["400", "700", "italic 700"] },
  { css: "Inter:wght@400;600;800", name: "Inter", faces: ["400", "600", "800"] },
  { css: "Space+Grotesk:wght@400;700", name: "Space Grotesk", faces: ["400", "700"] },
  { css: "JetBrains+Mono:wght@400;700", name: "JetBrains Mono", faces: ["400", "700"] },
  { css: "Caveat:wght@700", name: "Caveat", faces: ["700"] },
  { css: "Permanent+Marker", name: "Permanent Marker", faces: ["400"] },
  { css: "Montserrat:ital,wght@0,600;0,900;1,900", name: "Montserrat", faces: ["600", "900", "italic 900"] },
  { css: "Fraunces:ital,wght@0,400;0,700;1,400", name: "Fraunces", faces: ["400", "700", "italic 400"] },
  { css: "DM+Serif+Display", name: "DM Serif Display", faces: ["400"] },
  { css: "Special+Elite", name: "Special Elite", faces: ["400"] },
];

let loaded = false;
function loadAll() {
  if (loaded || typeof document === "undefined") return;
  loaded = true;
  const handle = delayRender("Loading Google fonts", { timeoutInMilliseconds: 60000 });
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    continueRender(handle);
  };
  const timer = setTimeout(finish, 20000); // offline: continue with fallbacks
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?" + FAMILIES.map((f) => "family=" + f.css).join("&") + "&display=block";
  link.onload = () => {
    const loads = FAMILIES.flatMap((f) => f.faces.map((face) => document.fonts.load(face + ' 48px "' + f.name + '"', "AaBb")));
    Promise.allSettled(loads).then(() => {
      clearTimeout(timer);
      finish();
    });
  };
  link.onerror = () => {
    clearTimeout(timer);
    finish();
  };
  document.head.appendChild(link);
}
loadAll();

// ---- Urdu (Arabic script) ----
// Urdu is set in Lateef (Google Fonts, SIL OFL; weights 500 and 700), never Nastaliq: the owner's rule. Lateef is small
// for its size, so its faces are registered as "Lateef Urdu" with size-adjust 130%: every font stack and size in the app
// stays as it is and Urdu letters come out 1.3x larger. Arabic posts (lang "ar") keep Noto Naskh Arabic, the standard
// Arabic lettering, and Lateef isn't loaded for them. Noto Naskh Arabic is also the fallback for glyphs Lateef lacks.
// Loaded only for specs with Arabic-script text (Reel / CarouselSlide / ImagePost / PinImage / ClipReel), and the render
// waits until the faces are ready. The render worker has Lateef installed (Dockerfile.worker), so it works offline too.
export const URDU_FAMILY = "Lateef Urdu";
/** The brand's own Arabic font (Brand brain → Urdu & Arabic fonts), used for dhikr and verses; falls back to the Urdu stack. */
export const ARABIC_FAMILY = "Brand Arabic";
export const LATEEF_SCALE = 1.3;
const LATEEF_CSS = "https://fonts.googleapis.com/css2?family=Lateef:wght@500;700&display=block";
const NASKH_CSS = "https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;700&display=block";
// the arabic subset Google serves for Lateef, used when the CSS can't be fetched (installed fonts are tried first anyway)
const ARABIC_RANGE = "U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC";

type Face = { src: string; weight: string; range?: string };
async function googleFaces(href: string): Promise<Face[]> {
  const css = await (await fetch(href)).text();
  const out: Face[] = [];
  for (const block of css.split("@font-face").slice(1)) {
    const src = block.match(/src:\s*(url\([^)]+\)[^;]*);/)?.[1];
    if (!src) continue;
    out.push({ src, weight: block.match(/font-weight:\s*(\d+)/)?.[1] ?? "400", range: block.match(/unicode-range:\s*([^;]+);/)?.[1] });
  }
  return out;
}
const addFaces = (faces: FontFace[]) =>
  Promise.allSettled(faces.map(async (f) => (document.fonts as unknown as { add: (f: FontFace) => void }).add(await f.load())));

/** Lateef as "Lateef Urdu": 500 covers weights up to 649, 700 the bolder ones, both 1.3x larger. */
// Lateef ships with the renderer (SIL OFL 1.1), so Urdu/Arabic never fall back to another font when Google Fonts
// can't be reached from the render machine; Google's copy is only a last resort.
import lateefMediumUrl from "../fonts/Lateef-Medium.ttf";
import lateefBoldUrl from "../fonts/Lateef-Bold.ttf";

export function lateefFaces(google: Face[]): { family: string; src: string; weight: string; sizeAdjust: string; unicodeRange: string }[] {
  const local = (w: number) => (w >= 700 ? "local('Lateef Bold'), local('Lateef-Bold')" : "local('Lateef Medium'), local('Lateef-Medium')");
  return [500, 700].map((w) => {
    // only the Arabic-script part: Latin letters keep the stack's own Latin font
    const g = google.find((f) => Number(f.weight) === w && (f.range ?? "").includes("0600"));
    return {
      family: URDU_FAMILY,
      src: [local(w), `url(${w >= 700 ? lateefBoldUrl : lateefMediumUrl}) format("truetype")`, g?.src].filter(Boolean).join(", "),
      weight: w >= 700 ? "650 1000" : "1 649",
      sizeAdjust: `${Math.round(LATEEF_SCALE * 100)}%`,
      unicodeRange: g?.range ?? ARABIC_RANGE,
    };
  });
}

let urduLoaded = false;
/** Arabic-script fonts. lang "ar" loads only Naskh (standard Arabic lettering); otherwise Lateef (Urdu) + Naskh fallback. */
export function loadUrduFonts(lang?: string, scriptText?: string, brandFonts?: ScriptFonts) {
  const arabic = /^ar/i.test(lang ?? "") || (!lang && scriptText !== undefined && scriptLang(scriptText) === "ar");
  setArabicMode(arabic);
  if (urduLoaded || typeof document === "undefined") return;
  urduLoaded = true;
  const handle = delayRender("Loading Urdu fonts", { timeoutInMilliseconds: 60000 });
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    continueRender(handle);
  };
  const timer = setTimeout(finish, 25000); // offline: continue with installed fonts / system fallbacks
  const naskh = googleFaces(NASKH_CSS)
    .then((faces) => addFaces(faces.map((f) => new FontFace("Noto Naskh Arabic", f.src, { weight: f.weight, display: "block", ...(f.range ? { unicodeRange: f.range } : {}) }))))
    .catch(() => undefined);
  // the brand's own font files (Brand brain) replace Lateef under the same family name, so every style picks them up
  const custom = (url: string, family: string, scale?: number) =>
    addFaces([new FontFace(family, `url(${JSON.stringify(url)})`, { weight: "1 1000", display: "block", unicodeRange: ARABIC_RANGE, sizeAdjust: `${scale ?? 100}%` } as FontFaceDescriptors)]);
  const brandArabic = brandFonts?.arabic ? custom(brandFonts.arabic, ARABIC_FAMILY, brandFonts.arabicScale) : Promise.resolve();
  // Lateef for Arabic posts too (owner's rule, Dec 2026: every Arabic-script line in Lateef); Naskh stays as the fallback
  const lateef = brandFonts?.urdu
    ? custom(brandFonts.urdu, URDU_FAMILY, brandFonts.urduScale)
    : googleFaces(LATEEF_CSS)
        .catch(() => [] as Face[])
        .then((g) => addFaces(lateefFaces(g).map((f) => new FontFace(f.family, f.src, { weight: f.weight, display: "block", unicodeRange: f.unicodeRange, sizeAdjust: f.sizeAdjust } as FontFaceDescriptors))));
  Promise.allSettled([naskh, lateef, brandArabic]).finally(() => {
    clearTimeout(timer);
    finish();
  });
}

const anton = "Anton";
const bebas = "Bebas Neue";
const playfair = "Playfair Display";
const bodoni = "Bodoni Moda";
const inter = "Inter";
const spaceGrotesk = "Space Grotesk";
const mono = "JetBrains Mono";
const caveat = "Caveat";
const marker = "Permanent Marker";
const montserrat = "Montserrat";
const fraunces = "Fraunces";
const dmSerif = "DM Serif Display";
const elite = "Special Elite";

const SANS = "'Segoe UI', Arial, Helvetica, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
const COND = "Impact, 'Arial Narrow', 'Segoe UI', sans-serif";
const MONO = "Consolas, 'Courier New', monospace";

const q = (f: string) => `'${f}'`;
// Appended to every stack: Latin fonts have no Arabic glyphs, so Urdu text falls back per glyph to Lateef
// (Arabic posts don't load Lateef, so theirs falls through to Naskh).
const URDU = `'${URDU_FAMILY}', 'Noto Naskh Arabic'`;

export const FONTS = {
  condensed: `${q(anton)}, ${URDU}, ${COND}`,
  bebas: `${q(bebas)}, ${URDU}, ${COND}`,
  serif: `${q(playfair)}, ${URDU}, ${SERIF}`,
  didone: `${q(bodoni)}, ${URDU}, ${SERIF}`,
  sans: `${q(inter)}, ${URDU}, ${SANS}`,
  grotesk: `${q(spaceGrotesk)}, ${URDU}, ${SANS}`,
  mono: `${q(mono)}, ${URDU}, ${MONO}`,
  hand: `${q(caveat)}, ${URDU}, 'Segoe Print', cursive`,
  marker: `${q(marker)}, ${URDU}, 'Segoe Print', cursive`,
  heavy: `${q(montserrat)}, ${URDU}, ${SANS}`,
  soft: `${q(fraunces)}, ${URDU}, ${SERIF}`,
  display: `${q(dmSerif)}, ${URDU}, ${SERIF}`,
  /** Typewriter face (archive style). */
  typewriter: `${q(elite)}, ${URDU}, 'Courier New', monospace`,
  /** Urdu captions / explicit Urdu text: Lateef first, Naskh fallback. */
  urdu: `${URDU}, serif`,
  /** Arabic dhikr / verses: the brand's Arabic font when set, else the Urdu stack. */
  arabic: `'${ARABIC_FAMILY}', ${URDU}, serif`,
} as const;

const known: Record<string, string> = {
  anton: FONTS.condensed,
  "bebas neue": FONTS.bebas,
  "playfair display": FONTS.serif,
  "bodoni moda": FONTS.didone,
  inter: FONTS.sans,
  "space grotesk": FONTS.grotesk,
  "jetbrains mono": FONTS.mono,
  caveat: FONTS.hand,
  "permanent marker": FONTS.marker,
  montserrat: FONTS.heavy,
  fraunces: FONTS.soft,
  "dm serif display": FONTS.display,
  "special elite": FONTS.typewriter,
};

/** If the brand asks for a font we have loaded, use it; otherwise keep the style's own font. */
export function brandFont(requested: string | undefined, styleDefault: string): string {
  if (!requested) return styleDefault;
  const k = requested.toLowerCase().replace(/['"]/g, "").split(",")[0].trim();
  return known[k] ?? styleDefault;
}
