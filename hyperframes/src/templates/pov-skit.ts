// POV skit: a short acted scene seen through the viewer's eyes (hands, phone, room), with no faces. Each scene is a
// full-screen shot with a gentle handheld drift and a big subtitle that names who speaks.
//   panel.label = speaker ("Ammi", "Beta"); headline = their line (subtext = small stage note)
//   panel.kind "call": an incoming-call screen slides over the shot; panel.title = caller name, headline = their line
//   scene without media: a tip card over the last shot, blurred (bullets = steps)
import { at, brandBar, ctaHtml, esc, fit, mediaTag, mix, plain, readable, rgba, rich, round, SAFE, type TemplateDef, type TimedScene } from "./common.ts";
import { extraTag } from "./extra-media.ts";

export const povSkit: TemplateDef = {
  id: "pov-skit",
  name: "POV skit",
  description:
    "A short acted family/office skit seen through the viewer's eyes (POV: hands, phone, room; no faces). Each scene = one full-screen shot (media) with a big subtitle; panel.label names the speaker (\"Ammi\"), the headline is the line. panel.kind \"call\" slides in an incoming-call screen (panel.title = caller). Scenes without media become tip cards over the blurred last shot.",
  tags: ["skit", "story", "pov", "comedy", "family", "faceless", "relatable", "creator"],
  defaultSceneSec: 3.4,
  ctaSec: 3,
  fonts: { heading: "Sora", body: "Inter" },
  thumbAt(ctx) {
    const s = ctx.scenes[0];
    return s ? round(s.start + Math.min(1.8, s.dur - 0.3)) : 1;
  },
  build(ctx) {
    const p = ctx.pal;
    const acc = readable(p.accent, "#000000", 4.5);
    const css = `
.scene{background:#000;color:#fff}
.scene .shot{position:absolute;inset:-40px;overflow:hidden}
.scene .shot img,.scene .shot video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.scene .vig{position:absolute;inset:0;background:radial-gradient(1200px 1500px at 50% 45%, transparent 55%, rgba(0,0,0,.55));z-index:2}
.scene .sb{position:absolute;left:${SAFE.left - 30}px;right:${SAFE.right - 50}px;bottom:${SAFE.bottom + 10}px;z-index:6;display:flex;flex-direction:column;align-items:flex-start;gap:14px}
.scene .who{display:inline-block;padding:10px 24px;border-radius:12px;background:${p.accent};color:${p.onAccent};font:800 34px/1 var(--fb);letter-spacing:.04em}
.scene .line{background:${rgba("#000000", 0.72)};border-radius:22px;padding:24px 32px;font:800 60px/1.18 var(--fh)}
.scene .line em.acc{color:${acc}}
.scene .note{font:600 32px/1.2 var(--fb);opacity:.8;font-style:italic}
.call .ov{position:absolute;inset:0;z-index:5;background:linear-gradient(180deg, ${rgba("#0B1220", 0.92)}, ${rgba(mix(p.primary, "#000000", 0.5), 0.94)});display:flex;flex-direction:column;align-items:center;padding-top:${SAFE.top + 120}px;gap:26px}
.call .inc{font:600 36px/1 var(--fb);opacity:.75;letter-spacing:.08em}
.call .nm{font:800 92px/1 var(--fh)}
.call .av{width:240px;height:240px;border-radius:50%;background:linear-gradient(140deg,${p.accent},${p.primary});display:flex;align-items:center;justify-content:center;font:800 110px/1 var(--fh);margin-top:30px}
.call .ring{z-index:6;position:absolute;left:50%;top:${SAFE.top + 330}px;width:240px;height:240px;margin-left:-120px;border-radius:50%;border:6px solid ${rgba(p.accent, 0.8)}}
.call .bt{z-index:6;position:absolute;bottom:${SAFE.bottom + 330}px;left:0;right:0;display:flex;justify-content:space-around;padding:0 140px}
.call .bt i{width:150px;height:150px;border-radius:50%;display:block}
.call .bt .no{background:#E5262B}
.call .bt .ok{background:#22C55E}
.tip .shot{filter:blur(18px) brightness(.45)}
.tip .card{position:absolute;left:${SAFE.left - 20}px;right:${SAFE.right - 40}px;top:560px;z-index:6;background:#fff;color:#0B1220;border-radius:30px;padding:56px 50px;box-shadow:0 40px 100px rgba(0,0,0,.5)}
.tip .card h1{font:800 70px/1.12 var(--fh)}
.tip .card h1 em.acc{color:${readable(p.primary, "#FFFFFF", 4.5)}}
.tip .card .sub{margin-top:20px;font:600 40px/1.3 var(--fb);color:#374151}
.tip ol{list-style:none;margin-top:28px;display:flex;flex-direction:column;gap:18px}
.tip li{display:flex;gap:20px;align-items:center;font:700 40px/1.2 var(--fb)}
.tip li b{width:62px;height:62px;flex:none;border-radius:50%;background:${p.primary};color:${p.onPrimary};display:flex;align-items:center;justify-content:center;font:900 34px/1 var(--fb)}
`;
    const sections: string[] = [];
    const L: string[] = [];
    let last: TimedScene["m"];
    const shotOf = (s: TimedScene) => (s.m ? mediaTag(s, "") : last ? extraTag(last, "", s.start, s.dur, `bg-${s.idx}`) : "");
    for (const s of ctx.scenes) {
      const id = `#s${s.idx}`;
      const speaker = plain(s.panel?.label || "");
      const sub = `<div class="sb">${speaker ? `<span class="who">${esc(speaker)}</span>` : ""}<div class="line" style="font-size:${fit(s.headline, 62, 44, 34)}px">${rich(s.headline)}</div>${s.subtext ? `<div class="note">${rich(s.subtext)}</div>` : ""}</div>`;
      if (s.panel?.kind === "call") {
        const caller = plain(s.panel.title || speaker || "Call");
        sections.push(`<section id="s${s.idx}" class="clip scene call" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="shot">${shotOf(s)}</div>
  <div class="ov"><div class="inc">Incoming call&hellip;</div><div class="nm">${esc(caller)}</div><div class="av">${esc(caller.slice(0, 1).toUpperCase())}</div></div>
  <div class="ring"></div>
  <div class="bt"><i class="no"></i><i class="ok"></i></div>
  ${sub}
</section>`);
        L.push(`tl.fromTo("${id} .ov",{y:-1920},{y:0,duration:.45,ease:"power3.out"},${at(s, 0)});`);
        L.push(`tl.fromTo("${id} .ring",{scale:1,opacity:.9},{scale:1.7,opacity:0,duration:.9,repeat:${Math.max(1, Math.floor(s.dur / 0.9) - 1)},ease:"power1.out"},${at(s, 0.4)});`);
        L.push(`tl.fromTo("${id} .bt .ok",{scale:1},{scale:1.12,duration:.3,yoyo:true,repeat:${Math.max(1, Math.floor(s.dur / 0.3) - 2)},ease:"sine.inOut"},${at(s, 0.5)});`);
        L.push(`tl.fromTo("${id} .sb",{y:60,opacity:0},{y:0,opacity:1,duration:.4,ease:"back.out(1.6)"},${at(s, 0.7)});`);
      } else if (s.m || !last) {
        sections.push(`<section id="s${s.idx}" class="clip scene pov" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="shot">${shotOf(s)}</div><div class="vig"></div>
  ${sub}
</section>`);
        // handheld drift: slow push + small sway
        L.push(`tl.fromTo("${id} .shot",{scale:1.04,x:0,y:0},{scale:1.12,x:-18,y:10,duration:${s.dur},ease:"sine.inOut"},${at(s, 0)});`);
        L.push(`tl.fromTo("${id} .shot",{rotation:-.4},{rotation:.4,duration:${round(Math.max(0.8, s.dur / 3))},yoyo:true,repeat:2,ease:"sine.inOut"},${at(s, 0)});`);
        L.push(`if (document.querySelector("${id} .who")) tl.fromTo("${id} .who",{x:-40,opacity:0},{x:0,opacity:1,duration:.3},${at(s, 0.15)});`);
        L.push(`tl.fromTo("${id} .line",{y:40,opacity:0,scale:.96},{y:0,opacity:1,scale:1,duration:.35,ease:"back.out(1.8)"},${at(s, 0.25)});`);
        L.push(`if (document.querySelector("${id} .note")) tl.fromTo("${id} .note",{opacity:0},{opacity:.8,duration:.3},${at(s, 0.6)});`);
      } else {
        const steps = (s.bullets ?? []).slice(0, 3).map((b, i) => `<li><b>${i + 1}</b><span>${rich(b)}</span></li>`).join("");
        sections.push(`<section id="s${s.idx}" class="clip scene tip" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="shot">${shotOf(s)}</div>
  <div class="card"><h1 style="font-size:${fit(s.headline, 72, 50, 26)}px">${rich(s.headline)}</h1>${s.subtext ? `<div class="sub">${rich(s.subtext)}</div>` : ""}${steps ? `<ol>${steps}</ol>` : ""}</div>
</section>`);
        L.push(`tl.fromTo("${id} .card",{y:100,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(s, 0.05)});`);
        L.push(`if (document.querySelector("${id} li")) tl.fromTo("${id} li",{x:-50,opacity:0},{x:0,opacity:1,duration:.3,stagger:${round(Math.max(0.3, Math.min(0.9, (s.dur - 1.2) / 3)))}},${at(s, 0.5)});`);
      }
      if (s.m) last = s.m;
    }
    const body =
      sections.join("\n") +
      "\n" +
      brandBar(ctx, "#FFFFFF", `background:${rgba("#000000", 0.45)};padding:8px 28px 8px 8px;border-radius:999px`) +
      "\n" +
      ctaHtml(ctx, { variant: "minimal", bg: `radial-gradient(1100px 1100px at 50% 40%, ${mix(p.primary, p.dark, 0.3)}, ${p.dark})`, fg: "#FFFFFF", pillBg: p.accent, pillFg: p.onAccent });
    return { css, body, js: L.join("\n") };
  },
};
