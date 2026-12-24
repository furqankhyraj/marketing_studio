// Zikr films 1-4: the day clock, the price tags, the mountain of debt, the case file.
import { esc, glow, grad, loop, plain, rgba, rng, round, starDots, svgOpen, T, text, W, type Film, type Shot } from "./zikr-film-kit.ts";

// ================================================================ waqt: a 24-hour clock, noon at the top, midnight at the bottom
const CX = 540;
const CY = 940;
const RING = 372;
const onClock = (h: number, r: number): [number, number] => {
  const a = ((h - 12) / 24) * Math.PI * 2 - Math.PI / 2;
  return [round(CX + r * Math.cos(a)), round(CY + r * Math.sin(a))];
};
const clockArc = (h0: number, h1: number, r: number) => `M${onClock(h0, r).join(" ")} A${r} ${r} 0 0 1 ${onClock(h1, r).join(" ")}`;
const QUARTERS = [
  { shot: "fajr", h: 6, sky: "dawn", c: "#FF9E6D" },
  { shot: "namaz", h: 12, sky: "noon", c: "#FFD24A" },
  { shot: "din", h: 18, sky: "dusk", c: "#F2678A" },
  { shot: "raat", h: 24, sky: "night", c: "#8FA2FF" },
];

export const waqt: Film = {
  cta: { bg: rgba("#0B1230", 0.72), fg: "#FFFFFF", pillBg: "#FFD24A", pillFg: "#1A1F3D" },
  draw({ shots, total, all }) {
    const r = rng(11);
    const arcs = QUARTERS.map((q, i) => {
      const d = clockArc(q.h - 2.86, q.h + 2.86, RING);
      return `<path d="${d}" fill="none" stroke="#FFFFFF" stroke-opacity=".14" stroke-width="54" stroke-linecap="round"/><path class="lit lit${i}" d="${d}" pathLength="1" stroke-dasharray="1.2" stroke-dashoffset="1.2" fill="none" stroke="${q.c}" stroke-width="54" stroke-linecap="round" opacity="0"/>`;
    }).join("");
    const ticks = Array.from({ length: 24 }, (_, h) => {
      const [x1, y1] = onClock(h, 322);
      const [x2, y2] = onClock(h, h % 6 ? 310 : 298);
      return `<path d="M${x1} ${y1} L${x2} ${y2}" stroke="#FFFFFF" stroke-opacity="${h % 6 ? 0.35 : 0.8}" stroke-width="${h % 6 ? 4 : 7}" stroke-linecap="round"/>`;
    }).join("");
    const rays = Array.from({ length: 12 }, (_, i) => `<path d="M0 -58 V-76" transform="rotate(${i * 30})" stroke="#FFE28A" stroke-width="9" stroke-linecap="round"/>`).join("");
    const house = (x: number, y: number, w: number, h: number) =>
      `<path d="M${x} ${y} v${-h} h${w} v${h} z M${x - 10} ${y - h} h${w + 20} v-14 h${-w - 20} z" fill="#141B3C"/><rect class="win" x="${x + w / 2 - 13}" y="${y - h + 26}" width="26" height="34" rx="13" fill="#FFD98A"/>`;
    const world = `${svgOpen(
      grad("wN", "#070B22", "#1B2558", "#33387A") + grad("wD", "#5B6FB5", "#F5A98A", "#FFD9A8") + grad("wM", "#3E9BE0", "#A9DCF7", "#E8F7FF") + grad("wK", "#3A2A6B", "#C4537F", "#FFB070") + glow("wSun", "#FFE28A", 0.8) + glow("wMoon", "#DCE4FF", 0.5),
    )}
<rect width="${W}" height="1920" fill="url(#wN)"/>
<g class="stars">${starDots(r, 90, 0, 1300)}</g>
<rect class="sky dawn" width="${W}" height="1920" fill="url(#wD)" opacity="0"/><rect class="sky noon" width="${W}" height="1920" fill="url(#wM)" opacity="0"/><rect class="sky dusk" width="${W}" height="1920" fill="url(#wK)" opacity="0"/>
<path d="M0 1500 Q 260 1390 560 1480 T ${W} 1440 V1920 H0 Z" fill="#26305F"/>
<path d="M0 1610 Q 300 1510 620 1590 T ${W} 1560 V1920 H0 Z" fill="#1B2450"/>
<g>${house(110, 1600, 110, 90)}${house(236, 1590, 90, 130)}${house(760, 1590, 120, 100)}${house(894, 1584, 96, 140)}
<path d="M440 1604 v-120 h190 v120 z M452 1484 q0 -92 83 -112 q83 20 83 112 z M531 1378 h8 v-34 h-8 z" fill="#141B3C"/><path d="M670 1604 v-230 h28 v230 z M664 1374 l20 -44 l20 44 z" fill="#141B3C"/><rect class="win" x="512" y="1532" width="46" height="72" rx="23" fill="#FFD98A"/></g>
<path d="M0 1604 H${W} V1920 H0 Z" fill="#141B3C"/>
<circle cx="${CX}" cy="${CY}" r="404" fill="#0B1230" opacity=".5"/>
${arcs}
<circle cx="${CX}" cy="${CY}" r="330" fill="#0F1738" opacity=".94"/>${ticks}
<g class="orbit"><g class="osun"><g transform="translate(${CX} ${CY - RING})"><circle r="120" fill="url(#wSun)"/>${rays}<circle r="46" fill="#FFC83A"/><circle r="34" fill="#FFE28A"/></g></g>
<g class="omoon"><g transform="translate(${CX} ${CY + RING}) rotate(180)"><circle r="100" fill="url(#wMoon)"/><path d="M14 -42 A44 44 0 1 0 14 42 A34 34 0 1 1 14 -42 Z" fill="#F4F6FF"/></g></g></g>
</svg>`;
    const js: string[] = [`tl.set(".orbit",{svgOrigin:"${CX} ${CY}",rotation:-180},0);tl.set(".osun",{opacity:.18},0);`];
    const hook = all("hook")[0];
    // the hook: a whole day runs past and nothing on the clock lights up
    if (hook) js.push(`tl.to(".osun",{opacity:1,duration:.5},${T(hook, 0.5)});tl.to(".osun",{opacity:.18,duration:.4},${T(hook, hook.dur - 0.9)});tl.to(".orbit",{rotation:180,duration:${round(hook.dur - 0.3)},ease:"power1.inOut"},${T(hook, 0.1)});tl.set(".orbit",{rotation:-180},${T(hook, hook.dur)});`);
    QUARTERS.forEach((q, i) => {
      const s = all(q.shot)[0];
      if (!s) return;
      js.push(`tl.to(".orbit",{rotation:${(q.h - 12) * 15},duration:1.1,ease:"power2.inOut"},${T(s)});`);
      js.push(`tl.set(".lit${i}",{opacity:1},${T(s, 0.5)});tl.to(".lit${i}",{attr:{"stroke-dashoffset":0},duration:1,ease:"power2.out"},${T(s, 0.5)});`);
      js.push(`tl.to(".osun",{opacity:${q.sky === "night" ? 0.18 : 1},duration:.8},${T(s)});tl.to(".omoon",{opacity:${q.sky === "night" ? 1 : 0.3},duration:.8},${T(s)});`);
      js.push(`tl.to(".sky",{opacity:0,duration:1},${T(s)});`);
      if (q.sky !== "night") js.push(`tl.to(".sky.${q.sky}",{opacity:1,duration:1},${T(s)});`);
      js.push(`tl.to(".win",{opacity:${q.sky === "noon" ? 0.15 : 1},duration:.8},${T(s)});`);
    });
    const end = all("app")[0];
    if (end) js.push(`tl.fromTo(".lit",{strokeWidth:54},{strokeWidth:66,duration:.35,yoyo:true,repeat:3},${T(end, 0.1)});`);
    js.push(loop(".stars", "opacity:.55", 1.4, total));
    const texts = shots.map((s) => {
      const i = QUARTERS.findIndex((q) => q.shot === s.shot);
      if (i >= 0)
        return `<div class="box wtop"><div class="in wn" style="background:${QUARTERS[i].c}">${i + 1}</div>${text(s.headline, 104, 70, 16, "whd")}</div>
<div class="box dial">${text(s.subtext, 58, 40, 24, "wz")}<div class="in ur wc" style="color:${QUARTERS[i].c}">${esc(s.bullets?.[0])}</div><div class="in ur wr">${esc(s.bullets?.[1])}</div></div>`;
      if (s.shot === "ayat") return `<div class="box dial">${text(s.headline, 76, 50, 18, "way")}<div class="in ur wr">${esc(s.subtext)}</div></div>`;
      if (s.shot === "app" && !s.m) return `<div class="box dial">${text(s.headline, 78, 56, 18)}</div>`;
      return `<div class="box wtop">${text(s.headline, 100, 64, 20, "whd")}</div>`;
    });
    const css = `
.wtop{left:70px;right:70px;top:270px;height:230px;flex-direction:row;gap:30px}
.whd{color:#fff;text-shadow:0 4px 24px rgba(8,12,40,.55)}.whd .acc{color:#FFD24A}
.wn{width:96px;height:96px;border-radius:50%;color:#141B3C;font:800 60px/96px Inter,Arial;line-height:96px!important;flex:none}
.dial{left:260px;width:560px;top:${CY - 290}px;height:580px;color:#fff}
.dial .way{color:#FFE9B0}.dial .wz{color:#fff}.dial .wc{font-size:92px}.dial .wr{font-size:36px;color:rgba(255,255,255,.72)}
`;
    return { css, world, texts, js: js.join("\n") };
  },
};

// ================================================================ sau: price tags drop, each fills a shelf of the safe
const SAFE_X = 540;
const SAFE_Y = 1240;
function safeSvg(r: () => number): string {
  // four levels of gold, each fills one quarter of the inside
  const level = (n: number) => {
    const y = SAFE_Y + 178 - (n - 1) * 82;
    return `<g class="lv lv${n}">${Array.from({ length: 16 }, (_, i) => {
      const row = i % 2;
      const x = SAFE_X - 168 + Math.floor(i / 2) * 48 + row * 22;
      return `<g transform="translate(${round(x + (r() - 0.5) * 8)} ${round(y - row * 38 + (r() - 0.5) * 8)})"><circle r="33" fill="#C98A12"/><circle cy="-5" r="33" fill="#FFC93C"/><circle cy="-5" r="23" fill="none" stroke="#E0A21B" stroke-width="5"/></g>`;
    }).join("")}</g>`;
  };
  return `<g class="safe">
<ellipse cx="${SAFE_X}" cy="${SAFE_Y + 282}" rx="430" ry="34" fill="#9A5B00" opacity=".3"/>
<rect x="${SAFE_X - 200}" y="${SAFE_Y + 236}" width="70" height="44" rx="10" fill="#0B2D33"/><rect x="${SAFE_X + 130}" y="${SAFE_Y + 236}" width="70" height="44" rx="10" fill="#0B2D33"/>
<rect x="${SAFE_X - 260}" y="${SAFE_Y - 250}" width="520" height="500" rx="40" fill="#14555C"/><rect x="${SAFE_X - 260}" y="${SAFE_Y - 250}" width="520" height="40" rx="20" fill="#1E727B"/>
<rect x="${SAFE_X - 210}" y="${SAFE_Y - 190}" width="420" height="400" rx="22" fill="#082127"/>
<circle class="sglow" cx="${SAFE_X}" cy="${SAFE_Y}" r="420" fill="url(#sGold)" opacity="0"/>
<clipPath id="safeIn"><rect x="${SAFE_X - 210}" y="${SAFE_Y - 260}" width="420" height="470" rx="22"/></clipPath>
<g clip-path="url(#safeIn)">${level(1)}${level(2)}${level(3)}${level(4)}</g>
<path d="M${SAFE_X + 260} ${SAFE_Y - 236} L${SAFE_X + 440} ${SAFE_Y - 290} V${SAFE_Y + 292} L${SAFE_X + 260} ${SAFE_Y + 236} Z" fill="#0F444B"/><path d="M${SAFE_X + 284} ${SAFE_Y - 200} L${SAFE_X + 418} ${SAFE_Y - 240} V${SAFE_Y + 240} L${SAFE_X + 284} ${SAFE_Y + 200} Z" fill="#1A626A"/>
<g transform="translate(${SAFE_X + 350} ${SAFE_Y}) scale(.72 1)"><circle r="62" fill="#D8A63A"/><circle r="40" fill="#0F444B"/>${[0, 60, 120].map((a) => `<path d="M-78 0 H78" transform="rotate(${a})" stroke="#F1C968" stroke-width="13" stroke-linecap="round"/>`).join("")}<circle r="16" fill="#F1C968"/></g>
</g>`;
}
/** Trousers with both pockets pulled out empty (clothes only, nobody in them). */
const pockets = (cls: string, tf: string) => `<g transform="${tf}"><g class="${cls}">
<path d="M-250 0 H250 L300 760 H40 L0 260 L-40 760 H-300 Z" fill="#35538C"/><path d="M-256 -70 H256 V14 H-256 Z" fill="#2A4475"/>
${[-190, -70, 70, 190].map((x) => `<rect x="${x - 11}" y="-84" width="22" height="110" rx="8" fill="#3E63A8"/>`).join("")}<circle cy="-28" r="20" fill="#E2B04A"/><path d="M0 14 V240" stroke="#26406F" stroke-width="7"/>
<path d="M-250 70 Q-170 90 -150 14 M250 70 Q170 90 150 14" stroke="#E2B04A" stroke-width="6" stroke-dasharray="16 10" fill="none"/>
<g class="ear eL"><path d="M-236 40 C-330 20 -440 90 -420 230 C-405 330 -300 340 -270 250 C-256 200 -240 130 -210 90 Z" fill="#FFF8E8" stroke="#D9CBA8" stroke-width="7"/><path d="M-398 220 C-380 290 -310 300 -290 240" stroke="#D9CBA8" stroke-width="6" stroke-dasharray="14 10" fill="none"/></g>
<g class="ear eR"><path d="M236 40 C330 20 440 90 420 230 C405 330 300 340 270 250 C256 200 240 130 210 90 Z" fill="#FFF8E8" stroke="#D9CBA8" stroke-width="7"/><path d="M398 220 C380 290 310 300 290 240" stroke="#D9CBA8" stroke-width="6" stroke-dasharray="14 10" fill="none"/></g></g></g>`;
const beads = (cx: number, cy: number, rx: number, ry: number, c: string, cls: string) =>
  `<g class="${cls}"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="#7A4A12" stroke-width="4"/>${Array.from({ length: 33 }, (_, i) => {
    const a = (i / 33) * Math.PI * 2 + Math.PI / 2;
    return `<circle cx="${round(cx + rx * Math.cos(a))}" cy="${round(cy + ry * Math.sin(a))}" r="${i ? 15 : 22}" fill="${i % 11 ? c : "#F7E3A6"}"/>`;
  }).join("")}<path d="M${cx} ${cy + ry + 16} v46 m-13 0 h26 l8 54 h-42 z" fill="${c}" stroke="${c}" stroke-width="6"/></g>`;

export const sau: Film = {
  cta: { bg: rgba("#FFE9B8", 0.86), fg: "#12363B", pillBg: "#14555C", pillFg: "#FFFFFF" },
  draw({ shots, all }) {
    const r = rng(23);
    const sun = Array.from({ length: 18 }, (_, i) => `<path d="M0 0 L-130 -1700 H130 Z" transform="rotate(${i * 20})" fill="#FFFFFF" opacity=".13"/>`).join("");
    const world = `${svgOpen(grad("sBg", "#FFC94D", "#F6A93B") + glow("sGold", "#FFE58A", 0.95))}
<rect width="${W}" height="1920" fill="url(#sBg)"/><g class="burst" transform="translate(540 1200)"><g class="burst-in">${sun}</g></g>
<path d="M0 1500 H${W} V1920 H0 Z" fill="#E08E22"/><path d="M0 1500 H${W} V1516 H0 Z" fill="#C87812"/>
<g class="safeWrap">${safeSvg(r)}</g>
<g class="split"><path d="M540 0 H${W} V1920 H540 Z" fill="#7FB7BE"/><path d="M540 1500 H${W} V1920 H540 Z" fill="#5E979F"/><path d="M536 0 h8 V1920 h-8 z" fill="#FFFFFF" opacity=".8"/>${pockets("miniP", "translate(812 1090) scale(.5)")}</g>
<g class="hookP">${pockets("bigP", "translate(540 860)")}<g class="moth"><path d="M0 0 C-34 -44 -66 -20 -42 10 C-60 34 -20 44 0 12 C20 44 60 34 42 10 C66 -20 34 -44 0 0 Z" fill="#8C6A3F"/><path d="M0 -10 V24" stroke="#4F3A1E" stroke-width="8" stroke-linecap="round"/></g></g>
<g class="tasbeeh" opacity="0">${beads(370, 790, 100, 116, "#1F7A5C", "")}${beads(710, 790, 100, 116, "#8C2F39", "")}</g>
</svg>`;
    const js: string[] = [`tl.set(".split",{opacity:0},0);tl.set(".lv",{opacity:0,y:-260},0);tl.set(".safeWrap",{opacity:0},0);tl.fromTo(".burst-in",{svgOrigin:"0 0",rotation:0},{rotation:40,duration:60,ease:"none"},0);`];
    const hook = all("hook")[0];
    if (hook) {
      js.push(`tl.fromTo(".bigP .eL",{scale:0,svgOrigin:"-236 60"},{scale:1,duration:.5,ease:"back.out(2.2)"},${T(hook, 0.5)});tl.fromTo(".bigP .eR",{scale:0,svgOrigin:"236 60"},{scale:1,duration:.5,ease:"back.out(2.2)"},${T(hook, 0.8)});`);
      js.push(`tl.fromTo(".moth",{x:760,y:1120,opacity:0},{x:880,y:760,opacity:1,duration:${round(hook.dur - 1.4)},ease:"sine.inOut"},${T(hook, 1.2)});`);
      js.push(`tl.to(".hookP",{opacity:0,duration:.3},${T(hook, hook.dur - 0.15)});`);
    }
    const am = all("ameer")[0];
    if (am) {
      js.push(`tl.set(".safeWrap",{opacity:1,scale:.62,x:-270,svgOrigin:"540 1500"},${T(am)});tl.set(".split",{opacity:1},${T(am)});tl.set(".lv",{opacity:1,y:0},${T(am)});tl.set(".sglow",{opacity:.5},${T(am)});`);
      js.push(`tl.fromTo(".miniP",{y:60},{y:0,duration:.6,ease:"back.out(1.8)"},${T(am, 0.1)});`);
      // the poor man's own safe starts empty
      js.push(`tl.to(".split",{opacity:0,duration:.4},${T(am, am.dur - 0.4)});tl.to(".safeWrap",{scale:1,x:0,duration:.5,ease:"power2.inOut"},${T(am, am.dur - 0.45)});tl.to(".lv",{opacity:0,duration:.3},${T(am, am.dur - 0.4)});tl.to(".sglow",{opacity:0,duration:.3},${T(am, am.dur - 0.4)});tl.set(".lv",{y:-260},${T(am, am.dur - 0.05)});`);
    }
    all("tag").forEach((s, i) => {
      js.push(`tl.fromTo("#s${s.idx} .tag",{rotation:${i % 2 ? 16 : -16},y:-760},{rotation:0,y:0,duration:1.2,ease:"elastic.out(1,.55)"},${T(s, 0.02)});`);
      js.push(`tl.to(".lv${i + 1}",{y:0,opacity:1,duration:.6,ease:"bounce.out"},${T(s, Math.min(1.3, s.dur * 0.4))});tl.to(".sglow",{opacity:${round(0.15 + i * 0.2)},duration:.5},${T(s, 1.4)});`);
    });
    const fz = all("fazl")[0];
    if (fz) js.push(`tl.to(".sglow",{opacity:1,duration:.6},${T(fz)});tl.fromTo(".tasbeeh",{opacity:0,y:-80},{opacity:1,y:0,duration:.8,ease:"back.out(1.6)"},${T(fz, 0.3)});`);
    const texts = shots.map((s) => {
      if (s.shot === "tag")
        return `<div class="tag"><div class="string"></div><div class="hole"></div>${text(s.headline, 104, 78, 14, "tz")}<div class="in ur tb">${esc(s.bullets?.[0])}</div><div class="cut"></div>${text(s.subtext, 62, 48, 26, "tv")}</div>`;
      if (s.shot === "fazl") return `<div class="box stop">${text(s.headline, 84, 60, 26, "shd")}<div class="in ur sref">${esc(s.bullets?.[0])}</div></div>`;
      return `<div class="box stop">${text(s.headline, 126, 80, 13, "shd")}</div>`;
    });
    const css = `
.stop{left:60px;right:60px;top:280px;height:${300}px;color:#12363B}
.shd .acc{color:#B3261E}.sref{font-size:40px;color:#5B3A06}
.shot-ameer .stop{left:110px;right:110px;top:300px;height:210px;background:#FFF8E8;border-radius:34px;box-shadow:0 18px 0 rgba(18,54,59,.16)}
.tag{position:absolute;left:170px;width:740px;top:300px;height:640px;border-radius:46px;background:#FFF8E8;box-shadow:0 24px 0 rgba(150,86,0,.25);transform-origin:50% -300px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:80px 40px 30px;color:#12363B}
.tag .string{position:absolute;left:367px;top:-420px;width:6px;height:455px;background:#7A4A12}.tag .hole{position:absolute;left:342px;top:24px;width:56px;height:56px;border-radius:50%;background:#F6A93B;border:10px solid #D8A63A}
.tag .tz{color:#14555C}.tag .tb{font-size:58px;color:#fff;background:#B3261E;border-radius:999px;padding:0 46px;margin-top:22px}
.tag .cut{width:88%;border-top:6px dashed #D9CBA8;margin:26px 0 12px}
`;
    return { css, world, texts, js: js.join("\n") };
  },
};

// ================================================================ qarz: a mountain of bills over a small house, gone by dawn
function billPile(r: () => number): string[] {
  // three slabs of the pile (top, middle, base); every sheet is a small bill with lines
  const groups: string[][] = [[], [], []];
  const PEAK = 700;
  const BASE = 1560;
  for (let i = 0; i < 250; i++) {
    const f = Math.sqrt((i + 0.5) / 250); // 0 peak .. 1 base, more sheets lower down
    const y = PEAK + f * (BASE - PEAK);
    const half = 40 + f * 400;
    const x = 540 + (r() * 2 - 1) * half;
    const w = 92 + r() * 46;
    const h = w * 1.28;
    const paper = ["#FBF6EA", "#F1E8D2", "#FFFFFF", "#F7DCD3", "#E4ECF2"][Math.floor(r() * 5)];
    const red = r() < 0.16;
    const line = (k: number, q: number) => `<path d="M${round(-w * 0.34)} ${round(-h * 0.3 + k * h * 0.15)} h${round(w * q)}" stroke="${red && !k ? "#C8412F" : "#A9A392"}" stroke-width="${k ? 5 : 9}" stroke-linecap="round"/>`;
    groups[f < 0.56 ? 0 : f < 0.8 ? 1 : 2].push(
      `<g class="sh"><g transform="translate(${round(x)} ${round(y)}) rotate(${round((r() - 0.5) * 78)})"><rect x="${round(-w / 2 + 5)}" y="${round(-h / 2 + 9)}" width="${round(w)}" height="${round(h)}" rx="5" fill="#1B1B3A" opacity=".22"/><rect x="${round(-w / 2)}" y="${round(-h / 2)}" width="${round(w)}" height="${round(h)}" rx="5" fill="${paper}"/>${line(0, 0.42)}${line(1, 0.66)}${line(2, 0.58)}${line(3, 0.66)}</g></g>`,
    );
  }
  return groups.map((g) => g.join(""));
}

export const qarz: Film = {
  cta: { bg: rgba("#FFF1DC", 0.84), fg: "#2A2350", pillBg: "#2A2350", pillFg: "#FFFFFF" },
  draw({ shots, total, all }) {
    const r = rng(37);
    const [g1, g2, g3] = billPile(r);
    const world = `${svgOpen(grad("qN", "#171436", "#34306B", "#5A4B8C") + grad("qD", "#6FA6DE", "#FFD0A0", "#FFEBC8") + grad("qG", "#5E7F4C", "#3F6138") + glow("qSun", "#FFE9A8", 1))}
<g class="cam"><rect y="-400" width="${W}" height="2320" fill="url(#qN)"/><g class="qstars">${starDots(r, 80, 0, 1100)}</g>
<rect class="day" y="-400" width="${W}" height="2320" fill="url(#qD)" opacity="0"/>
<g class="qsun"><circle cx="540" cy="1230" r="420" fill="url(#qSun)"/><circle cx="540" cy="1230" r="96" fill="#FFD45E"/></g>
<g class="sabir" opacity="0"><path d="M-200 1600 L60 1130 L150 1170 L330 800 L400 830 L560 500 L660 690 L720 660 L900 1010 L970 980 L1280 1600 Z" fill="#7F73BD"/><path d="M560 500 L660 690 L720 660 L900 1010 L970 980 L1280 1600 H640 L700 1200 L600 960 L640 760 Z" fill="#5F54A0"/><path d="M400 830 L560 500 L640 760 L590 720 L540 790 L490 740 Z" fill="#B5A9E6"/></g>
<path d="M0 1440 Q 200 1330 420 1430 T 800 1410 T ${W} 1430 V1640 H0 Z" fill="#2B2A5E"/><path class="day" opacity="0" d="M0 1440 Q 200 1330 420 1430 T 800 1410 T ${W} 1430 V1640 H0 Z" fill="#9BB57C"/>
<rect y="1540" width="${W}" height="380" fill="#211F49"/><rect class="day" opacity="0" y="1540" width="${W}" height="380" fill="url(#qG)"/>
<path class="road" opacity="0" d="M520 1440 Q 600 1500 470 1580 Q 330 1680 420 1920 H760 Q 640 1700 640 1580 Q 650 1490 560 1440 Z" fill="#F4DDB0"/>
<path class="shade" d="M40 1560 H1040 L1080 1920 H0 Z" fill="#0D0B26" opacity=".55"/>
<g class="pileAll"><g class="pile p3">${g3}</g><g class="pile p2">${g2}</g><g class="pile p1">${g1}</g></g>
<g class="qhouse"><path d="M700 1790 v-112 h190 v112 z" fill="#E9D3AE"/><path d="M676 1684 L795 1590 L914 1684 Z" fill="#B4553F"/><rect x="724" y="1710" width="44" height="44" rx="6" fill="#FFD66B"/><rect x="812" y="1716" width="46" height="74" rx="6" fill="#7A4A2A"/><path d="M746 1710 v44 M724 1732 h44" stroke="#8B6A2B" stroke-width="5"/></g>
<g class="qbirds" fill="none" stroke="#4B4A7A" stroke-width="7" stroke-linecap="round" opacity="0"><path d="M0 0 q18 -16 34 0 q16 -16 34 0"/><path d="M90 44 q14 -12 26 0 q12 -12 26 0"/></g></g>
</svg>`;
    const js: string[] = [`tl.set(".qsun",{y:420,opacity:0},0);${loop(".qstars", "opacity:.5", 1.3, total)}`];
    const hook = all("hook")[0];
    if (hook) js.push(`tl.fromTo(".pile",{y:-1500},{y:0,duration:.9,ease:"bounce.out",stagger:.14},${T(hook, 0)});`);
    const ph = all("pahaar")[0];
    if (ph) {
      js.push(`tl.to(".cam",{y:110,scale:1.1,svgOrigin:"540 760",duration:${round(ph.dur * 0.3)},ease:"power1.inOut"},${T(ph)});tl.to(".cam",{y:0,scale:1,duration:1.2,ease:"power2.inOut"},${T(ph, ph.dur * 0.3)});tl.to(".sabir",{opacity:1,duration:.9},${T(ph, ph.dur * 0.3)});tl.fromTo(".sabir",{y:500},{y:0,duration:1.2,ease:"power2.out"},${T(ph, ph.dur * 0.3)});`);
      // the pile next to the real mountain it is compared with
      js.push(`tl.to(".pileAll",{scale:.6,svgOrigin:"540 1640",duration:1.2,ease:"power2.inOut"},${T(ph, ph.dur * 0.3)});tl.to(".pileAll",{scale:1,duration:.7,ease:"power2.inOut"},${T(ph, ph.dur - 0.7)});tl.to(".sabir",{opacity:0,duration:.5},${T(ph, ph.dur - 0.6)});`);
      const rest = ph.dur * 0.7 - 1.9; // a slow push in on the two mountains while the promise is told
      if (rest > 1) js.push(`tl.to(".cam",{scale:1.12,svgOrigin:"540 1300",duration:${round(rest)},ease:"none"},${T(ph, ph.dur * 0.3 + 1.2)});tl.to(".cam",{scale:1,duration:.7,ease:"power2.inOut"},${T(ph, ph.dur - 0.7)});`);
    }
    const duas = all("dua");
    duas.forEach((s, i) => {
      const k = Math.min(3, Math.round(((i + 1) / duas.length) * 3));
      // the bills blow away one by one for as long as the dua is recited, so the picture never waits for the voice
      const t = T(s, s.dur * 0.12);
      const d = round(s.dur * 0.72);
      js.push(`tl.to(".p${k} .sh",{x:(i)=>(i%2?1:-1)*(260+(i*83)%420),y:(i)=>-260-(i*131)%520,rotation:(i)=>(i%2?1:-1)*(40+(i*37)%90),transformOrigin:"50% 50%",opacity:0,duration:1.7,ease:"power1.in",stagger:{amount:${round(Math.max(0.5, d - 1.7))}}},${t});`);
      js.push(`tl.to(".day",{opacity:${round(k / 3)},duration:${d},ease:"none"},${t});tl.to(".qsun",{y:${round(420 - k * 140)},opacity:${round(0.3 + k * 0.23)},duration:${d},ease:"none"},${t});tl.to(".qstars",{autoAlpha:${k > 1 ? 0 : 0.4},duration:${d}},${t});tl.to(".shade",{opacity:${round(0.55 - k * 0.18)},duration:${d}},${t});`);
      if (k === 3) js.push(`tl.to(".road",{opacity:1,duration:1.2},${T(s, s.dur * 0.5 + 0.7)});tl.fromTo(".qbirds",{opacity:0,x:-160,y:760},{opacity:1,x:1200,y:600,duration:9,ease:"none"},${T(s, s.dur * 0.5 + 1)});`);
    });
    const texts = shots.map((s) => {
      if (s.shot === "dua") {
        const [n, of] = (s.counter ?? "").split("/").map((x) => Number(x.trim()));
        const dots = of ? Array.from({ length: of }, (_, i) => `<span class="qd${i < n ? " on" : ""}"></span>`).join("") : "";
        return `<div class="box qcard">${text(s.headline, 66, 50, 34, "qz")}<div class="in qrow">${dots}<b>${esc(plain(s.counter))}</b></div><div class="ur qn">${esc(s.bullets?.[0])}</div></div>`;
      }
      const big = s.shot === "hook";
      return `<div class="box qtop${s.shot === "matlab" ? " light" : ""}">${text(s.headline, big ? 118 : 80, 56, big ? 15 : 28, "qhd")}${s.subtext ? `<div class="in ur qr">${esc(s.subtext)}</div>` : ""}</div>`;
    });
    const css = `
.qtop{left:70px;right:70px;top:270px;min-height:240px;color:#fff}.qhd{text-shadow:0 4px 26px rgba(15,12,50,.6)}.qhd .acc{color:#FFC76B}
.qtop.light{color:#2A2350}.qtop.light .qhd{text-shadow:none}.qr{font-size:40px;color:#7A4A12}
.qcard{left:50px;right:50px;top:272px;padding:14px 30px 18px;border-radius:26px;background:#FFFBF0;color:#2A2350;box-shadow:0 16px 50px rgba(15,12,50,.35)}
.qrow{display:flex;gap:16px;align-items:center;direction:ltr}.qrow b{font:800 40px/1 Inter,Arial;color:#B4553F;margin-left:10px}
.qd{width:34px;height:34px;border-radius:50%;border:5px solid #B4553F}.qd.on{background:#B4553F}
.qn{font-size:30px;color:#7D7799;line-height:1.5!important}
`;
    return { css, world, texts, js: js.join("\n") };
  },
};

// ================================================================ chaar: a case file on a desk, four sealed envelopes
const SLOT = [
  [738, 890],
  [342, 890],
  [738, 1250],
  [342, 1250],
] as const; // reading order: right to left, top to bottom
const SEAL = ["#B3261E", "#2F5DA8", "#7B3FA0", "#B07A12"];

export const chaar: Film = {
  captions: "bottom:300px", // below the cards and the reference: this screen is made to be screenshotted
  cta: { bg: rgba("#2A1A10", 0.8), fg: "#FFF3DC", pillBg: "#F0DDB2", pillFg: "#4A2A12" },
  draw({ shots, all }) {
    const r = rng(41);
    const cards = all("khat");
    const planks = Array.from({ length: 7 }, (_, i) => {
      const y = i * 280;
      const grain = Array.from({ length: 6 }, () => {
        const gy = y + 24 + r() * 230;
        return `<path d="M${round(r() * 300 - 60)} ${round(gy)} q ${round(200 + r() * 200)} ${round((r() - 0.5) * 34)} ${round(500 + r() * 500)} ${round((r() - 0.5) * 20)}" stroke="#4A2A16" stroke-opacity=".45" stroke-width="${round(2 + r() * 4)}" fill="none"/>`;
      }).join("");
      return `<rect y="${y}" width="${W}" height="280" fill="${i % 2 ? "#6B4024" : "#744729"}"/><rect y="${y}" width="${W}" height="5" fill="#3B2010"/>${grain}`;
    }).join("");
    const envelope = (i: number) => `<g class="env e${i}" transform="translate(${SLOT[i][0]} ${SLOT[i][1]})"><g class="ei">
<rect x="-170" y="-112" width="350" height="236" rx="12" fill="#2A1A10" opacity=".3"/><rect x="-176" y="-120" width="352" height="236" rx="12" fill="#EAD9B4"/><path d="M-176 104 L-20 -6 H20 L176 104 V116 H-176 Z" fill="#DCC797"/>
<path class="flap" d="M-176 -112 Q-176 -120 -168 -120 H168 Q176 -120 176 -112 L18 26 Q0 40 -18 26 Z" fill="#F4E7C8" stroke="#CDB680" stroke-width="4"/>
<g class="seal"><circle cy="14" r="46" fill="${SEAL[i]}"/><circle cy="14" r="35" fill="none" stroke="#FFFFFF" stroke-opacity=".4" stroke-width="4"/><text y="33" text-anchor="middle" font-family="Inter,Arial" font-weight="800" font-size="50" fill="#FFFFFF">${i + 1}</text></g></g></g>`;
    const world = `${svgOpen("")}${planks}
<circle cx="980" cy="230" r="150" fill="#3B2010" opacity=".35"/><circle cx="968" cy="214" r="140" fill="#F7F1E4"/><circle cx="968" cy="214" r="104" fill="#7A3E17"/><circle cx="968" cy="214" r="104" fill="none" stroke="#E5DAC2" stroke-width="10"/>
<g transform="rotate(-1.6 540 1080)"><path d="M70 660 H400 L440 600 H700 L740 660 H1010 V1560 H70 Z" fill="#2A1A10" opacity=".35" transform="translate(10 18)"/><path d="M70 660 H400 L440 600 H700 L740 660 H1010 V1560 H70 Z" fill="#D9AE63"/><rect x="100" y="690" width="880" height="840" rx="8" fill="#F8F1DF"/>${Array.from({ length: 15 }, (_, i) => `<path d="M130 ${750 + i * 54} H950" stroke="#D8CDB2" stroke-width="3"/>`).join("")}<path d="M850 640 v110 q0 26 -22 26 t-22 -26 v-96 q0 -16 13 -16 t13 16 v82" fill="none" stroke="#8A8F98" stroke-width="8"/></g>
${[0, 1, 2, 3].map(envelope).join("")}
<g transform="rotate(38 170 1720)"><rect x="40" y="1700" width="360" height="34" rx="17" fill="#1E2A44"/><rect x="40" y="1700" width="110" height="34" rx="17" fill="#C9A24A"/><path d="M400 1700 l52 17 l-52 17 z" fill="#C9C9D0"/></g>
<rect class="dimAll" width="${W}" height="1920" fill="#1B0F07" opacity="0"/></svg>`;
    const js: string[] = [];
    const hook = all("hook")[0];
    if (hook) js.push(`tl.fromTo(".env .ei",{y:-500,rotation:24,opacity:0},{y:0,rotation:0,opacity:1,duration:.6,ease:"power3.out",stagger:.18},${T(hook, 0.15)});`);
    cards.forEach((s, i) => {
      // the seal breaks, the flap opens, the card rises out of its own envelope
      js.push(`tl.to(".e${i} .ei",{scale:1.12,duration:.3},${T(s, 0.05)});tl.to(".e${i} .seal",{scale:0,duration:.25,transformOrigin:"50% 50%"},${T(s, 0.35)});tl.to(".e${i} .flap",{scaleY:-1,svgOrigin:"0 -120",duration:.35,ease:"power1.inOut"},${T(s, 0.5)});`);
      js.push(`tl.to(".dimAll",{opacity:.45,duration:.3},${T(s, 0.7)});tl.fromTo("#s${s.idx} .ccard",{x:${SLOT[i][0] - 540},y:${SLOT[i][1] - 960},scale:.25,rotation:${i % 2 ? 10 : -10},opacity:0},{x:0,y:0,scale:1,rotation:${i % 2 ? 1.2 : -1.2},opacity:1,duration:.6,ease:"back.out(1.3)"},${T(s, 0.75)});`);
      js.push(`tl.to(".dimAll",{opacity:0,duration:.25},${T(s, s.dur - 0.25)});tl.to(".e${i} .ei",{scale:1,opacity:.55,duration:.3},${T(s, s.dur - 0.25)});`);
    });
    const sab = all("sab")[0];
    if (sab) js.push(`tl.to(".env",{opacity:0,duration:.3},${T(sab)});tl.fromTo("#s${sab.idx} .mini",{scale:.4,opacity:0},{scale:1,opacity:1,duration:.45,ease:"back.out(1.6)",stagger:.14},${T(sab, 0.1)});`);
    const cardOf = (s: Shot, i: number, cls: string, max: number, min: number, chars: number) =>
      `<div class="${cls}" style="--c:${SEAL[i]}"><div class="ur cf"><span>${i + 1}</span>${esc(s.bullets?.[0])}</div>${text(s.headline, max, min, chars, "cz").replace('class="in ', 'class="')}<div class="ur cr">${esc(s.subtext)}</div></div>`;
    const texts = shots.map((s) => {
      if (s.shot === "khat") return cardOf(s, Math.max(0, cards.indexOf(s)), "ccard", 92, 62, 20);
      if (s.shot === "sab") return `<div class="strip in">${text(s.headline, 74, 60, 18).replace('class="in ', 'class="')}</div><div class="grid">${cards.map((c, i) => cardOf(c, i, "mini", 47, 36, 20)).join("")}</div><div class="box cbook in ur">${esc(s.subtext)}</div>`;
      return `<div class="strip in">${text(s.headline, 116, 74, 14).replace('class="in ', 'class="')}</div>`;
    });
    const css = `
.strip{position:absolute;left:150px;right:150px;top:300px;padding:0 40px;background:#FFFBF0;color:#3A2110;text-align:center;transform:rotate(-1.5deg);box-shadow:0 14px 34px rgba(20,8,0,.45);border-radius:8px}
.strip .acc{color:#B3261E}
.ccard{position:absolute;left:90px;right:90px;top:620px;min-height:680px;background:#FFFDF6;border-radius:18px;border-top:26px solid var(--c);box-shadow:0 40px 90px rgba(15,6,0,.55);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:26px;padding:40px 44px;text-align:center;color:#2B1A0E}
.cf{color:var(--c);font-size:78px;display:flex;align-items:center;gap:26px}.cf span{background:var(--c);color:#fff;width:84px;height:84px;border-radius:50%;font:800 48px/84px Inter,Arial;line-height:84px!important}
.cr{font-size:42px;color:#6D5A45}
.grid{position:absolute;left:44px;right:44px;top:530px;display:grid;grid-template-columns:1fr 1fr;gap:26px}
.mini{background:#FFFDF6;border-radius:18px;border-top:16px solid var(--c);height:410px;box-shadow:0 16px 40px rgba(15,6,0,.5);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:10px 20px;text-align:center;color:#2B1A0E}
.mini .cf{font-size:44px;gap:14px}.mini .cf span{width:52px;height:52px;font-size:30px;line-height:52px!important}.mini .cr{font-size:30px}
.cbook{left:240px;right:240px;top:1404px;font-size:36px;color:#3A2110;background:#F0DDB2;border-radius:999px;line-height:1.7!important}
`;
    return { css, world, texts, js: js.join("\n") };
  },
};
