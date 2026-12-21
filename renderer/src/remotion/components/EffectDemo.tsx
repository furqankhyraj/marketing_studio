import React, { useState } from "react";
import { AbsoluteFill, Easing, Freeze, Img, OffthreadVideo, Sequence, interpolate, useCurrentFrame } from "remotion";
import type { MediaRef, Scene } from "../../../../shared/types.ts";
import { effectInfo } from "../../../../shared/effect-demos.ts";
import type { Palette } from "../lib/color.ts";
import { FONTS } from "../lib/fonts.ts";
import { urduStyle } from "../lib/text.ts";

/**
 * A scene that PLAYS the video effect it teaches (shared/effect-demos.ts) on its own picture or clip: speed ramp, whip
 * pan, match cut, dolly zoom, rack focus, freeze frame, crash zoom. Works on photos too (the move is drawn), since
 * most scene media are stills. The headline sits on top with a chip naming the effect; narration captions stay below.
 */
export const EffectDemo: React.FC<{ scene: Scene; dur: number; pal: Palette }> = ({ scene, dur, pal }) => {
  const frame = useCurrentFrame();
  const demo = scene.demo!;
  const info = effectInfo(demo.effect);
  const a = scene.media;
  const b = demo.media2 ?? (a ? { ...a, mirror: !a.mirror, ...(a.kind === "video" ? { startSec: (a.startSec ?? 0) + 1.5 } : {}) } : undefined);
  const D = Math.max(2, dur);
  const at = Math.round(D * (info?.at ?? 0.5));
  let body: React.ReactNode = null;
  let readout: string | undefined;

  switch (demo.effect) {
    case "speed-ramp": {
      const f1 = Math.round(D * 0.35), f2 = Math.round(D * 0.7);
      const rate = frame < f1 ? 1 : frame < f2 ? 0.2 : 3;
      readout = `${rate}x`;
      if (a?.kind === "video") {
        // three takes of the clip at 1x, 0.2x and 3x, each starting where the last one stopped
        const clip = a.durationSec ? a.durationSec * 30 : Infinity;
        const need = f1 + (f2 - f1) * 0.2 + (D - f2) * 3;
        const k = Math.min(1, clip / need);
        const s0 = Math.round((a.startSec ?? 0) * 30);
        const segs = [
          { from: 0, len: f1, r: 1 * k, src: s0 },
          { from: f1, len: f2 - f1, r: 0.2 * k, src: s0 + f1 * k },
          { from: f2, len: D - f2, r: 3 * k, src: s0 + f1 * k + (f2 - f1) * 0.2 * k },
        ];
        body = segs.map((sg, i) => (
          <Sequence key={i} from={sg.from} durationInFrames={Math.max(1, sg.len)} layout="none">
            <AbsoluteFill style={{ filter: i === 2 ? "blur(1.5px) contrast(1.08)" : undefined }}>
              <Shot media={a} rate={Math.max(0.05, sg.r)} startFrom={Math.round(sg.src)} />
            </AbsoluteFill>
          </Sequence>
        ));
      } else {
        // a photo: the push-in itself ramps (steady, nearly stops, then rushes)
        const p = Math.min(frame, f1) + Math.max(0, Math.min(frame, f2) - f1) * 0.2 + Math.max(0, frame - f2) * 3;
        const total = f1 + (f2 - f1) * 0.2 + (D - f2) * 3;
        const z = 1 + 0.55 * (p / total);
        const fast = frame >= f2 ? Math.min(6, (frame - f2) * 1.2) : 0;
        body = <Shot media={a} style={{ transform: `scale(${z})`, filter: fast ? `blur(${fast}px)` : undefined }} />;
      }
      break;
    }
    case "whip-pan": {
      const s = Math.round(D * 0.4), e = Math.round(D * 0.54);
      const t = interpolate(frame, [s, e], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.bezier(0.7, 0, 0.3, 1) });
      const blur = Math.sin(t * Math.PI) * 40;
      const drift = interpolate(frame, [0, s], [0, -4], { extrapolateRight: "clamp" });
      body = (
        <>
          {t < 1 ? <AbsoluteFill style={{ transform: `translateX(${drift - t * 120}%)`, filter: blur ? `blur(${blur}px)` : undefined }}><Shot media={a} /></AbsoluteFill> : null}
          {t > 0 ? <AbsoluteFill style={{ transform: `translateX(${(1 - t) * 120}%)`, filter: blur ? `blur(${blur}px)` : undefined }}><Shot media={b} /></AbsoluteFill> : null}
          {t > 0 && t < 1 ? <AbsoluteFill style={{ background: `linear-gradient(90deg, transparent, rgba(255,255,255,${0.35 * Math.sin(t * Math.PI)}), transparent)` }} /> : null}
        </>
      );
      break;
    }
    case "match-cut": {
      const cut = at;
      const ring = interpolate(frame, [0, D], [0.9, 1.1]);
      body = (
        <>
          {frame < cut ? <Shot media={a} style={{ transform: `scale(${1.05 + 0.05 * (frame / cut)})` }} /> : <Shot media={b} style={{ transform: `scale(${1.1 - 0.05 * ((frame - cut) / Math.max(1, D - cut))})` }} />}
          <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
            <div style={{ width: 560 * ring, height: 560 * ring, borderRadius: "50%", border: `8px solid ${pal.accent}`, boxShadow: `0 0 50px ${pal.accent}`, opacity: Math.abs(frame - cut) < 3 ? 1 : 0.75 }} />
          </AbsoluteFill>
        </>
      );
      readout = frame < cut ? "shot 1" : "shot 2";
      break;
    }
    case "dolly-zoom": {
      // the background pushes in while the centre stays put: the room seems to stretch around the subject
      const t = interpolate(frame, [Math.round(D * 0.15), Math.round(D * 0.9)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) });
      const mask = "radial-gradient(ellipse 32% 22% at 50% 50%, #000 35%, transparent 100%)";
      body = (
        <>
          <Shot media={a} style={{ transform: `scale(${1 + 0.9 * t})`, filter: `blur(${t * 3}px)` }} />
          <AbsoluteFill style={{ WebkitMaskImage: mask, maskImage: mask }}>
            <Shot media={a} style={{ transform: `scale(${1 - 0.08 * t})` }} />
          </AbsoluteFill>
        </>
      );
      break;
    }
    case "rack-focus": {
      const t = interpolate(frame, [Math.round(D * 0.35), Math.round(D * 0.6)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) });
      body = (
        <>
          <Shot media={a} style={{ transform: "scale(1.08)", filter: `blur(${(1 - t) * 18}px)` }} />
          <AbsoluteFill style={{ alignItems: "flex-start", justifyContent: "flex-end", padding: "0 0 26% 6%" }}>
            <div style={{ width: "58%", aspectRatio: "4 / 5", borderRadius: 28, overflow: "hidden", transform: `rotate(-4deg) scale(${1.04 - 0.04 * t})`, filter: `blur(${t * 16}px)`, boxShadow: "0 30px 80px rgba(0,0,0,0.5)", position: "relative" }}>
              <Shot media={b} />
            </div>
          </AbsoluteFill>
        </>
      );
      readout = t < 0.5 ? "focus: front" : "focus: back";
      break;
    }
    case "freeze-frame": {
      const f = at;
      const held = Math.min(frame, f);
      const flash = frame >= f ? Math.max(0, 1 - (frame - f) / 6) : 0;
      body = (
        <>
          <AbsoluteFill style={{ transform: frame >= f ? "scale(1.04)" : undefined, filter: frame >= f ? "saturate(0.6) contrast(1.1)" : undefined }}>
            {a?.kind === "video" ? (
              frame < f ? <Shot media={a} /> : <Freeze frame={f}><Shot media={a} /></Freeze>
            ) : (
              <Shot media={a} style={{ transform: `scale(${1 + 0.3 * (held / D)}) translateX(${-6 * (held / D)}%)` }} />
            )}
          </AbsoluteFill>
          {frame >= f ? <AbsoluteFill style={{ border: `14px solid ${pal.accent}`, boxSizing: "border-box" }} /> : null}
          <AbsoluteFill style={{ background: "#fff", opacity: flash }} />
        </>
      );
      readout = frame >= f ? "❚❚ freeze" : "▶ play";
      break;
    }
    case "crash-zoom": {
      const t = interpolate(frame, [at, at + 5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.in(Easing.cubic) });
      const blur = frame >= at && frame < at + 7 ? 10 * (1 - Math.abs(frame - at - 3) / 4) : 0;
      body = <Shot media={a} style={{ transform: `scale(${1 + 0.9 * t + 0.02 * Math.sin(frame)})`, filter: blur > 0 ? `blur(${blur}px)` : undefined }} />;
      break;
    }
  }

  const head = scene.headline;
  return (
    <AbsoluteFill style={{ background: pal.deep, overflow: "hidden" }}>
      {body}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0.15) 30%, transparent 55%, rgba(0,0,0,0.45) 100%)" }} />
      <AbsoluteFill style={{ padding: "14% 7% 0", alignItems: "flex-start" }}>
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <div style={{ fontFamily: FONTS.mono, fontSize: 36, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase", color: pal.onAccent, background: pal.accent, padding: "10px 22px", borderRadius: 999 }}>
            ● {demo.label || info?.name || demo.effect}
          </div>
          {readout ? (
            <div style={{ fontFamily: FONTS.mono, fontSize: 36, fontWeight: 700, color: "#fff", border: "3px solid rgba(255,255,255,0.8)", padding: "8px 18px", borderRadius: 999, background: "rgba(0,0,0,0.35)" }}>{readout}</div>
          ) : null}
        </div>
        {head ? (
          <div style={{ marginTop: 28, fontFamily: FONTS.condensed, fontSize: head.length > 22 ? 84 : 104, lineHeight: 1.0, color: "#fff", textShadow: "0 6px 30px rgba(0,0,0,0.6)", maxWidth: "92%", ...urduStyle(head, 1.5) }}>{head}</div>
        ) : null}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** One shot, full-bleed cover. */
const Shot: React.FC<{ media?: MediaRef; style?: React.CSSProperties; rate?: number; startFrom?: number }> = ({ media, style, rate, startFrom }) => {
  const [failed, setFailed] = useState(false);
  if (!media?.src || failed) return <AbsoluteFill style={{ background: "#222", ...style }} />;
  const css: React.CSSProperties = { width: "100%", height: "100%", objectFit: "cover", objectPosition: "50% 30%", ...(media.mirror ? { transform: "scaleX(-1)" } : {}) };
  return (
    <AbsoluteFill style={{ ...style }}>
      {media.kind === "video" ? (
        <OffthreadVideo src={media.src} muted playbackRate={rate ?? 1} startFrom={startFrom ?? (media.startSec ? Math.round(media.startSec * 30) : undefined)} style={css} onError={() => setFailed(true)} />
      ) : (
        <Img src={media.src} maxRetries={1} delayRenderTimeoutInMilliseconds={20000} style={css} onError={() => setFailed(true)} />
      )}
    </AbsoluteFill>
  );
};
