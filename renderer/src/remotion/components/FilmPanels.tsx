// Code-drawn info shots for the film style (long YouTube films): a route map, a timeline, a big number and a
// comparison of bars. They tell facts (a journey, dates, counts, distances) without any AI image, so they cost no
// image credits and never show a person. Look: black screen, warm gold lines and ink-white type, film grain from the
// scene around them. Every item is plain text, so Urdu and English both work; Urdu lays out right to left.
import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { ScenePanel } from "../../../../shared/types.ts";
import { FONTS } from "../lib/fonts.ts";
import { isUrdu, urduStyle } from "../lib/text.ts";
import { LAND_PATH, MAP_BOUNDS, mercY } from "../lib/region-map.ts";

const GOLD = "#E8C98A";
const INK = "#F4EEE2";
const DIM = "rgba(244,238,226,0.38)";

export const FILM_PANEL_KINDS = ["map", "timeline", "counter", "compare"] as const;
export const isFilmPanel = (p: ScenePanel | undefined): p is ScenePanel => !!p && (FILM_PANEL_KINDS as readonly string[]).includes(p.kind);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
const fontOf = (t: string) => (isUrdu(t) ? FONTS.urdu : FONTS.serif);
/** "*word*" marks the item to stand out (same accent syntax as headlines). */
const accentOf = (s: string) => /^\s*\*[^*]+\*\s*$/.test(s);
const unstar = (s: string) => s.replace(/\*/g, "").trim();
const split2 = (s: string) => {
  const [a, ...b] = s.split("|");
  return { a: a.trim(), b: b.join("|").trim() };
};

// ------------------------------------------------------------------ places

/** Places the map knows by name (English or Urdu), so a script can say "Makkah" instead of coordinates. */
const PLACES: [string[], number, number][] = [
  [["makkah", "mecca", "makka", "مکہ", "مکہمکرمہ", "مكة"], 21.4225, 39.8262],
  [["madinah", "medina", "madina", "مدینہ", "مدینہمنورہ", "المدينة"], 24.4672, 39.6111],
  [["karbala", "کربلا", "كربلاء"], 32.616, 44.0249],
  [["najaf", "نجف", "النجف"], 31.996, 44.3148],
  [["kufa", "کوفہ", "الكوفة"], 32.0347, 44.4012],
  [["baghdad", "بغداد"], 33.3152, 44.3661],
  [["kazimain", "kadhimiya", "kazmain", "کاظمین", "الكاظمية"], 33.38, 44.34],
  [["samarra", "سامرا", "سامراء"], 34.1983, 43.8742],
  [["damascus", "sham", "shaam", "دمشق", "شام"], 33.5138, 36.2765],
  [["jerusalem", "baitulmuqaddas", "بیتالمقدس", "یروشلم", "القدس"], 31.778, 35.2354],
  [["mashhad", "مشہد", "مشهد"], 36.2879, 59.6157],
  [["qom", "qum", "قم"], 34.6399, 50.8759],
  [["taif", "طائف", "الطائف"], 21.2703, 40.4158],
  [["khaybar", "khaibar", "خیبر", "خيبر"], 25.6966, 39.2917],
  [["badr", "بدر"], 23.78, 38.79],
  [["uhud", "احد", "اُحد", "أحد"], 24.504, 39.615],
  [["cairo", "egypt", "misr", "قاہرہ", "مصر", "القاهرة"], 30.0444, 31.2357],
  [["karachi", "کراچی"], 24.8607, 67.0011],
  [["lahore", "لاہور"], 31.5204, 74.3587],
  [["islamabad", "اسلامآباد"], 33.6844, 73.0479],
  [["tehran", "تہران", "طهران"], 35.6892, 51.389],
  [["isfahan", "اصفہان", "اصفهان"], 32.6546, 51.668],
  [["basra", "بصرہ", "البصرة"], 30.5085, 47.7804],
  [["sanaa", "yemen", "صنعاء", "یمن"], 15.3694, 44.191],
];
const norm = (s: string) => s.toLowerCase().replace(/[\s\-_'’.ـ]/g, "").replace(/[ً-ٰٟ]/g, "");
const placeIndex = new Map<string, [number, number]>();
for (const [names, lat, lon] of PLACES) for (const n of names) placeIndex.set(norm(n), [lat, lon]);

export interface MapPoint {
  name: string;
  lat: number;
  lon: number;
  accent: boolean;
}

/** Map items: "Name|lat,lon" or a known place name ("Makkah", "کربلا"); unknown names without coordinates are dropped. */
export function mapPoints(items: string[] | undefined): MapPoint[] {
  const out: MapPoint[] = [];
  for (const raw of items ?? []) {
    const { a, b } = split2(raw);
    const name = unstar(a);
    if (!name) continue;
    const m = b.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    const ll = m ? ([Number(m[1]), Number(m[2])] as [number, number]) : placeIndex.get(norm(b || name));
    if (!ll || Math.abs(ll[0]) > 85 || Math.abs(ll[1]) > 180) continue;
    out.push({ name, lat: ll[0], lon: ll[1], accent: accentOf(a) });
  }
  return out.slice(0, 8);
}

/** The visible map window (SVG units) around the points: padded, at least ~7° wide, the frame's aspect, inside the land data. */
export function mapView(pts: MapPoint[], aspect: number): { x: number; y: number; w: number; h: number } {
  const xs = pts.map((p) => p.lon);
  const ys = pts.map((p) => mercY(p.lat));
  let cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  let cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  let w = Math.max(7, (Math.max(...xs) - Math.min(...xs)) * 1.7);
  let h = Math.max(w / aspect, (Math.max(...ys) - Math.min(...ys)) * 1.7);
  w = h * aspect;
  const maxW = MAP_BOUNDS.east - MAP_BOUNDS.west;
  if (w > maxW) {
    w = maxW;
    h = w / aspect;
  }
  const top = mercY(MAP_BOUNDS.north);
  const bottom = mercY(MAP_BOUNDS.south);
  cx = Math.min(Math.max(cx, MAP_BOUNDS.west + w / 2), MAP_BOUNDS.east - w / 2);
  if (h < bottom - top) cy = Math.min(Math.max(cy, top + h / 2), bottom - h / 2);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

const MapPanel: React.FC<{ panel: ScenePanel; dur: number }> = ({ panel, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const pts = mapPoints(panel.items);
  if (!pts.length) return null;
  // fit the places inside the frame between the film bars (and above the lower-third line), then fill the whole frame
  const inner = H * 0.55;
  const fit = mapView(pts, W / inner);
  const per = fit.h / inner; // SVG units per px
  const v = { x: fit.x, y: fit.y - (H * 0.58 - inner / 2) * per, w: fit.w, h: H * per };
  // slow push-in over the whole shot
  const zoom = 1 + 0.08 * clamp01(frame / Math.max(1, dur));
  const vw = v.w / zoom;
  const vh = v.h / zoom;
  const vx = v.x + (v.w - vw) / 2;
  const vy = v.y + (v.h - vh) / 2;
  const k = W / vw; // px per SVG unit
  const px = (p: MapPoint) => ({ x: (p.lon - vx) * k, y: (mercY(p.lat) - vy) * k });
  // the route draws from point to point; each leg takes the same share of the shot after a short settle
  const start = fps * 0.5;
  const legs = Math.max(1, pts.length - 1);
  const legF = Math.max(fps * 0.6, (dur - start - fps * 1.2) / legs);
  const landIn = easeOut(frame / (fps * 0.8));
  const pin = (i: number) => easeOut((frame - start - (i === 0 ? -fps * 0.2 : i * legF)) / (fps * 0.35));
  const size = Math.round(Math.min(W, H) * 0.045);
  // label boxes: to the right of the pin (left of it near the right edge); a label that would cover an earlier one
  // moves to the other side, then down a line
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  const labels = pts.map((p) => {
    const { x, y } = px(p);
    const fs = isUrdu(p.name) ? size * 1.15 : size;
    const w = p.name.length * fs * 0.48 + 10;
    const h = fs * 1.5;
    const hit = (b: { x: number; y: number; w: number; h: number }) => boxes.some((o) => b.x < o.x + o.w && o.x < b.x + b.w && b.y < o.y + o.h && o.y < b.y + b.h) || pts.some((q) => q !== p && Math.abs(px(q).x - (b.x + b.w / 2)) < b.w / 2 + 10 && Math.abs(px(q).y - (b.y + b.h / 2)) < b.h / 2);
    const right = x < W * 0.62;
    const cands = [right, !right].flatMap((r) => [0, 1, -1].map((dy) => ({ x: r ? x + 24 : x - 24 - w, y: y - h / 2 + dy * h * 0.9, w, h })));
    const box = cands.find((b) => !hit(b)) ?? cands[0];
    boxes.push(box);
    return { ...box, fs };
  });
  const strokeU = 2.2 / k; // in SVG units so lines stay ~2 px at any zoom
  return (
    <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 45%, #0d1117 0%, #050608 80%)" }}>
      <svg width={W} height={H} viewBox={`${vx} ${vy} ${vw} ${vh}`} style={{ position: "absolute", inset: 0, opacity: landIn }}>
        <path d={LAND_PATH} fill="#1f1a13" fillRule="evenodd" stroke={GOLD} strokeOpacity={0.45} strokeWidth={strokeU} />
        {pts.slice(1).map((p, i) => {
          const a = pts[i];
          const t = clamp01((frame - start - i * legF) / legF);
          const x = a.lon + (p.lon - a.lon) * t;
          const y = mercY(a.lat) + (mercY(p.lat) - mercY(a.lat)) * t;
          return t > 0 ? <line key={i} x1={a.lon} y1={mercY(a.lat)} x2={x} y2={y} stroke={GOLD} strokeWidth={strokeU * 2} strokeDasharray={`${strokeU * 6} ${strokeU * 4}`} strokeLinecap="round" /> : null;
        })}
      </svg>
      {pts.map((p, i) => {
        const { x, y } = px(p);
        const s = pin(i);
        if (s <= 0) return null;
        const hi = p.accent || i === pts.length - 1;
        const ring = ((frame - start) % (fps * 1.6)) / (fps * 1.6);
        const lb = labels[i];
        return (
          <React.Fragment key={i}>
            {hi ? <div style={{ position: "absolute", left: x - 40, top: y - 40, width: 80, height: 80, borderRadius: "50%", border: `2px solid ${GOLD}`, opacity: (1 - ring) * 0.6 * s, transform: `scale(${0.3 + ring})` }} /> : null}
            <div style={{ position: "absolute", left: x - 9, top: y - 9, width: 18, height: 18, borderRadius: "50%", background: hi ? GOLD : INK, boxShadow: `0 0 18px ${GOLD}`, transform: `scale(${s})` }} />
            <div
              style={{
                position: "absolute",
                top: lb.y,
                left: lb.x,
                width: lb.w,
                height: lb.h,
                display: "flex",
                alignItems: "center",
                justifyContent: lb.x > x ? "flex-start" : "flex-end",
                fontFamily: fontOf(p.name),
                fontSize: lb.fs,
                color: hi ? GOLD : INK,
                opacity: s,
                whiteSpace: "nowrap",
                textShadow: "0 2px 12px rgba(0,0,0,0.9)",
                ...urduStyle(p.name, 1.3),
              }}
            >
              {p.name}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};

// ------------------------------------------------------------------ timeline

const TimelinePanel: React.FC<{ panel: ScenePanel; dur: number }> = ({ panel, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const items = (panel.items ?? []).map(split2).filter((x) => x.a).slice(0, 6);
  if (!items.length) return null;
  const rtl = items.some((x) => isUrdu(x.b) || isUrdu(x.a));
  const wide = W > H;
  const n = items.length;
  const pad = W * (wide ? 0.14 : 0.16);
  const axisY = H * (wide ? 0.5 : 0.45);
  const span = W - pad * 2;
  const xAt = (i: number) => (n === 1 ? W / 2 : rtl ? W - pad - (span * i) / (n - 1) : pad + (span * i) / (n - 1));
  const start = fps * 0.4;
  const step = Math.max(fps * 0.45, (dur - start - fps * 1.2) / n);
  const line = clamp01((frame - start) / (step * n));
  const yearSize = Math.round(Math.min(W / (n * 2.6), H * (wide ? 0.085 : 0.05)));
  const textSize = Math.round(yearSize * 0.55);
  const anyAccent = items.some((x) => accentOf(x.a) || accentOf(x.b));
  return (
    <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 45%, #15110b 0%, #000 80%)" }}>
      <div style={{ position: "absolute", top: axisY - 1, height: 2, background: GOLD, opacity: 0.7, width: span * line, ...(rtl ? { right: pad } : { left: pad }) }} />
      {items.map((it, i) => {
        const s = easeOut((frame - start - i * step) / (fps * 0.35));
        if (s <= 0) return null;
        const acc = accentOf(it.a) || accentOf(it.b);
        const lit = !anyAccent || acc;
        const x = xAt(i);
        const year = unstar(it.a);
        const text = unstar(it.b);
        const colW = Math.min(n === 1 ? W * 0.6 : (span / (n - 1)) * 0.96, W * 0.32);
        return (
          <React.Fragment key={i}>
            <div style={{ position: "absolute", left: x - 11, top: axisY - 11, width: 22, height: 22, borderRadius: "50%", background: lit ? GOLD : "#3a3226", boxShadow: lit ? `0 0 22px ${GOLD}` : undefined, transform: `scale(${s})` }} />
            <div style={{ position: "absolute", left: x - colW / 2, width: colW, bottom: H - axisY + 30, textAlign: "center", fontFamily: fontOf(year), fontSize: yearSize, color: lit ? GOLD : DIM, opacity: s, transform: `translateY(${(1 - s) * 16}px)`, ...urduStyle(year, 1.2) }}>
              {year}
            </div>
            {text ? (
              <div style={{ position: "absolute", left: x - colW / 2, width: colW, top: axisY + 34, textAlign: "center", fontFamily: fontOf(text), fontSize: isUrdu(text) ? textSize * 1.2 : textSize, color: lit ? INK : DIM, opacity: s, textWrap: "balance", ...urduStyle(text, 1.4) }}>
                {text}
              </div>
            ) : null}
          </React.Fragment>
        );
      })}
    </div>
  );
};

// ------------------------------------------------------------------ counter

const CounterPanel: React.FC<{ panel: ScenePanel; dur: number }> = ({ panel, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const from = panel.from ?? 0;
  const to = panel.to ?? 0;
  const t = easeOut((frame - fps * 0.3) / Math.min(dur * 0.6, fps * 2.4));
  const n = Math.round(from + (to - from) * t);
  const num = n.toLocaleString("en-US");
  const prefix = panel.prefix ?? "";
  const suffix = panel.suffix ?? "";
  const big = Math.round(Math.min(H * 0.3, (W * 0.8) / Math.max(2, String(to.toLocaleString("en-US")).length * 0.62)));
  const label = panel.label ?? "";
  const stampIn = panel.stamp ? easeOut((frame - fps * 0.3 - Math.min(dur * 0.6, fps * 2.4)) / (fps * 0.25)) : 0;
  return (
    <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 45%, #1a140c 0%, #000 78%)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
      {label ? <div style={{ fontFamily: fontOf(label), fontSize: Math.round(big * (isUrdu(label) ? 0.3 : 0.22)), color: INK, opacity: 0.8 * easeOut(frame / (fps * 0.5)), marginBottom: big * 0.05, ...urduStyle(label, 1.4) }}>{label}</div> : null}
      <div style={{ display: "flex", alignItems: "baseline", gap: big * 0.08, direction: isUrdu(suffix) || isUrdu(prefix) ? "rtl" : "ltr" }}>
        {prefix ? <span style={{ fontFamily: fontOf(prefix), fontSize: big * 0.4, color: GOLD }}>{prefix}</span> : null}
        <span style={{ fontFamily: FONTS.serif, fontSize: big, color: GOLD, lineHeight: 1, fontVariantNumeric: "tabular-nums", textShadow: `0 0 40px rgba(232,201,138,0.35)`, direction: "ltr" }}>{num}</span>
        {suffix ? <span style={{ fontFamily: fontOf(suffix), fontSize: big * (isUrdu(suffix) ? 0.45 : 0.36), color: GOLD }}>{suffix}</span> : null}
      </div>
      {panel.stamp ? (
        <div style={{ marginTop: big * 0.12, fontFamily: fontOf(panel.stamp), fontSize: big * 0.24, color: "#111", background: GOLD, padding: "0.1em 0.6em", opacity: stampIn, transform: `scale(${1.6 - 0.6 * stampIn}) rotate(-3deg)`, ...urduStyle(panel.stamp, 1.3) }}>{panel.stamp}</div>
      ) : null}
    </div>
  );
};

// ------------------------------------------------------------------ compare

/** Compare items "label|value": bars grow to their share of the largest value; *label* is the one to look at. */
const ComparePanel: React.FC<{ panel: ScenePanel; dur: number }> = ({ panel, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const rows = (panel.items ?? [])
    .map(split2)
    .map((x) => ({ label: unstar(x.a), accent: accentOf(x.a), value: Number(String(x.b).replace(/[^\d.-]/g, "")) }))
    .filter((x) => x.label && Number.isFinite(x.value))
    .slice(0, 6);
  if (!rows.length) return null;
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  const rtl = rows.some((r) => isUrdu(r.label));
  const anyAccent = rows.some((r) => r.accent);
  const rowH = Math.min(H * 0.12, (H * 0.5) / rows.length);
  const top = H * 0.5 - (rowH * rows.length) / 2 + rowH * 0.3;
  const labelW = W * 0.24;
  const barMax = W * 0.5;
  const side = W * 0.1;
  const step = Math.max(fps * 0.3, (dur - fps * 1.5) / rows.length);
  const fs = Math.round(rowH * 0.36);
  return (
    <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 45%, #15110b 0%, #000 80%)" }}>
      {panel.label ? <div style={{ position: "absolute", top: top - rowH * 0.9, left: side, right: side, textAlign: rtl ? "right" : "left", fontFamily: fontOf(panel.label), fontSize: fs, color: DIM, ...urduStyle(panel.label, 1.3) }}>{panel.label}</div> : null}
      {rows.map((r, i) => {
        const t = easeOut((frame - fps * 0.4 - i * step) / (fps * 0.9));
        const lit = !anyAccent || r.accent;
        const y = top + i * rowH;
        const bw = (barMax * Math.abs(r.value)) / max;
        const shown = Math.round(r.value * t).toLocaleString("en-US") + (panel.suffix ?? "");
        const edge = rtl ? "right" : "left";
        return (
          <React.Fragment key={i}>
            <div style={{ position: "absolute", top: y, height: rowH * 0.62, display: "flex", alignItems: "center", justifyContent: rtl ? "flex-start" : "flex-end", width: labelW, [edge]: side, fontFamily: fontOf(r.label), fontSize: isUrdu(r.label) ? fs * 1.2 : fs, color: lit ? INK : DIM, opacity: Math.min(1, t * 3), ...urduStyle(r.label, 1.2) }}>
              {r.label}
            </div>
            <div style={{ position: "absolute", top: y + rowH * 0.12, height: rowH * 0.38, width: Math.max(2, bw * t), [edge]: side + labelW + W * 0.025, background: lit ? GOLD : "#4a4030", boxShadow: lit ? `0 0 24px rgba(232,201,138,0.35)` : undefined }} />
            <div style={{ position: "absolute", top: y, height: rowH * 0.62, display: "flex", alignItems: "center", [edge]: side + labelW + W * 0.045 + bw * t, fontFamily: fontOf(shown), fontSize: fs * 0.9, color: lit ? GOLD : DIM, opacity: Math.min(1, t * 3), whiteSpace: "nowrap", ...urduStyle(shown, 1.2) }}>
              {shown}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};

export const FilmPanel: React.FC<{ panel: ScenePanel; dur: number }> = ({ panel, dur }) => {
  switch (panel.kind) {
    case "map":
      return <MapPanel panel={panel} dur={dur} />;
    case "timeline":
      return <TimelinePanel panel={panel} dur={dur} />;
    case "counter":
      return <CounterPanel panel={panel} dur={dur} />;
    case "compare":
      return <ComparePanel panel={panel} dur={dur} />;
    default:
      return null;
  }
};
