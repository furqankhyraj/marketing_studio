// Series launch ("Day N" creator series): a dark starfield, a mono top bar "SERIES · DAY N", and one motion-graphic
// panel per scene (flip-clock day, chips, a wall of the brand's work, an isometric skill stack, a counter with a stamp,
// a feed that stops on the brand, a comment that turns into a DM). Spoken captions sit under the panel word by word,
// the *accent* word in the brand accent. The end card says what comes next: "Next · Day N+1".
import type { ScenePanel } from "../../../shared/types.ts";
import { at, esc, fit, logoTag, mix, plain, readable, rgba, round, SAFE, tokens, W, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";

const MONO = `"JetBrains Mono","IBM Plex Mono",ui-monospace,Menlo,Consolas,monospace`;
const PANEL_TOP = SAFE.top + 60; // panels live between the top bar and the caption
const CAP_TOP = 1250;
/** Layer colours of the skill stack, bottom to top (brand colours first, then a warm ramp). */
const RAMP = ["#5B6CFF", "#8B5CF6", "#EC4899", "#F97316", "#FACC15", "#22C55E"];

const isUrl = (s: string) => /^https?:\/\//i.test(s);
const split2 = (s: string) => {
  const [a, ...b] = s.split("|");
  return { title: a.trim(), sub: b.join("|").trim() };
};

/** The spoken line shown as captions: captionText (Roman Urdu) first, then the narration, then the headline. */
const captionOf = (s: TimedScene) => s.captionText?.trim() || (/[؀-ۿ]/.test(s.voiceoverText ?? "") ? "" : s.voiceoverText?.trim()) || s.headline;

function caption(s: TimedScene): string {
  const words = tokens(captionOf(s));
  if (!words.length) return "";
  return `<div class="cap" style="font-size:${fit(plain(captionOf(s)), 58, 40, 34)}px">${words
    .map((w) => `<span class="cw${w.accent ? " acc" : ""}">${esc(w.text)}</span>`)
    .join(" ")}</div>`;
}

function panelHtml(ctx: Ctx, s: TimedScene, p: ScenePanel): string {
  const label = p.label ? `<div class="plabel">${esc(p.label)}</div>` : "";
  const items = (p.items ?? []).filter(Boolean);
  switch (p.kind) {
    case "day": {
      const day = String(ctx.series?.day ?? 0);
      const tiles = ["D", "A", "Y", " ", ...day.split("")].map((c) => `<span class="tile${c === " " ? " gap" : ""}"><b>${esc(c)}</b></span>`).join("");
      return `${label}<div class="flip">${tiles}</div>${s.headline ? `<div class="prompt"><span class="pt">&gt;</span> <span class="ptx">${esc(plain(s.headline))}</span><span class="caret"></span></div>` : ""}`;
    }
    case "chips":
      return `${label}<div class="chips">${items
        .slice(0, 5)
        .map((it, i) => {
          const { title, sub } = split2(it);
          return `<div class="chip"><span class="ico" style="--c:${RAMP[i % RAMP.length]}"></span><span class="ct"><b>${esc(title)}</b>${sub ? `<i>${esc(sub)}</i>` : ""}</span></div>`;
        })
        .join("")}</div>`;
    case "grid": {
      const pics = [...(s.m ? [s.m.path] : []), ...ctx.assets.filter((a) => a.name.startsWith(`grid-${s.idx}-`)).map((a) => `./assets/${a.name}`)].slice(0, 6);
      const cells = pics.length ? pics : Array.from({ length: 6 }, () => "");
      return `${label}<div class="grid">${cells.map((src, i) => `<div class="cell" style="--c:${RAMP[i % RAMP.length]}">${src ? `<img src="${src}" alt="" />` : ""}</div>`).join("")}</div>`;
    }
    case "stack": {
      const layers = items.slice(0, 6);
      const n = layers.length || 1;
      // isometric slabs (SVG): top rhombus + left/right faces; the label runs along the left face
      const sw = 300, sh = 92, h = 70; // half width, half height of the top face, slab thickness
      const total = n * h + 2 * sh;
      const cx = 380;
      const slabs = layers
        .map((name, i) => {
          const c = RAMP[i % RAMP.length];
          const y = total - sh - (i + 1) * h; // top-face centre of layer i (0 = bottom)
          const top = `${cx},${y - sh} ${cx + sw},${y} ${cx},${y + sh} ${cx - sw},${y}`;
          const left = `${cx - sw},${y} ${cx},${y + sh} ${cx},${y + sh + h} ${cx - sw},${y + h}`;
          const right = `${cx},${y + sh} ${cx + sw},${y} ${cx + sw},${y + h} ${cx},${y + sh + h}`;
          const k = sh / sw;
          return `<g class="slab" data-i="${i}">
  <polygon points="${left}" fill="${mix(c, "#000000", 0.25)}"/>
  <polygon points="${right}" fill="${mix(c, "#000000", 0.45)}"/>
  <polygon points="${top}" fill="${mix(c, "#FFFFFF", 0.12)}"/>
  <text transform="matrix(1 ${k} 0 1 ${cx - sw + 28} ${y + h / 2 + 22})" font-family="${MONO.replace(/"/g, "'")}" font-weight="800" font-size="30" fill="#FFFFFF" letter-spacing="2">${esc(name.toUpperCase())}</text>
</g>`;
        })
        .join("");
      return `${label}<svg class="iso" viewBox="0 0 760 ${total + 20}" width="760" height="${total + 20}">${slabs}</svg>`;
    }
    case "counter": {
      const big = fit(`${p.prefix ?? ""}${p.to ?? 0}${p.suffix ?? ""}`, 210, 120, 7);
      return `${label}<div class="counter"><div class="num" style="font-size:${big}px"><span class="pre">${esc(p.prefix ?? "")}</span><span class="val">${esc(String(p.from ?? 0))}</span><span class="suf">${esc(p.suffix ?? "")}</span></div>${s.headline ? `<div class="csub">${esc(plain(s.headline))}</div>` : ""}${p.stamp ? `<div class="stamp">${esc(p.stamp)}</div>` : ""}</div>`;
    }
    case "feed": {
      const posts = Array.from({ length: 9 }, (_, i) => `<div class="post" style="--c:${RAMP[i % RAMP.length]}"><span class="pav"></span><span class="pl"></span><span class="pimg"></span></div>`).join("");
      return `${label}<div class="phone"><div class="feedcol">${posts}</div><div class="me">${logoTag(ctx, "mlogo")}<div class="mname"><b>${esc(ctx.handle || ctx.name)}</b><i>${esc(plain(s.headline) || ctx.name)}</i></div><div class="fbtn"><span class="f1">Follow</span><span class="f2">Following &#10003;</span></div></div></div>`;
    }
    case "comment": {
      const kw = (ctx.cta.keyword ?? p.label ?? "PLAN").toUpperCase();
      return `<div class="cbox"><span class="cav"></span><span class="cin">${kw
        .split("")
        .map((ch) => `<span class="ck">${esc(ch)}</span>`)
        .join("")}<span class="ccaret"></span></span><span class="cpost">Post</span></div>
<div class="toast">&#128233; ${esc(plain(s.headline) || "Sent to your DMs")}</div>
<div class="rows">${items
        .slice(0, 5)
        .map((it, i) => {
          const { title, sub } = split2(it);
          return `<div class="row"><span class="rk" style="color:${RAMP[i % RAMP.length]}">${esc(sub ? title : `0${i + 1}`)}</span><span class="rv">${esc(sub || title)}</span></div>`;
        })
        .join("")}</div>`;
    }
    default: // panels of other templates (highlighter): show the headline
      return plainHtml(s);
  }
}

function panelJs(ctx: Ctx, s: TimedScene, p: ScenePanel): string {
  const id = `#s${s.idx}`;
  const n = Math.max(1, (p.items ?? []).filter(Boolean).length);
  const span = Math.max(0.6, s.dur - 1.0); // reveal beats spread over the scene
  const out: string[] = [`if (document.querySelector("${id} .plabel")) tl.fromTo("${id} .plabel",{opacity:0,y:-12},{opacity:1,y:0,duration:.35},${at(s, 0.05)});`];
  switch (p.kind) {
    case "day":
      out.push(`tl.fromTo("${id} .tile",{rotationX:-90,opacity:0},{rotationX:0,opacity:1,duration:.45,ease:"back.out(1.6)",stagger:.09},${at(s, 0.05)});`);
      out.push(`if (document.querySelector("${id} .prompt")) { tl.fromTo("${id} .prompt",{opacity:0},{opacity:1,duration:.3},${at(s, 0.8)}); tl.fromTo("${id} .ptx",{clipPath:"inset(0 100% 0 0)"},{clipPath:"inset(0 0% 0 0)",duration:${round(Math.min(1.6, s.dur * 0.4))},ease:"steps(24)"},${at(s, 0.9)}); }`);
      out.push(`tl.to("${id} .caret",{opacity:0,duration:.01,repeat:${Math.max(1, Math.floor(s.dur / 0.5))},yoyo:true,repeatDelay:.49},${at(s, 0)});`);
      break;
    case "chips":
      out.push(`gsap.utils.toArray("${id} .chip").forEach(function(el,i){ tl.fromTo(el,{x:-80,opacity:0,scale:.92},{x:0,opacity:1,scale:1,duration:.45,ease:"back.out(1.7)"},${s.start}+0.2+i*${round(span / n)}); });`);
      break;
    case "grid":
      out.push(`tl.fromTo("${id} .cell",{y:120,opacity:0,rotation:-4},{y:0,opacity:1,rotation:0,duration:.55,ease:"power3.out",stagger:.12},${at(s, 0.1)});`);
      out.push(`tl.to("${id} .grid",{y:-60,duration:${s.dur},ease:"none"},${s.start});`);
      break;
    case "stack":
      out.push(`gsap.utils.toArray("${id} .slab").forEach(function(el,i){ tl.fromTo(el,{y:-420,opacity:0},{y:0,opacity:1,duration:.5,ease:"bounce.out"},${s.start}+0.15+i*${round(span / n)}); });`);
      out.push(`tl.fromTo("${id} .iso",{rotation:-2},{rotation:2,duration:${s.dur},ease:"sine.inOut"},${s.start});`);
      break;
    case "counter": {
      const dur = round(Math.min(2.2, s.dur * 0.55));
      out.push(`(function(){ var o={v:${Number(p.from ?? 0)}}; var el=document.querySelector("${id} .val"); tl.fromTo("${id} .num",{scale:.7,opacity:0},{scale:1,opacity:1,duration:.4,ease:"back.out(2)"},${at(s, 0.05)}); tl.to(o,{v:${Number(p.to ?? 0)},duration:${dur},ease:"power2.out",onUpdate:function(){ el.textContent=Math.round(o.v).toLocaleString("en-IN"); }},${at(s, 0.3)}); })();`);
      out.push(`if (document.querySelector("${id} .csub")) tl.fromTo("${id} .csub",{opacity:0,y:20},{opacity:1,y:0,duration:.4},${at(s, 0.5)});`);
      out.push(`if (document.querySelector("${id} .stamp")) { tl.fromTo("${id} .stamp",{scale:3,opacity:0,rotation:-24},{scale:1,opacity:1,rotation:-12,duration:.35,ease:"power4.in"},${round(s.start + 0.3 + dur + 0.15)}); tl.to("${id} .num",{opacity:.35,duration:.2},${round(s.start + 0.3 + dur + 0.45)}); }`);
      break;
    }
    case "feed":
      out.push(`tl.fromTo("${id} .feedcol",{y:0,filter:"blur(0px)"},{y:-1900,filter:"blur(6px)",duration:${round(Math.max(1, s.dur * 0.45))},ease:"power2.in"},${at(s, 0.05)});`);
      out.push(`tl.fromTo("${id} .me",{y:500,opacity:0},{y:0,opacity:1,duration:.5,ease:"back.out(1.4)"},${at(s, Math.max(1, s.dur * 0.45))});`);
      out.push(`tl.to("${id} .f1",{opacity:0,duration:.15},${at(s, Math.max(1.6, s.dur * 0.7))}); tl.fromTo("${id} .f2",{opacity:0,scale:.6},{opacity:1,scale:1,duration:.3,ease:"back.out(2)"},${at(s, Math.max(1.6, s.dur * 0.7))});`);
      break;
    case "comment": {
      const kwLen = (ctx.cta.keyword ?? p.label ?? "PLAN").length;
      out.push(`tl.fromTo("${id} .cbox",{y:-40,opacity:0},{y:0,opacity:1,duration:.4,ease:"power3.out"},${at(s, 0.05)});`);
      out.push(`tl.fromTo("${id} .ck",{display:"none"},{display:"inline",duration:.01,stagger:.14},${at(s, 0.4)});`);
      const posted = round(0.4 + kwLen * 0.14 + 0.2);
      out.push(`tl.to("${id} .cpost",{color:"#5B9DFF",scale:1.15,duration:.2,yoyo:true,repeat:1},${at(s, posted)});`);
      out.push(`tl.fromTo("${id} .toast",{y:-30,opacity:0,scale:.9},{y:0,opacity:1,scale:1,duration:.4,ease:"back.out(2)"},${at(s, posted + 0.35)});`);
      out.push(`tl.fromTo("${id} .row",{x:80,opacity:0},{x:0,opacity:1,duration:.4,ease:"power3.out",stagger:.25},${at(s, posted + 0.8)});`);
      break;
    }
  }
  return out.join("\n");
}

/** Plain scene (no panel): the headline big in the middle, the accent word coloured. */
function plainHtml(s: TimedScene): string {
  const t = tokens(s.headline);
  return `<h2 class="big" style="font-size:${fit(plain(s.headline), 120, 64, 14)}px">${t.map((w) => `<span class="bw${w.accent ? " acc" : ""}">${esc(w.text)}</span>`).join(" ")}</h2>${s.subtext ? `<p class="bsub">${esc(plain(s.subtext))}</p>` : ""}`;
}

export const seriesLaunch: TemplateDef = {
  id: "series-launch",
  name: "Series Launch (Day N)",
  description:
    "Creator \"Day N\" series reel on a dark starfield: a mono top bar (series name · DAY N) and one motion-graphic panel per scene (scene.panel: day flip-clock, chips, grid of your own work, isometric skill stack, counter + stamp, feed that stops on you, comment → DM), with spoken captions word by word under it (*accent* word in the brand accent). Ends on \"Next · Day N+1\". Set series {name, day} on the reel.",
  tags: ["series", "creator", "tech", "ai", "day", "launch", "educational", "faceless"],
  defaultSceneSec: 4,
  ctaSec: 3.4,
  fonts: { heading: "Inter", body: "Inter" },
  thumbAt: (ctx) => round(ctx.scenes[0] ? ctx.scenes[0].start + Math.min(1.4, ctx.scenes[0].dur - 0.2) : 1),
  build(ctx) {
    const p = ctx.pal;
    const navy = "#0B1030";
    const acc = readable(p.accent, navy, 4.5);
    const series = ctx.series ?? { name: ctx.name, day: 0 };
    const seriesName = series.name.toUpperCase();

    const css = `
#root{background:${navy};color:#FFFFFF}
.sky{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 18%,#1B2468 0%,${navy} 55%,#060818 100%)}
.stars{position:absolute;inset:-200px 0 0 0;opacity:.7;background-image:radial-gradient(1.6px 1.6px at 20% 30%,#fff 50%,transparent 51%),radial-gradient(1.2px 1.2px at 70% 12%,#fff 50%,transparent 51%),radial-gradient(1.4px 1.4px at 42% 76%,#fff 50%,transparent 51%),radial-gradient(1px 1px at 86% 58%,#fff 50%,transparent 51%),radial-gradient(1.2px 1.2px at 8% 88%,#fff 50%,transparent 51%);background-size:360px 420px}
.topbar{position:absolute;left:${SAFE.left}px;right:${SAFE.left}px;top:${SAFE.top - 120}px;display:flex;justify-content:space-between;align-items:center;font:700 30px/1 ${MONO};letter-spacing:.18em;z-index:40}
.topbar .sn{color:${acc}}
.topbar .sn::before{content:"";display:inline-block;width:14px;height:14px;border-radius:50%;background:${acc};margin-right:16px;vertical-align:2px;box-shadow:0 0 18px ${acc}}
.topbar .dn{color:${rgba("#FFFFFF", 0.75)}}
.wm{position:absolute;left:0;right:0;bottom:${SAFE.bottom - 90}px;text-align:center;font:600 26px/1 ${MONO};color:${rgba("#FFFFFF", 0.35)};letter-spacing:.08em;z-index:40}
.scene{color:#FFFFFF}
.panel{position:absolute;left:${SAFE.left}px;right:${SAFE.left}px;top:${PANEL_TOP}px;height:${CAP_TOP - PANEL_TOP - 40}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px}
.plabel{font:700 30px/1 ${MONO};letter-spacing:.2em;color:${rgba(acc, 0.95)};text-transform:uppercase}
.cap{position:absolute;left:${SAFE.left}px;right:${SAFE.right}px;top:${CAP_TOP}px;text-align:center;font-family:var(--fb);font-weight:600;line-height:1.25;color:${rgba("#FFFFFF", 0.92)};text-shadow:0 4px 20px rgba(0,0,0,.6)}
.cap .cw{display:inline-block;opacity:.25}
.cap .cw.acc{color:${acc};font-weight:800}
.big{font-family:var(--fh);font-weight:900;line-height:1.05;text-align:center;letter-spacing:-.01em}
.big .bw{display:inline-block}.big .acc{color:${acc}}
.bsub{font:500 40px/1.35 var(--fb);color:${rgba("#FFFFFF", 0.75)};text-align:center}
/* day */
.flip{display:flex;gap:14px;perspective:900px}
.tile{width:118px;height:168px;border-radius:16px;background:linear-gradient(180deg,#1A1F44 0 49%,#12163A 51% 100%);box-shadow:inset 0 0 0 2px ${rgba("#FFFFFF", 0.08)},0 20px 50px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;position:relative}
.tile::after{content:"";position:absolute;left:0;right:0;top:50%;height:3px;background:${navy}}
.tile b{font:800 112px/1 ${MONO};color:${acc}}
.tile.gap{width:50px;background:none;box-shadow:none}.tile.gap::after{display:none}
.prompt{font:600 40px/1.3 ${MONO};color:${rgba("#FFFFFF", 0.85)};padding:26px 34px;border-radius:22px;background:${rgba("#FFFFFF", 0.06)};box-shadow:inset 0 0 0 2px ${rgba("#FFFFFF", 0.1)};max-width:860px}
.prompt .pt{color:${acc}}
.caret{display:inline-block;width:18px;height:40px;background:${acc};vertical-align:-6px;margin-left:6px}
/* chips */
.chips{display:flex;flex-direction:column;gap:26px;width:820px}
.chip{display:flex;align-items:center;gap:30px;padding:30px 36px;border-radius:28px;background:${rgba("#FFFFFF", 0.07)};box-shadow:inset 0 0 0 2px ${rgba("#FFFFFF", 0.1)},0 20px 60px rgba(0,0,0,.35)}
.chip .ico{width:72px;height:72px;border-radius:20px;flex:none;background:radial-gradient(circle at 35% 30%,${rgba("#FFFFFF", 0.6)},var(--c) 45%);box-shadow:0 0 30px var(--c)}
.chip .ct{display:flex;flex-direction:column;gap:8px}
.chip b{font:800 56px/1 var(--fh)}
.chip i{font:500 30px/1.2 var(--fb);font-style:normal;color:${rgba("#FFFFFF", 0.6)}}
/* grid */
.grid{display:grid;grid-template-columns:repeat(3,250px);gap:22px;transform:rotate(-4deg);margin-top:30px}
.cell{height:380px;border-radius:24px;overflow:hidden;background:linear-gradient(160deg,var(--c),${navy});box-shadow:0 24px 60px rgba(0,0,0,.5),inset 0 0 0 2px ${rgba("#FFFFFF", 0.12)}}
.cell img{width:100%;height:100%;object-fit:cover}
/* stack */
.iso{overflow:visible;filter:drop-shadow(0 40px 60px rgba(0,0,0,.55))}
/* counter */
.counter{position:relative;display:flex;flex-direction:column;align-items:center;gap:24px}
.counter .num{font-family:var(--fh);font-weight:900;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.counter .pre,.counter .suf{color:${rgba("#FFFFFF", 0.6)};font-size:.55em}
.counter .csub{font:600 40px/1.3 var(--fb);color:${rgba("#FFFFFF", 0.75)}}
.stamp{position:absolute;top:38%;left:50%;margin-left:-260px;width:520px;text-align:center;padding:18px 0;border:10px solid ${acc};border-radius:26px;color:${acc};font:900 150px/1 var(--fh);letter-spacing:.06em;background:${rgba(navy, 0.55)}}
/* feed */
.phone{position:relative;width:560px;height:840px;border-radius:64px;overflow:hidden;background:#05060F;box-shadow:inset 0 0 0 6px ${rgba("#FFFFFF", 0.16)},0 40px 90px rgba(0,0,0,.6)}
.feedcol{position:absolute;left:28px;right:28px;top:40px;display:flex;flex-direction:column;gap:24px}
.post{height:300px;border-radius:24px;background:${rgba("#FFFFFF", 0.05)};position:relative;overflow:hidden}
.post .pav{position:absolute;left:20px;top:20px;width:46px;height:46px;border-radius:50%;background:var(--c)}
.post .pl{position:absolute;left:80px;top:32px;width:180px;height:20px;border-radius:10px;background:${rgba("#FFFFFF", 0.2)}}
.post .pimg{position:absolute;left:20px;right:20px;top:84px;bottom:20px;border-radius:16px;background:linear-gradient(135deg,var(--c),${navy})}
.me{position:absolute;left:28px;right:28px;top:250px;padding:34px;border-radius:30px;background:#11163A;box-shadow:0 0 0 3px ${acc},0 30px 80px rgba(0,0,0,.6);display:flex;flex-direction:column;align-items:center;gap:22px;text-align:center}
.mlogo{width:150px;height:150px;border-radius:50%;overflow:hidden;background:${acc};display:flex;align-items:center;justify-content:center}
.mlogo img{width:100%;height:100%;object-fit:contain;padding:14%}.mlogo.mono span{font:900 54px/1 var(--fh);color:${navy}}
.mname{display:flex;flex-direction:column;gap:8px}.mname b{font:800 40px/1.1 var(--fh)}.mname i{font:500 28px/1.2 var(--fb);font-style:normal;color:${rgba("#FFFFFF", 0.6)}}
.fbtn{position:relative;width:340px;height:84px}
.fbtn span{position:absolute;inset:0;border-radius:20px;display:flex;align-items:center;justify-content:center;font:800 36px/1 var(--fb)}
.fbtn .f1{background:#3B82F6}.fbtn .f2{background:${rgba("#FFFFFF", 0.12)};opacity:0}
/* comment */
.cbox{width:860px;display:flex;align-items:center;gap:22px;padding:26px 30px;border-radius:26px;background:${rgba("#FFFFFF", 0.08)};box-shadow:inset 0 0 0 2px ${rgba("#FFFFFF", 0.12)}}
.cav{width:60px;height:60px;border-radius:50%;flex:none;background:linear-gradient(135deg,#F97316,#EC4899)}
.cin{flex:1;font:800 54px/1 var(--fh);letter-spacing:.06em}
.ccaret{display:inline-block;width:5px;height:50px;background:#FFFFFF;vertical-align:-6px;margin-left:6px}
.cpost{font:800 38px/1 var(--fb);color:${rgba("#FFFFFF", 0.35)}}
.toast{padding:22px 38px;border-radius:999px;background:#FFFFFF;color:#0B1030;font:800 38px/1 var(--fb);box-shadow:0 20px 60px rgba(0,0,0,.4)}
.rows{width:860px;display:flex;flex-direction:column;gap:18px}
.row{display:flex;align-items:center;gap:30px;padding:28px 34px;border-radius:24px;background:${rgba("#FFFFFF", 0.06)};box-shadow:inset 0 0 0 2px ${rgba("#FFFFFF", 0.09)}}
.row .rk{font:800 30px/1 ${MONO};letter-spacing:.14em;flex:none;min-width:150px}
.row .rv{font:700 40px/1.2 var(--fb)}
/* end card */
#cta{background:transparent}
#cta .inner{gap:40px}
#cta .nx{font:700 34px/1 ${MONO};letter-spacing:.24em;color:${rgba("#FFFFFF", 0.7)}}
#cta .ctext{font:800 70px/1.15 var(--fh);color:#FFFFFF}
#cta .ctext .acc{color:${acc}}
#cta .clogo{background:${acc}}
`;

    const dayNext = series.day + 1;
    const nextTiles = ["D", "A", "Y", " ", ...String(dayNext).split("")].map((c) => `<span class="tile${c === " " ? " gap" : ""}"><b>${esc(c)}</b></span>`).join("");

    // grid images given as http URLs in panel.items are downloaded next to the HTML like scene media
    for (const s of ctx.scenes) {
      if (s.panel?.kind !== "grid") continue;
      (s.panel.items ?? []).filter(isUrl).slice(0, 6).forEach((src, i) => {
        const ext = (src.toLowerCase().match(/\.(png|jpe?g|webp)(?:\?|$)/)?.[1] ?? "jpg").replace("jpeg", "jpg");
        ctx.assets.push({ name: `grid-${s.idx}-${i + 1}.${ext}`, src });
      });
    }

    const scenes = ctx.scenes
      .map((s) => {
        const inner = s.panel ? panelHtml(ctx, s, s.panel) : plainHtml(s);
        return `<section id="s${s.idx}" class="clip scene" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="panel">${inner}</div>
  ${caption(s)}
</section>`;
      })
      .join("\n");

    const body = `<div id="sky" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="0"><div class="sky"></div><div class="stars"></div></div>
${scenes}
<div id="chrome" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="8" style="z-index:40">
  <div class="topbar"><span class="sn">${esc(seriesName)}</span><span class="dn"><span class="d0">DAY ${series.day}</span></span></div>
  ${ctx.handle ? `<div class="wm">${esc(ctx.handle.toLowerCase())}</div>` : ""}
</div>
<section id="cta" class="clip" data-start="${ctx.cta.start}" data-duration="${ctx.cta.dur}" data-track-index="1">
  <div class="inner">
    ${logoTag(ctx, "clogo c-a")}
    <div class="nx">NEXT</div>
    <div class="flip">${nextTiles}</div>
    <div class="ctext c-c">${tokens(ctx.cta.text).map((w) => (w.accent ? `<span class="acc">${esc(w.text)}</span>` : esc(w.text))).join(" ")}</div>
    ${ctx.handle ? `<div class="chandle c-d">${esc(ctx.handle)}</div>` : ""}
  </div>
</section>`;

    const js = [
      `tl.fromTo(".stars",{y:0},{y:200,duration:${ctx.total},ease:"none"},0);`,
      `tl.fromTo(".topbar",{opacity:0,y:-20},{opacity:1,y:0,duration:.4},0);`,
      `tl.to(".topbar .d0",{opacity:.0,duration:.2},${round(ctx.cta.start)});`,
      `tl.fromTo("#cta .flip .tile",{rotationX:-90,opacity:0},{rotationX:0,opacity:1,duration:.45,ease:"back.out(1.6)",stagger:.08},${round(ctx.cta.start + 0.35)});`,
      `tl.fromTo("#cta .nx",{opacity:0},{opacity:1,duration:.3},${round(ctx.cta.start + 0.25)});`,
      ...ctx.scenes.map((s) => {
        const id = `#s${s.idx}`;
        const words = tokens(captionOf(s)).length;
        const lines: string[] = [];
        if (s.panel) lines.push(panelJs(ctx, s, s.panel));
        else {
          lines.push(`tl.fromTo("${id} .bw",{y:60,opacity:0},{y:0,opacity:1,duration:.4,ease:"back.out(1.7)",stagger:.08},${at(s, 0.05)});`);
          lines.push(`if (document.querySelector("${id} .bsub")) tl.fromTo("${id} .bsub",{opacity:0},{opacity:1,duration:.4},${at(s, 0.5)});`);
        }
        // captions: words light up across the spoken part of the scene (the voice starts ~0.15 s in)
        if (words) lines.push(`tl.to("${id} .cw",{opacity:1,duration:.12,stagger:${round(Math.max(0.08, (s.dur - 0.6) / words))}},${at(s, 0.15)});`);
        lines.push(`tl.to("${id} .panel",{opacity:0,y:-30,duration:.25,ease:"power2.in"},${at(s, s.dur - 0.27)});`);
        return lines.join("\n");
      }),
    ].join("\n");
    void W;
    return { css, body, js };
  },
};
