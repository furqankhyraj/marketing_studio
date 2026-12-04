// The drawings in an e-book: made here from simple shapes in the book's own colours, so there are no photo rights to think about.
export interface Palette { dark: string; main: string; accent: string; light: string; pale: string }
const INK = "#15222d", CREAM = "#fffaf0", WARM = "#ffd66e";
const SKIN = ["#c98b62", "#8a5638"];
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** `a` with `part` of `b` mixed in. */
export const mix = (a: string, b: string, part: number) => `#${hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * part).toString(16).padStart(2, "0")).join("")}`;

/** What can stand in front of a chapter. The writer picks the one that fits. */
export const OBJECTS = ["notepad", "team", "checklist", "keys", "calendar", "chart", "chat", "money", "idea", "clock", "email", "suitcase"] as const;
export type Art = (typeof OBJECTS)[number];
export const PLACES = ["shop", "office"] as const;
export type Place = (typeof PLACES)[number];

const grad = (id: string, stops: [number, string][]) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient>`;
const rows = <T,>(list: T[], f: (x: T, i: number) => string) => list.map(f).join("");
const cloud = (x: number, y: number, s: number, o: number) => `<path transform="translate(${x},${y}) scale(${s})" d="M0,0 h92 a13,13 0 0 0 -8,-24 a22,22 0 0 0 -40,-8 a16,16 0 0 0 -28,10 a12,12 0 0 0 -16,22z" fill="#fff" opacity="${o}"/>`;
const bird = (x: number, y: number, s: number, c: string) => `<path transform="translate(${x},${y}) scale(${s})" d="M-14,-5 q8,-7 14,4 q6,-11 14,-4" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`;

function person(p: Palette, x: number, y: number, s: number, skin: string, top: string, hair: string, apron?: string, wave = false, flip = 1) {
  return `<g transform="translate(${x},${y}) scale(${s * flip},${s})"><path d="M-10,-36 V-3 M10,-36 V-3" stroke="${INK}" stroke-width="13"/><path d="M-19,0 h16 M3,0 h16" stroke="${p.dark}" stroke-width="7" stroke-linecap="round"/>
<path d="M18,-92 q12,22 8,46" stroke="${skin}" stroke-width="10" fill="none" stroke-linecap="round"/><path d="${wave ? "M-18,-92 q-24,-10 -26,-38" : "M-18,-92 q-12,22 -8,46"}" stroke="${skin}" stroke-width="10" fill="none" stroke-linecap="round"/>
<path d="M-21,-92 q0,-12 14,-12 h14 q14,0 14,12 l-2,62 h-38z" fill="${top}"/>${apron ? `<path d="M-13,-84 h26 l5,52 h-36z" fill="${apron}"/><path d="M-12,-84 L-8,-100 M12,-84 L8,-100" stroke="${apron}" stroke-width="3"/>` : ""}
<rect x="-6" y="-114" width="12" height="14" fill="${skin}"/><circle cy="-126" r="17" fill="${skin}"/><path d="M-18,-124 a18,18 0 0 1 36,-2 q-10,-2 -16,-10 q-8,10 -20,12z" fill="${hair}"/>
<circle cx="-5" cy="-123" r="1.9" fill="${INK}"/><circle cx="7" cy="-123" r="1.9" fill="${INK}"/><path d="M-4,-116 q5,5 10,0" stroke="${INK}" stroke-width="2" fill="none" stroke-linecap="round"/></g>`;
}
function building(p: Palette, place: Place, x: number, y: number, s: number, lit: boolean) {
  const glass = lit ? WARM : mix(p.main, "#ffffff", 0.72);
  if (place === "office")
    return `<g transform="translate(${x},${y}) scale(${s})"><rect x="18" y="-212" width="150" height="212" fill="#fff3df"/><rect x="10" y="-222" width="166" height="14" rx="3" fill="${p.dark}"/>
${rows([0, 1, 2], (r) => rows([0, 1, 2], (c) => `<rect x="${32 + c * 44}" y="${-194 + r * 46}" width="32" height="32" rx="3" fill="${(r + c) % 3 && lit ? WARM : glass}" stroke="${p.main}" stroke-width="4"/>`))}
<rect x="70" y="-52" width="46" height="52" rx="3" fill="${p.main}"/><rect x="77" y="-45" width="32" height="28" rx="2" fill="${glass}"/><rect x="60" y="-62" width="66" height="9" rx="3" fill="${p.accent}"/></g>`;
  return `<g transform="translate(${x},${y}) scale(${s})"><rect x="8" y="-168" width="184" height="168" fill="#fff3df"/><rect y="-178" width="200" height="14" rx="3" fill="${p.dark}"/><rect x="52" y="-158" width="96" height="22" rx="4" fill="${p.dark}"/><rect x="64" y="-150" width="72" height="6" rx="3" fill="${p.light}"/>
<rect x="22" y="-96" width="100" height="66" rx="3" fill="${glass}" stroke="${p.dark}" stroke-width="5"/><path d="M72,-96 v66" stroke="${p.dark}" stroke-width="4"/><path d="M30,-34 v-14 h14 v14z M50,-34 v-22 h12 v22z M82,-34 v-18 h16 v18z M102,-34 v-10 h14 v10z" fill="${p.main}" opacity=".55"/>
<rect x="136" y="-98" width="44" height="98" rx="3" fill="${p.main}"/><rect x="143" y="-90" width="30" height="46" rx="2" fill="${glass}"/><circle cx="174" cy="-36" r="3" fill="${p.light}"/>
<g transform="translate(0,-128)">${rows([0, 1, 2, 3, 4, 5, 6, 7], (i) => `<path d="M${i * 25},0 h25 v26 a12.5,12.5 0 0 1 -25,0 z" fill="${i % 2 ? CREAM : p.main}"/>`)}</g></g>`;
}
const lines = (x: number, y: number, gap: number, widths: number[], c: string) => rows(widths, (w, i) => `<path d="M${x},${y + i * gap} h${w}" stroke="${c}" stroke-width="5" stroke-linecap="round" opacity=".65"/>`);
/** Each object stands on the ground at 0,0 and is about 150 wide and 170 high. */
function object(p: Palette, a: Art): string {
  const deep = mix(p.accent, INK, 0.25);
  switch (a) {
    case "team": return person(p, -44, 12, 1.1, SKIN[1], p.accent, INK, p.dark, true) + person(p, 42, 12, 1.1, SKIN[0], p.main, "#5b2b16", p.light, false, -1);
    case "notepad": return `<g rotate="0" transform="rotate(-6)"><rect x="-64" y="-146" width="128" height="158" rx="8" fill="${CREAM}"/><rect x="-64" y="-146" width="128" height="24" rx="8" fill="${p.accent}"/>${lines(-44, -100, 22, [78, 62, 82, 48], p.main)}<g transform="translate(72,-60) rotate(24)"><rect x="-8" y="-70" width="16" height="92" fill="${deep}"/><path d="M-8,22 h16 l-8,20z" fill="#f2d2ac"/><path d="M-3.5,34 h7 l-3.5,8z" fill="${INK}"/></g></g>`;
    case "checklist": return `<g transform="rotate(5)"><rect x="-70" y="-156" width="140" height="168" rx="10" fill="${p.main}"/><rect x="-58" y="-136" width="116" height="138" rx="3" fill="${CREAM}"/><rect x="-28" y="-168" width="56" height="26" rx="7" fill="${p.accent}"/>${rows([0, 1, 2, 3], (i) => `<path d="M-48,${-106 + i * 28} l6,7 l11,-14" stroke="${deep}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`)}${lines(-20, -105, 28, [64, 50, 66, 42], p.dark)}</g>`;
    case "keys": return `<g transform="translate(0,-138)"><circle r="27" fill="none" stroke="${p.dark}" stroke-width="7"/>${rows([[-34, p.main], [2, p.accent], [37, deep]] as const, ([r, c]) => `<g transform="rotate(${r})"><circle cy="36" r="17" fill="none" stroke="${c}" stroke-width="11"/><path d="M0,54 v62 M0,92 h17 M0,110 h13" stroke="${c}" stroke-width="10" fill="none"/></g>`)}</g>`;
    case "calendar": return `<rect x="-74" y="-140" width="148" height="148" rx="10" fill="${CREAM}"/><path d="M-74,-98 v-32 a10,10 0 0 1 10,-10 h128 a10,10 0 0 1 10,10 v32z" fill="${p.main}"/><path d="M-40,-152 v24 M40,-152 v24" stroke="${p.dark}" stroke-width="9" stroke-linecap="round"/>${rows([0, 1, 2], (r) => rows([0, 1, 2, 3], (c) => `<rect x="${-60 + c * 32}" y="${-84 + r * 29}" width="22" height="20" rx="4" fill="${r === 1 && c === 2 ? p.accent : mix(p.main, "#ffffff", 0.78)}"/>`))}`;
    case "chart": return `<rect x="-82" y="-150" width="164" height="158" rx="10" fill="${CREAM}"/>${rows([34, 58, 48, 92], (h, i) => `<rect x="${-62 + i * 33}" y="${-10 - h}" width="24" height="${h}" rx="4" fill="${i === 3 ? p.accent : p.main}"/>`)}<path d="M-56,-72 L-18,-92 L14,-84 L52,-126" stroke="${deep}" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    case "chat": return `<path d="M-84,-150 h116 a14,14 0 0 1 14,14 v46 a14,14 0 0 1 -14,14 h-74 l-26,22 v-22 h-16 a14,14 0 0 1 -14,-14 v-46 a14,14 0 0 1 14,-14z" fill="${CREAM}"/>${lines(-74, -126, 24, [92, 64], p.main)}<path d="M-24,-62 h92 a14,14 0 0 1 14,14 v36 a14,14 0 0 1 -14,14 v18 l-22,-18 h-70 a14,14 0 0 1 -14,-14 v-36 a14,14 0 0 1 14,-14z" fill="${p.accent}"/>${lines(-12, -40, 22, [70, 46], CREAM)}`;
    case "money": return `<rect x="-84" y="-112" width="168" height="90" rx="9" fill="${p.main}"/><rect x="-74" y="-102" width="148" height="70" rx="5" fill="none" stroke="${CREAM}" stroke-width="3" opacity=".6"/><circle cy="-67" r="22" fill="${CREAM}"/><circle cy="-67" r="12" fill="${p.main}"/>${rows([0, 1, 2, 3], (i) => `<ellipse cx="54" cy="${4 - i * 12}" rx="32" ry="11" fill="${i % 2 ? p.light : p.accent}"/>`)}${rows([0, 1], (i) => `<ellipse cx="-16" cy="${6 - i * 12}" rx="32" ry="11" fill="${i % 2 ? p.light : p.accent}"/>`)}`;
    case "idea": return `<circle cy="-96" r="52" fill="${p.light}"/><path d="M-22,-56 h44 l-5,30 h-34z" fill="${p.light}"/><path d="M-14,-88 l14,16 l14,-16 M0,-72 v34" stroke="${deep}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M-18,-22 h36 M-16,-10 h32 M-9,2 h18" stroke="${p.dark}" stroke-width="9" stroke-linecap="round"/>${rows([-70, -35, 0, 35, 70], (r) => `<path transform="rotate(${r} 0 -96)" d="M0,-160 v-14" stroke="${p.accent}" stroke-width="7" stroke-linecap="round"/>`)}`;
    case "clock": return `<path d="M-46,-6 l-12,18 M46,-6 l12,18" stroke="${p.dark}" stroke-width="10" stroke-linecap="round"/><circle cy="-68" r="76" fill="${p.main}"/><circle cy="-68" r="62" fill="${CREAM}"/>${rows([0, 90, 180, 270], (r) => `<path transform="rotate(${r} 0 -68)" d="M0,-122 v10" stroke="${p.dark}" stroke-width="6" stroke-linecap="round"/>`)}<path d="M0,-68 v-34 M0,-68 l26,14" stroke="${deep}" stroke-width="7" stroke-linecap="round"/><circle cy="-68" r="6" fill="${p.dark}"/>`;
    case "email": return `<g transform="rotate(-4)"><rect x="-86" y="-122" width="172" height="118" rx="10" fill="${CREAM}"/><path d="M-82,-116 L0,-52 L82,-116" stroke="${p.main}" stroke-width="8" fill="none" stroke-linejoin="round"/><circle cx="80" cy="-120" r="20" fill="${p.accent}"/></g>`;
    case "suitcase": return `<path d="M-26,-96 v-22 a8,8 0 0 1 8,-8 h36 a8,8 0 0 1 8,8 v22" fill="none" stroke="${p.dark}" stroke-width="9"/><rect x="-82" y="-98" width="164" height="104" rx="12" fill="${p.accent}"/><path d="M-46,-98 v104 M46,-98 v104" stroke="${deep}" stroke-width="10"/><rect x="-14" y="-58" width="28" height="20" rx="4" fill="${CREAM}"/>`;
  }
}

const SKIES = (p: Palette): { sky: [number, string][]; sun: [number, number]; lit: boolean }[] => [
  { sky: [[0, mix(p.main, "#ffffff", 0.45)], [0.6, mix(p.light, "#ffffff", 0.55)], [1, mix(p.accent, "#ffffff", 0.5)]], sun: [300, 178], lit: true },
  { sky: [[0, mix(p.main, "#ffffff", 0.62)], [1, mix(p.light, "#ffffff", 0.7)]], sun: [290, 120], lit: false },
  { sky: [[0, mix(p.main, "#ffffff", 0.58)], [1, mix(p.main, "#ffffff", 0.9)]], sun: [320, 64], lit: false },
  { sky: [[0, mix(p.dark, p.main, 0.4)], [0.6, mix(p.main, "#ffffff", 0.35)], [1, p.accent]], sun: [290, 186], lit: true },
];
/** The picture at the top of a chapter: 540 × 378. Each chapter is later in the day than the last. */
export function scene(p: Palette, place: Place, a: Art, n: number): string {
  const s = SKIES(p)[n % 4];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -78 540 378" width="1350" height="945"><defs>${grad("s", s.sky)}</defs><rect y="-78" width="540" height="378" fill="url(#s)"/>${cloud(400, -6, 0.9, 0.35)}
<circle cx="${s.sun[0]}" cy="${s.sun[1]}" r="34" fill="${mix(p.light, "#ffffff", 0.35)}"/>${cloud(20, 30, 0.7, 0.35)}${bird(262, 60, 0.8, p.dark)}${bird(236, 46, 0.6, p.dark)}
<path d="M0,212 q130,-58 270,-22 q140,-50 270,6 V300 H0z" fill="${mix(p.main, "#ffffff", s.lit ? 0.12 : 0.35)}"/><path d="M0,250 q270,-26 540,0 V300 H0z" fill="${mix(p.main, p.dark, 0.5)}"/>
${n % 3 === 2 ? building(p, place, 60, 236, 0.5, s.lit) : building(p, place, n % 3 ? 300 : 30, 264, 1.06, s.lit)}<g transform="translate(${["424,276", "140,276", "330,268) scale(1.15"][n % 3]})">${object(p, a)}</g></svg>`;
}
/** The cover: 540 × 960, with room for the title at the top. */
export function cover(p: Palette, place: Place, a: Art): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 960" width="1350" height="2400"><defs>${grad("c", [[0, mix(p.dark, "#000000", 0.25)], [0.4, p.dark], [0.58, p.main], [0.72, p.accent]])}</defs><rect width="540" height="960" fill="url(#c)"/>
<circle cx="300" cy="640" r="132" fill="${p.light}" opacity=".18"/><circle cx="300" cy="640" r="96" fill="${p.light}"/>${bird(440, 540, 1, CREAM)}${bird(478, 518, 0.7, CREAM)}${bird(408, 516, 0.6, CREAM)}
<path d="M0,690 q120,-92 260,-30 q150,-76 280,10 V960 H0z" fill="${mix(p.main, p.dark, 0.35)}"/>${building(p, place, 52, 706, 0.62, true)}
<path d="M0,760 q200,-84 540,-40 V960 H0z" fill="${mix(p.main, p.dark, 0.7)}"/><path d="M150,716 q80,26 60,70 q-30,60 -150,174 h250 q60,-120 20,-190 q-40,-46 -170,-56z" fill="${mix(p.light, "#ffffff", 0.35)}" opacity=".85"/>
<g transform="translate(424,872) scale(1.05)">${object(p, a)}</g></svg>`;
}
/** A small picture for the foot of a page with room left: 540 × 190. */
export const foot = (p: Palette, place: Place, n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 190" width="1350" height="475"><rect width="540" height="190" fill="${p.pale}"/><rect y="150" width="540" height="40" fill="${p.dark}"/>${building(p, place, n % 2 ? 320 : 40, 152, 0.74, true)}${person(p, n % 2 ? 150 : 330, 152, 0.9, SKIN[n % 2], p.accent, INK, undefined, true)}${n % 2 ? person(p, 226, 152, 0.9, SKIN[0], p.main, INK, p.light, true, -1) : ""}</svg>`;
