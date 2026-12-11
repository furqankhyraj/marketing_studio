import React from "react";
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { TempoContext } from "./Kinetic.tsx";

/**
 * Retention effects used by short-form editors: the hook lands at once with a zoom punch and a flash
 * frame, every cut gets a quick punch-in, and a progress bar shows how little is left.
 */

/** Scene 1: the headline is on screen within a few frames, the picture punches in from 118% and a flash frame hits. */
export const HookPunch: React.FC<{ children: React.ReactNode; accent: string; enabled: boolean }> = ({ children, accent, enabled }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!enabled) return <>{children}</>;
  const s = spring({ frame, fps, config: { damping: 14, mass: 0.6, stiffness: 180 } });
  const scale = interpolate(s, [0, 1], [1.18, 1]);
  // a second, smaller punch at ~0.9 s keeps the hook moving while it is read
  const p2 = spring({ frame: frame - Math.round(fps * 0.9), fps, config: { damping: 12, mass: 0.5 } });
  const bump = 1 + Math.sin(Math.min(1, p2) * Math.PI) * 0.035;
  const flash = interpolate(frame, [0, 1, 5], [0.85, 0.6, 0], { extrapolateRight: "clamp" });
  return (
    <TempoContext.Provider value={0.15}>
      <AbsoluteFill style={{ transform: `scale(${scale * bump})` }}>{children}</AbsoluteFill>
      <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 45%, #ffffff 0%, ${accent} 70%)`, opacity: flash, pointerEvents: "none" }} />
    </TempoContext.Provider>
  );
};

/** Every later cut: a quick 7% punch-in that settles in ~6 frames (a jump-cut feel). */
export const PunchZoom: React.FC<{ children: React.ReactNode; enabled: boolean; at?: number }> = ({ children, enabled, at = 0 }) => {
  const frame = useCurrentFrame();
  if (!enabled) return <>{children}</>;
  const z = interpolate(frame - at, [0, 7], [1.07, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  return <AbsoluteFill style={{ transform: `scale(${z})` }}>{children}</AbsoluteFill>;
};

/** Thin bar across the top that fills from `from` to `to` (frames of the whole reel). */
export const ProgressBar: React.FC<{ from: number; to: number; color: string }> = ({ from, to, color }) => {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [from, to], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  if (frame < from || frame > to + 2) return null;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 12, background: "rgba(0,0,0,0.28)" }} />
      <div style={{ position: "absolute", top: 0, left: 0, height: 12, width: `${t * 100}%`, background: color, boxShadow: `0 0 18px ${color}` }} />
    </AbsoluteFill>
  );
};

/** Tempo for every scene after the hook: fast pacing lands text sooner. */
export const PacingTempo: React.FC<{ fast: boolean; children: React.ReactNode }> = ({ fast, children }) =>
  fast ? <TempoContext.Provider value={0.6}>{children}</TempoContext.Provider> : <>{children}</>;
