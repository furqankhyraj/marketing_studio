// "zikr-film": ten-second-hook dhikr stories, each with its own drawn world and its own way of showing the text.
// The world is drawn once and changes shot by shot, so the reel plays like one continuous film.
import { brandBar, ctaHtml, rgba, round, W, type Ctx, type TemplateDef } from "./common.ts";
import { baseFilmCss, T, type Film, type Shot } from "./zikr-film-kit.ts";
import { runningText } from "./running-text.ts";
import { chaar, qarz, sau, waqt } from "./zikr-films-a.ts";
import { bagh, mizan, saat, sehat, tasbih } from "./zikr-films-b.ts";
import { makarim } from "./zikr-films-c.ts";

const FILMS: Record<string, Film> = { waqt, sau, qarz, chaar, sehat, mizan, saat, tasbih, bagh, makarim };

export const zikrFilm: TemplateDef = {
  id: "zikr-film",
  name: "Zikr film (drawn story)",
  description:
    "Drawn dhikr stories, one continuous world per film. scene.panel.title = \"<film>:<shot>\". Films: waqt (24-hour clock whose quarters light up: hook, ayat, fajr, namaz, din, raat, app), sau (price tags fill a safe: hook, ameer, tag x4, fazl), qarz (a mountain of bills shrinks to a dawn road: hook, pahaar, dua x3 with counter, matlab), chaar (case file, 4 sealed envelopes with a verse each: hook, khat x4 with bullets[0] = the fear, sab), sehat (veins of a hand light up: hook, ragein, zikr x10 with counter, poora, app), mizan (a scale tips: hook, amal, moti, hadis, teen), saat (split screen, feed against beads with a real stopwatch: hook, zikr x7 with counter, hifazat), tasbih (mud room, lamp and hand mill, three rings 34/33/33: hook, kaam, tohfa, akbar, hamd, subhan, roshan, app), bagh (garden seen from above, 10 trees per phrase: hook, sawal, lafz x4, sadqa, hara), makarim (a dua notebook written line by line: hook with bullets = the usual list, imam, salam, likho x4 with subtext = meaning, list with bullets = the four new lines). headline = main line, subtext = second line, bullets = small lines (count, reference). An \"app\" shot shows scene.media (a real recording of the app) in a phone. No people, prophets, imams or angels are ever drawn.",
  tags: ["dhikr", "islamic", "story", "drawn", "transformation", "explainer"],
  defaultSceneSec: 4,
  ctaSec: 3.4,
  fonts: { heading: "Inter", body: "Inter" },
  build(ctx: Ctx) {
    const shots: Shot[] = ctx.scenes.map((s) => ({ ...s, shot: (s.panel?.title ?? "").split(":")[1]?.trim().toLowerCase() ?? "" }));
    const id = ctx.scenes.map((s) => (s.panel?.title ?? "").split(":")[0].trim().toLowerCase()).find((k) => FILMS[k]) ?? "waqt";
    const film = FILMS[id]!;
    const sf = ctx.brand.scriptFonts;
    let arabicFamily = `"Amiri Quran","Amiri","Noto Naskh Arabic",serif`;
    let fontFace = "";
    if (sf?.arabic && /^https?:\/\//i.test(sf.arabic)) {
      const ext = sf.arabic.toLowerCase().match(/\.(ttf|otf|woff2?)(?:\?|$)/)?.[1] ?? "ttf";
      ctx.assets.push({ name: `arabic.${ext}`, src: sf.arabic });
      fontFace = `@font-face{font-family:"Brand Arabic";src:url(./assets/arabic.${ext});font-display:block;size-adjust:${Math.max(150, Number(sf.arabicScale) || 0)}%}`;
      arabicFamily = `"Brand Arabic",${arabicFamily}`;
    }
    const parts = film.draw({ ctx, shots, total: ctx.total, all: (n) => shots.filter((s) => s.shot === n) });
    const css = `${fontFace}${baseFilmCss(arabicFamily)}${parts.css}
#cta .ctext,#cta .eyebrow{color:${film.cta.fg}}
#cta .clogo{background:#fff}#cta .clogo img{padding:0;object-fit:cover}
.phone{position:absolute;left:300px;top:470px;width:480px;height:1010px;border-radius:64px;border:14px solid #11151C;background:#11151C;overflow:hidden;box-shadow:0 40px 90px rgba(0,0,0,.45)}
.phone img,.phone video{width:100%;height:100%;object-fit:cover;border-radius:50px}`;
    const js: string[] = [parts.js];
    const texts = shots.map((s, i) => {
      const sel = `#s${s.idx}`;
      const media = s.shot === "app" && s.m ? (s.m.kind === "video" ? `<div class="phone in"><video id="vid-${s.idx}" src="${s.m.path}" muted playsinline data-start="${s.start}" data-duration="${s.dur}" data-track-index="4"></video></div>` : `<div class="phone in"><img src="${s.m.path}" alt=""/></div>`) : "";
      js.push(`if (document.querySelector("${sel} .in")) tl.fromTo("${sel} .in",{y:26,opacity:0},{y:0,opacity:1,duration:.4,ease:"power3.out",stagger:.16},${T(s, 0.08)});`);
      // the last text stays until the end card covers it
      if (i < shots.length - 1) js.push(`tl.to("${sel}",{opacity:0,duration:.2},${T(s, s.dur - 0.2)});`);
      return `<section id="s${s.idx}" class="clip scene shot-${s.shot}" data-start="${s.start}" data-duration="${s.dur}" data-track-index="3">${parts.texts[i] ?? ""}${media}</section>`;
    });
    const run = runningText(ctx, texts, film.captions);
    js.push(run.js);
    const body = `<div id="bg" class="clip" data-start="0" data-duration="${ctx.total}" data-track-index="0">${parts.world}</div>
${texts.join("\n")}
${run.html}
${brandBar(ctx, "#1E2A2F", `background:${rgba("#FFFFFF", 0.82)};padding:8px 28px 8px 8px;border-radius:999px`)}
${ctaHtml(ctx, { variant: "minimal", ...film.cta })}`;
    return { css: css + run.css + `\n#root{width:${W}px}`, body, js: js.join("\n") };
  },
  thumbAt: (ctx) => round(Math.max(0.5, (ctx.scenes[0]?.dur ?? 3) - 0.5)),
};
