// film — a cinematic short film for long YouTube videos: full-bleed footage in widescreen bars, film grain, and almost
// no text. The headline is a quiet lower-third line (a place, a date, a short question); the subtext is the source
// line in the bottom bar. A scene without footage is a title card: the headline centred on black. A scene with a
// panel (map / timeline / counter / compare, components/FilmPanels.tsx) shows that code-drawn info shot instead.
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { StyleDef, SceneProps } from "./types.ts";
import { STYLE_META } from "./meta.ts";
import { MediaFill } from "../components/Media.tsx";
import { FilmPanel, isFilmPanel } from "../components/FilmPanels.tsx";
import { EstatePanel, isEstatePanel } from "../components/EstatePanels.tsx";
import { Grain, Vignette } from "../components/Brand.tsx";
import { FONTS } from "../lib/fonts.ts";
import { fitText, isRecitation, isUrdu, urduStyle } from "../lib/text.ts";
import { useLayout } from "../lib/layout.ts";
import type { Palette } from "../lib/color.ts";

const GOLD = "#E8C98A";
const INK = "#F4EEE2";

const fontOf = (t: string) => (isUrdu(t) ? (isRecitation(t) ? FONTS.arabic : FONTS.urdu) : FONTS.serif);

// camera moves for footage: a slow push, pull or drift on every shot, so even a slowed-down clip never looks still
const MOVES = ["in", "pan-left", "out", "pan-right"] as const;

/** A short camera shake (decaying) at each impact / boom cue of the scene: hits land on the picture as well as the sound. */
function shakeAt(cues: SceneProps["scene"]["sfx"], frame: number, fps: number, dur: number): { x: number; y: number; flash: number } {
  let x = 0;
  let y = 0;
  let flash = 0;
  for (const c of cues ?? []) {
    if (c.kind !== "impact" && c.kind !== "boom") continue;
    const at = Math.round(((c.at ?? 0) < 0 ? dur / fps + (c.at ?? 0) : c.at ?? 0) * fps);
    const t = frame - at;
    const len = Math.round(fps * 0.4);
    if (t < 0 || t > len) continue;
    const k = (1 - t / len) * Math.min(1, c.gain ?? 1) * (c.kind === "boom" ? 14 : 9);
    x += Math.sin(t * 2.7 + at) * k;
    y += Math.cos(t * 3.3 + at) * k * 0.6;
    if (c.kind === "boom") flash = Math.max(flash, (1 - t / len) * 0.18 * Math.min(1, c.gain ?? 1));
  }
  return { x, y, flash };
}

const FilmScene: React.FC<SceneProps> = ({ scene, index, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const shake = shakeAt(scene.sfx, frame, fps, dur);
  const L = useLayout();
  const wide = W > H;
  // 2.39:1 bars on a 16:9 frame; thinner bars on a vertical frame.
  const bar = wide ? Math.round((H - W / 2.39) / 2) : Math.round(H * 0.08);
  const text = scene.headline ?? "";
  const ur = isUrdu(text);
  const info = !scene.media && isFilmPanel(scene.panel) ? scene.panel : undefined;
  const estate = isEstatePanel(scene.panel) ? scene.panel : undefined; // property shots (walk uses the media as its photo card)
  const card = !scene.media && !info && !estate;
  const inA = interpolate(frame, [8, 22], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const outA = interpolate(frame, [dur - 14, dur - 4], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const a = inA * outA;
  const size = card
    ? fitText(text, { maxW: L.innerW * 0.8, maxH: H * 0.45, max: ur ? 150 : 110, min: 48, charW: ur ? 0.45 : 0.5, lineH: ur ? 1.5 : 1.2 })
    : fitText(text, { maxW: L.innerW * 0.75, maxH: H * 0.16, max: ur ? 70 : 52, min: 34, charW: ur ? 0.45 : 0.5, lineH: ur ? 1.5 : 1.2 });
  return (
    <AbsoluteFill style={{ background: "#000", overflow: "hidden" }}>
      {info ? <FilmPanel panel={info} dur={dur} /> : null}
      {estate ? <EstatePanel panel={estate} dur={dur} accent={GOLD} media={scene.media} /> : null}
      {card || info || estate ? null : (
        <AbsoluteFill style={{ transform: shake.x || shake.y ? `translate(${shake.x.toFixed(1)}px, ${shake.y.toFixed(1)}px) scale(1.03)` : undefined }}>
          <MediaFill media={scene.media} dur={dur} kenBurns={MOVES[index % MOVES.length]} strength={scene.media?.kind === "video" ? 0.07 : 0.1} filter="saturate(0.92) contrast(1.06)" />
        </AbsoluteFill>
      )}
      {shake.flash ? <AbsoluteFill style={{ background: "#fff6e0", opacity: shake.flash }} /> : null}
      {card || info || estate ? null : <AbsoluteFill style={{ background: "linear-gradient(180deg, transparent 55%, rgba(0,0,0,0.55) 100%)" }} />}
      <Vignette strength={card ? 0.3 : 0.5} />
      <Grain opacity={0.12} seed={index + 7} />
      {text ? (
        <AbsoluteFill style={{ justifyContent: card ? "center" : info || estate ? "flex-start" : "flex-end", alignItems: "center", padding: info || estate ? `${bar + H * 0.035}px ${L.side}px 0` : `0 ${L.side}px ${card ? 0 : bar + H * 0.045}px` }}>
          <div
            style={{
              fontFamily: fontOf(text),
              fontSize: size,
              lineHeight: ur ? 1.5 : 1.2,
              color: card ? GOLD : INK,
              textAlign: "center",
              opacity: a,
              transform: `translateY(${(1 - inA) * 10}px)`,
              textShadow: "0 2px 18px rgba(0,0,0,0.85)",
              letterSpacing: ur ? 0 : card ? 2 : 0.5,
              textWrap: "balance",
              whiteSpace: "pre-line",
              ...(ur ? urduStyle(text, 1.5) : {}),
            }}
          >
            {text}
          </div>
          {card ? <div style={{ marginTop: 28, height: 2, width: interpolate(frame, [12, 40], [0, 220], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }), background: GOLD, opacity: outA }} /> : null}
        </AbsoluteFill>
      ) : null}
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: bar, background: "#000" }} />
      <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: bar, background: "#000", display: "flex", alignItems: "center", justifyContent: "center" }}>
        {scene.subtext ? (
          <div style={{ fontFamily: fontOf(scene.subtext), fontSize: isUrdu(scene.subtext) ? Math.min(44, bar * 0.36) : Math.min(28, bar * 0.24), color: GOLD, opacity: 0.85 * a, ...(isUrdu(scene.subtext) ? urduStyle(scene.subtext, 1.4) : { letterSpacing: 1 }) }}>
            {scene.subtext}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

export const film: StyleDef = {
  meta: STYLE_META["film"],
  Scene: FilmScene,
  transition: "fade",
  transitionFrames: 12,
  darkChrome: () => true,
  cta: (_pal: Palette) => ({
    background: "radial-gradient(circle at 50% 40%, #1a140c 0%, #000 75%)",
    fg: INK,
    keywordBg: GOLD,
    keywordFg: "#111111",
    headingFont: FONTS.serif,
    bodyFont: FONTS.sans,
    radius: 6,
    Decor: () => <Grain opacity={0.12} seed={9} />,
  }),
};
