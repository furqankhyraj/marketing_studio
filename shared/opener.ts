// Hook openers: a short scene played before scene 1 of a reel. Shared by the renderer (visuals) and the
// server (sound effects, voice offset) so both agree on the timing.
import type { ReelOpener } from "./types.ts";

export interface OpenerTimeline {
  /** total opener length in seconds (scene 1 starts here) */
  dur: number;
  /** countdown: the reveal text starts. spill: the paint lands. fakeout: the feed scrolls away.
   *  beads: the last bead lands. loading: the bar reaches 99% and stalls */
  textAt: number;
  /** countdown: the hit. spill: the pool has filled the headline. fakeout: the reel snaps back.
   *  beads: the last bead lands. loading: the missing piece drops in and the bar completes */
  impactAt: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const r2 = (n: number) => Math.round(n * 100) / 100;

export function openerTimeline(o: ReelOpener | undefined): OpenerTimeline | undefined {
  if (!o) return undefined;
  const d = Number(o.durationSec) || 0;
  switch (o.kind) {
    case "countdown": {
      const dur = clamp(d || 7, 4.5, 12);
      return { dur, textAt: r2(dur - 2.7), impactAt: r2(dur - 0.35) };
    }
    case "spill": {
      const dur = clamp(d || 4.5, 3, 8);
      return { dur, textAt: r2(dur * 0.5), impactAt: r2(dur * 0.72) };
    }
    case "fakeout": {
      const dur = clamp(d || 4.2, 3, 7);
      return { dur, textAt: r2(dur * 0.24), impactAt: r2(dur * 0.5) };
    }
    case "beads": {
      const dur = clamp(d || 6.5, 4.5, 10);
      return { dur, textAt: r2(dur - 1.7), impactAt: r2(dur - 1.7) };
    }
    case "loading": {
      const dur = clamp(d || 6, 4.5, 10);
      return { dur, textAt: r2(dur * 0.3), impactAt: r2(dur - 1.9) };
    }
    case "light": {
      const dur = clamp(d || 3, 2.5, 5);
      return { dur, textAt: r2(dur * 0.42), impactAt: r2(dur * 0.72) };
    }
    case "ink": {
      const dur = clamp(d || 3.6, 3, 6);
      return { dur, textAt: r2(dur * 0.5), impactAt: r2(dur * 0.72) };
    }
    case "message": {
      const dur = clamp(d || 3.2, 2.5, 5);
      return { dur, textAt: r2(0.35), impactAt: r2(dur - 0.6) };
    }
    case "prompt": {
      const dur = clamp(d || 3.2, 2.5, 5);
      return { dur, textAt: r2(dur * 0.45), impactAt: r2(dur * 0.55) };
    }
    case "beforeafter": {
      const dur = clamp(d || 3, 2.5, 5);
      return { dur, textAt: r2(dur * 0.3), impactAt: r2(dur * 0.72) };
    }
    case "realai": {
      const dur = clamp(d || 3.4, 2.5, 5);
      return { dur, textAt: r2(0.3), impactAt: r2(dur * 0.68) };
    }
    case "comment": {
      const dur = clamp(d || 3, 2.5, 5);
      return { dur, textAt: r2(0.3), impactAt: r2(dur * 0.62) };
    }
    case "quiz": {
      const dur = clamp(d || 4.6, 3.5, 7);
      return { dur, textAt: r2(0.7), impactAt: r2(dur * 0.66) };
    }
    case "search": {
      const dur = clamp(d || 4.6, 3.5, 7);
      return { dur, textAt: r2(dur * 0.38), impactAt: r2(dur * 0.68) };
    }
    default:
      return undefined;
  }
}

export const openerSeconds = (o: ReelOpener | undefined): number => openerTimeline(o)?.dur ?? 0;

/** Counter shown by the countdown opener ("frames to impact"): 204 at t=0, 0 at the hit. */
export function countdownValue(t: number, impactAt: number): number {
  const u = clamp(t / Math.max(0.1, impactAt), 0, 1);
  return u >= 1 ? 0 : Math.max(1, Math.ceil(204 * Math.pow(1 - u, 2.2)));
}

// ---------------------------------------------------------------- beads
export interface BeadMove {
  start: number;
  end: number;
  /** the last bead stops halfway and waits (the viewer waits with it) */
  pauseFrom?: number;
  pauseTo?: number;
}
export interface BeadPlan {
  from: number; // count shown before the first bead moves
  to: number;   // the count the viewer is waiting for
  moves: BeadMove[];
}

/** The beads opener: the last few beads of a tasbih slide across one at a time, each slower than the one before. */
export function beadPlan(o: ReelOpener | undefined): BeadPlan {
  const tl = openerTimeline(o);
  const to = clamp(Math.round(Number(o?.count) || 33), 3, 999);
  const n = Math.min(6, to);
  const M = tl?.impactAt ?? 4.8;
  const lead = 0.35;
  const w = [...Array(n)].map((_, k) => (1 + 0.4 * k) * (k === n - 1 ? 1.7 : 1));
  const sum = w.reduce((a, b) => a + b, 0);
  const moves: BeadMove[] = [];
  let t = lead;
  w.forEach((wk, k) => {
    const slot = ((M - lead) * wk) / sum;
    if (k === n - 1) moves.push({ start: r2(t + slot * 0.12), pauseFrom: r2(t + slot * 0.4), pauseTo: r2(t + slot * 0.82), end: r2(M) });
    else moves.push({ start: r2(t + slot - Math.min(0.5, slot * 0.62)), end: r2(t + slot) });
    t += slot;
  });
  return { from: to - n, to, moves };
}

const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
/** How many beads have landed at time t, and how far the bead in motion has travelled (0..1, eased). */
export function beadState(plan: BeadPlan, t: number): { done: number; p: number; sinceLanding: number } {
  let done = 0;
  let p = 0;
  let last = -10;
  for (const m of plan.moves) {
    if (t >= m.end) {
      done++;
      last = m.end;
      continue;
    }
    if (t > m.start) {
      if (m.pauseFrom !== undefined && m.pauseTo !== undefined) {
        if (t < m.pauseFrom) p = 0.55 * easeInOut((t - m.start) / (m.pauseFrom - m.start));
        else if (t < m.pauseTo) p = 0.55 + 0.03 * Math.sin((t - m.pauseFrom) * 9); // it trembles while it waits
        else p = 0.55 + 0.45 * easeInOut((t - m.pauseTo) / (m.end - m.pauseTo));
      } else p = easeInOut((t - m.start) / (m.end - m.start));
    }
    break;
  }
  return { done, p: clamp(p, 0, 1), sinceLanding: t - last };
}

// ---------------------------------------------------------------- loading
/** Percent shown by the loading opener: runs to 99, stalls, completes when the missing piece lands. */
export function loadingPercent(t: number, tl: OpenerTimeline): number {
  if (t >= tl.impactAt) return 100;
  if (t >= tl.textAt) return 99;
  return Math.min(99, Math.floor(99 * (1 - Math.pow(1 - t / tl.textAt, 2.4))));
}
