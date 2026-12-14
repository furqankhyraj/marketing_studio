/**
 * How a video clip fills a scene of `dur` frames without ever freezing: slow it down (not below 0.3x); if even that
 * is too short, play it at 0.4x and repeat it, each pass crossfading over the last.
 */
export function loopPlan(clipSec: number | undefined, dur: number, fps: number): { rate: number; segments: number; segFrames: number; xfade: number } {
  const sceneSec = Math.max(0.1, dur / fps);
  if (!clipSec || clipSec <= 0) return { rate: 1, segments: 1, segFrames: dur, xfade: 0 };
  const rate = Math.min(1, clipSec / sceneSec);
  if (rate >= 0.3) return { rate, segments: 1, segFrames: dur, xfade: 0 };
  const loopRate = 0.4;
  const segFrames = Math.max(2, Math.floor((clipSec / loopRate) * fps) - 2); // stop just before the clip's last frame
  const xfade = Math.min(Math.round(fps * 0.8), Math.floor(segFrames / 3));
  const segments = Math.max(1, Math.ceil((dur - xfade) / (segFrames - xfade)));
  return { rate: loopRate, segments, segFrames, xfade };
}
