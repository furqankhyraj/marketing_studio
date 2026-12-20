// Slider compare: full-screen before/after photos with a drag handle that sweeps across, like a phone "compare"
// slider. Made for room makeovers, photo edits and any "one line changed this" transformation.
//   scene with media (= AFTER) and panel.items[0] = BEFORE image URL: the slider round; panel.title = "Before|After" labels
//   scene with panel.kind "prompt": the prompt types into a prompt box over the last photo (items[0] or headline = prompt)
//   other scenes: a tip caption over the last photo (headline + subtext)
import { at, brandBar, ctaHtml, esc, fit, mediaTag, mix, plain, readable, rgba, rich, round, SAFE, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";
import { extraMedia, extraTag } from "./extra-media.ts";

const MONO = `"JetBrains Mono","SFMono-Regular",Menlo,monospace`;

function labels(s: TimedScene): [string, string] {
  const [a, b] = plain(s.panel?.title || "").split("|").map((x) => x.trim());
  return [a || "Before", b || "After"];
}

export const sliderCompare: TemplateDef = {
  id: "slider-compare",
  name: "Slider compare",
  description:
    "Full-screen before/after with a drag handle that sweeps left and right over the photo (result first). A scene's media is the AFTER photo, panel.items[0] the BEFORE photo URL, panel.title the labels (\"Pehle|Baad\"); more slider scenes = more rounds. panel.kind \"prompt\" types the prompt into a box; other scenes are tip captions over the last photo.",
  tags: ["before-after", "slider", "transformation", "makeover", "edit", "comparison", "creator"],
  defaultSceneSec: 4,
  ctaSec: 3,
  fonts: { heading: "Sora", body: "Inter" },
  thumbAt(ctx) {
    const s = ctx.scenes[0];
    return s ? round(s.start + Math.min(1.3, s.dur * 0.4)) : 1;
  },
  build(ctx) {
    const p = ctx.pal;
    const acc = readable(p.accent, p.dark, 4.5);
    const css = `
.scene{background:#111;color:#fff}
.scene .ph{position:absolute;inset:0;overflow:hidden}
.scene .ph img,.scene .ph video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.sl .aft{clip-path:inset(0 0 0 100%)}
.sl .hd{position:absolute;top:0;bottom:0;left:1080px;width:8px;margin-left:-4px;background:#fff;box-shadow:0 0 24px rgba(0,0,0,.5);z-index:5}
.sl .kn{position:absolute;left:50%;top:50%;width:120px;height:120px;margin:-60px 0 0 -60px;border-radius:50%;background:#fff;color:#111;display:flex;align-items:center;justify-content:center;font:900 50px/1 var(--fb);box-shadow:0 10px 34px rgba(0,0,0,.45)}
.sl .tag{position:absolute;top:${SAFE.top + 40}px;padding:14px 26px;border-radius:12px;font:800 34px/1 var(--fb);letter-spacing:.06em;z-index:6}
.sl .tb{left:${SAFE.left - 40}px;background:${rgba("#000000", 0.6)};color:#fff}
.sl .ta{right:${SAFE.right - 40}px;background:${p.accent};color:${p.onAccent}}
.scene .shade{position:absolute;left:0;right:0;bottom:0;height:900px;background:linear-gradient(180deg,transparent,${rgba(p.dark, 0.85)} 70%);z-index:4}
.scene .cap{position:absolute;left:${SAFE.left - 20}px;right:${SAFE.right - 40}px;bottom:${SAFE.bottom + 20}px;z-index:7}
.scene .cap h1{font:800 64px/1.12 var(--fh);text-shadow:0 4px 24px rgba(0,0,0,.5)}
.scene .cap h1 em.acc{color:${acc}}
.scene .cap .sub{margin-top:18px;font:600 40px/1.3 var(--fb);opacity:.92}
.tp .ph{filter:blur(16px) brightness(.5);transform:scale(1.08)}
.tp .pbox{position:absolute;left:${SAFE.left - 30}px;right:${SAFE.right - 50}px;top:620px;border-radius:30px;background:${rgba("#0B1220", 0.86)};border:3px solid ${rgba(p.accent, 0.6)};padding:40px 44px;box-shadow:0 30px 90px rgba(0,0,0,.5);z-index:6}
.tp .pl{display:flex;align-items:center;gap:14px;font:800 26px/1 ${MONO};letter-spacing:.2em;color:${acc};margin-bottom:24px}
.tp .pl i{width:16px;height:16px;border-radius:50%;background:${p.accent};box-shadow:0 0 16px ${p.accent};display:block}
.tp .pt{font:600 38px/1.45 ${MONO};color:#fff}
.tp .send{margin-top:30px;margin-left:auto;width:96px;height:96px;border-radius:50%;background:${p.accent};color:${p.onAccent};display:flex;align-items:center;justify-content:center;font:900 46px/1 var(--fb)}
.tp .cap{bottom:auto;top:${SAFE.top + 60}px}
`;
    const sections: string[] = [];
    const L: string[] = [];
    let last: { path: string; kind: "image" | "video" } | undefined;
    let n = 0;
    const bg = (s: TimedScene) => (last ? extraTag(last, "", s.start, s.dur, `bg-${s.idx}`) : "");
    for (const s of ctx.scenes) {
      const id = `#s${s.idx}`;
      const before = s.m ? extraMedia(ctx, s.panel?.items?.[0], `before-${s.idx + 1}`) : undefined;
      if (s.m && before) {
        n++;
        const [lb, la] = labels(s);
        sections.push(`<section id="s${s.idx}" class="clip scene sl" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="ph bef">${extraTag(before, "", s.start, s.dur, `bef-${s.idx}`)}</div>
  <div class="ph aft">${mediaTag(s, "")}</div>
  <div class="hd"><div class="kn">&#8596;</div></div>
  <div class="tag tb">${esc(lb)}</div><div class="tag ta">${esc(la)}</div>
  ${s.headline ? `<div class="shade"></div><div class="cap"><h1 style="font-size:${fit(s.headline, 66, 46, 30)}px">${rich(s.headline)}</h1>${s.subtext ? `<div class="sub">${rich(s.subtext)}</div>` : ""}</div>` : ""}
</section>`);
        // sweep: before shown -> handle crosses to the left (after) -> back to 70% -> settles at 0 (after)
        const d = s.dur;
        const k = [0.15, Math.min(1.6, d * 0.35), Math.min(2.6, d * 0.58), Math.min(3.4, d * 0.8)];
        const pos = n % 2 ? [1080, 60, 620, 0] : [1080, 300, 820, 0];
        const clip = (x: number) => `inset(0 0 0 ${round((x / 1080) * 100)}%)`;
        L.push(`tl.set("${id} .aft",{clipPath:"${clip(pos[0])}"},${at(s, 0)});tl.set("${id} .hd",{left:${pos[0]}},${at(s, 0)});`);
        for (let i = 1; i < pos.length; i++) {
          const t0 = k[i - 1];
          const dt = round(Math.max(0.3, k[i] - k[i - 1]));
          L.push(`tl.to("${id} .aft",{clipPath:"${clip(pos[i])}",duration:${dt},ease:"power2.inOut"},${at(s, t0)});`);
          L.push(`tl.to("${id} .hd",{left:${pos[i]},duration:${dt},ease:"power2.inOut"},${at(s, t0)});`);
        }
        L.push(`tl.to("${id} .hd",{opacity:0,duration:.25},${at(s, Math.min(d - 0.3, k[3] + 0.05))});`);
        L.push(`tl.fromTo("${id} .tag",{y:-30,opacity:0},{y:0,opacity:1,duration:.35,stagger:.15},${at(s, 0.1)});`);
        L.push(`if (document.querySelector("${id} .cap")) tl.fromTo("${id} .cap",{y:40,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(s, 0.4)});`);
        L.push(`tl.fromTo("${id} .ph",{scale:1.06},{scale:1,duration:${d},ease:"none"},${at(s, 0)});`);
        last = s.m;
      } else if (s.panel?.kind === "prompt") {
        const prompt = plain(s.panel.items?.[0] || s.subtext || s.headline);
        sections.push(`<section id="s${s.idx}" class="clip scene tp" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="ph">${s.m ? mediaTag(s, "") : bg(s)}</div>
  <div class="cap"><h1 style="font-size:${fit(s.headline, 64, 46, 28)}px">${rich(s.headline)}</h1></div>
  <div class="pbox"><div class="pl"><i></i>PROMPT</div><div class="pt">${esc(prompt)}</div><div class="send">&#10148;</div></div>
</section>`);
        L.push(`tl.fromTo("${id} .pbox",{y:80,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(s, 0.05)});`);
        L.push(`tl.fromTo("${id} .pt",{clipPath:"inset(0 0 100% 0)"},{clipPath:"inset(0 0 0% 0)",duration:${round(Math.min(s.dur * 0.55, Math.max(0.8, prompt.length / 60)))},ease:"none"},${at(s, 0.35)});`);
        L.push(`tl.fromTo("${id} .send",{scale:1},{scale:.82,duration:.12,yoyo:true,repeat:1},${at(s, Math.max(0.6, s.dur - 0.7))});`);
        L.push(`tl.fromTo("${id} .cap",{y:-30,opacity:0},{y:0,opacity:1,duration:.4},${at(s, 0.15)});`);
        if (s.m) last = s.m;
      } else {
        sections.push(`<section id="s${s.idx}" class="clip scene tc" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="ph">${s.m ? mediaTag(s, "") : bg(s)}</div>
  <div class="shade"></div>
  <div class="cap"><h1 style="font-size:${fit(s.headline, 70, 48, 28)}px">${rich(s.headline)}</h1>${s.subtext ? `<div class="sub">${rich(s.subtext)}</div>` : ""}</div>
</section>`);
        L.push(`tl.fromTo("${id} .ph",{scale:1.12},{scale:1.02,duration:${s.dur},ease:"none"},${at(s, 0)});`);
        L.push(`tl.fromTo("${id} .cap h1",{y:50,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(s, 0.15)});`);
        L.push(`if (document.querySelector("${id} .cap .sub")) tl.fromTo("${id} .cap .sub",{y:30,opacity:0},{y:0,opacity:1,duration:.4},${at(s, 0.45)});`);
        if (s.m) last = s.m;
      }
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
