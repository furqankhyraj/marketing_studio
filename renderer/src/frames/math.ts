// Frame math for the studio's own frame runtime: interpolate, spring, Easing and seeded random.
// Written from scratch for Social MCP Studio (MIT), with no Remotion code. The API shape matches what the
// compositions in renderer/src/remotion already call, so they run unchanged on HyperFrames.

export type Extrapolate = "extend" | "clamp" | "wrap" | "identity";
export interface InterpolateOptions {
  extrapolateLeft?: Extrapolate;
  extrapolateRight?: Extrapolate;
  easing?: (t: number) => number;
}

/** Piecewise-linear map from inputRange to outputRange (both ascending in input, same length >= 2). */
export function interpolate(input: number, inputRange: readonly number[], outputRange: readonly number[], opts: InterpolateOptions = {}): number {
  if (inputRange.length !== outputRange.length || inputRange.length < 2) throw new Error("interpolate: inputRange and outputRange need the same length (>= 2)");
  const easing = opts.easing ?? ((t: number) => t);
  const first = inputRange[0];
  const last = inputRange[inputRange.length - 1];
  let x = input;
  if (x < first) {
    const m = opts.extrapolateLeft ?? "extend";
    if (m === "clamp") return outputRange[0];
    if (m === "identity") return x;
    if (m === "wrap") x = first + ((((x - first) % (last - first)) + (last - first)) % (last - first));
  } else if (x > last) {
    const m = opts.extrapolateRight ?? "extend";
    if (m === "clamp") return outputRange[outputRange.length - 1];
    if (m === "identity") return x;
    if (m === "wrap") x = first + ((x - first) % (last - first));
  }
  // segment: the last i with inputRange[i] <= x (ends clamp to the outer segments so "extend" extrapolates)
  let i = 0;
  while (i < inputRange.length - 2 && x > inputRange[i + 1]) i++;
  const a = inputRange[i];
  const b = inputRange[i + 1];
  const t = b === a ? 0 : (x - a) / (b - a);
  const inside = t >= 0 && t <= 1;
  const e = inside ? easing(t) : t; // easing applies inside the range; extension stays linear
  return outputRange[i] + (outputRange[i + 1] - outputRange[i]) * e;
}

// ---------------------------------------------------------------- spring
export interface SpringConfig {
  mass?: number;
  damping?: number;
  stiffness?: number;
  overshootClamping?: boolean;
}
export interface SpringArgs {
  frame: number;
  fps: number;
  config?: SpringConfig;
  from?: number;
  to?: number;
  durationInFrames?: number;
  durationRestThreshold?: number;
  delay?: number;
  reverse?: boolean;
}

/**
 * Normalised spring progress (0 → 1) at time t seconds.
 * Under-damped (zeta < 1): the analytic damped oscillator. At or above critical damping the curve is the
 * critically damped one: no overshoot, about 0.74 s for the defaults. That matches the one published
 * reference point (a damping-200 spring at 30 fps settles to within 0.5% in 23 frames), where a strictly
 * over-damped model would crawl for several seconds.
 */
function springProgress(t: number, c: Required<SpringConfig>): number {
  if (t <= 0) return 0;
  const w0 = Math.sqrt(c.stiffness / c.mass);
  const zeta = c.damping / (2 * Math.sqrt(c.stiffness * c.mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const v = 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
    return c.overshootClamping ? Math.min(1, v) : v;
  }
  return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
}

function fullConfig(c?: SpringConfig): Required<SpringConfig> {
  return { mass: c?.mass ?? 1, damping: c?.damping ?? 10, stiffness: c?.stiffness ?? 100, overshootClamping: c?.overshootClamping ?? false };
}

/** Frames until the spring stays within `threshold` of its target (what "settled" means). */
export function measureSpring(args: { fps: number; config?: SpringConfig; threshold?: number }): number {
  const c = fullConfig(args.config);
  const th = args.threshold ?? 0.005;
  let lastOut = 0;
  for (let f = 0; f < args.fps * 30; f++) if (Math.abs(1 - springProgress(f / args.fps, c)) > th) lastOut = f;
  return lastOut + 1;
}

// Once a spring is within REST of its target it returns exactly the target. Without this, a settled
// under-damped spring keeps micro-overshooting (1.0003…), and styles such as blur((1 - s) * 18px) turn
// into invalid negative values that the browser ignores, leaving the last blurred state on screen.
const REST = 0.001;
const restCache = new Map<string, number>();
function restFrame(fps: number, c: Required<SpringConfig>): number {
  const k = `${fps}|${c.mass}|${c.damping}|${c.stiffness}|${c.overshootClamping}`;
  let f = restCache.get(k);
  if (f === undefined) {
    f = measureSpring({ fps, config: c, threshold: REST });
    restCache.set(k, f);
  }
  return f;
}

export function spring(a: SpringArgs): number {
  const c = fullConfig(a.config);
  const from = a.from ?? 0;
  const to = a.to ?? 1;
  let frame = a.frame;
  // order: stretch to durationInFrames, then reverse, then delay
  if (a.delay) frame -= a.delay;
  let t: number;
  if (a.durationInFrames && a.durationInFrames > 0) {
    const natural = measureSpring({ fps: a.fps, config: c, threshold: a.durationRestThreshold ?? 0.005 });
    const f = a.reverse ? a.durationInFrames - frame : frame;
    t = (f * (natural / a.durationInFrames)) / a.fps;
  } else {
    t = (a.reverse ? measureSpring({ fps: a.fps, config: c }) - frame : frame) / a.fps;
  }
  const p = t * a.fps >= restFrame(a.fps, c) ? 1 : springProgress(t, c);
  return from + (to - from) * p;
}

// ---------------------------------------------------------------- easing
function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x;
      const d = dx(t);
      if (Math.abs(err) < 1e-6 || Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0, hi = 1;
    if (Math.abs(sx(t) - x) > 1e-5) {
      t = x;
      for (let i = 0; i < 40; i++) {
        if (sx(t) < x) lo = t;
        else hi = t;
        t = (lo + hi) / 2;
      }
    }
    return sy(t);
  };
}
type Ease = (t: number) => number;
export const Easing = {
  linear: (t: number) => t,
  ease: cubicBezier(0.42, 0, 1, 1),
  quad: (t: number) => t * t,
  cubic: (t: number) => t * t * t,
  sin: (t: number) => 1 - Math.cos((t * Math.PI) / 2),
  circle: (t: number) => 1 - Math.sqrt(1 - t * t),
  exp: (t: number) => (t === 0 ? 0 : Math.pow(2, 10 * (t - 1))),
  back: (s = 1.70158) => (t: number) => t * t * ((s + 1) * t - s),
  bezier: cubicBezier,
  in: (e: Ease): Ease => e,
  out: (e: Ease): Ease => (t) => 1 - e(1 - t),
  inOut: (e: Ease): Ease => (t) => (t < 0.5 ? e(t * 2) / 2 : 1 - e((1 - t) * 2) / 2),
};

// ---------------------------------------------------------------- random
/** Deterministic 0..1 from a seed (same seed → same value on every frame and every render). */
export function random(seed: string | number | null): number {
  if (seed === null) return Math.random();
  const s = String(seed);
  let h = 2166136261 >>> 0; // FNV-1a
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  // mulberry32 finaliser
  h = (h + 0x6d2b79f5) >>> 0;
  let t = h;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
