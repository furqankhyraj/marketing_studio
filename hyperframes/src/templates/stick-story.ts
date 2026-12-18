// Stick story: a short hand-drawn stickman story on cream paper (Azkaar "stick" series). One ordinary person (never a
// Prophet or an Imam) meets an everyday moment, says a dua, and the drawing shows what the narration promises.
// Each reel has its own structure (split-screen, gauge, closing ring, comedy fails, zoom out, a guest at the plate);
// only the stickman and the paper stay the same.
//
// Scenes: scene.panel.title = "<story>:<shot>" picks the drawing (see SHOTS). Text on every scene:
//   headline  = top line (Urdu, or Arabic with harakat; Arabic may be split into lines with |)
//   subtext   = green chip under it (the promise / meaning)
//   bullets[0]= small grey label under the drawing, bullets[1] = second label (split-screen right side)
// Shots "x:card" (lines in a white card), "x:ref" (reference card) and "x:text" work for every story.
import { at, brandBar, ctaHtml, esc, fit, plain, rgba, round, SAFE, scriptOf, W, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";

const INK = "#1D1D1F";
const PAPER = "#F7EFE2";
const GREY = "#7A6F62";
const RED = "#C0392B";
const GY = 1390; // ground line

type Shot = { svg: string; js: (sel: string, s: TimedScene) => string; textTop?: number; cardText?: boolean };
type Opt = { s?: number; pose?: Pose; face?: Face; cls?: string; flip?: boolean; color?: string };
type Pose = "stand" | "pray" | "up" | "rush" | "phone" | "sit" | "wave" | "hush" | "fist" | "eat" | "shock" | "help" | "stick" | "read";
type Face = "none" | "smile" | "frown" | "o" | "angry" | "sleep" | "calm";

const r = round;

// ---------------------------------------------------------------- drawing kit
/** Stickman standing on (x, y). Parts carry classes so a shot can move them (.arms, .head, .body). */
function man(x: number, y: number, o: Opt = {}): string {
  const s = o.s ?? 1;
  const c = o.color ?? INK;
  const pose = o.pose ?? "stand";
  const head = 36 * s;
  const sit = pose === "sit";
  const leg = sit ? 0 : 100 * s;
  const body = 125 * s;
  const hip = y - leg - (sit ? 20 * s : 0);
  const neck = hip - body;
  const hc = neck - head; // head center
  const sh = neck + 22 * s; // shoulders
  const f = o.flip ? -1 : 1;
  const X = (dx: number) => r(x + dx * s * f);
  const Y = (dy: number) => r(sh + dy * s);
  let arms = "";
  switch (pose) {
    case "pray": arms = `M${x} ${r(sh)} L${X(-42)} ${Y(55)} L${X(-30)} ${Y(-8)} M${x} ${r(sh)} L${X(42)} ${Y(55)} L${X(30)} ${Y(-8)}`; break;
    case "up": arms = `M${x} ${r(sh)} L${X(-62)} ${Y(-78)} M${x} ${r(sh)} L${X(62)} ${Y(-78)}`; break;
    case "rush": arms = `M${x} ${r(sh)} L${X(66)} ${Y(28)} M${x} ${r(sh)} L${X(-58)} ${Y(48)}`; break;
    case "phone": arms = `M${x} ${r(sh)} L${X(34)} ${Y(52)} L${X(22)} ${Y(-4)} M${x} ${r(sh)} L${X(-36)} ${Y(78)}`; break;
    case "wave": arms = `M${x} ${r(sh)} L${X(55)} ${Y(-40)} L${X(70)} ${Y(-95)} M${x} ${r(sh)} L${X(-36)} ${Y(78)}`; break;
    case "hush": arms = `M${x} ${r(sh)} L${X(30)} ${Y(40)} L${X(4)} ${r(hc + head * 0.55)} M${x} ${r(sh)} L${X(-36)} ${Y(78)}`; break;
    case "fist": arms = `M${x} ${r(sh)} L${X(50)} ${Y(-30)} L${X(56)} ${Y(-92)} M${x} ${r(sh)} L${X(-36)} ${Y(78)}`; break;
    case "eat": arms = `M${x} ${r(sh)} L${X(40)} ${Y(50)} L${X(18)} ${r(hc + head * 0.7)} M${x} ${r(sh)} L${X(50)} ${Y(60)}`; break;
    case "shock": arms = `M${x} ${r(sh)} L${X(-60)} ${Y(-20)} M${x} ${r(sh)} L${X(60)} ${Y(-20)}`; break;
    case "help": arms = `M${x} ${r(sh)} L${X(70)} ${Y(30)} M${x} ${r(sh)} L${X(68)} ${Y(55)}`; break;
    case "stick": arms = `M${x} ${r(sh)} L${X(40)} ${Y(70)} M${x} ${r(sh)} L${X(-30)} ${Y(78)}`; break;
    case "read": arms = `M${x} ${r(sh)} L${X(40)} ${Y(60)} L${X(60)} ${Y(30)} M${x} ${r(sh)} L${X(-30)} ${Y(60)} L${X(-50)} ${Y(30)}`; break;
    case "sit": arms = `M${x} ${r(sh)} L${X(-48)} ${Y(70)} M${x} ${r(sh)} L${X(48)} ${Y(70)}`; break;
    default: arms = `M${x} ${r(sh)} L${X(-36)} ${Y(80)} M${x} ${r(sh)} L${X(36)} ${Y(80)}`;
  }
  const legs = sit
    ? `M${x} ${r(hip)} L${X(-60)} ${r(hip + 8 * s)} L${X(-80)} ${r(y)} M${x} ${r(hip)} L${X(60)} ${r(hip + 8 * s)} L${X(80)} ${r(y)}`
    : pose === "rush"
      ? `M${x} ${r(hip)} L${X(-50)} ${r(y)} M${x} ${r(hip)} L${X(30)} ${r(hip + 50 * s)} L${X(52)} ${r(y - 10 * s)}`
      : `M${x} ${r(hip)} L${X(-30)} ${r(y)} M${x} ${r(hip)} L${X(30)} ${r(y)}`;
  const extra =
    pose === "phone" ? `<rect x="${X(f > 0 ? 10 : -32)}" y="${Y(-36)}" width="${r(22 * s)}" height="${r(38 * s)}" rx="${r(4 * s)}" fill="${c}" stroke="none"/>`
    : pose === "stick" ? `<path d="M${X(40)} ${Y(70)} L${X(52)} ${r(y)}" stroke="#8A5A2B"/>`
    : pose === "read" ? `<path d="M${X(-50)} ${Y(30)} L${x} ${Y(45)} L${X(60)} ${Y(30)} L${X(60)} ${Y(-10)} L${x} ${Y(5)} L${X(-50)} ${Y(-10)} Z" fill="#fff"/>`
    : "";
  const face = faceSvg(x, hc, head, o.face ?? "none", s, f);
  return `<g class="${o.cls ?? "man"}" fill="none" stroke="${c}" stroke-width="${r(7.5 * s)}" stroke-linecap="round" stroke-linejoin="round" filter="url(#wob)">
<g class="body"><path d="M${x} ${r(neck)} L${x} ${r(hip)} ${legs}"/></g>
<g class="arms"><path d="${arms}"/>${extra}</g>
<g class="head"><circle cx="${x}" cy="${r(hc)}" r="${r(head)}" fill="${PAPER}"/>${face}</g></g>`;
}

function faceSvg(x: number, y: number, R: number, face: Face, s: number, f: number): string {
  if (face === "none") return "";
  const ex = 12 * s, ey = y - 6 * s;
  const eye = (dx: number, fill = "#1D1D1F", rr = 4.2) => `<circle cx="${r(x + dx * f)}" cy="${r(ey)}" r="${r(rr * s)}" fill="${fill}" stroke="none"/>`;
  const sleepEyes = `<path d="M${r(x - ex - 7 * s)} ${r(ey)} q ${r(7 * s)} ${r(6 * s)} ${r(14 * s)} 0 M${r(x + ex - 7 * s)} ${r(ey)} q ${r(7 * s)} ${r(6 * s)} ${r(14 * s)} 0" stroke-width="${r(4 * s)}"/>`;
  const eyes = face === "sleep" || face === "calm" ? sleepEyes : face === "angry" ? eye(-ex, RED, 6) + eye(ex, RED, 6) : eye(-ex) + eye(ex);
  const my = y + 14 * s;
  const mouth =
    face === "smile" || face === "calm" ? `<path d="M${r(x - 12 * s)} ${r(my - 3 * s)} q ${r(12 * s)} ${r(12 * s)} ${r(24 * s)} 0" stroke-width="${r(4 * s)}"/>`
    : face === "frown" || face === "angry" ? `<path d="M${r(x - 12 * s)} ${r(my + 6 * s)} q ${r(12 * s)} ${r(-11 * s)} ${r(24 * s)} 0" stroke-width="${r(4 * s)}"/>`
    : face === "o" ? `<circle cx="${x}" cy="${r(my + 2 * s)}" r="${r(6 * s)}" stroke-width="${r(3.5 * s)}"/>`
    : "";
  const brows = face === "angry" ? `<path d="M${r(x - ex - 9 * s)} ${r(ey - 14 * s)} L${r(x - ex + 8 * s)} ${r(ey - 7 * s)} M${r(x + ex + 9 * s)} ${r(ey - 14 * s)} L${r(x + ex - 8 * s)} ${r(ey - 7 * s)}" stroke-width="${r(4 * s)}"/>` : "";
  return `<g class="face">${eyes}${mouth}${brows}</g>`;
}

/** Shaitan: a dark scribble with two red eyes. */
function blob(x: number, y: number, s = 1, cls = "blob", op = 1): string {
  let d = `M${x} ${y}`;
  for (let i = 0; i < 28; i++) {
    const rr = (26 + ((i * 37) % 22)) * s;
    const t = i * 0.9;
    d += ` L${r(x + Math.cos(t) * rr)} ${r(y + Math.sin(t) * rr * 0.8)}`;
  }
  return `<g class="${cls}" opacity="${op}"><g filter="url(#wob)"><path d="${d}" fill="none" stroke="#2A2A2A" stroke-width="${r(5 * s)}" stroke-linejoin="round"/></g>
<circle cx="${r(x - 10 * s)}" cy="${r(y - 6 * s)}" r="${r(5 * s)}" fill="${RED}"/><circle cx="${r(x + 10 * s)}" cy="${r(y - 6 * s)}" r="${r(5 * s)}" fill="${RED}"/></g>`;
}

function ground(y = GY, x0 = 30, x1 = 1050): string {
  return `<path d="M${x0} ${y} Q ${r((x0 + x1) / 4)} ${y + 8} ${r((x0 + x1) / 2)} ${y - 2} T ${x1} ${y + 4}" stroke="${INK}" stroke-width="7" fill="none" stroke-linecap="round" filter="url(#wob)"/>`;
}
function door(x: number, y = GY, open = false, cls = "door"): string {
  return `<g class="${cls}" fill="none" stroke="${INK}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" filter="url(#wob)">
<path d="M${x - 95} ${y} L${x - 95} ${y - 350} L${x + 95} ${y - 350} L${x + 95} ${y}"/>
${open ? `<path d="M${x - 95} ${y} L${x - 155} ${y + 25} L${x - 155} ${y - 320} L${x - 95} ${y - 350}" fill="${PAPER}"/>` : `<circle cx="${x + 62}" cy="${y - 170}" r="7" fill="${INK}"/>`}</g>`;
}
const divider = (y0 = 700, y1 = GY + 60) => `<path d="M540 ${y0} L540 ${y1}" stroke="${INK}" stroke-width="5" stroke-dasharray="4 22" stroke-linecap="round" opacity=".5"/>`;

/** Glowing shield: n of `of` arcs around (x, y); arc k has class arc{k}. */
function shield(x: number, y: number, n: number, rad = 190, of = 3, ry = 1): string {
  let out = `<ellipse class="halo" cx="${x}" cy="${y}" rx="${rad + 30}" ry="${r((rad + 30) * ry)}" fill="#E3A82B" opacity="${r(0.07 * n)}"/>`;
  for (let k = 0; k < n; k++) {
    const a0 = 200 + (k * 360) / of + 6;
    const a1 = 200 + ((k + 1) * 360) / of - 6;
    const p = (deg: number) => [r(x + rad * Math.cos((deg * Math.PI) / 180)), r(y + rad * ry * Math.sin((deg * Math.PI) / 180))];
    const [x1, y1] = p(a0);
    const [x2, y2] = p(a1);
    out += `<path class="arc arc${k + 1}" d="M${x1} ${y1} A${rad} ${r(rad * ry)} 0 0 1 ${x2} ${y2}" stroke="#E3A82B" stroke-width="15" fill="none" stroke-linecap="round" filter="url(#glow)" pathLength="1" stroke-dasharray="1"/>`;
  }
  return out;
}
/** Draw-in for arc k (the newest). */
const arcIn = (sel: string, k: number, t: string) => `tl.fromTo("${sel} .arc${k}",{attr:{"stroke-dashoffset":1}},{attr:{"stroke-dashoffset":0},duration:.7,ease:"power2.out"},${t}); tl.fromTo("${sel} .halo",{scale:.85,transformOrigin:"50% 50%"},{scale:1,duration:.7,ease:"back.out(2)"},${t});`;

/** Vertical gauge (anger meter) at x; level 0..10; returns svg with .fill rect scaled by GSAP. */
function gauge(x: number, y: number, level: number, color = RED): string {
  const h = 520;
  return `<g class="gauge"><rect x="${x - 38}" y="${y - h}" width="76" height="${h}" rx="38" fill="#fff" stroke="${INK}" stroke-width="7" filter="url(#wob)"/>
<rect class="gfill" data-l="${level / 10}" x="${x - 26}" y="${y - h + 12}" width="52" height="${h - 24}" rx="26" fill="${color}"/>
<circle cx="${x}" cy="${y + 40}" r="44" fill="${color}" class="gbulb" stroke="${INK}" stroke-width="7"/>
${[2, 4, 6, 8].map((k) => `<path d="M${x + 40} ${r(y - 12 - ((h - 24) * k) / 10)} h22" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`).join("")}</g>`;
}
const gaugeTo = (sel: string, level: number, t: string, color?: string) =>
  `tl.to("${sel} .gfill",{scaleY:${level / 10},transformOrigin:"50% 100%",duration:.9,ease:"power2.inOut"},${t});` + (color ? `tl.to("${sel} .gfill, ${sel} .gbulb",{fill:"${color}",duration:.6},${t});` : "");

function spark(x: number, y: number, s = 1, cls = "spark"): string {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const rr = (i % 2 ? 14 : 34) * s;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    return `${r(x + Math.cos(a) * rr)},${r(y + Math.sin(a) * rr)}`;
  }).join(" ");
  return `<polygon class="${cls}" points="${pts}" fill="#F08A24" stroke="#C0392B" stroke-width="4" style="transform-origin:${x}px ${y}px"/>`;
}
function steam(x: number, y: number, cls = "steam"): string {
  return `<g class="${cls}" fill="none" stroke="${GREY}" stroke-width="6" stroke-linecap="round" filter="url(#wob)">
<path d="M${x - 40} ${y} q -20 -30 0 -60 q 20 -30 0 -60"/><path d="M${x} ${y - 10} q -20 -30 0 -60 q 20 -30 0 -60"/><path d="M${x + 40} ${y} q -20 -30 0 -60 q 20 -30 0 -60"/></g>`;
}
function car(x: number, y: number, s = 1, cls = "car", headFace: Face = "none", withMan = true): string {
  const X = (d: number) => r(x + d * s);
  const Y = (d: number) => r(y + d * s);
  return `<g class="${cls}"><g fill="${PAPER}" stroke="${INK}" stroke-width="${r(7 * s)}" stroke-linejoin="round" filter="url(#wob)">
<path d="M${X(-170)} ${Y(-40)} L${X(-150)} ${Y(-110)} L${X(-80)} ${Y(-115)} L${X(-40)} ${Y(-180)} L${X(90)} ${Y(-180)} L${X(140)} ${Y(-115)} L${X(180)} ${Y(-105)} L${X(185)} ${Y(-40)} Z"/>
<path d="M${X(-25)} ${Y(-170)} L${X(-60)} ${Y(-118)} L${X(120)} ${Y(-118)} L${X(82)} ${Y(-170)} Z" fill="#fff"/>
<circle cx="${X(-100)}" cy="${Y(-35)}" r="${r(36 * s)}"/><circle cx="${X(110)}" cy="${Y(-35)}" r="${r(36 * s)}"/></g>
${withMan ? `<g fill="none" stroke="${INK}" stroke-width="${r(7 * s)}"><circle cx="${X(30)}" cy="${Y(-142)}" r="${r(22 * s)}" fill="${PAPER}"/>${faceSvg(x + 30 * s, y - 142 * s, 22 * s, headFace, s * 0.7, 1)}</g>` : ""}</g>`;
}
function bubble(x: number, y: number, w: number, h: number, cls = "bub"): string {
  return `<g class="${cls}"><path d="M${x - w / 2} ${y - h} h${w} v${h} h${-w / 2 + 40} l-40 50 l-10 -50 h${-w / 2 + 50} Z" fill="#fff" stroke="${INK}" stroke-width="6" stroke-linejoin="round" filter="url(#wob)"/></g>`;
}
function bed(x: number, y: number, cls = "bed"): string {
  return `<g class="${cls}" fill="${PAPER}" stroke="${INK}" stroke-width="7" stroke-linejoin="round" filter="url(#wob)">
<path d="M${x - 260} ${y} L${x - 260} ${y - 230} M${x + 260} ${y} L${x + 260} ${y - 140}"/>
<rect x="${x - 260}" y="${y - 120}" width="520" height="60" rx="10"/><rect x="${x - 240}" y="${y - 168}" width="120" height="48" rx="22" fill="#fff"/></g>`;
}
/** Person lying in bed (head on the pillow). */
function lying(x: number, y: number, face: Face, cls = "lie"): string {
  return `<g class="${cls}" fill="none" stroke="${INK}" stroke-width="7.5" stroke-linecap="round" filter="url(#wob)">
<path d="M${x - 140} ${y - 150} L${x + 200} ${y - 150}"/><path d="M${x - 140} ${y - 150} q 170 -50 340 0" fill="#E8DCC6"/>
<circle cx="${x - 180}" cy="${y - 175}" r="34" fill="${PAPER}"/>${faceSvg(x - 180, y - 175, 34, face, 1, 1)}</g>`;
}
function clock(x: number, y: number, label: string, cls = "clock"): string {
  return `<g class="${cls}"><rect x="${x - 90}" y="${y - 50}" width="180" height="100" rx="18" fill="${INK}"/>
<text x="${x}" y="${y + 22}" font-family="Inter,Arial" font-weight="800" font-size="58" fill="#FF5A4E" text-anchor="middle">${esc(label)}</text></g>`;
}
function windowFrame(x: number, y: number, night: boolean, cls = "win"): string {
  return `<g class="${cls}"><rect x="${x - 110}" y="${y - 110}" width="220" height="220" rx="10" fill="${night ? "#2B3550" : "#BFE3F5"}" stroke="${INK}" stroke-width="7" filter="url(#wob)"/>
${night ? `<circle cx="${x + 30}" cy="${y - 30}" r="34" fill="#F6E7A8"/><circle cx="${x + 46}" cy="${y - 42}" r="30" fill="#2B3550"/>` : `<circle class="sun" cx="${x}" cy="${y + 10}" r="44" fill="#FFC94A"/>`}
<path d="M${x} ${y - 110} V${y + 110} M${x - 110} ${y} H${x + 110}" stroke="${INK}" stroke-width="6"/></g>`;
}
function worry(x: number, y: number, label: string, s = 1, cls = "worry"): string {
  return `<g class="${cls}">${blob(x, y, s, "wb")}<text x="${x}" y="${r(y + 62 * s)}" font-family="Lateef Urdu,Lateef" font-weight="700" font-size="${r(46 * s)}" fill="${INK}" text-anchor="middle" direction="rtl">${esc(label)}</text></g>`;
}
function table(x: number, y: number, cls = "table"): string {
  return `<g class="${cls}" fill="${PAPER}" stroke="${INK}" stroke-width="7" stroke-linecap="round" filter="url(#wob)">
<path d="M${x - 300} ${y} H${x + 300} M${x - 260} ${y} V${y + 170} M${x + 260} ${y} V${y + 170}"/>
<ellipse cx="${x + 40}" cy="${y - 14}" rx="120" ry="26" fill="#fff"/><path d="M${x - 30} ${y - 26} q 70 -60 140 0" fill="#E9B86A"/></g>`;
}
function desk(x: number, y: number, cls = "desk"): string {
  return `<g class="${cls}" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round" filter="url(#wob)"><path d="M${x - 300} ${y} H${x + 300} M${x - 260} ${y} V${y + 170} M${x + 260} ${y} V${y + 170}"/></g>`;
}
function samosas(x: number, y: number, cls = "samosa"): string {
  const tri = (dx: number) => `<path d="M${x + dx - 34} ${y} L${x + dx} ${y - 60} L${x + dx + 34} ${y} Z" fill="#E9B86A"/>`;
  return `<g class="${cls}" stroke="${INK}" stroke-width="6" stroke-linejoin="round" filter="url(#wob)"><ellipse cx="${x}" cy="${y + 6}" rx="120" ry="24" fill="#fff"/>${tri(-50)}${tri(0)}${tri(50)}</g>`;
}
function laptop(x: number, y: number, cls = "laptop"): string {
  return `<g class="${cls}" stroke="${INK}" stroke-width="7" stroke-linejoin="round" filter="url(#wob)">
<path d="M${x - 300} ${y} H${x + 300}" /><rect x="${x - 120}" y="${y - 160}" width="240" height="150" rx="10" fill="#fff"/><rect class="screen" x="${x - 104}" y="${y - 146}" width="208" height="122" fill="#9FD3F2"/>
<path d="M${x - 150} ${y - 10} H${x + 150}"/></g>`;
}
function bulb(x: number, y: number, cls = "bulb"): string {
  return `<g class="${cls}"><path d="M${x} ${y - 140} V${y - 60}" stroke="${INK}" stroke-width="5"/><circle class="glass" cx="${x}" cy="${y - 30}" r="34" fill="#FFE27A" stroke="${INK}" stroke-width="6"/><circle class="glow" cx="${x}" cy="${y - 30}" r="90" fill="#FFE27A" opacity=".35"/></g>`;
}
function crack(x: number, y: number): string {
  return `<path class="crack" d="M${x} ${y} l12 18 l-10 10 l16 14 M${x + 12} ${y + 18} l14 -8" stroke="#fff" stroke-width="3" fill="none"/>`;
}
function hospitalBed(x: number, y: number, cls = "hbed"): string {
  return `<g class="${cls}" fill="${PAPER}" stroke="${INK}" stroke-width="7" stroke-linecap="round" filter="url(#wob)">
<path d="M${x - 200} ${y} V${y - 120} M${x + 200} ${y} V${y - 120} M${x - 200} ${y - 80} H${x + 200}"/><path d="M${x - 200} ${y - 120} V${y - 220}"/>
<path d="M${x + 260} ${y} V${y - 330} M${x + 230} ${y - 330} h60 M${x + 260} ${y - 330} q 0 60 -60 110" fill="none"/>
<rect x="${x + 240}" y="${y - 320}" width="40" height="60" rx="10" fill="#D8ECF6"/>
<circle cx="${x - 150}" cy="${y - 130}" r="32" fill="${PAPER}"/>${faceSvg(x - 150, y - 130, 32, "frown", 0.9, 1)}<path d="M${x - 115} ${y - 105} q 150 -40 300 0" fill="#E8DCC6"/></g>`;
}
function checklist(x: number, y: number, n: number, cls = "list"): string {
  const rows = Array.from({ length: n }, (_, i) => `<g class="row row${i + 1}"><rect x="${x - 150}" y="${y + i * 80}" width="46" height="46" rx="8" fill="#fff" stroke="${INK}" stroke-width="6"/>
<path class="tick tick${i + 1}" d="M${x - 140} ${y + i * 80 + 22} l12 14 l24 -30" stroke="#1F7A57" stroke-width="9" fill="none" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/>
<path d="M${x - 80} ${y + i * 80 + 24} h${200 - i * 30}" stroke="${INK}" stroke-width="7" stroke-linecap="round"/></g>`).join("");
  return `<g class="${cls}" filter="url(#wob)"><rect x="${x - 190}" y="${y - 50}" width="400" height="${n * 80 + 70}" rx="16" fill="#fff" stroke="${INK}" stroke-width="7"/>${rows}</g>`;
}
function zzz(x: number, y: number, cls = "zzz"): string {
  return `<g class="${cls}" font-family="Inter,Arial" font-weight="800" fill="${GREY}"><text x="${x}" y="${y}" font-size="44">z</text><text x="${x + 34}" y="${y - 40}" font-size="56">z</text><text x="${x + 76}" y="${y - 90}" font-size="70">Z</text></g>`;
}
function dots(x: number, y: number, n: number, of: number, cls = "dots"): string {
  return `<g class="${cls}">${Array.from({ length: of }, (_, i) => `<circle class="dot dot${i + 1}" cx="${x + (i - (of - 1) / 2) * 70}" cy="${y}" r="22" fill="${i < n ? "#1F7A57" : "#fff"}" stroke="#1F7A57" stroke-width="6"/>`).join("")}</g>`;
}

// ---------------------------------------------------------------- animation helpers
const T = (s: TimedScene, n: number) => at(s, n);
const bob = (sel: string, s: TimedScene, amp = 8, dur = 0.5) => `tl.fromTo("${sel}",{y:0},{y:-${amp},duration:${dur},ease:"sine.inOut",yoyo:true,repeat:${Math.max(1, Math.floor(s.dur / dur) - 1)}},${T(s, 0)});`;
const wiggle = (sel: string, s: TimedScene) => `tl.fromTo("${sel}",{rotation:-8,transformOrigin:"50% 50%"},{rotation:8,duration:.22,ease:"sine.inOut",yoyo:true,repeat:${Math.max(1, Math.floor(s.dur / 0.22) - 1)}},${T(s, 0)});`;
const pop = (sel: string, t: string, from = 0.3) => `tl.fromTo("${sel}",{scale:${from},opacity:0,transformOrigin:"50% 50%"},{scale:1,opacity:1,duration:.45,ease:"back.out(2.2)"},${t});`;
const fadeIn = (sel: string, t: string, d = 0.4) => `tl.fromTo("${sel}",{opacity:0},{opacity:1,duration:${d}},${t});`;
const moveX = (sel: string, from: number, to: number, t: string, d: number, ease = "power1.inOut") => `tl.fromTo("${sel}",{x:${from}},{x:${to},duration:${d},ease:"${ease}"},${t});`;

// ---------------------------------------------------------------- shots
type ShotFn = (s: TimedScene) => Shot;
const nothing = () => "";

const generic: Record<string, ShotFn> = {
  // white card with the headline lines (Arabic dua / ayah / Urdu promise) and a small stickman below
  card: () => ({
    cardText: true,
    svg: `${shield(540, GY - 250, 3, 210)}${man(540, GY, { s: 1.3, pose: "up", face: "smile", cls: "man m1" })}`,
    js: (sel, s) => `${pop(`${sel} .m1`, T(s, 0.3), 0.6)}${[1, 2, 3].map((k) => `tl.fromTo("${sel} .arc${k}",{attr:{"stroke-dashoffset":1}},{attr:{"stroke-dashoffset":0},duration:.5},${T(s, 0.4 + k * 0.25)});`).join("")}`,
  }),
  // reference: headline = who said it, subtext = what, bullets[0] = book; a man reading
  ref: () => ({
    cardText: true,
    svg: `${man(540, GY, { s: 1.45, pose: "read", face: "calm", cls: "man m1" })}`,
    js: (sel, s) => `${pop(`${sel} .m1`, T(s, 0.3), 0.6)}`,
  }),
  text: () => ({ cardText: true, svg: "", js: nothing }),
};

const SHOTS: Record<string, Record<string, ShotFn>> = {
  // ===================== 1. Do raaste: leaving home (split-screen) — al-Kafi 2, ch 50, h 2
  raaste: {
    hook: () => ({
      svg: `${divider()}${ground()}${door(270)}${door(810)}${man(220, GY, { s: 1.35, face: "none", cls: "man L" })}${man(860, GY, { s: 1.35, cls: "man R" })}`,
      js: (sel, s) => `${pop(`${sel} .door`, T(s, 0.1), 0.8)}${pop(`${sel} .L`, T(s, 0.4))}${pop(`${sel} .R`, T(s, 0.6))}`,
    }),
    rush: () => ({
      svg: `${divider()}${ground()}${door(270, GY, true)}${door(810, GY, true)}${man(300, GY, { s: 1.35, pose: "rush", face: "o", cls: "man L" })}${blob(130, 960, 1.6, "blob B")}${man(810, GY, { s: 1.35, pose: "pray", face: "calm", cls: "man R" })}`,
      js: (sel, s) => `${moveX(`${sel} .L`, -60, 110, T(s, 0), Math.min(1.6, s.dur), "power2.in")}${moveX(`${sel} .B`, -80, 120, T(s, 0.3), Math.min(1.8, s.dur))}${wiggle(`${sel} .B`, s)}`,
    }),
    dua1: () => duaShot(1),
    dua2: () => duaShot(2),
    dua3: () => duaShot(3),
  },
  // ===================== 2. Pressure cooker: anger — al-Kafi 2, ch 121, h 12 + A'raf 7:200
  gussa: {
    hook: () => ({
      svg: `${ground()}${car(380, GY, 1.25, "car me", "frown")}${car(-60, GY, 0.9, "car back", "none")}${gauge(930, GY - 120, 2)}
<g class="honk"><text x="170" y="${GY - 300}" font-family="Lateef Urdu,Lateef" font-weight="700" font-size="74" fill="${RED}" text-anchor="middle">پیں پیں!</text></g>`,
      js: (sel, s) => `${pop(`${sel} .honk`, T(s, 0.4))}tl.fromTo("${sel} .honk",{x:-6},{x:6,duration:.08,yoyo:true,repeat:9},${T(s, 0.8)});${gaugeTo(sel, 4, T(s, 1.2))}`,
    }),
    spark: () => ({
      svg: `${ground()}${man(430, GY, { s: 1.5, face: "frown", cls: "man m1" })}${spark(430, GY - 270, 1.1, "spark sp")}${gauge(900, GY - 120, 4)}`,
      js: (sel, s) => `${pop(`${sel} .sp`, T(s, 0.3))}tl.to("${sel} .sp",{scale:1.35,duration:.35,yoyo:true,repeat:${Math.max(1, Math.floor(s.dur / 0.35) - 1)},ease:"sine.inOut"},${T(s, 0.8)});${gaugeTo(sel, 7, T(s, 0.6))}`,
    }),
    boil: () => ({
      svg: `${ground()}${man(430, GY, { s: 1.5, pose: "fist", face: "angry", cls: "man m1" })}${spark(430, GY - 270, 1.4, "spark sp")}${steam(430, GY - 520)}
<path class="veins" d="M405 ${GY - 470} l-10 -12 l8 -10 M455 ${GY - 470} l10 -12 l-8 -10" stroke="${RED}" stroke-width="5" fill="none"/>${gauge(900, GY - 120, 7)}`,
      js: (sel, s) => `tl.fromTo("${sel} .m1",{x:-5},{x:5,duration:.06,yoyo:true,repeat:${Math.floor(s.dur / 0.06) - 1}},${T(s, 0)});${fadeIn(`${sel} .steam`, T(s, 0.3))}tl.fromTo("${sel} .steam",{y:0},{y:-40,duration:.8,repeat:${Math.floor(s.dur / 0.8)}},${T(s, 0.3)});${gaugeTo(sel, 10, T(s, 0.3))}`,
    }),
    sit: () => ({
      svg: `${ground()}${man(430, GY, { s: 1.5, pose: "sit", face: "frown", cls: "man m1" })}${spark(430, GY - 150, 1.0, "spark sp")}${gauge(900, GY - 120, 10)}`,
      js: (sel, s) => `tl.fromTo("${sel} .m1",{y:-100,opacity:.4},{y:0,opacity:1,duration:.6,ease:"power2.out"},${T(s, 0.2)});tl.to("${sel} .sp",{scale:.7,transformOrigin:"50% 50%",duration:.8},${T(s, 0.8)});${gaugeTo(sel, 5, T(s, 0.8), "#E07B2E")}`,
    }),
    audhu: () => ({
      svg: `${ground()}${man(430, GY, { s: 1.5, pose: "sit", face: "calm", cls: "man m1" })}${spark(430, GY - 150, 0.8, "spark sp")}${gauge(900, GY - 120, 5, "#E07B2E")}`,
      js: (sel, s) => `tl.to("${sel} .sp",{scale:0,opacity:0,transformOrigin:"50% 50%",duration:.9},${T(s, 1.2)});${gaugeTo(sel, 1, T(s, 1.0), "#2E9E6A")}`,
    }),
    calm: () => ({
      svg: `${ground()}${car(-40, GY, 0.9, "car back", "none")}${man(560, GY, { s: 1.5, pose: "wave", face: "smile", cls: "man m1" })}${gauge(900, GY - 120, 1, "#2E9E6A")}`,
      js: (sel, s) => `tl.fromTo("${sel} .m1 .arms",{rotation:-6,transformOrigin:"540px ${GY - 300}px"},{rotation:6,duration:.3,yoyo:true,repeat:${Math.floor(s.dur / 0.3) - 1}},${T(s, 0)});`,
    }),
  },
  // ===================== 3. Raat ka pehredar: bedtime fear — Man La Yahzuruh al-Faqih, ch 64, h 2
  neend: {
    hook: () => ({
      svg: `${windowFrame(820, 830, true)}${clock(260, 820, "2:00")}${ground()}${bed(540, GY)}${lying(560, GY, "o")}`,
      js: (sel, s) => `tl.fromTo("${sel} .clock",{opacity:1},{opacity:.4,duration:.5,yoyo:true,repeat:${Math.floor(s.dur / 0.5) - 1}},${T(s, 0)});`,
    }),
    shadows: () => ({
      svg: `${windowFrame(820, 830, true)}${ground()}${bed(540, GY)}${lying(560, GY, "frown")}${worry(180, 960, "کل کیا ہوگا؟", 1.5, "worry w1")}${worry(900, 1110, "پیسے؟", 1.3, "worry w2")}${worry(520, 880, "ڈر", 1.6, "worry w3")}`,
      js: (sel, s) => `${pop(`${sel} .w1`, T(s, 0.2))}${pop(`${sel} .w2`, T(s, 0.8))}${pop(`${sel} .w3`, T(s, 1.4))}${wiggle(`${sel} .wb`, s)}`,
    }),
    edge: () => ({
      svg: `${windowFrame(820, 830, true)}${ground()}${bed(540, GY)}${lying(560, GY, "frown")}${worry(200, 1000, "کل کیا ہوگا؟", 1.8, "worry w1")}${worry(880, 1030, "پیسے؟", 1.7, "worry w2")}${worry(560, 880, "ڈر", 1.9, "worry w3")}`,
      js: (sel, s) => `tl.fromTo("${sel} .worry",{scale:.85,transformOrigin:"50% 50%"},{scale:1.05,duration:1.2,ease:"sine.inOut",yoyo:true,repeat:${Math.max(1, Math.floor(s.dur / 1.2))}},${T(s, 0)});${wiggle(`${sel} .wb`, s)}`,
    }),
    kursi: () => ringShot(1),
    falaq: () => ringShot(2),
    naas: () => ringShot(3),
    morning: () => ({
      svg: `${windowFrame(820, 830, false)}${ground()}${bed(400, GY)}${man(780, GY, { s: 1.4, pose: "up", face: "smile", cls: "man m1" })}`,
      js: (sel, s) => `tl.fromTo("${sel} .sun",{y:60},{y:0,duration:1.2,ease:"power2.out"},${T(s, 0)});${pop(`${sel} .m1`, T(s, 0.4), 0.7)}`,
    }),
  },
  // ===================== 4. Kal pakka: InshaAllah — Kahf 18:23-24
  kal: {
    hook: () => ({
      svg: `${ground()}${man(540, GY, { s: 1.6, pose: "fist", face: "smile", cls: "man m1" })}`,
      js: (sel, s) => `tl.fromTo("${sel} .m1",{y:0},{y:-24,duration:.25,yoyo:true,repeat:${Math.floor(s.dur / 0.25) - 1}},${T(s, 0.2)});`,
    }),
    alarm: () => ({
      svg: `${ground()}${bed(540, GY)}${lying(560, GY, "sleep")}${clock(860, 1000, "5:00", "clock al")}${zzz(330, 980)}
<g class="snooze"><rect x="740" y="1090" width="240" height="70" rx="35" fill="${INK}"/><text x="860" y="1138" font-family="Inter,Arial" font-weight="800" font-size="36" fill="#fff" text-anchor="middle">SNOOZE ×3</text></g>`,
      js: (sel, s) => `tl.fromTo("${sel} .al",{rotation:-6,transformOrigin:"50% 50%"},{rotation:6,duration:.07,yoyo:true,repeat:15},${T(s, 0.2)});${pop(`${sel} .snooze`, T(s, 1.4))}${fadeIn(`${sel} .zzz`, T(s, 1.8))}`,
    }),
    diet: () => ({
      svg: `${ground()}${man(360, GY, { s: 1.5, pose: "eat", face: "smile", cls: "man m1" })}${table(700, GY - 330, "table t0")}${samosas(700, GY - 345)}`,
      js: (sel, s) => `${pop(`${sel} .samosa`, T(s, 0.6))}tl.fromTo("${sel} .m1 .arms",{rotation:0,transformOrigin:"360px ${GY - 300}px"},{rotation:-10,duration:.3,yoyo:true,repeat:${Math.floor(s.dur / 0.3) - 1}},${T(s, 1.2)});`,
    }),
    kaam: () => ({
      svg: `${ground()}${desk(560, GY - 330)}${laptop(560, GY - 330)}${man(260, GY, { s: 1.4, pose: "shock", face: "o", cls: "man m1" })}${bulb(820, 860)}`,
      js: (sel, s) => `tl.to("${sel} .screen",{fill:"#1D1D1F",duration:.15},${T(s, 1.0)});tl.to("${sel} .glass",{fill:"#BBB",duration:.15},${T(s, 1.0)});tl.to("${sel} .glow",{opacity:0,duration:.15},${T(s, 1.0)});tl.fromTo("#root .scene${s.idx}-dark",{opacity:0},{opacity:.28,duration:.2},${T(s, 1.0)});`,
    }),
    plan: () => ({
      svg: `${ground()}${man(260, GY, { s: 1.4, pose: "wave", face: "smile", cls: "man m1" })}${checklist(700, 900, 3)}`,
      js: (sel, s) => [1, 2, 3].map((k) => `tl.to("${sel} .tick${k}",{attr:{"stroke-dashoffset":0},duration:.35},${T(s, 0.6 + k * 0.5)});`).join(""),
    }),
  },
  // ===================== 5. Zoom out: seeing someone in trouble — al-Kafi 2, ch 48, h 20
  shukr: {
    hook: () => ({
      svg: `<g class="world">${ground()}${man(300, GY, { s: 1.3, pose: "phone", face: "frown", cls: "man m1" })}${crack(318, GY - 380)}${hospitalBed(760, GY)}</g>`,
      js: (sel, s) => `tl.set("${sel} .world",{scale:2,x:-60,y:-1200,svgOrigin:"0 0"},${T(s, 0)});`,
    }),
    zoom: () => ({
      svg: `<g class="world">${ground()}${man(300, GY, { s: 1.3, pose: "phone", face: "o", cls: "man m1" })}${crack(318, GY - 380)}${hospitalBed(760, GY)}</g>`,
      js: (sel, s) => `tl.fromTo("${sel} .world",{scale:2,x:-60,y:-1200,svgOrigin:"0 0"},{scale:1,x:0,y:0,duration:${Math.min(2.2, s.dur - 0.3)},ease:"power2.inOut"},${T(s, 0.1)});`,
    }),
    quiet: () => ({
      svg: `${ground()}${man(300, GY, { s: 1.3, pose: "hush", face: "calm", cls: "man m1" })}${hospitalBed(760, GY)}`,
      js: (sel, s) => `${pop(`${sel} .m1 .arms`, T(s, 0.4), 0.8)}`,
    }),
    dua: (s) => {
      const n = Number(String(s.counter ?? "").match(/\d+/)?.[0] ?? 3);
      return {
        svg: `${ground()}${man(300, GY, { s: 1.3, pose: "hush", face: "calm", cls: "man m1" })}${hospitalBed(760, GY)}${dots(540, 900, n, 3)}`,
        js: (sel, sc) => [1, 2, 3].map((k) => `tl.fromTo("${sel} .dot${k}",{fill:"#fff"},{fill:"#1F7A57",duration:.2},${T(sc, 0.3 + (k - 1) * Math.max(0.6, (sc.dur - 0.8) / 3))});`).join(""),
      };
    },
    help: () => ({
      svg: `${ground()}${hospitalBed(760, GY)}${man(460, GY, { s: 1.3, pose: "help", face: "smile", cls: "man m1" })}`,
      js: (sel, s) => `${moveX(`${sel} .m1`, -200, 0, T(s, 0), 0.9, "power2.out")}`,
    }),
  },
  // ===================== 6. Khane ka mehmaan: Bismillah on food — al-Kafi 6, tasmiya chapter, h 5
  khana: {
    hook: () => ({
      svg: `${ground()}${table(600, GY - 300)}${man(300, GY, { s: 1.4, pose: "eat", face: "smile", cls: "man m1" })}`,
      js: (sel, s) => `tl.fromTo("${sel} .m1 .arms",{rotation:0,transformOrigin:"300px ${GY - 280}px"},{rotation:-8,duration:.3,yoyo:true,repeat:${Math.floor(s.dur / 0.3) - 1}},${T(s, 0.2)});`,
    }),
    guest: () => ({
      svg: `${ground()}${table(600, GY - 300)}${man(300, GY, { s: 1.4, pose: "eat", face: "smile", cls: "man m1" })}${blob(690, GY - 360, 1.1, "blob B")}`,
      js: (sel, s) => `tl.fromTo("${sel} .B",{x:300,y:250,opacity:0},{x:0,y:0,opacity:1,duration:1.1,ease:"power2.out"},${T(s, 0.2)});${wiggle(`${sel} .B`, s)}`,
    }),
    shareek: () => ({
      svg: `${ground()}${table(600, GY - 300)}${man(300, GY, { s: 1.4, pose: "eat", face: "smile", cls: "man m1" })}${blob(690, GY - 370, 1.5, "blob B")}`,
      js: (sel, s) => `tl.fromTo("${sel} .B",{y:0},{y:-18,duration:.25,yoyo:true,repeat:${Math.floor(s.dur / 0.25) - 1}},${T(s, 0)});`,
    }),
    yaad: () => ({
      svg: `${ground()}${table(600, GY - 300)}${man(300, GY, { s: 1.4, pose: "pray", face: "o", cls: "man m1" })}${blob(690, GY - 370, 1.5, "blob B")}${bulb(300, 830, "bulb idea")}`,
      js: (sel, s) => `${pop(`${sel} .idea`, T(s, 0.2))}${wiggle(`${sel} .B`, s)}`,
    }),
    ugal: () => ({
      svg: `${ground()}${table(600, GY - 300)}${man(300, GY, { s: 1.4, pose: "eat", face: "smile", cls: "man m1" })}${blob(690, GY - 370, 1.5, "blob B")}
<g class="bleh"><text x="780" y="${GY - 470}" font-family="Lateef Urdu,Lateef" font-weight="700" font-size="80" fill="${RED}" text-anchor="middle">اُووغ!</text></g>
<g class="crumbs" fill="#E9B86A" stroke="${INK}" stroke-width="4"><circle cx="650" cy="${GY - 340}" r="12"/><circle cx="630" cy="${GY - 320}" r="9"/><circle cx="660" cy="${GY - 315}" r="10"/></g>`,
      js: (sel, s) => `${pop(`${sel} .bleh`, T(s, 0.2))}tl.fromTo("${sel} .crumbs",{x:40,y:-30,opacity:0},{x:0,y:20,opacity:1,duration:.4},${T(s, 0.3)});tl.to("${sel} .B",{x:520,y:120,rotation:180,duration:1.1,ease:"power2.in"},${T(s, 1.0)});`,
    }),
  },
};

/** Split-screen dua beat for "Do raaste": left man on his phone with Shaitan above; right man gets arc n. */
function duaShot(n: number): Shot {
  return {
    svg: `${divider()}${ground()}${man(300, GY, { s: 1.35, pose: "phone", face: "none", cls: "man L" })}${blob(150, 930 - n * 10, 1.6 + n * 0.15, "blob B")}
${man(810, GY, { s: 1.35, pose: n === 3 ? "up" : "pray", face: "calm", cls: "man R" })}${shield(810, GY - 250, n, 205)}${n === 3 ? blob(1000, GY - 60, 1, "blob F", 0.65) : ""}`,
    js: (sel, s) => `${arcIn(sel, n, T(s, 0.5))}${wiggle(`${sel} .B`, s)}${n === 3 ? `tl.fromTo("${sel} .F",{x:-80,opacity:.8},{x:140,opacity:0,duration:1.2,ease:"power2.in"},${T(s, 1.4)});` : ""}`,
  };
}
/** Bedtime ring: arc n closes round the bed and the worries step back. */
function ringShot(n: number): Shot {
  const W2 = [
    [200, 1060, "کل کیا ہوگا؟"],
    [880, 1110, "پیسے؟"],
    [540, 960, "ڈر"],
  ] as const;
  const push = [0, 1.3, 2.2, 4][n];
  const worries = n < 3 ? W2.map(([x, y, l], i) => worry(r(540 + (x - 540) * (1 + push * 0.12)), y - push * 30, l, 1.6 - push * 0.2, `worry w${i + 1}`)).join("") : "";
  return {
    svg: `${windowFrame(820, 830, true)}${ground()}${bed(540, GY)}${man(470, GY - 120, { s: 1.05, pose: "sit", face: "calm", cls: "man m1" })}${shield(540, GY - 170, n, 330, 3, 0.55)}${worries}`,
    js: (sel, s) => `${arcIn(sel, n, T(s, 0.4))}${worries ? wiggle(`${sel} .wb`, s) : ""}${n === 3 ? "" : `tl.to("${sel} .worry",{opacity:${n === 2 ? 0.45 : 0.8},duration:.8},${T(s, 0.6)});`}`,
  };
}

function shotFor(s: TimedScene): Shot {
  const key = (s.panel?.title ?? "").trim().toLowerCase();
  const [story, shot] = key.includes(":") ? key.split(":") : ["", key];
  const fn = SHOTS[story]?.[shot] ?? generic[shot] ?? generic.text;
  return fn(s);
}

// ---------------------------------------------------------------- template
export const stickStory: TemplateDef = {
  id: "stick-story",
  name: "Stick story (hand-drawn stickman)",
  description:
    "Hand-drawn stickman story on cream paper for everyday-dua reels (Azkaar stick series). scene.panel.title = \"<story>:<shot>\". Stories: raaste (leaving home, split-screen: hook, rush, dua1-3), gussa (anger gauge: hook, spark, boil, sit, audhu, calm), neend (bedtime fear: hook, shadows, edge, kursi, falaq, naas, morning), kal (InshaAllah comedy: hook, alarm, diet, kaam, plan), shukr (zoom out: hook, zoom, quiet, dua with counter \"n / 3\", help), khana (Bismillah on food: hook, guest, shareek, yaad, ugal). Any story also takes :card (headline lines in a white card, | splits lines), :ref (reference card: headline who, subtext what, bullets[0] book) and :text. headline = top line (Urdu or Arabic), subtext = green chip, bullets[0]/[1] = small labels under the drawing. The stickman is always an ordinary person, never a Prophet or Imam.",
  tags: ["islamic", "dua", "stickman", "story", "hand-drawn", "light", "explainer"],
  defaultSceneSec: 3.5,
  ctaSec: 3.2,
  fonts: { heading: "Inter", body: "Inter" },
  thumbAt: (ctx) => {
    const s = ctx.scenes[0];
    return round(s ? s.start + Math.min(s.dur - 0.2, 2) : 1);
  },
  build(ctx: Ctx) {
    const green = "#1F7A57"; // the stick series keeps its own ink-and-green look whatever the brand colours
    const sf = ctx.brand.scriptFonts;
    let arabicFamily = `"Amiri Quran","Amiri","Noto Naskh Arabic",serif`;
    let fontFace = "";
    if (sf?.arabic && /^https?:\/\//i.test(sf.arabic)) {
      const ext = sf.arabic.toLowerCase().match(/\.(ttf|otf|woff2?)(?:\?|$)/)?.[1] ?? "ttf";
      ctx.assets.push({ name: `arabic.${ext}`, src: sf.arabic });
      fontFace = `@font-face{font-family:"Brand Arabic";src:url(./assets/arabic.${ext});font-display:block;size-adjust:${Number(sf.arabicScale) || 100}%}`;
      arabicFamily = `"Brand Arabic",${arabicFamily}`;
    }
    const css = `${fontFace}
#root{background:${PAPER}}
.paper{position:absolute;inset:0;width:${W}px;height:1920px}
.scene svg.draw{position:absolute;inset:0;width:${W}px;height:1920px;overflow:visible}
.ar{font-family:${arabicFamily}!important;direction:rtl;letter-spacing:0!important}
.top{position:absolute;left:${SAFE.left - 20}px;right:${SAFE.left - 20}px;top:${SAFE.top + 30}px;display:flex;flex-direction:column;align-items:center;gap:22px;text-align:center}
.top .hd{color:${INK};font-weight:700}
.top .hd.ar{color:${green};line-height:1.7!important}
.chip{display:inline-block;padding:10px 46px 16px;border-radius:999px;background:${green};color:#fff;font-weight:700;font-size:58px}
.lbl{position:absolute;top:${GY + 30}px;font-weight:700;font-size:48px;color:${GREY};text-align:center;width:460px}
.lbl.l{left:40px}.lbl.r{right:40px}.lbl.c{left:${(W - 900) / 2}px;width:900px}
.card{position:absolute;left:${SAFE.left - 10}px;right:${SAFE.left - 10}px;top:${SAFE.top + 40}px;padding:40px 44px 46px;border-radius:34px;background:#fff;border:6px solid ${INK};
 display:flex;flex-direction:column;align-items:center;gap:18px;text-align:center;box-shadow:10px 12px 0 ${rgba(INK, 0.12)}}
.card .hd{color:${INK};font-weight:700}
.card .hd.ar{color:${green};line-height:1.75!important}
.card .sb{font-weight:700;font-size:50px;color:${rgba(INK, 0.85)}}
.card .ref{font-weight:700;font-size:38px;color:${GREY}}
#cta{background:${rgba(PAPER, 0.92)};color:${INK}}
#cta .ctext{color:${INK}}
`;
    const defs = `<defs><filter id="wob"><feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" seed="3"/><feDisplacementMap in="SourceGraphic" scale="6"/></filter>
<filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
    const paper = `<svg class="paper" viewBox="0 0 ${W} 1920"><defs><pattern id="grain" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".6" fill="#000" opacity=".05"/></pattern></defs><rect width="${W}" height="1920" fill="${PAPER}"/><rect width="${W}" height="1920" fill="url(#grain)"/></svg>`;

    const isArabic = (t: string) => scriptOf(t) === "arabic";
    const textSize = (t: string, ar: boolean, inCard: boolean) => {
      const lines = plain(t).split("|");
      const longest = Math.max(...lines.map((l) => l.trim().length));
      return ar ? fit("x".repeat(longest), inCard ? 84 : 92, 46, 16) : fit("x".repeat(longest), inCard ? 70 : 96, 50, 18);
    };
    const headHtml = (t: string, inCard: boolean) => {
      if (!t.trim()) return "";
      const ar = isArabic(t);
      const lines = plain(t).split("|").map((l) => `<div>${esc(l.trim())}</div>`).join("");
      return `<div class="hd${ar ? " ar" : ""}" style="font-size:${textSize(t, ar, inCard)}px">${lines}</div>`;
    };

    const js: string[] = [];
    const sceneHtml = (s: TimedScene): string => {
      const shot = shotFor(s);
      const sel = `#s${s.idx}`;
      const b = s.bullets ?? [];
      let text = "";
      if (shot.cardText) {
        text = `<div class="card">${headHtml(s.headline, true)}${s.subtext ? `<div class="sb">${esc(plain(s.subtext))}</div>` : ""}${b[0] ? `<div class="ref">${esc(b[0])}</div>` : ""}</div>`;
        js.push(`tl.fromTo("${sel} .card",{y:-40,opacity:0},{y:0,opacity:1,duration:.5,ease:"power3.out"},${at(s, 0.05)});`);
        js.push(`tl.fromTo("${sel} .card > *",{opacity:0,y:16},{opacity:1,y:0,duration:.4,stagger:.25},${at(s, 0.2)});`);
      } else {
        text = `<div class="top">${headHtml(s.headline, false)}${s.subtext ? `<div class="chip">${esc(plain(s.subtext))}</div>` : ""}</div>`;
        if (b[0] && b[1]) text += `<div class="lbl l">${esc(b[0])}</div><div class="lbl r">${esc(b[1])}</div>`;
        else if (b[0]) text += `<div class="lbl c">${esc(b[0])}</div>`;
        js.push(`if (document.querySelector("${sel} .top .hd")) tl.fromTo("${sel} .top .hd",{y:-30,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(s, 0.05)});`);
        js.push(`if (document.querySelector("${sel} .chip")) tl.fromTo("${sel} .chip",{scale:.4,opacity:0},{scale:1,opacity:1,duration:.45,ease:"back.out(2.4)"},${at(s, Math.min(1.1, s.dur * 0.35))});`);
        js.push(`if (document.querySelector("${sel} .lbl")) tl.fromTo("${sel} .lbl",{opacity:0},{opacity:1,duration:.4},${at(s, 0.5)});`);
      }
      js.push(`document.querySelectorAll("${sel} .gfill").forEach((e)=>tl.set(e,{scaleY:+e.getAttribute("data-l"),transformOrigin:"50% 100%"},0));`);
      js.push(shot.js(sel, s));
      const dark = s.panel?.title?.endsWith(":kaam") ? `<div class="scene${s.idx}-dark" style="position:absolute;inset:0;background:#000;opacity:0;pointer-events:none"></div>` : "";
      return `<section id="s${s.idx}" class="clip scene" data-start="${s.start}" data-duration="${s.dur}" data-track-index="3">
<svg class="draw" viewBox="0 0 ${W} 1920">${defs}${shot.svg}</svg>${dark}${text}</section>`;
    };

    const body = `<div id="bg" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="0">${paper}</div>
${ctx.scenes.map(sceneHtml).join("\n")}
${brandBar(ctx, INK, `background:${rgba("#FFFFFF", 0.7)};padding:8px 28px 8px 8px;border-radius:999px`)}
${ctaHtml(ctx, { variant: "minimal", bg: rgba(PAPER, 0.92), fg: INK, pillBg: green, pillFg: "#FFFFFF" })}`;
    return { css, body, js: js.join("\n") };
  },
};
