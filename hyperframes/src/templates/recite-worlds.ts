// Drawn worlds for the "recite-world" template (mere saath parho). Each world is the topic of one dhikr reel and moves
// one step per recitation. A world draws flat 2D SVG (light, no stock images) and returns GSAP timeline code.
// Worlds read the count as a share of the whole (k = n/N mapped onto 10 steps), so a reel may use 7 or 10 counts.
import { round, W } from "./common.ts";

export type Beat = { idx: number; n: number; of: number; start: number };
export type World = { draw: (seed: number) => { svg: string; css: string }; js: (beats: Beat[], total: number) => string };

/** Seeded pseudo-random, so every render of the same reel draws the same world. */
export function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}

/** Step of 10 reached at this beat (1..10). */
const k10 = (b: Beat) => Math.max(1, Math.min(10, Math.round((b.n / b.of) * 10)));
/** Calls fn once per newly reached step j (prev+1..k), so 7-count reels still show all 10 steps. */
function steps(beats: Beat[], fn: (j: number, T: string, t: number, b: Beat, last: boolean) => string): string {
  const out: string[] = [];
  let prev = 0;
  for (const b of beats) {
    const k = k10(b);
    const t = round(b.start + 0.12);
    for (let j = prev + 1; j <= k; j++) out.push(fn(j, String(round(t + (j - prev - 1) * 0.12)), t, b, b.n >= b.of && j === k));
    prev = Math.max(prev, k);
  }
  return out.join("\n");
}
const loop = (sel: string, vars: string, dur: number, total: number) =>
  `tl.to("${sel}",{${vars},duration:${dur},ease:"sine.inOut",yoyo:true,repeat:${Math.ceil(total / dur) + 1}},0);`;
const grad = (id: string, a: string, b: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const glowDef = (id: string, c: string) =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity=".95"/><stop offset=".35" stop-color="${c}" stop-opacity=".45"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
const svgOpen = (defs: string) => `<svg class="world" viewBox="0 0 ${W} 1920" preserveAspectRatio="xMidYMid slice"><defs>${defs}</defs>`;
function puff(cx: number, cy: number, s: number, cls: string, fill = "#FFFFFF"): string {
  const c = (x: number, y: number, r: number) => `<circle cx="${round(cx + x * s)}" cy="${round(cy + y * s)}" r="${round(r * s)}"/>`;
  return `<g class="${cls}" fill="${fill}">${c(-90, 10, 60)}${c(-30, -30, 80)}${c(50, -10, 70)}${c(110, 20, 50)}<rect x="${round(cx - 150 * s)}" y="${round(cy + 10 * s)}" width="${round(300 * s)}" height="${round(60 * s)}" rx="${round(30 * s)}"/></g>`;
}
function stars(r: () => number, n: number, y0: number, y1: number, cls: string, fill = "#FFFFFF"): string {
  return Array.from({ length: n }, () => `<circle class="${cls}" cx="${round(r() * W)}" cy="${round(y0 + r() * (y1 - y0))}" r="${round(1.5 + r() * 3)}" fill="${fill}"/>`).join("");
}

// ================================================================ 1. lamps (salawat): a dark street, one lamp lights per durood
const HZ = 1120; // street horizon
function lampsDraw(seed: number) {
  const r = rng(seed);
  const lamps: string[] = [];
  for (let i = 0; i < 10; i++) {
    const depth = Math.floor(i / 2) / 4.4; // 0 near .. ~0.9 far
    const s = 1 - 0.78 * depth;
    const side = i % 2 ? 1 : -1;
    const x = 540 + side * (60 + 420 * s);
    const y = HZ + 760 * s;
    const h = 470 * s;
    const arm = -side * 70 * s;
    lamps.push(`<g class="lamp L${i + 1}">
<ellipse class="pool" cx="${round(x + arm)}" cy="${round(y + 6 * s)}" rx="${round(170 * s)}" ry="${round(34 * s)}" fill="#FFD98A" opacity="0"/>
<path d="M${round(x)} ${round(y)} V${round(y - h)} q0 ${round(-30 * s)} ${round(arm * 0.5)} ${round(-30 * s)} h${round(arm * 0.5)}" fill="none" stroke="#3A4466" stroke-width="${round(11 * s)}" stroke-linecap="round"/>
<path d="M${round(x + arm - 34 * s)} ${round(y - h - 26 * s)} h${round(68 * s)} l${round(-14 * s)} ${round(34 * s)} h${round(-40 * s)} z" fill="#2B3352"/>
<circle class="glow" cx="${round(x + arm)}" cy="${round(y - h + 16 * s)}" r="${round(190 * s)}" fill="url(#lampGlow)" opacity="0"/>
<circle class="bulb" cx="${round(x + arm)}" cy="${round(y - h + 14 * s)}" r="${round(15 * s)}" fill="#4B5474"/>
</g>`);
  }
  // masjid silhouette on the horizon (architecture only)
  const m = (fill: string, cls: string, extra = "") =>
    `<g class="${cls}" fill="${fill}" ${extra}><path d="M450 ${HZ} V${HZ - 70} H630 V${HZ} Z"/><path d="M470 ${HZ - 70} Q470 ${HZ - 170} 540 ${HZ - 190} Q610 ${HZ - 170} 610 ${HZ - 70} Z"/><rect x="537" y="${HZ - 225}" width="6" height="38"/><rect x="408" y="${HZ - 200}" width="22" height="200"/><path d="M404 ${HZ - 200} L419 ${HZ - 235} L434 ${HZ - 200} Z"/><rect x="650" y="${HZ - 200}" width="22" height="200"/><path d="M646 ${HZ - 200} L661 ${HZ - 235} L676 ${HZ - 200} Z"/></g>`;
  const dashes = Array.from({ length: 8 }, (_, i) => {
    const t0 = i / 8;
    const t1 = t0 + 0.05;
    const y0 = HZ + 800 * t0 * t0;
    const y1 = HZ + 800 * t1 * t1;
    return `<path d="M540 ${round(y0)} L540 ${round(y1 + 4)}" stroke="#E8D9A8" stroke-width="${round(4 + 16 * t1)}" opacity=".35"/>`;
  }).join("");
  const svg = `${svgOpen(grad("skyNight", "#070C22", "#1C2752") + grad("skyDawn", "#1E3E78", "#6E8FC4") + glowDef("lampGlow", "#FFD98A") + glowDef("domeGlow", "#7FE3B5"))}
<rect width="${W}" height="1920" fill="url(#skyNight)"/>
<rect class="sky-dawn" width="${W}" height="1920" fill="url(#skyDawn)" opacity="0"/>
<g class="stars">${stars(r, 70, 0, HZ - 60, "st")}</g>
<circle class="moon" cx="905" cy="860" r="46" fill="#F6E7B0" opacity="0"/>
<circle class="dome-glow" cx="540" cy="${HZ - 110}" r="330" fill="url(#domeGlow)" opacity="0"/>
${m("#141C3A", "masjid")}${m("#2E8B6B", "masjid-lit", 'opacity="0" stroke="#F2D27A" stroke-width="4"')}
<rect y="${HZ}" width="${W}" height="${1920 - HZ}" fill="#121830"/>
<path d="M500 ${HZ} H580 L1010 1920 H70 Z" fill="#1F2744"/>
${dashes}
${lamps.join("")}
</svg>`;
  return { svg, css: `.world .st{opacity:.25}` };
}
function lampsJs(beats: Beat[], total: number) {
  const out = [loop(".world .st", "opacity:.6", 1.3, total)];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      let s = `tl.to(".world .L${j} .bulb",{fill:"#FFF1C2",duration:.2},${T}); tl.fromTo(".world .L${j} .glow",{opacity:0,scale:.4,transformOrigin:"50% 50%"},{opacity:1,scale:1,duration:.5,ease:"back.out(2)"},${T}); tl.to(".world .L${j} .pool",{opacity:.55,duration:.5},${T});`;
      s += `tl.to(".world .stars",{opacity:${round(0.4 + j * 0.06)},duration:.5},${T});`;
      if (last)
        s += `tl.to(".world .sky-dawn",{opacity:.75,duration:1.4},${round(t + 0.3)}); tl.to(".world .masjid-lit",{opacity:1,duration:1},${round(t + 0.3)}); tl.fromTo(".world .dome-glow",{opacity:0,scale:.5,transformOrigin:"50% 50%"},{opacity:1,scale:1,duration:1.2,ease:"power2.out"},${round(t + 0.3)}); tl.to(".world .moon",{opacity:1,duration:1},${round(t + 0.5)}); tl.to(".world .glow",{scale:1.15,duration:.6,yoyo:true,repeat:3},${round(t + 0.6)});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 2. fortress (la ilaha illallah): a qila rises round a small house in a storm
const FG = 1470; // ground line
function fortressDraw(seed: number) {
  const r = rng(seed);
  const stone = "#BBA987";
  const dark = "#8C7A5B";
  const bricks = (x: number, y: number, w: number, h: number) => {
    let d = "";
    for (let yy = y + 30; yy < y + h; yy += 30) d += `M${x} ${yy} H${x + w} `;
    for (let yy = y, row = 0; yy < y + h; yy += 30, row++) for (let xx = x + (row % 2 ? 30 : 60); xx < x + w; xx += 60) d += `M${xx} ${yy} V${Math.min(y + h, yy + 30)} `;
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${stone}"/><path d="${d}" stroke="${dark}" stroke-width="3" fill="none"/>`;
  };
  const crenels = (x: number, y: number, w: number) => Array.from({ length: Math.floor(w / 40) }, (_, i) => (i % 2 ? "" : `<rect x="${x + i * 40}" y="${y - 32}" width="40" height="34" fill="${stone}" stroke="${dark}" stroke-width="3"/>`)).join("");
  const piece = (j: number, inner: string) => `<g class="fp fp${j}">${inner}</g>`;
  const pieces = [
    piece(1, bricks(130, 1330, 270, 140)),
    piece(2, bricks(680, 1330, 270, 140)),
    piece(3, bricks(60, 1110, 120, 360)),
    piece(4, bricks(900, 1110, 120, 360)),
    piece(6, bricks(130, 1220, 270, 110)),
    piece(7, bricks(680, 1220, 270, 110)),
    piece(8, crenels(180, 1220, 220) + crenels(680, 1220, 220)),
    piece(9, `<path d="M50 1110 L120 1010 L190 1110 Z M890 1110 L960 1010 L1030 1110 Z" fill="#9C4A3A"/>` + crenels(60, 1110, 120) + crenels(900, 1110, 120)),
    piece(10, `<path d="M120 1010 V930 M960 1010 V930" stroke="#5A4630" stroke-width="7"/><path class="flag" d="M120 930 h80 l-16 22 l16 22 h-80 Z M960 930 h80 l-16 22 l16 22 h-80 Z" fill="#1F7A5C"/><path d="M400 1470 V1360 Q540 1250 680 1360 V1470" fill="none" stroke="${dark}" stroke-width="16"/>`),
  ];
  const back = piece(5, bricks(400, 1190, 280, 140) + crenels(400, 1190, 280));
  const BAND = 1000;
  const drops: string[] = [];
  for (let k = 0; k < 80; k++) {
    const x = r() * 1300 - 150;
    const y = r() * BAND;
    for (const off of [0, BAND]) drops.push(`<line x1="${round(x)}" y1="${round(y + off)}" x2="${round(x - 26)}" y2="${round(y + off + 60)}"/>`);
  }
  const wind = Array.from({ length: 7 }, (_, i) => `<path class="wd" d="M${-200 - i * 90} ${1000 + i * 70} q 120 -30 240 0 t 240 0" />`).join("");
  const svg = `${svgOpen(grad("skyStorm", "#232A36", "#56606F") + grad("skyClear", "#F1B97A", "#FCEBCB") + glowDef("fortGlow", "#FFE6A3"))}
<rect width="${W}" height="1920" fill="url(#skyStorm)"/>
<rect class="sky-clear" width="${W}" height="1920" fill="url(#skyClear)" opacity="0"/>
<circle class="fsun" cx="820" cy="980" r="90" fill="#FFE29A" opacity="0"/>
<circle class="fort-glow" cx="540" cy="1260" r="560" fill="url(#fortGlow)" opacity="0"/>
<g class="sclouds">${puff(200, 760, 1.4, "sc", "#3B4350")}${puff(820, 700, 1.5, "sc", "#333A46")}${puff(520, 900, 1.2, "sc", "#2C323D")}</g>
<path class="bolt" d="M760 820 L700 960 L750 960 L680 1120" fill="none" stroke="#FFF6C9" stroke-width="10" stroke-linejoin="round" opacity="0"/>
<rect y="${FG}" width="${W}" height="${1920 - FG}" fill="#4E5B4C"/>
<rect class="ground-green" y="${FG}" width="${W}" height="${1920 - FG}" fill="#7DB063" opacity="0"/>
${back}
<g class="house"><rect x="470" y="1350" width="140" height="120" fill="#EADBC0"/><path d="M450 1355 L540 1290 L630 1355 Z" fill="#A04B3B"/><rect x="525" y="1410" width="30" height="60" fill="#6A4128"/><rect class="hw" x="485" y="1380" width="28" height="26" fill="#FFD66B"/><rect class="hw" x="568" y="1380" width="28" height="26" fill="#FFD66B"/></g>
${pieces.join("")}
<g class="wind" fill="none" stroke="#C9D2DC" stroke-width="5" stroke-linecap="round" opacity=".55">${wind}</g>
<g class="frain" stroke="#C7D3E0" stroke-width="4" stroke-linecap="round" opacity=".9"><g class="fdrops">${drops.join("")}</g></g>
<rect class="flash" width="${W}" height="1920" fill="#FFFFFF" opacity="0"/>
</svg>`;
  return { svg, css: "" };
}
function fortressJs(beats: Beat[], total: number) {
  const out = [
    `tl.fromTo(".world .fdrops",{y:-1000},{y:0,duration:.5,ease:"none",repeat:${Math.ceil(total / 0.5) + 1}},0);`,
    `tl.fromTo(".world .wd",{x:0},{x:1500,duration:1.6,ease:"none",stagger:.2,repeat:${Math.ceil(total / 1.6) + 1}},0);`,
    `tl.set(".world .fp",{opacity:0,y:-420},0);`,
    loop(".world .sc", "x:30", 1.8, total),
    `tl.to(".world .bolt",{opacity:1,duration:.05,yoyo:true,repeat:3},.6); tl.to(".world .flash",{opacity:.35,duration:.05,yoyo:true,repeat:1},.62);`,
  ];
  out.push(
    steps(beats, (j, T, t, b, last) => {
      let s = `tl.to(".world .fp${j}",{opacity:1,y:0,duration:.55,ease:"bounce.out"},${T});`;
      if (j === 3 || j === 6) s += `tl.to(".world .bolt",{opacity:1,duration:.05,yoyo:true,repeat:3},${round(t + 0.7)}); tl.to(".world .flash",{opacity:.25,duration:.05,yoyo:true,repeat:1},${round(t + 0.72)});`;
      if (j > 5) s += `tl.to(".world .frain",{opacity:${round(0.9 - (j - 5) * 0.12)},duration:.6},${T}); tl.to(".world .wind",{opacity:${round(0.55 - (j - 5) * 0.09)},duration:.6},${T});`;
      if (last)
        s += `tl.to(".world .frain, .world .wind",{opacity:0,duration:.8},${T}); tl.to(".world .sc",{opacity:0,y:-200,duration:1.4},${T}); tl.to(".world .sky-clear",{opacity:1,duration:1.4},${T}); tl.to(".world .fsun",{opacity:1,duration:1},${round(t + 0.4)}); tl.to(".world .ground-green",{opacity:1,duration:1},${round(t + 0.2)}); tl.fromTo(".world .fort-glow",{opacity:0,scale:.6,transformOrigin:"50% 50%"},{opacity:.9,scale:1,duration:1.2},${round(t + 0.3)}); tl.fromTo(".world .flag",{scaleX:.8,transformOrigin:"0% 50%"},{scaleX:1,duration:.4,yoyo:true,repeat:5},${round(t + 0.5)});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 3. deep sea (Ayat-e-Karima): rise from three darknesses to a sunrise shore
const DEEP = 3 * 1920;
function deepDraw(seed: number) {
  const r = rng(seed);
  const fish = Array.from({ length: 14 }, () => {
    const x = r() * 1000 + 40;
    const y = 2150 + r() * 1500;
    const s = 0.6 + r() * 0.8;
    return `<path d="M${round(x)} ${round(y)} q ${round(30 * s)} ${round(-18 * s)} ${round(60 * s)} 0 q ${round(-30 * s)} ${round(18 * s)} ${round(-60 * s)} 0 Z M${round(x + 60 * s)} ${round(y)} l ${round(18 * s)} ${round(-12 * s)} v ${round(24 * s)} Z" fill="#9FD3EA" opacity=".55"/>`;
  }).join("");
  const rays = Array.from({ length: 6 }, (_, i) => `<path d="M${120 + i * 170} 1920 L${60 + i * 170} 3300 L${200 + i * 170} 3300 Z" fill="#BFE9FF" opacity=".08"/>`).join("");
  const whale = `<path d="M-80 4700 Q 200 4300 700 4380 Q 1050 4440 1180 4700 Q 1050 5000 640 5060 Q 160 5100 -80 4900 Z" fill="#050B16" stroke="#10223A" stroke-width="6"/><circle cx="880" cy="4620" r="12" fill="#1B3350"/>`;
  const bubbles = Array.from({ length: 26 }, () => `<circle class="bb" cx="${round(r() * W)}" cy="${round(1950 + r() * 50)}" r="${round(4 + r() * 10)}" fill="none" stroke="#CFEFFF" stroke-width="3" opacity=".6"/>`).join("");
  const svg = `${svgOpen(
    grad("dSky", "#F6A86B", "#FFE3B3") +
      grad("dTop", "#5EC3E6", "#2E86B8") +
      grad("dMid", "#2E86B8", "#0C2B4A") +
      grad("dLow", "#0C2B4A", "#010307") +
      glowDef("orb", "#FFF0B8"),
  )}
<g class="deep">
<rect width="${W}" height="1060" fill="url(#dSky)"/>
<circle class="dsun" cx="540" cy="1060" r="150" fill="#FFD36E"/>
<rect y="1050" width="${W}" height="870" fill="url(#dTop)"/>
<path d="M0 1062 q 60 -14 120 0 t 120 0 t 120 0 t 120 0 t 120 0 t 120 0 t 120 0 t 120 0 t 120 0" fill="none" stroke="#E7F8FF" stroke-width="6"/>
<path d="M640 1075 Q 820 960 1080 975 V1110 Q 860 1100 640 1075 Z" fill="#EBCB8E"/>
<g class="gourd"><path d="M840 1010 q 40 -60 120 -60" fill="none" stroke="#3F8E3A" stroke-width="10"/><ellipse cx="850" cy="990" rx="60" ry="30" fill="#5DAE4A" transform="rotate(-20 850 990)"/><ellipse cx="950" cy="950" rx="70" ry="34" fill="#4E9F3D" transform="rotate(15 950 950)"/><ellipse cx="1010" cy="1000" rx="55" ry="28" fill="#67B84F"/></g>
<rect y="1920" width="${W}" height="1920" fill="url(#dMid)"/>
${rays}${fish}
<rect y="3840" width="${W}" height="1920" fill="url(#dLow)"/>
${whale}
</g>
<circle class="orb" cx="540" cy="1460" r="210" fill="url(#orb)"/>
<g class="bubbles">${bubbles}</g>
</svg>`;
  return { svg, css: "" };
}
function deepJs(beats: Beat[], total: number) {
  const out = [
    `tl.set(".world .deep",{y:-${DEEP - 1920}},0); tl.set(".world .orb",{scale:.35,opacity:.55,transformOrigin:"50% 50%"},0);`,
    `tl.fromTo(".world .bb",{y:0,opacity:.6},{y:-1700,opacity:0,duration:3.2,ease:"none",stagger:{each:.14,repeat:${Math.ceil(total / 3.2) + 1}}},0);`,
    loop(".world .orb", "opacity:.8", 0.9, total),
  ];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      const y = -Math.round((DEEP - 1920) * (1 - j / 10));
      let s = `tl.to(".world .deep",{y:${y},duration:.9,ease:"power2.inOut"},${T}); tl.to(".world .orb",{scale:${round(0.35 + j * 0.065)},duration:.6},${T});`;
      if (last) s += `tl.to(".world .orb",{opacity:0,duration:1},${round(t + 0.6)}); tl.to(".world .bubbles",{opacity:0,duration:.6},${T}); tl.fromTo(".world .dsun",{y:60},{y:-40,duration:2.4,ease:"power1.out"},${T}); tl.fromTo(".world .gourd",{scale:.3,transformOrigin:"50% 100%"},{scale:1,duration:1,ease:"back.out(1.8)"},${round(t + 0.5)});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 4. shore (SubhanAllahi wa bihamdihi): waves wash dark marks off the sand
const SEA = 1360;
function shoreDraw(seed: number) {
  const r = rng(seed);
  const marks = Array.from({ length: 30 }, (_, i) => {
    const x = 70 + r() * 940;
    const y = SEA + 70 + r() * 480;
    const s = 0.6 + ((y - SEA) / 560) * 0.9;
    return `<ellipse class="mk m${(i % 10) + 1}" cx="${round(x)}" cy="${round(y)}" rx="${round((26 + r() * 30) * s)}" ry="${round((10 + r() * 12) * s)}" fill="#3E3128" opacity=".85" transform="rotate(${round(r() * 40 - 20)} ${round(x)} ${round(y)})"/>`;
  }).join("");
  let scallop = `M0 ${SEA - 600} H${W} V${SEA}`;
  for (let x = W; x > 0; x -= 90) scallop += ` q -22 34 -45 0 q -22 34 -45 0`;
  scallop += " Z";
  const sparks = Array.from({ length: 22 }, () => {
    const x = round(60 + r() * 960);
    const y = round(SEA + 60 + r() * 500);
    return `<path class="spk" d="M${x} ${y - 16} L${x + 5} ${y - 5} L${x + 16} ${y} L${x + 5} ${y + 5} L${x} ${y + 16} L${x - 5} ${y + 5} L${x - 16} ${y} L${x - 5} ${y - 5} Z" fill="#FFFFFF"/>`;
  }).join("");
  const svg = `${svgOpen(grad("shSky", "#9CCBE0", "#F6E3C6") + grad("shSea", "#2C86B0", "#6FCBE0") + grad("shSand", "#D9BE8C", "#C9A66E") + grad("shWave", "#A6E3F0", "#E9FBFF"))}
<rect width="${W}" height="1920" fill="url(#shSky)"/>
<circle class="shsun" cx="860" cy="960" r="80" fill="#FFF0C2" opacity=".6"/>
${puff(190, 900, 0.8, "shc", "#FFFFFF")}
<rect y="1060" width="${W}" height="${SEA - 1060 + 10}" fill="url(#shSea)"/>
<path d="M0 1120 q 45 -10 90 0 t 90 0 t 90 0 t 90 0 t 90 0 t 90 0 t 90 0 t 90 0 t 90 0 t 90 0 t 90 0 t 90 0" fill="none" stroke="#D8F4FF" stroke-width="4" opacity=".7"/>
<rect y="${SEA}" width="${W}" height="${1920 - SEA}" fill="url(#shSand)"/>
<rect class="sand-clean" y="${SEA}" width="${W}" height="${1920 - SEA}" fill="#F6E5BE" opacity="0"/>
${marks}
<clipPath id="sandClip"><rect y="${SEA - 4}" width="${W}" height="${1920 - SEA + 4}"/></clipPath>
<g clip-path="url(#sandClip)"><path class="wave" d="${scallop}" fill="url(#shWave)" opacity=".92"/></g>
<g class="shells"><path d="M220 1800 q 30 -50 60 0 z" fill="#F2B8A0"/><path d="M820 1700 q 24 -40 48 0 z" fill="#F7D6B5"/><circle cx="640" cy="1840" r="14" fill="#F2C7D6"/></g>
<g class="sparks">${sparks}</g>
<g class="gulls" fill="none" stroke="#3B5866" stroke-width="5" stroke-linecap="round" opacity="0"><path d="M0 0 q 16 -14 30 0 q 14 -14 30 0"/><path d="M80 34 q 12 -10 22 0 q 10 -10 22 0"/></g>
</svg>`;
  return { svg, css: `.world .spk,.world .shells{opacity:0}` };
}
function shoreJs(beats: Beat[]) {
  const out = [`tl.set(".world .wave",{y:0},0);`];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      let s = `tl.fromTo(".world .wave",{y:0},{y:${last ? 560 : 300 + j * 22},duration:.5,ease:"power2.out"},${T}); tl.to(".world .wave",{y:0,duration:.55,ease:"power2.in"},${round(Number(T) + 0.45)});`;
      s += `tl.to(".world .m${j}",{opacity:0,duration:.35},${round(Number(T) + 0.3)});`;
      if (last)
        s += `tl.to(".world .mk",{opacity:0,duration:.3},${round(t + 0.3)}); tl.to(".world .sand-clean",{opacity:.75,duration:.8},${round(t + 0.6)}); tl.fromTo(".world .spk",{opacity:0,scale:0,transformOrigin:"50% 50%"},{opacity:1,scale:1,duration:.35,ease:"back.out(3)",stagger:{each:.04,from:"random"}},${round(t + 0.9)}); tl.to(".world .shells",{opacity:1,duration:.5},${round(t + 0.9)}); tl.to(".world .shsun",{opacity:1,scale:1.15,transformOrigin:"50% 50%",duration:1},${round(t + 0.6)}); tl.fromTo(".world .gulls",{opacity:0,x:-120,y:800},{opacity:1,x:${W + 80},y:700,duration:6,ease:"none"},${round(t + 0.8)});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 5. treasure door (la hawla): a key builds piece by piece, the door opens on light
function doorDraw(seed: number) {
  const r = rng(seed);
  const stones = Array.from({ length: 60 }, (_, i) => {
    const row = Math.floor(i / 6);
    const x = (i % 6) * 190 + (row % 2 ? 0 : -95);
    const y = 760 + row * 120;
    return `<rect x="${x + 6}" y="${y + 6}" width="178" height="108" rx="10" fill="${["#6E6152", "#655849", "#77695A"][Math.floor(r() * 3)]}"/>`;
  }).join("");
  const arch = "M300 1780 V1400 Q300 1220 540 1220 Q780 1220 780 1400 V1780 Z";
  const leaf = (x0: number, x1: number, cls: string) => {
    const planks = Array.from({ length: 4 }, (_, i) => `<path d="M${x0 + ((x1 - x0) / 4) * i} 1220 V1780" stroke="#4A2A15" stroke-width="5"/>`).join("");
    const studs = [1340, 1520, 1690].map((y) => `<rect x="${Math.min(x0, x1)}" y="${y}" width="${Math.abs(x1 - x0)}" height="18" fill="#3A3A3A"/>`).join("");
    return `<g class="${cls}" clip-path="url(#archClip)"><rect x="${Math.min(x0, x1)}" y="1220" width="${Math.abs(x1 - x0)}" height="560" fill="#7A4726"/>${planks}${studs}</g>`;
  };
  const gems = Array.from({ length: 16 }, () => `<circle class="gem" cx="${round(360 + r() * 360)}" cy="${round(1620 + r() * 130)}" r="${round(12 + r() * 16)}" fill="${["#FFD24D", "#4FD1A5", "#E8576B", "#6CB6FF"][Math.floor(r() * 4)]}"/>`).join("");
  // the key: 10 parts, each flies in from a scatter point
  const KY = 1140;
  const kp = [
    `<path d="M200 ${KY} a 50 50 0 0 1 100 0" fill="none" stroke="#F2C14E" stroke-width="18"/>`,
    `<path d="M300 ${KY} a 50 50 0 0 1 -100 0" fill="none" stroke="#F2C14E" stroke-width="18"/>`,
    `<circle cx="250" cy="${KY}" r="16" fill="#F2C14E"/>`,
    `<rect x="300" y="${KY - 11}" width="90" height="22" rx="6" fill="#F2C14E"/>`,
    `<rect x="390" y="${KY - 11}" width="90" height="22" rx="6" fill="#F2C14E"/>`,
    `<rect x="480" y="${KY - 11}" width="90" height="22" rx="6" fill="#F2C14E"/>`,
    `<rect x="570" y="${KY - 11}" width="90" height="22" rx="6" fill="#F2C14E"/>`,
    `<rect x="660" y="${KY - 11}" width="90" height="22" rx="6" fill="#F2C14E"/>`,
    `<rect x="690" y="${KY + 8}" width="26" height="46" fill="#F2C14E"/>`,
    `<rect x="730" y="${KY + 8}" width="20" height="32" fill="#F2C14E"/>`,
  ]
    .map((p, i) => `<g class="kp kp${i + 1}">${p}</g>`)
    .join("");
  const rays = Array.from({ length: 9 }, (_, i) => `<path d="M540 1500 L${round(540 + Math.cos(-Math.PI + (i / 8) * Math.PI) * 900)} ${round(1500 + Math.sin(-Math.PI + (i / 8) * Math.PI) * 900)} L${round(540 + Math.cos(-Math.PI + (i / 8) * Math.PI + 0.12) * 900)} ${round(1500 + Math.sin(-Math.PI + (i / 8) * Math.PI + 0.12) * 900)} Z" fill="#FFE9A6" opacity=".22"/>`).join("");
  const svg = `${svgOpen(grad("dkSky", "#2A2440", "#5B4A6B") + glowDef("treasure", "#FFE38A") + `<clipPath id="archClip"><path d="${arch}"/></clipPath>`)}
<rect width="${W}" height="1920" fill="url(#dkSky)"/>
${stones}
<rect y="1780" width="${W}" height="140" fill="#4B4036"/>
<path d="${arch}" fill="#2B1A10" stroke="#4A3B2E" stroke-width="40"/>
<g class="inside" clip-path="url(#archClip)" opacity="0"><rect x="300" y="1220" width="480" height="560" fill="#FFF3C4"/><circle cx="540" cy="1500" r="420" fill="url(#treasure)"/><path d="M300 1780 Q540 1600 780 1780 Z" fill="#7FCF6A"/>${gems}</g>
<g class="rays" opacity="0">${rays}</g>
${leaf(300, 540, "lf")}${leaf(540, 780, "rf")}
<g class="lock"><rect x="510" y="1540" width="60" height="84" rx="10" fill="#C9A13B"/><circle cx="540" cy="1570" r="11" fill="#2B1A10"/><rect x="535" y="1574" width="10" height="28" fill="#2B1A10"/></g>
<g class="key">${kp}</g>
</svg>`;
  return { svg, css: "" };
}
function doorJs(beats: Beat[]) {
  const r = rng(99);
  const out = [`tl.set(".world .kp",{opacity:0},0);`];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      let s = `tl.fromTo(".world .kp${j}",{opacity:0,x:${round((r() - 0.5) * 700)},y:${round(300 + r() * 500)},rotation:${round((r() - 0.5) * 300)},transformOrigin:"50% 50%"},{opacity:1,x:0,y:0,rotation:0,duration:.6,ease:"back.out(1.4)"},${T});`;
      if (last)
        s += `tl.fromTo(".world .key",{filter:"drop-shadow(0 0 0px #FFE38A)"},{filter:"drop-shadow(0 0 24px #FFE38A)",duration:.3},${round(t + 0.5)}); tl.to(".world .key",{x:${750 - 250},y:${1585 - 1140},scale:.35,svgOrigin:"750 1140",duration:.6,ease:"power2.inOut"},${round(t + 0.6)}); tl.to(".world .key, .world .lock",{opacity:0,duration:.2},${round(t + 1.25)}); tl.set(".world .inside",{opacity:1},${round(t + 1.2)}); tl.to(".world .lf",{scaleX:0,svgOrigin:"300 1500",duration:.9,ease:"power2.inOut"},${round(t + 1.25)}); tl.to(".world .rf",{scaleX:0,svgOrigin:"780 1500",duration:.9,ease:"power2.inOut"},${round(t + 1.25)}); tl.to(".world .rays",{opacity:1,duration:.8},${round(t + 1.5)}); tl.fromTo(".world .gem",{scale:0,transformOrigin:"50% 50%"},{scale:1,duration:.3,ease:"back.out(3)",stagger:.04},${round(t + 1.6)});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 6. shukr jar (Alhamdulillah): a jar fills with blessings, then overflows
const JAR = "M420 1010 H660 V1070 Q760 1110 760 1230 V1680 Q760 1750 690 1750 H390 Q320 1750 320 1680 V1230 Q320 1110 420 1070 Z";
function jarDraw(seed: number) {
  const r = rng(seed);
  const shapes = (x: number, y: number, kind: number, cls: string) => {
    const c = ["#F2B233", "#E8576B", "#4FB98F", "#6CA8FF", "#F7D04A"][kind % 5];
    if (kind % 3 === 0) return `<circle class="${cls}" cx="${x}" cy="${y}" r="22" fill="${c}" stroke="#B57E14" stroke-width="3"/>`;
    if (kind % 3 === 1) return `<path class="${cls}" d="M${x} ${y + 18} C ${x - 34} ${y - 6} ${x - 18} ${y - 30} ${x} ${y - 12} C ${x + 18} ${y - 30} ${x + 34} ${y - 6} ${x} ${y + 18} Z" fill="${c}"/>`;
    return `<path class="${cls}" d="M${x} ${y - 24} L${x + 7} ${y - 7} L${x + 24} ${y - 6} L${x + 11} ${y + 6} L${x + 15} ${y + 24} L${x} ${y + 14} L${x - 15} ${y + 24} L${x - 11} ${y + 6} L${x - 24} ${y - 6} L${x - 7} ${y - 7} Z" fill="${c}"/>`;
  };
  const items: string[] = [];
  for (let j = 1; j <= 10; j++)
    for (let q = 0; q < 3; q++) {
      const y = round(1720 - (j - 0.5) * 66 + (r() - 0.5) * 30);
      const x = round(370 + r() * 340);
      items.push(shapes(x, y, Math.floor(r() * 5), `it i${j}`));
    }
  const spill = Array.from({ length: 12 }, (_, q) => shapes(round(200 + r() * 680), round(1770 + r() * 50), q, "sp"));
  const svg = `${svgOpen(grad("kWall", "#FFF4E0", "#F6D9AE") + grad("honey", "#FFD978", "#F2A53A") + glowDef("jarGlow", "#FFE7A0") + `<clipPath id="jarClip"><path d="${JAR}"/></clipPath>`)}
<rect width="${W}" height="1920" fill="url(#kWall)"/>
<g opacity=".5"><rect x="80" y="820" width="260" height="300" rx="16" fill="#CFE9F6" stroke="#E7C79A" stroke-width="16"/><path d="M210 820 V1120 M80 970 H340" stroke="#E7C79A" stroke-width="10"/></g>
<circle class="jglow" cx="540" cy="1380" r="520" fill="url(#jarGlow)" opacity="0"/>
<rect y="1750" width="${W}" height="40" fill="#B9834F"/><rect y="1790" width="${W}" height="130" fill="#E6C08C"/>
<g class="minis" opacity="0"><g class="mj1"><rect x="110" y="1560" width="150" height="190" rx="30" fill="url(#honey)" stroke="#C9B48A" stroke-width="6"/></g><g class="mj2"><rect x="820" y="1560" width="150" height="190" rx="30" fill="url(#honey)" stroke="#C9B48A" stroke-width="6"/></g></g>
<g clip-path="url(#jarClip)"><rect class="level" x="300" y="1060" width="480" height="700" fill="url(#honey)" opacity=".55"/>${items.join("")}</g>
<path d="${JAR}" fill="#FFFFFF" fill-opacity=".22" stroke="#BFA77A" stroke-width="8"/>
<path d="M360 1240 V1640" stroke="#FFFFFF" stroke-width="16" stroke-linecap="round" opacity=".5"/>
<g class="lid"><rect x="800" y="1700" width="200" height="50" rx="12" fill="#A86E3C"/></g>
<g class="spill">${spill.join("")}</g>
</svg>`;
  return { svg, css: `.world .it,.world .sp{opacity:0}` };
}
function jarJs(beats: Beat[], total: number) {
  const out = [`tl.set(".world .level",{y:700},0);`];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      let s = `tl.fromTo(".world .i${j}",{opacity:0,y:-900},{opacity:1,y:0,duration:.6,ease:"bounce.out",stagger:.08},${T}); tl.to(".world .level",{y:${700 - j * 68},duration:.6,ease:"power2.out"},${T});`;
      if (last)
        s += `tl.to(".world .level",{y:-60,duration:.5},${round(t + 0.5)}); tl.fromTo(".world .sp",{opacity:0,x:0,y:-700},{opacity:1,y:0,duration:.8,ease:"bounce.out",stagger:.05},${round(t + 0.6)}); tl.to(".world .jglow",{opacity:1,duration:1},${round(t + 0.4)}); tl.fromTo(".world .minis",{opacity:0},{opacity:1,duration:.4},${round(t + 1.2)}); tl.fromTo(".world .mj1, .world .mj2",{scale:0,transformOrigin:"50% 100%"},{scale:1,duration:.6,ease:"back.out(2)",stagger:.15},${round(t + 1.2)});` +
          loop(".world .jglow", "scale:1.08", 0.8, total).replace(",0);", `,${round(t + 1.5)});`);
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 7. knot to kite (Rabbish rahli sadri): a tangled thread opens into a kite in the sky
function kiteDraw(seed: number) {
  const r = rng(seed);
  let d = `M540 1380`;
  for (let i = 0; i < 26; i++) {
    const a = r() * Math.PI * 2;
    const rad = 60 + r() * 150;
    d += ` Q ${round(540 + (r() - 0.5) * 380)} ${round(1380 + (r() - 0.5) * 340)} ${round(540 + Math.cos(a) * rad)} ${round(1380 + Math.sin(a) * rad * 0.85)}`;
  }
  const line = "M170 1830 Q 520 1560 860 1020";
  const heart = "M540 1640 C 260 1460 300 1160 540 1260 C 780 1160 820 1460 540 1640 Z";
  const svg = `${svgOpen(grad("kGrey", "#9C98AC", "#D6D3DE") + grad("kSky", "#6DBDF0", "#E3F6FF"))}
<rect width="${W}" height="1920" fill="url(#kGrey)"/>
<rect class="ksky" width="${W}" height="1920" fill="url(#kSky)" opacity="0"/>
${puff(220, 1000, 0.9, "kc kc1", "#FFFFFF")}${puff(860, 1180, 0.7, "kc kc2", "#FFFFFF")}
<path class="heart" d="${heart}" fill="#F6C6D3" opacity=".55"/>
<rect y="1760" width="${W}" height="160" fill="#8FC46C"/>
<path class="knot" d="${d}" fill="none" stroke="#C2362B" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="0"/>
<path class="kline" d="${line}" fill="none" stroke="#C2362B" stroke-width="6" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/>
<g class="spool"><rect x="130" y="1800" width="80" height="60" rx="10" fill="#7A4A2A"/><rect x="138" y="1812" width="64" height="36" fill="#C2362B"/></g>
<g class="kite" opacity="0"><path d="M860 870 L940 1000 L860 1150 L780 1000 Z" fill="#F2B233"/><path d="M860 870 L940 1000 L860 1000 Z" fill="#E8576B"/><path d="M860 1000 L780 1000 L860 1150 Z" fill="#4FB98F"/><path d="M860 1150 q 20 40 -10 80 q -30 40 0 90" fill="none" stroke="#5A4A7A" stroke-width="4"/><path d="M840 1220 l20 -10 l0 20 z M845 1300 l20 -10 l0 20 z" fill="#E8576B"/></g>
</svg>`;
  return { svg, css: "" };
}
function kiteJs(beats: Beat[], total: number) {
  const out = [loop(".world .kc1", "x:40", 2.2, total), loop(".world .kc2", "x:-40", 2.6, total), `tl.set(".world .heart",{scale:.72,transformOrigin:"50% 60%"},0);`];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      let s = `tl.to(".world .knot",{attr:{"stroke-dashoffset":${round(j / 10)}},duration:.6,ease:"power2.out"},${T}); tl.to(".world .kline",{attr:{"stroke-dashoffset":${round(1 - j / 10)}},duration:.6,ease:"power2.out"},${T}); tl.to(".world .heart",{scale:${round(0.72 + j * 0.035)},duration:.5,ease:"back.out(2)"},${T}); tl.to(".world .ksky",{opacity:${round(j / 12)},duration:.6},${T});`;
      if (last)
        s += `tl.to(".world .ksky",{opacity:1,duration:.8},${T}); tl.fromTo(".world .kite",{opacity:0,scale:.3,transformOrigin:"50% 100%"},{opacity:1,scale:1,duration:.8,ease:"back.out(1.8)"},${round(t + 0.4)}); tl.to(".world .heart",{fill:"#FFB3C7",opacity:.8,duration:.6},${T});` +
          `tl.to(".world .kite",{rotation:6,transformOrigin:"50% 100%",duration:.9,ease:"sine.inOut",yoyo:true,repeat:8},${round(t + 1.2)});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 8. night desk (Rabbi zidni ilma): books glow, stars join into a constellation, the lamp comes on
const STARS10: [number, number][] = [
  [150, 1000], [250, 900], [330, 1040], [190, 1160], [300, 1230], [780, 1240], [880, 1120], [760, 1010], [900, 930], [960, 1060],
];
function deskDraw(seed: number) {
  const r = rng(seed);
  const colors = ["#C0504D", "#4F81BD", "#9BBB59", "#8064A2", "#F79646", "#2C9C8F", "#D4A017", "#B85C9E", "#5B8DD6", "#6AA84F"];
  const books = Array.from({ length: 10 }, (_, i) => {
    const w = 46 + Math.floor(r() * 18);
    const h = 170 + Math.floor(r() * 70);
    const x = 140 + i * 66;
    return `<g class="bk b${i + 1}"><rect x="${x}" y="${1560 - h}" width="${w}" height="${h}" rx="5" fill="${colors[i]}"/><rect x="${x + 8}" y="${1560 - h + 24}" width="${w - 16}" height="8" fill="#FFFFFF" opacity=".55"/><rect class="dim" x="${x}" y="${1560 - h}" width="${w}" height="${h}" rx="5" fill="#0A0F24" opacity=".6"/></g>`;
  }).join("");
  const links = STARS10.slice(1).map(([x, y], i) => `<line class="ln l${i + 2}" x1="${STARS10[i][0]}" y1="${STARS10[i][1]}" x2="${x}" y2="${y}" stroke="#FFE9A6" stroke-width="3" opacity="0"/>`).join("");
  const svg = `${svgOpen(grad("room", "#141A36", "#232B52") + grad("nightWin", "#0B1440", "#27306B") + glowDef("lampW", "#FFD98A"))}
<rect width="${W}" height="1920" fill="url(#room)"/>
<rect class="warm" width="${W}" height="1920" fill="#5A3E2A" opacity="0"/>
<rect x="90" y="760" width="900" height="600" rx="20" fill="url(#nightWin)" stroke="#3A4270" stroke-width="18"/>
<g class="wstars">${stars(r, 40, 780, 1340, "ws")}</g>
<rect x="90" y="760" width="900" height="600" rx="20" fill="none" stroke="#3A4270" stroke-width="18"/>
${links}
${STARS10.map(([x, y], i) => `<circle class="cs s${i + 1}" cx="${x}" cy="${y}" r="13" fill="#FFF3C4" opacity="0"/>`).join("")}
<circle class="lamp-glow" cx="880" cy="1380" r="420" fill="url(#lampW)" opacity="0"/>
<rect y="1560" width="${W}" height="60" fill="#7A4E2C"/><rect y="1620" width="${W}" height="300" fill="#5B3A20"/>
${books}
<g class="dlamp"><path d="M900 1560 V1420 L820 1360" fill="none" stroke="#C9B07A" stroke-width="12" stroke-linecap="round"/><path d="M760 1330 L880 1330 L850 1270 L790 1270 Z" fill="#E6C27A"/><circle class="dbulb" cx="820" cy="1340" r="14" fill="#6B6B6B"/><rect x="860" y="1550" width="80" height="14" rx="6" fill="#C9B07A"/></g>
<g class="obook" opacity="0"><path d="M420 1555 Q 500 1520 580 1555 Q 660 1520 740 1555 V1580 H420 Z" fill="#FFF7DE" stroke="#D9C79B" stroke-width="3"/></g>
<g class="sparks"></g>
</svg>`;
  return { svg, css: `.world .ws{opacity:.5}` };
}
function deskJs(beats: Beat[], total: number) {
  const out = [loop(".world .ws", "opacity:.15", 1.1, total)];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      let s = `tl.to(".world .b${j} .dim",{opacity:0,duration:.3},${T}); tl.fromTo(".world .b${j}",{y:0},{y:-18,duration:.2,yoyo:true,repeat:1},${T}); tl.fromTo(".world .s${j}",{opacity:0,scale:3,transformOrigin:"50% 50%"},{opacity:1,scale:1,duration:.5,ease:"back.out(2)"},${round(Number(T) + 0.15)});`;
      if (j > 1) s += `tl.to(".world .l${j}",{opacity:.8,duration:.4},${round(Number(T) + 0.3)});`;
      if (last)
        s += `tl.to(".world .dbulb",{fill:"#FFF1C2",duration:.2},${round(t + 0.4)}); tl.to(".world .lamp-glow",{opacity:1,duration:.6},${round(t + 0.4)}); tl.to(".world .warm",{opacity:.45,duration:1},${round(t + 0.4)}); tl.to(".world .obook",{opacity:1,duration:.6},${round(t + 0.7)}); tl.to(".world .cs",{scale:1.5,transformOrigin:"50% 50%",duration:.4,yoyo:true,repeat:5,stagger:.05},${round(t + 0.8)});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 9. trees (Rabbir hamhuma): two old trees shade a sapling; it grows and shades them
function treesDraw(seed: number) {
  const r = rng(seed);
  const crown = (x: number, y: number, s: number, cls: string, fill: string) =>
    `<g class="${cls}" fill="${fill}">${[
      [0, -40, 120],
      [-110, 0, 90],
      [110, 0, 92],
      [-60, -110, 85],
      [70, -105, 82],
      [0, 40, 80],
    ]
      .map(([dx, dy, rr]) => `<circle cx="${round(x + dx * s)}" cy="${round(y + dy * s)}" r="${round(rr * s)}"/>`)
      .join("")}</g>`;
  const old = (x: number, lean: number, cls: string) =>
    `<g class="${cls}"><path d="M${x - 30} 1560 Q ${x - 10 + lean * 0.3} 1350 ${x + lean} 1150" fill="none" stroke="#6B4528" stroke-width="56" stroke-linecap="round"/>${crown(x + lean, 1060, 1.15, "oc", "#3F8E4A")}</g>`;
  const leaves = Array.from({ length: 16 }, () => `<ellipse class="lv" cx="${round(r() < 0.5 ? 150 + r() * 260 : 670 + r() * 260)}" cy="${round(1000 + r() * 160)}" rx="12" ry="7" fill="#D99A3A" opacity="0"/>`).join("");
  const svg = `${svgOpen(grad("tSky", "#FFD9A8", "#FFF6E6") + glowDef("tGlow", "#FFF0C0"))}
<rect width="${W}" height="1920" fill="url(#tSky)"/>
<circle cx="180" cy="880" r="80" fill="#FFE3A0"/>
<circle class="tglow" cx="540" cy="1250" r="560" fill="url(#tGlow)" opacity="0"/>
<path d="M0 1520 Q 540 1440 ${W} 1520 V1920 H0 Z" fill="#8CC56A"/><rect y="1600" width="${W}" height="320" fill="#79B45A"/>
${old(230, 140, "ot ot1")}${old(850, -140, "ot ot2")}
<g class="young"><path d="M540 1560 V1260" stroke="#7A4E2C" stroke-width="40" stroke-linecap="round"/>${crown(540, 1150, 1.25, "yc", "#5DBB4C")}</g>
${leaves}
</svg>`;
  return { svg, css: "" };
}
function treesJs(beats: Beat[], total: number) {
  const out = [`tl.set(".world .young",{scale:.2,transformOrigin:"540px 1560px"},0); tl.set(".world .ot1",{transformOrigin:"200px 1560px"},0); tl.set(".world .ot2",{transformOrigin:"880px 1560px"},0);`, loop(".world .oc, .world .yc", "y:-6", 1.6, total)];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      const autumn = ["#3F8E4A", "#4E914A", "#5F9348", "#729446", "#879445", "#9B9343", "#AE9042", "#BE8B3F", "#C9853C", "#D07F3A"][j - 1];
      let s = `tl.to(".world .young",{scale:${round(0.2 + j * 0.085)},duration:.6,ease:"back.out(1.6)"},${T}); tl.to(".world .oc",{fill:"${autumn}",duration:.6},${T}); tl.to(".world .ot1",{scale:${round(1 - j * 0.022)},rotation:${round(-j * 0.6)},duration:.6},${T}); tl.to(".world .ot2",{scale:${round(1 - j * 0.022)},rotation:${round(j * 0.6)},duration:.6},${T});`;
      s += `tl.fromTo(".world .lv:nth-of-type(${j})",{opacity:1,y:0,x:0},{opacity:0,y:420,x:${j % 2 ? 60 : -60},duration:1.4,ease:"sine.in",immediateRender:false},${T});`;
      if (last) s += `tl.to(".world .young",{scale:1.22,duration:.8,ease:"back.out(1.4)"},${T}); tl.to(".world .tglow",{opacity:1,duration:1},${round(t + 0.4)}); tl.to(".world .yc",{fill:"#4FB04A",duration:.6},${T});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 10. two worlds (Rabbana atina): dunya and akhirat light up, the fire below goes out
function twoDraw(seed: number) {
  const r = rng(seed);
  const flames = Array.from({ length: 14 }, (_, i) => {
    const x = i * 80 + 10;
    const h = 120 + r() * 120;
    return `<path class="fl" d="M${x} 1920 Q ${x + 10} ${round(1920 - h * 0.6)} ${x + 40} ${round(1920 - h)} Q ${x + 70} ${round(1920 - h * 0.6)} ${x + 80} 1920 Z" fill="${i % 2 ? "#F2762E" : "#E8452C"}"/>`;
  }).join("");
  const arches = [600, 700, 800, 900].map((x) => `<path d="M${x} 1500 V1330 Q ${x + 45} 1260 ${x + 90} 1330 V1500" fill="none" stroke="#E2B53E" stroke-width="12"/>`).join("");
  const gtrees = [620, 780, 960].map((x) => `<circle cx="${x}" cy="1560" r="48" fill="#3FA65A"/><rect x="${x - 7}" y="1580" width="14" height="60" fill="#6B4528"/>`).join("");
  const svg = `${svgOpen(grad("dSkyL", "#9FD0F0", "#EAF6FF") + grad("dSkyR", "#F7D58A", "#FFF7E2") + grad("water", "#7FD3E8", "#3AA9C8") + glowDef("gold", "#FFE7A0"))}
<rect width="540" height="1920" fill="url(#dSkyL)"/><rect x="540" width="540" height="1920" fill="url(#dSkyR)"/>
<circle class="rglow" cx="810" cy="1300" r="420" fill="url(#gold)" opacity="0"/>
<rect y="1500" width="540" height="420" fill="#8CC56A"/><rect x="540" y="1500" width="540" height="420" fill="#7FCB78"/>
<g class="dunya"><rect x="150" y="1330" width="240" height="170" fill="#F0E1C6"/><path d="M130 1335 L270 1230 L410 1335 Z" fill="#B5523B"/><rect class="dw" x="180" y="1370" width="50" height="46" fill="#55607A"/><rect class="dw" x="310" y="1370" width="50" height="46" fill="#55607A"/><rect x="250" y="1420" width="44" height="80" fill="#7A4A2A"/><circle cx="460" cy="1430" r="55" fill="#4E9F3D"/><rect x="453" y="1460" width="14" height="50" fill="#6B4528"/></g>
<g class="akhirat">${arches}<path d="M560 1700 Q 800 1640 1080 1700 V1760 Q 800 1700 560 1760 Z" fill="#6FC3EF"/>${gtrees}</g>
<rect class="dimL" width="540" height="1920" fill="#4A4F5C" opacity=".55"/>
<rect class="dimR" x="540" width="540" height="1920" fill="#4A4F5C" opacity=".55"/>
<line x1="540" y1="760" x2="540" y2="1660" stroke="#FFFFFF" stroke-width="4" opacity=".6"/>
<g class="fire">${flames}<rect y="1880" width="${W}" height="40" fill="#C8341E"/></g>
<g class="cool" opacity="0"><rect y="1720" width="${W}" height="200" fill="url(#water)"/><path d="M0 1730 q 60 -16 120 0 t 120 0 t 120 0 t 120 0 t 120 0 t 120 0 t 120 0 t 120 0 t 120 0" fill="none" stroke="#E6F8FF" stroke-width="5"/></g>
<g class="birds2" fill="none" stroke="#3B4A5A" stroke-width="5" stroke-linecap="round" opacity="0"><path d="M0 0 q 16 -14 30 0 q 14 -14 30 0"/><path d="M70 30 q 12 -10 22 0 q 10 -10 22 0"/></g>
</svg>`;
  return { svg, css: "" };
}
function twoJs(beats: Beat[], total: number) {
  const out = [`tl.set(".world .fl",{transformOrigin:"50% 100%"},0);`, `tl.to(".world .fl",{scaleY:1.25,duration:.35,ease:"sine.inOut",yoyo:true,repeat:${Math.ceil(total / 0.35) + 1},stagger:{each:.05,from:"random"}},0);`];
  out.push(
    steps(beats, (j, T, t, _b, last) => {
      let s = `tl.to(".world .fire",{y:${j * 22},opacity:${round(1 - j * 0.07)},duration:.6},${T});`;
      if (j <= 5) s += `tl.to(".world .dimL",{opacity:${round(0.55 - j * 0.11)},duration:.6},${T});`;
      else s += `tl.to(".world .dimR",{opacity:${round(0.55 - (j - 5) * 0.11)},duration:.6},${T});`;
      if (j === 4) s += `tl.to(".world .dw",{fill:"#FFD66B",duration:.4},${T});`;
      if (last)
        s += `tl.to(".world .fire",{y:260,opacity:0,duration:.8},${T}); tl.to(".world .cool",{opacity:1,duration:1},${round(t + 0.4)}); tl.to(".world .rglow",{opacity:1,duration:1},${round(t + 0.3)}); tl.to(".world .dimL, .world .dimR",{opacity:0,duration:.6},${T}); tl.fromTo(".world .birds2",{opacity:0,x:-120,y:900},{opacity:1,x:${W + 80},y:800,duration:6,ease:"none"},${round(t + 0.6)});`;
      return s;
    }),
  );
  return out.join("\n");
}

// ================================================================ 11. qalam (salawat on Thursday evening): golden pens write one line per durood
const SHEET = { x: 130, y: 1262, w: 820, row: 54 };
const SHEET_H = SHEET.row * 10 + 66;
function qalamDraw(seed: number) {
  const r = rng(seed);
  const line = "اللّٰهُمَّ صَلِّ عَلَىٰ مُحَمَّدٍ وَآلِ مُحَمَّدٍ";
  const rows = Array.from({ length: 10 }, (_, i) => {
    const y = SHEET.y + 62 + i * SHEET.row;
    return `<clipPath id="qc${i + 1}"><rect class="qclip qc${i + 1}" x="${SHEET.x}" y="${y - 44}" width="${SHEET.w}" height="66"/></clipPath>
<path d="M${SHEET.x + 60} ${y + 12} H${SHEET.x + SHEET.w - 60}" stroke="#8C95AE" stroke-width="2" opacity=".5"/>
<g clip-path="url(#qc${i + 1})"><text class="ar ql ql${i + 1}" x="540" y="${y}" text-anchor="middle" font-size="60" fill="#9A6200">${line}</text></g>`;
  }).join("");
  const pen = (cls: string, x: number, y: number, s: number, rot: number) =>
    `<g class="${cls}"><g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><circle r="90" fill="url(#qGold)"/><path d="M0 0 L-13 -34 L-15 -250 Q0 -276 15 -250 L13 -34 Z" fill="url(#qPen)"/><path d="M0 0 L-13 -34 H13 Z" fill="#7A4A00"/><path d="M-15 -78 H15 M-15 -222 H15" stroke="#FFF3C4" stroke-width="6"/><path d="M-5 -90 V-210" stroke="#FFF6D6" stroke-width="5" stroke-linecap="round"/></g></g>`;
  const rod = (y: number, cls: string) => `<g class="${cls}"><rect x="${SHEET.x - 44}" y="${y - 24}" width="${SHEET.w + 88}" height="48" rx="24" fill="url(#qRod)"/><circle cx="${SHEET.x - 48}" cy="${y}" r="32" fill="#D9A93A"/><circle cx="${SHEET.x + SHEET.w + 48}" cy="${y}" r="32" fill="#D9A93A"/></g>`;
  const svg = `${svgOpen(`<linearGradient id="qSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A1F5C"/><stop offset=".45" stop-color="#8A3F7C"/><stop offset=".72" stop-color="#F08A5D"/><stop offset="1" stop-color="#FFD08A"/></linearGradient>` + grad("qNight", "#0A0E2A", "#33296B") + grad("qRod", "#F0CC6A", "#A87414") + `<linearGradient id="qPen" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#C98A12"/><stop offset=".5" stop-color="#FFD95E"/><stop offset="1" stop-color="#B0740A"/></linearGradient><linearGradient id="qSilver" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F4F6FB"/><stop offset=".5" stop-color="#D3D9E6"/><stop offset="1" stop-color="#EEF1F8"/></linearGradient>` + glowDef("qGold", "#FFE08A") + glowDef("qSun", "#FFD98A"))}
<rect width="${W}" height="1920" fill="url(#qSky)"/>
<rect class="qnight" width="${W}" height="1920" fill="url(#qNight)" opacity="0"/>
<g class="qsun"><circle cx="540" cy="1060" r="380" fill="url(#qSun)"/><circle cx="540" cy="1060" r="92" fill="#FFE7A8"/></g>
<g class="qst" opacity="0">${stars(r, 90, 0, 1240, "st")}</g>
<path d="M0 1180 Q 200 1100 430 1160 T 820 1140 T ${W} 1150 V1920 H0 Z" fill="#2B1E52"/><path d="M0 1250 Q 260 1180 560 1240 T ${W} 1220 V1920 H0 Z" fill="#1D153C"/>
<circle class="qshine" cx="540" cy="1600" r="680" fill="url(#qGold)" opacity="0"/>
<g class="qsheet"><rect x="${SHEET.x}" y="${SHEET.y}" width="${SHEET.w}" height="${SHEET_H}" fill="url(#qSilver)"/><rect x="${SHEET.x + 24}" y="${SHEET.y}" width="${SHEET.w - 48}" height="${SHEET_H}" fill="none" stroke="#D9A93A" stroke-width="4"/></g>
${rows}${rod(SHEET.y, "qrod1")}${rod(SHEET.y + SHEET_H, "qrod2")}
${pen("fly f1", 220, 1070, 0.72, 18)}${pen("fly f2", 430, 1130, 0.85, -10)}${pen("fly f3", 700, 1110, 0.78, 14)}${pen("fly f4", 900, 1050, 0.68, -16)}
${pen("writer", 0, 0, 0.8, 24)}
</svg>`;
  // a dark scene: solid cards, and a veil thick enough to read the closing text over the scroll
  const css = `#root .card,#root .dial,#root .strip{background:#FBF7EC}
#root #cta{background:rgba(251,247,236,.94)!important}
#cta .clogo{background:#fff}#cta .clogo img{padding:0;object-fit:cover}`;
  return { svg, css };
}
function qalamJs(beats: Beat[], total: number) {
  const b0 = beats[0]?.start ?? 0;
  const bottom = SHEET_H;
  const out = [
    `tl.set(".world .fly",{opacity:0,y:-900},0);tl.set(".world .writer",{opacity:0,x:${SHEET.x + SHEET.w - 70},y:${SHEET.y + 62}},0);tl.set(".world .qclip",{attr:{x:${SHEET.x + SHEET.w},width:0}},0);`,
    // dusk: the sun goes down while the scroll rolls open
    `tl.fromTo(".world .qsun",{y:-60},{y:330,duration:${round(Math.max(2, b0))},ease:"power1.in"},0);tl.to(".world .qnight",{opacity:.72,duration:${round(Math.max(2, b0 - 1))}},1);tl.to(".world .qst",{opacity:1,duration:3},${round(Math.max(1, b0 * 0.4))});`,
    `tl.fromTo(".world .qsheet",{scaleY:.02,transformOrigin:"50% 0%"},{scaleY:1,duration:1.8,ease:"power2.out"},.3);tl.fromTo(".world .qrod2",{y:${-bottom}},{y:0,duration:1.8,ease:"power2.out"},.3);`,
    // the pens come down in the second scene, one of them stays to write
    `tl.to(".world .fly",{opacity:1,y:0,duration:1.6,ease:"power2.out",stagger:.3},${round(Math.max(0.5, b0 * 0.42))});tl.to(".world .fly",{opacity:0,y:-160,duration:.6},${round(Math.max(1, b0 - 0.5))});tl.to(".world .writer",{opacity:1,duration:.4},${round(Math.max(1, b0 - 0.3))});`,
  ];
  out.push(
    beats
      .map((b, i) => {
        const len = Math.max(0.8, (beats[i + 1]?.start ?? b.start + 2.2) - b.start - 0.35);
        const t = round(b.start + 0.1);
        // a 7-count reel still fills the sheet
        const from = Math.floor((i / beats.length) * 10);
        const to = Math.floor(((i + 1) / beats.length) * 10);
        return Array.from({ length: to - from }, (_, k) => {
          const j = from + k + 1;
          const d = round(len / (to - from));
          const tt = round(t + k * d);
          const y = SHEET.y + 62 + (j - 1) * SHEET.row;
          return `tl.set(".world .writer",{x:${SHEET.x + SHEET.w - 130},y:${y}},${tt});tl.to(".world .writer",{x:${SHEET.x + 130},duration:${d},ease:"none"},${tt});tl.to(".world .qc${j}",{attr:{x:${SHEET.x + 110},width:${SHEET.w - 110}},duration:${d},ease:"none"},${tt});`;
        }).join("");
      })
      .join("\n"),
  );
  const last = beats[beats.length - 1];
  if (last) out.push(`tl.to(".world .writer",{opacity:0,y:"-=200",duration:.6},${round(last.start + 2.1)});tl.to(".world .qshine",{opacity:.6,duration:1},${round(last.start + 1.6)});tl.to(".world .ql",{fill:"#C98400",duration:.8},${round(last.start + 1.6)});`);
  return out.join("\n") + loop(".world .qst", "y:6", 1.6, total);
}

export const MORE_WORLDS: Record<string, World> = {
  lamps: { draw: lampsDraw, js: lampsJs },
  fortress: { draw: fortressDraw, js: fortressJs },
  deep: { draw: deepDraw, js: deepJs },
  shore: { draw: shoreDraw, js: (b) => shoreJs(b) },
  door: { draw: doorDraw, js: (b) => doorJs(b) },
  jar: { draw: jarDraw, js: jarJs },
  kite: { draw: kiteDraw, js: kiteJs },
  desk: { draw: deskDraw, js: deskJs },
  trees: { draw: treesDraw, js: treesJs },
  two: { draw: twoDraw, js: twoJs },
  qalam: { draw: qalamDraw, js: qalamJs },
};
