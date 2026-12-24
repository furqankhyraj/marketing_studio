// Text that runs with the narration. A line that is already on screen (a dua, a verse, a headline) lights up word by
// word as it is spoken; anything else the voice says appears as short captions above the app's own buttons.
import { at, esc, plain, round, type Ctx } from "./common.ts";

export interface SpokenWord {
  text: string;
  at: number; // seconds from the start of the scene
}

/** Spelling without vowel marks, punctuation and Arabic/Urdu letter variants, so a vowelled verse matches its plain narration. */
export const bare = (w: string) =>
  w
    .normalize("NFKC")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ةه]/g, "ہ")
    .replace(/[^\p{L}\p{N}]/gu, "");

const HONORIFICS = ["رسول اللہ صلی اللہ علیہ و آلہ وسلم", "صلی اللہ علیہ و آلہ وسلم", "صلی اللہ علیہ وآلہ وسلم", "رسول اللہ", "علیہ السلام", "علیہا السلام", "سلام اللہ علیہا"].map((h) => h.split(" ").map(bare));

/** An honorific is one caption word: it never breaks across two captions. */
export function mergeHonorifics(words: SpokenWord[]): SpokenWord[] {
  const out: SpokenWord[] = [];
  for (let i = 0; i < words.length; ) {
    const h = HONORIFICS.find((x) => x.every((w, k) => words[i + k] && bare(words[i + k].text) === w));
    const n = h?.length ?? 1;
    out.push({ text: words.slice(i, i + n).map((w) => w.text).join(" "), at: words[i].at });
    i += n;
  }
  return out;
}

/** For each spoken word, the index of the on-screen word it says (or -1): the longest common run of words in order. */
export function matchWords(said: string[], shown: string[]): number[] {
  const a = said.map(bare);
  const b = shown.map(bare);
  const L = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let k = b.length - 1; k >= 0; k--) L[i][k] = a[i] && a[i] === b[k] ? L[i + 1][k + 1] + 1 : Math.max(L[i + 1][k], L[i][k + 1]);
  const out = new Array<number>(a.length).fill(-1);
  for (let i = 0, k = 0; i < a.length && k < b.length; ) {
    if (a[i] && a[i] === b[k]) out[i++] = k++;
    else if (L[i + 1][k] >= L[i][k + 1]) i++;
    else k++;
  }
  return out;
}

/**
 * Like matchWords(), but a phrase that only shares a stray word with the screen ("آج جمعرات ہے۔" under the line
 * "آج رات صرف ایک چیز…") counts as not shown, so it is captioned whole and doesn't light that word early.
 */
export function matchPhrases(said: string[], shown: string[]): number[] {
  const words = [...said];
  let hit = matchWords(words, shown);
  for (let from = 0; from < said.length; ) {
    let to = from;
    while (to < said.length - 1 && !/[۔،؟!:.,؛]$/.test(said[to])) to++;
    const n = hit.slice(from, to + 1).filter((k) => k >= 0).length;
    if (n && n / (to + 1 - from) < 0.4) {
      words.fill("", from, to + 1);
      hit = matchWords(words, shown);
    }
    from = to + 1;
  }
  return hit;
}

const MAX_CHARS = 32;
/** Small words that belong to the word before them: a caption never starts with one. */
const PARTICLES = new Set("نے کو کا کی کے سے میں پر تک ہے ہیں ہو گا گی گے گیا گئے تھا تھی تھے بار بعد".split(" ").concat("علیہ السلام").map(bare));
const size = (l: SpokenWord[]) => l.reduce((n, w) => n + w.text.length + 1, -1);
/** Caption lines: one phrase each, short phrases of a sentence joined, long ones cut into even parts (no word left alone). */
export function captionLines(words: SpokenWord[]): SpokenWord[][] {
  const phrases: SpokenWord[][] = [];
  let open = false; // the last phrase may still take the next one (its sentence isn't over)
  let cur: SpokenWord[] = [];
  words.forEach((w, i) => {
    cur.push(w);
    if (!/[۔،؟!:.,؛]$/.test(w.text) && i < words.length - 1) return;
    const last = phrases[phrases.length - 1];
    if (open && last && size(last) + 1 + size(cur) <= MAX_CHARS) last.push(...cur);
    else phrases.push(cur);
    open = !/[۔؟!.]$/.test(w.text);
    cur = [];
  });
  return phrases.flatMap((p) => {
    const n = Math.ceil(size(p) / MAX_CHARS);
    if (n < 2) return [p];
    const target = size(p) / n;
    const out: SpokenWord[][] = [[]];
    p.forEach((w) => {
      const l = out[out.length - 1];
      const full = size(l) + 1 + w.text.length > MAX_CHARS + 6; // a long name after a few words starts its own line
      if (l.length && !PARTICLES.has(bare(w.text)) && (full || (out.length < n && size(l) + w.text.length / 2 > target))) out.push([w]);
      else l.push(w);
    });
    return out;
  });
}

/** Every word in its own span, so it can light up when the voice says it. */
export const markWords = (t: string) => esc(t).replace(/[^\s]+/g, (w) => `<span class="w">${w}</span>`);
/** The words markWords() wrapped in a piece of html, in order. */
export const wordsIn = (html: string) => [...html.matchAll(/<span class="w">([^<]*)<\/span>/g)].map((m) => m[1]);

/**
 * `sceneHtml[i]` is the html of ctx.scenes[i]. Scenes without `spoken` (no narration, or running text switched off)
 * are left as they are. A scene whose line is drawn outside its own section (a dhikr under a counter ring) passes that html
 * and its selector in `sels`. `place` is where the captions sit (css).
 */
export function runningText(ctx: Ctx, sceneHtml: string[], place = "bottom:455px", sels: (string | undefined)[] = []): { html: string; css: string; js: string } {
  const html: string[] = [];
  const js: string[] = [];
  ctx.scenes.forEach((s, i) => {
    if (!s.spoken?.length) return;
    const said = mergeHonorifics(s.spoken);
    const inScene = wordsIn(sceneHtml[i] ?? "");
    const shown = inScene.length ? inScene : wordsIn(markWords(plain(s.headline).replace(/\|/g, " ")));
    const hit = matchPhrases(said.map((w) => w.text), shown);
    const hits = hit.filter((k) => k >= 0).length;
    const first = hit.findIndex((k) => k >= 0);
    // a line the voice only reaches later stays bright from the start: nobody waits in front of a dim line
    if (inScene.length && hits / shown.length >= 0.7 && said[first].at < 3) {
      const sel = `gsap.utils.toArray("${sels[i] ?? `#s${s.idx}`} .w")`;
      js.push(`tl.set(${sel},{opacity:.38},${at(s, 0)});`);
      let done = 0; // a shown word the voice leaves out lights up with the next one it says
      hit.forEach((k, w) => {
        if (k < 0) return;
        js.push(`tl.to(${sel}.slice(${done},${k + 1}),{opacity:1,duration:.18},${at(s, said[w].at)});`);
        done = k + 1;
      });
      if (done < shown.length) js.push(`tl.to(${sel}.slice(${done}),{opacity:1,duration:.18},${at(s, Math.min(s.dur - 0.3, said[said.length - 1].at + 0.3))});`);
    }
    // captions: the whole line when little of it is on screen, else only the longer parts that are missing
    const runs: SpokenWord[][] = [];
    if (hits / said.length < 0.5) runs.push(said);
    else {
      let run: SpokenWord[] = [];
      said.forEach((w, k) => {
        if (hit[k] < 0) run.push(w);
        if (hit[k] >= 0 || k === said.length - 1) {
          if (run.length >= 3) runs.push(run);
          run = [];
        }
      });
    }
    const pills = bare((s.bullets ?? []).map(plain).join("")); // a pill already says it ("میرے ساتھ پڑھیں")
    const lines = runs.filter((r) => !pills.includes(bare(r.map((w) => w.text).join("")))).flatMap(captionLines);
    lines.forEach((l, n) => {
      const id = `say${s.idx}-${n}`;
      const after = said.find((w) => w.at > l[l.length - 1].at)?.at ?? s.dur;
      const end = Math.min(s.dur - 0.05, lines[n + 1]?.[0].at ?? Infinity, after === s.dur ? s.dur : after + 0.05);
      const start = Math.min(l[0].at, end - 0.1);
      html.push(`<div id="${id}" class="sayline"><span class="saybox">${l.map((w) => `<b>${esc(w.text)}</b>`).join(" ")}</span></div>`);
      js.push(`tl.fromTo("#${id}",{opacity:0,y:16},{opacity:1,y:0,duration:.16,ease:"power2.out"},${at(s, start)});tl.set("#${id}",{opacity:0},${at(s, end)});`);
      l.forEach((w, k) => js.push(`tl.set("#${id} b:nth-child(${k + 1})",{color:"#FFD27A"},${at(s, Math.max(start, w.at))});`));
    });
  });
  if (!html.length && !js.length) return { html: "", css: "", js: "" };
  return {
    html: html.length ? `<div id="running" class="clip" data-start="0" data-duration="${round(ctx.total)}" data-track-index="6">${html.join("")}</div>` : "",
    css: `
#running{z-index:40}
.sayline{position:absolute;left:90px;right:90px;${place};display:flex;justify-content:center;opacity:0;direction:rtl}
.saybox{display:inline-block;max-width:900px;padding:10px 38px 18px;border-radius:26px;background:rgba(16,14,34,.82);color:#fff;font-family:var(--fh);font-weight:700;font-size:60px;line-height:1.7!important;text-align:center;box-shadow:0 14px 40px rgba(0,0,0,.3)}
.saybox b{font-weight:700;line-height:1.7!important}
`,
    js: js.join("\n"),
  };
}
