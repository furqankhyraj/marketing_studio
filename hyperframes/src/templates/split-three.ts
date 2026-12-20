// Split three: a head-to-head test of 3 apps/tools on the same prompt. Three stacked screens play their results at once;
// each round (scene) stamps a score on every screen, and the last round crowns the winner and greys the loser.
//   panel.kind "split", first such scene: items = "Name|media URL" x3 (images or mp4 clips)
//   later "split" scenes: items = "Name|score" (e.g. "Kling|9/10"); headline = round title ("Asli lagta hai?")
//   panel.mark = winner name (from that scene on: gold frame + crown); panel.stamp = word on the loser(s) ("HAARA")
//   other scenes: cards (headline/subtext), e.g. the prompt or the verdict
import { at, brandBar, ctaHtml, esc, fit, mix, plain, readable, rgba, rich, round, SAFE, type TemplateDef, type TimedScene } from "./common.ts";
import { extraMedia, extraTag, type ExtraMedia } from "./extra-media.ts";

const ROW_TOP = SAFE.top + 150;
const ROW_H = 410;
const ROW_GAP = 14;

interface Entry {
  name: string;
  media?: ExtraMedia;
}

const isSplit = (s: TimedScene) => s.panel?.kind === "split";
const norm = (x: string) => plain(x).trim().toLowerCase();

export const splitThree: TemplateDef = {
  id: "split-three",
  name: "Split three (app test)",
  description:
    "Three apps/tools tested on one prompt: three stacked screens play their results together; each round stamps a score on each, the last crowns the winner. Scenes with panel.kind \"split\": the first lists items \"Name|media URL\" (3), later ones \"Name|score\"; headline = round title; panel.mark = winner, panel.stamp = word on the loser. Other scenes are cards (the prompt, the verdict).",
  tags: ["comparison", "versus", "test", "apps", "tools", "review", "split-screen", "creator"],
  defaultSceneSec: 3.6,
  ctaSec: 3,
  fonts: { heading: "Archivo Black", body: "Inter" },
  thumbAt(ctx) {
    const s = ctx.scenes.find(isSplit) ?? ctx.scenes[0];
    return s ? round(s.start + Math.min(1.5, s.dur - 0.3)) : 1;
  },
  build(ctx) {
    const p = ctx.pal;
    const gold = "#F5B700";
    const acc = readable(p.accent, p.dark, 4.5);
    const splits = ctx.scenes.filter(isSplit);
    const first = splits[0];
    const entries: Entry[] = (first?.panel?.items ?? []).slice(0, 3).map((raw, i) => {
      const [name, url] = raw.split("|").map((x) => x.trim());
      return { name: plain(name || `App ${i + 1}`), media: extraMedia(ctx, url, `app-${i + 1}`) };
    });
    const css = `
#split{background:${p.dark};color:#fff;z-index:1}
#split .rt{position:absolute;left:${SAFE.left - 30}px;right:${SAFE.right - 50}px;top:${SAFE.top + 20}px;height:110px;display:flex;align-items:center;justify-content:center;text-align:center}
#split .rt span{position:absolute;opacity:0;font:900 58px/1.05 var(--fh);text-transform:uppercase}
#split .rt span em.acc{color:${acc}}
#split .row{position:absolute;left:24px;right:24px;height:${ROW_H}px;border-radius:26px;overflow:hidden;background:#111;box-shadow:0 0 0 4px ${rgba("#FFFFFF", 0.1)}}
#split .row img,#split .row video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#split .row .nm{position:absolute;left:22px;top:22px;padding:12px 22px;border-radius:12px;background:${rgba("#000000", 0.7)};font:800 36px/1 var(--fb);z-index:3}
#split .row .sc{position:absolute;right:${SAFE.right - 40}px;bottom:22px;min-width:150px;padding:14px 22px;border-radius:16px;background:${p.accent};color:${p.onAccent};font:900 52px/1 var(--fh);text-align:center;opacity:0;z-index:3}
#split .row .gr{position:absolute;inset:0;background:rgba(20,20,20,.6);opacity:0;z-index:2}
#split .row .lost{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(-10deg);padding:12px 36px;border:8px solid #E5262B;border-radius:14px;color:#E5262B;background:${rgba("#FFFFFF", 0.85)};font:900 72px/1 var(--fh);opacity:0;z-index:4}
#split .row .crown{position:absolute;right:${SAFE.right - 40}px;top:18px;padding:12px 24px;border-radius:999px;background:${gold};color:#1A1300;font:900 38px/1 var(--fb);opacity:0;z-index:4}
#split .row .win{position:absolute;inset:0;border:10px solid ${gold};border-radius:26px;opacity:0;z-index:4}
.cd{z-index:3;background:radial-gradient(1100px 1100px at 50% 40%, ${mix(p.primary, p.dark, 0.3)}, ${p.dark});color:#fff}
.cd .box{position:absolute;left:${SAFE.left - 10}px;right:${SAFE.right - 30}px;top:620px;text-align:center}
.cd h1{font:900 84px/1.08 var(--fh)}
.cd h1 em.acc{color:${acc}}
.cd .sub{margin-top:30px;font:600 40px/1.4 var(--fb);background:${rgba("#000000", 0.35)};border:3px solid ${rgba(p.accent, 0.5)};border-radius:24px;padding:26px 30px}
`;
    const L: string[] = [];
    // scores per round, per entry: rendered up front (one badge per round) and switched on in that round
    const roundScores = splits.slice(1).map((s) => {
      const m = new Map<string, string>();
      for (const raw of s.panel?.items ?? []) {
        const [n, v] = raw.split("|").map((x) => x.trim());
        if (n && v) m.set(norm(n), plain(v));
      }
      return { s, m };
    });
    let splitSection = "";
    if (first && entries.length) {
      const s0 = first.start;
      const s1 = splits[splits.length - 1].end;
      const rows = entries
        .map((e, i) => `<div class="row" id="r${i}" style="top:${ROW_TOP + i * (ROW_H + ROW_GAP)}px">${e.media ? extraTag(e.media, "", s0, round(s1 - s0), `app-v${i}`) : ""}<span class="nm">${esc(e.name)}</span>${roundScores.map(({ s, m }) => (m.get(norm(e.name)) ? `<span class="sc" id="sc${i}-${s.idx}">${esc(m.get(norm(e.name)))}</span>` : "")).join("")}<div class="gr"></div><span class="lost">${esc(plain(splits.find((x) => x.panel?.stamp)?.panel?.stamp || ""))}</span><span class="crown">&#9819; WINNER</span><div class="win"></div></div>`)
        .join("");
      const titles = splits.map((s) => `<span id="rt${s.idx}">${rich(s.headline)}</span>`).join("");
      splitSection = `<section id="split" class="clip" data-start="${s0}" data-duration="${round(s1 - s0)}" data-track-index="1"><div class="rt">${titles}</div>${rows}</section>`;
      entries.forEach((_, i) => L.push(`tl.fromTo("#r${i}",{x:${i % 2 ? 1080 : -1080}},{x:0,duration:.45,ease:"power3.out"},${round(s0 + i * 0.12)});`));
      for (const s of splits) {
        L.push(`tl.fromTo("#rt${s.idx}",{y:30,opacity:0},{y:0,opacity:1,duration:.35},${at(s, 0.05)});`);
        L.push(`tl.to("#rt${s.idx}",{opacity:0,duration:.2},${at(s, s.dur - 0.22)});`);
        if (s !== first) {
          entries.forEach((e, i) => {
            const sel = `#sc${i}-${s.idx}`;
            L.push(`if (document.querySelector("${sel}")) { tl.set("#r${i} .sc",{opacity:0},${at(s, 0)}); tl.fromTo("${sel}",{scale:2,opacity:0},{scale:1,opacity:1,duration:.3,ease:"back.out(2)"},${at(s, 0.5 + i * 0.35)}); }`);
          });
        }
        const winner = s.panel?.mark ? norm(s.panel.mark) : "";
        // the loser = the lowest total score over the rounds (ties: the last listed)
        const total = (e: Entry) => roundScores.reduce((sum, r) => sum + (parseFloat(r.m.get(norm(e.name)) ?? "0") || 0), 0);
        const loser = entries.filter((e) => norm(e.name) !== winner).reduce<Entry | undefined>((lo, e) => (!lo || total(e) <= total(lo) ? e : lo), undefined);
        if (winner) {
          entries.forEach((e, i) => {
            if (norm(e.name) === winner) {
              L.push(`tl.to("#r${i} .win, #r${i} .crown",{opacity:1,duration:.3},${at(s, 0.5)});`);
              L.push(`tl.fromTo("#r${i} .crown",{scale:0},{scale:1,duration:.4,ease:"back.out(2.4)"},${at(s, 0.5)});`);
              L.push(`tl.to("#r${i} .sc",{opacity:0,duration:.2},${at(s, 0.4)});`);
            } else {
              L.push(`tl.to("#r${i} .gr",{opacity:1,duration:.4},${at(s, 0.5)});`);
              L.push(`tl.to("#r${i} .sc",{opacity:0,duration:.2},${at(s, 0.4)});`);
              if (s.panel?.stamp && e === loser) {
                L.push(`tl.fromTo("#r${i} .lost",{scale:2.2,opacity:0},{scale:1,opacity:1,duration:.28,ease:"power4.in"},${at(s, 1.0 + i * 0.15)});`);
              }
            }
          });
        }
      }
    }
    const cards = ctx.scenes
      .filter((s) => !isSplit(s))
      .map((s) => {
        const id = `#s${s.idx}`;
        L.push(`tl.fromTo("${id} h1",{y:60,opacity:0},{y:0,opacity:1,duration:.45,ease:"power3.out"},${at(s, 0.05)});`);
        L.push(`if (document.querySelector("${id} .sub")) tl.fromTo("${id} .sub",{y:40,opacity:0},{y:0,opacity:1,duration:.4},${at(s, 0.4)});`);
        return `<section id="s${s.idx}" class="clip scene cd" data-start="${s.start}" data-duration="${s.dur}" data-track-index="2"><div class="box"><h1 style="font-size:${fit(s.headline, 88, 56, 22)}px">${rich(s.headline)}</h1>${s.subtext ? `<div class="sub">${rich(s.subtext)}</div>` : ""}</div></section>`;
      })
      .join("\n");
    const body =
      splitSection +
      "\n" +
      cards +
      "\n" +
      brandBar(ctx, "#FFFFFF", `background:${rgba("#000000", 0.45)};padding:8px 28px 8px 8px;border-radius:999px`) +
      "\n" +
      ctaHtml(ctx, { variant: "minimal", bg: `radial-gradient(1100px 1100px at 50% 40%, ${mix(p.primary, p.dark, 0.3)}, ${p.dark})`, fg: "#FFFFFF", pillBg: p.accent, pillFg: p.onAccent });
    return { css, body, js: L.join("\n") };
  },
};
