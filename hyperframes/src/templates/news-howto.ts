// News + how-to: a platform/tool news story told as a breaking-news card, rule cards, then the fix shown on a phone
// (screen recording or screenshot in a phone frame), then a tip card. Made for "Instagram ka naya rule" style reels.
//   scene.panel.kind "news": the breaking card. panel.label = date/kicker ("2 DEC 2026"), subtext = source line
//   scene with media (no panel):  the phone shows the media; headline = step above it, subtext = small note under it
//   other scenes:                  numbered rule/tip cards (bullets = chips)
import { at, brandBar, ctaHtml, esc, fit, mediaTag, mix, plain, readable, rgba, rich, round, SAFE, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";

const PHONE_W = 600;
const PHONE_H = 1230;

function newsSection(ctx: Ctx, s: TimedScene): string {
  const kicker = plain(s.panel?.label || "");
  // with a clip/screen the story's real picture fills the frame (sharp) and the card sits on top of it; the paper
  // background used to be painted over the clip, hiding it (20 Dec 2026)
  return `<section id="s${s.idx}" class="clip scene nw${s.m ? " has-m" : ""}" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  ${s.m ? `<div class="nbg">${mediaTag(s, "cover")}</div>` : `<div class="lines"></div>`}
  <div class="ncard">
    <div class="ntop"><span class="live"><i></i>NEWS</span>${kicker ? `<span class="kick">${esc(kicker)}</span>` : ""}</div>
    <h1 style="font-size:${fit(s.headline, 104, 64, 22)}px">${rich(s.headline)}</h1>
    ${s.subtext ? `<div class="src">${rich(s.subtext)}</div>` : ""}
  </div>
  <div class="ticker"><div class="tk">${Array(6).fill(`<span>${esc(plain(s.headline))}</span>`).join("")}</div></div>
</section>`;
}

function phoneSection(ctx: Ctx, s: TimedScene): string {
  return `<section id="s${s.idx}" class="clip scene ph" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="glow"></div>
  <div class="step"><h2 style="font-size:${fit(s.headline, 64, 44, 26)}px">${rich(s.headline)}</h2></div>
  <div class="phone"><div class="scr">${mediaTag(s, "cover")}</div><div class="notch"></div></div>
  ${s.subtext ? `<div class="note">${rich(s.subtext)}</div>` : ""}
</section>`;
}

function cardSection(ctx: Ctx, s: TimedScene, n: number): string {
  const chips = (s.bullets ?? []).slice(0, 4).map((b) => `<span class="chip">${rich(b)}</span>`).join("");
  return `<section id="s${s.idx}" class="clip scene rc" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="lines"></div>
  <div class="rcard">
    <div class="num">${n}</div>
    <h1 style="font-size:${fit(s.headline, 92, 56, 24)}px">${rich(s.headline)}</h1>
    ${s.subtext ? `<div class="sub">${rich(s.subtext)}</div>` : ""}
    ${chips ? `<div class="chips">${chips}</div>` : ""}
  </div>
</section>`;
}

export const newsHowto: TemplateDef = {
  id: "news-howto",
  name: "News + how-to",
  description:
    "A platform or tool news story: a breaking-news card (panel.kind \"news\", label = date, subtext = source), numbered rule cards, then the fix shown on a phone (a scene with a screen recording or screenshot as media), and a tip card. Use for new rules, updates and launches with a 'do this now' step.",
  tags: ["news", "update", "how-to", "tutorial", "screen-recording", "phone", "creator"],
  defaultSceneSec: 3.6,
  ctaSec: 3,
  fonts: { heading: "Archivo Black", body: "Inter" },
  thumbAt(ctx) {
    const s = ctx.scenes[0];
    return s ? round(s.start + Math.min(1.6, s.dur - 0.3)) : 1;
  },
  build(ctx) {
    const p = ctx.pal;
    const red = "#E5262B";
    const acc = readable(p.accent, "#FFFFFF", 3);
    const css = `
.scene{color:#0B1220}
.scene .lines{position:absolute;inset:0;background:#F4F1EA;background-image:repeating-linear-gradient(0deg, transparent 0 58px, ${rgba("#0B1220", 0.06)} 58px 60px)}
.nw .nbg{position:absolute;inset:0;background:#0B1220}
.nw .nbg .cover{width:100%;height:100%;object-fit:cover}
.nw.has-m .ncard{top:330px}
.nw .ncard{position:absolute;left:${SAFE.left - 20}px;right:${SAFE.right - 60}px;top:520px;background:#FFFFFF;border-radius:28px;padding:56px 54px 60px;box-shadow:0 40px 90px rgba(0,0,0,.28);border-top:18px solid ${red}}
.nw .ntop{display:flex;align-items:center;gap:22px;margin-bottom:34px}
.nw .live{display:inline-flex;align-items:center;gap:14px;background:${red};color:#fff;font:900 36px/1 var(--fb);letter-spacing:.2em;padding:16px 24px;border-radius:10px}
.nw .live i{width:18px;height:18px;border-radius:50%;background:#fff;display:block}
.nw .kick{font:800 34px/1 var(--fb);letter-spacing:.14em;color:#4B5563;text-transform:uppercase}
.nw h1{font-family:var(--fh);font-weight:900;line-height:1.06;color:#0B1220}
.nw h1 em.acc{color:${red}}
.nw .src{margin-top:34px;font:600 32px/1.3 var(--fb);color:#6B7280;border-top:3px solid #E5E7EB;padding-top:24px}
.nw .ticker{position:absolute;left:0;right:0;top:${1920 - SAFE.bottom - 10}px;height:84px;background:${red};overflow:hidden}
.nw .tk{display:flex;gap:80px;white-space:nowrap;font:800 40px/84px var(--fb);color:#fff;padding-left:40px}
.ph{background:radial-gradient(1200px 1100px at 50% 45%, ${mix(p.primary, p.dark, 0.2)}, ${p.dark});color:#fff}
.ph .glow{position:absolute;left:50%;top:52%;width:900px;height:900px;margin:-450px 0 0 -450px;border-radius:50%;background:${rgba(p.accent, 0.22)};filter:blur(80px)}
.ph .step{position:absolute;left:${SAFE.left}px;right:${SAFE.right}px;top:${SAFE.top + 10}px;text-align:center}
.ph h2{font:800 60px/1.15 var(--fh)}
.ph h2 em.acc{color:${acc}}
.ph .phone{position:absolute;left:${(1080 - PHONE_W) / 2}px;top:${SAFE.top + 190}px;width:${PHONE_W}px;height:${PHONE_H}px;border-radius:70px;background:#0A0A0A;padding:18px;box-shadow:0 0 0 4px #2A2A2A,0 50px 120px rgba(0,0,0,.6)}
.ph .scr{position:relative;width:100%;height:100%;border-radius:54px;overflow:hidden;background:#111}
.ph .notch{position:absolute;left:50%;top:34px;width:150px;height:40px;margin-left:-75px;border-radius:30px;background:#000}
.ph .note{position:absolute;left:${SAFE.left}px;right:${SAFE.right}px;top:${SAFE.top + 190 + PHONE_H + 26}px;text-align:center;font:600 34px/1.3 var(--fb);opacity:.85}
.rc .rcard{position:absolute;left:${SAFE.left - 20}px;right:${SAFE.right - 60}px;top:560px;background:#fff;border-radius:28px;padding:60px 54px 64px;box-shadow:0 30px 80px rgba(0,0,0,.18)}
.rc .num{position:absolute;top:-56px;left:54px;width:112px;height:112px;border-radius:50%;background:${p.primary};color:${p.onPrimary};font:900 62px/112px var(--fh);text-align:center;box-shadow:0 14px 30px rgba(0,0,0,.25)}
.rc h1{font-family:var(--fh);font-weight:900;line-height:1.08;margin-top:30px}
.rc h1 em.acc{color:${readable(p.primary, "#FFFFFF", 4.5)}}
.rc .sub{margin-top:26px;font:600 42px/1.32 var(--fb);color:#374151}
.rc .chips{display:flex;flex-wrap:wrap;gap:18px;margin-top:30px}
.rc .chip{padding:16px 28px;border-radius:999px;background:${rgba(p.primary, 0.1)};border:3px solid ${rgba(p.primary, 0.35)};font:700 34px/1 var(--fb)}
`;
    const sections: string[] = [];
    const L: string[] = [];
    let n = 0;
    for (const s of ctx.scenes) {
      const id = `#s${s.idx}`;
      if (s.panel?.kind === "news") {
        sections.push(newsSection(ctx, s));
        L.push(`tl.fromTo("${id} .ncard",{y:120,opacity:0,rotation:-2},{y:0,opacity:1,rotation:0,duration:.5,ease:"back.out(1.6)"},${at(s, 0)});`);
        L.push(`tl.fromTo("${id} .live",{scale:0},{scale:1,duration:.35,ease:"back.out(2.5)"},${at(s, 0.25)});`);
        L.push(`tl.to("${id} .live i",{opacity:.2,duration:.3,yoyo:true,repeat:${Math.max(1, Math.floor(s.dur / 0.3))},ease:"none"},${at(s, 0.3)});`);
        L.push(`if (document.querySelector("${id} .src")) tl.fromTo("${id} .src",{opacity:0,y:20},{opacity:1,y:0,duration:.4},${at(s, 0.7)});`);
        L.push(`tl.fromTo("${id} .tk",{x:0},{x:-900,duration:${s.dur},ease:"none"},${at(s, 0)});`);
      } else if (s.m) {
        sections.push(phoneSection(ctx, s));
        L.push(`tl.fromTo("${id} .phone",{y:300,opacity:0,rotation:4},{y:0,opacity:1,rotation:0,duration:.6,ease:"power3.out"},${at(s, 0)});`);
        L.push(`tl.fromTo("${id} .step",{y:-40,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(s, 0.2)});`);
        L.push(`if (document.querySelector("${id} .note")) tl.fromTo("${id} .note",{opacity:0},{opacity:.85,duration:.4},${at(s, 0.6)});`);
      } else {
        n++;
        sections.push(cardSection(ctx, s, n));
        L.push(`tl.fromTo("${id} .rcard",{x:-1080},{x:0,duration:.45,ease:"power3.out"},${at(s, 0)});`);
        L.push(`tl.fromTo("${id} .num",{scale:0,rotation:-90},{scale:1,rotation:0,duration:.45,ease:"back.out(2)"},${at(s, 0.3)});`);
        L.push(`if (document.querySelector("${id} .sub")) tl.fromTo("${id} .sub",{opacity:0,y:20},{opacity:1,y:0,duration:.4},${at(s, 0.55)});`);
        L.push(`if (document.querySelector("${id} .chip")) tl.fromTo("${id} .chip",{opacity:0,scale:.7},{opacity:1,scale:1,duration:.35,stagger:.2,ease:"back.out(2)"},${at(s, 0.8)});`);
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

