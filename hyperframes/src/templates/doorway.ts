// "doorway": a calm paper page for a dua said on leaving home (or entering a place). Everyday things arrive as cut-outs
// with one place left empty; then an old door opens a little more with every line recited, and the light it lets out
// becomes a path across the page. No person is ever drawn.
import { at, brandBar, ctaHtml, esc, mix, plain, rgba, round, W, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";
import { extraMedia } from "./extra-media.ts";
import { runningText } from "./running-text.ts";
import { baseFilmCss, isArabic, rng, text } from "./zikr-film-kit.ts";

/** The doorway on the page. */
const D = { x: 300, y: 620, w: 480, h: 690 };
const FLOOR = D.y + D.h;
/** The brass ring on the door photo, where a knock lands. */
const RING = { x: D.x + D.w * 0.612, y: D.y + D.h * 0.54 };
/** How far each shot opens the door (degrees), how wide its light falls, and how bright the page gets. */
const STEP: Record<string, { open: number; light: number; day: number }> = {
  knock: { open: 0, light: 0, day: 0 },
  closed: { open: 0, light: 0, day: 0 },
  light: { open: 16, light: 0.2, day: 0.35 },
  path: { open: 46, light: 0.7, day: 0.65 },
  open: { open: 98, light: 1, day: 1 },
  shadow: { open: 98, light: 1, day: 1 },
};

export const doorway: TemplateDef = {
  id: "doorway",
  name: "Doorway (a door opens line by line)",
  description:
    "Calm paper page for a dua of leaving home, entering a mosque, travel: everyday things arrive as cut-outs and one place stays empty, then an old wooden door opens a little more with each recited line and its light becomes a path. scene.panel.title = \"door:<shot>\", shots in order: leave (panel.items = \"label|cut-out image URL\", up to 3; the 4th place shows a question mark), knock and/or closed (the first of them: media = the door photo, two leaves meeting in the middle, panel.items[0] = the view behind it), light, path, open (one recited line each, Arabic with harakat in headline), shadow (bullets[0] = reference; the lines recited before it are listed again). Never draws a person. voiceoverText runs on screen when the reel's running text is on.",
  tags: ["dua", "islamic", "calm", "story", "home", "travel"],
  defaultSceneSec: 5,
  ctaSec: 5,
  fonts: { heading: "Inter", body: "Inter" },
  build(ctx: Ctx) {
    const sf = ctx.brand.scriptFonts;
    let arabicFamily = `"Amiri Quran","Amiri","Noto Naskh Arabic",serif`;
    let face = "";
    if (sf?.arabic && /^https?:\/\//i.test(sf.arabic)) {
      const ext = sf.arabic.toLowerCase().match(/\.(ttf|otf|woff2?)(?:\?|$)/)?.[1] ?? "ttf";
      ctx.assets.push({ name: `arabic.${ext}`, src: sf.arabic });
      face = `@font-face{font-family:"Brand Arabic";src:url(./assets/arabic.${ext});font-display:block;size-adjust:${Math.max(150, Number(sf.arabicScale) || 0)}%}`;
      arabicFamily = `"Brand Arabic",${arabicFamily}`;
    }
    // the corner chip and the end card show the website, not the social handle
    if (ctx.brand.website) { ctx.name = ctx.brand.website; ctx.handle = ""; }
    const { primary, secondary, accent, background, text: ink } = ctx.pal;
    const shot = (s: TimedScene) => (s.panel?.title ?? "").split(":")[1] ?? "";
    const js: string[] = [];
    const doorShot = ctx.scenes.find((s) => ["knock", "closed"].includes(shot(s)));
    const doorSrc = doorShot?.m?.path;
    const view = extraMedia(ctx, doorShot?.panel?.items?.[0], "view");
    const from = doorShot?.start ?? 0;

    // ------------------------------------------------ the things we never forget
    const leave = ctx.scenes.find((s) => shot(s) === "leave");
    let things = "";
    if (leave) {
      const items = (leave.panel?.items ?? []).slice(0, 3).map((x) => x.split("|"));
      const cells = [...items.map(([label, url], i) => ({ label, img: extraMedia(ctx, url, `thing-${i + 1}`)?.path })), { label: "؟", img: undefined }];
      things = `<div id="things">${cells.map((c, i) => `<div class="cell c${i}">${c.img ? `<img src="${c.img}" alt=""/><span>${esc(c.label)}</span>` : i === cells.length - 1 ? `<div class="none"><b>؟</b></div>` : `<span>${esc(c.label)}</span>`}</div>`).join("")}</div>`;
      cells.forEach((_, i) => js.push(`tl.fromTo("#things .c${i}",{opacity:0,y:-60,rotation:${i % 2 ? 7 : -7}},{opacity:1,y:0,rotation:0,duration:.55,ease:"power3.out"},${at(leave, 0.12 + i * Math.min(0.75, leave.dur / 5))});`));
      js.push(`tl.to("#things .none",{scale:1.05,duration:.7,ease:"sine.inOut",yoyo:true,repeat:3},${at(leave, Math.min(leave.dur - 1, 2.9))});tl.to("#things",{opacity:0,y:-40,duration:.35},${at(leave, leave.dur - 0.35)});`);
    }

    // ------------------------------------------------ the door and its light
    // a reel that opens on the door shows it from the very first frame (that frame is also the cover)
    js.push(`${from > 0 ? `tl.set("#door",{opacity:0},0);tl.to("#door",{opacity:1,duration:.5},${round(from - 0.1)});` : ""}tl.set("#ray,#way,#out,#dark",{opacity:0},0);tl.set("#ray",{scaleX:.05},0);`);
    let was = 0;
    const rings: string[] = [];
    ctx.scenes.forEach((s) => {
      const k = shot(s), st = STEP[k];
      if (!st) return;
      const dur = Math.min(2.2, s.dur * 0.5);
      if (st.open !== was) {
        js.push(`tl.to("#leafL",{rotationY:${-st.open},duration:${dur},ease:"power2.inOut"},${at(s, 0.1)});tl.to("#leafR",{rotationY:${st.open},duration:${dur},ease:"power2.inOut"},${at(s, 0.1)});`);
        js.push(`tl.to("#ray",{opacity:1,scaleX:${st.light},duration:${dur},ease:"power2.inOut"},${at(s, 0.1)});tl.to("#dusk",{opacity:${round(1 - st.day)},duration:${dur}},${at(s, 0.1)});`);
        was = st.open;
      }
      if (k === "knock") {
        // three knocks, a pause, three more: rings spread from the door ring and the leaves shake a little
        [0, 1, 2, 5, 6, 7].map((n) => 0.25 + n * 0.32).filter((t) => t < s.dur - 0.5).forEach((t, n) => {
          js.push(`tl.fromTo("#kn${n}",{scale:.3,opacity:.95,transformOrigin:"50% 50%"},{scale:1,opacity:0,duration:.6,ease:"power2.out"},${at(s, t)});tl.fromTo(".persp,.hole",{x:0},{x:4,duration:.045,yoyo:true,repeat:3,ease:"none"},${at(s, t)});`);
          rings.push(`<circle id="kn${n}" cx="${RING.x}" cy="${RING.y}" r="150" fill="none" stroke="#FFF1CF" stroke-width="13" opacity="0"/>`);
        });
      }
      if (k === "closed") js.push(`tl.fromTo("#set",{scale:1},{scale:1.05,duration:${s.dur},ease:"sine.inOut"},${at(s, 0)});`);
      if (k === "path") js.push(`tl.to("#way",{opacity:1,duration:1.2,ease:"sine.inOut"},${at(s, 0.7)});`);
      if (k === "open") js.push(`tl.fromTo("#out",{opacity:0,scale:.55},{opacity:1,scale:1,duration:${round(Math.min(2.6, s.dur * 0.6))},ease:"power2.out"},${at(s, 0.6)});tl.to("#way,#ray",{opacity:0,duration:.8},${at(s, 0.9)});`);
      if (k === "shadow") js.push(`tl.fromTo("#dark",{opacity:0,x:0},{opacity:.85,duration:.35},${at(s, 0)});tl.to("#dark",{x:900,opacity:0,duration:${round(s.dur * 0.6)},ease:"power1.in"},${at(s, 0.6)});`);
    });

    const recited = ctx.scenes.filter((s) => ["light", "path", "open"].includes(shot(s)) && isArabic(s.headline));
    const texts = ctx.scenes.map((s, i) => {
      const sel = `#s${s.idx}`;
      if (i) js.push(`tl.fromTo("${sel} .in",{y:22,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out",stagger:.18},${at(s, 0.1)});`);
      if (i < ctx.scenes.length - 1) js.push(`tl.to("${sel}",{opacity:0,duration:.2},${at(s, s.dur - 0.2)});`);
      const ref = plain(s.bullets?.[0]).trim();
      const refHtml = ref ? `<div class="in ref">${esc(ref)}</div>` : "";
      const inner = shot(s) === "shadow"
        ? `<div class="box say list">${recited.map((r) => text(r.headline, 66, 50, 20)).join("")}${refHtml}</div>`
        : `<div class="box say">${isArabic(s.headline) ? text(s.headline, 104, 56, 14) : text(s.headline, 104, 64, 20)}${text(s.subtext, 56, 42, 28, "sub")}${refHtml}</div>`;
      return `<section id="s${s.idx}" class="clip scene" data-start="${s.start}" data-duration="${s.dur}" data-track-index="3" style="z-index:20">${inner}</section>`;
    });
    // the words said about the door are captions; the line on screen itself is not marked word by word
    const run = runningText(ctx, texts.map((t) => t.replace(/class="w"/g, 'class="w "')), "bottom:448px");
    js.push(run.js);

    // the light settles into a path that winds towards the viewer
    const way = `M${D.x + 90} ${FLOOR}C${D.x + 40} ${FLOOR + 130} 470 ${FLOOR + 190} 330 ${FLOOR + 330}C230 ${FLOOR + 440} 130 ${FLOOR + 520} 40 1920H880C850 ${FLOOR + 520} 800 ${FLOOR + 430} 800 ${FLOOR + 330}C800 ${FLOOR + 210} 740 ${FLOOR + 120} ${D.x + D.w - 90} ${FLOOR}Z`;
    const r = rng(23);
    const pebbles = Array.from({ length: 90 }, () => {
      const v = Math.pow(r(), 0.7), y = FLOOR + 14 + v * 560, half = 140 + v * 260;
      return `<ellipse cx="${round(540 - v * 60 + (r() * 2 - 1) * half)}" cy="${round(y)}" rx="${round(5 + v * 20 * r())}" ry="${round(2 + v * 7 * r())}" fill="${r() > 0.5 ? "#FFFFFF" : secondary}" opacity="${round(0.25 + r() * 0.35)}"/>`;
    }).join("");
    const wood = mix(primary, "#2A130A", 0.45);
    const door = doorSrc
      ? `<div class="leaf" id="leafL"><i style="background-image:url(${doorSrc})"></i></div><div class="leaf" id="leafR"><i style="background-image:url(${doorSrc})"></i></div>`
      : `<div class="leaf" id="leafL" style="background:${wood}"></div><div class="leaf" id="leafR" style="background:${wood}"></div>`;
    const css = `${face}${baseFilmCss(arabicFamily)}
#page{position:absolute;inset:0;background:radial-gradient(1200px 1100px at 50% 50%,#fff,${background} 70%)}
#dusk{position:absolute;inset:0;background:linear-gradient(180deg,${rgba(mix(secondary, "#6B5A48", 0.5), 0.2)},${rgba(mix(primary, "#4A3A30", 0.6), 0.24)})}
.rule{position:absolute;inset:150px 44px 60px;border:3px solid ${rgba(secondary, 0.4)};border-radius:36px}
#set{position:absolute;inset:0;transform-origin:540px ${FLOOR}px}
.jamb{position:absolute;left:${D.x - 44}px;top:${D.y - 44}px;width:${D.w + 88}px;height:${D.h + 44}px;border-radius:18px 18px 0 0;background:linear-gradient(90deg,${mix(wood, "#000000", 0.25)},${wood} 9%,${mix(wood, secondary, 0.25)} 50%,${wood} 91%,${mix(wood, "#000000", 0.25)});box-shadow:0 30px 60px ${rgba("#2B1D15", 0.35)},inset 0 0 0 5px ${rgba(secondary, 0.65)}}
.step{position:absolute;left:${D.x - 84}px;top:${FLOOR}px;width:${D.w + 168}px;height:34px;border-radius:6px;background:linear-gradient(180deg,#D8C7AC,#A98F6E);box-shadow:0 22px 34px ${rgba("#2B1D15", 0.28)}}
.hole{position:absolute;left:${D.x}px;top:${D.y}px;width:${D.w}px;height:${D.h}px;overflow:hidden;background:linear-gradient(180deg,#FFF6D8,#FFE3A0)}
.hole img,#out img{position:absolute;width:1500px;height:1000px;object-fit:cover;left:-435px;top:-140px;filter:brightness(1.06)}
.persp{position:absolute;left:${D.x}px;top:${D.y}px;width:${D.w}px;height:${D.h}px;perspective:1500px}
.leaf{position:absolute;top:0;bottom:0;overflow:hidden;box-shadow:inset 0 0 0 2px ${rgba("#1A0B05", 0.5)};backface-visibility:visible}.leaf i{position:absolute;top:0;height:100%;width:${D.w}px;background-size:100% 100%}
#leafL{left:0;width:51%;transform-origin:0 50%}#leafL i{left:0}#leafR{left:51%;width:49%;transform-origin:100% 50%}#leafR i{right:0}
#light,#rings{position:absolute;inset:0;width:${W}px;height:1920px}#ray{transform-origin:540px ${FLOOR}px}
#out{position:absolute;left:-60px;top:${D.y - 120}px;width:1200px;height:1420px;transform-origin:50% 45%;-webkit-mask-image:radial-gradient(ellipse 50% 50% at 50% 48%,#000 50%,transparent 100%)}#out img{width:2550px;height:1700px;left:-541px;top:-301px}
#dark{position:absolute;left:180px;top:${FLOOR - 330}px;width:720px;height:520px}
#things{position:absolute;left:90px;right:90px;top:560px;height:790px}.cell{position:absolute;width:430px;height:380px;display:flex;flex-direction:column;align-items:center;justify-content:center}.c0{right:0;top:0}.c1{left:0;top:0}.c2{right:0;top:400px}.c3{left:0;top:400px}
.cell img{max-width:330px;max-height:268px;filter:drop-shadow(0 22px 20px ${rgba("#2B1D15", 0.32)})}.cell span{font:700 50px/1.7 var(--fh);color:${ink}}.none{width:270px;height:270px;border-radius:40px;border:6px dashed ${secondary};display:flex;align-items:center;justify-content:center}.none b{font:700 170px/1.3 var(--fh);color:${primary}}
.say{left:90px;right:90px;top:262px;min-height:270px;color:${ink}}.say .acc{color:${primary}}.say .ar{color:${primary}}.say .ref{margin-top:14px;font:700 40px/1.5 var(--fb);color:${accent};border:3px solid ${rgba(accent, 0.6)};border-radius:999px;padding:2px 34px 10px;background:${rgba(background, 0.8)}}.list{gap:0;top:236px}.say .ref{position:absolute;right:0;top:-88px;margin:0;font-size:36px}.say.list .ref{top:-62px}#root .scene .list .ar,#root .scene .list .ar *{line-height:1.5!important}
#cta .ctext,#cta .eyebrow{color:${ink}}#cta .clogo{background:#fff}#cta .clogo img{padding:0;object-fit:cover}#url span{position:absolute;left:0;right:0;top:204px;text-align:center;font:700 40px/1 var(--fb);color:${ink}}`;
    const body = `<div id="bg" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="0"><div id="page"></div><div id="dusk"></div><div class="rule"></div><div id="set"><div id="door"><div class="jamb"></div><div class="hole">${view ? `<img src="${view.path}" alt=""/>` : ""}</div>
<svg id="light" viewBox="0 0 ${W} 1920"><defs><linearGradient id="rayg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE08A"/><stop offset=".55" stop-color="#FFEBB4" stop-opacity=".8"/><stop offset="1" stop-color="#FFF6DD" stop-opacity="0"/></linearGradient><filter id="raysoft" x="-20%" y="-5%" width="140%" height="110%"><feGaussianBlur stdDeviation="9"/></filter></defs><g id="ray"><path d="M${D.x} ${FLOOR}H${D.x + D.w}L1240 1920H-160Z" fill="url(#rayg)" filter="url(#raysoft)"/></g><clipPath id="wayc"><path d="${way}"/></clipPath><linearGradient id="wayg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF3C9"/><stop offset="1" stop-color="${mix("#FFE7A8", secondary, 0.25)}"/></linearGradient><g id="way"><path d="${way}" fill="url(#wayg)" stroke="${rgba(secondary, 0.5)}" stroke-width="5"/><g clip-path="url(#wayc)">${pebbles}</g></g></svg>
<div class="step"></div><div id="out">${view ? `<img src="${view.path}" alt=""/>` : ""}</div><div class="persp">${door}</div><svg id="rings" viewBox="0 0 ${W} 1920">${rings.join("")}</svg>
<svg id="dark" viewBox="0 0 720 520"><defs><filter id="ds" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="26"/></filter></defs><path filter="url(#ds)" fill="#1B1410" d="M80 420C40 330 130 300 150 220C170 130 260 90 330 130C400 60 520 110 530 210C610 230 660 330 620 420C560 480 160 490 80 420Z"/></svg></div></div>${things}</div>
${texts.join("\n")}
${run.html}
${brandBar(ctx, "#2B1D15", `background:${rgba("#FFFFFF", 0.86)};padding:8px 28px 8px 8px;border-radius:999px;z-index:50`)}
${ctaHtml(ctx, { variant: "minimal", bg: rgba(mix(background, "#FFFFFF", 0.3), 0.98), fg: ink, pillBg: primary, pillFg: "#FFFFFF" })}
${ctx.handle ? "" : `<div id="url" class="clip" data-start="${ctx.cta.start}" data-duration="${ctx.cta.dur}" data-track-index="8" style="z-index:51"><span>${esc(ctx.name)}</span></div>`}`;
    return { css: css + run.css, body, js: js.join("\n") };
  },
  thumbAt: (ctx) => {
    const s = ctx.scenes.find((x) => x.panel?.title === "door:open") ?? ctx.scenes[0];
    return s ? round(s.end - 0.6) : 0.5;
  },
};
