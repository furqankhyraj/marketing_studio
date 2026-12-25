// "drawn-story": a story told in one drawn place that changes scene by scene, like "zikr-film", but the place comes with the
// reel as data (templateInput.world, shared/drawn-world.ts) instead of being coded here. Studio draws a new one per reel.
import type { DrawnState, DrawnWorld, TextLook } from "../../../shared/types.ts";
import { EASES, REST, cameraAt } from "../../../shared/drawn-world.ts";
import { at, brandBar, contrast, ctaHtml, esc, mix, onColor, plain, rgba, round, W, type Ctx, type TemplateDef } from "./common.ts";
import { baseFilmCss, isArabic, loop, text } from "./zikr-film-kit.ts";
import { runningText } from "./running-text.ts";

const js = (o: Record<string, unknown>) => JSON.stringify(o);

function panelCss(look: TextLook, panel: string, ink: string): string {
  if (look === "paper") return `background:${panel};border-radius:10px;box-shadow:0 26px 60px rgba(0,0,0,.28);transform:rotate(-.8deg);padding:30px 46px 38px`;
  if (look === "ribbon") return `background:${panel};left:0!important;right:0!important;border-radius:0;padding:26px 90px 34px`;
  if (look === "bare") return `background:radial-gradient(closest-side,${rgba(panel, 0.62)},${rgba(panel, 0.4)} 55%,${rgba(panel, 0)});padding:50px 40px;text-shadow:0 3px 22px ${rgba(panel, 0.9)},0 1px 3px ${rgba(panel, 0.8)};color:${ink}`;
  return `background:${rgba(panel, 0.8)};border-radius:40px;box-shadow:0 22px 60px rgba(0,0,0,.25);padding:28px 44px 36px`;
}

/** The drawing and its movement. Every move is written from a known state, so any frame can be shown on its own. */
export function worldParts(ctx: Ctx, w: DrawnWorld): { html: string; js: string } {
  const out: string[] = [];
  const known = new Map<string, Required<DrawnState>>();
  const props = (s: DrawnState) => ({
    ...(s.x !== undefined ? { x: s.x } : {}),
    ...(s.y !== undefined ? { y: s.y } : {}),
    ...(s.scale !== undefined ? { scale: s.scale } : {}),
    ...(s.rotate !== undefined ? { rotation: s.rotate } : {}),
    ...(s.opacity !== undefined ? { opacity: s.opacity } : {}),
  });
  const layers = w.layers.map((l) => {
    const s = { ...REST, ...l.start };
    known.set(l.id, s);
    const origin = (l.origin ?? [540, 960]).join(" ");
    out.push(`tl.set("#dwl-${l.id}",${js({ svgOrigin: origin, ...props(s) })},0);`);
    if (/class="draw"/.test(l.svg)) out.push(`tl.set("#dwl-${l.id} .draw",{strokeDashoffset:${round(1.01 * (1 - s.draw))}},0);`);
    if (l.idle) {
      const sel = `#dwi-${l.id}`;
      const slow = 1.6 + (l.id.length % 4) * 0.35; // layers don't all move in step
      out.push(`tl.set("${sel}",{svgOrigin:"${origin}"},0);`);
      if (l.idle === "sway") out.push(`tl.set("${sel}",{rotation:-1.6},0);`, loop(sel, "rotation:1.6", slow, ctx.total));
      if (l.idle === "float") out.push(loop(sel, "y:-14", slow, ctx.total));
      if (l.idle === "pulse") out.push(loop(sel, "scale:1.05", slow * 0.7, ctx.total));
      if (l.idle === "twinkle") out.push(loop(sel, "opacity:.45", slow * 0.7, ctx.total));
      if (l.idle === "drift") out.push(`tl.fromTo("${sel}",{x:-40},{x:60,duration:${ctx.total},ease:"none"},0);`);
    }
    return `<g id="dwl-${l.id}"><g id="dwi-${l.id}">${l.svg}</g></g>`;
  });
  for (const m of w.moves) {
    const s = ctx.scenes[m.scene - 1];
    const from = known.get(m.layer);
    if (!s || !from) continue;
    const start = Math.min(s.dur - 0.2, (m.at ?? 0) * s.dur + 0.05);
    const dur = round(Math.max(0.15, Math.min(m.dur ?? Math.min(1.2, s.dur - start), ctx.cta.end - s.start - start)));
    const ease = EASES[m.ease ?? "smooth"];
    const was = Object.fromEntries(Object.keys(m.to).map((k) => [k, from[k as keyof DrawnState]])) as DrawnState;
    if (Object.keys(props(m.to)).length) out.push(`tl.fromTo("#dwl-${m.layer}",${js(props(was))},${js({ ...props(m.to), duration: dur, ease, immediateRender: false })},${at(s, start)});`);
    if (m.to.draw !== undefined) out.push(`tl.fromTo("#dwl-${m.layer} .draw",{strokeDashoffset:${round(1.01 * (1 - from.draw))}},{strokeDashoffset:${round(1.01 * (1 - m.to.draw))},duration:${dur},ease:"${ease}",immediateRender:false},${at(s, start)});`);
    known.set(m.layer, { ...from, ...m.to });
  }
  let cam = cameraAt(undefined);
  out.push(`tl.set("#dw-cam",{svgOrigin:"0 0",x:0,y:0,scale:1},0);`);
  for (const c of w.camera ?? []) {
    const s = ctx.scenes[c.scene - 1];
    if (!s) continue;
    const to = cameraAt(c);
    out.push(`tl.fromTo("#dw-cam",${js(cam)},${js({ ...to, duration: round(Math.min(s.dur, 2.6)), ease: "power2.inOut", immediateRender: false })},${at(s, 0)});`);
    cam = to;
  }
  return {
    html: `<svg class="world" viewBox="0 0 ${W} 1920" preserveAspectRatio="xMidYMid slice"><defs>${w.defs ?? ""}</defs><g id="dw-cam">${layers.join("")}</g></svg>`,
    js: out.join("\n"),
  };
}

/** Shown when a drawn-story reel comes without a drawing: dawn over hills. */
const PLAIN: DrawnWorld = {
  name: "dawn hills",
  device: "",
  layers: [
    { id: "sky", svg: `<rect width="1080" height="1920" fill="#F3C98B"/><circle cx="540" cy="980" r="150" fill="#FFF0C9"/>` },
    { id: "hills", svg: `<path d="M0 1240 Q 280 1060 560 1220 T 1080 1160 V1920 H0 Z" fill="#7D8F5C"/><path d="M0 1440 Q 320 1280 640 1420 T 1080 1380 V1920 H0 Z" fill="#55683F"/>` },
  ],
  moves: [],
  text: { look: "glass", ink: "#FFFFFF", panel: "#23301C", accent: "#FFD27A" },
};

export const drawnStory: TemplateDef = {
  id: "drawn-story",
  name: "Drawn story (new world per reel)",
  description:
    "One drawn place that changes scene by scene, made new for each reel: templateInput.world holds the drawing (SVG layers, moves per scene, camera, text look; see shared/drawn-world.ts). headline = main line (\"|\" = line break, *word* = accent; Arabic with harakat is set in the brand's Quran font), subtext = second line, bullets[0] = reference. Studio's planner draws the world itself when the brand's reel recipe has Drawn stories on.",
  tags: ["story", "drawn", "dhikr", "islamic", "hadith", "transformation", "unique"],
  defaultSceneSec: 4,
  ctaSec: 3.4,
  fonts: { heading: "Inter", body: "Inter" },
  build(ctx: Ctx) {
    const w = ctx.world ?? PLAIN;
    const sf = ctx.brand.scriptFonts;
    let arabicFamily = `"Amiri Quran","Amiri","Noto Naskh Arabic",serif`;
    let fontFace = "";
    if (sf?.arabic && /^https?:\/\//i.test(sf.arabic)) {
      const ext = sf.arabic.toLowerCase().match(/\.(ttf|otf|woff2?)(?:\?|$)/)?.[1] ?? "ttf";
      ctx.assets.push({ name: `arabic.${ext}`, src: sf.arabic });
      fontFace = `@font-face{font-family:"Brand Arabic";src:url(./assets/arabic.${ext});font-display:block;size-adjust:${Math.max(150, Number(sf.arabicScale) || 0)}%}`;
      arabicFamily = `"Brand Arabic",${arabicFamily}`;
    }
    const { look, panel } = w.text;
    const ink = contrast(w.text.ink, panel) >= 4.5 ? w.text.ink : onColor(panel);
    const accent = contrast(w.text.accent, panel) >= 3 ? w.text.accent : ink;
    const world = worldParts(ctx, w);
    const css = `${fontFace}${baseFilmCss(arabicFamily)}
.say{left:80px;right:80px;color:${ink};${panelCss(look, panel, ink)}}
.say.top{top:262px}.say.low{bottom:660px}
.say .acc{color:${accent}}
.say .sub{margin-top:6px;opacity:.95}
.say .ref{margin-top:14px;font:700 32px/1.4 var(--fb);color:${accent};border:2px solid ${rgba(accent, 0.65)};border-radius:999px;padding:2px 28px 8px;text-shadow:none}
#cta .ctext,#cta .eyebrow{color:${ink}}
#cta .clogo{background:#fff}#cta .clogo img{padding:0;object-fit:cover}`;
    const out: string[] = [world.js];
    const texts = ctx.scenes.map((s, i) => {
      const sel = `#s${s.idx}`;
      // the hook stands there from the very first frame; later texts come in
      if (i && s.headline?.trim()) out.push(`tl.fromTo("${sel} .say",{opacity:0},{opacity:1,duration:.25},${at(s, 0)});tl.fromTo("${sel} .in",{y:26,opacity:0},{y:0,opacity:1,duration:.4,ease:"power3.out",stagger:.16},${at(s, 0.08)});`);
      // the last text stays until the end card covers it
      if (i < ctx.scenes.length - 1) out.push(`tl.to("${sel}",{opacity:0,duration:.2},${at(s, s.dur - 0.2)});`);
      const ref = plain(s.bullets?.[0]).trim();
      const inner = s.headline?.trim()
        ? `<div class="box say ${w.text.low?.includes(i + 1) ? "low" : "top"}">${isArabic(s.headline) ? text(s.headline, 72, 44, 24) : text(s.headline, 112, 66, 15)}${text(s.subtext, 58, 42, 28, "sub")}${ref ? `<div class="in ref">${esc(ref)}</div>` : ""}</div>`
        : "";
      return `<section id="s${s.idx}" class="clip scene" data-start="${s.start}" data-duration="${s.dur}" data-track-index="3">${inner}</section>`;
    });
    const run = runningText(ctx, texts);
    out.push(run.js);
    const pill = contrast(accent, panel) >= 3 ? accent : ink;
    const body = `<div id="bg" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="0">${world.html}</div>
${texts.join("\n")}
${run.html}
${brandBar(ctx, "#1E2A2F", `background:${rgba("#FFFFFF", 0.82)};padding:8px 28px 8px 8px;border-radius:999px`)}
${ctaHtml(ctx, { variant: "minimal", bg: rgba(mix(panel, onColor(ink), 0.25), 0.8), fg: ink, pillBg: pill, pillFg: onColor(pill, panel) })}`;
    return { css: css + run.css + `\n#root{width:${W}px}`, body, js: out.join("\n") };
  },
  thumbAt: (ctx) => round(Math.max(0.5, (ctx.scenes[0]?.dur ?? 3) - 0.5)),
};
