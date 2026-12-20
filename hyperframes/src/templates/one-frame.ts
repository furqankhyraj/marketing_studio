// One frame: the whole reel is one locked frame (a canvas on a wall); each scene's picture paints over the last one
// in place with a brush stroke, no cuts. Made for "plain -> styled" transformations (name in truck art, sketch -> render).
//   scene with media: its picture brush-paints over the canvas; panel.stamp = a red stamp across it ("GHALAT")
//   scene without media: the canvas keeps the last picture, only the words change
//   headline/subtext = small caption under the canvas; bullets = numbered steps there
import { at, brandBar, ctaHtml, esc, fit, mix, readable, rgba, rich, round, SAFE, type TemplateDef } from "./common.ts";

const CANVAS = 900;
const TOP = SAFE.top + 70;

export const oneFrame: TemplateDef = {
  id: "one-frame",
  name: "One frame",
  description:
    "The whole reel is one locked frame: a canvas where each scene's picture brush-paints over the last one in place (no cuts), with a short caption or numbered steps under it. panel.stamp puts a red stamp across a picture (e.g. a wrong AI result). Best for plain → styled transformations: a name in truck art, sketch → render, photo → painting.",
  tags: ["transformation", "one-frame", "art", "design", "before-after", "creator", "satisfying"],
  defaultSceneSec: 3.6,
  ctaSec: 3,
  fonts: { heading: "Sora", body: "Inter" },
  thumbAt(ctx) {
    const s = ctx.scenes[1] ?? ctx.scenes[0];
    return s ? round(s.start + Math.min(1.6, s.dur - 0.3)) : 1;
  },
  build(ctx) {
    const p = ctx.pal;
    const acc = readable(p.accent, p.dark, 4.5);
    const end = ctx.cta.start;
    const pics = ctx.scenes.filter((s) => s.m);
    const css = `
#frame{background:${mix(p.dark, "#1B140C", 0.4)};z-index:1}
#frame .wall{position:absolute;inset:0;background:
 radial-gradient(900px 700px at 50% 30%, ${rgba("#FFFFFF", 0.07)}, transparent 70%),
 repeating-linear-gradient(90deg, ${rgba("#000000", 0.08)} 0 2px, transparent 2px 9px)}
#frame .cv{position:absolute;left:${(1080 - CANVAS) / 2}px;top:${TOP}px;width:${CANVAS}px;height:${CANVAS}px;border-radius:18px;overflow:hidden;background:#FAF7F0;
 box-shadow:0 0 0 18px #F1E7D2,0 0 0 22px ${rgba("#000000", 0.35)},0 50px 110px rgba(0,0,0,.6)}
#frame .ly{position:absolute;inset:0}
#frame .ly img,#frame .ly video{width:100%;height:100%;object-fit:contain;background:#FAF7F0}
#frame .brush{position:absolute;top:-10%;height:120%;width:180px;left:-200px;opacity:0;
 background:linear-gradient(90deg, transparent, ${rgba(p.accent, 0.85)} 30%, ${rgba("#FFFFFF", 0.9)} 50%, ${rgba(p.accent, 0.85)} 70%, transparent);
 filter:blur(6px);transform:skewX(-12deg)}
#frame .stamp{position:absolute;left:50%;top:50%;padding:18px 44px;border:10px solid #E5262B;border-radius:18px;color:#E5262B;
 font:900 96px/1 var(--fh);letter-spacing:.08em;transform:translate(-50%,-50%) rotate(-14deg);opacity:0;background:${rgba("#FFFFFF", 0.65)}}
.tx{color:#fff;z-index:10}
.tx .cap{position:absolute;left:${SAFE.left - 10}px;right:${SAFE.right - 30}px;top:${TOP + CANVAS + 70}px;text-align:center}
.tx h1{font:800 58px/1.18 var(--fh)}
.tx h1 em.acc{color:${acc}}
.tx .sub{margin-top:16px;font:600 38px/1.3 var(--fb);opacity:.88}
.tx ol{list-style:none;margin-top:22px;display:flex;flex-direction:column;gap:14px;text-align:left}
.tx li{display:flex;gap:18px;align-items:center;font:700 36px/1.2 var(--fb)}
.tx li b{width:54px;height:54px;flex:none;border-radius:50%;background:${p.accent};color:${p.onAccent};display:flex;align-items:center;justify-content:center;font:900 30px/1 var(--fb)}
`;
    const layers = pics
      .map((s) => {
        const tag = s.m!.kind === "video"
          ? `<video id="vid-${s.idx}" src="${s.m!.path}" muted playsinline data-start="${s.start}" data-duration="${round(end - s.start)}" data-track-index="3"></video>`
          : `<img src="${s.m!.path}" alt="" />`;
        return `<div class="ly" id="ly${s.idx}">${tag}${s.panel?.stamp ? `<div class="stamp">${esc(s.panel.stamp)}</div>` : ""}</div>`;
      })
      .join("");
    const frame = `<section id="frame" class="clip" data-start="0" data-duration="${end}" data-track-index="1">
  <div class="wall"></div>
  <div class="cv">${layers}<div class="brush"></div></div>
</section>`;
    const L: string[] = [];
    L.push(`tl.fromTo("#frame .cv",{scale:.94,opacity:0},{scale:1,opacity:1,duration:.5,ease:"power3.out"},0);`);
    pics.forEach((s, i) => {
      const id = `#ly${s.idx}`;
      if (i === 0) {
        L.push(`tl.set("${id}",{clipPath:"inset(0 0 0 0)"},0);`);
      } else {
        const t = s.start;
        // brush paints the new picture over the old one, left to right
        L.push(`tl.set("${id}",{clipPath:"inset(0 100% 0 0)"},0);`);
        L.push(`tl.to("${id}",{clipPath:"inset(0 0% 0 0)",duration:1.1,ease:"power1.inOut"},${round(t)});`);
        L.push(`tl.fromTo("#frame .brush",{left:-200,opacity:1},{left:${CANVAS + 20},opacity:1,duration:1.1,ease:"power1.inOut",immediateRender:false},${round(t)});`);
        L.push(`tl.set("#frame .brush",{opacity:0},${round(t + 1.12)});`);
        // an earlier stamp goes away when the next picture paints in
        const prev = pics[i - 1];
        if (prev.panel?.stamp) L.push(`tl.to("#ly${prev.idx} .stamp",{opacity:0,duration:.2},${round(t)});`);
      }
      if (s.panel?.stamp) L.push(`tl.fromTo("${id} .stamp",{scale:2.4,opacity:0},{scale:1,opacity:1,duration:.3,ease:"power4.in"},${at(s, i === 0 ? 0.5 : 1.25)});`);
    });
    // a slow push-in on the frame keeps it alive
    L.push(`tl.fromTo("#frame .cv",{y:0},{y:-14,duration:${round(end)},ease:"sine.inOut"},0);`);
    const texts = ctx.scenes
      .map((s) => {
        const steps = (s.bullets ?? []).slice(0, 3).map((b, i) => `<li><b>${i + 1}</b><span>${rich(b)}</span></li>`).join("");
        return `<section id="s${s.idx}" class="clip tx" data-start="${s.start}" data-duration="${s.dur}" data-track-index="2">
  <div class="cap"><h1 style="font-size:${fit(s.headline, 60, 42, 30)}px">${rich(s.headline)}</h1>${s.subtext ? `<div class="sub">${rich(s.subtext)}</div>` : ""}${steps ? `<ol>${steps}</ol>` : ""}</div>
</section>`;
      })
      .join("\n");
    for (const s of ctx.scenes) {
      const id = `#s${s.idx}`;
      const lead = s.m && s.idx > 0 ? 0.9 : 0.1;
      L.push(`tl.fromTo("${id} h1",{y:30,opacity:0},{y:0,opacity:1,duration:.4,ease:"power3.out"},${at(s, lead)});`);
      L.push(`if (document.querySelector("${id} .sub")) tl.fromTo("${id} .sub",{opacity:0},{opacity:.88,duration:.35},${at(s, lead + 0.3)});`);
      L.push(`if (document.querySelector("${id} li")) tl.fromTo("${id} li",{x:-40,opacity:0},{x:0,opacity:1,duration:.3,stagger:${round(Math.max(0.3, Math.min(0.9, (s.dur - 1.5) / 3)))}},${at(s, lead + 0.4)});`);
    }
    const body =
      frame +
      "\n" +
      texts +
      "\n" +
      brandBar(ctx, "#FFFFFF", `background:${rgba("#000000", 0.45)};padding:8px 28px 8px 8px;border-radius:999px`) +
      "\n" +
      ctaHtml(ctx, { variant: "minimal", bg: `radial-gradient(1100px 1100px at 50% 40%, ${mix(p.primary, p.dark, 0.3)}, ${p.dark})`, fg: "#FFFFFF", pillBg: p.accent, pillFg: p.onAccent });
    return { css, body, js: L.join("\n") };
  },
};
