// "one-take": one unbroken camera move. A typed word becomes a city of bricks, the city folds into one brick, the brick
// is a folder (an AI Skill), and the folder opens back into the city as a short documentary. Everything is drawn in code.
import { at, esc, plain, rich, round, tokens, W, logoTag, type Ctx, type TemplateDef, type TimedScene } from "./common.ts";
import { ARMS, COAST, INDUS } from "./one-take-map.ts";
import { rng } from "./recite-worlds.ts";

const C = { ink: "#1E120D", umber: "#2B1A13", brick: "#C4602F", brickHi: "#E08A4F", brickLo: "#8A3E1E", sand: "#E9CD9A", cream: "#FFF4DF", water: "#35B8AE", gold: "#FFC24B", mute: "#B79A7E" };
const MONO = `"JetBrains Mono",ui-monospace,Menlo,monospace`;

// ---------------------------------------------------------------- isometric city
const U = 57; // one grid unit on screen
const iso = (x: number, y: number, z = 0): [number, number] => [round((x - y) * U * 0.87), round((x + y) * U * 0.5 - z)];
const poly = (pts: [number, number][], fill: string, extra = "") => `<polygon points="${pts.map((p) => p.join(",")).join(" ")}" fill="${fill}" ${extra}/>`;
const N = 5; // blocks per side
const STEP = 2.9; // block + street
const HALF = (N * STEP - 0.9) / 2;

function house(x: number, y: number, w: number, d: number, h: number, i: number): string {
  const a = iso(x, y, h), b = iso(x + w, y, h), c = iso(x + w, y + d, h), e = iso(x, y + d, h);
  const c0 = iso(x + w, y + d), b0 = iso(x + w, y), e0 = iso(x, y + d);
  const courses: string[] = [];
  for (let z = 11; z < h; z += 11) {
    const l = iso(x, y + d, z), m = iso(x + w, y + d, z), r = iso(x + w, y, z);
    courses.push(`M${l.join(" ")}L${m.join(" ")}L${r.join(" ")}`);
  }
  const inset = 0.16;
  const roof = [iso(x + inset, y + inset, h - 7), iso(x + w - inset, y + inset, h - 7), iso(x + w - inset, y + d - inset, h - 7), iso(x + inset, y + d - inset, h - 7)];
  const door = h > 48 && i % 2 ? poly([iso(x + w * 0.4, y + d), iso(x + w * 0.62, y + d), iso(x + w * 0.62, y + d, 30), iso(x + w * 0.4, y + d, 30)], C.ink) : "";
  return `<g class="hs" data-r="${i}">${poly([e, c, c0, e0], C.brick)}${poly([b, c, c0, b0], C.brickLo)}<path d="${courses.join("")}" stroke="${C.ink}" stroke-opacity=".22" stroke-width="2" fill="none"/>${poly([a, b, c, e], C.brickHi)}${poly(roof, "#A9552C")}${door}</g>`;
}

function city(): string {
  const r = rng(41);
  const base = poly([iso(-HALF - 0.8, -HALF - 0.8), iso(HALF + 0.8, -HALF - 0.8), iso(HALF + 0.8, HALF + 0.8), iso(-HALF - 0.8, HALF + 0.8)], "#D9B577");
  const side = 46;
  const L = iso(-HALF - 0.8, HALF + 0.8), M = iso(HALF + 0.8, HALF + 0.8), R = iso(HALF + 0.8, -HALF - 0.8);
  const slab = poly([L, M, [M[0], M[1] + side], [L[0], L[1] + side]], "#A87A48") + poly([M, R, [R[0], R[1] + side], [M[0], M[1] + side]], "#7C5530");
  const drains: string[] = [];
  for (let k = 1; k < N; k++) {
    const p = -HALF + k * STEP - 0.45;
    drains.push(`M${iso(p, -HALF - 0.6).join(" ")}L${iso(p, HALF + 0.6).join(" ")}`, `M${iso(-HALF - 0.6, p).join(" ")}L${iso(HALF + 0.6, p).join(" ")}`);
  }
  const houses: { depth: number; s: string }[] = [];
  let n = 0;
  for (let bx = 0; bx < N; bx++)
    for (let by = 0; by < N; by++) {
      const x0 = -HALF + bx * STEP, y0 = -HALF + by * STEP;
      if (bx === 2 && by === 2) {
        // the public bath: a sunken pool in a brick court
        const q = (o: number, z: number) => [iso(x0 + o, y0 + o, z), iso(x0 + 2 - o, y0 + o, z), iso(x0 + 2 - o, y0 + 2 - o, z), iso(x0 + o, y0 + 2 - o, z)] as [number, number][];
        houses.push({ depth: x0 + y0 + 2, s: `<g class="hs" data-r="${n++}">${poly(q(0, 14), C.brickHi)}${poly(q(0.35, 14), C.brickLo)}${poly(q(0.5, 6), C.water)}</g>` });
        continue;
      }
      const cut = 0.8 + r() * 0.5;
      const parts = r() > 0.5 ? [[0, 0, 2, cut], [0, cut, 1, 2 - cut], [1, cut, 1, 2 - cut]] : [[0, 0, cut, 2], [cut, 0, 2 - cut, 1], [cut, 1, 2 - cut, 1]];
      for (const [dx, dy, w, d] of parts) houses.push({ depth: x0 + dx + w / 2 + y0 + dy + d / 2, s: house(x0 + dx, y0 + dy, w - 0.05, d - 0.05, 24 + r() * 52, n++) });
    }
  houses.sort((a, b) => a.depth - b.depth);
  return `<g class="ground">${slab}${base}</g><path class="drain bed" d="${drains.join("")}"/><path class="drain flow" d="${drains.join("")}"/><g class="houses">${houses.map((h) => h.s).join("")}</g>`;
}

/** The same streets seen from above, as a surveyor's plan. */
function plan(): string {
  const u = 62, o = (N * STEP * u) / 2;
  let s = "";
  for (let i = 0; i <= N; i++) {
    const p = round(-o + i * STEP * u);
    s += `<path class="pl" pathLength="1" d="M${p} ${-o - 40}V${o + 40}"/><path class="pl" pathLength="1" d="M${-o - 40} ${p}H${o + 40}"/>`;
  }
  let b = "";
  for (let i = 0; i < N; i++) for (let k = 0; k < N; k++) b += `<rect class="pb" x="${round(-o + i * STEP * u + 18)}" y="${round(-o + k * STEP * u + 18)}" width="${round(STEP * u - 36)}" height="${round(STEP * u - 36)}" rx="4"/>`;
  return s + b;
}

const typed = (id: string, t: string) => `<span id="${id}" class="typed">${[...t].map((c) => `<i>${c === " " ? "&nbsp;" : esc(c)}</i>`).join("")}</span>`;
const words = (id: string, t: string) => `<span id="${id}" class="typedw">${t.split(/\s+/).map((w) => `<i>${esc(w)}</i>`).join(" ")}</span>`;
const SEND = `<svg viewBox="0 0 24 24" class="snd"><path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const folder = (label: string, cls = "") => `<div class="fold ${cls}"><div class="ftab"></div><div class="fback"></div><div class="fpaper"></div><div class="ffront"><span>${esc(label)}</span></div></div>`;

const captionOf = (s: TimedScene) => s.captionText?.trim() || s.headline;
/** Spoken lines in groups of a few words, one group on screen at a time. */
function groups(t: string): { text: string; accent: boolean }[][] {
  const out: { text: string; accent: boolean }[][] = [[]];
  for (const w of tokens(t)) {
    const g = out[out.length - 1];
    g.push(w);
    if (/[.,:?!]$/.test(w.text) ? g.length >= 2 : g.length >= 5) out.push([]);
  }
  if (!out[out.length - 1].length) out.pop();
  const last = out[out.length - 1];
  if (last?.length === 1 && out.length > 1) out[out.length - 2].push(...out.pop()!);
  return out;
}

const Q = (sel: string, vars: string, t: string) => `tl.to("${sel}",{${vars}},${t});`;
const S = (sel: string, vars: string, t: string | number) => `tl.set("${sel}",{${vars}},${t});`;

export const oneTake: TemplateDef = {
  id: "one-take",
  name: "One take (word to city to folder)",
  description:
    "Explains an AI Skill in one unbroken camera move, drawn in code: a typed word grows into a brick city, the city folds into one brick, the brick is a folder, the folder opens into a short documentary. scene.panel.title = \"one-take:<shot>\", shots in this order: hook (panel.items[0] = the typed topic), folder (panel.label = file name), repeat (panel.items[0] = the long prompt), shelf (panel.items = folder labels, panel.mark = the one that matches, bullets = lines of the script), doc (panel.label = place, panel.from/to = years, bullets = 2 facts), make (panel.items[0] = the sentence to type, bullets = lines of the file, subtext = small note). captionText carries the spoken line in Roman letters. End card: share, never comment.",
  tags: ["explainer", "ai", "creator", "documentary", "motion", "story"],
  defaultSceneSec: 6,
  ctaSec: 4.2,
  fonts: { heading: "Archivo Black", body: "Inter" },
  build(ctx: Ctx) {
    const by = (n: string) => ctx.scenes.find((s) => (s.panel?.title ?? "").split(":")[1] === n);
    const js: string[] = [];
    const hook = by("hook"), fo = by("folder"), rep = by("repeat"), sh = by("shelf"), doc = by("doc"), mk = by("make");
    const topic = plain(hook?.panel?.items?.[0] ?? "Mohenjo-daro");
    const T = (s: TimedScene, f: number, plus = 0) => at(s, f * s.dur + plus);
    const total = ctx.total;

    // ------------------------------------------------ layers
    const chat = (id: string, inner: string, title: string) =>
      `<div class="win" id="${id}"><div class="wbar"><b></b><b></b><b></b><span>${esc(title)}</span></div>${inner}</div>`;
    const input = (inner: string, cls = "") => `<div class="inp ${cls}"><div class="itx">${inner}<u class="caret"></u></div><div class="send">${SEND}</div></div>`;
    const long = plain(rep?.panel?.items?.[0] ?? "");
    const labels = (sh?.panel?.items ?? []).slice(0, 9).map(plain);
    const hit = Math.max(0, labels.indexOf(plain(sh?.panel?.mark)));
    const lines = (sh?.bullets ?? []).map(plain);
    const facts = (doc?.bullets ?? []).map(plain);
    const [from, to] = [doc?.panel?.from ?? 2026, doc?.panel?.to ?? -2500];
    const years = Array.from({ length: 25 }, (_, i) => Math.round(from + ((to - from) * i) / 24));
    const yr = (y: number) => (y < 0 ? `${-y} BC` : `${y}`);
    const skill = plain(fo?.panel?.label ?? "SKILL.md");

    const world = `
<div class="lay sky"></div>
<div class="lay" id="map"><svg viewBox="0 0 1080 1920" class="full"><rect x="-2000" y="-2000" width="5000" height="6000" fill="#C99A5B"/>
<path d="${COAST}" fill="none" stroke="#2C7F7C" stroke-width="46" opacity=".25"/><path d="${COAST}" fill="none" stroke="#1F6E6C" stroke-width="7"/>
<path d="${ARMS}" fill="none" stroke="#2C8C87" stroke-width="5" opacity=".7"/><path d="${INDUS}" class="river" pathLength="1" fill="none" stroke="#1F7F7B" stroke-width="10" stroke-linejoin="round"/>
<g fill="none" stroke="#7A4B22" stroke-opacity=".16" stroke-width="2">${Array.from({ length: 13 }, (_, i) => `<path d="M-400 ${i * 160}H1500M${i * 160 - 400} -200V2100"/>`).join("")}</g>
<text x="690" y="1010" class="mt big">SINDH</text><text x="300" y="1330" class="mt sea">Arabian Sea</text></svg></div>
<div class="lay" id="pin"><div class="ring r1"></div><div class="ring r2"></div><div class="dot"></div><div class="plab">${esc(topic)}</div></div>
<div class="lay" id="plan"><svg viewBox="-540 -960 1080 1920" class="full">${plan()}</svg></div>
<div class="lay" id="city"><svg viewBox="-540 -960 1080 1920" class="full"><g transform="translate(0,40)">${city()}</g></svg></div>
<div class="lay" id="strip">${[1, 2, 3].map((n) => `<div class="cell"><div class="tag">Video ${n}</div>${chat(`rc${n}`, `<div class="msg">${words(`lw${n}`, long)}</div>`, "Nayi chat")}</div>`).join("")}</div>
<div class="lay" id="shelf"><div class="rack">${labels.map((l, i) => `<div class="slot s${i}">${folder(l, "sm")}</div>`).join("")}</div></div>
<div class="lay" id="near">${esc(topic)}</div>
<div class="lay" id="hero"><div class="brk"><div class="btop"></div><div class="bside"></div><div class="bface"></div></div>${folder(skill, "big")}</div>
<div class="lay" id="page"><div class="sheet"><h4>${esc(topic)}</h4>${lines.map((l, i) => `<div class="ln l${i}"><b>${i + 1}</b><span>${esc(l)}</span></div>`).join("")}</div></div>
<div class="lay" id="chat1">${chat("w1", input(typed("ty1", topic)), "Claude")}</div>
<div class="lay" id="chat2">${chat("w2", input(words("ty2", plain(mk?.panel?.items?.[0] ?? "")), "tall"), "Claude")}</div>
<div class="lay" id="file"><div class="sheet md"><h4>${esc(skill)}</h4>${(mk?.bullets ?? []).map((l, i) => `<div class="ln m${i}"><b>${i + 1}</b><span>${rich(l)}</span></div>`).join("")}</div>${mk?.subtext ? `<div class="note">${esc(plain(mk.subtext))}</div>` : ""}</div>
<div class="lay" id="plane"><svg viewBox="0 0 24 24"><path d="M22 2 2 9l8 4z" fill="${C.brickHi}"/><path d="M22 2 10 13l4 8z" fill="${C.brickLo}"/><path d="M10 13v6l3-3.6" fill="${C.ink}"/></svg></div>
<div class="lay" id="doctop"><div class="yr">${years.map((y, i) => `<i class="y${i}">${yr(y)}</i>`).join("")}</div><div class="place">${esc(plain(doc?.panel?.label))}</div>${facts.map((f, i) => `<div class="fact f${i}">${esc(f)}</div>`).join("")}</div>
<div class="bar bt"></div><div class="bar bb"></div>`;

    // everything starts hidden except the chat
    js.push(`tl.set("#map,#pin,#plan,#city,#strip,#shelf,#near,#hero,#page,#chat2,#file,#plane,#doctop",{autoAlpha:0},0);`);
    js.push(`tl.set(".typed i,.typedw i",{opacity:0},0);tl.set("#ty1 i",{display:"none"},0);tl.set(".hs",{opacity:0,y:-150},0);tl.set(".bar",{scaleY:0},0);`);
    js.push(`tl.to(".caret",{opacity:0,duration:.01,repeat:${Math.ceil(total / 0.9)},repeatDelay:.44,yoyo:true},0);`);
    const type = (id: string, s: TimedScene, a: number, d: number, n: number) => js.push(`tl.to("#${id} i",{${id === "ty1" ? "display:'inline-block'," : ""}opacity:1,duration:.01,stagger:${round(d / Math.max(1, n))}},${at(s, a)});`);

    if (hook) {
      const e = 1.55; // the word is sent
      type("ty1", hook, 0.15, 1.1, topic.length);
      js.push(Q("#w1 .send", `scale:.8,duration:.1,yoyo:true,repeat:1`, at(hook, e - 0.2)));
      // crash zoom into the word
      js.push(`tl.to("#chat1",{scale:9,duration:.75,ease:"power4.in",transformOrigin:"38% 45%"},${at(hook, e)});tl.to("#chat1",{autoAlpha:0,duration:.2},${at(hook, e + 0.55)});`);
      js.push(S("#city", "autoAlpha:1", at(hook, e + 0.45)), `tl.fromTo("#city",{scale:.45,y:120},{scale:1.02,y:0,duration:${round(hook.dur - e - 0.5)},ease:"power3.out",immediateRender:false},${at(hook, e + 0.5)});`);
      js.push(`tl.to(".hs",{opacity:1,y:0,duration:.42,ease:"back.out(1.5)",stagger:{amount:${round(Math.max(0.6, hook.dur - e - 1.6))}}},${at(hook, e + 0.65)});`);
    }
    if (fo) {
      // the city folds back into one brick; the brick is cut to a folder of the same size in the same place
      const m = 0.36 * fo.dur;
      js.push(`tl.to(".hs",{opacity:0,y:-60,duration:.3,ease:"power2.in",stagger:{amount:.7,from:"end"}},${at(fo, 0.05)});tl.to("#city",{scale:.08,rotation:18,duration:${round(m - 0.35)},ease:"power3.in"},${at(fo, 0.15)});tl.set("#city",{autoAlpha:0,rotation:0},${at(fo, m - 0.2)});`);
      js.push(S("#hero", "autoAlpha:1", at(fo, m - 0.55)), S(".big", "autoAlpha:0", 0), `tl.fromTo("#hero .brk",{scale:.05,rotation:-30},{scale:1,rotation:0,duration:.55,ease:"back.out(1.4)",immediateRender:false},${at(fo, m - 0.5)});`);
      js.push(S("#hero .brk", "autoAlpha:0", at(fo, m + 0.45)), S(".big", "autoAlpha:1", at(fo, m + 0.45)), `tl.fromTo(".big",{scale:1.08},{scale:1,duration:.4,ease:"elastic.out(1,.5)",immediateRender:false},${at(fo, m + 0.45)});`);
      js.push(`tl.to(".big .ffront",{rotationX:-38,duration:.7,ease:"power3.out"},${at(fo, m + 1.1)});tl.to(".big .fpaper",{y:-190,duration:.7,ease:"back.out(1.3)"},${at(fo, m + 1.15)});tl.to("#hero",{scale:1.12,duration:${round(fo.dur - m - 1.1)},ease:"none"},${at(fo, m + 1.1)});`);
    }
    if (rep) {
      // whip pans across three chats that need the same prompt again
      const k = rep.dur / 3;
      js.push(S("#strip", "autoAlpha:1,x:1080", at(rep, 0)));
      for (let i = 0; i < 3; i++) {
        const t0 = Math.max(0, i * k - 0.12);
        js.push(`tl.to("#strip",{x:${-i * W},duration:.42,ease:"power4.inOut"},${at(rep, t0)});tl.fromTo("#strip",{filter:"blur(0px)"},{filter:"blur(22px)",duration:.21,yoyo:true,repeat:1,ease:"power2.inOut",immediateRender:false},${at(rep, t0)});`);
        type(`lw${i + 1}`, rep, t0 + 0.3, Math.max(0.35, (k - 0.7) / (1 + i * 0.7)), long.split(/\s+/).length);
      }
      js.push(`tl.to("#hero",{x:-1080,duration:.42,ease:"power4.inOut"},${at(rep, 0)});tl.set("#hero",{autoAlpha:0},${at(rep, 0.45)});`);
      js.push(`tl.to("#strip",{y:-2100,duration:.4,ease:"power3.in"},${at(rep, rep.dur - 0.3)});`);
    }
    if (sh) {
      js.push(S("#shelf,#near", "autoAlpha:1", at(sh, 0)), `tl.set("#strip",{autoAlpha:0},${at(sh, 0.12)});`);
      js.push(`tl.fromTo("#shelf",{scale:.86,filter:"blur(18px)"},{scale:1,filter:"blur(0px)",duration:1,ease:"power2.inOut",immediateRender:false},${at(sh, 0.55)});tl.set("#shelf",{filter:"blur(18px)",scale:.86},${at(sh, 0)});`);
      js.push(`tl.to("#near",{filter:"blur(20px)",scale:1.35,opacity:0,duration:1,ease:"power2.inOut"},${at(sh, 0.55)});`);
      const scan0 = 1.5, scanD = sh.dur * 0.32;
      labels.forEach((_, i) => js.push(`tl.to(".s${i} .ffront span",{backgroundColor:"${C.gold}",color:"${C.ink}",duration:.1,yoyo:true,repeat:1,repeatDelay:.12},${at(sh, scan0 + (i * scanD) / Math.max(1, labels.length))});`));
      const found = scan0 + scanD + 0.35;
      js.push(`tl.to(".slot:not(.s${hit})",{opacity:.16,duration:.35},${at(sh, found)});tl.to(".s${hit} .ffront span",{backgroundColor:"${C.gold}",color:"${C.ink}",duration:.15},${at(sh, found)});`);
      const cx = 540 - (165 + (hit % 3) * 375), cy = 860 - (630 + Math.floor(hit / 3) * 300);
      js.push(`tl.to(".s${hit}",{x:${cx},y:${cy},scale:1.95,duration:.7,ease:"power3.inOut"},${at(sh, found + 0.15)});tl.to(".s${hit} .ffront",{rotationX:-42,duration:.5,ease:"power2.out"},${at(sh, found + 0.8)});`);
      js.push(S("#page", "autoAlpha:1", at(sh, found + 0.95)), `tl.fromTo("#page .sheet",{scale:.32,y:60,opacity:0},{scale:1,y:0,opacity:1,duration:.55,ease:"back.out(1.2)",immediateRender:false},${at(sh, found + 0.95)});tl.to("#shelf",{autoAlpha:0,duration:.3},${at(sh, found + 1.2)});`);
      js.push(`tl.fromTo("#page .ln",{x:-40,opacity:0},{x:0,opacity:1,duration:.25,stagger:.13,ease:"power2.out"},${at(sh, found + 1.25)});`);
    }
    if (doc) {
      const D = doc.dur;
      js.push(`tl.to("#page",{scale:7,autoAlpha:0,duration:.6,ease:"power3.in",transformOrigin:"50% 44%"},${at(doc, 0)});tl.to(".bar",{scaleY:1,duration:.6,ease:"power2.out"},${at(doc, 0.2)});`);
      js.push(S("#map", "autoAlpha:1", at(doc, 0.35)), `tl.fromTo("#map",{scale:.92},{scale:1.15,duration:${round(D * 0.16)},ease:"none",immediateRender:false},${at(doc, 0.35)});tl.fromTo(".river",{strokeDasharray:"1 1",strokeDashoffset:1},{strokeDashoffset:0,duration:1.1,ease:"power1.inOut"},${at(doc, 0.35)});`);
      js.push(S("#pin,#doctop", "autoAlpha:1", T(doc, 0.13)), `tl.fromTo("#pin .dot,#pin .plab",{scale:0},{scale:1,duration:.4,ease:"back.out(2.4)"},${T(doc, 0.13)});tl.fromTo("#pin .ring",{scale:.2,opacity:.9},{scale:2.4,opacity:0,duration:1,stagger:.35,repeat:2},${T(doc, 0.13)});`);
      js.push(`tl.fromTo(".place",{opacity:0,x:-40},{opacity:1,x:0,duration:.4},${T(doc, 0.1)});`);
      // years run back while the camera falls towards the pin
      js.push(`tl.set(".yr i",{opacity:0},0);`);
      const y0 = D * 0.18, yd = D * 0.26;
      years.forEach((_, i) => {
        const p = i / years.length, t = y0 + yd * (1 - Math.pow(1 - p, 1.8) * 1);
        js.push(S(`.y${i}`, "opacity:1", at(doc, t)));
        if (i) js.push(S(`.y${i - 1}`, "opacity:0", at(doc, t)));
      });
      js.push(`tl.to("#map",{scale:7,duration:${round(D * 0.24)},ease:"power2.in"},${T(doc, 0.24)});tl.to("#map,#pin",{autoAlpha:0,duration:.35},${T(doc, 0.45)});`);
      js.push(S("#plan", "autoAlpha:1", T(doc, 0.45)), `tl.fromTo("#plan",{scale:1.3},{scale:.86,duration:${round(D * 0.2)},ease:"power2.out",immediateRender:false},${T(doc, 0.45)});tl.fromTo(".pl",{strokeDasharray:"1 1",strokeDashoffset:1},{strokeDashoffset:0,duration:.7,stagger:.05,ease:"power2.inOut"},${T(doc, 0.45)});tl.fromTo(".pb",{opacity:0},{opacity:1,duration:.3,stagger:{amount:.6,from:"center"}},${T(doc, 0.5)});`);
      facts.forEach((_, i) => js.push(`tl.fromTo(".f${i}",{opacity:0,x:-40},{opacity:1,x:0,duration:.35,ease:"power3.out"},${T(doc, i ? 0.8 : 0.5)});${i < facts.length - 1 ? `tl.to(".f${i}",{opacity:0,duration:.25},${T(doc, 0.76)});` : ""}`));
      // the plan tips over into the standing city, then water runs through its drains
      js.push(`tl.to("#plan svg",{rotationX:60,rotationZ:45,scale:.8,duration:${round(D * 0.09)},ease:"power2.inOut"},${T(doc, 0.66)});tl.to("#plan",{autoAlpha:0,duration:.4},${T(doc, 0.72)});`);
      js.push(`tl.set("#city",{autoAlpha:0,scale:1.04,x:0,y:0},${T(doc, 0.66)});tl.to("#city",{autoAlpha:1,duration:.35},${T(doc, 0.71)});tl.to(".hs",{opacity:1,y:0,duration:.35,ease:"power3.out",stagger:{amount:.6,from:"center"}},${T(doc, 0.73)});`);
      js.push(`tl.to(".flow",{opacity:1,duration:.5},${T(doc, 0.82)});tl.fromTo(".flow",{strokeDashoffset:0},{strokeDashoffset:-420,duration:${round(D * 0.22)},ease:"none"},${T(doc, 0.8)});tl.to("#city",{scale:1.4,y:40,duration:${round(D * 0.2)},ease:"power1.inOut"},${T(doc, 0.8)});`);
    }
    if (mk) {
      const tx = plain(mk.panel?.items?.[0] ?? "").split(/\s+/).length;
      js.push(`tl.to("#city",{scale:.3,autoAlpha:0,duration:.5,ease:"power3.in"},${at(mk, 0)});tl.to("#doctop",{autoAlpha:0,duration:.25},${at(mk, 0)});tl.to(".bar",{scaleY:0,duration:.4},${at(mk, 0)});`);
      js.push(S("#chat2", "autoAlpha:1", at(mk, 0.3)), `tl.fromTo("#chat2",{scale:1.7,y:120},{scale:1,y:0,duration:.6,ease:"power3.out",immediateRender:false},${at(mk, 0.3)});`);
      type("ty2", mk, 0.75, mk.dur * 0.36, tx);
      const s2 = 0.75 + mk.dur * 0.36 + 0.3;
      js.push(Q("#w2 .send", `scale:.8,duration:.1,yoyo:true,repeat:1`, at(mk, s2 - 0.2)), `tl.to("#chat2",{y:-375,scale:.86,duration:.45,ease:"power3.inOut"},${at(mk, s2)});`);
      js.push(S("#file", "autoAlpha:1", at(mk, s2 + 0.1)), `tl.fromTo("#file .sheet",{y:700,rotation:5},{y:0,rotation:0,duration:.5,ease:"power3.out",immediateRender:false},${at(mk, s2 + 0.1)});tl.fromTo("#file .ln",{opacity:0,x:-30},{opacity:1,x:0,duration:.25,stagger:.28},${at(mk, s2 + 0.5)});tl.fromTo("#file .note",{opacity:0},{opacity:1,duration:.3},${at(mk, s2 + 0.7)});`);
    }
    // share: the file folds into a paper plane; at the very end the empty chat is back, ready to loop
    const c = ctx.cta, ca = (n: number) => round(c.start + n);
    js.push(`tl.to("#chat2",{autoAlpha:0,duration:.25},${ca(0)});tl.to("#file .note",{opacity:0,duration:.15},${ca(0)});tl.to("#file .sheet",{scaleX:.16,scaleY:.12,rotation:-24,y:-180,duration:.45,ease:"power3.in"},${ca(0)});tl.set("#file",{autoAlpha:0},${ca(0.45)});`);
    js.push(`tl.set("#plane",{autoAlpha:1},${ca(0.42)});tl.fromTo("#plane svg",{scale:.5,rotation:-20},{scale:1.15,rotation:0,duration:.4,ease:"back.out(1.8)",immediateRender:false},${ca(0.42)});tl.to("#plane svg",{y:-34,rotation:-6,duration:.7,yoyo:true,repeat:1,ease:"sine.inOut"},${ca(0.85)});tl.to("#plane svg",{x:900,y:-900,scale:.4,duration:.7,ease:"power3.in"},${ca(c.dur - 1.35)});`);
    js.push(`tl.fromTo("#share",{opacity:0,y:50},{opacity:1,y:0,duration:.45,ease:"power3.out"},${ca(0.55)});tl.to("#share",{opacity:0,duration:.25},${ca(c.dur - 0.7)});`);
    js.push(`tl.set("#chat1",{scale:1,transformOrigin:"50% 50%"},${ca(c.dur - 0.7)});tl.set("#ty1 i",{opacity:0,display:"none"},${ca(c.dur - 0.7)});tl.to("#chat1",{autoAlpha:1,duration:.3},${ca(c.dur - 0.6)});`);

    // ------------------------------------------------ headline chips + captions
    const secs = ctx.scenes.map((s) => {
      const g = groups(captionOf(s));
      const all = g.reduce((n, x) => n + x.reduce((m, w) => m + w.text.length + 1, 0), 0);
      const body = s.dur - 0.35;
      // the voice's own word times when known (it pauses at full stops), else an even pace
      const said = s.spoken ?? [];
      const when = (f: number) => {
        if (said.length < 2) return 0.1 + f * body;
        const p = Math.min(1, f) * said.length, i = Math.min(said.length - 1, Math.floor(p));
        const next = said[i + 1]?.at ?? Math.min(s.dur - 0.2, said[i].at + 0.5);
        return said[i].at + (p - i) * (next - said[i].at);
      };
      let done = 0;
      const html = g.map((x, i) => {
        const t = when(done / Math.max(1, all));
        done += x.reduce((m, w) => m + w.text.length + 1, 0);
        const d = Math.max(0.2, when(done / Math.max(1, all)) - t);
        const id = `c${s.idx}-${i}`;
        js.push(`tl.fromTo("#${id}",{opacity:0,y:14},{opacity:1,y:0,duration:.14},${at(s, t)});${i < g.length - 1 ? `tl.set("#${id}",{opacity:0},${at(s, t + d)});` : ""}`);
        js.push(`tl.fromTo("#${id} b",{opacity:.35},{opacity:1,duration:.1,stagger:${round((d * 0.85) / x.length)}},${at(s, t)});`);
        return `<div class="cap" id="${id}"><span>${x.map((w) => `<b class="${w.accent ? "hot" : ""}">${esc(w.text)}</b>`).join(" ")}</span></div>`;
      });
      const shot = (s.panel?.title ?? "").split(":")[1] ?? "";
      const head = s.headline && shot !== "doc" ? `<div class="head">${rich(s.headline)}</div>` : "";
      if (head) js.push(shot === "hook" ? "" : `tl.fromTo("#s${s.idx} .head",{opacity:0,y:-30},{opacity:1,y:0,duration:.35,ease:"power3.out"},${at(s, 0.15)});`);
      return `<section id="s${s.idx}" class="clip scene" data-start="${s.start}" data-duration="${s.dur}" data-track-index="3">${head}${html.join("")}</section>`;
    });

    const css = `
#root{background:${C.umber}}
.lay{position:absolute;inset:0;width:1080px;height:1920px}.full{width:100%;height:100%;overflow:visible}
.sky{background:radial-gradient(900px 900px at 50% 44%,#6B3A22 0,${C.umber} 62%,${C.ink} 100%)}
#city,#plan,#map{transform-origin:540px 860px}#map{transform-origin:540px 820px}#plan svg{transform-origin:50% 50%}
.drain{fill:none;stroke-linecap:round}.bed{stroke:#8F6336;stroke-width:16}.flow{stroke:${C.water};stroke-width:12;stroke-dasharray:46 14;opacity:0}
.pl{stroke:${C.sand};stroke-width:7;fill:none}.pb{fill:${C.brick};fill-opacity:.42;stroke:${C.brickHi};stroke-width:3}
.mt{font:800 40px Inter,sans-serif;fill:#5E3917;letter-spacing:.2em}.mt.big{font-size:54px;opacity:.75}.mt.sea{fill:#1F6E6C;font-size:34px;letter-spacing:.08em;font-style:italic}
#pin .dot{position:absolute;left:518px;top:798px;width:44px;height:44px;border-radius:50%;background:${C.brick};border:8px solid ${C.cream};box-shadow:0 8px 24px rgba(0,0,0,.4)}
#pin .ring{position:absolute;left:480px;top:760px;width:120px;height:120px;border-radius:50%;border:8px solid ${C.cream}}
#pin .plab{position:absolute;left:590px;top:778px;transform-origin:0 50%;padding:16px 28px;border-radius:14px;background:${C.ink};color:${C.cream};font:800 44px/1.2 var(--fb)}
.win{position:absolute;left:80px;width:920px;top:700px;border-radius:44px;background:${C.cream};color:${C.ink};box-shadow:0 50px 120px rgba(0,0,0,.5);padding:34px 40px 44px}
.wbar{display:flex;align-items:center;gap:14px;margin-bottom:34px;font:700 34px/1 var(--fb);color:#8B6F57}.wbar b{width:22px;height:22px;border-radius:50%;background:#E3CBA6}.wbar span{margin-left:14px}
.inp{display:flex;align-items:center;gap:24px;min-height:170px;border:5px solid ${C.brick};border-radius:34px;background:#fff;padding:26px 28px 26px 38px}.inp.tall{min-height:270px;align-items:flex-end}
.itx{flex:1;font:700 70px/1.25 var(--fb);letter-spacing:-.01em}.tall .itx{font-size:56px;align-self:flex-start}.itx i,.msg i{font-style:normal}.caret{display:inline-block;width:6px;height:1em;background:${C.brick};margin-left:6px;vertical-align:-.14em}
.send{width:104px;height:104px;border-radius:50%;background:${C.brick};display:flex;align-items:center;justify-content:center;flex:none}.snd{width:62px;height:62px}
#strip{width:3240px}.cell{position:absolute;top:0;width:1080px;height:1920px}.cell:nth-child(2){left:1080px}.cell:nth-child(3){left:2160px}
.cell .win{top:600px}.msg{min-height:480px;border-radius:30px;background:#F6E2BF;padding:36px 40px;font:600 47px/1.42 var(--fb)}
.cell .tag{position:absolute;left:80px;top:500px;padding:14px 32px;border-radius:999px;background:${C.gold};color:${C.ink};font:800 42px/1.2 var(--fb)}
.fold{position:relative;perspective:1100px}.fold>div{position:absolute}.ftab{background:${C.brickLo}}.fback{background:${C.brickLo}}.fpaper{background:${C.cream}}.ffront{background:linear-gradient(180deg,${C.brickHi},${C.brick});transform-origin:50% 100%;display:flex;align-items:center;justify-content:center;box-shadow:0 -4px 0 rgba(255,255,255,.18) inset}
.ffront span{font-family:${MONO};font-weight:700}
.fold.big,.brk{position:absolute;left:260px;top:740px;width:560px;height:400px}
.big .ftab{left:0;top:-52px;width:220px;height:80px;border-radius:24px 24px 0 0}.big .fback{inset:0;border-radius:0 28px 28px 28px}.big .fpaper{left:44px;right:44px;top:20px;height:340px;border-radius:16px;background:repeating-linear-gradient(180deg,transparent 0 46px,#D9BD92 46px 52px),${C.cream};background-clip:content-box,border-box;padding:24px 40px}.big .ffront{inset:40px 0 0;border-radius:24px 24px 28px 28px}.big .ffront span{font-size:66px;color:${C.cream}}
.brk>div{position:absolute}.bface{inset:0;background:linear-gradient(180deg,${C.brickHi},${C.brick});border-radius:8px}.btop{left:0;top:-90px;width:560px;height:92px;background:#F0A46B;transform:skewX(-45deg);transform-origin:0 100%}.bside{left:558px;top:0;width:92px;height:400px;background:${C.brickLo};transform:skewY(-45deg);transform-origin:0 0}
.slot{position:absolute;width:330px;height:220px;transform-origin:50% 50%}${Array.from({ length: 9 }, (_, i) => `.s${i}{left:${i % 3 * 345 + 30}px;top:${520 + Math.floor(i / 3) * 300}px;${i === hit ? "z-index:5" : ""}}`).join("")}
.sm{position:absolute;inset:0}.sm .ftab{left:0;top:-26px;width:120px;height:44px;border-radius:14px 14px 0 0}.sm .fback{inset:0;border-radius:0 18px 18px 18px}.sm .fpaper{left:22px;right:22px;top:6px;height:180px;border-radius:8px}.sm .ffront{inset:24px 0 0;border-radius:14px 14px 18px 18px}.sm .ffront span{font-size:29px;line-height:1.25;padding:10px 12px;border-radius:10px;background-color:rgba(255,244,223,.92);color:${C.ink};max-width:300px;text-align:center}
#near{display:flex;align-items:center;justify-content:center;padding-bottom:180px;font:800 118px/1 var(--fb);color:${C.cream};text-shadow:0 10px 50px rgba(0,0,0,.6)}
.sheet{position:absolute;left:100px;right:100px;top:560px;min-height:700px;background:${C.cream};border-radius:30px;color:${C.ink};padding:46px 54px;box-shadow:0 50px 120px rgba(0,0,0,.5)}.sheet h4{font:700 54px/1.2 ${MONO};margin-bottom:30px;color:${C.brickLo}}
.ln{display:flex;align-items:center;gap:28px;padding:20px 0;border-top:3px solid #E9D2AC;font:700 48px/1.25 var(--fb)}.ln b{width:64px;height:64px;border-radius:16px;background:${C.brick};color:#fff;font:800 36px/64px var(--fb);text-align:center;flex:none}.ln .acc{color:${C.brick}}
.sheet.md{top:745px;min-height:0;padding:34px 48px 20px}.md h4{margin-bottom:16px}.md .ln{font-size:44px;padding:16px 0}.note{position:absolute;left:100px;right:100px;top:1282px;text-align:center;font:600 34px/1.3 var(--fb);color:${C.sand}}
#plane svg{position:absolute;left:330px;top:420px;width:420px;height:420px;filter:drop-shadow(0 40px 40px rgba(0,0,0,.4))}
.bar{position:absolute;left:0;right:0;height:150px;background:#0E0705;z-index:3}.bt{top:0;transform-origin:50% 0}.bb{bottom:0;transform-origin:50% 100%}
#doctop{z-index:4;background:linear-gradient(180deg,rgba(20,10,6,.88) 0,rgba(20,10,6,.7) 480px,transparent 700px)}.yr{position:absolute;left:90px;top:330px;font:900 150px/1 var(--fh);color:${C.cream};text-shadow:0 8px 40px rgba(0,0,0,.65)}.yr i{position:absolute;left:0;top:0;font-style:normal;white-space:nowrap}.place{position:absolute;left:96px;top:262px;font:800 46px/1.2 var(--fb);color:${C.gold};text-shadow:0 4px 18px rgba(0,0,0,.8)}
.fact{position:absolute;left:90px;top:500px;padding:14px 28px;border-left:10px solid ${C.gold};background:rgba(20,10,6,.8);color:${C.cream};font:800 50px/1.25 var(--fb)}
.head{text-wrap:balance;position:absolute;left:90px;right:90px;top:262px;text-align:center;font:400 72px/1.12 var(--fh);color:${C.cream};text-shadow:0 6px 30px rgba(0,0,0,.55)}.head .acc{color:${C.gold}}
.cap{position:absolute;left:90px;right:140px;top:1345px;text-align:center;opacity:0}.cap span{display:inline-block;padding:16px 30px;border-radius:20px;background:rgba(20,10,6,.82);color:${C.cream};font:700 54px/1.3 var(--fb)}.cap b{font-weight:700}.cap .hot{color:${C.gold}}
#share{position:absolute;left:90px;right:90px;top:930px;text-align:center;color:${C.cream};font:400 68px/1.2 var(--fh);z-index:6}#share .acc{color:${C.gold}}#share .by{display:flex;gap:22px;align-items:center;justify-content:center;margin-top:54px;font:700 42px/1 var(--fb)}#share .lg{width:84px;height:84px;border-radius:50%;overflow:hidden;background:#fff;display:flex;align-items:center;justify-content:center}#share .lg img{width:100%;height:100%;object-fit:contain;padding:12%}#share .lg.mono{background:${C.brick}}
.scene{z-index:20}.handle{position:absolute;right:60px;top:200px;font:700 32px/1 var(--fb);color:${C.cream};opacity:.75;z-index:30}
`;
    const body = `<div id="bg" class="clip" data-start="0" data-duration="${total}" data-track-index="0">${world}</div>
${secs.join("\n")}
<div id="who" class="clip" data-start="0" data-duration="${c.start}" data-track-index="9" style="z-index:30"><div class="handle">${esc(ctx.handle)}</div></div>
<section id="cta" class="clip" data-start="${c.start}" data-duration="${c.dur}" data-track-index="1" style="z-index:25"><div id="share"><div class="c-c">${rich(ctx.cta.text).split("|").join("<br/>")}</div><div class="by c-a">${logoTag(ctx, "lg")}<span>${esc(ctx.handle)}</span></div></div></section>`;
    return { css, body, js: js.join("\n") };
  },
  thumbAt: (ctx) => round(Math.max(0.5, (ctx.scenes[0]?.dur ?? 5) - 0.4)),
};
