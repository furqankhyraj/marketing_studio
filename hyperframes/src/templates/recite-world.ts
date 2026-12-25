// Recite world ("mere saath parho"): the viewer recites a dhikr N times with the reel, and a drawn world that IS the
// topic changes with every count. A ring counter stays on screen; the world behind it moves one step per recitation
// (dry land -> clouds -> rain -> green -> river -> orchard for istighfar). Made for dhikr reels where the reward is
// a promise the viewer can watch come true: show the problem, then the change after reciting.
//
// Scenes:
//   - no `counter`: a text scene (hook before the counts, payoff/verse after). headline (big), subtext, bullets[0] = reference chip.
//   - `counter: "n / N"`: one recitation. headline = the dhikr (Arabic), subtext = transliteration, bullets[0] = nudge pill.
// The world is chosen with scene.panel.title on any scene (default "rain"). Each new reel should get a new world.
import { markWords, runningText } from "./running-text.ts";
import { at, brandBar, ctaHtml, esc, fit, plain, rgba, round, SAFE, W, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";
import { MORE_WORLDS, rng, type Beat, type World } from "./recite-worlds.ts";

const DIAL_TOP = SAFE.top + 30;
const DIAL = 470; // ring diameter
const GROUND = 1260; // horizon line (y)


function countOf(s: TimedScene): { n: number; of: number } | undefined {
  const m = String(s.counter ?? "").match(/(\d+)\s*\/\s*(\d+)/);
  if (!m) return undefined;
  const of = Math.max(1, Number(m[2]));
  return { n: Math.min(of, Math.max(0, Number(m[1]))), of };
}

// ---------------------------------------------------------------- world: rain (istighfar)
function cloud(cx: number, cy: number, s: number, cls: string): string {
  const c = (x: number, y: number, r: number) => `<circle cx="${round(cx + x * s)}" cy="${round(cy + y * s)}" r="${round(r * s)}"/>`;
  return `<g class="${cls}">${c(-90, 10, 60)}${c(-30, -30, 80)}${c(50, -10, 70)}${c(110, 20, 50)}<rect x="${round(cx - 150 * s)}" y="${round(cy + 10 * s)}" width="${round(300 * s)}" height="${round(60 * s)}" rx="${round(30 * s)}"/></g>`;
}

function fruitTree(x: number, y: number, s: number, cls: string, fruitCls: string, r: () => number): string {
  const blobs = [
    [0, -170, 95],
    [-75, -135, 70],
    [75, -135, 72],
    [-40, -215, 62],
    [45, -220, 60],
  ];
  const fruits = Array.from({ length: 9 }, () => {
    const a = r() * Math.PI * 2;
    const d = 30 + r() * 80;
    return `<circle class="${fruitCls}" cx="${round(x + Math.cos(a) * d * s)}" cy="${round(y + (-165 + Math.sin(a) * d * 0.7) * s)}" r="${round(11 * s)}" fill="#E0443A"/>`;
  }).join("");
  return `<g class="${cls}">
<path d="M${x - 12 * s} ${y} L${x - 7 * s} ${y - 120 * s} L${x - 40 * s} ${y - 170 * s} M${x - 7 * s} ${y - 120 * s} L${x + 30 * s} ${y - 180 * s} M${x + 7 * s} ${y - 110 * s} L${x + 12 * s} ${y}" stroke="#7A4A2A" stroke-width="${round(22 * s)}" stroke-linecap="round" fill="none"/>
<g fill="#4E9F3D">${blobs.map(([bx, by, br]) => `<circle cx="${round(x + bx * s)}" cy="${round(y + by * s)}" r="${round(br * s)}"/>`).join("")}</g>
<g fill="#67B84F">${blobs.slice(0, 3).map(([bx, by, br]) => `<circle cx="${round(x + (bx - 15) * s)}" cy="${round(y + (by - 18) * s)}" r="${round(br * 0.55 * s)}"/>`).join("")}</g>
${fruits}</g>`;
}

function rainWorld(seed: number): { svg: string; css: string } {
  const r = rng(seed);
  // cracks on the dry ground
  const cracks = Array.from({ length: 16 }, () => {
    let x = 60 + r() * 960;
    let y = GROUND + 60 + r() * 560;
    let d = `M${round(x)} ${round(y)}`;
    for (let k = 0; k < 4; k++) {
      x += (r() - 0.5) * 140;
      y += (r() - 0.3) * 60;
      d += ` L${round(x)} ${round(y)}`;
    }
    return `<path d="${d}"/>`;
  }).join("");
  // rain: two identical bands of drops stacked, the group slides one band height and repeats seamlessly
  const BAND = 1000;
  const drops: string[] = [];
  for (let k = 0; k < 70; k++) {
    const x = r() * 1180 - 50;
    const y = r() * BAND;
    const len = 34 + r() * 30;
    for (const off of [0, BAND]) drops.push(`<line x1="${round(x)}" y1="${round(y + off)}" x2="${round(x - 8)}" y2="${round(y + off + len)}"/>`);
  }
  // grass tufts and flowers on the ground
  const tufts = Array.from({ length: 34 }, () => {
    const x = 30 + r() * 1020;
    const y = GROUND + 40 + r() * 600;
    const s = 0.7 + ((y - GROUND) / 600) * 0.9;
    return `<path class="tuft" d="M${round(x - 14 * s)} ${round(y)} Q${round(x - 10 * s)} ${round(y - 30 * s)} ${round(x - 20 * s)} ${round(y - 44 * s)} M${round(x)} ${round(y)} Q${round(x + 2 * s)} ${round(y - 36 * s)} ${round(x)} ${round(y - 56 * s)} M${round(x + 14 * s)} ${round(y)} Q${round(x + 12 * s)} ${round(y - 28 * s)} ${round(x + 24 * s)} ${round(y - 42 * s)}"/>`;
  }).join("");
  const flowerColors = ["#F7F2E8", "#FFD84D", "#F29BB8", "#B58CF0"];
  const flowers = Array.from({ length: 40 }, () => {
    const x = 30 + r() * 1020;
    const y = GROUND + 50 + r() * 600;
    const s = 0.6 + ((y - GROUND) / 600) * 0.8;
    return `<circle class="flower" cx="${round(x)}" cy="${round(y)}" r="${round(9 * s)}" fill="${flowerColors[Math.floor(r() * flowerColors.length)]}"/>`;
  }).join("");
  // small orchard on the horizon
  const orchard = [150, 300, 830, 960]
    .map((x, i) => fruitTree(x, GROUND + 30 + (i % 2) * 20, 0.42, "otree", "ofruit", r))
    .join("");
  // the river: from the horizon, winding down past the left of the plant to the bottom edge
  const river = `M470 ${GROUND + 4} C 420 ${GROUND + 120}, 600 ${GROUND + 200}, 470 ${GROUND + 320} S 160 ${GROUND + 480}, 250 ${GROUND + 680}`;
  const svg = `<svg class="world" viewBox="0 0 ${W} 1920" preserveAspectRatio="xMidYMid slice">
<defs>
  <linearGradient id="skyDry" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E7A867"/><stop offset="1" stop-color="#F6DDAE"/></linearGradient>
  <linearGradient id="skyGrey" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8E97A3"/><stop offset="1" stop-color="#C9CED3"/></linearGradient>
  <linearGradient id="skyBlue" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5DB2EC"/><stop offset="1" stop-color="#D8F0FF"/></linearGradient>
  <linearGradient id="groundDry" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#C99358"/><stop offset="1" stop-color="#A9713D"/></linearGradient>
  <linearGradient id="groundGreen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8CCB5E"/><stop offset="1" stop-color="#4E9F3D"/></linearGradient>
</defs>
<rect width="${W}" height="1920" fill="url(#skyDry)"/>
<rect class="sky-grey" width="${W}" height="1920" fill="url(#skyGrey)" opacity="0"/>
<rect class="sky-blue" width="${W}" height="1920" fill="url(#skyBlue)" opacity="0"/>
<circle class="sun" cx="800" cy="${GROUND - 330}" r="95" fill="#FFE9A8"/>
<g class="hills">
  <path d="M0 ${GROUND - 70} Q 200 ${GROUND - 190} 420 ${GROUND - 80} T 820 ${GROUND - 110} T ${W} ${GROUND - 60} V ${GROUND + 20} H 0 Z" fill="#D4A26A"/>
  <path class="hills-green" opacity="0" d="M0 ${GROUND - 70} Q 200 ${GROUND - 190} 420 ${GROUND - 80} T 820 ${GROUND - 110} T ${W} ${GROUND - 60} V ${GROUND + 20} H 0 Z" fill="#79B45A"/>
</g>
<rect y="${GROUND}" width="${W}" height="${1920 - GROUND}" fill="url(#groundDry)"/>
<g class="cracks" fill="none" stroke="#7B4C25" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${cracks}</g>
<rect class="ground-green" y="${GROUND}" width="${W}" height="${1920 - GROUND}" fill="url(#groundGreen)" opacity="0"/>
<g class="orchard">${orchard}</g>
<path class="river" d="${river}" fill="none" stroke="#6FC3EF" stroke-width="80" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/>
<path class="river-hi" d="${river}" fill="none" stroke="#C9EEFF" stroke-width="16" stroke-linecap="round" stroke-dasharray="0.04 0.08" pathLength="1" stroke-dashoffset="0" opacity="0"/>
<g class="tufts" fill="none" stroke="#3F8A31" stroke-width="6" stroke-linecap="round">${tufts}</g>
<g class="flowers">${flowers}</g>
<g class="plant-dry">
  <path d="M720 1640 Q 716 1560 700 1520 Q 690 1500 664 1508 M708 1556 Q 740 1540 752 1566" fill="none" stroke="#8A6239" stroke-width="12" stroke-linecap="round"/>
</g>
${fruitTree(720, 1650, 1.25, "tree", "fruit", r)}
<g class="clouds">${cloud(230, 520, 1.1, "cl cl1")}${cloud(760, 430, 1.25, "cl cl2")}${cloud(520, 640, 0.95, "cl cl3")}${cloud(-40, 700, 0.8, "cl cl4")}</g>
<g class="rain" stroke="#E8F4FF" stroke-width="5" stroke-linecap="round" opacity="0"><g class="drops">${drops.join("")}</g></g>
<g class="birds" fill="none" stroke="#2F4A5A" stroke-width="6" stroke-linecap="round" opacity="0">
  <path d="M0 0 q 18 -16 34 0 q 16 -16 34 0"/><path d="M90 40 q 14 -12 26 0 q 12 -12 26 0"/>
</g>
</svg>`;
  const css = `
.world .cl{fill:#FFFFFF}
.world .fruit,.world .ofruit{opacity:0}
`;
  return { svg, css };
}

/** Timeline for the rain world: each count moves the land one step, in proportion n/N (1-3 clouds, 4-6 rain, 7-8 green, 9 river, N orchard). */
function rainJs(beats: Beat[], total: number): string {
  const out: string[] = [];
  const BAND = 1000;
  out.push(`tl.fromTo(".world .drops",{y:-${BAND}},{y:0,duration:.55,ease:"none",repeat:${Math.ceil(total / 0.55) + 1}},0);`);
  out.push(`tl.fromTo(".world .sun",{scale:1},{scale:1.06,duration:1.6,ease:"sine.inOut",yoyo:true,repeat:${Math.ceil(total / 1.6)},transformOrigin:"50% 50%"},0);`);
  // growing things start at zero size, grown from their base
  out.push(`tl.set(".world .tree, .world .otree, .world .tuft, .world .plant-dry",{transformOrigin:"50% 100%"},0); tl.set(".world .tree, .world .otree, .world .tuft",{scale:0},0); tl.set(".world .flower",{scale:0,transformOrigin:"50% 50%"},0);`);
  // clouds sit off-screen, small and transparent until the first counts
  out.push(`tl.set(".world .cl",{opacity:0,scale:.6,transformOrigin:"50% 50%"},0);`);
  out.push(`tl.set(".world .cl1",{x:-420},0); tl.set(".world .cl2",{x:420},0); tl.set(".world .cl3",{y:-500},0); tl.set(".world .cl4",{x:-300},0);`);
  const did = new Set<string>();
  const once = (key: string, js: string) => {
    if (did.has(key)) return;
    did.add(key);
    out.push(js);
  };
  for (const b of beats) {
    const f = b.n / b.of;
    const t = round(b.start + 0.12);
    const T = String(t);
    if (f > 0 && f <= 0.35) {
      // clouds gather and darken a little more each count
      const k = Math.min(1, f / 0.3);
      out.push(`tl.to(".world .cl",{x:0,y:0,opacity:${round(0.55 + 0.45 * k)},scale:${round(0.7 + 0.3 * k)},fill:"${k >= 1 ? "#7D8794" : k > 0.5 ? "#A7AFB8" : "#D9DEE2"}",duration:.9,ease:"power2.out",stagger:.06},${T});`);
      out.push(`tl.to(".world .sky-grey",{opacity:${round(0.35 + 0.5 * k)},duration:.9},${T});`);
      out.push(`tl.to(".world .sun",{opacity:${round(1 - 0.7 * k)},duration:.9},${T});`);
    }
    if (f > 0.35 && f <= 0.65) {
      once("rain", `tl.to(".world .rain",{opacity:1,duration:.5},${T}); tl.to(".world .cl",{x:0,y:0,opacity:1,scale:1,fill:"#6F7986",duration:.5},${T}); tl.to(".world .sky-grey",{opacity:.95,duration:.5},${T}); tl.to(".world .sun",{opacity:0,duration:.5},${T});`);
      const k = (f - 0.35) / 0.3;
      out.push(`tl.to(".world .cracks",{opacity:${round(Math.max(0, 1 - k * 1.05))},duration:.9},${T});`);
      out.push(`tl.to(".world .ground-green",{opacity:${round(0.12 + 0.28 * k)},duration:.9},${T});`);
      out.push(`tl.fromTo(".world .plant-dry",{scaleY:1},{scaleY:1.04,duration:.3,yoyo:true,repeat:1},${T});`);
    }
    if (f > 0.65 && f <= 0.85) {
      const k = (f - 0.65) / 0.2;
      once("green", `tl.to(".world .cracks",{opacity:0,duration:.4},${T}); tl.to(".world .plant-dry",{scale:0,duration:.5,ease:"power2.in"},${T});`);
      out.push(`tl.to(".world .ground-green",{opacity:${round(0.55 + 0.45 * k)},duration:.9},${T});`);
      out.push(`tl.to(".world .hills-green",{opacity:${round(0.5 + 0.5 * k)},duration:.9},${T});`);
      out.push(`tl.to(".world .tree",{scale:${round(0.45 + 0.25 * k)},duration:.9,ease:"back.out(1.6)"},${T});`);
      out.push(`tl.to(".world .tuft",{scale:${round(0.6 + 0.4 * k)},duration:.5,ease:"back.out(2)",stagger:{each:.015,from:"random"}},${T});`);
      out.push(`tl.to(".world .rain",{opacity:${round(0.8 - 0.3 * k)},duration:.6},${T});`);
      out.push(`tl.to(".world .sky-grey",{opacity:${round(0.8 - 0.4 * k)},duration:.9},${T});`);
    }
    if (f > 0.85 && f < 1) {
      out.push(`tl.to(".world .river",{attr:{"stroke-dashoffset":0},duration:1.1,ease:"power2.inOut"},${T});`);
      out.push(`tl.to(".world .river-hi",{opacity:.8,duration:.5},${round(t + 0.6)});`);
      out.push(`tl.to(".world .rain",{opacity:.3,duration:.6},${T}); tl.to(".world .sky-grey",{opacity:.25,duration:.9},${T}); tl.to(".world .sky-blue",{opacity:.5,duration:.9},${T});`);
      out.push(`tl.to(".world .tree",{scale:.85,duration:.9,ease:"back.out(1.6)"},${T});`);
    }
    if (f >= 1) {
      // the promise: rain stops, clouds turn white and part, orchard + fruit + flowers + river all there
      out.push(`tl.to(".world .river",{attr:{"stroke-dashoffset":0},duration:.6},${T}); tl.to(".world .river-hi",{opacity:.8,duration:.5},${T});`);
      out.push(`tl.to(".world .rain",{opacity:0,duration:.5},${T}); tl.to(".world .sky-grey",{opacity:0,duration:.9},${T}); tl.to(".world .sky-blue",{opacity:1,duration:.9},${T});`);
      out.push(`tl.to(".world .cl",{fill:"#FFFFFF",opacity:.95,duration:.8},${T}); tl.to(".world .cl1, .world .cl4",{x:-260,duration:2.4,ease:"power1.inOut"},${T}); tl.to(".world .cl2",{x:300,duration:2.4,ease:"power1.inOut"},${T}); tl.to(".world .cl3",{y:-260,opacity:.7,duration:2.4,ease:"power1.inOut"},${T});`);
      out.push(`tl.to(".world .sun",{opacity:1,duration:.8},${T});`);
      out.push(`tl.to(".world .ground-green, .world .hills-green",{opacity:1,duration:.6},${T}); tl.to(".world .cracks",{opacity:0,duration:.3},${T}); tl.to(".world .plant-dry",{scale:0,duration:.3},${T});`);
      out.push(`tl.to(".world .tree",{scale:1,duration:.9,ease:"back.out(1.8)"},${T}); tl.to(".world .tuft",{scale:1,duration:.4,stagger:{each:.01,from:"random"}},${T});`);
      out.push(`tl.to(".world .otree",{scale:1,duration:.7,ease:"back.out(2)",stagger:.12},${round(t + 0.2)});`);
      out.push(`tl.fromTo(".world .fruit, .world .ofruit",{opacity:0,scale:0,transformOrigin:"50% 50%"},{opacity:1,scale:1,duration:.35,ease:"back.out(3)",stagger:{each:.03,from:"random"}},${round(t + 0.6)});`);
      out.push(`tl.to(".world .flower",{scale:1,duration:.4,ease:"back.out(2.5)",stagger:{each:.012,from:"random"}},${round(t + 0.4)});`);
      out.push(`tl.fromTo(".world .birds",{opacity:0,x:-160,y:${GROUND - 620}},{opacity:1,x:${W + 100},y:${GROUND - 760},duration:6,ease:"none"},${round(t + 0.5)});`);
      break;
    }
  }
  return out.join("\n");
}

const WORLDS: Record<string, World> = {
  rain: { draw: rainWorld, js: rainJs },
  ...MORE_WORLDS,
};

// ---------------------------------------------------------------- template
export const reciteWorld: TemplateDef = {
  id: "recite-world",
  name: "Recite world (say it with me)",
  description:
    "Say-it-with-me dhikr reel: a ring counter stays on screen while a drawn world behind it changes one step per recitation. Scenes with counter \"n / N\" are recitations (headline = dhikr in Arabic, subtext = transliteration, bullets[0] = a nudge such as \"don't scroll, every count is written\"); scenes without a counter are the hook before and the payoff/verse after (bullets[0] = reference; an Arabic headline may be split into lines with |). scene.panel.title picks the world: rain = dry cracked land -> clouds -> rain -> green -> river -> orchard (istighfar / rizq); lamps = dark street, a lamp lights per count, masjid glows (salawat); fortress = a qila rises round a house in a storm (la ilaha illallah); deep = rise from the dark deep sea to a sunrise shore (Ayat-e-Karima); shore = waves wash dark marks off the sand (subhanallahi wa bihamdihi, forgiveness); door = a key builds, a treasure door opens (la hawla); jar = a jar fills with blessings and overflows (alhamdulillah, shukr); kite = a tangled thread opens into a kite (rabbish rahli sadri, worry); desk = books glow, stars join, lamp on (rabbi zidni ilma); trees = a sapling grows to shade two old trees (dua for parents); two = dunya and akhirat light up, fire goes out (rabbana atina); qalam = Thursday dusk, a golden pen writes one line per count on a silver scroll (salawat). Flat 2D, light, no stock images.",
  tags: ["dhikr", "say-it-with-me", "counter", "tasbih", "islamic", "transformation", "light", "participation"],
  defaultSceneSec: 1.6,
  ctaSec: 3.4,
  fonts: { heading: "DM Serif Display", body: "Inter" },
  thumbAt: (ctx) => {
    const last = [...ctx.scenes].reverse().find((s) => countOf(s));
    return round(last ? last.start + Math.min(2.2, last.dur - 0.1) : ctx.cta.start - 0.3);
  },
  build(ctx: Ctx) {
    const p = ctx.pal;
    const worldId = ctx.scenes.map((s) => s.panel?.title?.trim().toLowerCase()).find((w) => w && WORLDS[w]) ?? "rain";
    const world = WORLDS[worldId]!;
    const drawn = world.draw(7 + ctx.scenes.length);
    const sf = ctx.brand.scriptFonts;
    let arabicFamily = `"Amiri Quran","Amiri","Noto Naskh Arabic",serif`;
    let fontFace = "";
    if (sf?.arabic && /^https?:\/\//i.test(sf.arabic)) {
      const ext = sf.arabic.toLowerCase().match(/\.(ttf|otf|woff2?)(?:\?|$)/)?.[1] ?? "ttf";
      ctx.assets.push({ name: `arabic.${ext}`, src: sf.arabic });
      fontFace = `@font-face{font-family:"Brand Arabic";src:url(./assets/arabic.${ext});font-display:block;size-adjust:${Number(sf.arabicScale) || 100}%}`;
      arabicFamily = `"Brand Arabic",${arabicFamily}`;
    }
    const ink = "#1E2A2F";
    // the share card carries more text than a keyword: a thicker veil keeps it readable over the world
    const veil = rgba("#FFFDF6", ctx.cta.share ? 0.8 : 0.35);
    const gold = p.secondary;

    const beats: Beat[] = ctx.scenes.flatMap((s) => {
      const c = countOf(s);
      return c ? [{ idx: s.idx, n: c.n, of: c.of, start: s.start }] : [];
    });
    const countScenes = ctx.scenes.filter((s) => countOf(s));
    const first = countScenes[0];
    const last = countScenes[countScenes.length - 1];
    const N = beats.length ? beats[0].of : 0;
    const dhikr = first ? first.headline : "";
    const translit = first?.subtext ?? "";
    const wide = plain(dhikr).length > 28;

    const css = `${fontFace}
#root{background:#F6DDAE}
.world{position:absolute;inset:0;width:${W}px;height:1920px}
${drawn.css}
.ar{font-family:${arabicFamily}!important;direction:rtl;letter-spacing:0!important}
/* dial */
#dial{z-index:5}
.dial{position:absolute;left:${(W - DIAL) / 2}px;top:${DIAL_TOP}px;width:${DIAL}px;height:${DIAL}px;border-radius:50%;
 background:${rgba("#FFFDF6", 0.9)};box-shadow:0 24px 70px ${rgba(ink, 0.25)};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}
.dial svg.ring{position:absolute;inset:-22px;width:${DIAL + 44}px;height:${DIAL + 44}px;transform:rotate(-90deg)}
.dial .dz{font-size:${fit(plain(dhikr), 92, 52, 12)}px;line-height:1.5;color:${ink};text-align:center;max-width:${DIAL - 70}px}
/* a long dhikr reads better on a wide strip under the ring; the ring then shows only the count */
.strip{position:absolute;left:${SAFE.left - 30}px;right:${SAFE.left - 30}px;top:${DIAL_TOP + DIAL + 36}px;padding:18px 34px 22px;border-radius:30px;background:${rgba("#FFFDF6", 0.92)};box-shadow:0 18px 50px ${rgba(ink, 0.22)};display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center}
.strip .dz{font-size:${fit(plain(dhikr), 92, 50, 26)}px;line-height:1.6;color:${ink}}
.strip .tr{font:600 30px/1.3 var(--fb);color:${rgba(ink, 0.65)};direction:ltr}
.dial.wide .nums{height:210px}.dial.wide .num{font-size:210px}
.dial .tr{font:600 30px/1.2 var(--fb);color:${rgba(ink, 0.65)};direction:ltr}
.dial .nums{position:relative;height:150px;width:300px;direction:ltr}
.dial .num{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:400 150px/1 var(--fh);color:${p.primary};opacity:0;font-variant-numeric:tabular-nums}
.dial .of{font:700 30px/1 var(--fb);color:${rgba(ink, 0.55)};direction:ltr;letter-spacing:.08em}
.bead{fill:${rgba(ink, 0.18)}}
/* nudges */
.nudge{position:absolute;left:${SAFE.left}px;right:${SAFE.left}px;top:${DIAL_TOP + DIAL + (wide ? (plain(dhikr).length > 60 ? 345 : 300) : 60)}px;display:flex;justify-content:center}
.nudge span{display:inline-block;padding:16px 38px;border-radius:999px;background:${rgba(ink, 0.78)};color:#FFFFFF;font:700 40px/1.3 var(--fb);text-align:center;max-width:880px}
/* text scenes (hook, payoff) */
.card{position:absolute;left:${SAFE.left - 20}px;right:${SAFE.left - 20}px;top:${SAFE.top + 20}px;padding:46px 50px;border-radius:36px;background:${rgba("#FFFDF6", 0.9)};
 box-shadow:0 24px 70px ${rgba(ink, 0.22)};display:flex;flex-direction:column;align-items:center;gap:26px;text-align:center;color:${ink}}
.card .hd{font-family:var(--fh);color:${ink};line-height:1.15}
.card .hd.ar{line-height:1.9;color:${ink}}
.card .sb{font:600 44px/1.35 var(--fb);color:${rgba(ink, 0.82)}}
.card .ref{font:700 28px/1.3 var(--fb);color:${gold};border:2px solid ${rgba(gold, 0.7)};border-radius:999px;padding:8px 22px}
.card .hd .acc{color:${p.primary}}
#cta{background:${veil};color:${ink}}
#cta .ctext{color:${ink}}
`;

    // beads around the ring, one per count
    const R = DIAL / 2 + 4;
    const C = DIAL / 2 + 22;
    const beadsSvg = N
      ? Array.from({ length: N }, (_, i) => {
          const a = (i / N) * Math.PI * 2;
          return `<circle class="bead b${i + 1}" cx="${round(C + Math.cos(a) * R)}" cy="${round(C + Math.sin(a) * R)}" r="${N > 40 ? 6 : 14}"/>`;
        }).join("")
      : "";
    const ring = `<svg class="ring" viewBox="0 0 ${DIAL + 44} ${DIAL + 44}"><circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="${rgba(ink, 0.1)}" stroke-width="10"/><circle class="arc" cx="${C}" cy="${C}" r="${R}" fill="none" stroke="${p.primary}" stroke-width="10" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/>${beadsSvg}</svg>`;
    const nums = beats.map((b) => `<div class="num n${b.n}">${b.n}</div>`).join("");
    const dial =
      first && last
        ? `<div id="dial" class="clip" data-start="${first.start}" data-duration="${round(last.end - first.start)}" data-track-index="2">
  ${
    wide
      ? `<div class="dial wide">${ring}<div class="nums">${nums}</div><div class="of">OF ${N}</div></div><div class="strip"><div class="dz ar">${markWords(plain(dhikr))}</div>${translit ? `<div class="tr">${esc(plain(translit))}</div>` : ""}</div>`
      : `<div class="dial">${ring}<div class="dz ar">${markWords(plain(dhikr))}</div>${translit ? `<div class="tr">${esc(plain(translit))}</div>` : ""}<div class="nums">${nums}</div><div class="of">OF ${N}</div></div>`
  }
</div>`
        : "";

    const sceneHtml = (s: TimedScene): string => {
      if (countOf(s)) {
        const nudge = s.bullets?.[0]?.trim();
        return `<section id="s${s.idx}" class="clip scene" data-start="${s.start}" data-duration="${s.dur}" data-track-index="3">${nudge ? `<div class="nudge"><span>${esc(plain(nudge))}</span></div>` : ""}</section>`;
      }
      const isAr = /[\u064B-\u0652]/.test(s.headline) && !/[ٹڈڑںےھگچپژکہ]/.test(s.headline);
      const size = isAr ? fit(plain(s.headline).replace(/\|/g, ""), 64, 46, 60) : fit(plain(s.headline).split("|").reduce((a, b) => (b.trim().length > a.length ? b.trim() : a), ""), 120, 76, 18);
      const ref = s.bullets?.[0]?.trim();
      return `<section id="s${s.idx}" class="clip scene" data-start="${s.start}" data-duration="${s.dur}" data-track-index="3">
  <div class="card"><div class="hd${isAr ? " ar" : ""}" style="font-size:${size}px">${isAr ? plain(s.headline).split("|").map((l) => `<div>${markWords(l.trim())}</div>`).join("") : s.headline.split("|").map((l) => `<div>${l.trim().split("*").map((x, i) => (i % 2 ? `<span class="acc">${markWords(x)}</span>` : markWords(x))).join("")}</div>`).join("")}</div>${s.subtext ? `<div class="sb">${esc(plain(s.subtext))}</div>` : ""}${ref ? `<div class="ref">${esc(ref)}</div>` : ""}</div>
</section>`;
    };

    const sections = ctx.scenes.map(sceneHtml);
    const run = runningText(ctx, sections.map((h, i) => (countOf(ctx.scenes[i]) ? markWords(plain(dhikr)) : h)), undefined, ctx.scenes.map((s) => (countOf(s) ? ".dz" : undefined)));
    const body = `<div id="bg" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="0">${drawn.svg}</div>
${dial}
${sections.join("\n")}
${run.html}
${brandBar(ctx, ink, `background:${rgba("#FFFFFF", 0.75)};padding:8px 28px 8px 8px;border-radius:999px`)}
${ctaHtml(ctx, { variant: "minimal", bg: veil, fg: ink, pillBg: p.primary, pillFg: "#FFFFFF" })}`;

    const js: string[] = [world.js(beats, ctx.total)];
    if (first) js.push(`tl.fromTo("#dial .dial",{scale:.6,opacity:0},{scale:1,opacity:1,duration:.5,ease:"back.out(1.8)"},${at(first, 0)}); if (document.querySelector("#dial .strip")) tl.fromTo("#dial .strip",{y:30,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(first, 0.1)});`);
    for (const b of beats) {
      const s = ctx.scenes[b.idx];
      const T = at(s, 0.05);
      js.push(`tl.set("#dial .num",{opacity:0},${T}); tl.fromTo("#dial .n${b.n}",{opacity:0,scale:1.5,y:-20},{opacity:1,scale:1,y:0,duration:.35,ease:"back.out(2.4)"},${T});`);
      js.push(`tl.to("#dial .arc",{attr:{"stroke-dashoffset":${round(1 - b.n / b.of)}},duration:.45,ease:"power2.out"},${T});`);
      js.push(`tl.to("#dial .b${b.n}",{fill:"${p.primary}",duration:.2},${T});`);
      js.push(`tl.fromTo("#dial .dial",{scale:1},{scale:1.05,duration:.16,yoyo:true,repeat:1,ease:"sine.out"},${T});`);
      js.push(`if (document.querySelector("#s${s.idx} .nudge")) tl.fromTo("#s${s.idx} .nudge span",{y:30,opacity:0},{y:0,opacity:1,duration:.35,ease:"back.out(2)"},${at(s, 0.15)});`);
      if (b.n === b.of) js.push(`tl.fromTo("#dial .dial",{boxShadow:"0 24px 70px rgba(0,0,0,.25)"},{boxShadow:"0 0 0 18px ${rgba(p.primary, 0.25)}, 0 24px 70px rgba(0,0,0,.25)",duration:.4,yoyo:true,repeat:1},${T});`);
    }
    for (const s of ctx.scenes.filter((x) => !countOf(x))) {
      js.push(`tl.fromTo("#s${s.idx} .card",{y:-40,opacity:0},{y:0,opacity:1,duration:.5,ease:"power3.out"},${at(s, 0.05)});`);
      js.push(`tl.fromTo("#s${s.idx} .card > *",{opacity:0,y:16},{opacity:1,y:0,duration:.4,stagger:.18},${at(s, 0.25)});`);
      js.push(`tl.to("#s${s.idx} .card",{opacity:0,y:-30,duration:.25},${at(s, s.dur - 0.27)});`);
    }
    js.push(run.js);
    return { css: css + run.css, body, js: js.join("\n") };
  },
};
