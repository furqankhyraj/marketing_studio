// advent — an advent-calendar story: a wall of numbered little doors on a winter night; each scene zooms to its door,
// the door swings open and the scene's picture is inside, with the line written under it. A strip of mini doors at the
// top fills in as the story goes (opened ones show a gold star). Door numbers come from scene.counter ("18") or count
// up from 1. Snow drifts in front. Text: display serif; Urdu and Arabic fall through to Lateef / Naskh.
import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { StyleDef, SceneProps } from "./types.ts";
import { STYLE_META } from "./meta.ts";
import { MediaFill } from "../components/Media.tsx";
import { FadeUp, WordReveal } from "../components/Kinetic.tsx";
import { FONTS } from "../lib/fonts.ts";
import { fitText, isUrdu, urduStyle } from "../lib/text.ts";
import { useLayout } from "../lib/layout.ts";
import { darken, mix, rgba, type Palette } from "../lib/color.ts";

/** Winter night, warm wood doors, gold numbers. */
export function adventColors(_pal: Palette) {
  return { night: "#0E1A2B", deep: "#070E18", wood: "#7A3B22", woodDark: "#4E2414", gold: "#E3B04B", cream: "#FFF4DE", snow: "#FFFFFF" };
}

const doorLabel = (counter: string | undefined, index: number) => (counter && counter.trim() ? counter.trim().slice(0, 3) : String(index + 1));

/** Seeded snow: falls slowly, drifts sideways. */
const Snow: React.FC<{ W: number; H: number; frame: number; n?: number; seed?: number }> = ({ W, H, frame, n = 60, seed = 7 }) => {
  const flakes = Array.from({ length: n }, (_, i) => {
    const r = Math.sin((i + 1) * 12.9898 * seed) * 43758.5453;
    const f = r - Math.floor(r);
    const g = (Math.sin((i + 3) * 78.233 * seed) * 12345.678) % 1;
    const x = (f * W + Math.sin((frame + i * 20) / 40) * 24 + W) % W;
    const speed = 1.2 + Math.abs(g) * 2.2;
    const y = ((Math.abs(g) * H + frame * speed) % (H + 40)) - 20;
    const s = 3 + Math.abs(g) * 7;
    return <circle key={i} cx={x} cy={y} r={s / 2} fill="#fff" opacity={0.35 + Math.abs(g) * 0.5} />;
  });
  return (
    <svg width={W} height={H} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {flakes}
    </svg>
  );
};

const Star: React.FC<{ size: number; color: string }> = ({ size, color }) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const r = i % 2 ? size * 0.21 : size / 2;
    return `${size / 2 + Math.cos(a) * r},${size / 2 + Math.sin(a) * r}`;
  }).join(" ");
  return (
    <svg width={size} height={size}>
      <polygon points={pts} fill={color} />
    </svg>
  );
};

/** The row of mini doors at the top: opened ones carry a star, the current one glows. */
const DoorStrip: React.FC<{ total: number; index: number; counterOf: (i: number) => string; W: number; top: number; k: ReturnType<typeof adventColors>; pop: number }> = ({ total, index, counterOf, W, top, k, pop }) => {
  const n = Math.max(1, total);
  const gap = 12;
  const size = Math.min(96, (W - 120 - gap * (n - 1)) / n);
  return (
    <div style={{ position: "absolute", top, left: 0, right: 0, display: "flex", justifyContent: "center", gap }}>
      {Array.from({ length: n }, (_, i) => {
        const opened = i < index || (i === index && pop > 0.5);
        const current = i === index;
        return (
          <div
            key={i}
            style={{
              width: size,
              height: size * 1.15,
              borderRadius: 10,
              background: opened ? k.deep : `linear-gradient(160deg, ${k.wood}, ${k.woodDark})`,
              border: `3px solid ${current ? k.gold : rgba(k.gold, 0.45)}`,
              boxShadow: current ? `0 0 ${18 * pop}px ${rgba(k.gold, 0.8)}` : "none",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: current ? `scale(${1 + 0.12 * pop})` : undefined,
              fontFamily: FONTS.display,
              fontSize: size * 0.42,
              color: k.cream,
            }}
          >
            {opened ? <Star size={size * 0.55} color={k.gold} /> : counterOf(i)}
          </div>
        );
      })}
    </div>
  );
};

const AdventScene: React.FC<SceneProps> = ({ scene, index, total, pal, dur }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const L = useLayout();
  const k = adventColors(pal);
  const { W, H } = L;
  const label = doorLabel(scene.counter, index);
  // every other door shows its own number; for the strip the neighbours count from this one
  const base = Number(label);
  const counterOf = (i: number) => (Number.isFinite(base) ? String(base - index + i) : String(i + 1));
  const arrive = spring({ frame, fps, config: { damping: 18, stiffness: 120 }, durationInFrames: 22 });
  const swing = interpolate(frame, [14, 42], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const ease = swing < 0.5 ? 2 * swing * swing : 1 - Math.pow(-2 * swing + 2, 2) / 2; // ease in-out: the swing reads on screen
  const dw = L.isReel ? 800 : 640;
  const urduHead = isUrdu(scene.headline);
  const dh = L.isReel ? (urduHead ? 760 : 820) : 560;
  const dx = (W - dw) / 2;
  const dy = L.isReel ? 340 : 150;
  const textTop = dy + dh + (L.isReel ? 40 : 26);
  const textBottom = L.isReel ? H - L.safeBottom - 30 : H - 90;
  const size = fitText(scene.headline, { maxW: L.innerW - 40, maxH: Math.max(150, textBottom - textTop - (scene.subtext ? 150 : 60)), max: 96, min: 42, charW: 0.52, lineH: 1.08 });
  const glow = interpolate(frame, [20, 40], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ overflow: "hidden", background: `radial-gradient(ellipse at 50% 30%, ${mix(k.night, "#ffffff", 0.08)} 0%, ${k.night} 45%, ${k.deep} 100%)` }}>
      <DoorStrip total={total} index={index} counterOf={counterOf} W={W} top={L.isReel ? 200 : 60} k={k} pop={swing} />
      {/* door frame and what is behind it */}
      <div style={{ position: "absolute", left: dx, top: dy, width: dw, height: dh, transform: `scale(${0.9 + 0.1 * arrive})`, transformOrigin: "50% 50%", perspective: 2200 }}>
        <div style={{ position: "absolute", inset: -18, borderRadius: 26, background: `linear-gradient(160deg, ${k.woodDark}, ${darken(k.woodDark, 0.4)})`, boxShadow: `0 30px 80px rgba(0,0,0,0.55), 0 0 ${60 * glow}px ${rgba(k.gold, 0.35)}` }} />
        <div style={{ position: "absolute", inset: 0, borderRadius: 16, overflow: "hidden", background: k.deep }}>
          {scene.media ? (
            <MediaFill media={scene.media} dur={dur} kenBurns="in" strength={0.06} phoneLayout="box" phoneBackdrop={`radial-gradient(circle, ${mix(k.night, k.gold, 0.15)} 0%, ${k.deep} 80%)`} />
          ) : (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Star size={dw * 0.5} color={k.gold} />
            </div>
          )}
          {/* warm light spilling out as it opens */}
          <div style={{ position: "absolute", inset: 0, background: `linear-gradient(90deg, ${rgba(k.gold, 0.35 * (1 - glow))}, transparent 60%)` }} />
        </div>
        {/* the door itself, hinged on the left */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: 16,
            transformOrigin: "0% 50%",
            transform: `rotateY(${-108 * ease}deg)`,
            backfaceVisibility: "hidden",
            background: `linear-gradient(160deg, ${k.wood} 0%, ${k.woodDark} 100%)`,
            border: `6px solid ${k.gold}`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: `inset 0 0 0 18px ${rgba("#000000", 0.12)}`,
            opacity: ease > 0.98 ? 0 : 1,
          }}
        >
          <div style={{ position: "absolute", inset: 46, borderRadius: 10, border: `3px solid ${rgba(k.gold, 0.5)}` }} />
          <div style={{ fontFamily: FONTS.display, fontSize: dw * 0.36, lineHeight: 1, color: k.cream, textShadow: `0 6px 0 ${k.woodDark}` }}>{label}</div>
          <Star size={90} color={k.gold} />
          <div style={{ position: "absolute", right: 46, top: "50%", width: 26, height: 26, borderRadius: 13, background: k.gold }} />
        </div>
      </div>
      <Snow W={W} H={H} frame={frame + index * 90} />
      {/* text under the door */}
      <div style={{ position: "absolute", left: L.side, right: L.side, top: textTop, bottom: H - textBottom, display: "flex", flexDirection: "column", justifyContent: "flex-start" }}>
        <WordReveal
          text={scene.headline}
          kind="blur"
          delay={34}
          stagger={4}
          style={{ fontFamily: FONTS.display, fontWeight: 400, fontSize: size, lineHeight: 1.08, color: k.cream, textAlign: "center", textShadow: "0 4px 24px rgba(0,0,0,0.5)", ...urduStyle(scene.headline, 1.7) }}
        />
        {scene.subtext ? (
          <FadeUp delay={44}>
            <div style={{ marginTop: 18, fontFamily: FONTS.sans, fontWeight: 500, fontSize: isUrdu(scene.subtext) ? 46 : 36, lineHeight: 1.35, color: k.gold, textAlign: "center", ...urduStyle(scene.subtext, 1.8) }}>{scene.subtext}</div>
          </FadeUp>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

export const advent: StyleDef = {
  meta: STYLE_META["advent"],
  Scene: AdventScene,
  transition: "zoom",
  transitionFrames: 12,
  darkChrome: () => true,
  cta: (pal) => {
    const k = adventColors(pal);
    return {
      background: `radial-gradient(ellipse at 50% 35%, ${mix(k.night, "#ffffff", 0.08)} 0%, ${k.night} 50%, ${k.deep} 100%)`,
      fg: k.cream,
      keywordBg: k.gold,
      keywordFg: "#1A120C",
      headingFont: FONTS.display,
      bodyFont: FONTS.sans,
      radius: 14,
      Decor: () => {
        const { width: W, height: H } = useVideoConfig();
        const frame = useCurrentFrame();
        return (
          <AbsoluteFill>
            <Snow W={W} H={H} frame={frame} n={50} seed={3} />
          </AbsoluteFill>
        );
      },
    };
  },
};
