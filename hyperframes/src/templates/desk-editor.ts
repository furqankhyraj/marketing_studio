// "desk-editor": a laptop in a dark room teaches an edit by doing it. The clip plays on the screen, a typed command opens
// the editor (drawn in code), each tip is shown on the clip itself, and at the end the clip's own cloth, paper or object
// spills out of the screen over the keyboard.
import { at, esc, logoTag, mix, plain, rgba, round, tokens, W, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";
import { extraMedia, type ExtraMedia } from "./extra-media.ts";
import { rng } from "./recite-worlds.ts";

const RED = "#FF5A5F";
/** The laptop's screen, inside its bezel. */
const SCR = { x: 66, y: 596, w: 948, h: 600 };
const DECK_Y = SCR.y + SCR.h + 20;

const vid = (id: string, m: ExtraMedia | undefined, start: number, dur: number, from = 0, cls = "cover", rate = 1) =>
  !m ? "" : m.kind === "image" ? `<img class="${cls}" src="${m.path}" alt="" />`
    : `<video id="${id}" class="${cls}" src="${m.path}" muted playsinline data-start="${round(start)}" data-duration="${round(dur)}" data-media-start="${round(from)}"${rate === 1 ? "" : ` data-playback-rate="${rate}"`} data-track-index="4"></video>`;

/** Headline words; the *accent* ones flash in the accent colour, then settle to white. */
const big = (t: string) => tokens(t).map((w) => `<span class="bw${w.accent ? " hit" : ""}">${esc(w.text)}</span>`).join(" ");

/** Sound wave drawn as bars. */
function wave(seed: number, w: number, h: number, kind: "hum" | "hits"): string {
  const r = rng(seed);
  let d = "";
  for (let x = 4; x < w - 4; x += 9) {
    const beat = kind === "hits" ? Math.max(0.08, Math.exp(-((x % 190) / 34)) * (0.7 + r() * 0.3)) : 0.25 + r() * 0.65;
    d += `M${x} ${round(h / 2 - (h / 2 - 5) * beat)}V${round(h / 2 + (h / 2 - 5) * beat)}`;
  }
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><path d="${d}" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" fill="none"/></svg>`;
}

function keyboard(): string {
  const rows = [14, 14, 13, 12];
  return rows.map((n) => `<div class="kr">${Array.from({ length: n }, () => "<i></i>").join("")}</div>`).join("") + `<div class="kr last"><i></i><i></i><i></i><i class="sp"></i><i></i><i></i><i></i></div><div class="pad"></div>`;
}

const captionOf = (s: TimedScene) => s.captionText?.trim() || s.headline;
/** Two or three words at a time, spread over the scene's voice (or its whole length before there is one). */
function captions(s: TimedScene): { html: string; js: string } {
  const all = tokens(captionOf(s));
  const groups: (typeof all)[] = [];
  let g: typeof all = [];
  all.forEach((w, i) => {
    g.push(w);
    const left = all.length - i - 1;
    if ((/[.,:?!]$/.test(w.text) && g.length > 1) || (g.length >= 3 && left !== 1) || !left) { groups.push(g); g = []; }
  });
  const from = s.spoken?.[0]?.at ?? 0.1;
  const to = Math.min(s.dur - 0.1, s.spoken?.length ? s.spoken[s.spoken.length - 1].at + 0.5 : s.dur - 0.3);
  const letters = (x: typeof all) => x.reduce((n, w) => n + w.text.length + 1, 0);
  const total = letters(all);
  let t = from;
  const js: string[] = [];
  const html = groups.map((x, i) => {
    const id = `cap${s.idx}-${i}`;
    const len = ((to - from) * letters(x)) / total;
    js.push(`tl.set("#${id}",{opacity:1},${at(s, t)});tl.fromTo("#${id} span",{scale:.92},{scale:1,duration:.12,ease:"power2.out"},${at(s, t)});tl.set("#${id}",{opacity:0},${at(s, i === groups.length - 1 ? s.dur - 0.04 : t + len)});`);
    t += len;
    return `<div class="cap" id="${id}"><span>${x.map((w) => (w.accent ? `<b>${esc(w.text)}</b>` : esc(w.text))).join(" ")}</span></div>`;
  }).join("");
  return { html, js: js.join("") };
}

export const deskEditor: TemplateDef = {
  id: "desk-editor",
  name: "Desk editor (laptop in a dark room)",
  description:
    "Teaches video-editing tips by doing them on one real clip: a laptop in a dark room, an editor drawn in code, big words, a cut-out person in front of a word. scene.panel.title = \"desk:<shot>\", shots: hook (media = the clip, panel.items[0] = the typed command), cut (media = clip, panel.items[0] = second angle URL, bullets = [label of the wrong cut, label of the right cut]), behind (media = clip, panel.items[0] = the same clip with its background removed (webm with alpha), panel.mark = the word behind the person), sound (media = clip, panel.items = sounds that go, panel.mark = the one that stays, each \"label|mp3 URL\" to be heard too), compare (media = clip, panel.items = [cut-out URL, picture of the cloth or paper that spills out], panel.mark = the word, bullets = [before, after]). headline = big words (*accent*), captionText = running caption. Never the same clip in two reels.",
  tags: ["tutorial", "editing", "creator", "tips", "motion", "laptop"],
  defaultSceneSec: 5,
  ctaSec: 3.2,
  fonts: { heading: "Anton", body: "Inter" },
  build(ctx: Ctx) {
    ctx.assets.push({ name: "anton.ttf", src: "https://fonts.gstatic.com/s/anton/v27/1Ptgg87LROyAm0K0.ttf" });
    const { accent, primary } = ctx.pal;
    const js: string[] = [];
    const secs: string[] = [];
    const inScreen: string[] = [];
    const shot = (s: TimedScene) => (s.panel?.title ?? "").split(":")[1] ?? "";
    const main = (s: TimedScene): ExtraMedia | undefined => (s.m ? { path: s.m.path, kind: s.m.kind } : undefined);
    const extra = (s: TimedScene, i: number, name: string) => extraMedia(ctx, s.panel?.items?.[i], `${name}-${s.idx}`);
    const show = (sel: string, from: string, to?: string) => js.push(`tl.set("${sel}",{opacity:0},0);tl.set("${sel}",{opacity:1},${from});${to ? `tl.set("${sel}",{opacity:0},${to});` : ""}`);
    const light = (c: string, t: string) => js.push(`tl.to("#glow,#spill",{color:"${c}",duration:.5},${t});`);
    /** Big words over a shot: pop in accent, settle to white. */
    const head = (s: TimedScene, from = 0.05, to = s.dur, cls = "") => {
      const id = `h${s.idx}`;
      const wide = Math.max(...s.headline.split("|").map((l) => plain(l).trim().length));
      js.push(`tl.fromTo("#${id} .bw",{opacity:0,y:34},{opacity:1,y:0,duration:.16,stagger:.09,ease:"power3.out"},${at(s, from)});tl.fromTo("#${id} .hit",{color:"${accent}"},{color:"#FFFFFF",duration:.17},${at(s, from + 0.5)});tl.to("#${id}",{opacity:0,duration:.1},${at(s, to - 0.1)});`);
      return `<div class="head ${cls}" id="${id}" style="font-size:${Math.min(190, Math.round(2150 / Math.max(9, wide)))}px">${s.headline.split("|").map((l) => `<div>${big(l)}</div>`).join("")}</div>`;
    };
    const sec = (s: TimedScene, id: string, a: number, b: number, inner: string, cls = "") =>
      secs.push(`<section id="${id}" class="clip ${cls}" data-start="${at(s, a)}" data-duration="${round(b - a)}" data-track-index="2">${inner}</section>`);

    ctx.scenes.forEach((s, n) => {
      const kind = shot(s);
      const d = s.dur;
      const clip = main(s);
      const k = `x${s.idx}`;
      if (kind === "hook") {
        const cmd = plain(s.panel?.items?.[0] ?? "isay theek karo");
        inScreen.push(`<div class="st" id="${k}"><div class="player">${vid(`${k}v`, clip, s.start, d + 1, 0)}<div class="ptime"><u></u></div></div><div class="cmd"><b>&gt;</b><span>${[...cmd].map((c) => `<i>${c === " " ? "&nbsp;" : esc(c)}</i>`).join("")}</span><em class="crt"></em></div></div>`);
        show(`#${k}`, at(s, 0), at(s, d));
        js.push(`tl.set("#${k} .cmd i",{display:"none"},0);`);
        const step = Math.min(0.09, (d * 0.55) / cmd.length);
        [...cmd].forEach((_, i) => js.push(`tl.set("#${k} .cmd i:nth-child(${i + 1})",{display:"inline"},${at(s, d * 0.3 + i * step)});`));
        js.push(`tl.fromTo("#${k} .ptime u",{scaleX:.05},{scaleX:.5,duration:${d},ease:"none"},${at(s, 0)});`);
        js.push(`tl.fromTo("#room",{scale:1.35},{scale:1.04,duration:.27,ease:"power2.out"},${at(s, 0)});tl.to("#room",{scale:1,duration:${round(d - 0.3)},ease:"power1.out"},${at(s, 0.27)});`);
        light("#C9D4DC", at(s, 0));
        sec(s, `t${s.idx}`, 0, d, head(s, 0.12));
      } else if (kind === "cut") {
        // the editor opens on the laptop, the camera dives into its timeline, then the cut plays full screen
        const b = extra(s, 0, "angle") ?? clip;
        const t1 = 1.0, t2 = Math.max(t1 + 1.6, d * 0.62);
        const [bad, good] = [plain(s.bullets?.[0] ?? "haath ruka hua"), plain(s.bullets?.[1] ?? "haath hil raha")];
        inScreen.push(`<div class="st ed" id="${k}"><div class="tb"><s></s><s></s><s></s></div><div class="tools">${"<i></i>".repeat(6)}</div><div class="prev">${vid(`${k}v`, clip, s.start, t1 + 0.3, 0)}</div><div class="insp">${"<i></i>".repeat(5)}</div><div class="tml"><div class="tr v"><span class="ca"></span><span class="cb"></span></div><div class="tr a"><span></span></div><div class="tr a2"><span></span></div><u class="ph"></u></div></div>`);
        show(`#${k}`, at(s, 0), at(s, t1 + 0.2));
        js.push(`tl.fromTo("#${k} .tml",{y:240},{y:0,duration:.4,ease:"power3.out"},${at(s, 0)});tl.fromTo("#${k} .prev",{scale:1.5,y:60},{scale:1,y:0,duration:.4,ease:"power3.out"},${at(s, 0)});tl.fromTo("#${k} .tools,#${k} .insp",{opacity:0},{opacity:1,duration:.3},${at(s, 0.2)});`);
        js.push(`tl.to("#room",{scale:2.3,duration:.3,ease:"power2.in"},${at(s, t1 - 0.2)});tl.set("#room",{scale:1},${at(s, t1 + 0.25)});`);
        light("#5E8FD6", at(s, 0));
        const swap = t1 + (t2 - t1) * 0.52; // the cut moves from the still hand to the moving one
        const X0 = 330, X1 = 640;
        const curve = `M0 130C60 128 120 132 200 128S330 130 380 118S470 60 520 34S600 14 640 20S740 70 800 40S900 20 960 30`;
        sec(s, `m${s.idx}`, t1, t2, `<div class="grid"></div>${head(s, 0.15, t2)}
<div class="card" id="${k}c">${vid(`${k}a`, clip, s.start + t1, t2 - t1, 0.2)}<div class="card2" id="${k}b">${vid(`${k}w`, b, s.start + t1, t2 - t1, 2)}</div></div>
<div class="macro"><div class="bar a" id="${k}A"><small>clip 1</small><svg viewBox="0 0 960 150" preserveAspectRatio="none"><path d="${curve}"/></svg></div><div class="bar b" id="${k}B"><small>clip 2</small><svg viewBox="0 0 960 150" preserveAspectRatio="none"><path d="M0 24C60 10 120 60 200 40S340 20 420 60S620 20 760 44S900 40 960 30"/></svg></div><div class="mk" id="${k}M"><u></u><span class="no">✕ ${esc(bad)}</span><span class="yes">✓ ${esc(good)}</span></div></div>`, "ui");
        js.push(`tl.set("#${k}A",{width:${X0}},0);tl.set("#${k}B,#${k}M",{x:${X0}},0);tl.set("#${k}M .yes",{opacity:0},0);tl.set("#${k}b",{opacity:0},0);
tl.fromTo("#m${s.idx} .macro",{y:80,opacity:0},{y:0,opacity:1,duration:.25,ease:"power3.out"},${at(s, t1)});
tl.to("#${k}A",{width:${X1},duration:.45,ease:"power3.inOut"},${at(s, swap - 0.3)});tl.to("#${k}B,#${k}M",{x:${X1},duration:.45,ease:"power3.inOut"},${at(s, swap - 0.3)});
tl.set("#${k}M .no",{opacity:0},${at(s, swap)});tl.set("#${k}M .yes",{opacity:1},${at(s, swap)});tl.set("#${k}M",{color:"${accent}"},${at(s, swap)});
tl.set("#${k}b",{opacity:1},${at(s, swap + 0.35)});`);
        // full screen: both angles pass in one sideways move
        const hit = t2 + (d - t2) * 0.45;
        sec(s, `f${s.idx}`, t2, d, `<div class="full" id="${k}f1">${vid(`${k}p`, clip, s.start + t2, hit - t2 + 0.2, 1.1, "cover hands")}</div><div class="full" id="${k}f2">${vid(`${k}q`, b, s.start + t2, d - t2, 6, "cover second")}</div><div class="shade"></div>`, "fs");
        js.push(`tl.set("#${k}f2",{xPercent:200},0);tl.fromTo("#${k}f1",{scale:1},{scale:1.08,duration:${round(hit - t2)},ease:"power2.in"},${at(s, t2)});tl.to("#${k}f1",{xPercent:-100,duration:.27,ease:"power3.inOut"},${at(s, hit - 0.1)});tl.fromTo("#${k}f2",{xPercent:100},{xPercent:0,duration:.27,ease:"power3.inOut",immediateRender:false},${at(s, hit - 0.1)});tl.fromTo("#${k}f2",{scale:1.35},{scale:1,duration:.4,ease:"power2.out",immediateRender:false},${at(s, hit - 0.1)});`);
      } else if (kind === "behind") {
        const cut = extra(s, 0, "cutout");
        const word = plain(s.panel?.mark ?? "").toUpperCase();
        const t1 = d * 0.52;
        sec(s, `m${s.idx}`, 0, t1, `<div class="grid"></div>${head(s, 0.05, t1)}<div class="stage"><div class="pl p1">${vid(`${k}a`, clip, s.start, t1, 0)}</div><div class="pl p2"><b>${esc(word)}</b></div><div class="pl p3">${vid(`${k}b`, cut, s.start, t1, 0)}</div></div>
<div class="tag g1">asli clip</div><div class="tag g3">copy: background gayab</div><div class="tag g2">text</div>`, "ui");
        js.push(`tl.set("#m${s.idx} .p2",{opacity:0},0);
tl.fromTo("#m${s.idx} .stage",{rotationY:0,rotationX:0,scale:1},{rotationY:32,rotationX:9,scale:.86,duration:.7,ease:"power3.inOut"},${at(s, 0.35)});
tl.fromTo("#m${s.idx} .p1",{z:0,x:0},{z:-230,x:-40,duration:.8,ease:"power3.inOut"},${at(s, 0.55)});tl.fromTo("#m${s.idx} .p3",{z:0,x:0},{z:230,x:40,duration:.8,ease:"power3.inOut"},${at(s, 0.55)});
tl.fromTo("#m${s.idx} .p2",{y:-700},{y:0,opacity:1,duration:.4,ease:"power3.out"},${at(s, t1 * 0.62)});
tl.fromTo("#m${s.idx} .g1,#m${s.idx} .g3",{opacity:0,y:20},{opacity:1,y:0,duration:.25,stagger:.25},${at(s, 1.2)});tl.fromTo("#m${s.idx} .g2",{opacity:0,y:20},{opacity:1,y:0,duration:.25},${at(s, t1 * 0.68)});`);
        sec(s, `f${s.idx}`, t1, d, `<div class="wall"></div><div class="tall t0">${vid(`${k}p`, clip, s.start + t1, d - t1, 0.1, "cover", 0.5)}</div><div class="word" id="${k}w" style="font-size:${Math.min(560, Math.round(2050 / Math.max(3, word.length)))}px">${[...word].map((c) => `<span>${esc(c)}</span>`).join("")}</div><div class="tall">${vid(`${k}q`, cut, s.start + t1, d - t1, 0.1, "cover", 0.5)}</div><div class="shade low"></div>`, "fs");
        js.push(`tl.fromTo("#${k}w span",{y:420,opacity:0},{y:0,opacity:1,duration:.3,stagger:.06,ease:"power3.out"},${at(s, t1 + 0.1)});tl.fromTo("#${k}w",{color:"${accent}"},{color:"#FFFFFF",duration:.17},${at(s, t1 + 0.75)});tl.fromTo("#f${s.idx}",{scale:1.12},{scale:1,duration:.27,ease:"power2.out"},${at(s, t1)});`);
      } else if (kind === "sound") {
        // "label|sound URL": the reel does what it says, so the useless sounds are heard until their lane falls
        const parts = (x: string) => { const [l, url] = x.split("|"); return { l: plain(l).trim(), url: url?.trim() }; };
        const goneP = (s.panel?.items ?? []).slice(0, 4).map(parts), keepP = parts(s.panel?.mark ?? "");
        const gone = goneP.map((x) => x.l), keep = keepP.l;
        const at0 = 1.1, slot = Math.max(0.3, (d - 2.6) / Math.max(1, gone.length));
        const lanes = [...gone.slice(0, 2), keep, ...gone.slice(2)];
        const lane = (l: string, i: number) => `<div class="lane ${l === keep ? "keep" : ""}" id="${k}l${i}" style="top:${i * 74}px"><span>${esc(l)}</span>${wave(11 + i * 7, 640, 60, l === keep ? "hits" : "hum")}</div>`;
        sec(s, `m${s.idx}`, 0, d, `<div class="grid"></div>${head(s)}<div class="card">${vid(`${k}a`, clip, s.start, d, 1)}</div><div class="lanes">${lanes.map(lane).join("")}<u class="ph2"></u></div>`, "ui");
        const heard = (url: string | undefined, id: string, len: number, volume: number) => {
          if (!url || !/^https?:\/\//i.test(url)) return "";
          const [src, t] = url.split("#t="); // "#t=2.6" starts the sound 2.6 s in
          ctx.assets.push({ name: `${id}.mp3`, src });
          return `<audio id="${id}" src="./assets/${id}.mp3" data-start="${s.start}" data-duration="${round(len)}" data-media-start="${Number(t) || 0}" data-volume="${volume}" data-track-index="${10 + ctx.assets.length}"></audio>`;
        };
        secs.push(goneP.map((x, n) => heard(x.url, `${k}g${n}`, at0 + n * slot + 0.15, 0.2)).join("") + heard(keepP.url, `${k}k`, d - 0.1, 1));
        let i = 0;
        const drop = rng(5);
        lanes.forEach((l, x) => {
          if (l === keep) return;
          js.push(`tl.to("#${k}l${x}",{y:1150,x:${Math.round(drop() * 260 - 130)},rotation:${Math.round(drop() * 60 - 30)},duration:.62,ease:"power2.in"},${at(s, at0 + i++ * slot)});`);
        });
        js.push(`tl.fromTo("#m${s.idx} .ph2",{x:0},{x:640,duration:${d},ease:"none"},${at(s, 0)});tl.to("#m${s.idx} .keep",{color:"${accent}",duration:.25},${at(s, at0 + i * slot)});tl.to("#m${s.idx} .keep svg",{scaleY:2.4,duration:.3,ease:"power3.out"},${at(s, at0 + i * slot)});`);
      } else if (kind === "compare") {
        const cut = extra(s, 0, "cutout"), b = extraMedia(ctx, s.panel?.items?.[1], `cloth-${s.idx}`);
        const word = plain(s.panel?.mark ?? "").toUpperCase();
        const [pre, post] = [plain(s.bullets?.[0] ?? "Pehle"), plain(s.bullets?.[1] ?? "Baad")];
        inScreen.push(`<div class="st cmp" id="${k}"><div class="half l"><div class="in">${vid(`${k}a`, clip, s.start, d, 0.1, "cover", 0.4)}</div></div><div class="half r"><div class="in">${vid(`${k}b`, clip, s.start, d, 0.1, "cover", 0.4)}<b class="mini">${esc(word)}</b>${vid(`${k}c`, cut, s.start, d, 0.1, "cover", 0.4)}</div></div><u class="vs"></u></div>`);
        show(`#${k}`, at(s, 0), at(s, d));
        js.push(`tl.set("#room",{scale:1.35},${at(s, 0)});tl.to("#room",{scale:1,duration:.27,ease:"power2.out"},${at(s, 0.02)});tl.fromTo("#${k} .r",{xPercent:100},{xPercent:0,duration:.35,ease:"power3.out"},${at(s, 0.55)});tl.fromTo("#${k} .mini",{opacity:0,y:120},{opacity:1,y:0,duration:.3,ease:"power3.out"},${at(s, 0.95)});`);
        light("#D9C7A6", at(s, 0.5));
        // the cloth of the clip pours out over the keyboard
        const spill = d * 0.56;
        if (b) {
          secs.push(`<section id="c${s.idx}" class="clip" data-start="${at(s, spill)}" data-duration="${round(ctx.total - s.start - spill)}" data-track-index="3" style="z-index:12"><div class="cloth"><div class="tex">${vid(`${k}t`, b, s.start + spill, ctx.total - s.start - spill, 0, "cover")}</div>${folds()}</div></section>`);
          js.push(`tl.fromTo("#c${s.idx} .cloth",{clipPath:"inset(0 0 100% 0)",y:-30},{clipPath:"inset(0 0 0% 0)",y:0,duration:.75,ease:"power3.out"},${at(s, spill)});`);
        }
        sec(s, `t${s.idx}`, 0, d, `${head(s, 0.05, d)}<div class="lbl l1">${esc(pre)}</div><div class="lbl l2">${esc(post)}</div>`);
        js.push(`tl.fromTo("#t${s.idx} .l2",{opacity:0},{opacity:1,duration:.15},${at(s, 0.7)});`);
      } else sec(s, `t${s.idx}`, 0, d, head(s));
      const c = captions(s);
      js.push(c.js);
      secs.push(`<section id="k${n}" class="clip" data-start="${s.start}" data-duration="${d}" data-track-index="7" style="z-index:30">${c.html}</section>`);
    });

    const c = ctx.cta;
    js.push(`tl.set("#room",{scale:1},${c.start});tl.fromTo("#logoS",{scale:.7,opacity:0},{scale:1,opacity:1,duration:.3,ease:"power3.out"},${round(c.start + 0.1)});tl.to("#glow,#spill",{color:"${accent}",duration:.4},${c.start});tl.fromTo("#say .bw",{opacity:0,y:34},{opacity:1,y:0,duration:.16,stagger:.09,ease:"power3.out"},${round(c.start + 0.15)});tl.fromTo("#say .hit",{color:"${accent}"},{color:"#FFFFFF",duration:.17},${round(c.start + 0.8)});`);
    const D = "#05080F";
    const css = `@font-face{font-family:"Anton";src:url(./assets/anton.ttf);font-display:block}
#room{transform-origin:50% 47%;z-index:1}
.dark{position:absolute;inset:0;background:radial-gradient(900px 700px at 50% 46%,${rgba(primary, 0.34)},transparent 70%),linear-gradient(180deg,#070C17 0,#0B1424 58%,${D} 64%,#04060B 100%)}
.bok{position:absolute;border-radius:50%;filter:blur(26px)}
#glow{position:absolute;left:-60px;right:-60px;top:430px;height:960px;color:#C9D4DC;background:radial-gradient(closest-side,currentColor,transparent);opacity:.2}
.lid{position:absolute;left:${SCR.x - 16}px;top:${SCR.y - 16}px;width:${SCR.w + 32}px;height:${SCR.h + 36}px;border-radius:26px 26px 6px 6px;background:#0A0D13;box-shadow:0 0 0 2px #2B3444,0 -2px 0 3px #3A465A,0 40px 90px rgba(0,0,0,.7)}
.scr{position:absolute;left:${SCR.x}px;top:${SCR.y}px;width:${SCR.w}px;height:${SCR.h}px;border-radius:10px;overflow:hidden;background:#0D1422}
.hinge{position:absolute;left:${SCR.x - 26}px;top:${DECK_Y - 2}px;width:${SCR.w + 52}px;height:12px;background:linear-gradient(180deg,#465469,#10151F);border-radius:3px;z-index:2}
.deckw{position:absolute;left:0;right:0;top:${DECK_Y + 8}px;height:640px;perspective:900px;perspective-origin:50% 0}
.deck{position:absolute;left:${SCR.x - 26}px;width:${SCR.w + 52}px;height:760px;transform-origin:50% 0;transform:rotateX(52deg);border-radius:0 0 40px 40px;background:linear-gradient(180deg,#2A3342,#141A25 60%,#0B0F17);padding:34px 40px;box-shadow:0 0 0 2px #323E50}
.kr{display:flex;gap:9px;margin-bottom:9px}.kr i{flex:1;height:62px;border-radius:9px;background:linear-gradient(180deg,#141A25,#0A0E16);box-shadow:inset 0 2px 0 rgba(255,255,255,.13)}.kr .sp{flex:5}
.pad{margin:16px auto 0;width:430px;height:250px;border-radius:20px;background:#18202D;box-shadow:inset 0 0 0 2px #2E394B}
#spill{position:absolute;inset:0;color:#C9D4DC;background:linear-gradient(180deg,currentColor,transparent 62%);opacity:.42;mix-blend-mode:screen;border-radius:inherit}
.st{position:absolute;inset:0;opacity:0}
.player{position:absolute;left:64px;top:22px;width:820px;height:461px;border-radius:10px;overflow:hidden;background:#000}.player video{filter:saturate(.72) contrast(.9)}.ptime{position:absolute;left:24px;right:24px;bottom:18px;height:7px;border-radius:4px;background:rgba(255,255,255,.35)}.ptime u{position:absolute;inset:0;background:#fff;border-radius:4px;transform-origin:0 50%}
.cmd{position:absolute;left:64px;right:64px;bottom:20px;height:80px;border-radius:16px;background:#182338;box-shadow:inset 0 0 0 2px ${rgba(accent, 0.6)};color:#fff;font:600 44px/80px "JetBrains Mono",ui-monospace,monospace;padding:0 26px;white-space:nowrap}.cmd i{font-style:normal}.cmd b{color:${accent};margin-right:18px}.crt{display:inline-block;width:5px;height:44px;background:${accent};vertical-align:-8px;margin-left:6px}
.tb{position:absolute;left:0;right:0;top:0;height:36px;background:#172136;display:flex;gap:10px;align-items:center;padding-left:18px}.tb s{width:13px;height:13px;border-radius:50%;background:#41506B}
.tools{position:absolute;left:18px;top:56px;width:52px}.tools i{display:block;height:40px;margin-bottom:13px;border-radius:10px;background:#1C2942}.insp{position:absolute;right:18px;top:56px;width:160px}.insp i{display:block;height:26px;margin-bottom:20px;border-radius:7px;background:#1C2942}.insp i:nth-child(2n){width:70%}
.prev{position:absolute;left:94px;top:52px;width:570px;height:321px;border-radius:8px;overflow:hidden;transform-origin:50% 50%}
.tml{position:absolute;left:0;right:0;bottom:0;height:208px;background:#111A2C;border-top:2px solid #26344F;padding:22px 18px}.tr{position:relative;margin-bottom:10px;border-radius:8px;background:#0C1322}.tr span{position:absolute;top:0;bottom:0;border-radius:8px}.v{height:70px}.ca{left:0;width:45%;background:${primary}}.cb{left:45.6%;width:40%;background:${mix(primary, accent, 0.6)}}.a{height:38px}.a span{left:0;width:85%;background:#2C6E62}.a2{height:38px}.a2 span{left:20%;width:44%;background:#6A5A2C}.ph{position:absolute;left:44%;top:6px;bottom:6px;width:4px;background:#fff}
.ui{background:linear-gradient(180deg,#0A1120,#0E182B 55%,#090F1B);z-index:10}.grid{position:absolute;inset:0;background-image:radial-gradient(${rgba("#8FB4E8", 0.2)} 2px,transparent 2.5px);background-size:44px 44px;-webkit-mask-image:linear-gradient(180deg,#000,transparent 90%)}
.head{position:absolute;left:60px;right:60px;top:252px;text-align:center;font-family:"Anton";line-height:1.12;color:#fff;letter-spacing:.005em;text-shadow:0 10px 40px rgba(0,0,0,.55);z-index:20}.head .bw{display:inline-block}
.card{position:absolute;left:90px;top:462px;width:900px;height:506px;border-radius:26px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 3px #2A3A58}.card2{position:absolute;inset:0}
.macro{position:absolute;left:60px;top:1050px;width:960px;height:240px}.bar{position:absolute;top:62px;left:0;height:178px;border-radius:18px;overflow:hidden}.bar small{position:absolute;left:20px;top:12px;font:700 28px/1 var(--fb);color:rgba(255,255,255,.85)}.bar svg{position:absolute;left:0;top:28px;width:960px;height:150px}.bar path{fill:none;stroke:#fff;stroke-width:7;stroke-linecap:round}.bar.a{background:${primary}}.bar.b{width:960px;background:${mix(primary, accent, 0.62)}}.macro{overflow:hidden}
.mk{position:absolute;left:-4px;top:0;height:240px;color:${RED}}.mk u{position:absolute;left:0;top:44px;bottom:0;width:8px;background:#fff}.mk span{position:absolute;left:4px;top:0;transform:translateX(-50%);white-space:nowrap;border-radius:12px;background:currentColor;font:800 34px/52px var(--fb);padding:0 20px;-webkit-text-fill-color:#07111F}
.fs{z-index:10;background:#0A1120}.full{position:absolute;inset:0;overflow:hidden}.hands{object-position:67% 50%}.second{object-position:38% 50%}.shade{position:absolute;left:0;right:0;bottom:0;height:900px;background:linear-gradient(0deg,rgba(4,7,14,.72),transparent)}.shade.low{height:760px}
.stage{position:absolute;left:110px;top:640px;width:860px;height:484px;transform-style:preserve-3d;transform-origin:50% 50%}.ui .stage{transform-style:preserve-3d}.pl{position:absolute;inset:0;border-radius:20px;overflow:hidden}.p1{box-shadow:0 0 0 4px #3A4D70}.p2,.p3{box-shadow:0 0 0 4px ${rgba(accent, 0.75)}}.p2{display:flex;align-items:center;justify-content:center}.p2 b{font:400 330px/1 "Anton";color:#fff}
.ui{perspective:1700px}.tag{position:absolute;font:800 36px/60px var(--fb);color:#07111F;background:${accent};border-radius:14px;padding:0 22px}.g1{left:90px;top:1236px;background:#C7D3E6}.g2{left:90px;top:520px;background:#fff}.g3{right:90px;top:1236px}
.wall{position:absolute;inset:0;background:linear-gradient(180deg,#C9D2D1,#D3DAD8 50%)}.tall{position:absolute;left:-1130px;top:408px;width:2688px;height:1512px}.t0{-webkit-mask-image:linear-gradient(180deg,transparent 0,#000 150px)}
.word{position:absolute;left:0;right:0;top:300px;text-align:center;font-family:"Anton";line-height:1.1;color:#fff;text-shadow:0 14px 50px rgba(10,20,40,.45)}.word span{display:inline-block}
.lanes{position:absolute;left:60px;top:1004px;width:960px;height:370px}.lane{position:absolute;left:0;width:960px;height:62px;color:#8FA2C4;display:flex;align-items:center}.lane span{width:290px;font:800 36px/62px var(--fb)}.lane svg{background:#16223A;border-radius:12px}.keep{color:#fff;transform-origin:0 50%}.keep svg{background:${rgba(accent, 0.22)}}.ph2{position:absolute;left:290px;top:-10px;height:380px;width:5px;background:#fff}
.half{position:absolute;top:0;bottom:0;width:50%;overflow:hidden}.half.r{left:50%}.half .in{position:absolute;left:-440px;top:0;width:1067px;height:600px}.half.l .cover{filter:saturate(.35) contrast(.82) brightness(.86)}.mini{position:absolute;left:440px;width:474px;top:8px;text-align:center;font:400 215px/1.1 "Anton";color:#fff;text-shadow:0 8px 30px rgba(10,20,40,.45)}.vs{position:absolute;left:50%;top:0;bottom:0;width:6px;margin-left:-3px;background:#fff}
.lbl{position:absolute;z-index:20;top:${SCR.y + SCR.h - 176}px;font:800 38px/60px var(--fb);border-radius:12px;padding:0 22px;color:#07111F;background:#C7D3E6}.l1{left:${SCR.x + 24}px}.l2{right:${W - SCR.x - SCR.w + 24}px;background:${accent}}
.cloth{position:absolute;left:0;top:${SCR.y + SCR.h - 96}px;width:1080px;height:760px;filter:drop-shadow(0 30px 40px rgba(0,0,0,.6))}.tex{position:absolute;inset:0;overflow:hidden;-webkit-mask-image:url("${clothMask()}");-webkit-mask-size:100% 100%}.cloth svg{position:absolute;inset:0}
.cap{position:absolute;left:60px;right:60px;top:1392px;text-align:center;opacity:0}.cap span{display:inline-block;font:800 62px/1.2 var(--fb);color:#fff;text-shadow:0 0 22px rgba(0,0,0,.9),0 4px 10px rgba(0,0,0,.8)}.cap b{font-weight:800;color:${accent}}
.handle{position:absolute;left:0;right:0;top:196px;text-align:center;font:700 32px/1 var(--fb);color:rgba(255,255,255,.8);text-shadow:0 2px 12px rgba(0,0,0,.7)}
#cta{display:block;z-index:25}#cta .head{top:252px}#logoS{position:absolute;left:${SCR.x}px;top:${SCR.y}px;width:${SCR.w}px;height:${SCR.h}px;border-radius:10px;background:radial-gradient(circle at 50% 42%,${mix(primary, "#0B1424", 0.25)},#0B1424 78%);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px;color:#fff;font:800 54px/1 var(--fb)}#logoS .lg{width:210px;height:210px}#logoS .lg img{width:100%;height:100%;object-fit:contain}#logoS .lg.mono{border-radius:50%;background:${primary};display:flex;align-items:center;justify-content:center}`;
    const body = `<div id="roomc" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="0"><div id="room" style="position:absolute;inset:0"><div class="dark"></div><div class="bok" style="left:70px;top:330px;width:150px;height:150px;background:${rgba("#FFB35C", 0.32)}"></div><div class="bok" style="right:60px;top:410px;width:110px;height:110px;background:${rgba(accent, 0.3)}"></div><div id="glow"></div><div class="deckw"><div class="deck">${keyboard()}<div id="spill"></div></div></div><div class="hinge"></div><div class="lid"></div><div class="scr">${inScreen.join("")}</div></div></div>
${secs.join("\n")}
<div id="who" class="clip" data-start="0" data-duration="${c.start}" data-track-index="9" style="z-index:31"><div class="handle">${esc(ctx.handle)}</div></div>
<section id="cta" class="clip" data-start="${c.start}" data-duration="${c.dur}" data-track-index="1"><div class="head" id="say" style="font-size:112px">${c.text.split("|").map((l) => `<div>${big(l)}</div>`).join("")}</div><div id="logoS">${logoTag(ctx, "lg")}<span>${esc(ctx.handle)}</span></div><i class="c-a"></i><i class="c-c"></i></section>`;
    return { css, body, js: js.join("\n") };
  },
  thumbAt: (ctx) => {
    const s = ctx.scenes.find((x) => x.panel?.title === "desk:behind") ?? ctx.scenes[0];
    return s ? round(s.end - 0.6) : 0.5;
  },
};

const CLOTH = "M66 0H1014C1016 90 1030 150 1052 230C1086 350 1080 420 1080 520V640C1010 700 940 640 860 690C770 746 690 660 590 712C490 760 400 676 300 716C200 752 110 680 0 706V430C20 330 50 240 60 150Z";
const clothMask = () => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 760" preserveAspectRatio="none"><path d="${CLOTH}" fill="#fff"/></svg>`)}`;
/** Light and dark along the cloth's folds. */
function folds(): string {
  const f = [[120, 110, 0.3], [300, 50, 0.2], [430, 130, 0.34], [690, 70, 0.2], [800, 150, 0.32]];
  const p = f.map(([x, w, o]) => {
    const e = 540 + (x - 540) * 1.16;
    return `<path d="M${x} 0C${x + 14} 230 ${e - 26} 430 ${e} 760h${w * 1.5}C${e + w} 430 ${x + w - 8} 230 ${x + w * 0.5} 0Z" fill="#000" opacity="${o}"/><path d="M${x - 40} 0C${x - 24} 230 ${e - 80} 430 ${e - 56} 760h${w * 0.5}C${e - 40} 430 ${x - 8} 230 ${x - 22} 0Z" fill="#FFE9D6" opacity="${round(o * 0.42)}"/>`;
  }).join("");
  return `<svg viewBox="0 0 1080 760" width="1080" height="760"><defs><clipPath id="clothc"><path d="${CLOTH}"/></clipPath><filter id="soft"><feGaussianBlur stdDeviation="26"/></filter><linearGradient id="bendc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".1"/><stop offset=".24" stop-color="#000" stop-opacity=".1"/><stop offset=".3" stop-color="#FFF3E4" stop-opacity=".14"/><stop offset=".42" stop-color="#000" stop-opacity=".12"/><stop offset="1" stop-color="#000" stop-opacity=".5"/></linearGradient></defs><g clip-path="url(#clothc)"><g filter="url(#soft)">${p}</g><rect width="1080" height="760" fill="url(#bendc)"/></g></svg>`;
}
