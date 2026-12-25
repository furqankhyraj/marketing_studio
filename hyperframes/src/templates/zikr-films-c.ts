// Zikr film 10: a notebook of duas. One page holds what people usually ask for, the next page the four things Imam Zayn al-Abidin asks for.
import { esc, plain, rng, round, svgOpen, T, text, W, type Film, type Shot } from "./zikr-film-kit.ts";
import { markWords } from "./running-text.ts";

const PG = { x: 92, y: 250, w: 896, h: 1250 }; // the open page
const ROW0 = 566; // top of the first written row
const ROW = 226;
const HOLES = 13;
const LIST = 336; // first line of the usual list, inside the page
const LSTEP = 122;

// ================================================================ makarim: a list on paper, written line by line
export const makarim: Film = {
  captions: "bottom:290px", // under the notebook, so no row of the list is covered
  cta: { bg: "rgba(17,45,48,.95)", fg: "#FFF6E0", pillBg: "#F2B84B", pillFg: "#2B2110" },
  draw({ shots, all, total }) {
    const r = rng(97);
    const weave = Array.from({ length: 34 }, (_, i) => `<path d="M0 ${i * 58} H${W}"/>`).join("") + Array.from({ length: 20 }, (_, i) => `<path d="M${i * 58} 0 V1920"/>`).join("");
    const crumbs = Array.from({ length: 26 }, () => `<circle cx="${round(r() * W)}" cy="${round(1540 + r() * 360)}" r="${round(2 + r() * 3)}" fill="#F7E3B0" opacity="${round(0.15 + r() * 0.3)}"/>`).join("");
    const paper = (id: string, margin: string) => `<svg class="psvg" viewBox="0 0 ${PG.w} ${PG.h}"><rect x="0" y="0" width="${PG.w}" height="${PG.h}" rx="26" fill="#FFFBEF"/><rect x="0" y="0" width="${PG.w}" height="${PG.h}" rx="26" fill="url(#${id})"/>
${Array.from({ length: 15 }, (_, i) => `<path d="M34 ${190 + i * 75} H${PG.w - 34}" stroke="#C9DCE6" stroke-width="3"/>`).join("")}<path d="M${PG.w - 118} 24 V${PG.h - 24}" stroke="${margin}" stroke-width="4" opacity=".6"/>
<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".9"/><stop offset="1" stop-color="#F1E2BC" stop-opacity=".75"/></linearGradient></defs></svg>`;
    const rings = Array.from({ length: HOLES }, (_, i) => {
      const y = PG.y + 60 + i * ((PG.h - 120) / (HOLES - 1));
      const x = PG.x + PG.w - 16;
      return `<circle cx="${x - 14}" cy="${round(y)}" r="11" fill="#16383B"/><path d="M${x - 14} ${round(y)} q26 -34 48 -4" stroke="#D8DEE0" stroke-width="9" fill="none" stroke-linecap="round"/>`;
    }).join("");
    const desk = `${svgOpen(`<radialGradient id="mkLamp" cx=".2" cy=".08" r="1"><stop offset="0" stop-color="#4E9A94"/><stop offset=".45" stop-color="#2A6C6B"/><stop offset="1" stop-color="#123A3E"/></radialGradient>`)}
<rect width="${W}" height="1920" fill="url(#mkLamp)"/><g stroke="#FFFFFF" stroke-width="2" opacity=".05">${weave}</g>${crumbs}
<rect x="${PG.x - 22}" y="${PG.y - 14}" width="${PG.w + 50}" height="${PG.h + 48}" rx="34" fill="#0A2427" opacity=".45"/><rect x="${PG.x - 14}" y="${PG.y - 18}" width="${PG.w + 36}" height="${PG.h + 36}" rx="32" fill="#8C2F2A"/><rect x="${PG.x + 6}" y="${PG.y + 10}" width="${PG.w - 4}" height="${PG.h + 2}" rx="26" fill="#E8D9B2"/></svg>`;
    const tick = `<svg class="tick" viewBox="0 0 60 60"><path d="M10 32 L25 47 L52 13" stroke="#2F8F5B" stroke-width="10" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    const hook = all("hook")[0];
    const imam = all("imam")[0];
    const salam = all("salam")[0];
    const likho = all("likho");
    const list = all("list")[0];
    const usual = (hook?.bullets ?? []).map(plain);
    const wants = (list?.bullets ?? []).map(plain);
    const arRow = (s: Shot, words: (t: string) => string) => `<div class="ar mka">${words(plain(s.headline))}</div><div class="ur mku">${words(plain(s.subtext))}</div>`;

    const page1 = `<div class="pg pg1">${paper("mkP1", "#E38C80")}<div class="ur mkt mine">میری دعائیں</div>
${usual.map((t, i) => `<div class="ur mkl u${i + 1}" style="top:${LIST + i * LSTEP}px"><span class="dot"></span>${esc(t)}</div>`).join("")}
${wants.map((t, i) => `<div class="ur mkl new n${i + 1}" style="top:${LIST + (usual.length + i) * LSTEP}px"><span class="dot">${tick}</span>${esc(t)}</div>`).join("")}</div>`;
    const page2 = `<div class="pg pg2">${paper("mkP2", "#E3B45E")}<div class="ur mkt">${esc(plain(imam?.headline))}</div>
${likho.map((_, i) => `<div class="num" style="top:${ROW0 - PG.y + i * ROW + 24}px">${i + 1}</div>`).join("")}
${likho.map((s, i) => `<div class="row keep k${i + 1}" style="left:0;right:0;top:${ROW0 - PG.y + i * ROW}px">${arRow(s, esc)}</div>`).join("")}
${salam ? `<div class="keep ks ar">${esc(plain(salam.headline))}</div>` : ""}</div>`;
    // the pen lies on the desk and comes over the page only to write; its nib is at 0,0
    const pen = `<svg class="world" viewBox="0 0 ${W} 1920"><g class="pen"><g transform="rotate(-38)"><path d="M0 0 L-17 58 H17 Z" fill="#E9C46A"/><path d="M0 4 V46" stroke="#5B3A12" stroke-width="3"/><rect x="-21" y="56" width="42" height="34" rx="8" fill="#C99A3B"/><rect x="-25" y="86" width="50" height="270" rx="22" fill="#1B2A4A"/><rect x="-17" y="98" width="10" height="238" rx="5" fill="#5673AE" opacity=".8"/><rect x="-25" y="228" width="50" height="15" fill="#E9C46A"/></g></g></svg>`;
    const world = `${desk}${page2}${page1}<svg class="world" viewBox="0 0 ${W} 1920">${rings}</svg></div><div id="mkpen" class="clip" data-start="0" data-duration="${round(total)}" data-track-index="5">${pen}`;

    const REST = `x:905,y:1545,rotation:58`;
    const js: string[] = [
      `tl.set(".keep,.mkl,.mine",{opacity:0},0);tl.set(".tick",{scale:0,transformOrigin:"50% 50%"},0);tl.set(".pg",{transformOrigin:"100% 50%"},0);tl.set(".pen",{${REST},transformOrigin:"0 0"},0);`,
    ];
    /** The pen writes right to left along a line at height y, from t for d seconds. */
    const write = (y: number, t: string, d: number, x0 = 800, x1 = 230) =>
      js.push(`tl.to(".pen",{x:${x0},y:${y},rotation:0,duration:.35,ease:"power2.out"},${t});tl.to(".pen",{x:${x1},duration:${round(d)},ease:"none"},${t}+.35);tl.to(".pen",{y:"+=9",duration:.12,yoyo:true,repeat:${Math.max(1, Math.floor(d / 0.12) - 1)},ease:"sine.inOut"},${t}+.35);`);
    const rest = (t: string) => js.push(`tl.to(".pen",{${REST},duration:.5,ease:"power2.inOut"},${t});`);
    if (hook) {
      // the usual list is written in the second half of the question, one word at a time
      const from = hook.dur * 0.5;
      const step = (hook.dur - from - 0.4) / Math.max(1, usual.length);
      usual.forEach((_, i) => {
        write(PG.y + LIST + i * LSTEP + 96, T(hook, from + i * step - 0.2), Math.max(0.25, step - 0.4), 770, 560);
        js.push(`tl.to(".u${i + 1}",{opacity:1,duration:.3},${T(hook, from + i * step)});`);
      });
    }
    if (imam) {
      rest(T(imam));
      // the page turns over the rings
      js.push(`tl.to(".pg1",{scaleX:0,duration:.7,ease:"power2.in"},${T(imam, 0.1)});tl.set(".pg1",{opacity:0},${T(imam, 0.82)});tl.fromTo(".num",{scale:0,transformOrigin:"50% 50%"},{scale:1,duration:.4,ease:"back.out(2.2)",stagger:.22},${T(imam, imam.dur * 0.5)});`);
    }
    if (salam) {
      write(ROW0 - 34, T(salam, 0.05), Math.max(0.8, salam.dur - 1));
      js.push(`tl.set(".ks",{opacity:1},${T(salam, salam.dur - 0.2)});`);
    }
    likho.forEach((s, i) => {
      write(ROW0 + i * ROW + 128, T(s, 0.05), Math.max(0.8, s.dur - 1));
      js.push(`tl.set(".k${i + 1}",{opacity:1},${T(s, s.dur - 0.2)});tl.fromTo(".num:nth-of-type(${i + 2})",{backgroundColor:"#F3E3B4"},{backgroundColor:"#F2B84B",duration:.3},${T(s)});`);
    });
    if (list) {
      js.push(`tl.set(".pg1,.mine",{opacity:1},${T(list)});tl.to(".pg1",{scaleX:1,duration:.6,ease:"power2.out"},${T(list, 0.02)});`);
      const step = Math.max(0.3, (list.dur - 1.6) / Math.max(1, wants.length));
      wants.forEach((_, i) => js.push(`tl.fromTo(".n${i + 1}",{opacity:0,x:40},{opacity:1,x:0,duration:.35,ease:"power3.out"},${T(list, 0.7 + i * step)});tl.to(".n${i + 1} .tick",{scale:1,duration:.35,ease:"back.out(3)"},${T(list, 0.95 + i * step)});`));
      rest(T(list));
    }
    const texts = shots.map((s) => {
      if (s.shot === "hook") return `<div class="box mkh">${text(s.headline, 96, 64, 18, "mkhd")}</div>`;
      if (s.shot === "salam") return `<div class="ar mks">${markWords(plain(s.headline))}</div>`;
      if (s.shot === "likho") return `<div class="row live" style="top:${ROW0 + likho.indexOf(s) * ROW}px">${arRow(s, markWords)}</div>`;
      return s.subtext ? `<div class="in ur mkref">${esc(plain(s.subtext))}</div>` : "";
    });
    const css = `
.pg{position:absolute;left:${PG.x}px;top:${PG.y}px;width:${PG.w}px;height:${PG.h}px}.psvg{position:absolute;inset:0;width:100%;height:100%}
#root .mkt{position:absolute;left:40px;right:150px;top:44px;text-align:center;font-size:66px;line-height:1.7;color:#8C2F2A}
#root .mkl{position:absolute;right:150px;display:flex;align-items:center;gap:34px;direction:rtl;font-size:74px;line-height:1.6;color:#4A5568}#root .mkl.new{color:#1C6B45}
.dot{position:relative;display:block;width:50px;height:50px;border:5px solid #9AA9B5;border-radius:12px;flex:none}.new .dot{border-color:#2F8F5B}.tick{position:absolute;left:-4px;top:-16px;width:66px;height:66px}
.num{position:absolute;right:26px;width:68px;height:68px;border-radius:50%;background:#F3E3B4;color:#5B3A12;font:800 38px/68px Inter,Arial;text-align:center}
#root .row{position:absolute;text-align:center;height:${ROW}px}#root .row.live{left:${PG.x}px;width:${PG.w}px}#root .row .mka{position:absolute;left:30px;right:130px;top:-8px;font-size:66px;line-height:1.75;color:#1B2A4A;white-space:nowrap}
#root .row .mku{position:absolute;left:30px;right:130px;top:116px;font-size:52px;line-height:1.7;color:#1C6B45}
#root .ks,#root .mks{position:absolute;text-align:center;font-size:60px;line-height:1.75;color:#8C2F2A;white-space:nowrap}#root .ks{left:30px;right:130px;top:176px}#root .mks{left:${PG.x + 30}px;width:${PG.w - 160}px;top:${PG.y + 176}px}
.mkh{left:${PG.x + 30}px;width:${PG.w - 160}px;top:${PG.y + 30}px;height:300px;color:#8C2F2A}.mkhd .acc{color:#1C6B45}#root .mine{font-size:104px;top:90px}#root .mkref{position:absolute;left:${PG.x + 40}px;width:${PG.w - 190}px;top:${PG.y + 176}px;text-align:center;font-size:42px;line-height:1.7;color:#7A5A22}
#mkpen{z-index:7}
`;
    return { css, world, texts, js: js.join("\n") };
  },
};
