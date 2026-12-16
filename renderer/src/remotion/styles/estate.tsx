// estate — property and construction reels told with code-drawn shots (components/EstatePanels.tsx): an isometric city
// route, a house's floors pulled apart, a floor plan drawing itself, a building rising out of the city, a floor-area
// count and a walk to the door. The film info shots (map / timeline / counter / compare) work here too. A scene
// without a panel shows its photo or clip full-bleed under a dark gradient. The headline sits top-left in a heavy sans.
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import type { StyleDef, SceneProps } from "./types.ts";
import { STYLE_META } from "./meta.ts";
import { MediaFill } from "../components/Media.tsx";
import { EstatePanel, ESTATE_LIGHT, NAVY, isEstatePanel } from "../components/EstatePanels.tsx";
import { FilmPanel, isFilmPanel } from "../components/FilmPanels.tsx";
import { CodePanel, CodeReveal, isCodePanel } from "../components/CodePanels.tsx";
import { Grain } from "../components/Brand.tsx";
import { FONTS } from "../lib/fonts.ts";
import { fitText, isUrdu, urduStyle } from "../lib/text.ts";
import { useLayout } from "../lib/layout.ts";
import { chroma, isDark, luminance, type Palette } from "../lib/color.ts";

const INK = "#F3F1EC";

/** The brand colour that stands out most (the route, the rising building, the outlines). */
export const estateAccent = (pal: Palette) => [pal.accent, pal.primary, pal.secondary].sort((a, b) => chroma(b) - chroma(a))[0];
/** The floor plan's "blueprint" sheet: the brand's own dark colour when it has one, else plan blue. */
const estateDeep = (pal: Palette) => (isDark(pal.primary) && chroma(pal.primary) > 0.12 ? pal.primary : "#1F4FA3");

const EstateScene: React.FC<SceneProps> = ({ scene, index, dur, pal }) => {
  const frame = useCurrentFrame();
  const L = useLayout();
  const accent = estateAccent(pal);
  const estate = isEstatePanel(scene.panel) ? scene.panel : undefined;
  const codeShot = !estate && isCodePanel(scene.panel) ? scene.panel : undefined;
  const film = !estate && !codeShot && !scene.media && isFilmPanel(scene.panel) ? scene.panel : undefined;
  const drawn = estate ?? codeShot;
  const light = !!estate && ESTATE_LIGHT.has(estate.kind);
  const fg = light ? "#141822" : INK;
  const text = scene.headline ?? "";
  const ur = isUrdu(text);
  const pill = !!drawn?.code;
  const fadeIn = pill ? 1 : interpolate(frame, [4, 16], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }); // a code opener's hook reads from frame 0
  const a = fadeIn * interpolate(frame, [dur - 10, dur - 2], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const size = fitText(text, { maxW: L.innerW, maxH: L.H * 0.14, max: ur ? 96 : 84, min: 40, charW: ur ? 0.45 : 0.55, lineH: ur ? 1.5 : 1.05 });
  // the headline's last word (or *marked* words) in the accent, like a full stop in colour
  const parts = text.split(/(\*[^*]+\*)/g).filter(Boolean);
  return (
    <AbsoluteFill style={{ background: NAVY, overflow: "hidden" }}>
      {estate ? <EstatePanel panel={estate} dur={dur} accent={accent} deep={estateDeep(pal)} media={scene.media} /> : null}
      {codeShot ? <CodePanel panel={codeShot} dur={dur} accent={accent} /> : null}
      {film ? <FilmPanel panel={film} dur={dur} /> : null}
      {!drawn && !film ? (
        <>
          <MediaFill media={scene.media} dur={dur} kenBurns={index % 2 ? "out" : "in"} strength={0.08} />
          <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(14,20,36,0.85) 0%, rgba(14,20,36,0.1) 45%, rgba(14,20,36,0.7) 100%)" }} />
        </>
      ) : null}
      {drawn?.code ? <CodeReveal kind={drawn.kind} dur={dur} mode="in" accent={accent} /> : null}
      {drawn?.codeOut ? <CodeReveal kind={drawn.kind} dur={dur} mode="out" accent={accent} /> : null}
      <Grain opacity={light ? 0.04 : 0.07} seed={index + 3} />
      {scene.subtext ? (
        <div style={{ position: "absolute", left: L.side, right: L.side, top: L.safeTop - 46, fontFamily: isUrdu(scene.subtext) ? FONTS.urdu : FONTS.mono, fontSize: 26, letterSpacing: isUrdu(scene.subtext) ? 0 : 3, textTransform: "uppercase", color: light && luminance(accent) > 0.4 ? "#141822" : accent, fontWeight: 700, opacity: a, textAlign: ur ? "right" : "left", ...urduStyle(scene.subtext, 1.2) }}>
          {scene.subtext}
        </div>
      ) : null}
      {text ? (
        <div
          style={{
            position: "absolute",
            left: L.side,
            right: pill ? undefined : L.side,
            maxWidth: L.innerW,
            top: L.safeTop,
            // a code opener's hook sits on a dark chip: it reads over the code editor and the light city alike
            background: pill ? "rgba(11,16,32,0.92)" : undefined,
            padding: pill ? "18px 28px" : undefined,
            borderRadius: pill ? 20 : undefined,
            boxSizing: "border-box",
            fontFamily: ur ? FONTS.urdu : FONTS.heavy,
            fontWeight: 800,
            fontSize: size,
            lineHeight: ur ? 1.5 : 1.05,
            letterSpacing: ur ? 0 : -1,
            color: pill ? INK : fg,
            textAlign: ur ? "right" : "left",
            opacity: a,
            transform: `translateY(${(1 - a) * 16}px)`,
            textShadow: light ? undefined : "0 2px 16px rgba(0,0,0,0.5)",
            whiteSpace: "pre-line",
            ...(ur ? urduStyle(text, 1.5) : {}),
          }}
        >
          {parts.map((p, i) => (p.startsWith("*") ? <span key={i} style={{ color: accent }}>{p.replace(/\*/g, "")}</span> : <React.Fragment key={i}>{p}</React.Fragment>))}
          {ur || /[.!?؟]$/.test(text) ? null : <span style={{ color: accent }}>.</span>}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

export const estate: StyleDef = {
  meta: STYLE_META["estate"],
  Scene: EstateScene,
  transition: "slide-up",
  transitionFrames: 10,
  darkChrome: () => true,
  cta: (pal: Palette) => ({
    background: NAVY,
    fg: INK,
    keywordBg: estateAccent(pal),
    keywordFg: "#111111",
    headingFont: FONTS.heavy,
    bodyFont: FONTS.sans,
    radius: 10,
  }),
};
