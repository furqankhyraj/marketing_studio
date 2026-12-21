// Sound effects for reels: synthesized on this machine (no samples, no licence), placed on the video timeline
// from the spec, and mixed under the voice by masterAudio().
//   whoosh  scene changes            pop    the end card / a landing
//   tick    countdown opener         riser  the second before an impact
//   impact  the hit                  drip   the spill opener starting
import fs from "node:fs";
import type { ReelSpec, SceneSfxKind } from "../../shared/types.ts";
import { beadPlan, openerTimeline } from "../../shared/opener.ts";
import { effectInfo } from "../../shared/effect-demos.ts";
import { SR, encodeWavStereo } from "./musicgen.ts";
import type { SfxSamples } from "./sfx-library.ts";

export type SfxKind = SceneSfxKind;
export interface SfxEvent {
  atMs: number;       // where the sound's key moment sits on the video timeline
  kind: SfxKind;
  gain?: number;      // 0..1 multiplier
  lenMs?: number;     // riser length
  pan?: number;       // -1..1
}

/**
 * A sound-effect pack: the timbre of every synthesized sound plus which sound marks a scene change and the end card.
 * Pack 0 is the original set. Packs 1+ are seeded variations, so each reel can get its own (sfxPack on the spec).
 */
export interface SfxPack {
  whooshLen: number;      // seconds
  whooshLo: number;       // filter sweep floor / peak (Hz)
  whooshHi: number;
  whooshShape: number;    // envelope exponent
  popF0: number;          // pop end pitch + sweep (Hz)
  popSweep: number;
  dripF0: number;
  chimeF: number;         // chime fundamental (Hz) and partial ratios
  chimeRatios: [number, number];
  chimeDecay: number;
  tickF: number;
  clickF: number;
  blipF: number;
  impactF: number;        // impact / boom body (Hz)
  riserTop: number;       // riser tone top (Hz above 180)
  transition: SfxKind | "none"; // what plays on a plain scene change
  transitionGain: number;
  endCard: SfxKind;
}
const PACK0: SfxPack = {
  whooshLen: 0.42, whooshLo: 500, whooshHi: 5200, whooshShape: 2.2, popF0: 240, popSweep: 620, dripF0: 380, chimeF: 784, chimeRatios: [1.5, 2], chimeDecay: 3.2,
  tickF: 2100, clickF: 520, blipF: 620, impactF: 38, riserTop: 1300, transition: "whoosh", transitionGain: 1, endCard: "pop",
};
// pentatonic-ish chime roots so every pack's chime still sounds musical
const CHIME_ROOTS = [523, 587, 659, 698, 784, 880, 988, 1047];
const CHIME_RATIOS: [number, number][] = [[1.5, 2], [1.25, 2], [1.5, 2.5], [2, 3], [1.333, 2], [1.2, 1.8]];

export function sfxPack(n: number | undefined): SfxPack {
  const k = Math.max(0, Math.floor(Number(n) || 0));
  if (!k) return PACK0;
  const r = noise(k * 2654435761 + 99);
  const u = () => (r() + 1) / 2; // 0..1
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(u() * xs.length) % xs.length];
  const transition = pick(["whoosh", "whoosh", "swipe", "swipe", "whoosh", "none"] as const);
  return {
    whooshLen: 0.28 + u() * 0.4,
    whooshLo: 250 + u() * 600,
    whooshHi: 2500 + u() * 5000,
    whooshShape: 1.4 + u() * 2,
    popF0: 160 + u() * 260,
    popSweep: 350 + u() * 700,
    dripF0: 280 + u() * 260,
    chimeF: pick(CHIME_ROOTS),
    chimeRatios: pick(CHIME_RATIOS),
    chimeDecay: 2.2 + u() * 2.6,
    tickF: 1400 + u() * 1600,
    clickF: 380 + u() * 380,
    blipF: 480 + u() * 420,
    impactF: 30 + u() * 18,
    riserTop: 900 + u() * 1000,
    transition,
    transitionGain: 0.75 + u() * 0.35,
    endCard: pick(["pop", "sparkle", "pop", "click"] as const),
  };
}

function noise(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Each voice returns mono samples plus the offset (in samples) of its key moment. */
const STAND_IN: Partial<Record<SfxKind, SfxKind>> = { swipe: "whoosh", notify: "pop", cash: "chime", shutter: "click", sparkle: "chime" };

function synth(kind: SfxKind, seed: number, lenMs = 0, P: SfxPack = PACK0): { buf: Float32Array; anchor: number } {
  if (STAND_IN[kind]) return synth(STAND_IN[kind]!, seed, lenMs, P);
  if (kind === "typing") {
    // no recording: key ticks for lenMs
    const len = Math.round((SR * Math.max(200, lenMs || 1200)) / 1000) + Math.round(SR * 0.06);
    const buf = new Float32Array(len);
    const r = noise(seed + 5);
    for (let t = 0; t < len - SR * 0.06; t += Math.round(SR * (0.06 + ((r() + 1) / 2) * 0.05))) {
      const tk = synth("tick", seed + t, 0, P).buf;
      const g = 0.5 + ((r() + 1) / 2) * 0.3;
      for (let i = 0; i < tk.length && t + i < len; i++) buf[t + i] += tk[i] * g;
    }
    return { buf, anchor: 0 };
  }
  const n = noise(seed + 17);
  if (kind === "heartbeat") {
    // lub-dub: two low thumps
    const len = Math.round(SR * 0.75);
    const buf = new Float32Array(len);
    for (const [off, amp] of [[0, 1], [0.27, 0.7]] as const) {
      let ph = 0;
      const s0 = Math.round(off * SR);
      for (let i = s0; i < len; i++) {
        const t = (i - s0) / SR;
        ph += (2 * Math.PI * (48 + 30 * Math.exp(-t * 30))) / SR;
        buf[i] += Math.sin(ph) * Math.exp(-t * 14) * amp * Math.min(1, t * 400);
      }
    }
    return { buf, anchor: 0 };
  }
  if (kind === "drone" || kind === "wind") {
    // beds: a dark low drone (two detuned tones + rumble) or gusting filtered noise, faded in and out
    const len = Math.round((SR * Math.max(800, lenMs || 4000)) / 1000);
    const buf = new Float32Array(len);
    const fade = Math.min(len / 3, SR * 0.8);
    let lp = 0;
    let lp2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const env = Math.min(1, i / fade, (len - i) / fade);
      if (kind === "drone") {
        lp += 0.02 * (n() - lp);
        const swell = 0.8 + 0.2 * Math.sin(2 * Math.PI * 0.13 * t);
        buf[i] = (Math.sin(2 * Math.PI * 55 * t) * 0.5 + Math.sin(2 * Math.PI * 55.6 * t + 1) * 0.35 + Math.sin(2 * Math.PI * 82.4 * t) * 0.18 + lp * 2.2) * swell * env;
      } else {
        const gust = 0.55 + 0.45 * Math.sin(2 * Math.PI * 0.17 * t + Math.sin(2 * Math.PI * 0.05 * t) * 3);
        const a = 1 - Math.exp((-2 * Math.PI * (250 + 900 * gust)) / SR);
        lp += a * (n() - lp);
        lp2 += a * (lp - lp2);
        buf[i] = lp2 * 2.4 * gust * env;
      }
    }
    return { buf, anchor: 0 };
  }
  if (kind === "boom") {
    // cinematic hit: sub drop + distorted low brass-like tone, long tail
    const len = Math.round(SR * 2.6);
    const buf = new Float32Array(len);
    let ph = 0;
    let ph2 = 0;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      ph += (2 * Math.PI * (P.impactF - 6 + 60 * Math.exp(-t * 9))) / SR;
      ph2 += (2 * Math.PI * 55) / SR;
      lp += 0.08 * (n() - lp);
      const brass = Math.tanh((Math.sin(ph2) + 0.5 * Math.sin(2 * ph2) + 0.33 * Math.sin(3 * ph2)) * 2) * 0.35 * Math.exp(-t * 1.6);
      buf[i] = (Math.sin(ph) * Math.exp(-t * 2.2) * 0.9 + brass + lp * Math.exp(-t * 6) * 1.2) * Math.min(1, t * 300);
    }
    return { buf, anchor: 0 };
  }
  if (kind === "whoosh") {
    const len = Math.round(SR * P.whooshLen);
    const buf = new Float32Array(len);
    let lp = 0;
    let hp = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const env = Math.pow(Math.sin(Math.PI * u), P.whooshShape);
      const cut = P.whooshLo + P.whooshHi * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.15)), 2); // sweep up, then down
      const a = 1 - Math.exp((-2 * Math.PI * cut) / SR);
      lp += a * (n() - lp);
      hp += 0.02 * (lp - hp);
      buf[i] = (lp - hp) * env * 2.4;
    }
    return { buf, anchor: Math.round(len * 0.5) };
  }
  if (kind === "pop" || kind === "drip") {
    const len = Math.round(SR * (kind === "pop" ? 0.16 : 0.2));
    const buf = new Float32Array(len);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const f = kind === "pop" ? P.popF0 + P.popSweep * Math.exp(-t * 38) : P.dripF0 + 560 * (1 - Math.exp(-t * 30));
      ph += (2 * Math.PI * f) / SR;
      buf[i] = Math.sin(ph) * Math.exp(-t * (kind === "pop" ? 26 : 22)) * Math.min(1, i / 40);
    }
    return { buf, anchor: 0 };
  }
  if (kind === "click") {
    // a wooden bead landing on the one before it
    const len = Math.round(SR * 0.09);
    const buf = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      buf[i] = (Math.sin(2 * Math.PI * P.clickF * t) * 0.7 + Math.sin(2 * Math.PI * P.clickF * 2.385 * t) * 0.35 + n() * 0.25 * Math.exp(-t * 400)) * Math.exp(-t * 70);
    }
    return { buf, anchor: 0 };
  }
  if (kind === "chime") {
    const len = Math.round(SR * 1.5);
    const buf = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      buf[i] =
        (Math.sin(2 * Math.PI * P.chimeF * t) * 0.5 + Math.sin(2 * Math.PI * P.chimeF * P.chimeRatios[0] * t) * 0.3 * Math.exp(-t * 2) + Math.sin(2 * Math.PI * P.chimeF * P.chimeRatios[1] * t) * 0.18 * Math.exp(-t * 4)) *
        Math.exp(-t * P.chimeDecay) *
        Math.min(1, i / 60);
    }
    return { buf, anchor: 0 };
  }
  if (kind === "blip") {
    const len = Math.round(SR * 0.045);
    const buf = new Float32Array(len);
    const f = P.blipF + (seed % 5) * 40;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      buf[i] = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 60) * Math.min(1, i / 20);
    }
    return { buf, anchor: 0 };
  }
  if (kind === "tick") {
    const len = Math.round(SR * 0.05);
    const buf = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      buf[i] = (Math.sin(2 * Math.PI * P.tickF * t) * 0.7 + n() * 0.3) * Math.exp(-t * 140);
    }
    return { buf, anchor: 0 };
  }
  if (kind === "impact") {
    const len = Math.round(SR * 0.9);
    const buf = new Float32Array(len);
    let ph = 0;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      ph += (2 * Math.PI * (P.impactF + 90 * Math.exp(-t * 16))) / SR;
      lp += 0.25 * (n() - lp);
      buf[i] = Math.tanh(Math.sin(ph) * Math.exp(-t * 5.5) * 1.8) * 0.8 + lp * Math.exp(-t * 28) * 0.9 + n() * Math.exp(-t * 90) * 0.5;
    }
    return { buf, anchor: 0 };
  }
  // riser: noise + tone climbing into the anchor (its end)
  const len = Math.round((SR * Math.max(300, lenMs || 1100)) / 1000);
  const buf = new Float32Array(len);
  let ph = 0;
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    ph += (2 * Math.PI * (180 + P.riserTop * u * u)) / SR;
    const a = 1 - Math.exp((-2 * Math.PI * (700 + 6000 * u * u)) / SR);
    lp += a * (n() - lp);
    buf[i] = (Math.sin(ph) * 0.25 + lp * 0.9) * Math.pow(u, 2.2) * (u > 0.97 ? (1 - u) / 0.03 : 1);
  }
  return { buf, anchor: len };
}

const BASE_GAIN: Record<SfxKind, number> = { whoosh: 0.3, pop: 0.42, tick: 0.2, impact: 0.85, riser: 0.3, drip: 0.34, click: 0.5, chime: 0.4, blip: 0.16, heartbeat: 0.75, drone: 0.3, wind: 0.28, boom: 0.85, swipe: 0.3, typing: 0.35, notify: 0.4, cash: 0.4, shutter: 0.45, sparkle: 0.35 };
/** Levels for real recordings (peak-normalised to 0.9): under the voice, never over it. */
const SAMPLE_GAIN: Partial<Record<SfxKind, number>> = { whoosh: 0.32, swipe: 0.32, pop: 0.3, click: 0.3, tick: 0.22, typing: 0.22, notify: 0.32, cash: 0.34, shutter: 0.34, sparkle: 0.26, chime: 0.28, impact: 0.42, boom: 0.42, riser: 0.26, blip: 0.16 };

/** On-screen words that call for a matching sound when the scene lands (first match wins; scenes with their own cues are left alone). */
const CONTENT_CUES: [SfxKind, RegExp][] = [
  ["cash", /(\$|₹|\b(rs\.?|pkr|usd|dollars?|rupees?|rupay|rupa[iy]|paisa|paise|paisay|paison|income|earn\w*|kamai|kamao|kamaye|kamata|salary|tankhwah|payments?|paid|profit|munafa|sales?|orders?|clients?)\b|\d+\s?k\b)/i],
  ["notify", /\b(comments?|dms?|messages?|inbox|notifications?|followers?|likes?|views?|reply|replies)\b/i],
  ["typing", /\b(prompt|type|typing|likho|likhein|likhen|chatgpt|gemini|search)\b/i],
  ["shutter", /\b(photos?|camera|pictures?|tasveer|shoot|selfie|thumbnail|poster)\b/i],
  ["impact", /\b(shock\w*|warning|galti|mistakes?|stop|ruk\w*|never|kabhi nahi|sach)\b|!{2,}/i],
  ["sparkle", /\b(magic|jadoo|jadu|result|ready|tayyar|done|ho gaya|wow|secret|raaz)\b/i],
];
export function contentCue(sc: { headline?: string; subtext?: string; bullets?: string[]; captionText?: string; voiceoverText?: string }): SfxKind | undefined {
  const text = [sc.headline, sc.subtext, ...(sc.bullets ?? []), sc.captionText, sc.voiceoverText].filter(Boolean).join(" ");
  if (!text) return undefined;
  return CONTENT_CUES.find(([, re]) => re.test(text))?.[0];
}

/** Where the sounds go, from the (voice-stretched) spec. */
export function sfxEventsFor(spec: ReelSpec): SfxEvent[] {
  if (spec.sfxOff || !Array.isArray(spec.scenes)) return [];
  const P = sfxPack(spec.sfxPack);
  const ev: SfxEvent[] = [];
  const tl = openerTimeline(spec.opener);
  const open = tl?.dur ?? 0;
  if (tl && spec.opener?.kind === "countdown") {
    // ticks that speed up as the counter runs out
    for (let t = 0.25; t < tl.impactAt - 0.15; ) {
      const u = t / tl.impactAt;
      ev.push({ atMs: t * 1000, kind: "tick", gain: 0.55 + 0.45 * u, pan: -0.3 + 0.6 * u });
      t += 0.5 - 0.38 * u;
    }
    ev.push({ atMs: tl.impactAt * 1000, kind: "riser", lenMs: Math.min(1400, tl.impactAt * 1000 - 200) });
    ev.push({ atMs: tl.impactAt * 1000, kind: "impact" });
  } else if (tl && spec.opener?.kind === "spill") {
    ev.push({ atMs: 350, kind: "drip" });
    ev.push({ atMs: tl.textAt * 1000, kind: "riser", lenMs: Math.min(1200, (tl.textAt - 0.4) * 1000), gain: 0.6 });
    ev.push({ atMs: tl.textAt * 1000, kind: "pop", gain: 1.1 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "drip", gain: 0.6 });
    ev.push({ atMs: open * 1000, kind: "whoosh" });
  }
  if (tl && spec.opener?.kind === "fakeout") {
    ev.push({ atMs: (tl.textAt + 0.2) * 1000, kind: "whoosh", gain: 1.1 });
    ev.push({ atMs: (tl.impactAt + 0.18) * 1000, kind: "whoosh", gain: 1.3 });
    ev.push({ atMs: (tl.impactAt + 0.3) * 1000, kind: "impact", gain: 0.55 }); // the stamp
    ev.push({ atMs: open * 1000, kind: "whoosh" });
  } else if (tl && spec.opener?.kind === "beads") {
    // quiet on purpose: one wooden click per bead, a soft chime on the last
    const plan = beadPlan(spec.opener);
    plan.moves.forEach((m, i) => ev.push({ atMs: m.end * 1000, kind: "click", gain: i === plan.moves.length - 1 ? 1.2 : 0.8, pan: -0.15 }));
    ev.push({ atMs: tl.impactAt * 1000 + 40, kind: "chime" });
    ev.push({ atMs: open * 1000, kind: "whoosh", gain: 0.5 });
  } else if (tl && spec.opener?.kind === "light") {
    ev.push({ atMs: tl.impactAt * 1000, kind: "riser", lenMs: Math.min(1400, tl.impactAt * 1000 - 200), gain: 0.5 }); // a riser ends on its time
    ev.push({ atMs: tl.impactAt * 1000, kind: "chime", gain: 1.1 });
    ev.push({ atMs: open * 1000, kind: "whoosh", gain: 0.5 });
  } else if (tl && spec.opener?.kind === "ink") {
    ev.push({ atMs: tl.impactAt * 1000, kind: "chime" }); // quiet: the writing is the show
    ev.push({ atMs: open * 1000, kind: "whoosh", gain: 0.4 });
  } else if (tl && spec.opener?.kind === "message") {
    ev.push({ atMs: (tl.textAt + 0.1) * 1000, kind: "notify", gain: 1.1 });
    if (spec.opener.reveal) ev.push({ atMs: (tl.textAt + 1.0) * 1000, kind: "pop", gain: 0.8 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "click", gain: 0.8 });
    ev.push({ atMs: open * 1000, kind: "whoosh", gain: 0.6 });
  } else if (tl && spec.opener?.kind === "prompt") {
    // keys while the prompt types, the Enter click, then the result lands
    if (tl.textAt > 0.4) ev.push({ atMs: 200, kind: "typing", lenMs: (tl.textAt - 0.25) * 1000 });
    ev.push({ atMs: tl.textAt * 1000, kind: "click", gain: 1.1 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "riser", lenMs: Math.max(150, (tl.impactAt - tl.textAt) * 1000), gain: 0.5 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "impact", gain: 0.6 });
    ev.push({ atMs: open * 1000, kind: "whoosh" });
  } else if (tl && spec.opener?.kind === "beforeafter") {
    ev.push({ atMs: tl.textAt * 1000, kind: "whoosh", gain: 1.1 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "pop", gain: 1.1 });
    ev.push({ atMs: open * 1000, kind: "whoosh", gain: 0.6 });
  } else if (tl && spec.opener?.kind === "realai") {
    for (let t = tl.textAt; t < tl.impactAt - 0.1; t += 0.16) ev.push({ atMs: t * 1000, kind: "blip", gain: 0.9 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "impact", gain: 0.8 }); // the stamp
    ev.push({ atMs: open * 1000, kind: "whoosh" });
  } else if (tl && spec.opener?.kind === "comment") {
    ev.push({ atMs: (tl.textAt + 0.08) * 1000, kind: "notify", gain: 1.1 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "whoosh", gain: 0.9 });
    ev.push({ atMs: open * 1000, kind: "whoosh", gain: 0.5 });
  } else if (tl && spec.opener?.kind === "loading") {
    for (let t = 0.1; t < tl.textAt; t += 0.11 + 0.1 * (t / tl.textAt)) ev.push({ atMs: t * 1000, kind: "blip" });
    // then nothing: the silence is the stall. Two knocks, the piece drops in, done.
    for (const k of [tl.textAt + 0.55, tl.textAt + 0.95]) if (k < tl.impactAt - 1) ev.push({ atMs: k * 1000, kind: "tick", gain: 1.4 });
    ev.push({ atMs: (tl.impactAt - 0.95) * 1000, kind: "whoosh", gain: 0.6 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "pop", gain: 1.2 });
    ev.push({ atMs: tl.impactAt * 1000 + 60, kind: "chime" });
    ev.push({ atMs: open * 1000, kind: "whoosh" });
  }
  let t = open;
  let lastCue: SfxKind | undefined;
  // A whoosh on every cut (every ~3 s) gets irritating fast: only a few cuts get one, spread out, and a cut
  // whose scene already has its own content sound gets none. spec.sfxTransitions = how many (Settings → Music & audio).
  const maxTr = Math.max(0, Math.min(20, Math.round(Number(spec.sfxTransitions ?? 2))));
  const cues = spec.scenes.map((sc) => contentCue(sc as any));
  // a scene that plays an effect (shared/effect-demos.ts) gets the effect's own sound where it hits, nothing else
  const demoCue = (sc: (typeof spec.scenes)[number]) => (sc.demo && !(Array.isArray(sc.sfx) && sc.sfx.length) ? effectInfo(sc.demo.effect) : undefined);
  const plain = spec.scenes.map((sc, i) => i > 0 && !(Array.isArray(sc.sfx) && sc.sfx.length) && !cues[i] && !sc.demo).flatMap((ok, i) => (ok ? [i] : []));
  const trAt = new Set<number>();
  if (P.transition !== "none" && maxTr > 0 && plain.length) {
    const n = Math.min(maxTr, plain.length);
    for (let k = 0; k < n; k++) trAt.add(plain[Math.floor(((k + 0.5) * plain.length) / n)]);
  }
  let trN = 0;
  spec.scenes.forEach((sc, i) => {
    const d = Math.max(0.5, Number(sc.durationSec) || 3);
    const fx = demoCue(sc);
    if (Array.isArray(sc.sfx) && sc.sfx.length) ev.push(...sceneCues(sc.sfx, t, d));
    else if (fx) {
      if (fx.sfx) ev.push({ atMs: (t + d * fx.at) * 1000, kind: fx.sfx, gain: 0.9, ...(fx.sfx === "riser" ? { lenMs: d * 600 } : {}) });
    } else {
      if (trAt.has(i)) {
        // alternate whoosh / swipe so two transitions never sound identical
        const kind: SfxKind = trN++ % 2 ? (P.transition === "whoosh" ? "swipe" : "whoosh") : (P.transition as SfxKind);
        ev.push({ atMs: t * 1000, kind, gain: P.transitionGain * 0.7, pan: i % 2 ? 0.25 : -0.25 });
      }
      // a sound that fits what the scene says (money → till, comments → notification…), not twice in a row
      const cue = cues[i];
      if (cue && cue !== lastCue && d >= 1.2) ev.push({ atMs: (t + Math.min(0.35, d / 4)) * 1000, kind: cue, gain: 0.9 });
      lastCue = cue;
    }
    t += d;
  });
  if (!spec.endCardOff) ev.push({ atMs: t * 1000 + 120, kind: P.endCard }); // end card lands
  return ev.sort((a, b) => a.atMs - b.atMs);
}

const KINDS = new Set<string>(Object.keys(BASE_GAIN));

/** A scene's own sound-design cues, on the video timeline. A scene that has cues gets no default whoosh. */
export function sceneCues(cues: NonNullable<ReelSpec["scenes"][number]["sfx"]>, start: number, dur: number): SfxEvent[] {
  const ev: SfxEvent[] = [];
  for (const c of cues) {
    if (!c || !KINDS.has(c.kind)) continue;
    const at0 = Number(c.at) || 0;
    const at = Math.max(0, Math.min(dur, at0 < 0 ? dur + at0 : at0));
    const gain = c.gain == null ? undefined : Math.max(0, Math.min(2, Number(c.gain) || 0));
    const pan = c.pan == null ? undefined : Number(c.pan) || 0;
    const len = Number(c.len) > 0 ? Number(c.len) : undefined;
    if (c.kind === "heartbeat") {
      const beats = len ? Math.max(1, Math.min(60, Math.floor(len / 0.95))) : 1;
      for (let k = 0; k < beats; k++) ev.push({ atMs: (start + at + k * 0.95) * 1000, kind: "heartbeat", gain, pan });
    } else if (c.kind === "drone" || c.kind === "wind") {
      ev.push({ atMs: (start + at) * 1000, kind: c.kind, gain, pan, lenMs: (len ?? Math.max(0.8, dur - at)) * 1000 });
    } else if (c.kind === "riser") {
      ev.push({ atMs: (start + at) * 1000, kind: "riser", gain, pan, lenMs: (len ?? Math.min(1.4, Math.max(0.3, at))) * 1000 });
    } else ev.push({ atMs: (start + at) * 1000, kind: c.kind, gain, pan });
  }
  return ev;
}

export function renderSfx(events: SfxEvent[], durationSec: number, pack?: number, samples: SfxSamples = {}): { L: Float32Array; R: Float32Array } {
  const P = sfxPack(pack);
  const N = Math.max(1, Math.round(durationSec * SR));
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  events.forEach((e, k) => {
    const rec = samples[e.kind];
    const { buf, anchor } = rec ? fromRecording(e.kind, rec, e.lenMs) : synth(e.kind, k * 7919 + 13 + Math.max(0, Math.floor(Number(pack) || 0)) * 104729, e.lenMs, P);
    const g = (rec ? (SAMPLE_GAIN[e.kind] ?? 0.3) : BASE_GAIN[e.kind]) * (e.gain ?? 1);
    const pan = Math.max(-1, Math.min(1, e.pan ?? 0));
    const gl = g * Math.sqrt((1 - pan) / 2) * Math.SQRT2;
    const gr = g * Math.sqrt((1 + pan) / 2) * Math.SQRT2;
    const start = Math.round((e.atMs / 1000) * SR) - anchor;
    for (let i = 0; i < buf.length; i++) {
      const j = start + i;
      if (j < 0 || j >= N) continue;
      L[j] += buf[i] * gl;
      R[j] += buf[i] * gr;
    }
  });
  for (let i = 0; i < N; i++) {
    L[i] = Math.tanh(L[i]);
    R[i] = Math.tanh(R[i]);
  }
  return { L, R };
}

/** A recording placed like a synthesized voice: risers end on their time, whooshes peak on it, typing runs lenMs. */
function fromRecording(kind: SfxKind, rec: Float32Array, lenMs?: number): { buf: Float32Array; anchor: number } {
  let buf = rec;
  if ((kind === "typing" || kind === "riser") && lenMs) {
    const n = Math.round((SR * lenMs) / 1000);
    if (kind === "typing") {
      buf = new Float32Array(n); // loop the keys for as long as the prompt types
      for (let i = 0; i < n; i++) buf[i] = rec[i % rec.length] * Math.min(1, (n - i) / (SR * 0.05));
    } else if (n < rec.length) buf = rec.slice(rec.length - n);
  }
  if (kind === "riser") return { buf, anchor: buf.length };
  if (kind === "whoosh" || kind === "swipe") {
    let peak = 0;
    let at = 0;
    for (let i = 0; i < buf.length; i += 64) if (Math.abs(buf[i]) > peak) (peak = Math.abs(buf[i])), (at = i);
    return { buf, anchor: at };
  }
  return { buf, anchor: 0 };
}

/** Write the sound-effects bed for a reel, with real recordings where the render machine has them. Returns false when the reel has none. */
/** HyperFrames template reels: only the cues the scenes ask for (scene.sfx), on the scenes' own timeline. No default whooshes. */
export function htmlSceneSfxEvents(scenes: { durationSec: number; sfx?: ReelSpec["scenes"][number]["sfx"] }[]): SfxEvent[] {
  const ev: SfxEvent[] = [];
  let t = 0;
  for (const sc of scenes) {
    const d = Math.max(0.5, Number(sc.durationSec) || 3);
    if (Array.isArray(sc.sfx) && sc.sfx.length) ev.push(...sceneCues(sc.sfx, t, d));
    t += d;
  }
  return ev.sort((a, b) => a.atMs - b.atMs);
}

export async function writeEventsWav(events: SfxEvent[], durationSec: number, file: string, pack?: number): Promise<boolean> {
  if (!events.length) return false;
  const { samplesFor } = await import("./sfx-library.ts");
  const samples = await samplesFor(events.map((e) => e.kind), Math.max(0, Math.floor(Number(pack) || 0)), {}).catch(() => ({}));
  const { L, R } = renderSfx(events, durationSec, pack, samples);
  fs.writeFileSync(file, encodeWavStereo(L, R));
  return true;
}

export async function writeSfxWav(spec: ReelSpec, durationSec: number, file: string): Promise<boolean> {
  const events = sfxEventsFor(spec);
  if (!events.length) return false;
  let samples: SfxSamples = {};
  if ((spec as any).sfxReal !== false) {
    const { samplesFor } = await import("./sfx-library.ts");
    samples = await samplesFor(events.map((e) => e.kind), Math.max(0, Math.floor(Number(spec.sfxPack) || 0)), (spec as any).sfxFiles ?? {}).catch(() => ({}));
  }
  const { L, R } = renderSfx(events, durationSec, spec.sfxPack, samples);
  fs.writeFileSync(file, encodeWavStereo(L, R));
  return true;
}
