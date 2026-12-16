// Code-drawn property shots (the "estate" reel style, also usable as film info shots): an isometric city with a route,
// a house's floors pulled apart, a floor plan that draws itself, one building rising out of the city, a big floor-area
// number with the plan outlines and a walking route that ends on a photo of the place. All geometry is drawn in SVG
// from the panel's text, so they need no image credits; the brand's accent colour is the highlight.
// Studied from a "10 animations for real estate agents" reference reel (Dec 2026); own code, no assets copied.
import React from "react";
import { Img, useCurrentFrame, useVideoConfig } from "remotion";
import type { MediaRef, ScenePanel } from "../../../../shared/types.ts";
import { FONTS } from "../lib/fonts.ts";
import { isUrdu, urduStyle } from "../lib/text.ts";
import { luminance } from "../lib/color.ts";

/** Text that reads on the accent (dark ink on a yellow, white on a deep blue). */
const onAccent = (accent: string) => (luminance(accent) > 0.4 ? "#141822" : "#fff");
/** A pale accent (yellow) gets a dark backing when it is text on the light city. */
const paleAccent = (accent: string) => luminance(accent) > 0.4;

export const ESTATE_PANEL_KINDS = ["cityroute", "explode", "floorplan", "tower", "area", "walk"] as const;
export type EstatePanelKind = (typeof ESTATE_PANEL_KINDS)[number];
export const isEstatePanel = (p: ScenePanel | undefined): p is ScenePanel => !!p && (ESTATE_PANEL_KINDS as readonly string[]).includes(p.kind);
/** Panels drawn on a light ground (the style puts dark text over them). */
export const ESTATE_LIGHT = new Set<string>(["cityroute", "tower"]);

export const NAVY = "#0E1424";
const INK = "#F3F1EC";
const DIM = "rgba(243,241,236,0.5)";

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
const easeInOut = (v: number) => {
  const t = clamp01(v);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const fontOf = (t: string, latin: string = FONTS.sans) => (isUrdu(t) ? FONTS.urdu : latin);
const split2 = (s: string) => {
  const [a, ...b] = s.split("|");
  return { a: a.trim(), b: b.join("|").trim() };
};
/** Deterministic 0..1 noise so a render is the same every time. */
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => {
    const s = h.replace("#", "");
    const f = s.length === 3 ? s.split("").map((c) => c + c).join("") : s.padEnd(6, "0").slice(0, 6);
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0);
  };
  const A = p(a);
  const B = p(b);
  return "#" + A.map((v, i) => Math.round(lerp(v, B[i], clamp01(t))).toString(16).padStart(2, "0")).join("");
}

// ------------------------------------------------------------------ isometric helpers

type Pt = [number, number];
interface Iso {
  ox: number;
  oy: number;
  u: number;
}
const isoP = (v: Iso, x: number, y: number, z = 0): Pt => [v.ox + (x - y) * v.u * 0.866, v.oy + (x + y) * v.u * 0.5 - z * v.u];
const pts = (a: Pt[]) => a.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");

interface Box {
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  z?: number;
  top: string;
  left: string;
  right: string;
  stroke?: string;
  key?: string;
}
/** One extruded box: top face plus the two faces turned to the viewer. */
const IsoBox: React.FC<{ v: Iso; b: Box }> = ({ v, b }) => {
  const z0 = b.z ?? 0;
  const z1 = z0 + b.h;
  const P = (x: number, y: number, z: number) => isoP(v, x, y, z);
  const { x, y, w, d } = b;
  const top = [P(x, y, z1), P(x + w, y, z1), P(x + w, y + d, z1), P(x, y + d, z1)];
  const right = [P(x + w, y, z0), P(x + w, y + d, z0), P(x + w, y + d, z1), P(x + w, y, z1)];
  const left = [P(x, y + d, z0), P(x + w, y + d, z0), P(x + w, y + d, z1), P(x, y + d, z1)];
  const sw = b.stroke ? 1.2 : 0;
  return (
    <g>
      {b.h > 0.001 ? <polygon points={pts(right)} fill={b.right} stroke={b.stroke} strokeWidth={sw} /> : null}
      {b.h > 0.001 ? <polygon points={pts(left)} fill={b.left} stroke={b.stroke} strokeWidth={sw} /> : null}
      <polygon points={pts(top)} fill={b.top} stroke={b.stroke} strokeWidth={sw} />
    </g>
  );
};
/** Draw boxes back to front (painter's order for non-overlapping boxes on a grid). */
const sortBoxes = (bs: Box[]) => [...bs].sort((a, b) => (a.z ?? 0) - (b.z ?? 0) || a.x + a.y + (a.w + a.d) / 2 - (b.x + b.y + (b.w + b.d) / 2));

/** Length of a polyline and the part of it drawn at t (0..1). */
function partial(path: Pt[], t: number): { line: Pt[]; head: Pt } {
  const seg = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
  const total = seg.reduce((a, b) => a + b, 0) || 1;
  let left = total * clamp01(t);
  const line: Pt[] = [path[0]];
  for (let i = 0; i < seg.length; i++) {
    if (left >= seg[i]) {
      line.push(path[i + 1]);
      left -= seg[i];
      continue;
    }
    const k = seg[i] ? left / seg[i] : 0;
    line.push([lerp(path[i][0], path[i + 1][0], k), lerp(path[i][1], path[i + 1][1], k)]);
    break;
  }
  return { line, head: line[line.length - 1] };
}

const Pin: React.FC<{ at: Pt; s: number; color: string; drop: number }> = ({ at, s, color, drop }) => {
  if (drop <= 0) return null;
  const y = at[1] - (1 - easeOut(drop)) * s * 3;
  return (
    <g transform={`translate(${at[0]},${y}) scale(${0.6 + 0.4 * easeOut(drop)})`} opacity={clamp01(drop * 3)}>
      <ellipse cx={0} cy={2} rx={s * 0.45} ry={s * 0.18} fill="rgba(0,0,0,0.25)" />
      <path d={`M0 0 C ${-s * 0.15} ${-s * 0.6}, ${-s * 0.7} ${-s * 0.9}, ${-s * 0.7} ${-s * 1.35} A ${s * 0.7} ${s * 0.7} 0 1 1 ${s * 0.7} ${-s * 1.35} C ${s * 0.7} ${-s * 0.9}, ${s * 0.15} ${-s * 0.6}, 0 0 Z`} fill={color} />
      <circle cx={0} cy={-s * 1.35} r={s * 0.28} fill="#fff" />
    </g>
  );
};

const Chip: React.FC<{ x: number; y: number; text: string; bg: string; fg: string; size: number; a: number; anchor?: "left" | "center" }> = ({ x, y, text, bg, fg, size, a, anchor = "center" }) => (
  <div
    style={{
      position: "absolute",
      left: x,
      top: y,
      transform: `translate(${anchor === "center" ? "-50%" : "0"}, -100%) translateY(${(1 - easeOut(a)) * 14}px)`,
      opacity: clamp01(a * 2),
      background: bg,
      color: fg,
      fontFamily: fontOf(text),
      fontWeight: 700,
      fontSize: size,
      padding: `${size * 0.35}px ${size * 0.7}px`,
      borderRadius: size * 0.35,
      whiteSpace: "nowrap",
      boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
      ...urduStyle(text, 1.3),
    }}
  >
    {text}
  </div>
);

// ------------------------------------------------------------------ city (shared by cityroute and tower)

const PITCH = 1.5; // block + street
const BLOCK = 1.05;
function cityBoxes(n: number, seed: number, maxH: number, skip?: (i: number, j: number) => boolean): Box[] {
  const out: Box[] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      if (skip?.(i, j)) continue;
      const r = hash(seed + i * 31 + j * 7);
      // some lots are parks (flat green), the rest buildings of mixed height
      const park = r > 0.9;
      const h = park ? 0.04 : 0.18 + Math.pow(hash(seed + i * 13 + j * 17), 1.6) * maxH;
      out.push({
        x: i * PITCH,
        y: j * PITCH,
        w: BLOCK,
        d: BLOCK,
        h,
        z: 0,
        top: park ? "#CFE3C4" : "#FBFBFA",
        left: park ? "#B9D3AC" : "#E6E7EA",
        right: park ? "#C4DBB7" : "#D5D7DC",
        stroke: park ? undefined : "rgba(120,128,140,0.18)",
        key: `${i}-${j}`,
      });
    }
  return out;
}

/** "cityroute": a light isometric city, a route draws along the streets from items[0] to the last item, a pin drops. */
const CityRoutePanel: React.FC<{ panel: ScenePanel; dur: number; accent: string }> = ({ panel, dur, accent }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const N = 8;
  const span = N * PITCH;
  const zoom = 1 + 0.1 * easeInOut(frame / Math.max(1, dur));
  const u = (W / (span * 0.866 * 2)) * 0.98 * zoom;
  const v: Iso = { ox: W / 2, oy: H * 0.6 - span * u * 0.5, u };
  // a staircase route on the streets (street centre = k*PITCH - gap/2)
  const st = (k: number) => k * PITCH - (PITCH - BLOCK) / 2;
  const steps: [number, number][] = [
    [1, 7],
    [3, 7],
    [3, 5],
    [5, 5],
    [5, 3],
    [6, 3],
    [6, 1],
  ];
  const ground: Pt[] = steps.map(([i, j]) => isoP(v, st(i), st(j), 0));
  const t0 = fps * 0.5;
  const draw = easeInOut((frame - t0) / Math.max(1, dur * 0.55));
  const { line, head } = partial(ground, draw);
  const end = ground[ground.length - 1];
  const items = (panel.items ?? []).map((s) => s.replace(/\*/g, "").trim()).filter(Boolean);
  const startName = items.length > 1 ? items[0] : "";
  const endName = items[items.length - 1] ?? "";
  const pinT = (frame - t0 - dur * 0.55) / (fps * 0.5);
  const boxes = sortBoxes(cityBoxes(N, 3, 1.1));
  const fs = Math.round(W * 0.03);
  return (
    <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg,#EEF0F3 0%,#E3E6EA 100%)", overflow: "hidden" }}>
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        <polygon points={pts([isoP(v, -1, -1), isoP(v, span + 1, -1), isoP(v, span + 1, span + 1), isoP(v, -1, span + 1)])} fill="#E9EBEE" />
        {boxes.map((b) => (
          <IsoBox key={b.key} v={v} b={b} />
        ))}
        <polyline points={pts(line)} fill="none" stroke="rgba(0,0,0,0.12)" strokeWidth={u * 0.36} strokeLinejoin="round" strokeLinecap="round" transform="translate(4,6)" />
        <polyline points={pts(line)} fill="none" stroke={accent} strokeWidth={u * 0.3} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={ground[0][0]} cy={ground[0][1]} r={u * 0.28} fill="#fff" stroke={accent} strokeWidth={u * 0.12} opacity={clamp01((frame - t0) / 8)} />
        {draw > 0 && draw < 1 ? <circle cx={head[0]} cy={head[1]} r={u * 0.22} fill={accent} /> : null}
        <Pin at={end} s={u * 0.7} color="#E5484D" drop={pinT} />
      </svg>
      {startName ? <Chip x={ground[0][0]} y={ground[0][1] - u * 0.5} text={startName} bg="#fff" fg="#1B2230" size={fs} a={(frame - t0) / (fps * 0.6)} /> : null}
      {endName ? <Chip x={end[0]} y={end[1] - u * 1.6} text={endName} bg={accent} fg={onAccent(accent)} size={fs * 1.1} a={pinT - 0.4} /> : null}
    </div>
  );
};

/** "tower": the same city; the middle building rises out of it in the accent colour, a tag above, a stat card below. */
const TowerPanel: React.FC<{ panel: ScenePanel; dur: number; accent: string }> = ({ panel, dur, accent }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const N = 7;
  const span = N * PITCH;
  const zoom = 1.05 + 0.08 * easeInOut(frame / Math.max(1, dur));
  const u = (W / (span * 0.866 * 2)) * 1.05 * zoom;
  const v: Iso = { ox: W / 2, oy: H * 0.55 - span * u * 0.5, u };
  const c = Math.floor(N / 2);
  const rise = easeInOut((frame - fps * 0.5) / (fps * 1.4));
  const hero = { x: c * PITCH, y: c * PITCH, w: BLOCK, d: BLOCK };
  const heroH = lerp(0.6, 4.2, rise);
  const color = (k: number) => mixHex("#E6E7EA", accent, rise * k);
  const boxes = sortBoxes([
    ...cityBoxes(N, 11, 1.4, (i, j) => i === c && j === c).map((b) => ({ ...b, top: mixHex(b.top, "#C9CCD2", rise * 0.35), left: mixHex(b.left, "#BFC3CA", rise * 0.35), right: mixHex(b.right, "#B3B7BF", rise * 0.35) })),
    { ...hero, h: heroH, z: 0, top: color(1), left: mixHex(color(1), "#000000", 0.12), right: mixHex(color(1), "#000000", 0.22), key: "hero" },
  ]);
  const topPt = isoP(v, hero.x + BLOCK / 2, hero.y + BLOCK / 2, heroH);
  const fs = Math.round(W * 0.034);
  const tag = (panel.title || panel.label || "").trim();
  const stats = (panel.items ?? []).map(split2).filter((s) => s.a).slice(0, 3);
  const cardT = (frame - fps * 1.6) / (fps * 0.6);
  return (
    <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg,#E9EBEE 0%,#D9DCE1 100%)", overflow: "hidden" }}>
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        <polygon points={pts([isoP(v, -1, -1), isoP(v, span + 1, -1), isoP(v, span + 1, span + 1), isoP(v, -1, span + 1)])} fill="#E2E4E8" />
        {boxes.map((b) => (
          <IsoBox key={b.key} v={v} b={b} />
        ))}
      </svg>
      {tag ? (
        <div style={{ position: "absolute", left: topPt[0], top: topPt[1] - fs * 0.8, transform: `translate(-50%,-100%) translateY(${(1 - easeOut(rise)) * 30}px)`, opacity: clamp01(rise * 1.5 - 0.3), fontFamily: fontOf(tag, FONTS.heavy), fontWeight: 900, fontSize: fs * 1.5, color: accent, textShadow: "0 2px 0 rgba(0,0,0,0.12)", whiteSpace: "nowrap", ...(paleAccent(accent) ? { background: "rgba(20,24,32,0.9)", padding: `${fs * 0.2}px ${fs * 0.6}px`, borderRadius: fs * 0.4 } : {}), ...urduStyle(tag, 1.3) }}>
          {tag}
        </div>
      ) : null}
      {stats.length ? (
        <div style={{ position: "absolute", left: W * 0.08, right: W * 0.08, bottom: H * 0.2, display: "flex", gap: W * 0.02, opacity: clamp01(cardT * 2), transform: `translateY(${(1 - easeOut(cardT)) * 40}px)` }}>
          {stats.map((s, i) => (
            <div key={i} style={{ flex: 1, background: "rgba(20,24,32,0.88)", borderRadius: 14, padding: `${fs * 0.6}px ${fs * 0.6}px`, borderTop: `4px solid ${accent}` }}>
              <div style={{ fontFamily: fontOf(s.a, FONTS.heavy), fontWeight: 800, fontSize: fs * 1.25, color: accent, ...urduStyle(s.a, 1.2) }}>{s.a}</div>
              {s.b ? <div style={{ fontFamily: fontOf(s.b), fontSize: fs * 0.72, color: INK, marginTop: 4, ...urduStyle(s.b, 1.3) }}>{s.b}</div> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

// ------------------------------------------------------------------ explode

/** "explode": a house's floors as isometric slabs with walls and furniture that lift apart; items "Level 2|2 bedrooms". */
const ExplodePanel: React.FC<{ panel: ScenePanel; dur: number; accent: string }> = ({ panel, dur, accent }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const levels = (panel.items?.length ? panel.items : ["Level 2|Bedrooms", "Level 1|Living"]).map(split2).slice(0, 3);
  const n = levels.length;
  const FW = 6;
  const FD = 4.4;
  const sep = lerp(0.62, n > 2 ? 2.4 : 2.9, easeInOut((frame - fps * 0.5) / (fps * 1.6)));
  const totalZ = (n - 1) * sep;
  const u = W * 0.072;
  const v: Iso = { ox: W * 0.42, oy: H * 0.58 - (FW + FD) * u * 0.25 + (totalZ * u) / 2, u };
  const wallH = 0.55;
  const floorBoxes = (k: number): Box[] => {
    const z = k * sep;
    const wall = (x: number, y: number, w: number, d: number, key: string): Box => ({ x, y, w, d, h: wallH, z: z + 0.14, top: "#F7F5F0", left: "#DCD8CF", right: "#CBC6BB", key });
    const furn = (x: number, y: number, w: number, d: number, h: number, c: string, key: string): Box => ({ x, y, w, d, h, z: z + 0.14, top: c, left: mixHex(c, "#000000", 0.15), right: mixHex(c, "#000000", 0.28), key });
    const r = (m: number) => hash(k * 17 + m);
    return [
      wall(0, 0, FW, 0.12, `wb${k}`),
      wall(0, 0, 0.12, FD, `wl${k}`),
      wall(FW * (0.45 + r(1) * 0.1), 0.12, 0.1, FD * 0.55, `wi${k}`),
      wall(0.12, FD * 0.55, FW * 0.3, 0.1, `wj${k}`),
      furn(0.6, 0.6, 1.4, 0.9, 0.3, k % 2 ? "#C9A27A" : "#8E9AAF", `f1${k}`),
      furn(FW * 0.62, 0.5, 1.6, 1.1, 0.22, "#E8E2D6", `f2${k}`),
      furn(FW * 0.62, FD * 0.62, 1.2, 0.8, 0.35, k % 2 ? "#7D8C74" : "#B88B6A", `f3${k}`),
      furn(1.2, FD * 0.72, 0.9, 0.9, 0.18, "#5C6170", `f4${k}`),
    ];
  };
  const fs = Math.round(W * 0.028);
  return (
    <div style={{ position: "absolute", inset: 0, background: `radial-gradient(circle at 45% 55%, #1C2233 0%, ${NAVY} 75%)`, overflow: "hidden" }}>
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        {levels.map((_, k) => {
          const z = k * sep;
          const slab: Box = { x: 0, y: 0, w: FW, d: FD, h: 0.14, z, top: "#EFECE6", left: "#B9B4AA", right: "#A29D93", key: `s${k}` };
          const a = clamp01((frame - fps * 0.2 - k * 4) / 10);
          return (
            <g key={k} opacity={a}>
              <IsoBox v={v} b={slab} />
              {sortBoxes(floorBoxes(k)).map((b) => (
                <IsoBox key={b.key} v={v} b={b} />
              ))}
            </g>
          );
        })}
        {levels.map((_, k) => {
          const p = isoP(v, FW, FD * 0.5, k * sep + 0.2);
          const a = easeOut((frame - fps * 1.6 - k * 6) / (fps * 0.5));
          return <line key={k} x1={p[0] + 6} y1={p[1]} x2={p[0] + 6 + W * 0.1 * a} y2={p[1]} stroke={accent} strokeWidth={2} />;
        })}
      </svg>
      {levels.map((l, k) => {
        const p = isoP(v, FW, FD * 0.5, k * sep + 0.2);
        const a = (frame - fps * 1.8 - k * 6) / (fps * 0.5);
        return (
          <div key={k} style={{ position: "absolute", left: p[0] + W * 0.12, top: p[1], transform: `translateY(-50%) translateX(${(1 - easeOut(a)) * 20}px)`, opacity: clamp01(a * 2), maxWidth: W * 0.3 }}>
            <div style={{ fontFamily: fontOf(l.a, FONTS.mono), fontSize: fs * 0.8, color: accent, letterSpacing: isUrdu(l.a) ? 0 : 2, textTransform: "uppercase", ...urduStyle(l.a, 1.2) }}>{l.a}</div>
            {l.b ? <div style={{ fontFamily: fontOf(l.b), fontSize: fs, color: INK, marginTop: 4, ...urduStyle(l.b, 1.3) }}>{l.b}</div> : null}
          </div>
        );
      })}
    </div>
  );
};

// ------------------------------------------------------------------ floor plan

interface Room {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Rooms laid out in two rows inside a unit box (wider rooms for longer names), so any list of names makes a plan. */
export function planRooms(names: string[]): Room[] {
  const list = names.length ? names.slice(0, 7) : ["Living", "Kitchen", "Bedroom", "Bath"];
  const top = list.slice(0, Math.ceil(list.length / 2));
  const bot = list.slice(top.length);
  const rows = bot.length ? [top, bot] : [top];
  const out: Room[] = [];
  const rowH = rows.length === 2 ? [0.56, 0.44] : [1];
  let y = 0;
  rows.forEach((row, r) => {
    const weights = row.map((n, i) => 1 + Math.min(n.length, 12) / 12 + hash(i + r * 5) * 0.4);
    const sum = weights.reduce((a, b) => a + b, 0);
    let x = 0;
    row.forEach((n, i) => {
      const w = weights[i] / sum;
      out.push({ name: n, x, y, w, h: rowH[r] });
      x += w;
    });
    y += rowH[r];
  });
  return out;
}

/** "floorplan": wall lines draw on cream paper, the sheet turns brand blue, room names and a dimension line appear. */
const FloorPlanPanel: React.FC<{ panel: ScenePanel; dur: number; accent: string; deep: string }> = ({ panel, dur, deep }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const rooms = planRooms((panel.items ?? []).map((s) => s.replace(/\*/g, "").trim()).filter(Boolean));
  const pw = W * 0.72;
  const ph = pw * 0.75;
  const px = (W - pw) / 2;
  const py = H * 0.5 - ph / 2;
  const flip = easeInOut((frame - dur * 0.45) / (fps * 0.5));
  const bg = mixHex("#EDEBE6", deep, flip);
  const line = mixHex("#2A2E36", "#FFFFFF", flip);
  const draw = easeInOut((frame - fps * 0.3) / Math.max(1, dur * 0.4));
  const per = 2 * (pw + ph);
  const fs = Math.round(W * 0.026);
  const title = (panel.title || "").trim();
  return (
    <div style={{ position: "absolute", inset: 0, background: bg, overflow: "hidden" }}>
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        <rect x={px} y={py} width={pw} height={ph} fill="none" stroke={line} strokeWidth={6} strokeDasharray={per} strokeDashoffset={per * (1 - draw)} />
        {rooms.map((r, i) => {
          const len = (r.w * pw + r.h * ph) * 2;
          const d = easeInOut((frame - fps * 0.5 - i * 3) / Math.max(1, dur * 0.4));
          return <rect key={i} x={px + r.x * pw} y={py + r.y * ph} width={r.w * pw} height={r.h * ph} fill="none" stroke={line} strokeWidth={2.5} strokeDasharray={len} strokeDashoffset={len * (1 - d)} />;
        })}
        {/* doors: a quarter arc on each room's lower-left */}
        {rooms.map((r, i) => {
          const s = Math.min(r.w * pw, r.h * ph) * 0.28;
          const x = px + r.x * pw + s * 0.3;
          const y = py + (r.y + r.h) * ph;
          const a = clamp01((frame - dur * 0.5 - i * 2) / 10);
          return <path key={`d${i}`} d={`M ${x} ${y} L ${x} ${y - s} A ${s} ${s} 0 0 1 ${x + s} ${y}`} fill="none" stroke={line} strokeWidth={1.5} opacity={a * 0.8} />;
        })}
        {/* dimension line */}
        <g opacity={clamp01((frame - dur * 0.55) / 10)}>
          <line x1={px} y1={py + ph + 46} x2={px + pw} y2={py + ph + 46} stroke={line} strokeWidth={1.5} />
          <line x1={px} y1={py + ph + 34} x2={px} y2={py + ph + 58} stroke={line} strokeWidth={1.5} />
          <line x1={px + pw} y1={py + ph + 34} x2={px + pw} y2={py + ph + 58} stroke={line} strokeWidth={1.5} />
        </g>
      </svg>
      {rooms.map((r, i) => {
        const a = (frame - dur * 0.55 - i * 3) / (fps * 0.4);
        return (
          <div key={i} style={{ position: "absolute", left: px + (r.x + r.w / 2) * pw, top: py + (r.y + r.h / 2) * ph, transform: "translate(-50%,-50%)", opacity: clamp01(a), fontFamily: fontOf(r.name), fontSize: isUrdu(r.name) ? fs * 1.2 : fs, color: line, textAlign: "center", maxWidth: r.w * pw * 0.9, ...urduStyle(r.name, 1.2) }}>
            {r.name}
          </div>
        );
      })}
      {panel.label ? (
        <div style={{ position: "absolute", left: 0, right: 0, top: py + ph + 64, textAlign: "center", fontFamily: fontOf(panel.label, FONTS.mono), fontSize: fs * 0.85, color: line, opacity: clamp01((frame - dur * 0.6) / 10), ...urduStyle(panel.label, 1.2) }}>
          {panel.label}
        </div>
      ) : null}
      {title ? (
        <div style={{ position: "absolute", left: px, right: px, top: py - fs * 3, borderBottom: `2px solid ${line}`, paddingBottom: 10, fontFamily: fontOf(title), fontWeight: 600, fontSize: fs * 1.4, color: line, opacity: clamp01((frame - 6) / 12), textAlign: isUrdu(title) ? "right" : "left", ...urduStyle(title, 1.3) }}>
          {title}
        </div>
      ) : null}
    </div>
  );
};

// ------------------------------------------------------------------ area

/** An L-shaped or rectangular level outline (0..1 box), different per level. */
const outline = (k: number): Pt[] =>
  k % 2 === 0
    ? [
        [0, 0],
        [1, 0],
        [1, 0.55],
        [0.6, 0.55],
        [0.6, 1],
        [0, 1],
      ]
    : [
        [0, 0],
        [0.7, 0],
        [0.7, 0.25],
        [1, 0.25],
        [1, 1],
        [0, 1],
      ];

/** "area": label, a big number counting from → to with its unit (suffix " m²"), then each level's outline draws (items). */
const AreaPanel: React.FC<{ panel: ScenePanel; dur: number; accent: string }> = ({ panel, dur, accent }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const to = panel.to ?? 0;
  const from = panel.from ?? 0;
  const t = easeOut((frame - fps * 0.3) / (fps * 1.4));
  const val = Math.round(lerp(from, to, t));
  const unit = (panel.suffix ?? "").trim();
  const levels = (panel.items ?? []).map((s) => s.replace(/\*/g, "").trim()).filter(Boolean).slice(0, 3);
  const fs = Math.round(W * 0.026);
  // the number and its unit fit across the frame ("2,160 sq ft" is smaller than "84 m²")
  const chars = ((panel.prefix ?? "") + Math.round(to).toLocaleString("en-US")).length;
  const big = Math.min(W * 0.3, (W * 0.82) / (chars * 0.64 + unit.length * 0.2));
  const boxW = W * 0.22;
  const gap = W * 0.05;
  const rowW = levels.length * boxW + (levels.length - 1) * gap;
  const oy = H * 0.56;
  return (
    <div style={{ position: "absolute", inset: 0, background: NAVY, overflow: "hidden" }}>
      {panel.label ? <div style={{ position: "absolute", left: W * 0.1, top: H * 0.27, fontFamily: fontOf(panel.label, FONTS.mono), fontSize: fs, letterSpacing: isUrdu(panel.label) ? 0 : 3, textTransform: "uppercase", color: DIM, ...urduStyle(panel.label, 1.2) }}>{panel.label}</div> : null}
      <div style={{ position: "absolute", left: W * 0.08, top: H * 0.29, display: "flex", alignItems: "flex-start", fontFamily: FONTS.heavy, fontWeight: 900, color: INK, lineHeight: 1 }}>
        <span style={{ fontSize: big, letterSpacing: -6 }}>{(panel.prefix ?? "") + val.toLocaleString("en-US")}</span>
        {unit ? <span style={{ whiteSpace: "nowrap", fontSize: big * 0.3, marginTop: big * 0.42, marginLeft: 8, fontFamily: fontOf(unit, FONTS.heavy), ...urduStyle(unit, 1.2) }}>{unit}</span> : null}
      </div>
      <div style={{ position: "absolute", left: W * 0.1, top: H * 0.29 + big * 1.05, height: 5, width: W * 0.12 * t, background: accent }} />
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        {levels.map((_, k) => {
          const x0 = (W - rowW) / 2 + k * (boxW + gap);
          const poly = outline(k).map(([x, y]) => [x0 + x * boxW, oy + y * boxW] as Pt);
          const closed = [...poly, poly[0]];
          const d = easeInOut((frame - fps * 1.2 - k * 5) / (fps * 0.9));
          const { line } = partial(closed, d);
          return <polyline key={k} points={pts(line)} fill="none" stroke={accent} strokeWidth={4} strokeLinejoin="miter" />;
        })}
      </svg>
      {levels.map((l, k) => {
        const x0 = (W - rowW) / 2 + k * (boxW + gap);
        return (
          <div key={k} style={{ position: "absolute", left: x0, width: boxW, top: oy + boxW + 18, textAlign: "center", fontFamily: fontOf(l), fontSize: fs * 0.85, color: DIM, opacity: clamp01((frame - fps * 1.8 - k * 5) / 10), ...urduStyle(l, 1.2) }}>
            {l}
          </div>
        );
      })}
      {panel.stamp ? <div style={{ position: "absolute", left: W * 0.1, top: oy + boxW + fs * 4, fontFamily: fontOf(panel.stamp, FONTS.mono), fontSize: fs * 0.8, letterSpacing: 3, color: DIM, opacity: clamp01((frame - dur * 0.7) / 10), ...urduStyle(panel.stamp, 1.2) }}>{panel.stamp}</div> : null}
    </div>
  );
};

// ------------------------------------------------------------------ walk

/** "walk": a dark street map, a route walks from a landmark (items[0]) to the property, which pops up as a photo card (scene media). */
const WalkPanel: React.FC<{ panel: ScenePanel; dur: number; accent: string; media?: MediaRef }> = ({ panel, dur, accent, media }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const items = (panel.items ?? []).map((s) => s.replace(/\*/g, "").trim()).filter(Boolean);
  const from = items.length > 1 ? items[0] : "";
  const to = items[items.length - 1] ?? "";
  const zoom = 1 + 0.06 * easeInOut(frame / Math.max(1, dur));
  // streets: a few long lines at angles, deterministic
  const streets = Array.from({ length: 14 }, (_, i) => {
    const a = (hash(i + 3) - 0.5) * 0.9 + (i % 2 ? Math.PI / 2 : 0);
    const cx = hash(i + 9) * W;
    const cy = hash(i + 21) * H;
    const L = H * 1.5;
    return { x1: cx - Math.cos(a) * L, y1: cy - Math.sin(a) * L, x2: cx + Math.cos(a) * L, y2: cy + Math.sin(a) * L, w: 2 + hash(i) * 6 };
  });
  const route: Pt[] = [
    [W * 0.3, H * 0.44],
    [W * 0.3, H * 0.6],
    [W * 0.62, H * 0.6],
  ];
  const draw = easeInOut((frame - fps * 0.6) / Math.max(1, dur * 0.4));
  const { line, head } = partial(route, draw);
  const end = route[route.length - 1];
  const cardT = (frame - fps * 0.6 - dur * 0.4) / (fps * 0.5);
  const cw = W * 0.3;
  const fs = Math.round(W * 0.026);
  return (
    <div style={{ position: "absolute", inset: 0, background: "#3E403C", overflow: "hidden" }}>
      <div style={{ position: "absolute", inset: 0, transform: `scale(${zoom})` }}>
        <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
          <defs>
            <filter id="walknoise">
              <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={4} />
              <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.25 0" />
            </filter>
          </defs>
          <rect width={W} height={H} filter="url(#walknoise)" />
          {streets.map((s, i) => (
            <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke="rgba(235,232,222,0.22)" strokeWidth={s.w} />
          ))}
          <polyline points={pts(line)} fill="none" stroke={accent} strokeWidth={12} strokeLinejoin="miter" style={{ filter: `drop-shadow(0 0 10px ${accent})` }} />
          <circle cx={route[0][0]} cy={route[0][1]} r={14} fill="#fff" stroke={accent} strokeWidth={6} opacity={clamp01((frame - fps * 0.4) / 8)} />
          {draw > 0 && draw < 1 ? <circle cx={head[0]} cy={head[1]} r={10} fill="#fff" /> : null}
          <rect x={end[0] - 12} y={end[1] - 12} width={24} height={24} fill={accent} opacity={clamp01(draw * 10 - 9)} />
        </svg>
      </div>
      {from ? <Chip x={route[0][0]} y={route[0][1] - 24} text={from} bg="rgba(20,20,20,0.85)" fg={INK} size={fs} a={(frame - fps * 0.5) / (fps * 0.5)} /> : null}
      <div
        style={{
          position: "absolute",
          left: end[0] - cw * 0.15,
          top: end[1] + 20,
          width: cw,
          background: "#FAF8F3",
          padding: cw * 0.05,
          paddingBottom: cw * 0.05,
          boxShadow: "0 18px 40px rgba(0,0,0,0.45)",
          transform: `rotate(${lerp(-12, -4, easeOut(cardT))}deg) scale(${lerp(0.6, 1, easeOut(cardT))})`,
          transformOrigin: "20% 0%",
          opacity: clamp01(cardT * 2.5),
        }}
      >
        <div style={{ width: "100%", height: cw * 0.72, background: "#C9C3B6", overflow: "hidden" }}>
          {media?.src && media.kind === "image" ? <Img src={media.src} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : null}
        </div>
        {to ? <div style={{ marginTop: cw * 0.04, fontFamily: fontOf(to), fontSize: fs * 0.8, color: "#222", display: "flex", alignItems: "center", gap: 8, ...urduStyle(to, 1.2) }}><span style={{ width: 10, height: 10, background: accent, display: "inline-block" }} />{to}</div> : null}
      </div>
    </div>
  );
};

export const EstatePanel: React.FC<{ panel: ScenePanel; dur: number; accent: string; deep?: string; media?: MediaRef }> = ({ panel, dur, accent, deep, media }) => {
  switch (panel.kind as EstatePanelKind) {
    case "cityroute":
      return <CityRoutePanel panel={panel} dur={dur} accent={accent} />;
    case "tower":
      return <TowerPanel panel={panel} dur={dur} accent={accent} />;
    case "explode":
      return <ExplodePanel panel={panel} dur={dur} accent={accent} />;
    case "floorplan":
      return <FloorPlanPanel panel={panel} dur={dur} accent={accent} deep={deep ?? "#1F4FA3"} />;
    case "area":
      return <AreaPanel panel={panel} dur={dur} accent={accent} />;
    case "walk":
      return <WalkPanel panel={panel} dur={dur} accent={accent} media={media} />;
    default:
      return null;
  }
};
