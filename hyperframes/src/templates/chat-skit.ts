// Chat skit: a short story told as a phone chat between two friends (faceless). The chat keeps growing across scenes,
// like a real conversation: a friend asks, sends a photo or a forwarded AI answer, the other replies with a prompt and
// the result. Then the chat steps back and the brand is revealed, and the end card asks viewers to forward the video.
// The chat screen is drawn in the brand colours (not a copy of any messenger app).
//
// Scenes with panel.kind "chat" add messages; panel.title = the friend's name in the header (first chat scene wins).
// panel.items, one message each, revealed one after another over the scene:
//   "them|text"            friend's bubble (left); a typing indicator shows first
//   "me|text"              own bubble (right, ticks)
//   "them|img" / "me|img"  scene media as a photo (or video) bubble; "img:https://…" / "vid:https://…" for another file
//   "them|ai:text"         a forwarded AI answer (grey card, small text)
//   "me|prompt:text"       a prompt card (mono text, "Prompt" label)
// Any scene without a chat panel is a reveal card: the chat dims and steps back, logo + headline + subtext + bullets as chips.
import { at, esc, logoTag, mix, plain, readable, rgba, rich, round, SAFE, W, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";

type Who = "me" | "them";
type Kind = "text" | "img" | "vid" | "ai" | "prompt";
interface Msg {
  who: Who;
  kind: Kind;
  text: string;
  src?: string; // ./assets path for img/vid
  t: number; // reveal time (s, absolute)
  h: number; // estimated height (px) incl. gap
  scene: TimedScene;
  k: number; // index
}

const MONO = `"JetBrains Mono","IBM Plex Mono",ui-monospace,Menlo,Consolas,monospace`;
const HEADER_BOTTOM = 250; // chat header ends here
const VIEW_BOTTOM = 1440; // last message must end above this (input bar + IG caption area under it)
const BUBBLE_W = 700;
const GAP = 22;
const TYPE_LEAD = 0.55; // typing indicator shows this long before a friend's message

const isChat = (s: TimedScene) => s.panel?.kind === "chat";

/** Rough line count for a bubble (Inter ~0.5em average glyph width). */
function lines(text: string, fontPx: number, widthPx: number, charW = 0.5): number {
  const perLine = Math.max(8, Math.floor(widthPx / (fontPx * charW)));
  return plain(text)
    .split("\n")
    .reduce((n, para) => {
      let count = 1;
      let cur = 0;
      for (const w of para.split(/\s+/).filter(Boolean)) {
        if (cur && cur + 1 + w.length > perLine) {
          count++;
          cur = w.length;
        } else cur += (cur ? 1 : 0) + w.length;
      }
      return n + count;
    }, 0);
}

function extOf(src: string, kind: "img" | "vid"): string {
  const m = src.toLowerCase().split("?")[0].match(/\.(png|jpe?g|webp|mp4|mov|webm|m4v)$/);
  return m ? (m[1] === "jpeg" ? "jpg" : m[1]) : kind === "vid" ? "mp4" : "jpg";
}

function collect(ctx: Ctx): Msg[] {
  const out: Msg[] = [];
  let extra = 0;
  for (const s of ctx.scenes.filter(isChat)) {
    const items = (s.panel?.items ?? []).filter(Boolean);
    const n = Math.max(1, items.length);
    const span = Math.max(0.4, s.dur - 0.5);
    items.forEach((raw, i) => {
      const bar = raw.indexOf("|");
      const who: Who = bar > 0 && raw.slice(0, bar).trim().toLowerCase() === "me" ? "me" : "them";
      let body = (bar > 0 ? raw.slice(bar + 1) : raw).trim();
      let kind: Kind = "text";
      let src: string | undefined;
      const m = body.match(/^(img|vid|ai|prompt)(?::\s*([\s\S]*))?$/i);
      if (m) {
        kind = m[1].toLowerCase() as Kind;
        body = (m[2] ?? "").trim();
        if (kind === "img" || kind === "vid") {
          if (/^https?:\/\//i.test(body)) {
            const name = `chat-${s.idx + 1}-${++extra}.${extOf(body, kind)}`;
            ctx.assets.push({ name, src: body });
            src = `./assets/${name}`;
          } else if (s.m) {
            src = s.m.path;
            if (s.m.kind === "video") kind = "vid";
          }
          body = "";
          if (!src) return; // nothing to show
        }
      }
      // the first message of the reel shows at once (hook); the rest spread over the scene
      const lead = who === "them" && out.length ? TYPE_LEAD : 0;
      const t = round(s.start + Math.min(s.dur - 0.3, (out.length ? 0.2 : 0.05) + lead + (i * span) / n));
      let h = 0;
      if (kind === "text") h = lines(body, 50, BUBBLE_W - 70) * 64 + 64;
      else if (kind === "ai") h = lines(body, 32, BUBBLE_W - 70) * 44 + 120;
      else if (kind === "prompt") h = lines(body, 34, BUBBLE_W - 110, 0.62) * 48 + 150;
      else h = 590;
      out.push({ who, kind, text: body, src, t, h: h + GAP, scene: s, k: out.length });
    });
  }
  return out;
}

function bubble(m: Msg): string {
  const side = m.who === "me" ? "me" : "them";
  const time = `<span class="tm">${m.who === "me" ? `9:4${m.k % 10} <b class="tick">&#10003;&#10003;</b>` : `9:4${m.k % 10}`}</span>`;
  let inner = "";
  switch (m.kind) {
    case "img":
      inner = `<div class="pic"><img src="${m.src}" alt="" /></div>${time}`;
      break;
    case "vid":
      inner = `<div class="pic"><video id="cv${m.k}" src="${m.src}" muted playsinline data-start="${m.t}" data-duration="${round(Math.max(0.5, m.scene.end + 8 - m.t))}" data-track-index="3"></video></div>${time}`;
      break;
    case "ai":
      inner = `<div class="fwd">&#8618; Forwarded &middot; AI</div><div class="ai">${esc(m.text)}</div>${time}`;
      break;
    case "prompt":
      inner = `<div class="plab"><span class="dot"></span>PROMPT</div><div class="ptxt">${esc(m.text)}</div>${time}`;
      break;
    default:
      inner = `<div class="tx">${rich(m.text)}</div>${time}`;
  }
  return `<div class="row ${side}" id="m${m.k}"><div class="bub ${side} k-${m.kind}">${inner}</div></div>`;
}

export const chatSkit: TemplateDef = {
  id: "chat-skit",
  name: "Chat skit",
  description:
    "A faceless story told as a phone chat between two friends: the friend asks, sends a photo or a forwarded AI answer, the reply brings a prompt and the result (photo/video bubbles), then the brand is revealed. Scenes with panel.kind \"chat\" add messages (items \"them|text\", \"me|text\", \"them|img\", \"me|prompt:...\", \"them|ai:...\"); other scenes are reveal cards. Ends with a forward/share card.",
  tags: ["story", "skit", "chat", "faceless", "intro", "demo", "creator"],
  defaultSceneSec: 5,
  ctaSec: 3,
  fonts: { heading: "Sora", body: "Inter" },
  thumbAt(ctx) {
    const s = ctx.scenes[0];
    return s ? round(s.start + Math.min(2.2, s.dur - 0.3)) : 1;
  },
  build(ctx) {
    const p = ctx.pal;
    const msgs = collect(ctx);
    const chatScenes = ctx.scenes.filter(isChat);
    const reveal = ctx.scenes.filter((s) => !isChat(s));
    const chatEnd = chatScenes.length ? chatScenes[chatScenes.length - 1].end : 0;
    const name = plain(chatScenes.find((s) => s.panel?.title)?.panel?.title || "Dost");
    const meBg = readable(mix(p.primary, p.accent, 0.25), "#FFFFFF", 1);
    const meFg = readable("#FFFFFF", meBg, 4.5) === "#FFFFFF" ? "#FFFFFF" : "#0B1220";
    const acc = readable(p.accent, p.dark, 4.5);
    const bg = mix(p.background, "#000000", 0.15);

    // scroll: keep the newest message above VIEW_BOTTOM
    let y = HEADER_BOTTOM + 40;
    const scrolls: { t: number; y: number }[] = [];
    let shift = 0;
    for (const m of msgs) {
      y += m.h;
      const need = y - VIEW_BOTTOM;
      if (need > shift) {
        shift = need;
        scrolls.push({ t: m.who === "them" && m.k > 0 ? round(Math.max(0, m.t - TYPE_LEAD)) : m.t, y: -shift });
      }
    }

    const css = `
#chat{background:${bg};color:#0B1220;z-index:1}
#chat .wall{position:absolute;inset:0;background:
 radial-gradient(1200px 900px at 80% 10%, ${rgba(p.accent, 0.16)}, transparent 60%),
 radial-gradient(900px 900px at 10% 90%, ${rgba(p.primary, 0.35)}, transparent 60%);}
#chat .dots{position:absolute;inset:0;opacity:.10;background-image:radial-gradient(${p.light} 2px, transparent 2.5px);background-size:46px 46px}
#chat .head{position:absolute;left:0;right:0;top:0;height:${HEADER_BOTTOM}px;padding:110px 60px 0;display:flex;align-items:center;gap:26px;
 background:${rgba(mix(p.dark, p.primary, 0.3), 0.96)};color:#fff;z-index:5;box-shadow:0 10px 40px rgba(0,0,0,.35)}
#chat .back{font:400 64px/1 var(--fb);opacity:.9;margin-right:-6px}
#chat .av{width:96px;height:96px;border-radius:50%;background:linear-gradient(140deg,${p.accent},${p.primary});display:flex;align-items:center;justify-content:center;font:800 46px/1 var(--fh);color:#fff}
#chat .who{display:flex;flex-direction:column;gap:8px}
#chat .who b{font:700 46px/1 var(--fb)}
#chat .st{position:relative;height:34px;font:500 30px/34px var(--fb);color:${acc}}
#chat .st span{position:absolute;left:0;top:0;white-space:nowrap}
#chat .st .typ{opacity:0}
#chat .icons{margin-left:auto;display:flex;gap:40px;opacity:.85}
#chat .icons i{width:44px;height:44px;border:4px solid #fff;border-radius:10px;display:block}
#chat .icons i.c{border-radius:50%}
#chat .feed{position:absolute;left:0;right:0;top:${HEADER_BOTTOM}px;height:${VIEW_BOTTOM + 20 - HEADER_BOTTOM}px;padding:40px 50px 0;overflow:hidden}
#chat .row{display:flex;margin-bottom:${GAP}px}
#chat .row.me{justify-content:flex-end}
#chat .bub{max-width:${BUBBLE_W}px;padding:20px 30px 16px;border-radius:34px;position:relative;box-shadow:0 8px 24px rgba(0,0,0,.25)}
#chat .bub.them{background:#FFFFFF;color:#0B1220;border-top-left-radius:10px}
#chat .bub.me{background:${meBg};color:${meFg};border-top-right-radius:10px}
#chat .tx{font:500 50px/64px var(--fb)}
#chat .tx em.acc{font-weight:800;color:${readable(p.primary, "#FFFFFF", 4.5)}}
#chat .bub.me .tx em.acc{color:${meFg};text-decoration:underline;text-decoration-thickness:4px}
#chat .tm{display:block;text-align:right;font:500 24px/1 var(--fb);opacity:.6;margin-top:8px}
#chat .tick{font-weight:800;color:${meFg === "#FFFFFF" ? "#BFF4FF" : p.primary};opacity:1}
#chat .bub.k-img,#chat .bub.k-vid{padding:10px 10px 12px}
#chat .pic{width:${BUBBLE_W - 120}px;height:500px;border-radius:26px;overflow:hidden;background:#222}
#chat .pic img,#chat .pic video{width:100%;height:100%;object-fit:cover;display:block}
#chat .bub.k-img .tm,#chat .bub.k-vid .tm{padding-right:14px}
#chat .bub.k-ai{background:#EEF1F5;width:${BUBBLE_W}px}
#chat .fwd{font:600 26px/1 var(--fb);color:#6B7280;font-style:italic;margin-bottom:14px}
#chat .ai{font:400 32px/44px var(--fb);color:#374151;white-space:pre-line}
#chat .bub.k-prompt{width:${BUBBLE_W}px}
#chat .plab{display:flex;align-items:center;gap:12px;font:800 24px/1 ${MONO};letter-spacing:.2em;opacity:.85;margin-bottom:14px}
#chat .plab .dot{width:14px;height:14px;border-radius:50%;background:${p.accent};box-shadow:0 0 14px ${p.accent}}
#chat .ptxt{font:600 34px/48px ${MONO};background:${rgba("#000000", 0.18)};border-radius:18px;padding:18px 22px}
#chat .typing{position:absolute;left:50px;top:40px;background:#fff;border-radius:34px;border-top-left-radius:10px;padding:26px 34px;display:flex;gap:14px;opacity:0;box-shadow:0 8px 24px rgba(0,0,0,.25)}
#chat .typing i{width:18px;height:18px;border-radius:50%;background:#9CA3AF;display:block}
#chat .bar{position:absolute;left:40px;right:40px;top:${VIEW_BOTTOM + 30}px;height:110px;border-radius:60px;background:${rgba("#FFFFFF", 0.95)};display:flex;align-items:center;padding:0 40px;gap:24px;z-index:5;
 font:500 38px/1 var(--fb);color:#9CA3AF;box-shadow:0 8px 30px rgba(0,0,0,.3)}
#chat .bar .send{margin-left:auto;width:78px;height:78px;border-radius:50%;background:${p.accent};display:flex;align-items:center;justify-content:center;color:${p.onAccent};font:900 40px/1 var(--fb)}
#chat .dim{position:absolute;inset:0;background:${p.dark};opacity:0;z-index:8}
.rv{color:#fff;z-index:20}
.rv .card{position:absolute;left:${SAFE.left - 20}px;right:${SAFE.right - 70}px;top:${SAFE.top + 140}px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:40px}
.rv .rlogo{width:210px;height:210px;border-radius:50%;overflow:hidden;background:${p.accent};display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 14px ${rgba(p.accent, 0.18)},0 30px 80px rgba(0,0,0,.45)}
.rv .rlogo img{width:100%;height:100%;object-fit:contain;padding:14%}
.rv .rlogo.mono span{font-size:80px}
.rv h1{font:800 96px/1.08 var(--fh);letter-spacing:-.01em}
.rv h1 em.acc{color:${acc}}
.rv .sub{font:600 52px/1.3 var(--fb);opacity:.92;max-width:860px}
.rv .sub em.acc{color:${acc}}
.rv .chips{display:flex;flex-wrap:wrap;justify-content:center;gap:22px;max-width:900px}
.rv .chip{padding:22px 38px;border-radius:999px;font:700 40px/1 var(--fb);background:${rgba(p.accent, 0.14)};border:3px solid ${rgba(p.accent, 0.6)};color:#fff}
#cta .fwdpill{display:inline-flex;align-items:center;gap:22px;padding:30px 58px;border-radius:999px;background:${p.accent};color:${p.onAccent};font:900 54px/1 var(--fh);box-shadow:0 18px 50px rgba(0,0,0,.35)}
#cta .fwdpill b{font-size:64px}
#cta .site{font:700 44px/1 var(--fb);color:${acc};letter-spacing:.01em}
`;

    const typingRows = msgs.filter((m) => m.who === "them" && m.k > 0);
    const chatSection = chatScenes.length
      ? `<section id="chat" class="clip" data-start="0" data-duration="${round(reveal.length ? ctx.cta.start : chatEnd)}" data-track-index="1">
  <div class="wall"></div><div class="dots"></div>
  <div class="head"><span class="back">&#8249;</span><div class="av">${esc(name.slice(0, 1).toUpperCase())}</div><div class="who"><b>${esc(name)}</b><div class="st"><span class="on">online</span><span class="typ">typing&hellip;</span></div></div><div class="icons"><i class="c"></i><i></i></div></div>
  <div class="feed"><div class="col">${msgs.map(bubble).join("")}</div>${typingRows.map((m) => `<div class="typing" id="ty${m.k}"><i></i><i></i><i></i></div>`).join("")}</div>
  <div class="bar"><span>Message</span><span class="send">&#10148;</span></div>
  <div class="dim"></div>
</section>`
      : "";

    const revealSections = reveal
      .map((s) => {
        const chips = (s.bullets ?? []).slice(0, 4).map((b) => `<span class="chip">${esc(plain(b))}</span>`).join("");
        return `<section id="s${s.idx}" class="clip scene rv" data-start="${s.start}" data-duration="${s.dur}" data-track-index="2">
  <div class="card">${logoTag(ctx, "rlogo")}<h1>${rich(s.headline)}</h1>${s.subtext ? `<div class="sub">${rich(s.subtext)}</div>` : ""}${chips ? `<div class="chips">${chips}</div>` : ""}</div>
</section>`;
      })
      .join("\n");

    const site = ctx.brand.website ? `<div class="site c-d">${esc(ctx.brand.website)}</div>` : ctx.handle ? `<div class="chandle c-d">${esc(ctx.handle)}</div>` : "";
    const cta = `<section id="cta" class="clip" data-start="${ctx.cta.start}" data-duration="${ctx.cta.dur}" data-track-index="1" style="background:radial-gradient(1100px 1100px at 50% 40%, ${mix(p.primary, p.dark, 0.35)}, ${p.dark});color:#fff">
  <div class="inner">${logoTag(ctx, "clogo c-a")}<div class="ctext c-c" style="font:800 68px/1.15 var(--fh)">${rich(ctx.cta.text)}</div><div class="fwdpill c-btn"><b>&#10150;</b> Forward</div>${site}</div>
</section>`;

    const L: string[] = [];
    // first scene's header + bar slide in
    L.push(`tl.fromTo("#chat .head",{y:-120,opacity:0},{y:0,opacity:1,duration:.4,ease:"power3.out"},0);`);
    L.push(`tl.fromTo("#chat .bar",{y:120,opacity:0},{y:0,opacity:1,duration:.4,ease:"power3.out"},0.05);`);
    for (const m of msgs) {
      const id = `#m${m.k}`;
      if (m.who === "them" && m.k > 0) {
        // typing indicator sits under the last shown message (feed coordinates are pre-scroll, so place it by the row's slot)
        const t0 = round(Math.max(0, m.t - TYPE_LEAD));
        L.push(`tl.set("#ty${m.k}",{top:document.querySelector("${id}").offsetTop},${t0});`);
        L.push(`tl.fromTo("#ty${m.k}",{opacity:0,scale:.8},{opacity:1,scale:1,duration:.15},${t0});`);
        L.push(`tl.fromTo("#ty${m.k} i",{y:0},{y:-10,duration:.18,yoyo:true,repeat:${Math.max(1, Math.floor(TYPE_LEAD / 0.18))},stagger:.08},${t0});`);
        L.push(`tl.set("#ty${m.k}",{opacity:0},${m.t});`);
        L.push(`tl.set("#chat .st .on",{opacity:0},${t0});tl.set("#chat .st .typ",{opacity:1},${t0});`);
        L.push(`tl.set("#chat .st .on",{opacity:1},${m.t});tl.set("#chat .st .typ",{opacity:0},${m.t});`);
      }
      const fromX = m.who === "me" ? 60 : -60;
      L.push(`tl.fromTo("${id}",{opacity:0,x:${fromX},y:30,scale:.92},{opacity:1,x:0,y:0,scale:1,duration:.32,ease:"back.out(1.8)"},${m.t});`);
      if (m.kind === "img" || m.kind === "vid") L.push(`tl.fromTo("${id} .pic img, ${id} .pic video",{scale:1.12},{scale:1,duration:2.4,ease:"power2.out"},${m.t});`);
      if (m.kind === "prompt") L.push(`tl.fromTo("${id} .ptxt",{clipPath:"inset(0 0 100% 0)"},{clipPath:"inset(0 0 0% 0)",duration:${round(Math.min(1.4, Math.max(0.6, m.text.length / 70)))},ease:"none"},${round(m.t + 0.2)});`);
    }
    // every row starts hidden
    if (msgs.length) L.push(`tl.set("#chat .row",{opacity:0},0);tl.set("#m0",{opacity:1},${msgs[0].t});`);
    for (const sc of scrolls) L.push(`tl.to("#chat .col, #chat .typing",{y:${sc.y},duration:.35,ease:"power2.out"},${round(Math.max(0, sc.t - 0.05))});`);
    if (reveal.length && chatScenes.length) {
      const r0 = reveal[0].start;
      L.push(`tl.to("#chat .feed, #chat .head, #chat .bar",{scale:.86,filter:"blur(10px)",duration:.6,ease:"power2.inOut"},${round(r0 - 0.1)});`);
      L.push(`tl.to("#chat .dim",{opacity:.72,duration:.5},${round(r0 - 0.1)});`);
    }
    for (const s of reveal) {
      const id = `#s${s.idx}`;
      L.push(`tl.fromTo("${id} .rlogo",{scale:0,rotation:-30},{scale:1,rotation:0,duration:.6,ease:"back.out(2)"},${at(s, 0.05)});`);
      L.push(`tl.fromTo("${id} h1",{y:60,opacity:0},{y:0,opacity:1,duration:.5,ease:"power3.out"},${at(s, 0.35)});`);
      L.push(`if (document.querySelector("${id} .sub")) tl.fromTo("${id} .sub",{y:40,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(s, 0.7)});`);
      L.push(`if (document.querySelector("${id} .chip")) tl.fromTo("${id} .chip",{y:40,opacity:0,scale:.8},{y:0,opacity:1,scale:1,duration:.4,ease:"back.out(2)",stagger:${round(Math.min(0.8, Math.max(0.25, (s.dur - 1.6) / Math.max(1, (s.bullets ?? []).length))))}},${at(s, 1.0)});`);
    }

    return { css, body: `${chatSection}\n${revealSections}\n${cta}`, js: L.join("\n") };
  },
};
