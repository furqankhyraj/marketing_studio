// Highlighter: a marker pen on a paper page. Each scene shows one piece of evidence (a scripture page, quote cards with
// a counter, a list where one name stands out, a tear-off calendar) and a yellow marker swipes over the key word, the way
// a reader highlights a book. Spoken captions run word by word under the panel. Light, calm and fact-first: made for
// "did you know" teasers where the proof is a text (a verse, a page, a date).
import type { ScenePanel } from "../../../shared/types.ts";
import { at, brandBar, ctaHtml, esc, fit, mix, plain, readable, rgba, round, SAFE, tokens, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";

const MARKER = "#FFD84D";
const PANEL_TOP = SAFE.top + 40;
const CAP_TOP = 1270;
const ARABIC_MARKS = /[ً-ٰٟۖ-ۭـ]/g;

const split2 = (s: string) => {
  const [a, ...b] = s.split("|");
  return { title: a.trim(), sub: b.join("|").trim() };
};
const isArabic = (s: string) => /[؀-ۿ]/.test(s);
const bare = (s: string) => s.replace(ARABIC_MARKS, "").replace(/[ٱأإآ]/g, "ا");

/** A word wrapped for the marker: the yellow bar sits behind the letters and grows from the reading start. */
function marked(word: string): string {
  return `<span class="mk${isArabic(word) ? " rtl" : ""}"><span class="hl"></span><span class="mt">${esc(word)}</span></span>`;
}

/** A line with every occurrence of `mark` highlighted (Arabic compared without vowel marks). */
function markLine(line: string, mark?: string): string {
  const m = mark ? bare(mark.trim()) : "";
  return line
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (m && bare(w).includes(m) ? marked(w) : `<span class="tw">${esc(w)}</span>`))
    .join(" ");
}

/** Headline with *accent* words highlighted. */
function richMarked(s: string): string {
  // consecutive *accent* words share one marker stroke ("*only woman*")
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) out.push(marked(run.join(" ")));
    run = [];
  };
  for (const w of tokens(s)) {
    if (w.accent) run.push(w.text);
    else {
      flush();
      out.push(`<span class="tw">${esc(w.text)}</span>`);
    }
  }
  flush();
  return out.join(" ");
}

const captionOf = (s: TimedScene) => s.captionText?.trim() || (/[؀-ۿ]/.test(s.voiceoverText ?? "") ? "" : s.voiceoverText?.trim()) || "";

function caption(s: TimedScene): string {
  const words = tokens(captionOf(s));
  if (!words.length) return "";
  return `<div class="cap" style="font-size:${fit(plain(captionOf(s)), 56, 46, 40)}px">${words.map((w) => `<span class="cw${w.accent ? " acc" : ""}">${esc(w.text)}</span>`).join(" ")}</div>`;
}

function panelHtml(ctx: Ctx, s: TimedScene, p: ScenePanel): string {
  const label = p.label ? `<div class="plabel">${esc(p.label)}</div>` : "";
  const items = (p.items ?? []).filter(Boolean);
  switch (p.kind) {
    case "page": {
      const lines = items.slice(0, 4).map((it) => {
        const { title, sub } = split2(it);
        return `<p class="aya${isArabic(title) ? " ar" : ""}">${markLine(title, p.mark)}${sub ? ` <span class="ref">${esc(sub)}</span>` : ""}</p>`;
      });
      return `${label}<div class="sheet"><div class="frame">${p.title ? `<div class="cart"><span>${esc(p.title)}</span></div>` : ""}<div class="ayat">${lines.join("")}</div></div></div>${s.headline ? `<div class="under">${richMarked(s.headline)}</div>` : ""}`;
    }
    case "counter": {
      const cards = items.slice(0, 5).map((it) => {
        const { title, sub } = split2(it);
        return `<div class="qc"><span class="qt${isArabic(title) ? " ar" : ""}">${markLine(title, p.mark)}</span>${sub ? `<span class="qr">${esc(sub)}</span>` : ""}</div>`;
      });
      const big = fit(`${p.to ?? 0}`, 230, 160, 3);
      return `${label}<div class="tally"><span class="num" style="font-size:${big}px"><span class="val">${esc(String(p.from ?? 0))}</span></span>${p.suffix ? `<span class="suf">${esc(p.suffix)}</span>` : ""}</div><div class="cards">${cards.join("")}</div>`;
    }
    case "names": {
      const rows = items.slice(0, 5).map((it) => {
        const t = tokens(split2(it).title);
        const on = t.some((w) => w.accent);
        const name = t.map((w) => w.text).join(" ");
        const tag = split2(it).sub;
        return `<div class="nm${on ? " on" : ""}"><span class="nn">${on ? marked(name) : esc(name)}</span>${tag ? `<span class="tag">${esc(tag)}</span>` : ""}</div>`;
      });
      return `${label}<div class="names">${rows.join("")}</div>${s.headline ? `<div class="under">${richMarked(s.headline)}</div>` : ""}`;
    }
    case "date": {
      const from = Math.round(Number(p.from ?? p.to ?? 1));
      const to = Math.round(Number(p.to ?? from));
      const days: number[] = [];
      for (let d = to; d >= Math.min(from, to); d--) days.push(d); // bottom page = the target date
      const pages = days.map((d, i) => `<div class="pg${i === 0 ? " last" : ""}" style="z-index:${i + 1}"><span>${d}</span></div>`).join("");
      return `${label}<div class="cal"><div class="rings"><i></i><i></i></div><div class="month">${esc(p.title ?? "")}</div><div class="pages">${pages}<svg class="circ" viewBox="0 0 400 300"><path d="M200 22 C 330 18 388 90 378 160 C 366 246 270 284 186 278 C 92 272 20 226 24 146 C 28 70 110 28 230 30" fill="none" stroke="${ctx.pal.primary}" stroke-width="12" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="1"/></svg></div></div>${s.headline ? `<div class="under">${richMarked(s.headline)}</div>` : ""}`;
    }
    default:
      return plainHtml(s);
  }
}

function plainHtml(s: TimedScene): string {
  const size = fit(plain(s.headline), 130, 92, 24);
  return `<h2 class="big" style="font-size:${size}px">${richMarked(s.headline)}</h2>${s.subtext ? `<p class="bsub">${esc(plain(s.subtext))}</p>` : ""}`;
}

/** Marker swipes for every .hl inside `sel`, starting at `t`. */
function swipes(sel: string, t: string, stagger = 0.28): string {
  return `tl.fromTo("${sel} .hl",{scaleX:0},{scaleX:1,duration:.45,ease:"power2.inOut",stagger:${stagger}},${t});`;
}

function sceneJs(s: TimedScene): string {
  const id = `#s${s.idx}`;
  const p = s.panel;
  const out: string[] = [`if (document.querySelector("${id} .plabel")) tl.fromTo("${id} .plabel",{opacity:0,y:-14},{opacity:1,y:0,duration:.35},${at(s, 0.05)});`];
  const n = Math.max(1, (p?.items ?? []).filter(Boolean).length);
  switch (p?.kind) {
    case "page":
      out.push(`tl.fromTo("${id} .sheet",{y:120,opacity:0,rotation:-2},{y:0,opacity:1,rotation:0,duration:.6,ease:"power3.out"},${at(s, 0.05)});`);
      out.push(`if (document.querySelector("${id} .cart")) tl.fromTo("${id} .cart",{scale:.8,opacity:0},{scale:1,opacity:1,duration:.45,ease:"back.out(1.8)"},${at(s, 0.35)});`);
      out.push(`tl.fromTo("${id} .ayat .tw, ${id} .ayat .mk, ${id} .ref",{opacity:0},{opacity:1,duration:.3,stagger:.05},${at(s, 0.6)});`);
      out.push(swipes(`${id} .ayat`, at(s, Math.min(1.6, s.dur * 0.35))));
      out.push(`tl.fromTo("${id} .sheet",{scale:1},{scale:1.05,duration:${round(s.dur)},ease:"none"},${at(s, 0)});`);
      out.push(`if (document.querySelector("${id} .under")) { tl.fromTo("${id} .under",{opacity:0,y:24},{opacity:1,y:0,duration:.4},${at(s, Math.min(2.0, s.dur * 0.45))}); ${swipes(`${id} .under`, at(s, Math.min(2.4, s.dur * 0.55)))} }`);
      break;
    case "counter": {
      const span = round(Math.max(1.2, s.dur - 1.3));
      out.push(`tl.fromTo("${id} .tally",{scale:.7,opacity:0},{scale:1,opacity:1,duration:.4,ease:"back.out(2)"},${at(s, 0.05)});`);
      out.push(`(function(){ var o={v:${Number(p.from ?? 0)}}; var el=document.querySelector("${id} .val"); tl.to(o,{v:${Number(p.to ?? 0)},duration:${span},ease:"power1.inOut",onUpdate:function(){ el.textContent=Math.round(o.v); }},${at(s, 0.3)}); })();`);
      out.push(`tl.fromTo("${id} .qc",{y:70,opacity:0},{y:0,opacity:1,duration:.4,ease:"power3.out",stagger:${round(span / n)}},${at(s, 0.3)});`);
      out.push(`tl.fromTo("${id} .qc .hl",{scaleX:0},{scaleX:1,duration:.35,ease:"power2.inOut",stagger:${round(span / n)}},${at(s, 0.6)});`);
      out.push(`tl.fromTo("${id} .num",{color:"inherit"},{scale:1.12,duration:.2,yoyo:true,repeat:1},${at(s, 0.3 + span)});`);
      break;
    }
    case "names": {
      const step = round(Math.min(0.45, (s.dur * 0.4) / n));
      const judge = round(0.3 + n * step + 0.3);
      out.push(`tl.fromTo("${id} .nm",{x:-80,opacity:0},{x:0,opacity:1,duration:.4,ease:"power3.out",stagger:${step}},${at(s, 0.2)});`);
      out.push(`tl.to("${id} .nm:not(.on)",{opacity:.38,duration:.3,stagger:.12},${at(s, judge)});`);
      out.push(`tl.fromTo("${id} .nm:not(.on) .tag",{scale:2.2,opacity:0,rotation:-14},{scale:1,opacity:1,rotation:-6,duration:.3,ease:"power4.in",stagger:.12},${at(s, judge)});`);
      out.push(`tl.fromTo("${id} .nm.on",{scale:1},{scale:1.06,duration:.35,ease:"back.out(2)"},${at(s, judge + n * 0.12)});`);
      out.push(swipes(`${id} .nm.on`, at(s, judge + n * 0.12 + 0.1)));
      out.push(`tl.fromTo("${id} .nm.on .tag",{opacity:0,y:10},{opacity:1,y:0,duration:.3},${at(s, judge + n * 0.12 + 0.5)});`);
      out.push(`if (document.querySelector("${id} .under")) { tl.fromTo("${id} .under",{opacity:0,y:24},{opacity:1,y:0,duration:.4},${at(s, judge + n * 0.12 + 0.7)}); ${swipes(`${id} .under`, at(s, judge + n * 0.12 + 1.0))} }`);
      break;
    }
    case "date": {
      const flips = Math.max(0, Math.round(Number(p.to ?? 0)) - Math.round(Number(p.from ?? p.to ?? 0)));
      const step = round(Math.min(0.42, (s.dur * 0.45) / Math.max(1, flips)));
      out.push(`tl.fromTo("${id} .cal",{y:100,opacity:0},{y:0,opacity:1,duration:.5,ease:"power3.out"},${at(s, 0.05)});`);
      out.push(`tl.to("${id} .pg:not(.last)",{keyframes:[{rotationX:88,duration:.26,ease:"power2.in"},{opacity:0,duration:.01}],stagger:{each:${step},from:"end"}},${at(s, 0.55)});`);
      const done = round(0.55 + flips * step + 0.2);
      out.push(`tl.to("${id} .circ path",{attr:{"stroke-dashoffset":0},duration:.6,ease:"power2.inOut"},${at(s, done)});`);
      out.push(`if (document.querySelector("${id} .under")) { tl.fromTo("${id} .under",{opacity:0,y:24},{opacity:1,y:0,duration:.4},${at(s, done + 0.3)}); ${swipes(`${id} .under`, at(s, done + 0.6))} }`);
      break;
    }
    default:
      out.push(`tl.fromTo("${id} .big .tw, ${id} .big .mk",{y:50,opacity:0},{y:0,opacity:1,duration:.4,ease:"back.out(1.6)",stagger:.07},${at(s, 0.05)});`);
      out.push(swipes(`${id} .big`, at(s, Math.min(1.4, s.dur * 0.4))));
      out.push(`if (document.querySelector("${id} .bsub")) tl.fromTo("${id} .bsub",{opacity:0,y:20},{opacity:1,y:0,duration:.4},${at(s, Math.min(1.8, s.dur * 0.5))});`);
  }
  const words = tokens(captionOf(s)).length;
  if (words) out.push(`tl.to("${id} .cw",{opacity:1,duration:.12,stagger:${round(Math.max(0.08, (s.dur - 0.6) / words))}},${at(s, 0.15)});`);
  out.push(`tl.to("${id} .panel",{opacity:0,y:-30,duration:.25,ease:"power2.in"},${at(s, s.dur - 0.27)});`);
  return out.join("\n");
}

export const highlighter: TemplateDef = {
  id: "highlighter",
  name: "Highlighter",
  description:
    "A marker pen on a paper page: each scene shows the proof (scene.panel: page = a scripture/book page with `title` and lines \"text|ref\", counter = number counting up while quote cards stack in, names = a list where only the *accented* name lights up and the rest get their tag stamped, date = tear-off calendar flipping to a date) and a yellow marker swipes over the `mark` word or *accent* words. Spoken captions word by word under it. Light and calm; for fact-first \"did you know\" teasers.",
  tags: ["highlighter", "facts", "did-you-know", "scripture", "quran", "light", "calm", "teaser", "educational"],
  defaultSceneSec: 4.5,
  ctaSec: 3.2,
  fonts: { heading: "DM Serif Display", body: "Inter" },
  thumbAt: (ctx) => round(ctx.scenes[0] ? ctx.scenes[0].start + Math.min(2.2, ctx.scenes[0].dur - 0.2) : 1),
  build(ctx) {
    const p = ctx.pal;
    const paper = mix(p.background, "#F4E9D2", 0.35);
    const ink = readable(p.text, paper, 7);
    const red = readable(p.primary, paper, 4.5);
    const gold = p.secondary;
    const sf = ctx.brand.scriptFonts;
    let arabicFamily = `"Amiri Quran","Amiri","Noto Naskh Arabic",serif`;
    let fontFace = "";
    if (sf?.arabic && /^https?:\/\//i.test(sf.arabic)) {
      const ext = (sf.arabic.toLowerCase().match(/\.(ttf|otf|woff2?)(?:\?|$)/)?.[1] ?? "ttf");
      ctx.assets.push({ name: `arabic.${ext}`, src: sf.arabic });
      fontFace = `@font-face{font-family:"Brand Arabic";src:url(./assets/arabic.${ext});font-display:block;size-adjust:${Number(sf.arabicScale) || 100}%}`;
      arabicFamily = `"Brand Arabic",${arabicFamily}`;
    }

    const css = `${fontFace}
#root{background:${paper};color:${ink}}
.paper{position:absolute;inset:0;background:
 radial-gradient(ellipse at 50% 40%,${rgba("#FFFFFF", 0.55)} 0%,transparent 70%),
 repeating-linear-gradient(180deg,transparent 0 86px,${rgba(p.primary, 0.07)} 86px 88px);}
.paper::before{content:"";position:absolute;top:0;bottom:0;left:64px;width:3px;background:${rgba(p.primary, 0.18)}}
.paper::after{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at 50% 50%,transparent 60%,${rgba(p.text, 0.12)} 100%)}
.scene{color:${ink}}
.panel{position:absolute;left:${SAFE.left}px;right:${SAFE.left}px;top:${PANEL_TOP}px;height:${CAP_TOP - PANEL_TOP - 50}px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px}
.plabel{font:800 30px/1 var(--fb);letter-spacing:.24em;color:${red};text-transform:uppercase}
.mk{position:relative;display:inline-block;padding:0 .12em;margin:0 -.04em;white-space:nowrap}
.mk .hl{position:absolute;left:0;right:0;top:18%;bottom:6%;background:${MARKER};opacity:.85;mix-blend-mode:multiply;border-radius:.18em .5em .22em .45em;transform:scaleX(0) skewX(-4deg);transform-origin:left center;z-index:0}
.mk.rtl .hl{transform-origin:right center;top:22%;bottom:2%}
.mk .mt{position:relative;z-index:1}
.tw{display:inline-block}
.big{font-family:var(--fh);font-weight:400;line-height:1.12;text-align:center;letter-spacing:-.005em;color:${ink}}
.big .mk .mt{color:${red}}
.bsub{font:500 42px/1.35 var(--fb);color:${rgba(ink, 0.7)};text-align:center;max-width:820px}
.under{font:400 64px/1.15 var(--fh);text-align:center;max-width:860px}
.under .mk .mt{color:${red}}
.ar,.aya.ar,.qt.ar,.cart span{font-family:${arabicFamily};direction:rtl;letter-spacing:0!important}
/* page */
.sheet{width:880px;padding:22px;border-radius:14px;background:#FFFDF6;box-shadow:0 30px 80px ${rgba(p.text, 0.22)},0 2px 0 ${rgba(p.text, 0.08)}}
.frame{border:6px double ${gold};border-radius:8px;padding:34px 40px 46px;display:flex;flex-direction:column;align-items:center;gap:30px;background:linear-gradient(180deg,${rgba(gold, 0.06)},transparent 30%)}
.cart{min-width:520px;padding:14px 50px;border-radius:999px;border:3px solid ${gold};background:${rgba(gold, 0.12)};text-align:center}
.cart span{font-size:76px;line-height:1.5;color:${red}}
.ayat{display:flex;flex-direction:column;gap:18px;width:100%}
.aya{font-size:72px;line-height:1.9;text-align:center;color:${ink}}
.aya:not(.ar){font:500 44px/1.4 var(--fb)}
.ref{font:700 30px/1 var(--fb);color:${rgba(gold, 1)};direction:ltr;display:inline-block;padding:6px 16px;border:2px solid ${rgba(gold, 0.6)};border-radius:999px;vertical-align:middle}
/* counter */
.tally{display:flex;align-items:baseline;gap:22px;color:${red}}
.tally .num{font-family:var(--fh);line-height:.9;font-variant-numeric:tabular-nums;display:inline-block}
.tally .suf{font:400 76px/1 var(--fh);color:${ink}}
.cards{display:flex;flex-direction:column;gap:14px;width:880px}
.qc{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:6px 30px;border-radius:18px;background:#FFFDF6;box-shadow:0 12px 34px ${rgba(p.text, 0.13)};border-right:8px solid ${gold}}
.qt{font-size:50px;line-height:1.6;color:${ink};flex:1;text-align:right}
.qr{font:700 28px/1 var(--fb);color:${gold};flex:none}
/* names */
.names{display:flex;flex-direction:column;gap:22px;width:860px}
.nm{position:relative;display:flex;align-items:center;justify-content:space-between;padding:30px 36px;border-radius:20px;background:#FFFDF6;box-shadow:0 12px 34px ${rgba(p.text, 0.12)}}
.nm .nn{font:400 60px/1.1 var(--fh)}
.nm .tag{font:800 28px/1 var(--fb);letter-spacing:.14em;text-transform:uppercase;padding:12px 18px;border:4px solid ${rgba(ink, 0.55)};border-radius:10px;color:${rgba(ink, 0.7)}}
.nm.on{box-shadow:0 0 0 5px ${red},0 18px 50px ${rgba(p.primary, 0.25)}}
.nm.on .nn .mt{color:${red}}
.nm.on .tag{border-color:${red};color:#FFFFFF;background:${red}}
/* date */
.cal{position:relative;width:560px;border-radius:30px;background:#FFFDF6;box-shadow:0 30px 80px ${rgba(p.text, 0.25)};overflow:visible}
.cal .rings{position:absolute;top:-26px;left:0;right:0;display:flex;justify-content:space-around;z-index:30}
.cal .rings i{width:26px;height:64px;border-radius:13px;background:${mix(p.text, "#888888", 0.3)}}
.cal .month{background:${red};color:#FFFFFF;border-radius:30px 30px 0 0;padding:44px 0 30px;text-align:center;font:800 54px/1 var(--fb);letter-spacing:.3em}
.cal .pages{position:relative;height:440px;perspective:1400px}
.cal .pg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#FFFDF6;border-radius:0 0 30px 30px;transform-origin:50% 0;backface-visibility:hidden}
.cal .pg span{font:400 300px/1 var(--fh);color:${ink}}
.cal .circ{position:absolute;left:80px;top:70px;width:400px;height:300px;z-index:99;overflow:visible}
/* captions */
.cap{position:absolute;left:${SAFE.left}px;right:${SAFE.right}px;top:${CAP_TOP}px;text-align:center;font-family:var(--fb);font-weight:600;line-height:1.3;color:${ink}}
.cap .cw{display:inline-block;opacity:.22}
.cap .cw.acc{color:${red};font-weight:800}
/* end card */
#cta{background:transparent;color:${ink}}
#cta .ctext{color:${ink}}
`;

    const scenes = ctx.scenes
      .map(
        (s) => `<section id="s${s.idx}" class="clip scene" data-start="${s.start}" data-duration="${s.dur}" data-track-index="1">
  <div class="panel">${s.panel ? panelHtml(ctx, s, s.panel) : plainHtml(s)}</div>
  ${caption(s)}
</section>`,
      )
      .join("\n");

    const body = `<div id="bg" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="0"><div class="paper"></div></div>
${scenes}
${brandBar(ctx, ink, `background:${rgba("#FFFFFF", 0.7)};padding:8px 28px 8px 8px;border-radius:999px`)}
${ctaHtml(ctx, { variant: "minimal", bg: "transparent", fg: ink, pillBg: red, pillFg: "#FFFFFF" })}`;

    const js = [`tl.fromTo(".paper",{scale:1.04},{scale:1,duration:${ctx.total},ease:"none"},0);`, ...ctx.scenes.map(sceneJs)].join("\n");
    return { css, body, js };
  },
};
