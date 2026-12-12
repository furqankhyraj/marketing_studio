// noor — night atmosphere for dhikr, dua and reminders (the look of calm Islamic Shorts): rain falling on a dark
// sky, stars over a still sea, or a warm lamp glow in a dark room. The text sits in the middle, one line at a time:
// Arabic / Urdu big in Naskh / Lateef, the translation or transliteration under it, and an optional "6 / 10"
// repetition counter. A brand photo or video, when the scene has one, becomes the background under a dark veil.
import React from "react";
import { AbsoluteFill, interpolate, random, useCurrentFrame, useVideoConfig } from "remotion";
import type { StyleDef, SceneProps } from "./types.ts";
import { STYLE_META } from "./meta.ts";
import { MediaFill } from "../components/Media.tsx";
import { FadeUp, WordReveal } from "../components/Kinetic.tsx";
import { FONTS } from "../lib/fonts.ts";
import { fitText, isUrdu, scriptLang, urduStyle } from "../lib/text.ts";
import { useLayout } from "../lib/layout.ts";
import { rgba, type Palette } from "../lib/color.ts";

const GOLD = "#E8CF8E";
const IVORY = "#F4EEDF";
type Mood = "rain" | "sea" | "lamp";
const MOODS: Mood[] = ["rain", "sea", "lamp"];

/** Rain streaks falling at a slant; deterministic per seed. */
const Rain: React.FC<{ W: number; H: number; seed: string; n?: number }> = ({ W, H, seed, n = 90 }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {Array.from({ length: n }, (_, i) => {
        const x0 = random(`${seed}x${i}`) * (W + 300) - 150;
        const speed = 38 + random(`${seed}s${i}`) * 30;
        const len = 40 + random(`${seed}l${i}`) * 70;
        const y = ((random(`${seed}y${i}`) * (H + 400) + frame * speed) % (H + 400)) - 200;
        const x = x0 - (y / H) * 160;
        return <div key={i} style={{ position: "absolute", left: x, top: y, width: 2, height: len, background: `linear-gradient(${rgba(IVORY, 0)}, ${rgba(IVORY, 0.35 + random(`${seed}a${i}`) * 0.3)})`, transform: "rotate(9deg)" }} />;
      })}
    </AbsoluteFill>
  );
};

/** Twinkling stars in the upper part of the frame. */
const Stars: React.FC<{ W: number; H: number; seed: string; n?: number; maxY?: number }> = ({ W, H, seed, n = 110, maxY = 0.6 }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {Array.from({ length: n }, (_, i) => {
        const s = 1.5 + random(`${seed}r${i}`) * 3;
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(frame / (12 + random(`${seed}t${i}`) * 30) + i));
        return <div key={i} style={{ position: "absolute", left: random(`${seed}x${i}`) * W, top: random(`${seed}y${i}`) * H * maxY, width: s, height: s, borderRadius: s, background: IVORY, opacity: tw, boxShadow: `0 0 ${s * 3}px ${rgba(IVORY, 0.8)}` }} />;
      })}
    </AbsoluteFill>
  );
};

/** Dust motes floating up through lamp light. */
const Motes: React.FC<{ W: number; H: number; seed: string }> = ({ W, H, seed }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {Array.from({ length: 40 }, (_, i) => {
        const y = (H - ((random(`${seed}y${i}`) * H + frame * (0.6 + random(`${seed}v${i}`))) % H)) | 0;
        const x = random(`${seed}x${i}`) * W + Math.sin(frame / 40 + i) * 18;
        const s = 2 + random(`${seed}s${i}`) * 4;
        return <div key={i} style={{ position: "absolute", left: x, top: y, width: s, height: s, borderRadius: s, background: "#FFD9A0", opacity: 0.25 + random(`${seed}o${i}`) * 0.4, filter: "blur(1px)" }} />;
      })}
    </AbsoluteFill>
  );
};

export const NoorBackground: React.FC<{ mood: Mood; W: number; H: number; seed: string }> = ({ mood, W, H, seed }) => {
  const frame = useCurrentFrame();
  if (mood === "lamp") {
    const flick = 0.92 + 0.08 * Math.sin(frame / 5) * Math.sin(frame / 13 + 1);
    return (
      <AbsoluteFill style={{ background: "#0B0705" }}>
        <AbsoluteFill style={{ background: `radial-gradient(circle at 70% 78%, rgba(255,170,80,${0.55 * flick}) 0%, rgba(160,80,30,${0.28 * flick}) 22%, rgba(20,10,6,0) 55%)` }} />
        <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 40%, rgba(60,35,20,0.35) 0%, rgba(0,0,0,0) 60%)" }} />
        <Motes W={W} H={H} seed={seed} />
      </AbsoluteFill>
    );
  }
  if (mood === "sea") {
    const horizon = H * 0.68;
    return (
      <AbsoluteFill style={{ background: "linear-gradient(#050B1E 0%, #0C1C3D 55%, #12274D 68%, #050A18 100%)" }}>
        <Stars W={W} H={H} seed={seed} maxY={0.62} />
        <div style={{ position: "absolute", left: W * 0.62, top: H * 0.16, width: 120, height: 120, borderRadius: 120, background: "#F6EFD8", boxShadow: "0 0 90px 30px rgba(246,239,216,0.35)" }} />
        {Array.from({ length: 14 }, (_, i) => (
          <div key={i} style={{ position: "absolute", left: 0, right: 0, top: horizon + i * 26 + Math.sin(frame / 18 + i) * 4, height: 2, background: `linear-gradient(90deg, transparent, ${rgba("#F6EFD8", 0.22 - i * 0.012)} ${55 + Math.sin(frame / 30 + i) * 8}%, transparent)` }} />
        ))}
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ background: "linear-gradient(#060914 0%, #0D1428 60%, #111A30 100%)" }}>
      <Stars W={W} H={H} seed={seed} n={50} maxY={0.4} />
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 0%, rgba(120,140,190,0.25) 0%, transparent 60%)" }} />
      <Rain W={W} H={H} seed={seed} />
      {/* lightning-free distant glow pulse, very soft */}
      <AbsoluteFill style={{ background: "rgba(180,200,255,1)", opacity: Math.max(0, Math.sin(frame / 70) - 0.96) * 2 }} />
    </AbsoluteFill>
  );
};

/** Which atmosphere a scene gets: all scenes of a reel share one (rotating per reel by brand name + first headline). */
export const noorMood = (seed: string): Mood => MOODS[Math.floor(random(seed) * MOODS.length)];

/** A thin golden mihrab arch around the hook card (the "title card" of Persian/Urdu ayat reels). */
const ArchFrame: React.FC<{ W: number; H: number }> = ({ W, H }) => {
  const frame = useCurrentFrame();
  const draw = interpolate(frame, [0, 28], [0, 1], { extrapolateRight: "clamp" });
  const x0 = W * 0.1, x1 = W * 0.9, top = H * 0.2, bottom = H * 0.8, mid = W / 2, shoulder = top + (x1 - x0) * 0.42;
  const d = `M ${x0} ${bottom} L ${x0} ${shoulder} Q ${x0} ${top + 40} ${mid} ${top} Q ${x1} ${top + 40} ${x1} ${shoulder} L ${x1} ${bottom}`;
  const len = 2 * (bottom - shoulder) + 2 * Math.hypot(mid - x0, shoulder - top) * 1.1;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg width={W} height={H}>
        <defs>
          <linearGradient id="arch" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={GOLD} stopOpacity="0.95" />
            <stop offset="1" stopColor={GOLD} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={d} fill="none" stroke="url(#arch)" strokeWidth={3} strokeDasharray={len} strokeDashoffset={len * (1 - draw)} style={{ filter: "drop-shadow(0 0 10px rgba(232,207,142,0.6))" }} />
      </svg>
    </AbsoluteFill>
  );
};

const NoorScene: React.FC<SceneProps> = ({ scene, index, total, brand, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H } = useVideoConfig();
  const L = useLayout();
  const mood = noorMood(`${brand.name}`);
  const main = scene.headline ?? "";
  const ar = isUrdu(main);
  // Studio's font rule (owner, Dec 2026): every Arabic-script line, Urdu and Arabic alike, is set in Lateef
  const arabic = ar && scriptLang(main) === "ar";
  const textFont = ar ? FONTS.urdu : FONTS.display;
  const size = fitText(main, { maxW: L.innerW, maxH: ar ? 640 : 520, max: arabic ? 150 : ar ? 116 : 104, min: 46, charW: ar ? 0.42 : 0.5, lineH: ar ? 1.6 : 1.2 });
  const breathe = 1 + Math.sin(frame / 45) * 0.01;
  const glow = interpolate(frame, [0, 20], [0, 1], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ background: "#05070F", overflow: "hidden" }}>
      {scene.media ? (
        <>
          <MediaFill media={scene.media} dur={dur} kenBurns={index % 2 ? "out" : "in"} strength={0.08} filter="saturate(0.8) brightness(0.75)" />
          <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 50%, rgba(5,7,15,0.35) 0%, rgba(5,7,15,0.8) 80%)" }} />
          {mood === "rain" ? <Rain W={W} H={H} seed={`m${index}`} n={60} /> : null}
        </>
      ) : (
        <NoorBackground mood={mood} W={W} H={H} seed={`${brand.name}${index}`} />
      )}
      {index === 0 && total > 1 ? <ArchFrame W={W} H={H} /> : null}
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: `${L.safeTop}px ${L.side}px ${L.isReel ? L.safeBottom - 200 : 120}px`, transform: `scale(${breathe})` }}>
        <WordReveal
          text={main}
          kind="blur"
          delay={4}
          stagger={4}
          style={{
            fontFamily: textFont,
            fontSize: size,
            lineHeight: ar ? 1.6 : 1.2,
            color: ar ? GOLD : IVORY,
            textShadow: `0 0 ${30 * glow}px rgba(232,207,142,${ar ? 0.55 : 0.25}), 0 4px 24px rgba(0,0,0,0.8)`,
            ...(ar ? { ...urduStyle(main, 1.6), ...(arabic ? { lineHeight: 1.7 } : {}) } : {}),
            textWrap: "balance",
          }}
        />
        {scene.subtext ? (
          <FadeUp delay={14}>
            <div style={{ marginTop: index === 0 ? 28 : 34, fontFamily: isUrdu(scene.subtext) ? FONTS.urdu : FONTS.sans, fontSize: isUrdu(scene.subtext) ? (index === 0 ? 44 : 52) : 38, lineHeight: 1.45, color: rgba(IVORY, 0.85), textAlign: "center", textShadow: "0 2px 16px rgba(0,0,0,0.9)", textWrap: "balance", ...urduStyle(scene.subtext, 1.7) }}>
              {index === 0 ? <div style={{ width: 220, height: 2, margin: "0 auto 22px", background: `linear-gradient(90deg, transparent, ${GOLD}, transparent)` }} /> : null}
              {/* a line break splits the subtext; the last line is the key line, in gold. A citation ("— آلِ عمران ۳:۱۷۳") stays on one line */}
              {scene.subtext.split("\n").map((ln, k, all) => (
                <div key={k} style={k > 0 && k === all.length - 1 ? { color: GOLD, marginTop: 10 } : undefined}>
                  {ln.replace(/(—|-)\s*([^—-]{1,24})$/u, (_m, d, c) => `${d}\u00a0${c.trim().replace(/\s+/g, "\u00a0")}`)}
                </div>
              ))}
            </div>
          </FadeUp>
        ) : null}
        {scene.counter ? (
          <FadeUp delay={8}>
            <div style={{ marginTop: 40, display: "flex", alignItems: "center", gap: 18, fontFamily: FONTS.display, color: GOLD, fontSize: 56, letterSpacing: 4 }}>
              <span style={{ width: 70, height: 1, background: rgba(GOLD, 0.6) }} />
              {scene.counter}
              <span style={{ width: 70, height: 1, background: rgba(GOLD, 0.6) }} />
            </div>
          </FadeUp>
        ) : null}
      </AbsoluteFill>
      {/* soft vignette */}
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(0,0,0,0.55) 100%)", pointerEvents: "none" }} />
      {total > 1 && index === 0 ? null : null}
    </AbsoluteFill>
  );
};

export const noor: StyleDef = {
  meta: STYLE_META["noor"],
  Scene: NoorScene,
  transition: "fade",
  transitionFrames: 14,
  darkChrome: () => true,
  cta: (_pal: Palette) => ({
    background: "#05070F",
    fg: IVORY,
    keywordBg: GOLD,
    keywordFg: "#1A140A",
    headingFont: FONTS.display,
    bodyFont: FONTS.sans,
    radius: 14,
    Decor: () => {
      const { width: W, height: H } = useVideoConfig();
      return <NoorBackground mood="sea" W={W} H={H} seed="cta" />;
    },
  }),
};
