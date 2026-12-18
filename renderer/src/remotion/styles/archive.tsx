// archive — "a letter from 1947, an answer from today": aged paper, an old photo print with corner mounts, a red rubber
// stamp and the headline typed out on a typewriter (panel "letter", the default). Panel "screen" turns the paper away to a
// dark laptop screen (today), panel "flag" puts the scene media full-bleed under a green grade with a waving Pakistan flag
// drawn in code. Made for national days and history-to-today reels; family-safe, no faces are altered (photos only zoom).
import React from "react";
import { AbsoluteFill, interpolate, random, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { StyleDef, SceneProps } from "./types.ts";
import { STYLE_META } from "./meta.ts";
import { MediaFill } from "../components/Media.tsx";
import { FONTS } from "../lib/fonts.ts";
import { fitText, isUrdu, urduStyle } from "../lib/text.ts";
import { useLayout } from "../lib/layout.ts";
import type { Palette } from "../lib/color.ts";

const PAPER = "#EFE4CC";
const PAPER_EDGE = "#C9B48A";
const INK = "#1E1A14";
const STAMP = "#B3261E";
const GREEN = "#01411C";
const NIGHT = "#06110C";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Aged paper: warm gradient, grain, a couple of tea stains, darker burnt edges. */
const OldPaper: React.FC<{ W: number; H: number; seed: string }> = ({ W, H, seed }) => (
  <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 45%, ${PAPER} 0%, #E2D2B0 70%, ${PAPER_EDGE} 100%)` }}>
    <svg width={W} height={H} style={{ position: "absolute", opacity: 0.22 }}>
      <filter id={`ap${seed}`}><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={3} seed={Math.floor(random(seed) * 100)} /><feColorMatrix type="saturate" values="0" /></filter>
      <rect width={W} height={H} filter={`url(#ap${seed})`} />
    </svg>
    {[0, 1].map((i) => (
      <div key={i} style={{ position: "absolute", left: W * (0.12 + random(`${seed}sx${i}`) * 0.7), top: H * (0.1 + random(`${seed}sy${i}`) * 0.75), width: 160 + i * 90, height: 160 + i * 90, borderRadius: "50%", border: "10px solid rgba(140,95,40,0.10)", filter: "blur(3px)" }} />
    ))}
    <AbsoluteFill style={{ boxShadow: "inset 0 0 220px rgba(90,60,20,0.55)" }} />
    <div style={{ position: "absolute", left: 0, right: 0, top: H * 0.5, height: 2, background: "rgba(80,55,20,0.10)" }} />
  </AbsoluteFill>
);

/** The headline typed in, one letter at a time, with a blinking caret. Urdu fades in word by word instead. */
const Typed: React.FC<{ text: string; size: number; start: number; end: number; color: string }> = ({ text, size, start, end, color }) => {
  const frame = useCurrentFrame();
  const ur = isUrdu(text);
  if (ur) {
    // Urdu stays one string (word-by-word spans lost the spaces between words and broke the joins); it is revealed
    // right to left, the way it is read
    const p = interpolate(frame, [start, end], [0, 100], clamp);
    return (
      <div style={{ fontFamily: FONTS.urdu, fontSize: size * 1.15, color, textAlign: "center", ...urduStyle(text, 1.6) }}>
        <span style={{ display: "inline-block", clipPath: `inset(0 0 0 ${100 - p}%)`, WebkitClipPath: `inset(0 0 0 ${100 - p}%)` }}>{text}</span>
      </div>
    );
  }
  const n = Math.round(interpolate(frame, [start, end], [0, text.length], clamp));
  const caretOn = n < text.length || Math.floor(frame / 12) % 2 === 0;
  return (
    <div style={{ fontFamily: FONTS.typewriter, fontSize: size, lineHeight: 1.3, color, textAlign: "left", whiteSpace: "pre-wrap", textShadow: "0 0 1px rgba(30,26,20,0.6)" }}>
      <span>{text.slice(0, n)}</span>
      <span style={{ opacity: caretOn ? 1 : 0, color: STAMP }}>▌</span>
      <span style={{ opacity: 0 }}>{text.slice(n)}</span>
    </div>
  );
};

/** A red rubber stamp that thumps onto the page. */
const RubberStamp: React.FC<{ text: string; at: number }> = ({ text, at }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - at, fps, config: { damping: 12, stiffness: 220 } });
  return (
    <div style={{ display: "inline-block", transform: `rotate(-4deg) scale(${2.2 - s * 1.2})`, opacity: Math.min(1, s * 1.6), border: `5px solid ${STAMP}`, borderRadius: 8, padding: "8px 22px", color: STAMP, fontFamily: FONTS.typewriter, fontSize: 40, letterSpacing: 3, mixBlendMode: "multiply" }}>
      {text}
    </div>
  );
};

const LetterScene: React.FC<SceneProps> = ({ scene, index, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const L = useLayout();
  const text = (scene.headline ?? "").replace(/\*/g, "");
  const media = scene.media;
  const tilt = (random(`al${index}`) - 0.5) * 5;
  const drop = spring({ frame, fps, config: { damping: 15, stiffness: 120 } });
  const label = scene.panel?.label;
  const textTop = media ? H * 0.53 : H * 0.235;
  const size = fitText(text, { maxW: L.innerW, maxH: media ? H * 0.14 : H * 0.26, max: media ? 64 : 76, min: 38, charW: 0.58, lineH: 1.3 });
  const typeStart = media ? 10 : 6;
  const typeEnd = Math.max(typeStart + 10, Math.min(dur * 0.7, typeStart + text.length * 1.6));
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <OldPaper W={W} H={H} seed={`l${index}`} />
      {media ? (
        <div style={{ position: "absolute", left: W * 0.17, top: H * 0.15, width: W * 0.66, height: H * 0.32, background: "#F7F1E3", padding: 18, paddingBottom: 46, boxShadow: "0 22px 44px rgba(40,25,5,0.45)", transform: `translateY(${(1 - drop) * -80}px) rotate(${tilt}deg)`, opacity: drop }}>
          <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
            <MediaFill media={media} dur={dur} kenBurns="in" strength={0.05} filter="grayscale(1) sepia(0.45) contrast(1.08) brightness(1.02)" />
            <AbsoluteFill style={{ boxShadow: "inset 0 0 70px rgba(60,40,10,0.55)" }} />
          </div>
          {[[0, 0, 0], [1, 0, 90], [1, 1, 180], [0, 1, 270]].map(([x, y, r], i) => (
            <div key={i} style={{ position: "absolute", left: x ? undefined : 4, right: x ? 4 : undefined, top: y ? undefined : 4, bottom: y ? 32 : undefined, width: 0, height: 0, borderTop: "38px solid #2A2219", borderRight: "38px solid transparent", transform: `rotate(${r}deg)` }} />
          ))}
        </div>
      ) : null}
      {label ? (
        <div style={{ position: "absolute", left: 0, right: 0, top: media ? H * 0.455 : H * 0.17, display: "flex", justifyContent: media ? "flex-end" : "center", paddingRight: media ? W * 0.08 : 0 }}>
          <RubberStamp text={label} at={media ? 6 : 2} />
        </div>
      ) : null}
      <div style={{ position: "absolute", left: L.side, right: L.side, top: textTop }}>
        <Typed text={text} size={size} start={typeStart} end={typeEnd} color={INK} />
        {scene.subtext ? (
          <div style={{ marginTop: 26, fontFamily: isUrdu(scene.subtext) ? FONTS.urdu : FONTS.hand, fontSize: isUrdu(scene.subtext) ? 60 : 52, color: "#5A3A12", textAlign: isUrdu(scene.subtext) ? "right" : "left", direction: isUrdu(scene.subtext) ? "rtl" : "ltr", opacity: interpolate(frame, [typeEnd, typeEnd + 8], [0, 1], clamp), ...urduStyle(scene.subtext, 1.5) }}>
            {scene.subtext}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

/** *Words* in the headline glow in the accent colour. */
const Glow: React.FC<{ text: string; size: number; accent: string; at: number }> = ({ text, size, accent, at }) => {
  const frame = useCurrentFrame();
  const ur = isUrdu(text);
  const parts = text.split(/(\*[^*]+\*)/g).filter(Boolean);
  const g = interpolate(frame, [at, at + 10], [0, 1], clamp);
  return (
    <div style={{ fontFamily: ur ? FONTS.urdu : FONTS.heavy, fontWeight: 900, fontSize: size, lineHeight: ur ? 1.5 : 1.08, color: "#fff", textAlign: "center", textWrap: "balance", ...(ur ? { ...urduStyle(text.replace(/\*/g, ""), 1.5), direction: "rtl" as const } : {}) }}>
      {parts.map((p, i) =>
        p.startsWith("*") ? (
          <span key={i} style={{ color: g > 0.5 ? accent : "#fff", textShadow: `0 0 ${30 * g}px ${accent}` }}>{p.slice(1, -1)}</span>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        ),
      )}
    </div>
  );
};

const ScreenScene: React.FC<SceneProps> = ({ scene, index, dur, pal }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const L = useLayout();
  const accent = pal.accent;
  const text = scene.headline ?? "";
  const plain = text.replace(/\*/g, "");
  // the old page turns away like a sheet on a hinge, today is behind it
  const turn = interpolate(frame, [0, 12], [0, 92], clamp);
  const on = spring({ frame: frame - 6, fps, config: { damping: 16, stiffness: 140 } });
  const size = fitText(plain, { maxW: L.innerW, maxH: H * 0.16, max: 92, min: 46, charW: 0.56, lineH: 1.08 });
  const sw = W * 0.84;
  const sh = sw * 0.62;
  return (
    <AbsoluteFill style={{ overflow: "hidden", background: `radial-gradient(ellipse at 50% 35%, #12305E 0%, #071433 55%, #030914 100%)` }}>
      <svg width={W} height={H} style={{ position: "absolute", opacity: 0.18 }}>
        <defs><pattern id={`gr${index}`} width="60" height="60" patternUnits="userSpaceOnUse"><path d="M60 0H0V60" fill="none" stroke="#5FA8FF" strokeWidth="1" /></pattern></defs>
        <rect width={W} height={H} fill={`url(#gr${index})`} />
      </svg>
      <div style={{ position: "absolute", left: (W - sw) / 2, top: H * 0.17, width: sw, transform: `scale(${0.85 + on * 0.15})`, opacity: on }}>
        <div style={{ position: "relative", width: sw, height: sh, borderRadius: 26, border: "14px solid #1B1F27", background: "#000", overflow: "hidden", boxShadow: `0 0 90px ${accent}55, 0 30px 60px rgba(0,0,0,0.6)` }}>
          {scene.media ? <MediaFill media={scene.media} dur={dur} kenBurns="in" strength={0.06} /> : <AbsoluteFill style={{ background: `linear-gradient(135deg, ${pal.primary}, ${pal.secondary})` }} />}
          <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 36, background: "rgba(10,12,18,0.75)", display: "flex", alignItems: "center", gap: 10, paddingLeft: 16 }}>
            {["#FF5F57", "#FEBC2E", "#28C840"].map((c) => <div key={c} style={{ width: 14, height: 14, borderRadius: 7, background: c }} />)}
          </div>
        </div>
        <div style={{ margin: "0 auto", width: sw * 1.08, marginLeft: -sw * 0.04, height: 22, borderRadius: "0 0 18px 18px", background: "linear-gradient(#2A2F39, #12151B)" }} />
      </div>
      {scene.panel?.label ? (
        <div style={{ position: "absolute", left: 0, right: 0, top: H * 0.17 - 74, textAlign: "center", fontFamily: FONTS.mono, fontSize: 34, letterSpacing: 4, color: accent, opacity: on }}>{scene.panel.label}</div>
      ) : null}
      <div style={{ position: "absolute", left: L.side, right: L.side, top: H * 0.17 + sh + 70, transform: `translateY(${(1 - on) * 40}px)`, opacity: on }}>
        <Glow text={text} size={size} accent={accent} at={14} />
        {scene.subtext ? <div style={{ marginTop: 22, textAlign: "center", fontFamily: isUrdu(scene.subtext) ? FONTS.urdu : FONTS.sans, fontSize: isUrdu(scene.subtext) ? 56 : 40, color: "#C9D6F0", ...urduStyle(scene.subtext, 1.5) }}>{scene.subtext}</div> : null}
      </div>
      {turn < 92 ? (
        <AbsoluteFill style={{ perspective: 1800 }}>
          <AbsoluteFill style={{ transformOrigin: "left center", transform: `rotateY(${-turn}deg)`, filter: `brightness(${1 - turn / 180})` }}>
            <OldPaper W={W} H={H} seed={`s${index}`} />
          </AbsoluteFill>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

/** Pakistan's flag (2:3, a white band at the hoist, crescent and star), waving: drawn as vertical strips on a sine. */
const WavingFlag: React.FC<{ w: number }> = ({ w }) => {
  const frame = useCurrentFrame();
  const h = (w * 2) / 3;
  const strips = 36;
  const sw = w / strips;
  const flag = (
    <svg width={w} height={h} viewBox="0 0 300 200">
      <rect width="300" height="200" fill={GREEN} />
      <rect width="75" height="200" fill="#fff" />
      <circle cx="187.5" cy="100" r="60" fill="#fff" />
      <circle cx="203" cy="85" r="53" fill={GREEN} />
      <polygon fill="#fff" transform="translate(220,72) rotate(-45) scale(0.95)" points="0,-22 6.5,-7 22,-7 9.5,3 14,19 0,9.5 -14,19 -9.5,3 -22,-7 -6.5,-7" />
    </svg>
  );
  return (
    <div style={{ position: "relative", width: w, height: h + 60 }}>
      {Array.from({ length: strips }, (_, i) => {
        const x = i / strips;
        const ph = frame * 0.22 - x * 7;
        const dy = Math.sin(ph) * 22 * x;
        const shade = 0.82 + Math.cos(ph) * 0.18 * Math.min(1, x * 3);
        return (
          <div key={i} style={{ position: "absolute", left: i * sw, top: 30 + dy, width: sw + 1, height: h, overflow: "hidden", filter: `brightness(${shade})` }}>
            <div style={{ position: "absolute", left: -i * sw }}>{flag}</div>
          </div>
        );
      })}
    </div>
  );
};

const FlagScene: React.FC<SceneProps> = ({ scene, dur }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const L = useLayout();
  const text = scene.headline ?? "";
  const plain = text.replace(/\*/g, "");
  const ur = isUrdu(plain);
  const rise = spring({ frame, fps, config: { damping: 18, stiffness: 90 } });
  const tx = spring({ frame: frame - 10, fps, config: { damping: 16, stiffness: 140 } });
  const size = fitText(plain, { maxW: L.innerW, maxH: H * 0.11, max: ur ? 92 : 80, min: 44, charW: ur ? 0.42 : 0.52, lineH: ur ? 1.5 : 1.1 });
  const fw = W * 0.44;
  const top = H * 0.36; // the photo fills the lower part; its sky runs on into a night gradient above
  return (
    <AbsoluteFill style={{ overflow: "hidden", background: `linear-gradient(180deg, #050A14 0%, #0E1A33 ${top / H * 100}%)` }}>
      {scene.media ? (
        <div style={{ position: "absolute", left: 0, right: 0, top, bottom: 0, overflow: "hidden" }}>
          <MediaFill media={scene.media} dur={dur} kenBurns="in" strength={0.06} filter="saturate(1.08) contrast(1.05)" />
          <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: H * 0.14, background: "linear-gradient(180deg, #0E1A33 0%, rgba(14,26,51,0) 100%)" }} />
        </div>
      ) : null}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0) 70%, rgba(2,12,7,0.75) 100%)" }} />
      <div style={{ position: "absolute", left: (W - fw) / 2, top: H * 0.13 + (1 - rise) * 200, opacity: Math.min(1, rise * 1.4) }}>
        <div style={{ position: "absolute", left: -12, top: 18, width: 12, height: H * 0.19, borderRadius: 6, background: "linear-gradient(90deg, #8E8E8E, #F2F2F2, #8E8E8E)" }} />
        <div style={{ position: "absolute", left: -20, top: 4, width: 28, height: 28, borderRadius: 14, background: "radial-gradient(circle at 35% 35%, #FFF6C9, #C9A227)" }} />
        <div style={{ filter: "drop-shadow(0 18px 30px rgba(0,0,0,0.5))" }}><WavingFlag w={fw} /></div>
      </div>
      <div style={{ position: "absolute", left: L.side, right: L.side, top: H * 0.355, textAlign: "center", transform: `translateY(${(1 - tx) * 40}px)`, opacity: tx }}>
        {scene.panel?.label ? <div style={{ fontFamily: FONTS.mono, fontSize: 30, letterSpacing: 5, color: "#9BE7B4", marginBottom: 12 }}>{scene.panel.label}</div> : null}
        <div style={{ fontFamily: ur ? FONTS.urdu : FONTS.serif, fontWeight: 700, fontSize: size, lineHeight: ur ? 1.5 : 1.1, color: "#fff", textShadow: "0 4px 24px rgba(0,0,0,0.8), 0 0 40px rgba(80,200,120,0.35)", textWrap: "balance", ...(ur ? { ...urduStyle(plain, 1.5), direction: "rtl" as const } : {}) }}>
          {plain}
        </div>
        {scene.subtext ? <div style={{ marginTop: 14, fontFamily: isUrdu(scene.subtext) ? FONTS.urdu : FONTS.sans, fontWeight: 600, fontSize: isUrdu(scene.subtext) ? 54 : 38, color: "#D8F3E1", textShadow: "0 2px 14px rgba(0,0,0,0.9)", opacity: interpolate(frame, [18, 28], [0, 1], clamp), ...urduStyle(scene.subtext, 1.5) }}>{scene.subtext}</div> : null}
      </div>
    </AbsoluteFill>
  );
};

const ArchiveScene: React.FC<SceneProps> = (props) => {
  const k = props.scene.panel?.kind;
  if (k === "screen") return <ScreenScene {...props} />;
  if (k === "flag") return <FlagScene {...props} />;
  return <LetterScene {...props} />;
};

export const archive: StyleDef = {
  meta: STYLE_META["archive"],
  Scene: ArchiveScene,
  transition: "cut",
  darkChrome: () => false,
  cta: (_pal: Palette) => ({
    background: NIGHT,
    fg: "#FFFFFF",
    keywordBg: "#FFFFFF",
    keywordFg: GREEN,
    headingFont: FONTS.serif,
    bodyFont: FONTS.sans,
    radius: 10,
    Decor: () => <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 30%, #0B5A2C 0%, ${NIGHT} 70%)` }} />,
  }),
};
