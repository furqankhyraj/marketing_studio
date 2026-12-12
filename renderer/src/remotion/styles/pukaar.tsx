// pukaar — the "calling out" reel: black-and-white night footage of one person, a raw emotional voice, and only a few
// words on screen at a time in glowing blue captions in the lower third ("آقا جان… سن رہے ہیں؟!"). Fast cuts and
// repetition carry the emotion. Without footage it falls back to a dark street at night with soft bokeh lights.
import React from "react";
import { AbsoluteFill, interpolate, random, useCurrentFrame, useVideoConfig } from "remotion";
import type { StyleDef, SceneProps } from "./types.ts";
import { STYLE_META } from "./meta.ts";
import { MediaFill } from "../components/Media.tsx";
import { FONTS } from "../lib/fonts.ts";
import { fitText, isRecitation, isUrdu, urduStyle } from "../lib/text.ts";
import { useLayout } from "../lib/layout.ts";
import type { Palette } from "../lib/color.ts";

const BLUE = "#8EC5FF";
const GLOW = "rgba(64,150,255,0.85)";

/** Out-of-focus street lights drifting slowly over a dark ground: the fallback when a scene has no footage. */
const NightStreet: React.FC<{ W: number; H: number; seed: string }> = ({ W, H, seed }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 30%, #2a2a2a 0%, #0b0b0b 60%, #000 100%)" }}>
      {Array.from({ length: 22 }, (_, i) => {
        const r = 30 + random(`${seed}r${i}`) * 90;
        const x = random(`${seed}x${i}`) * W + Math.sin((frame + i * 40) / 90) * 12;
        const y = H * 0.12 + random(`${seed}y${i}`) * H * 0.4;
        const a = 0.08 + random(`${seed}a${i}`) * 0.18;
        return <div key={i} style={{ position: "absolute", left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: "50%", background: `radial-gradient(circle, rgba(255,255,255,${a}) 0%, transparent 70%)` }} />;
      })}
    </AbsoluteFill>
  );
};

const PukaarScene: React.FC<SceneProps> = ({ scene, index, brand, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H } = useVideoConfig();
  const L = useLayout();
  const main = scene.headline ?? "";
  const ur = isUrdu(main);
  const size = fitText(main, { maxW: L.innerW, maxH: 380, max: ur ? 132 : 96, min: 56, charW: ur ? 0.42 : 0.52, lineH: ur ? 1.5 : 1.2 });
  const inA = interpolate(frame, [0, 6], [0, 1], { extrapolateRight: "clamp" });
  const outA = interpolate(frame, [dur - 5, dur], [1, 0], { extrapolateLeft: "clamp" });
  const flicker = 0.85 + random(`f${index}${Math.floor(frame / 3)}`) * 0.15; // a faint neon flicker
  return (
    <AbsoluteFill style={{ background: "#000", overflow: "hidden" }}>
      {scene.media ? (
        <MediaFill media={scene.media} dur={dur} kenBurns={index % 2 ? "out" : "in"} strength={0.05} filter="grayscale(1) contrast(1.15) brightness(0.8)" />
      ) : (
        <NightStreet W={W} H={H} seed={`${brand.name}${index}`} />
      )}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.15) 0%, transparent 35%, rgba(0,0,0,0.45) 100%)" }} />
      <AbsoluteFill style={{ justifyContent: "flex-start", alignItems: "center", paddingTop: H * 0.6, paddingLeft: L.side, paddingRight: L.side }}>
        <div
          style={{
            fontFamily: ur ? (isRecitation(main) ? FONTS.arabic : FONTS.urdu) : FONTS.display,
            fontSize: size,
            lineHeight: ur ? 1.5 : 1.2,
            color: BLUE,
            textAlign: "center",
            opacity: inA * outA * flicker,
            transform: `translateY(${(1 - inA) * 18}px)`,
            textShadow: `0 0 10px ${GLOW}, 0 0 28px ${GLOW}, 0 3px 10px rgba(0,0,0,0.9)`,
            textWrap: "balance",
            ...(ur ? urduStyle(main, 1.5) : {}),
          }}
        >
          {main}
        </div>
        {scene.subtext ? (
          <div style={{ marginTop: 14, fontFamily: isUrdu(scene.subtext) ? FONTS.urdu : FONTS.sans, fontSize: isUrdu(scene.subtext) ? 54 : 36, color: BLUE, opacity: 0.85 * inA * outA, textAlign: "center", textShadow: `0 0 10px ${GLOW}, 0 2px 8px rgba(0,0,0,0.9)`, ...urduStyle(scene.subtext, 1.5) }}>
            {scene.subtext}
          </div>
        ) : null}
      </AbsoluteFill>
      <AbsoluteFill style={{ background: "radial-gradient(ellipse at 50% 45%, transparent 50%, rgba(0,0,0,0.6) 100%)", pointerEvents: "none" }} />
    </AbsoluteFill>
  );
};

export const pukaar: StyleDef = {
  meta: STYLE_META["pukaar"],
  Scene: PukaarScene,
  transition: "cut",
  darkChrome: () => true,
  cta: (_pal: Palette) => ({
    background: "#000",
    fg: "#F2F2F2",
    keywordBg: BLUE,
    keywordFg: "#04121F",
    headingFont: FONTS.display,
    bodyFont: FONTS.sans,
    radius: 12,
    Decor: () => {
      const { width: W, height: H } = useVideoConfig();
      return <NightStreet W={W} H={H} seed="cta" />;
    },
  }),
};
