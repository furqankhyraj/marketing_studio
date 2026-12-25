// A drawn world: the picture side of a "drawn-story" reel. The writer draws a new one for each reel as plain data (SVG
// layers plus where each layer goes scene by scene), so every reel gets its own place, object and movement while the
// text, voice, end card and safety rules stay the same. Data only: no scripts, no outside files, no text in the drawing.
// Used by the template (hyperframes) and by the server's own look at the drawing before it is rendered.

import type { DrawnCamera, DrawnEase, DrawnIdle, DrawnLayer, DrawnMove, DrawnState, DrawnWorld, TextLook } from "./types.ts";

export const IDLES: readonly DrawnIdle[] = ["sway", "float", "pulse", "twinkle", "drift"];
export const EASES: Record<DrawnEase, string> = { smooth: "power2.inOut", out: "power3.out", in: "power2.in", spring: "back.out(1.7)", linear: "none" };
export const TEXT_LOOKS: readonly TextLook[] = ["bare", "paper", "glass", "ribbon"];
export const MAX_LAYERS = 40;
const MAX_SVG = 60_000;
const TAGS = new Set(["g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "lineargradient", "radialgradient", "stop", "clippath", "mask"]);
const REAL: Record<string, string> = { lineargradient: "linearGradient", radialgradient: "radialGradient", clippath: "clipPath" };
const ATTRS = new Set(
  "id class d cx cy r rx ry x y x1 y1 x2 y2 fx fy width height points transform fill fill-opacity fill-rule clip-rule clip-path mask opacity stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray offset stop-color stop-opacity gradientUnits gradientTransform spreadMethod clipPathUnits maskUnits maskContentUnits".split(" "),
);
const clean = (id: string) => id.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 40);

/** Only drawing tags and attributes survive; ids get a prefix so they can't touch the reel's own elements. Unclosed tags are closed. */
export function safeSvg(raw: unknown): string {
  const src = String(raw ?? "").replace(/<!--[\s\S]*?-->/g, "").slice(0, MAX_SVG);
  const open: string[] = [];
  let out = "";
  for (const m of src.matchAll(/<(\/?)([a-zA-Z]+)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
    const low = m[2].toLowerCase();
    if (!TAGS.has(low)) continue;
    const tag = REAL[low] ?? low;
    if (m[1]) {
      const i = open.lastIndexOf(tag);
      if (i < 0) continue;
      while (open.length > i) out += `</${open.pop()}>`;
      continue;
    }
    let attrs = "";
    let drawn = false;
    const seen = new Set<string>(); // an attribute written twice makes the whole picture unreadable
    for (const a of m[3].matchAll(/([a-zA-Z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const name = a[1];
      let v = (a[2] ?? a[3] ?? "").trim();
      if (!ATTRS.has(name) || seen.has(name) || /[<>]|javascript:|&#/i.test(v)) continue;
      if (name === "class") {
        if (!v.split(/\s+/).includes("draw")) continue;
        drawn = true;
        v = "draw";
      }
      if (name === "id") v = `dw-${clean(v)}`;
      if (/url\(/i.test(v)) {
        const ref = v.match(/^url\(\s*["']?#([\w-]+)["']?\s*\)$/);
        if (!ref) continue;
        v = `url(#dw-${clean(ref[1])})`;
      }
      seen.add(name);
      attrs += ` ${name}="${v.replace(/&(?!amp;)/g, "&amp;").replace(/"/g, "&quot;")}"`;
    }
    if (drawn) attrs = `${attrs.replace(/ stroke-dasharray="[^"]*"/, "")} pathLength="1" stroke-dasharray="1.01"`;
    if (m[4]) out += `<${tag}${attrs}/>`;
    else {
      out += `<${tag}${attrs}>`;
      open.push(tag);
    }
  }
  while (open.length) out += `</${open.pop()}>`;
  return out;
}

const num = (v: unknown, lo: number, hi: number): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.max(lo, Math.min(hi, n)) * 1000) / 1000 : undefined;
};
function state(v: any): DrawnState {
  const s = { x: num(v?.x, -2200, 2200), y: num(v?.y, -2200, 2200), scale: num(v?.scale, 0, 6), rotate: num(v?.rotate, -1080, 1080), opacity: num(v?.opacity, 0, 1), draw: num(v?.draw, 0, 1) };
  return Object.fromEntries(Object.entries(s).filter(([, x]) => x !== undefined)) as DrawnState;
}
const hex = (v: unknown, d: string) => (/^#[0-9a-f]{6}$/i.test(String(v ?? "")) ? String(v) : d);

/** The writer's drawing, checked: unknown fields and unsafe markup are dropped. Undefined when nothing can be drawn. */
export function normalizeWorld(v: any, scenes: number): DrawnWorld | undefined {
  if (!v || typeof v !== "object" || !Array.isArray(v.layers)) return undefined;
  const ids = new Set<string>();
  const layers: DrawnLayer[] = [];
  for (const l of v.layers.slice(0, MAX_LAYERS)) {
    const id = clean(String(l?.id ?? ""));
    const svg = safeSvg(l?.svg);
    if (!id || ids.has(id) || !svg) continue;
    ids.add(id);
    const o = Array.isArray(l.origin) ? [num(l.origin[0], -500, 1600), num(l.origin[1], -500, 2500)] : [];
    layers.push({
      id,
      svg,
      ...(o[0] !== undefined && o[1] !== undefined ? { origin: [o[0], o[1]] as [number, number] } : {}),
      ...(l.start ? { start: state(l.start) } : {}),
      ...(IDLES.includes(l.idle) ? { idle: l.idle } : {}),
    });
  }
  if (layers.length < 2) return undefined;
  const sceneNo = (n: unknown) => {
    const k = Math.round(Number(n));
    return k >= 1 && k <= scenes ? k : undefined;
  };
  const moves: DrawnMove[] = [];
  for (const m of (Array.isArray(v.moves) ? v.moves : []).slice(0, 160)) {
    const scene = sceneNo(m?.scene);
    const layer = clean(String(m?.layer ?? ""));
    const to = state(m?.to);
    if (!scene || !ids.has(layer) || !Object.keys(to).length) continue;
    const at = num(m.at, 0, 0.95);
    const dur = num(m.dur, 0.1, 12);
    moves.push({ scene, layer, to, ...(at !== undefined ? { at } : {}), ...(dur !== undefined ? { dur } : {}), ...(m.ease in EASES ? { ease: m.ease } : {}) });
  }
  moves.sort((a, b) => a.scene - b.scene || (a.at ?? 0) - (b.at ?? 0));
  const camera: DrawnCamera[] = [];
  for (const c of Array.isArray(v.camera) ? v.camera : []) {
    const scene = sceneNo(c?.scene);
    if (scene && !camera.some((x) => x.scene === scene)) camera.push({ scene, x: num(c.x, 0, 1080) ?? 540, y: num(c.y, 0, 1920) ?? 960, zoom: num(c.zoom, 1, 3) ?? 1 });
  }
  camera.sort((a, b) => a.scene - b.scene);
  const t = v.text ?? {};
  const low = [...new Set((Array.isArray(t.low) ? t.low : []).map(sceneNo).filter(Boolean))] as number[];
  const defs = safeSvg(v.defs);
  return {
    name: String(v.name ?? "").trim().slice(0, 80) || "drawn world",
    device: String(v.device ?? "").trim().slice(0, 160),
    ...(defs ? { defs } : {}),
    layers,
    moves,
    ...(camera.length ? { camera } : {}),
    text: { look: TEXT_LOOKS.includes(t.look) ? t.look : "glass", ink: hex(t.ink, "#FFFFFF"), panel: hex(t.panel, "#10202A"), accent: hex(t.accent, "#FFD27A"), ...(low.length ? { low } : {}) },
  };
}

export const REST: Required<DrawnState> = { x: 0, y: 0, scale: 1, rotate: 0, opacity: 1, draw: 1 };
/** The camera as a transform: the point it looks at goes to the middle, and the picture always covers the frame. */
export function cameraAt(c: { x: number; y: number; zoom: number } | undefined): { x: number; y: number; scale: number } {
  if (!c) return { x: 0, y: 0, scale: 1 };
  const z = Math.max(1, c.zoom);
  const place = (p: number, size: number) => Math.round(Math.min(0, Math.max(size - size * z, size / 2 - p * z)));
  return { x: place(c.x, 1080), y: place(c.y, 1920), scale: z };
}

/** The whole drawing as it stands at the end of scene n (1 = first), as one still SVG. */
export function stillSvg(w: DrawnWorld, n: number): string {
  const cam = cameraAt([...(w.camera ?? [])].reverse().find((c) => c.scene <= n));
  const body = w.layers.map((l) => {
    const s = { ...REST, ...l.start };
    for (const m of w.moves) if (m.layer === l.id && m.scene <= n) Object.assign(s, m.to);
    const [ox, oy] = l.origin ?? [540, 960];
    const svg = s.draw >= 0.5 ? l.svg.replace(/ pathLength="1" stroke-dasharray="1.01"/g, "") : l.svg.replace(/ class="draw"/g, ' display="none"');
    return `<g opacity="${s.opacity}" transform="translate(${s.x + ox} ${s.y + oy}) rotate(${s.rotate}) scale(${s.scale}) translate(${-ox} ${-oy})">${svg}</g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" width="1080" height="1920"><defs>${w.defs ?? ""}</defs><g transform="translate(${cam.x} ${cam.y}) scale(${cam.scale})">${body.join("")}</g></svg>`;
}
