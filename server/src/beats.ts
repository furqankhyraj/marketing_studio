// Timed beat sheet for a scene-based reel: when each scene starts and ends, and advisory flags against the
// reel guide's own rules (hook ≤ 2 s, scenes 1.5–4 s, something concrete every few scenes, an ending that comes
// back to the hook, a target length).
//
// Pure: no database, no renderer. Before a render the timings are estimates from the words in voiceoverText at
// WORDS_PER_SEC (the same rate chat-tools.ts uses to fit narration to a duration); after a render the scenes already
// carry the real lengths the voiceover step stretched them to, so those are used as they are.
// Advice only: nothing calls this to block create_reel, approval or publishing.
import type { ReelSpec } from "../../shared/types.ts";
import { openerSeconds } from "../../shared/opener.ts";
import { hasNumber } from "./copy.ts";

/** Speaking rate Studio assumes for narration (also used by chat-tools.ts to fit narration to a scene length). */
export const WORDS_PER_SEC = 2.6;
/** Padding the voiceover step adds after each narrated scene, and its shortest scene (render.ts addVoiceover). */
const PAD_SEC = 0.35;
const MIN_SCENE_SEC = 1.5;
const HOOK_MAX_SEC = 2;
const SCENE_MAX_SEC = 4;
const DEAD_RUN = 3;

export interface Beat {
  index: number;            // 1-based scene number
  id: string;
  start: number;            // seconds from the start of the video (after the opener)
  end: number;
  dur: number;
  words: number;            // words in voiceoverText
  headline: string;
  concrete: boolean | null; // a number or a proper name; null = can't tell (non-Latin script)
}

export type BeatFlagCode = "hook-slow" | "scene-long" | "nothing-concrete" | "no-hook-echo" | "length-gap";

export interface BeatFlag {
  code: BeatFlagCode;
  scenes?: number[];        // 1-based scene numbers the flag is about
  message: string;
}

export interface BeatSheet {
  /** true before a render: timings come from the word count, not the real narration */
  estimate: boolean;
  source: "estimate" | "render";
  wordsPerSec: number;
  openerSec: number;
  /** the opener plus scene 1: everything the viewer sees before scene 2 */
  hookWindowSec: number;
  totalSec: number;
  targetSec?: number;
  /** totalSec - targetSec (positive = longer than the target) */
  targetGapSec?: number;
  beats: Beat[];
  flags: BeatFlag[];
  note: string;
}

export interface BeatOptions {
  /** words per second for the estimate (default WORDS_PER_SEC) */
  wps?: number;
  /** opener length in seconds; default: from spec.opener */
  opener?: number;
  /** force real (true) or estimated (false) timings; default: real when the spec has a rendered voiceover */
  measured?: boolean;
  /** the post's hook; default: scene 1 headline */
  hook?: string;
  /** a length to aim for, in seconds */
  targetSec?: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const countWords = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

// Words that start with a capital for reasons other than being a name.
const NOT_NAMES = new Set(["i", "i'm", "i'll", "i've", "i'd", "ok", "okay", "tv"]);

/** A proper name or acronym said mid-sentence ("at Lahore", "using Canva", "AI"). Sentence-initial capitals don't
 *  count, so an ordinary sentence start is never mistaken for a name. */
function hasName(text: string): boolean {
  for (const sentence of text.split(/[.!?…\n]+/)) {
    const words = sentence.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      const w = words[i].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, "");
      if (!w || NOT_NAMES.has(w.toLowerCase())) continue;
      if (/^\p{Lu}{2,}$/u.test(w) && w.length <= 6) return true; // acronym, at any position
      if (i > 0 && /^\p{Lu}\p{Ll}/u.test(w)) return true;
    }
  }
  return false;
}

/** Concrete = says a number or a name. null when the narration is in a script without capitals (Urdu, Arabic):
 *  names can't be spotted there, so the scene neither breaks nor extends a "nothing concrete" run. */
function concreteOf(spoken: string, onScreen: string): boolean | null {
  if (hasNumber(spoken) || hasNumber(onScreen)) return true;
  if (ARABIC_SCRIPT.test(spoken) || (!spoken.trim() && ARABIC_SCRIPT.test(onScreen))) return null;
  return hasName(spoken || onScreen);
}

const STOP = new Set(
  "the a an and or but if of to in on at for with from by is are was were be been it its this that these those you your yours we our us they them their my me i he she his her not no do does did don't can can't will just so than then there here what why how when who which more most very really about into over out up get got have has had".split(" "),
);
const contentWords = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter((w) => w.length >= 3 && !STOP.has(w));
// light English stemming so "price"/"pricing" and "mistake"/"mistakes" match; other scripts compare as they are
const stem = (w: string) => {
  const s = w.replace(/(ing|ed|es|s|e)$/, "");
  return s.length >= 3 ? s : w;
};
const sameWord = (a: string, b: string) => {
  const x = stem(a), y = stem(b);
  return x === y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x)));
};

export function beatSheet(spec: Pick<ReelSpec, "scenes"> & Partial<Pick<ReelSpec, "opener" | "voiceover" | "cta">>, opts: BeatOptions = {}): BeatSheet {
  const wps = opts.wps && opts.wps > 0 ? opts.wps : WORDS_PER_SEC;
  const measured = opts.measured ?? !!spec.voiceover?.src;
  const openerSec = r1(Math.max(0, opts.opener ?? openerSeconds(spec.opener)));
  const scenes = (Array.isArray(spec.scenes) ? spec.scenes : []).filter((sc) => sc && typeof sc === "object");

  const beats: Beat[] = [];
  let t = 0;
  scenes.forEach((sc, i) => {
    const spoken = String(sc.voiceoverText ?? "").trim();
    const words = countWords(spoken);
    const given = Number(sc.durationSec) > 0 ? Number(sc.durationSec) : 3;
    // before a render, a narrated scene lasts as long as its words take (as the voiceover step will make it)
    const dur = r1(measured || !words ? given : Math.max(MIN_SCENE_SEC, words / wps + PAD_SEC));
    const onScreen = [sc.headline, sc.subtext, ...(Array.isArray(sc.bullets) ? sc.bullets : [])].filter(Boolean).join(" ");
    beats.push({ index: i + 1, id: sc.id, start: r1(t), end: r1(t + dur), dur, words, headline: String(sc.headline ?? ""), concrete: concreteOf(spoken, onScreen) });
    t += dur;
  });

  const est = measured ? "" : "~";
  const flags: BeatFlag[] = [];
  const first = beats[0];
  if (first && first.dur > HOOK_MAX_SEC) {
    flags.push({
      code: "hook-slow",
      scenes: [1],
      message: `Scene 1 (the hook) runs ${est}${first.dur} s; aim for ${HOOK_MAX_SEC} s or less: cut its narration to about ${Math.max(1, Math.floor((HOOK_MAX_SEC - PAD_SEC) * wps))} words.${openerSec ? ` The ${openerSec} s opener is part of the hook window and isn't counted here.` : ""}`,
    });
  }
  for (const b of beats.slice(1)) {
    if (b.dur > SCENE_MAX_SEC) flags.push({ code: "scene-long", scenes: [b.index], message: `Scene ${b.index} runs ${est}${b.dur} s (over ${SCENE_MAX_SEC} s): split it or cut words.` });
  }

  // runs of DEAD_RUN+ scenes in a row with no number or name (scenes we can't judge break nothing and count for nothing)
  let run: number[] = [];
  const closeRun = () => {
    if (run.length >= DEAD_RUN) flags.push({ code: "nothing-concrete", scenes: [...run], message: `Scenes ${run[0]}–${run[run.length - 1]} have no number or name: add a figure, a place, a product or a person so it doesn't drift.` });
    run = [];
  };
  for (const b of beats) {
    if (b.concrete === false) run.push(b.index);
    else if (b.concrete === true) closeRun();
  }
  closeRun();

  if (beats.length > 1) {
    const hookWords = contentWords(opts.hook?.trim() || first.headline);
    const last = scenes[scenes.length - 1];
    const lastWords = contentWords([last.headline, last.subtext, last.voiceoverText, ...(Array.isArray(last.bullets) ? last.bullets : []), spec.cta?.text].filter(Boolean).join(" "));
    if (hookWords.length && !hookWords.some((h) => lastWords.some((w) => sameWord(h, w)))) {
      flags.push({ code: "no-hook-echo", scenes: [beats.length], message: "The last scene doesn't use any word from the hook: bring the hook's key word back so the ending pays it off." });
    }
  }

  const totalSec = r1(openerSec + t);
  const targetSec = opts.targetSec && opts.targetSec > 0 ? opts.targetSec : undefined;
  const targetGapSec = targetSec ? r1(totalSec - targetSec) : undefined;
  if (targetSec && targetGapSec !== undefined && Math.abs(targetGapSec) >= Math.max(2, targetSec * 0.1)) {
    flags.push({
      code: "length-gap",
      message: `${est}${totalSec} s against a ${targetSec} s target: ${targetGapSec > 0 ? `about ${r1(targetGapSec * wps)} words too many` : `room for about ${r1(-targetGapSec * wps)} more words`}.`,
    });
  }

  return {
    estimate: !measured,
    source: measured ? "render" : "estimate",
    wordsPerSec: wps,
    openerSec,
    hookWindowSec: r1(openerSec + (first?.dur ?? 0)),
    totalSec,
    ...(targetSec ? { targetSec, targetGapSec } : {}),
    beats,
    flags,
    note: measured
      ? "Timings are the scene lengths from the last render. The end card is not included. Advice only."
      : `Estimates from the narration's word count at ${wps} words/s; the real voice may be faster or slower (Urdu and Arabic voices differ more). The end card is not included. Advice only.`,
  };
}
