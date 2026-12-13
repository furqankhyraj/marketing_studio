// Sound effects for reels: synthesized on this machine (no samples, no licence), placed on the video timeline
// from the spec, and mixed under the voice by masterAudio().
//   whoosh  scene changes            pop    the end card / a landing
//   tick    countdown opener         riser  the second before an impact
//   impact  the hit                  drip   the spill opener starting
import fs from "node:fs";
import type { ReelSpec } from "../../shared/types.ts";
import { beadPlan, openerTimeline } from "../../shared/opener.ts";
import { SR, encodeWavStereo } from "./musicgen.ts";

export type SfxKind = "whoosh" | "pop" | "tick" | "impact" | "riser" | "drip" | "click" | "chime" | "blip";
export interface SfxEvent {
  atMs: number;       // where the sound's key moment sits on the video timeline
  kind: SfxKind;
  gain?: number;      // 0..1 multiplier
  lenMs?: number;     // riser length
  pan?: number;       // -1..1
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
function synth(kind: SfxKind, seed: number, lenMs = 0): { buf: Float32Array; anchor: number } {
  const n = noise(seed + 17);
  if (kind === "whoosh") {
    const len = Math.round(SR * 0.42);
    const buf = new Float32Array(len);
    let lp = 0;
    let hp = 0;
    for (let i = 0; i < len; i++) {
      const u = i / len;
      const env = Math.pow(Math.sin(Math.PI * u), 2.2);
      const cut = 500 + 5200 * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.15)), 2); // sweep up, then down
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
      const f = kind === "pop" ? 240 + 620 * Math.exp(-t * 38) : 380 + 560 * (1 - Math.exp(-t * 30));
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
      buf[i] = (Math.sin(2 * Math.PI * 520 * t) * 0.7 + Math.sin(2 * Math.PI * 1240 * t) * 0.35 + n() * 0.25 * Math.exp(-t * 400)) * Math.exp(-t * 70);
    }
    return { buf, anchor: 0 };
  }
  if (kind === "chime") {
    const len = Math.round(SR * 1.5);
    const buf = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      buf[i] =
        (Math.sin(2 * Math.PI * 784 * t) * 0.5 + Math.sin(2 * Math.PI * 1175 * t) * 0.3 * Math.exp(-t * 2) + Math.sin(2 * Math.PI * 1568 * t) * 0.18 * Math.exp(-t * 4)) *
        Math.exp(-t * 3.2) *
        Math.min(1, i / 60);
    }
    return { buf, anchor: 0 };
  }
  if (kind === "blip") {
    const len = Math.round(SR * 0.045);
    const buf = new Float32Array(len);
    const f = 620 + (seed % 5) * 40;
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
      buf[i] = (Math.sin(2 * Math.PI * 2100 * t) * 0.7 + n() * 0.3) * Math.exp(-t * 140);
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
      ph += (2 * Math.PI * (38 + 90 * Math.exp(-t * 16))) / SR;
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
    ph += (2 * Math.PI * (180 + 1300 * u * u)) / SR;
    const a = 1 - Math.exp((-2 * Math.PI * (700 + 6000 * u * u)) / SR);
    lp += a * (n() - lp);
    buf[i] = (Math.sin(ph) * 0.25 + lp * 0.9) * Math.pow(u, 2.2) * (u > 0.97 ? (1 - u) / 0.03 : 1);
  }
  return { buf, anchor: len };
}

const BASE_GAIN: Record<SfxKind, number> = { whoosh: 0.3, pop: 0.42, tick: 0.2, impact: 0.85, riser: 0.3, drip: 0.34, click: 0.5, chime: 0.4, blip: 0.16 };

/** Where the sounds go, from the (voice-stretched) spec. */
export function sfxEventsFor(spec: ReelSpec): SfxEvent[] {
  if (spec.sfxOff || !Array.isArray(spec.scenes)) return [];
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
    ev.push({ atMs: (tl.textAt + 0.1) * 1000, kind: "pop", gain: 1.1 });
    if (spec.opener.reveal) ev.push({ atMs: (tl.textAt + 1.0) * 1000, kind: "pop", gain: 0.8 });
    ev.push({ atMs: tl.impactAt * 1000, kind: "click", gain: 0.8 });
    ev.push({ atMs: open * 1000, kind: "whoosh", gain: 0.6 });
  } else if (tl && spec.opener?.kind === "prompt") {
    // keys while the prompt types, the Enter click, then the result lands
    for (let t = 0.2; t < tl.textAt - 0.05; t += 0.075) ev.push({ atMs: t * 1000, kind: "tick", gain: 0.5 + ((t * 37) % 1) * 0.3, pan: ((t * 53) % 1) * 0.4 - 0.2 });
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
    ev.push({ atMs: (tl.textAt + 0.08) * 1000, kind: "pop", gain: 1.1 });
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
  spec.scenes.forEach((sc, i) => {
    if (i > 0) ev.push({ atMs: t * 1000, kind: "whoosh", pan: i % 2 ? 0.25 : -0.25 });
    t += Math.max(0.5, Number(sc.durationSec) || 3);
  });
  if (!spec.endCardOff) ev.push({ atMs: t * 1000 + 120, kind: "pop" }); // end card lands
  return ev.sort((a, b) => a.atMs - b.atMs);
}

export function renderSfx(events: SfxEvent[], durationSec: number): { L: Float32Array; R: Float32Array } {
  const N = Math.max(1, Math.round(durationSec * SR));
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  events.forEach((e, k) => {
    const { buf, anchor } = synth(e.kind, k * 7919 + 13, e.lenMs);
    const g = BASE_GAIN[e.kind] * (e.gain ?? 1);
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

/** Write the sound-effects bed for a reel. Returns false when the reel has none. */
export function writeSfxWav(spec: ReelSpec, durationSec: number, file: string): boolean {
  const events = sfxEventsFor(spec);
  if (!events.length) return false;
  const { L, R } = renderSfx(events, durationSec);
  fs.writeFileSync(file, encodeWavStereo(L, R));
  return true;
}
