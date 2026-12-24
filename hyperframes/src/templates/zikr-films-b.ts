// Zikr films 5-9: the veins, the scale, the split-screen stopwatch, the mud room, the garden plan.
import { countUp, esc, glow, grad, isArabic, loop, plain, rgba, rng, round, starDots, svgOpen, T, text, W, type Film } from "./zikr-film-kit.ts";
import { markWords } from "./running-text.ts";

type P = [number, number];
/** Smooth path through points (Catmull-Rom to Bezier). */
function curve(p: P[]): string {
  let d = `M${p[0].map(round).join(" ")}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)];
    const b = p[i];
    const c = p[i + 1];
    const e = p[Math.min(p.length - 1, i + 2)];
    d += ` C${round(b[0] + (c[0] - a[0]) / 6)} ${round(b[1] + (c[1] - a[1]) / 6)} ${round(c[0] - (e[0] - b[0]) / 6)} ${round(c[1] - (e[1] - b[1]) / 6)} ${round(c[0])} ${round(c[1])}`;
  }
  return d;
}

// ================================================================ sehat: the veins of an ordinary hand light up, a group per count
const FINGERS: { base: P; mid: P; tip: P; w: number }[] = [
  { base: [404, 1330], mid: [350, 1150], tip: [312, 1010], w: 92 }, // little
  { base: [480, 1290], mid: [452, 1050], tip: [434, 850], w: 100 }, // ring
  { base: [568, 1280], mid: [574, 1030], tip: [580, 800], w: 104 }, // middle
  { base: [652, 1300], mid: [688, 1080], tip: [716, 890], w: 100 }, // index
  { base: [668, 1580], mid: [800, 1420], tip: [884, 1260], w: 112 }, // thumb
];
function veins(r: () => number): string[][] {
  const groups: string[][] = Array.from({ length: 10 }, () => []);
  const twig = (from: P, ang: number, len: number, g: number) => {
    const pts: P[] = [from];
    let [x, y] = from;
    for (let k = 0; k < 3; k++) {
      ang += (r() - 0.5) * 0.7;
      x += Math.cos(ang) * (len / 3);
      y += Math.sin(ang) * (len / 3);
      pts.push([x, y]);
    }
    groups[g].push(`<path d="${curve(pts)}" pathLength="1" stroke-width="4"/>`);
  };
  // forearm trunks
  groups[0].push(`<path d="${curve([[470, 1960], [486, 1840], [470, 1720], [500, 1600]])}" pathLength="1" stroke-width="13"/>`, `<path d="${curve([[610, 1960], [592, 1850], [612, 1730], [580, 1610]])}" pathLength="1" stroke-width="13"/>`, `<path d="${curve([[486, 1840], [540, 1780], [600, 1770]])}" pathLength="1" stroke-width="7"/>`);
  FINGERS.forEach((f, i) => {
    const root: P = i < 2 ? [500, 1600] : i < 4 ? [580, 1610] : [600, 1690];
    const tip: P = [f.tip[0], f.tip[1] - 8];
    const wob = () => (r() - 0.5) * 16;
    groups[i + 1].push(`<path d="${curve([root, [(root[0] + f.base[0]) / 2 + wob(), (root[1] + f.base[1]) / 2], f.base, [f.mid[0] + wob(), f.mid[1]], tip])}" pathLength="1" stroke-width="10"/>`);
    // twigs along the finger, alternating sides
    const dir = Math.atan2(f.tip[1] - f.base[1], f.tip[0] - f.base[0]);
    for (let k = 0; k < 7; k++) {
      const q = 0.08 + k * 0.13;
      twig([f.base[0] + (f.tip[0] - f.base[0]) * q, f.base[1] + (f.tip[1] - f.base[1]) * q], dir + (k % 2 ? 0.75 : -0.75), 44 + r() * 16, i < 2 ? 7 : 8);
    }
  });
  // palm web
  groups[6].push(`<path d="${curve([[500, 1600], [470, 1500], [400, 1440], [404, 1330]])}" pathLength="1" stroke-width="7"/>`, `<path d="${curve([[404, 1420], [500, 1390], [590, 1400], [660, 1370]])}" pathLength="1" stroke-width="7"/>`, `<path d="${curve([[580, 1610], [540, 1520], [560, 1440], [520, 1340]])}" pathLength="1" stroke-width="7"/>`);
  for (let k = 0; k < 28; k++) twig([420 + (k % 5) * 58 + r() * 20, 1340 + Math.floor(k / 5) * 56 + r() * 24], (k * 2.4) % 6.28, 46 + r() * 26, 9);
  for (let k = 0; k < 12; k++) twig([480 + (k % 3) * 58 + r() * 14, 1740 + Math.floor(k / 3) * 46 + r() * 20], -Math.PI / 2 + (r() - 0.5) * 1.6, 60 + r() * 30, 9);
  return groups;
}

export const sehat: Film = {
  cta: { bg: rgba("#1C0710", 0.74), fg: "#FFE9C7", pillBg: "#F2B84B", pillFg: "#2A0A14" },
  draw({ shots, all }) {
    const r = rng(53);
    const v = veins(r);
    // one silhouette: every part drawn once as a fat rim, then once as the skin, so the joins disappear
    const palm = "M396 1310 L668 1290 L684 1470 L640 1640 L618 1720 V1980 H462 V1720 L430 1640 L392 1470 Z";
    const shape = (grow: number, fill: string) =>
      `<g fill="${fill}" stroke="${fill}" stroke-linecap="round" stroke-linejoin="round"><path d="${palm}" stroke-width="${40 + grow}"/>${FINGERS.map((f) => `<path d="${curve([f.base, f.mid, f.tip])}" fill="none" stroke-width="${f.w + grow}"/>`).join("")}<path d="M640 1660 L668 1580" stroke-width="${120 + grow}"/></g>`;
    const world = `${svgOpen(grad("vBg", "#3A0F22", "#1C0710", "#0E0308") + glow("vGold", "#FFB84A", 0.7) + `<mask id="handM" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="1920">${shape(-6, "#FFFFFF")}</mask>`)}
<rect width="${W}" height="1920" fill="url(#vBg)"/><g opacity=".25">${starDots(r, 60, 0, 1900, "#E58AA0")}</g>
<circle class="vglow" cx="540" cy="1360" r="760" fill="url(#vGold)" opacity="0"/>
<g class="hand">${shape(12, "#D98C8C")}${shape(0, "#4A1626")}
<g mask="url(#handM)"><g class="dimv" fill="none" stroke="#8E4356" stroke-linecap="round">${v.flat().join("")}</g>
${v.map((g, i) => `<g class="vg vg${i + 1}" fill="none" stroke-linecap="round" opacity="0"><g stroke="#FF9E2E" stroke-opacity=".3" transform="translate(0 0)">${g.join("").replace(/stroke-width="(\d+)"/g, (_, w) => `stroke-width="${Number(w) * 2 + 10}"`)}</g><g stroke="#FFD77A">${g.join("")}</g></g>`).join("")}</g></g></svg>`;
    const js: string[] = [`tl.set(".vg path",{attr:{"stroke-dasharray":"1 1","stroke-dashoffset":1}},0);`];
    const hook = all("hook")[0];
    // a heartbeat in the sleeping veins
    if (hook) js.push(`tl.fromTo(".dimv",{opacity:.45},{opacity:1,duration:.28,yoyo:true,repeat:${Math.max(1, Math.floor(hook.dur / 0.28) | 1)}},${T(hook)});tl.set(".dimv",{opacity:.8},${T(hook, hook.dur)});tl.fromTo(".hand",{scale:1,svgOrigin:"540 1400"},{scale:1.015,duration:.28,yoyo:true,repeat:${Math.max(1, Math.floor(hook.dur / 0.28) | 1)}},${T(hook)});`);
    const beats = all("zikr");
    beats.forEach((s, i) => {
      const from = Math.floor((i / beats.length) * 10);
      const to = Math.floor(((i + 1) / beats.length) * 10);
      for (let g = from + 1; g <= to; g++) js.push(`tl.set(".vg${g}",{opacity:1},${T(s, 0.15)});tl.to(".vg${g} path",{attr:{"stroke-dashoffset":0},duration:1,ease:"power1.out"},${T(s, 0.15)});`);
      js.push(`tl.to(".vglow",{opacity:${round(0.08 + 0.055 * (i + 1))},duration:.6},${T(s, 0.2)});`);
    });
    const p = all("poora")[0];
    if (p) js.push(`tl.to(".vglow",{opacity:1,duration:.8},${T(p)});tl.fromTo(".hand",{scale:1,svgOrigin:"540 1400"},{scale:1.03,duration:.5,yoyo:true,repeat:1},${T(p, 0.1)});`);
    const texts = shots.map((s) => {
      if (s.shot === "ragein") {
        const n = countUp("veins", [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360].map(String), s.start + 0.3, Math.min(2.4, s.dur * 0.4), "0");
        js.push(n.js);
        const [a, b] = s.headline.split("360");
        return `<div class="box vtop vrow"><span class="in ur">${esc(a)}</span><div class="in vn">${n.html}</div><span class="in ur">${esc(b)}</span></div>`;
      }
      if (s.shot === "zikr") {
        const [n, of] = (s.counter ?? "").split("/").map((x) => Number(x.trim()));
        const bars = of ? Array.from({ length: of }, (_, i) => `<span class="${i < n ? "on" : ""}" style="height:${26 + ((i * 37) % 5) * 9}px"></span>`).join("") : "";
        // the dhikr itself stays put between counts, only the bars move
        return `<div class="box vtop"><div class="ar vz" style="font-size:62px">${plain(s.headline).split("|").map((l) => `<div>${markWords(l.trim())}</div>`).join("")}</div><div class="vb">${bars}<b>${esc(plain(s.counter))}</b></div></div>`;
      }
      return `<div class="box vtop">${text(s.headline, 100, 62, 18, "vhd")}${s.subtext ? `<div class="in ur vr">${esc(s.subtext)}</div>` : ""}</div>`;
    });
    js.push(...beats.map((s) => `tl.set("#s${s.idx}",{opacity:1},${T(s)});`));
    const css = `
.vtop{left:60px;right:60px;top:262px;height:440px;color:#FFE9C7;gap:14px}.vhd .acc{color:#FFB84A}
.vz{color:#FFD77A}.vrow{flex-direction:row;gap:30px;font-size:84px}.vn{font:900 190px/1 Inter,Arial;color:#FFB84A}
.vb{display:flex;align-items:center;gap:14px;direction:ltr;height:70px}.vb span{width:20px;border-radius:10px;background:#5E2436}.vb .on{background:#FFB84A}.vb b{font:800 40px/1 Inter,Arial;margin-left:16px;color:#FFE9C7}
.vr{font-size:42px;color:#E0A98F}
`;
    return { css, world, texts, js: js.join("\n") };
  },
};

// ================================================================ mizan: one shot of a scale that tips over
const PX = 540;
const PY = 750;
const ARM = 330;
export const mizan: Film = {
  cta: { bg: rgba("#FFF6E3", 0.82), fg: "#26305A", pillBg: "#26305A", pillFg: "#FFE9A8" },
  draw({ shots, total, all }) {
    const r = rng(61);
    const PANY = 440; // pan depth below the beam end
    const pan = (side: 1 | -1, cls: string, inside: string) => {
      const x = PX + side * ARM;
      const y = PY + PANY;
      return `<g class="${cls}"><path d="M${x} ${PY} L${x - 150} ${y} M${x} ${PY} L${x + 150} ${y} M${x} ${PY} L${x} ${y}" stroke="#7D86AC" stroke-width="6" fill="none"/>${inside}
<path d="M${x - 180} ${y} H${x + 180} Q${x + 150} ${y + 92} ${x} ${y + 96} Q${x - 150} ${y + 92} ${x - 180} ${y} Z" fill="#3C477C"/><path d="M${x - 180} ${y} H${x + 180} L${x + 172} ${y + 22} H${x - 172} Z" fill="#D9AE4F"/><circle cx="${x}" cy="${PY}" r="17" fill="#D9AE4F"/></g>`;
    };
    const L = PX - ARM;
    const R = PX + ARM;
    const y0 = PY + PANY;
    const stone = (x: number, y: number, s: number, c: string) => `<path d="M${x - 62 * s} ${y} l${10 * s} ${-58 * s} l${46 * s} ${-26 * s} l${52 * s} ${18 * s} l${18 * s} ${66 * s} z" fill="${c}"/><path d="M${x - 52 * s} ${y - 58 * s} l${46 * s} ${-26 * s} l${20 * s} ${36 * s} l${-34 * s} ${14 * s} z" fill="#FFFFFF" opacity=".12"/>`;
    const box = (n: number, x: number, y: number, label: string, c: string) =>
      `<g class="amal am${n}"><rect x="${x - 62}" y="${y - 84}" width="124" height="84" rx="12" fill="${c}"/><rect x="${x - 62}" y="${y - 84}" width="124" height="20" rx="10" fill="#FFFFFF" opacity=".35"/><text x="${x}" y="${y - 22}" text-anchor="middle" direction="rtl" font-family="Lateef Urdu,Lateef" font-weight="700" font-size="42" fill="#26305A">${label}</text></g>`;
    const pearl = (cls: string, x: number, y: number, s: number) =>
      `<g class="${cls}"><circle cx="${x}" cy="${y}" r="${190 * s}" fill="url(#mGold)"/><circle cx="${x}" cy="${y}" r="${62 * s}" fill="url(#mPearl)"/><circle cx="${x - 20 * s}" cy="${y - 22 * s}" r="${13 * s}" fill="#FFFFFF"/></g>`;
    const rays = Array.from({ length: 24 }, (_, i) => `<path d="M0 0 L-46 -1500 H46 Z" transform="rotate(${i * 15})" fill="#FFE6A0" opacity=".5"/>`).join("");
    const world = `${svgOpen(grad("mBg", "#C9CFEA", "#E9E3F1", "#FBEFE0") + grad("mBg2", "#FFDf9a", "#FFF0CC", "#FFF9EA") + glow("mGold", "#FFD562", 0.85) + `<radialGradient id="mPearl" cx=".36" cy=".34"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".55" stop-color="#FFF1C9"/><stop offset="1" stop-color="#E9B94E"/></radialGradient>`)}
<rect width="${W}" height="1920" fill="url(#mBg)"/><rect class="gold" width="${W}" height="1920" fill="url(#mBg2)" opacity="0"/>
<g class="mrays" opacity="0" transform="translate(${R} ${y0 + 60})"><g class="mr">${rays}</g></g>
<g opacity=".55">${Array.from({ length: 7 }, () => `<ellipse cx="${round(r() * W)}" cy="${round(1500 + r() * 60)}" rx="${round(190 + r() * 180)}" ry="${round(50 + r() * 40)}" fill="#FFFFFF"/>`).join("")}</g>
<rect y="1560" width="${W}" height="360" fill="#FFFFFF" opacity=".7"/>
<g class="stand"><ellipse cx="${PX}" cy="1640" rx="320" ry="34" fill="#26305A" opacity=".18"/><path d="M${PX - 230} 1630 Q${PX - 220} 1560 ${PX - 90} 1550 Q${PX - 30} 1540 ${PX - 26} 1470 L${PX - 16} ${PY} H${PX + 16} L${PX + 26} 1470 Q${PX + 30} 1540 ${PX + 90} 1550 Q${PX + 220} 1560 ${PX + 230} 1630 Z" fill="#3C477C"/><path d="M${PX - 5} ${PY + 30} V1480" stroke="#6470A8" stroke-width="7"/><rect x="${PX - 44}" y="1090" width="88" height="34" rx="17" fill="#D9AE4F"/><rect x="${PX - 60}" y="1450" width="120" height="34" rx="17" fill="#D9AE4F"/></g>
<g class="beam"><path d="M${L - 26} ${PY - 10} Q${PX - 130} ${PY - 58} ${PX} ${PY - 26} Q${PX + 130} ${PY - 58} ${R + 26} ${PY - 10} V${PY + 10} Q${PX + 130} ${PY - 14} ${PX} ${PY + 26} Q${PX - 130} ${PY - 14} ${L - 26} ${PY + 10} Z" fill="#D9AE4F"/>
${pan(-1, "panL", `${stone(L - 70, y0 + 6, 1.05, "#565C74")}${stone(L + 66, y0 + 6, 1.1, "#474D66")}${stone(L, y0 - 66, 0.95, "#646B85")}`)}
${pan(1, "panR", `${box(1, R - 72, y0 + 4, "نماز", "#A9D8C4")}${box(2, R + 72, y0 + 4, "روزہ", "#F6C6B2")}${box(3, R, y0 - 82, "صدقہ", "#F4DE9A")}${pearl("moti", R, y0 - 238, 1)}${pearl("tm tm1", R - 118, y0 - 128, 0.62)}${pearl("tm tm2", R + 118, y0 - 128, 0.62)}${pearl("tm tm3", R, y0 - 356, 0.5)}`)}</g>
<circle cx="${PX}" cy="${PY}" r="42" fill="#3C477C"/><circle cx="${PX}" cy="${PY}" r="22" fill="#FFE9A8"/></svg>`;
    // the pans turn back against the beam, so they always hang straight
    const tilt = (deg: number, t: string, dur: number, ease: string) =>
      `tl.to(".beam",{rotation:${deg},duration:${dur},ease:"${ease}"},${t});tl.to(".panL",{rotation:${-deg},duration:${dur},ease:"${ease}"},${t});tl.to(".panR",{rotation:${-deg},duration:${dur},ease:"${ease}"},${t});`;
    const js: string[] = [
      `tl.set(".beam",{svgOrigin:"${PX} ${PY}",rotation:-14},0);tl.set(".panL",{svgOrigin:"${L} ${PY}",rotation:14},0);tl.set(".panR",{svgOrigin:"${R} ${PY}",rotation:14},0);tl.set(".amal,.moti,.tm",{opacity:0},0);`,
      `tl.fromTo(".mr",{svgOrigin:"0 0",rotation:0},{rotation:${round(total * 3)},duration:${total},ease:"none"},0);`,
    ];
    const hook = all("hook")[0];
    if (hook) js.push(tilt(-11, T(hook, 0.2), 0.9, "sine.inOut") + tilt(-14, T(hook, 1.1), 0.9, "sine.inOut"));
    const am = all("amal")[0];
    if (am) {
      const step = Math.min(1.3, am.dur / 4);
      [1, 2, 3].forEach((n) => js.push(`tl.fromTo(".am${n}",{y:-420,opacity:0},{y:0,opacity:1,duration:.6,ease:"bounce.out"},${T(am, 0.2 + (n - 1) * step)});` + tilt(-14 + n * 1.6, T(am, 0.6 + (n - 1) * step), 0.5, "back.out(3)")));
    }
    const mo = all("moti")[0];
    if (mo) {
      const land = Math.max(1.4, mo.dur * 0.45);
      js.push(`tl.fromTo(".moti",{y:-900,opacity:0},{y:0,opacity:1,duration:${round(land)},ease:"power1.in"},${T(mo, 0.1)});${tilt(14, T(mo, land), 1.3, "elastic.out(1,.6)")}`);
      js.push(`tl.to(".gold",{opacity:1,duration:1},${T(mo, land)});tl.to(".mrays",{opacity:1,duration:1},${T(mo, land + 0.1)});`);
    }
    const teen = all("teen");
    teen.forEach((s, i) => js.push(`tl.fromTo(".tm${i + 1}",{y:-700,opacity:0},{y:0,opacity:1,duration:.7,ease:"power2.in"},${T(s, 0.15)});` + tilt(15 + i, T(s, 0.8), 0.6, "back.out(3)")));
    js.push(loop(".moti", "scale:1.05,transformOrigin:'50% 50%'", 0.9, total));
    const texts = shots.map((s) => `<div class="box mtop${isArabic(s.headline) ? " card" : ""}">${text(s.headline, isArabic(s.headline) ? 62 : 100, 44, isArabic(s.headline) ? 28 : 17, "mhd")}${s.subtext ? `<div class="in ur mr2">${esc(s.subtext)}</div>` : ""}</div>`);
    const css = `
.mtop{left:60px;right:60px;top:262px;min-height:250px;color:#26305A}.mhd .acc{color:#B3261E}
.mtop.card{min-height:190px;left:50px;right:50px;top:275px;background:rgba(255,253,246,.93);border-radius:30px;box-shadow:0 18px 50px rgba(120,80,0,.22);padding:12px 26px 18px}
.mr2{font-size:40px;color:#8A5A0B}
`;
    return { css, world, texts, js: js.join("\n") };
  },
};

// ================================================================ saat: feed on top, seven beads below, a real stopwatch between them
const MID = 900;
export const saat: Film = {
  captions: "top:290px", // the beads fill the lower half
  cta: { bg: rgba("#EFF7EC", 0.88), fg: "#12382B", pillBg: "#1F7A5C", pillFg: "#FFFFFF" },
  draw({ shots, all }) {
    const r = rng(71);
    const cols = ["#C9CED8", "#B7BECB", "#D5D8DF", "#AEB6C4", "#C2C9D5"];
    // a made-up feed: grey cards with a play mark, no real app copied
    const cards = Array.from({ length: 26 }, (_, i) => {
      const y = i * 660;
      const kind = i % 3;
      return `<g transform="translate(0 ${y})"><rect x="0" y="0" width="420" height="650" fill="${cols[i % 5]}"/>${kind === 0 ? `<circle cx="210" cy="230" r="72" fill="#FFFFFF" opacity=".75"/><path d="M190 190 L250 230 L190 270 Z" fill="#8B94A6"/>` : kind === 1 ? `<path d="M0 420 L120 250 L220 350 L320 210 L420 380 V650 H0 Z" fill="#97A0B2"/><circle cx="320" cy="120" r="42" fill="#EDEFF3"/>` : `<rect x="50" y="130" width="320" height="34" rx="17" fill="#8B94A6"/><rect x="50" y="190" width="250" height="34" rx="17" fill="#8B94A6"/><rect x="50" y="250" width="290" height="34" rx="17" fill="#8B94A6"/>`}
<g transform="translate(372 ${300 + round(r() * 20)})" fill="#FFFFFF" opacity=".9"><path d="M0 14 C-26 -8 -18 -28 0 -14 C18 -28 26 -8 0 14 Z"/><circle cy="58" r="16"/><path d="M-14 100 h28 l-14 24 z"/></g><circle cx="44" cy="408" r="22" fill="#FFFFFF" opacity=".85"/><rect x="80" y="398" width="170" height="20" rx="10" fill="#FFFFFF" opacity=".85"/></g>`;
    }).join("");
    const N = Math.max(1, all("zikr").length || 7);
    const bx = (i: number) => 540 + (i - (N - 1) / 2) * 122; // left to right in the drawing, lit right to left
    const BY = 1392;
    const beads = Array.from({ length: N }, (_, i) => {
      const x = round(bx(N - 1 - i));
      return `<g><circle cx="${x}" cy="${BY}" r="50" fill="#CFDCCB"/><circle cx="${x}" cy="${BY}" r="50" fill="none" stroke="#A9BDA6" stroke-width="5"/><g class="bd bd${i + 1}"><circle cx="${x}" cy="${BY}" r="110" fill="url(#aGold)"/><circle cx="${x}" cy="${BY}" r="52" fill="url(#aBead)"/><circle cx="${x - 16}" cy="${BY - 18}" r="11" fill="#FFFFFF" opacity=".8"/></g></g>`;
    }).join("");
    const world = `${svgOpen(grad("aTop", "#59627A", "#8A93A8") + grad("aBot", "#F2F8EA", "#CFE6CF", "#A8D3B2") + glow("aGold", "#FFCF5A", 0.8) + `<radialGradient id="aBead" cx=".36" cy=".34"><stop offset="0" stop-color="#58C49A"/><stop offset="1" stop-color="#1F7A5C"/></radialGradient><clipPath id="aScreen"><rect x="330" y="292" width="420" height="${MID - 250}" rx="44"/></clipPath><clipPath id="aHalf"><rect width="${W}" height="${MID}"/></clipPath>`)}
<rect width="${W}" height="1920" fill="url(#aBot)"/><rect width="${W}" height="${MID}" fill="url(#aTop)"/>
<g clip-path="url(#aHalf)"><rect x="306" y="268" width="468" height="900" rx="66" fill="#1B2130"/><g clip-path="url(#aScreen)"><g transform="translate(330 292)"><g class="feed">${cards}</g></g></g><rect x="470" y="282" width="140" height="16" rx="8" fill="#1B2130"/></g>
<rect class="greyout" width="${W}" height="${MID}" fill="#3A4152" opacity="0"/>
<rect y="${MID - 5}" width="${W}" height="10" fill="#FFFFFF"/>
<path d="M${bx(0) - 90} ${BY} H${bx(N - 1) + 90}" stroke="#8DA68A" stroke-width="7"/>${beads}
<g class="watch"><rect x="516" y="${MID - 206}" width="48" height="44" rx="10" fill="#12382B"/><rect x="${540 + 96}" y="${MID - 168}" width="40" height="36" rx="9" fill="#12382B" transform="rotate(42 ${540 + 116} ${MID - 150})"/><circle cx="540" cy="${MID}" r="176" fill="#12382B"/><circle cx="540" cy="${MID}" r="152" fill="#FFFFFF"/>${Array.from({ length: 60 }, (_, i) => `<path d="M540 ${MID - 146} v${i % 5 ? 10 : 20}" transform="rotate(${i * 6} 540 ${MID})" stroke="#12382B" stroke-width="${i % 5 ? 3 : 6}" opacity="${i % 5 ? 0.4 : 1}"/>`).join("")}<path class="hand2" d="M540 ${MID + 26} V${MID - 124}" stroke="#D8432F" stroke-width="7" stroke-linecap="round"/><circle cx="540" cy="${MID}" r="12" fill="#D8432F"/></g></svg>`;
    const z = all("zikr");
    const js: string[] = [`tl.set(".bd",{opacity:0},0);`];
    const t0 = z[0]?.start ?? 0;
    const t1 = z.length ? z[z.length - 1].end : t0;
    const secs = Math.max(1, Math.floor(t1 - t0 + 0.05));
    const mm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
    const watch = countUp("watch", Array.from({ length: secs }, (_, i) => mm(i + 1)), t0 + 1, secs, mm(0));
    js.push(watch.js, `tl.fromTo(".hand2",{svgOrigin:"540 ${MID}",rotation:0},{rotation:${secs * 6},duration:${secs},ease:"none"},${round(t0)});`);
    const hook = all("hook")[0];
    if (hook) js.push(`tl.fromTo(".watch",{scale:.3,svgOrigin:"540 ${MID}"},{scale:1,duration:.5,ease:"back.out(2)"},${T(hook, 0.1)});`);
    // the feed jumps a card every couple of seconds, like a thumb does
    let y = 0;
    for (let t = (hook?.start ?? 0) + 0.8; t < t1 && y > -24 * 660; t += 1.75) js.push(`tl.to(".feed",{y:${(y -= 660)},duration:.35,ease:"power3.out"},${round(t)});`);
    z.forEach((s, i) => js.push(`tl.fromTo(".bd${i + 1}",{opacity:0,scale:.2,transformOrigin:"50% 50%"},{opacity:1,scale:1,duration:.5,ease:"back.out(2.4)"},${T(s, Math.max(0.3, s.dur * 0.72))});`));
    const h = all("hifazat")[0];
    if (h) js.push(`tl.to(".greyout",{opacity:.72,duration:.6},${T(h)});tl.fromTo(".watch",{scale:1,svgOrigin:"540 ${MID}"},{scale:1.1,duration:.18,yoyo:true,repeat:3},${T(h)});`);
    const texts = shots.map((s) => {
      if (s.shot === "zikr") return `<div class="box abot"><div class="ar az">${plain(s.headline).split("|").map((l) => `<div>${markWords(l.trim())}</div>`).join("")}</div></div><div class="ac">${esc(plain(s.counter))}</div>`;
      return `<div class="box abot">${text(s.headline, 88, 56, 22, "ahd")}${s.subtext ? `<div class="in ur ar2">${esc(s.subtext)}</div>` : ""}</div>`;
    });
    const css = `
.abot{left:50px;right:50px;top:1066px;height:262px;color:#12382B}.ahd .acc{color:#1F7A5C}
.az{font-size:54px;color:#12382B}.ac{position:absolute;left:0;right:0;top:1452px;text-align:center;font:800 40px/1 Inter,Arial;color:#1F7A5C;direction:ltr}
.ar2{font-size:44px;color:#3E6A52}
#digits{z-index:6}#digits .dg{position:absolute;left:390px;width:300px;top:${MID + 30}px;text-align:center;font:800 62px/1 Inter,Arial;color:#12382B}
`;
    // the digits run through the whole reel, so they get a clip of their own next to the world
    const digits = `</div><div id="digits" class="clip" data-start="0" data-duration="${shots.length ? shots[shots.length - 1].end : 1}" data-track-index="5"><div class="dg">${watch.html}</div>`;
    return { css, world: world + digits, texts, js: js.join("\n") };
  },
};

// ================================================================ tasbih: a mud room, one lamp, a hand mill; three rings fill with light
const RINGS = [
  { shot: "akbar", n: 34, x: 868, c: "#FFC24D" },
  { shot: "hamd", n: 33, x: 540, c: "#FF9A5A" },
  { shot: "subhan", n: 33, x: 212, c: "#8FD6B0" },
];
export const tasbih: Film = {
  cta: { bg: rgba("#2B160A", 0.76), fg: "#FFE9C7", pillBg: "#FFC24D", pillFg: "#3A1D0A" },
  draw({ shots, total, all }) {
    const r = rng(83);
    const LX = 540;
    const LY = 1150; // flame
    const wall = Array.from({ length: 70 }, () => {
      const x = r() * W;
      const y = r() * 1420;
      return `<path d="M${round(x)} ${round(y)} q ${round(20 + r() * 50)} ${round((r() - 0.5) * 16)} ${round(50 + r() * 90)} 0" stroke="${r() > 0.5 ? "#9C6638" : "#D59A62"}" stroke-width="${round(3 + r() * 5)}" stroke-linecap="round" fill="none" opacity=".4"/>`;
    }).join("");
    const mill = `<g class="mill"><ellipse cx="300" cy="1716" rx="250" ry="66" fill="#3A2010" opacity=".4"/><path d="M80 1640 v44 a220 66 0 0 0 440 0 v-44 z" fill="#8C8378"/><ellipse cx="300" cy="1640" rx="220" ry="66" fill="#A39A8E"/><path d="M116 1572 v50 a184 54 0 0 0 368 0 v-50 z" fill="#776E64"/><ellipse cx="300" cy="1572" rx="184" ry="54" fill="#B9B0A3"/><ellipse cx="300" cy="1572" rx="34" ry="11" fill="#4A4038"/>
<path d="M140 1560 a160 44 0 0 1 90 -30 M380 1612 a160 44 0 0 0 82 -34" stroke="#9A9084" stroke-width="6" fill="none"/><g class="peg"><rect x="-13" y="-110" width="26" height="112" rx="12" fill="#6B3F1E"/><ellipse cy="2" rx="17" ry="7" fill="#4A2A12"/></g>
<g fill="#F3E3BF">${Array.from({ length: 24 }, () => `<circle cx="${round(300 + (r() - 0.5) * 470)}" cy="${round(1712 + r() * 34)}" r="${round(3 + r() * 5)}"/>`).join("")}</g></g>`;
    const skin = `<g class="skin"><path d="M930 1010 v60" stroke="#5A3416" stroke-width="10"/><circle cx="930" cy="1006" r="12" fill="#4A2A12"/><path d="M930 1064 C 900 1080 860 1130 838 1220 C 812 1330 850 1400 930 1404 C 1010 1400 1048 1330 1022 1220 C 1000 1130 960 1080 930 1064 Z" fill="#7A4822"/><path d="M880 1150 C 858 1220 852 1300 884 1356" stroke="#A46A38" stroke-width="12" stroke-linecap="round" fill="none"/><rect x="908" y="1066" width="44" height="20" rx="10" fill="#4A2A12"/></g>`;
    const broom = `<g transform="translate(-52 0) rotate(7 800 1700)"><g class="broom"><path d="M790 1330 V1610" stroke="#6B3F1E" stroke-width="20" stroke-linecap="round"/><path d="M764 1596 H816 L858 1786 H722 Z" fill="#C9994A"/>${Array.from({ length: 9 }, (_, i) => `<path d="M${770 + i * 5} 1606 L${732 + i * 15} 1782" stroke="#9A6E2A" stroke-width="4"/>`).join("")}<rect x="760" y="1616" width="60" height="14" rx="7" fill="#7A2E1E"/></g></g>`;
    const ringSvg = RINGS.map((q) => {
      const R0 = 132;
      const seg = (cls: string, color: string, op: number) =>
        Array.from({ length: q.n }, (_, i) => {
          const a = (i / q.n) * Math.PI * 2 - Math.PI / 2;
          return `<circle class="${cls}" cx="${round(q.x + R0 * Math.cos(a))}" cy="${round(500 + R0 * Math.sin(a))}" r="9.5" fill="${color}" opacity="${op}"/>`;
        }).join("");
      return `<g class="ring rg-${q.shot}"><circle cx="${q.x}" cy="500" r="150" fill="#24120A" opacity=".72"/><circle class="halo" cx="${q.x}" cy="500" r="230" fill="url(#tFlame)" opacity="0"/>${seg("off", "#FFE9C7", 0.22)}${seg(`on on-${q.shot}`, q.c, 0)}</g>`;
    }).join("");
    const world = `${svgOpen(grad("tWall", "#A9703F", "#C58A54", "#B5794A") + grad("tFloor", "#8A5630", "#5E3719") + grad("tSky", "#0E1436", "#2B3572") + glow("tFlame", "#FFC65C", 0.95) + glow("tWide", "#FFD27A", 0.6) + `<radialGradient id="tDark" gradientUnits="userSpaceOnUse" cx="${LX}" cy="${LY}" r="900"><stop offset="0" stop-color="#1A0B04" stop-opacity="0"/><stop offset=".22" stop-color="#1A0B04" stop-opacity=".3"/><stop offset=".7" stop-color="#140803" stop-opacity=".84"/><stop offset="1" stop-color="#0E0502" stop-opacity=".93"/></radialGradient>`)}
<g class="room"><rect width="${W}" height="1920" fill="url(#tWall)"/>${wall}
<rect y="1460" width="${W}" height="460" fill="url(#tFloor)"/><path d="M0 1460 H${W}" stroke="#4A2A12" stroke-width="8" opacity=".6"/>
<path d="M70 1240 V960 Q70 850 180 850 Q290 850 290 960 V1240 Z" fill="#7A4A26"/><path d="M92 1222 V964 Q92 872 180 872 Q268 872 268 964 V1222 Z" fill="url(#tSky)"/>${Array.from({ length: 12 }, () => `<circle cx="${round(110 + r() * 140)}" cy="${round(920 + r() * 240)}" r="${round(1.5 + r() * 3)}" fill="#FFFFFF"/>`).join("")}
<path d="M420 1300 V1090 Q420 960 540 960 Q660 960 660 1090 V1300 Z" fill="#8A5630"/><path d="M400 1300 H680 V1326 H400 Z" fill="#6E4120"/>
${skin}${broom}${mill}
<rect class="tdark" width="${W}" height="1920" fill="url(#tDark)"/>
<circle class="twide" cx="${LX}" cy="${LY}" r="1000" fill="url(#tWide)" opacity=".12"/>
<g class="lamp"><circle class="tglow" cx="${LX}" cy="${LY}" r="230" fill="url(#tFlame)"/><path d="M${LX - 92} 1238 Q${LX - 84} 1296 ${LX} 1298 Q${LX + 84} 1296 ${LX + 98} 1226 Q${LX + 50} 1250 ${LX - 92} 1238 Z" fill="#B5613A"/><path d="M${LX - 92} 1238 Q${LX} 1262 ${LX + 98} 1226 Q${LX + 10} 1216 ${LX - 92} 1238 Z" fill="#7E3D20"/><g class="flame"><path d="M${LX} 1240 C ${LX - 50} 1190 ${LX - 20} 1140 ${LX + 4} 1092 C ${LX + 22} 1146 ${LX + 50} 1190 ${LX} 1240 Z" fill="#FF9A2E"/><path d="M${LX} 1236 C ${LX - 26} 1204 ${LX - 8} 1176 ${LX + 4} 1144 C ${LX + 14} 1176 ${LX + 26} 1204 ${LX} 1236 Z" fill="#FFE9A0"/></g></g></g>
<g class="rings" opacity="0">${ringSvg}</g></svg>`;
    // the peg rides round the top stone
    const peg = (t: number, turns: number, dur: number) => {
      const out: string[] = [];
      const n = turns * 12;
      for (let k = 0; k <= n; k++) {
        const a = (k / 12) * Math.PI * 2;
        const x = round(300 + 142 * Math.cos(a));
        const yy = round(1572 + 38 * Math.sin(a));
        const q = k / n;
        const tt = round(t + dur * (1 - Math.pow(1 - q, 0.55))); // slows to a stop
        const prev = k ? round(t + dur * (1 - Math.pow(1 - (k - 1) / n, 0.55))) : tt;
        out.push(k ? `tl.to(".peg",{x:${x},y:${yy},duration:${round(Math.max(0.02, tt - prev))},ease:"none"},${prev});` : `tl.set(".peg",{x:${x},y:${yy}},${t});`);
      }
      return out.join("");
    };
    const js: string[] = [
      `tl.set(".room",{svgOrigin:"0 0"},0);`,
      `tl.to(".flame",{scaleY:1.12,scaleX:.94,transformOrigin:"50% 100%",duration:.31,ease:"sine.inOut",yoyo:true,repeat:${Math.ceil(total / 0.31)}},0);`,
      loop(".tglow", "scale:1.08,transformOrigin:'50% 50%'", 0.47, total),
    ];
    const hook = all("hook")[0];
    js.push(peg(hook?.start ?? 0, 3, hook ? Math.max(1.5, hook.dur - 0.6) : 2));
    const kaam = all("kaam");
    kaam.forEach((s, i) => {
      const what = [".skin", ".broom", ".mill"][Math.min(2, i)];
      js.push(`tl.fromTo("${what}",{y:0},{y:-16,duration:.35,yoyo:true,repeat:3,ease:"sine.inOut"},${T(s, 0.3)});`);
      // the camera goes to each chore, then back to the whole room
      const [ox, oy] = [[930, 1230], [760, 1600], [300, 1610]][Math.min(2, i)];
      const z = 1.75;
      const cam = (v: number, size: number, o: number, goal: number) => round(Math.min(0, Math.max(size - size * v, goal - o * v)));
      js.push(`tl.to(".room",{scale:${z},x:${cam(z, W, ox, 540)},y:${cam(z, 1920, oy, 1080)},duration:.8,ease:"power2.inOut"},${T(s)});tl.to(".tdark",{opacity:.42,duration:.6},${T(s)});`);
    });
    const tohfa = all("tohfa")[0];
    if (tohfa) js.push(`tl.to(".room",{scale:1,x:0,y:0,duration:1,ease:"power2.inOut"},${T(tohfa)});tl.to(".tdark",{opacity:.66,duration:1.4},${T(tohfa, 0.4)});tl.to(".twide",{opacity:.4,duration:1.4},${T(tohfa, 0.4)});tl.fromTo(".lamp",{scale:1,svgOrigin:"540 1290"},{scale:1.16,duration:1.2,ease:"back.out(2)"},${T(tohfa, 0.4)});`);
    const texts0: Record<string, string> = {};
    RINGS.forEach((q, i) => {
      const s = all(q.shot)[0];
      if (!s) return;
      if (!i) js.push(`tl.to(".rings",{opacity:1,duration:.4},${T(s)});`);
      // three counts at reading speed, then the rest run
      const slow = Math.min(s.dur * 0.6, 4.2);
      const fast = Math.max(0.6, s.dur - slow - 0.5);
      const at0 = (k: number) => (k < 3 ? 0.3 + (k * slow) / 3 : slow + ((k - 2) / (q.n - 3)) * fast);
      const spans = Array.from({ length: q.n + 1 }, (_, k) => `<i class="k${k}">${k}</i>`).join("");
      js.push(`tl.set("#c-${q.shot} i",{opacity:0},0);tl.set("#c-${q.shot} .k0",{opacity:1},0);document.querySelectorAll(".on-${q.shot}").forEach((e,k)=>{var t=[${Array.from({ length: q.n }, (_, k) => round(s.start + at0(k))).join(",")}][k];tl.set(e,{opacity:1},t);tl.set("#c-${q.shot} .k"+k,{opacity:0},t);tl.set("#c-${q.shot} .k"+(k+1),{opacity:1},t);});`);
      js.push(`tl.to(".rg-${q.shot} .halo",{opacity:.55,duration:.6},${T(s, s.dur - 0.7)});tl.to(".tdark",{opacity:${round(0.5 - i * 0.18)},duration:${round(s.dur)}},${T(s)});tl.to(".twide",{opacity:${round(0.55 + i * 0.18)},duration:${round(s.dur)}},${T(s)});`);
      texts0[q.shot] = `<div class="rt" style="left:${q.x - 150}px"><div class="ar rz" style="color:${q.c}">${esc(plain(s.headline))}</div><b id="c-${q.shot}" class="cnt">${spans}</b></div>`;
    });
    const rosh = all("roshan")[0];
    if (rosh) js.push(`tl.to(".tdark",{opacity:0,duration:1},${T(rosh)});tl.to(".twide",{opacity:1,duration:1},${T(rosh)});`);
    const app = all("app")[0];
    if (app) js.push(`tl.to("#rings,.rings",{opacity:${app.m ? 0 : 1},duration:.3},${T(app)});`);
    const firstRing = all("akbar")[0];
    const ringEnd = rosh?.end ?? all("subhan")[0]?.end ?? total;
    const ringText = firstRing ? `</div><div id="rings" class="clip" data-start="${firstRing.start}" data-duration="${round(ringEnd - firstRing.start)}" data-track-index="5">${Object.values(texts0).join("")}` : "";
    const texts = shots.map((s) => {
      if (texts0[s.shot]) return "";
      if (s.shot === "roshan") return `<div class="box tlow">${text(s.headline, 80, 56, 20, "thd")}<div class="in ur tr2">${esc(s.subtext)}</div></div>`;
      return `<div class="box ttop">${text(s.headline, 104, 64, 18, "thd")}${s.subtext ? `<div class="in ur tr2">${esc(s.subtext)}</div>` : ""}</div>`;
    });
    if (app) js.push(`tl.to(".rings",{opacity:0,duration:.3},${T(app)});`);
    const css = `
.ttop{left:70px;right:70px;top:280px;height:330px;color:#FFE9C7}.thd{text-shadow:0 4px 24px rgba(20,8,2,.7)}.thd .acc{color:#FFC24D}
.tr2{font-size:44px;color:#FFD9A0}.shot-kaam .tr2{background:rgba(43,22,10,.78);border-radius:999px;padding:0 44px}
.tlow{left:120px;right:120px;top:700px;height:200px;color:#FFF6E3;background:rgba(43,22,10,.78);border-radius:30px}
.rt{position:absolute;top:350px;width:300px;height:300px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;text-align:center}
.rz{font-size:43px}.rt .cnt{font:800 74px/1 Inter,Arial;color:#FFF6E3}
`;
    return { css, world: world + ringText, texts, js: js.join("\n") };
  },
};

// ================================================================ bagh: a garden plan from above; ten trees for every phrase
export const bagh: Film = {
  cta: { bg: rgba("#F7F1DD", 0.86), fg: "#24452B", pillBg: "#2F7A45", pillFg: "#FFFFFF" },
  draw({ shots, total, all }) {
    const r = rng(97);
    const GX = 110;
    const GY = 604;
    const GW = 860;
    const GH = 676;
    const fruit = ["#E2483D", "#F2A33A", "#B23A6E", "#F4D03F"];
    const canopy = (x: number, y: number, s: number, cls: string, c: string) => {
      const lobes = Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2 + r();
        return `<circle cx="${round(x + Math.cos(a) * 27 * s)}" cy="${round(y + Math.sin(a) * 27 * s)}" r="${round((17 + r() * 5) * s)}"/>`;
      }).join("");
      const dots = Array.from({ length: 6 }, () => {
        const a = r() * Math.PI * 2;
        const d = 8 + r() * 25;
        return `<circle cx="${round(x + Math.cos(a) * d * s)}" cy="${round(y + Math.sin(a) * d * s)}" r="${round(5.6 * s)}" fill="${c}"/>`;
      }).join("");
      return `<g class="${cls}"><g fill="#1E4A2A" opacity=".28" transform="translate(${7 * s} ${11 * s})">${lobes}</g><g fill="#3E8F4A">${lobes}<circle cx="${x}" cy="${y}" r="${round(30 * s)}"/></g><circle cx="${round(x - 7 * s)}" cy="${round(y - 8 * s)}" r="${round(20 * s)}" fill="#63B262"/>${dots}</g>`;
    };
    // four beds round a pool; the first phrase fills the top right one
    const beds: P[] = [
      [GX + GW / 2 + 44, GY + 44],
      [GX + 40, GY + 44],
      [GX + GW / 2 + 44, GY + GH / 2 + 38],
      [GX + 40, GY + GH / 2 + 38],
    ];
    const BW = GW / 2 - 84;
    const BH = GH / 2 - 82;
    const trees = beds.map((b, q) =>
      Array.from({ length: 10 }, (_, i) => {
        const row = i < 3 ? 0 : i < 7 ? 1 : 2;
        const inRow = row === 1 ? 4 : 3;
        const k = row === 0 ? i : row === 1 ? i - 3 : i - 7;
        return canopy(round(b[0] + ((k + 0.5) / inRow) * BW), round(b[1] + 42 + row * ((BH - 84) / 2)), 0.92, `tr tr${q + 1}`, fruit[(q + i) % 4]);
      }).join(""),
    ).join("");
    const paper = Array.from({ length: 13 }, (_, i) => `<path d="M${i * 90} 0 V1920" />`).join("") + Array.from({ length: 22 }, (_, i) => `<path d="M0 ${i * 90} H${W}"/>`).join("");
    const D = { x: 300, y: 1330, w: 480, h: 220 };
    const world = `${svgOpen(grad("bWater", "#8FD6EA", "#5DB7D6") + glow("bGlow", "#FFF3B0", 0.9))}
<rect width="${W}" height="1920" fill="#F3EBD3"/><g stroke="#DDD0AC" stroke-width="2">${paper}</g>
<g class="jannat"><rect x="${GX - 26}" y="${GY - 26}" width="${GW + 52}" height="${GH + 52}" rx="44" fill="#C9A24A"/><rect x="${GX - 14}" y="${GY - 14}" width="${GW + 28}" height="${GH + 28}" rx="34" fill="#F6E7B8"/><rect x="${GX}" y="${GY}" width="${GW}" height="${GH}" rx="26" fill="#CFE3A8"/>
${beds.map((b, i) => `<rect class="bed bed${i + 1}" x="${b[0]}" y="${b[1]}" width="${BW}" height="${BH}" rx="26" fill="#DCC896"/><rect class="grass grass${i + 1}" x="${b[0]}" y="${b[1]}" width="${BW}" height="${BH}" rx="26" fill="#8CC96B" opacity="0"/>`).join("")}
<path d="M${GX + GW / 2} ${GY} V${GY + GH} M${GX} ${GY + GH / 2} H${GX + GW}" stroke="#F6E7B8" stroke-width="66"/><path d="M${GX + GW / 2} ${GY} V${GY + GH} M${GX} ${GY + GH / 2} H${GX + GW}" stroke="url(#bWater)" stroke-width="34"/><path class="flow" d="M${GX + GW / 2} ${GY} V${GY + GH} M${GX} ${GY + GH / 2} H${GX + GW}" stroke="#E4F8FF" stroke-width="6" stroke-dasharray="26 44" stroke-linecap="round"/>
<rect x="${GX + GW / 2 - 74}" y="${GY + GH / 2 - 74}" width="148" height="148" rx="30" fill="#F6E7B8" transform="rotate(45 ${GX + GW / 2} ${GY + GH / 2})"/><rect x="${GX + GW / 2 - 56}" y="${GY + GH / 2 - 56}" width="112" height="112" rx="22" fill="#5DB7D6" transform="rotate(45 ${GX + GW / 2} ${GY + GH / 2})"/><circle class="rip" cx="${GX + GW / 2}" cy="${GY + GH / 2}" r="26" fill="none" stroke="#E4F8FF" stroke-width="6"/>
${trees}</g>
<circle class="bshine" cx="540" cy="${GY + GH / 2}" r="700" fill="url(#bGlow)" opacity="0"/>
<g class="dunya"><rect x="${D.x - 14}" y="${D.y - 14}" width="${D.w + 28}" height="${D.h + 28}" rx="16" fill="#9A6A42"/><rect x="${D.x}" y="${D.y}" width="${D.w}" height="${D.h}" rx="8" fill="#C99C68"/>${Array.from({ length: 4 }, (_, i) => `<path d="M${D.x + 26} ${D.y + 42 + i * 48} h${D.w - 52}" stroke="#A87A48" stroke-width="12" stroke-linecap="round"/>`).join("")}
<rect x="${D.x + D.w / 2 - 56}" y="${D.y - 18}" width="112" height="34" fill="#F3EBD3"/><g class="gL"><rect x="${D.x + D.w / 2 - 56}" y="${D.y - 12}" width="56" height="18" rx="6" fill="#5A3416"/></g><g class="gR"><rect x="${D.x + D.w / 2}" y="${D.y - 12}" width="56" height="18" rx="6" fill="#5A3416"/></g>
<g class="sapling"><ellipse cx="540" cy="1444" rx="60" ry="36" fill="#7A4E2A"/><g fill="#5DA84E"><path d="M540 1440 q-60 -14 -54 -62 q48 4 54 62z"/><path d="M540 1440 q60 -14 54 -62 q-48 4 -54 62z"/><path d="M540 1440 q-24 -44 0 -86 q24 42 0 86z"/></g></g>
<g class="given">${[0, 1, 2, 3].map((i) => canopy(D.x + [52, 128, 352, 428, 60][i], D.y + [62, 158, 158, 62, 160][i], 0.74, "gt", fruit[i % 4])).join("")}</g></g></svg>`;
    const js: string[] = [
      `tl.set(".tr,.gt",{scale:0,transformOrigin:"50% 50%"},0);tl.set(".jannat",{opacity:0},0);tl.fromTo(".flow",{attr:{"stroke-dashoffset":0}},{attr:{"stroke-dashoffset":${-round(total * 60)}},duration:${total},ease:"none"},0);`,
      `tl.fromTo(".rip",{scale:.4,opacity:1,transformOrigin:"50% 50%"},{scale:1.7,opacity:0,duration:1.4,ease:"power1.out",repeat:${Math.ceil(total / 1.4)}},0);`,
    ];
    const hook = all("hook")[0];
    // the hook looks closely at one bare plot with one sapling
    if (hook) js.push(`tl.set(".dunya",{scale:1.75,svgOrigin:"540 1440",y:-420},0);tl.fromTo(".sapling",{scale:0,transformOrigin:"50% 80%"},{scale:1,duration:.7,ease:"back.out(2)"},${T(hook, 0.3)});`);
    const saw = all("sawal")[0];
    if (saw) js.push(`tl.to(".dunya",{scale:1,y:0,duration:1.1,ease:"power2.inOut"},${T(saw, saw.dur * 0.45)});tl.fromTo(".jannat",{opacity:0,y:-60},{opacity:1,y:0,duration:1.1,ease:"power2.out"},${T(saw, saw.dur * 0.45 + 0.4)});tl.to(".gt",{scale:1,duration:.5,ease:"back.out(2)",stagger:.1},${T(saw, saw.dur * 0.45 + 0.8)});`);
    const lafz = all("lafz");
    lafz.forEach((s, i) => {
      const q = (i % 4) + 1;
      js.push(`tl.to(".grass${q}",{opacity:1,duration:.5},${T(s, 0.3)});tl.to(".tr${q}",{scale:1,duration:.5,ease:"back.out(2.2)",stagger:${round(Math.min(0.16, (s.dur - 1) / 12))}},${T(s, 0.4)});`);
    });
    const sad = all("sadqa")[0];
    if (sad) js.push(`tl.to(".gL",{rotation:-105,svgOrigin:"${D.x + D.w / 2 - 56} ${D.y}",duration:.9,ease:"power2.inOut"},${T(sad, 0.4)});tl.to(".gR",{rotation:105,svgOrigin:"${D.x + D.w / 2 + 56} ${D.y}",duration:.9,ease:"power2.inOut"},${T(sad, 0.4)});tl.to(".dunya",{scale:1.16,svgOrigin:"540 1440",duration:.8,ease:"power2.out"},${T(sad, 0.3)});tl.to(".jannat",{opacity:.5,duration:.6},${T(sad)});tl.to(".jannat",{opacity:1,duration:.5},${T(sad, sad.dur - 0.5)});tl.to(".dunya",{scale:1,duration:.5},${T(sad, sad.dur - 0.5)});`);
    const hara = all("hara")[0];
    if (hara) js.push(`tl.to(".bshine",{opacity:.28,duration:.8},${T(hara)});tl.fromTo(".tr",{scale:1},{scale:1.12,duration:.4,yoyo:true,repeat:1,stagger:{each:.02,from:"center"}},${T(hara, 0.2)});`);
    const texts = shots.map((s) => {
      if (s.shot === "lafz") return `<div class="box btop">${text(s.headline, 92, 74, 14, "bz")}<div class="in bn">${esc(s.bullets?.[0])}</div></div>`;
      return `<div class="box btop">${text(s.headline, s.headline.includes("|") ? 82 : 104, 62, 18, "bhd")}${s.subtext ? `<div class="in ur br2">${esc(s.subtext)}</div>` : ""}</div>`;
    });
    const css = `
.btop{left:60px;right:60px;top:256px;height:320px;color:#24452B}.shot-hook .btop{top:330px}.bhd .acc{color:#B5611B}
.shot-lafz .btop,.shot-sawal .btop{top:290px;height:260px}.shot-lafz .btop{flex-direction:row;justify-content:space-between;gap:20px;padding:0 40px}.bz{color:#24452B}
.bn{font:900 116px/1 Inter,Arial;color:#2F7A45;min-width:180px}.br2{font-size:42px;color:#7A5A22}
`;
    return { css, world, texts, js: js.join("\n") };
  },
};
