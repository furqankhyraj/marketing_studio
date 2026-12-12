// vox — the explainer look: off-white newsprint, a bold headline with a yellow marker sweeping over the key words,
// a torn-edge photo cut-out with a drop shadow, hand-drawn circles and arrows, and a small source label. One idea per
// scene, built on screen. Mark the words to highlight with *asterisks*: "Hasbunallah ka *asal matlab* kya hai?".
// A scene whose headline is a single Arabic word becomes a word card: the word big, its meaning under an arrow.
import React from "react";
import { AbsoluteFill, interpolate, random, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { StyleDef, SceneProps } from "./types.ts";
import type { Sticker } from "../../../../shared/types.ts";
import { STYLE_META } from "./meta.ts";
import { MediaFill } from "../components/Media.tsx";
import { FONTS } from "../lib/fonts.ts";
import { fitText, isRecitation, isUrdu, urduStyle } from "../lib/text.ts";
import { useLayout } from "../lib/layout.ts";
import type { Palette } from "../lib/color.ts";

const PAPER = "#F3EEE3";
const INK = "#16140F";
const MARK = "#FFD21F";

/** Newsprint: warm paper, faint grain and a few fold lines. */
const Newsprint: React.FC<{ W: number; H: number; seed: string }> = ({ W, H, seed }) => (
  <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 40%, ${PAPER} 0%, #E6DFCF 100%)` }}>
    <svg width={W} height={H} style={{ position: "absolute", opacity: 0.18 }}>
      <filter id={`g${seed}`}><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={Math.floor(random(seed) * 100)} /></filter>
      <rect width={W} height={H} filter={`url(#g${seed})`} />
    </svg>
    <div style={{ position: "absolute", left: 0, right: 0, top: H * 0.33, height: 1, background: "rgba(0,0,0,0.06)" }} />
    <div style={{ position: "absolute", top: 0, bottom: 0, left: W * 0.5, width: 1, background: "rgba(0,0,0,0.04)" }} />
  </AbsoluteFill>
);

/** Headline with *marked* words: a yellow marker sweeps across them after the text lands. */
const Marked: React.FC<{ text: string; size: number; font: string; ur: boolean; delay: number }> = ({ text, size, font, ur, delay }) => {
  const frame = useCurrentFrame();
  const parts = text.split(/(\*[^*]+\*)/g).filter(Boolean);
  const sweep = interpolate(frame, [delay, delay + 12], [0, 100], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{ fontFamily: font, fontSize: size, lineHeight: ur ? 1.55 : 1.12, color: INK, textAlign: "center", fontWeight: 700, textWrap: "balance", ...(ur ? { ...urduStyle(text.replace(/\*/g, ""), 1.55), direction: "rtl" as const } : {}) }}>
      {parts.map((p, i) =>
        p.startsWith("*") ? (
          <span key={i} style={{ background: `linear-gradient(${ur ? "270deg" : "90deg"}, ${MARK} ${sweep}%, transparent ${sweep}%)`, padding: "0 0.12em", unicodeBidi: "normal", boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" }}>
            {p.slice(1, -1)}
          </span>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        ),
      )}
    </div>
  );
};

/** A hand-drawn circle that draws itself around the word card. */
const DrawnCircle: React.FC<{ w: number; h: number; delay: number }> = ({ w, h, delay }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [delay, delay + 16], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const len = Math.PI * (w + h);
  return (
    <svg width={w + 40} height={h + 40} style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", overflow: "visible" }}>
      <ellipse cx={(w + 40) / 2} cy={(h + 40) / 2} rx={w / 2 + 6} ry={h / 2} fill="none" stroke="#D62828" strokeWidth={6} strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - p)} transform={`rotate(-3 ${(w + 40) / 2} ${(h + 40) / 2})`} />
    </svg>
  );
};

// flat paper colours, one per beat, behind the cut-outs (the Vox collage look)
const BLOCKS = ["#E4572E", "#2E86AB", "#F2C14E", "#3E8E5E", "#8E5EA2"];

/** Halftone dots in a corner, like printed newsprint. */
const Halftone: React.FC<{ W: number; H: number; color: string; corner: "tl" | "br" }> = ({ W, H, color, corner }) => (
  <svg width={W} height={H} style={{ position: "absolute", opacity: 0.22 }}>
    <defs>
      <pattern id={`ht${corner}`} width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="11" cy="11" r="5" fill={color} /></pattern>
      <radialGradient id={`hm${corner}`} cx={corner === "tl" ? "0" : "1"} cy={corner === "tl" ? "0" : "1"} r="0.7"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
      <mask id={`hk${corner}`}><rect width={W} height={H} fill={`url(#hm${corner})`} /></mask>
    </defs>
    <rect width={W} height={H} fill={`url(#ht${corner})`} mask={`url(#hk${corner})`} />
  </svg>
);

/** Where 1, 2 or 3 stickers sit (centre x, centre y, width as a share of the frame), above the headline. */
const SPOTS: [number, number, number][][] = [
  [[0.5, 0.29, 0.62]],
  [[0.31, 0.25, 0.46], [0.69, 0.35, 0.46]],
  [[0.27, 0.22, 0.4], [0.73, 0.24, 0.38], [0.5, 0.4, 0.4]],
];

/** A paper cut-out: the photo with a white border and torn edges, a strip of tape, popping in with a little overshoot. */
const StickerCard: React.FC<{ sticker: Sticker; i: number; n: number; seed: string; dur: number }> = ({ sticker, i, n, seed, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const [cx, cy, w] = SPOTS[n - 1][i];
  const pop = spring({ frame: frame - 4 - i * 7, fps, config: { damping: 11, stiffness: 170 } });
  const rot = (random(`${seed}r${i}`) - 0.5) * 12;
  const drift = interpolate(frame, [0, dur], [0, (random(`${seed}d${i}`) - 0.5) * 24]);
  const side = W * w;
  const tear = Array.from({ length: 14 }, (_, k) => {
    const t = k / 14;
    const j = () => 1.5 + random(`${seed}${i}${k}`) * 2.5;
    // walk the four edges with a small random inset: a hand-torn outline
    if (t < 0.25) return `${(t / 0.25) * 100}% ${j()}%`;
    if (t < 0.5) return `${100 - j()}% ${((t - 0.25) / 0.25) * 100}%`;
    if (t < 0.75) return `${100 - ((t - 0.5) / 0.25) * 100}% ${100 - j()}%`;
    return `${j()}% ${100 - ((t - 0.75) / 0.25) * 100}%`;
  }).join(", ");
  return (
    <div style={{ position: "absolute", left: W * cx - side / 2, top: H * cy - side * 0.4, width: side, transform: `translateY(${(1 - pop) * 140 + drift}px) rotate(${rot + (1 - pop) * 18}deg) scale(${0.4 + pop * 0.6})`, opacity: Math.min(1, pop * 1.5), filter: "drop-shadow(0 16px 22px rgba(0,0,0,0.35))" }}>
      <div style={{ background: "#FFFDF7", padding: side * 0.04, clipPath: `polygon(${tear})` }}>
        <div style={{ position: "relative", width: "100%", height: side * 0.8, overflow: "hidden" }}>
          <MediaFill media={sticker.media!} dur={dur} kenBurns="in" strength={0.04} filter="contrast(1.12) saturate(1.1)" />
        </div>
      </div>
      <div style={{ position: "absolute", top: -side * 0.05, left: "50%", width: side * 0.34, height: side * 0.1, transform: `translateX(-50%) rotate(${-rot * 0.8}deg)`, background: "rgba(255,240,180,0.78)", boxShadow: "0 2px 4px rgba(0,0,0,0.15)" }} />
      {sticker.label ? (
        <div style={{ position: "absolute", bottom: -side * 0.14, right: -side * 0.04, transform: `rotate(${-rot - 4}deg)`, background: INK, color: PAPER, padding: "6px 16px", fontFamily: isUrdu(sticker.label) ? FONTS.urdu : FONTS.hand, fontSize: isUrdu(sticker.label) ? 46 : 44, lineHeight: 1.2, ...urduStyle(sticker.label, 1.2) }}>
          {sticker.label}
        </div>
      ) : null}
    </div>
  );
};

const VoxScene: React.FC<SceneProps> = ({ scene, index, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const L = useLayout();
  const main = scene.headline ?? "";
  const plain = main.replace(/\*/g, "");
  const ur = isUrdu(plain);
  const wordCard = ur && plain.trim().split(/\s+/).length <= 2 && !!scene.subtext;
  const font = ur ? (isRecitation(main) ? FONTS.arabic : FONTS.urdu) : FONTS.serif;
  const size = wordCard ? 190 : fitText(plain, { maxW: L.innerW, maxH: 520, max: ur ? 112 : 92, min: 48, charW: ur ? 0.42 : 0.5, lineH: ur ? 1.55 : 1.12 });
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 160 } });
  const tilt = (random(`t${index}`) - 0.5) * 5;
  const stickers = wordCard ? [] : (scene.stickers ?? []).filter((k) => k.media).slice(0, 3);
  const top = stickers.length || (scene.media && !wordCard);
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <Newsprint W={W} H={H} seed={`n${index}`} />
      {stickers.length ? (
        <>
          <div style={{ position: "absolute", left: W * 0.06, top: H * 0.08, width: W * 0.88, height: H * 0.44, background: BLOCKS[index % BLOCKS.length], transform: `rotate(${tilt * 0.4}deg) scaleY(${interpolate(frame, [0, 8], [0, 1], { extrapolateRight: "clamp" })})`, transformOrigin: "top", clipPath: "polygon(0 1%, 30% 0, 70% 1.2%, 100% 0, 99% 50%, 100% 99%, 60% 100%, 25% 98.8%, 0 100%, 1% 50%)" }} />
          <Halftone W={W} H={H} color={INK} corner={index % 2 ? "br" : "tl"} />
          {stickers.map((k, i) => <StickerCard key={i} sticker={k} i={i} n={stickers.length} seed={`${index}`} dur={dur} />)}
        </>
      ) : scene.media && !wordCard ? (
        <div style={{ position: "absolute", left: W * 0.1, top: H * 0.16, width: W * 0.8, height: H * 0.3, transform: `rotate(${tilt}deg) scale(${0.9 + pop * 0.1})`, boxShadow: "0 18px 40px rgba(0,0,0,0.35)", background: "#fff", padding: 14, clipPath: "polygon(0 2%, 4% 0, 30% 1.5%, 60% 0, 96% 1%, 100% 4%, 99% 60%, 100% 97%, 70% 100%, 35% 98.5%, 2% 100%, 0 70%)" }}>
          <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
            <MediaFill media={scene.media} dur={dur} kenBurns="in" strength={0.06} filter="grayscale(0.6) contrast(1.1) sepia(0.15)" />
          </div>
        </div>
      ) : null}
      <AbsoluteFill style={{ justifyContent: top ? "flex-start" : "center", alignItems: "center", paddingTop: top ? H * (stickers.length ? 0.57 : 0.52) : 0, paddingLeft: L.side, paddingRight: L.side }}>
        {wordCard ? (
          <>
            <div style={{ position: "relative", transform: `scale(${0.6 + pop * 0.4})` }}>
              <DrawnCircle w={plain.replace(/[\u064B-\u0652\u0670]/g, "").length * 62 + 200} h={260} delay={8} />
              <div style={{ fontFamily: font, fontSize: size, color: INK, padding: "0 60px", lineHeight: 1.5, ...urduStyle(plain, 1.5) }}>{plain}</div>
            </div>
            <div style={{ marginTop: 50, fontFamily: FONTS.hand, fontSize: 96, lineHeight: 1, color: "#D62828", opacity: interpolate(frame, [18, 26], [0, 1], { extrapolateRight: "clamp" }) }}>↓</div>
            <div style={{ marginTop: 10, opacity: interpolate(frame, [20, 30], [0, 1], { extrapolateRight: "clamp" }) }}>
              <Marked text={`*${scene.subtext}*`} size={isUrdu(scene.subtext!) ? 76 : 60} font={isUrdu(scene.subtext!) ? FONTS.urdu : FONTS.serif} ur={isUrdu(scene.subtext!)} delay={26} />
            </div>
          </>
        ) : (
          <>
            <div style={{ transform: `translateY(${(1 - pop) * 30}px)`, opacity: pop }}>
              <Marked text={main} size={size} font={font} ur={ur} delay={10} />
            </div>
            {scene.subtext ? (
              <div style={{ marginTop: 34, display: "inline-block", background: INK, color: PAPER, padding: "10px 22px", fontFamily: isUrdu(scene.subtext) ? FONTS.urdu : FONTS.mono, fontSize: isUrdu(scene.subtext) ? 46 : 30, opacity: interpolate(frame, [14, 22], [0, 1], { extrapolateRight: "clamp" }), ...urduStyle(scene.subtext, 1.5) }}>
                {scene.subtext}
              </div>
            ) : null}
          </>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const vox: StyleDef = {
  meta: STYLE_META["vox"],
  Scene: VoxScene,
  transition: "slide-left",
  transitionFrames: 8,
  darkChrome: () => false,
  cta: (_pal: Palette) => ({
    background: PAPER,
    fg: INK,
    keywordBg: MARK,
    keywordFg: INK,
    headingFont: FONTS.serif,
    bodyFont: FONTS.sans,
    radius: 4,
    Decor: () => {
      const { width: W, height: H } = useVideoConfig();
      return <Newsprint W={W} H={H} seed="cta" />;
    },
  }),
};
