import type { ReelSpec } from "../../../../shared/types.ts";
import { openerSeconds } from "../../../../shared/opener.ts";

/** Frames taken by the hook opener before scene 1 (0 = none). */
export const openerFrames = (spec: ReelSpec, fps: number): number => Math.round(openerSeconds(spec.opener) * fps);

export const DEFAULT_FPS = 30;

export function sceneFrames(spec: ReelSpec, fps: number): number[] {
  return (spec.scenes ?? []).map((s) => Math.max(Math.round(0.5 * fps), Math.round((Number(s.durationSec) || 3) * fps)));
}

/** End card length: 3s with a CTA, 2s brand outro otherwise. */
export function ctaFrames(spec: ReelSpec, fps: number): number {
  if (spec.endCardOff) return 0; // a long video's chapter: only the last one ends on the card
  return Math.round((spec.cta && (spec.cta.text || spec.cta.keyword) ? 3 : 2) * fps);
}

export function totalFrames(spec: ReelSpec, fps: number): number {
  const open = openerFrames(spec, fps);
  const total = open + sceneFrames(spec, fps).reduce((a, b) => a + b, 0) + ctaFrames(spec, fps);
  // if real caption timings / voiceover extend past the scenes, keep the video long enough
  const capEnd = spec.captions?.length ? open + Math.ceil((Math.max(...spec.captions.map((c) => c.endMs || 0)) / 1000) * fps) : 0;
  return Math.max(fps, total, capEnd);
}
