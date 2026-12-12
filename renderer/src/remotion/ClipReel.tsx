// ClipReel: a vertical clip cut from a long video (server/src/clips.ts). The server pre-cuts and reframes the
// segment to 1080x1920 with ffmpeg (fill-blur / center-crop / split); this composition plays it (muted — the server
// masters the clip audio afterwards) and adds animated word captions, a hook title bar, the brand logo bug and a
// progress bar. Urdu text uses the shared Lateef / RTL handling.
import React, { useMemo, useState } from "react";
import { AbsoluteFill, Composition, Img, OffthreadVideo, interpolate, spring, useCurrentFrame, useVideoConfig, type CalculateMetadataFunction } from "remotion";
import type { ClipLine, ClipReelSpec } from "../../../shared/types.ts";
import { makePalette, ensureContrast } from "./lib/color.ts";
import { Captions, type CaptionWord } from "./components/Captions.tsx";
import { LogoBug } from "./components/Brand.tsx";
import { FONTS, loadUrduFonts } from "./lib/fonts.ts";
import { isRecitation, isUrdu, urduStyle } from "./lib/text.ts";

export type ClipReelInput = ClipReelSpec & { videoSrc: string };
export interface ClipReelProps {
  spec: ClipReelInput;
  [key: string]: unknown;
}

export const clipFrames = (spec: Pick<ClipReelSpec, "startMs" | "endMs">, fps: number) =>
  Math.max(1, Math.round((Math.max(1000, (spec.endMs ?? 0) - (spec.startMs ?? 0)) / 1000) * fps));

/** Hook title bar: white card with a brand-colour accent, springs in, stays on screen. */
const HookTitle: React.FC<{ text: string; accent: string; top: number }> = ({ text, accent, top }) => {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const s = spring({ frame: frame - 3, fps, config: { damping: 14, mass: 0.6 } });
  const urdu = isUrdu(text);
  const len = text.length;
  const size = urdu ? (len > 40 ? 52 : 62) : len > 60 ? 50 : len > 38 ? 58 : 68;
  return (
    <div style={{ position: "absolute", top, left: 60, right: 60, display: "flex", justifyContent: "center", zIndex: 60, opacity: interpolate(s, [0, 0.5], [0, 1], { extrapolateRight: "clamp" }), transform: `translateY(${(1 - s) * -30}px) scale(${interpolate(s, [0, 1], [0.94, 1])})` }}>
      <div style={{ maxWidth: width - 120, background: "#ffffff", borderRadius: 26, padding: urdu ? "6px 34px 14px" : "20px 34px", boxShadow: "0 14px 44px rgba(0,0,0,0.35)", borderBottom: `10px solid ${accent}` }}>
        <div
          dir={urdu ? "rtl" : undefined}
          style={{
            fontFamily: urdu ? FONTS.urdu : FONTS.heavy,
            fontWeight: urdu ? 700 : 900,
            fontSize: size,
            lineHeight: 1.12,
            color: "#111111",
            textAlign: "center",
            letterSpacing: urdu ? 0 : -0.5,
            ...urduStyle(text, 2.0),
          }}
        >
          {text}
        </div>
      </div>
    </div>
  );
};

const ProgressBar: React.FC<{ color: string }> = ({ color }) => {
  const frame = useCurrentFrame();
  const { durationInFrames, width } = useVideoConfig();
  const w = (frame / Math.max(1, durationInFrames - 1)) * width;
  return (
    <div style={{ position: "absolute", left: 0, top: 0, height: 10, width: "100%", background: "rgba(255,255,255,0.18)", zIndex: 80 }}>
      <div style={{ height: "100%", width: w, background: color }} />
    </div>
  );
};

// ---- Translate & rebrand (spec.lines): the new lines, the dark band behind them, the brand end card ----
const GOLD = "#E8CF8E";

/** The lines showing now, stacked in one block (a line fades in and out over 0.3 s), in the brand's Urdu/Arabic font. */
const RebrandLines: React.FC<{ lines: ClipLine[]; look: "card" | "glow" }> = ({ lines, look }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const fade = Math.max(1, Math.round(fps * 0.3));
  const shown = lines
    .map((line) => {
      const a = Math.round((line.startMs / 1000) * fps);
      const b = Math.round((line.endMs / 1000) * fps);
      return { line, o: interpolate(frame, [a, a + fade, b - fade, b], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) };
    })
    .filter((x) => x.o > 0);
  if (!shown.length) return null;
  const base = Math.min(width, height);
  return (
    <AbsoluteFill style={{ justifyContent: look === "glow" ? "flex-start" : "center", alignItems: "center", flexDirection: "column", paddingTop: look === "glow" ? height * 0.6 : 0, paddingLeft: width * 0.08, paddingRight: width * 0.08, zIndex: 40 }}>
      {shown.map(({ line, o }, i) => {
        const ur = isUrdu(line.text);
        const font = ur ? (isRecitation(line.text) ? FONTS.arabic : FONTS.urdu) : FONTS.serif;
        const size = base * (look === "glow" ? 0.085 : line.text.length > 60 ? 0.07 : 0.085);
        const color = look === "glow" ? "#8EC5FF" : line.gold ? GOLD : "#F4EEDF";
        const shadow = look === "glow" ? "0 0 10px rgba(64,150,255,.9), 0 0 26px rgba(64,150,255,.8), 0 3px 10px #000" : `0 3px 14px rgba(0,0,0,.95)${line.gold ? ", 0 0 18px rgba(232,207,142,.45)" : ""}`;
        return (
          <div key={i} dir={ur ? "rtl" : undefined} style={{ opacity: o, fontFamily: font, fontWeight: 700, fontSize: size, lineHeight: ur ? 1.6 : 1.25, color, textShadow: shadow, textAlign: "center", textWrap: "balance", ...(ur ? urduStyle(line.text, 1.6) : {}) }}>
            {line.text}
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

/** A feathered dark, blurred band behind the lines while any line shows (hides burnt-in text under it). */
const LineBand: React.FC<{ lines: ClipLine[]; look: "card" | "glow" }> = ({ lines, look }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = (frame / fps) * 1000;
  const on = Math.max(0, ...lines.map((l) => Math.min(1, (t - l.startMs + 300) / 300, (l.endMs + 300 - t) / 300)));
  if (on <= 0) return null;
  const [y0, y1] = look === "glow" ? [0.55, 0.82] : [0.12, 0.9];
  const mask = `linear-gradient(180deg, transparent ${y0 * 100}%, #000 ${(y0 + 0.06) * 100}%, #000 ${(y1 - 0.06) * 100}%, transparent ${y1 * 100}%)`;
  return <AbsoluteFill style={{ backdropFilter: "blur(18px) brightness(0.45)", WebkitMaskImage: mask, maskImage: mask, opacity: on, zIndex: 30 }} />;
};

/** The brand's closing card: logo, the line (e.g. the dhikr), the name and the website, on the brand colour. */
const RebrandEnd: React.FC<{ brand: ClipReelSpec["brand"]; line?: string; atMs: number }> = ({ brand, line, atMs }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const a = Math.round((atMs / 1000) * fps);
  if (frame < a) return null;
  const o = interpolate(frame, [a, a + 10], [0, 1], { extrapolateRight: "clamp" });
  const u = Math.min(width, height) / 1080;
  const c = brand.colors?.primary || "#7C2418";
  const lineUr = !!line && isUrdu(line);
  return (
    <AbsoluteFill style={{ opacity: o, zIndex: 80, background: `radial-gradient(ellipse at 50% 40%, ${c} 0%, ${c} 45%, #1a0805 100%)`, justifyContent: "center", alignItems: "center", color: "#FAF1E6", textAlign: "center" }}>
      {brand.logoUrl ? <Img src={brand.logoUrl} style={{ width: 230 * u, height: 230 * u, borderRadius: "50%", objectFit: "cover", boxShadow: "0 8px 30px rgba(0,0,0,.4)", marginBottom: 30 * u, background: "#fff" }} /> : null}
      {line ? <div dir={lineUr ? "rtl" : undefined} style={{ fontFamily: lineUr ? (isRecitation(line) ? FONTS.arabic : FONTS.urdu) : FONTS.serif, fontSize: 64 * u, color: GOLD, lineHeight: 1.5, padding: `0 ${60 * u}px`, marginBottom: 16 * u }}>{line}</div> : null}
      <div style={{ fontFamily: FONTS.serif, fontSize: 70 * u, letterSpacing: "0.04em" }}>{brand.name}</div>
      {brand.website ? <div style={{ marginTop: 34 * u, fontFamily: FONTS.sans, fontWeight: 700, fontSize: 32 * u, letterSpacing: "0.08em", background: "#FAF1E6", color: c, padding: `${10 * u}px ${34 * u}px`, borderRadius: 999 }}>{brand.website}</div> : null}
    </AbsoluteFill>
  );
};

export const ClipReel: React.FC<ClipReelProps> = ({ spec }) => {
  const { fps, height, durationInFrames } = useVideoConfig();
  const pal = useMemo(() => makePalette(spec.brand?.colors), [spec.brand?.colors]);
  const [urdu] = useState(() => {
    const u = isUrdu(JSON.stringify([spec.hookTitle, spec.captions?.slice(0, 40), spec.lines, spec.endCard]));
    if (u) loadUrduFonts(spec.language, JSON.stringify([spec.hookTitle, spec.captions?.slice(0, 40), spec.lines?.slice(0, 20)]), spec.brand?.scriptFonts);
    return u;
  });
  const [videoFailed, setVideoFailed] = useState(false);
  const words: CaptionWord[] = useMemo(
    () =>
      (spec.captions ?? [])
        .filter((c) => c && typeof c.text === "string" && c.text.trim())
        .map((c) => ({ text: c.text.trim(), start: Math.max(0, (c.startMs / 1000) * fps), end: Math.max((c.startMs / 1000) * fps + 1, (c.endMs / 1000) * fps) }))
        .sort((a, b) => a.start - b.start),
    [spec.captions, fps],
  );
  const accent = ensureContrast(pal.pop, "#ffffff", 2.2);
  const brand = spec.brand ?? { name: "Brand", colors: pal };
  // Layout-aware placement. fill-blur: the 16:9 video sits in the middle third, title above it, captions below it.
  // split: captions on the seam between the two halves. center-crop: title near the top, captions lower third.
  const titleTop = spec.layout === "split" ? Math.round(height * 0.14) : spec.layout === "center-crop" ? Math.round(height * 0.15) : Math.round(height * 0.17);
  const captionShift = spec.layout === "split" ? -(height * 0.69 - height * 0.47) : 0;

  return (
    <AbsoluteFill style={{ background: "#0b0b0f" }} className={urdu ? "smcp-urdu" : undefined}>
      {spec.videoSrc && !videoFailed ? (
        <OffthreadVideo src={spec.videoSrc} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={() => setVideoFailed(true)} />
      ) : (
        <AbsoluteFill style={{ background: `linear-gradient(160deg, ${pal.primary}, ${pal.deep})` }} />
      )}
      {spec.lines?.length ? (
        <>
          <LineBand lines={spec.lines} look={spec.lineLook ?? "card"} />
          <RebrandLines lines={spec.lines} look={spec.lineLook ?? "card"} />
        </>
      ) : null}
      {spec.showProgress !== false ? <ProgressBar color={accent} /> : null}
      <LogoBug brand={brand} pal={pal} onDark position="top-left" />
      {spec.hookTitle ? <HookTitle text={spec.hookTitle} accent={accent} top={titleTop} /> : null}
      {spec.captionStyle && words.length ? (
        <AbsoluteFill style={{ transform: captionShift ? `translateY(${captionShift}px)` : undefined }}>
          <Captions words={words} styleId={spec.captionStyle} pal={pal} maxFrame={durationInFrames} />
        </AbsoluteFill>
      ) : null}
      {spec.endCard ? <RebrandEnd brand={brand} line={spec.endCard.line} atMs={spec.endCard.atMs} /> : null}
    </AbsoluteFill>
  );
};

const SAMPLE_CLIP: ClipReelInput = {
  engine: "clip",
  width: 1080,
  height: 1920,
  fps: 30,
  source: { name: "sample.mp4" },
  startMs: 0,
  endMs: 6000,
  layout: "fill-blur",
  captionStyle: "white-pill",
  hookTitle: "The biggest pricing mistake beginners make",
  showProgress: true,
  brand: { name: "Saqqa Academy", handle: "@saqqa.academy", colors: { primary: "#0f766e", secondary: "#0f172a", accent: "#f59e0b", background: "#ffffff", text: "#0f172a" } },
  captions: [
    { text: "Here", startMs: 300, endMs: 600 },
    { text: "is", startMs: 600, endMs: 800 },
    { text: "the", startMs: 800, endMs: 1000 },
    { text: "biggest", startMs: 1000, endMs: 1500 },
    { text: "mistake.", startMs: 1500, endMs: 2200 },
  ],
  videoSrc: "",
};

const clipMetadata: CalculateMetadataFunction<ClipReelProps> = ({ props }) => {
  const fps = Math.max(1, Math.min(60, Math.round(Number(props.spec.fps) || 30)));
  const even = (n: unknown, d: number) => {
    const v = Math.round(Number(n) || d);
    return Math.max(2, v - (v % 2));
  };
  return { fps, width: even(props.spec.width, 1080), height: even(props.spec.height, 1920), durationInFrames: clipFrames(props.spec, fps) };
};

/** Registered in Root.tsx. */
export const ClipReelComposition: React.FC = () => (
  <Composition
    id="ClipReel"
    component={ClipReel}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={180}
    defaultProps={{ spec: SAMPLE_CLIP } as ClipReelProps}
    calculateMetadata={clipMetadata}
  />
);
