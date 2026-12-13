// Hook openers: short scenes played before scene 1 (see shared/opener.ts for the timing both sides agree on).
//  - Countdown: anticipation. A projectile creeps towards a target while a counter runs down.
//  - Spill: pattern break. Paint leaves the post it belongs to, crosses the app chrome and lands on the headline.
import React, { useState } from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { BrandStyleRef, ReelOpener } from "../../../../shared/types.ts";
import { countdownValue, openerTimeline } from "../../../../shared/opener.ts";
import type { Palette } from "../lib/color.ts";
import { contrast, darken, lighten, readable } from "../lib/color.ts";
import { FONTS } from "../lib/fonts.ts";
import { BeforeAfter, Beads, CommentHook, FakeOut, Ink, Light, Loading, Message, PromptHook, QuizTap, RealOrAi, SearchHook } from "./OpenerScenes.tsx";

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const ease = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** deterministic 0..1 noise */
const rnd = (i: number, salt = 0) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const PAPER = "#F7F4EE";
const INK = "#1C1B19";

const SafeImg: React.FC<{ src?: string; style: React.CSSProperties; fallback?: React.ReactNode }> = ({ src, style, fallback = null }) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <>{fallback}</>;
  return <Img src={src} style={style} onError={() => setFailed(true)} />;
};

// ------------------------------------------------------------------ countdown
const Bullet: React.FC<{ kind: "bullet" | "dart" }> = ({ kind }) =>
  kind === "dart" ? (
    <svg width={230} height={60} viewBox="0 0 230 60">
      <defs>
        <linearGradient id="dartBody" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f2f2f2" />
          <stop offset="0.5" stopColor="#9a9a9a" />
          <stop offset="1" stopColor="#4d4d4d" />
        </linearGradient>
      </defs>
      <path d="M0 8 L46 26 L46 34 L0 52 L14 30 Z" fill="#D8412F" />
      <rect x="44" y="24" width="96" height="12" rx="6" fill="url(#dartBody)" />
      <path d="M138 26 L228 30 L138 34 Z" fill="#2b2b2b" />
    </svg>
  ) : (
    <svg width={170} height={56} viewBox="0 0 170 56">
      <defs>
        <linearGradient id="brass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F6D58A" />
          <stop offset="0.45" stopColor="#C8913A" />
          <stop offset="1" stopColor="#6E4A16" />
        </linearGradient>
        <linearGradient id="copper" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F0B487" />
          <stop offset="0.5" stopColor="#B86A3A" />
          <stop offset="1" stopColor="#6B3519" />
        </linearGradient>
      </defs>
      <rect x="0" y="6" width="8" height="44" rx="2" fill="#7A5520" />
      <rect x="6" y="8" width="92" height="40" rx="4" fill="url(#brass)" />
      <rect x="92" y="8" width="5" height="40" fill="rgba(0,0,0,0.22)" />
      <path d="M97 8 C132 8 158 18 170 28 C158 38 132 48 97 48 Z" fill="url(#copper)" />
    </svg>
  );

const Can: React.FC<{ name: string }> = ({ name }) => {
  const words = name.toUpperCase().split(/\s+/).filter(Boolean).slice(0, 3);
  const longest = Math.max(1, ...words.map((w) => w.length));
  const fs = Math.max(16, Math.min(40, Math.floor(196 / (longest * 0.84))));
  return (
    <svg width={260} height={400} viewBox="0 0 260 400">
      <defs>
        <linearGradient id="canBody" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#050505" />
          <stop offset="0.22" stopColor="#3a3a3a" />
          <stop offset="0.36" stopColor="#111" />
          <stop offset="0.8" stopColor="#0a0a0a" />
          <stop offset="0.93" stopColor="#3c3c3c" />
          <stop offset="1" stopColor="#060606" />
        </linearGradient>
        <linearGradient id="canRim" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8a8a8a" />
          <stop offset="0.3" stopColor="#fafafa" />
          <stop offset="0.6" stopColor="#b9b9b9" />
          <stop offset="1" stopColor="#6f6f6f" />
        </linearGradient>
      </defs>
      <path d="M34 26 Q130 6 226 26 L236 44 L24 44 Z" fill="url(#canRim)" />
      <rect x="18" y="42" width="224" height="318" rx="16" fill="url(#canBody)" />
      <path d="M24 358 L236 358 L226 384 Q130 398 34 384 Z" fill="url(#canRim)" />
      {words.map((w, i) => (
        <text
          key={i}
          x="130"
          y={200 - ((words.length - 1) * (fs + 12)) / 2 + i * (fs + 12)}
          textAnchor="middle"
          dominantBaseline="middle"
          fill="#f4f4f4"
          fontFamily="Inter, Arial, sans-serif"
          fontWeight={300}
          fontSize={fs}
          letterSpacing={fs * 0.22}
        >
          {w}
        </text>
      ))}
    </svg>
  );
};

const Balloon: React.FC<{ color: string }> = ({ color }) => (
  <svg width={300} height={470} viewBox="0 0 300 470">
    <defs>
      <radialGradient id="balloon" cx="0.36" cy="0.3" r="0.8">
        <stop offset="0" stopColor={lighten(color, 0.45)} />
        <stop offset="0.35" stopColor={color} />
        <stop offset="1" stopColor={darken(color, 0.45)} />
      </radialGradient>
    </defs>
    <path d="M150 350 C150 400 142 430 150 470" stroke="#555" strokeWidth="2" fill="none" />
    <path d="M138 340 L162 340 L150 356 Z" fill={darken(color, 0.3)} />
    <ellipse cx="150" cy="180" rx="134" ry="165" fill="url(#balloon)" />
    <ellipse cx="100" cy="100" rx="26" ry="40" fill="rgba(255,255,255,0.42)" transform="rotate(-28 100 100)" />
  </svg>
);

const CropMarks: React.FC<{ color: string }> = ({ color }) => {
  const m = 56;
  const l = 46;
  const s: React.CSSProperties = { position: "absolute", borderColor: color, borderStyle: "solid", width: l, height: l };
  return (
    <>
      <div style={{ ...s, left: m, top: m + 60, borderWidth: "3px 0 0 3px" }} />
      <div style={{ ...s, right: m, top: m + 60, borderWidth: "3px 3px 0 0" }} />
      <div style={{ ...s, left: m, bottom: m + 60, borderWidth: "0 0 3px 3px" }} />
      <div style={{ ...s, right: m, bottom: m + 60, borderWidth: "0 3px 3px 0" }} />
    </>
  );
};

const Countdown: React.FC<{ opener: ReelOpener; brand: BrandStyleRef; pal: Palette }> = ({ opener, brand, pal }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const k = width / 1080;
  const projectile = opener.projectile === "dart" ? "dart" : "bullet";
  const target = opener.target === "balloon" || opener.target === "image" ? opener.target : "can";
  const accent = contrast(pal.accent, PAPER) >= 2 ? pal.accent : contrast(pal.primary, PAPER) >= 2 ? pal.primary : "#E2572B";

  // slow motion: fast at first, then it creeps. It only arrives at impactAt.
  const u = clamp01(t / tl.impactAt);
  const rem = Math.pow(1 - u, 2.4);
  const cx = 640;
  const cy = 800;
  const targetHalf = target === "balloon" ? 132 : target === "image" ? 150 : 112;
  const tipEnd = cx - targetHalf;
  const tip = tipEnd - (tipEnd + 120) * rem;
  const projW = projectile === "dart" ? 230 : 170;
  const zoom = 1 + 0.42 * ease(u);
  const hit = t >= tl.impactAt;
  const since = t - tl.impactAt;
  const count = countdownValue(t, tl.impactAt);
  const countColor = count <= 10 ? "#D8412F" : count <= 30 ? accent : INK;

  const inText = t >= tl.textAt;
  const tx = t - tl.textAt;
  const secs = Math.max(1, Math.round(tl.textAt));
  const reveal = (opener.reveal?.trim() || `You just watched a ${projectile} for {seconds} seconds.`).replace(/\{seconds\}/gi, String(secs));
  const payoff = opener.payoff?.trim() || `A ${projectile} that doesn't exist.`;
  const showPayoff = tx >= 1.15;
  const m = reveal.match(/^(.*?)(\bfor\b.*)$/i);
  const [l1, l2] = m && m[1].trim() ? [m[1].trim(), m[2].trim()] : ["", reveal];

  const label = (opener.label?.trim() || (target === "balloon" ? "FRAMES TO POP" : "FRAMES TO IMPACT")).toUpperCase();
  const blink = Math.floor(t * 2) % 2 === 0;
  const shards = hit ? [...Array(26)].map((_, i) => i) : [];

  return (
    <AbsoluteFill style={{ background: PAPER, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: 1080, height: 1920, transform: `scale(${k})`, transformOrigin: "0 0" }}>
        {/* faint grid */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            backgroundImage: "linear-gradient(rgba(0,0,0,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(0,0,0,0.035) 1px, transparent 1px)",
            backgroundSize: "120px 120px",
          }}
        />
        <CropMarks color="rgba(0,0,0,0.35)" />
        <div style={{ position: "absolute", top: 132, left: 0, right: 0, textAlign: "center", fontFamily: FONTS.mono, fontSize: 26, letterSpacing: 6, color: "rgba(0,0,0,0.6)" }}>
          <span style={{ color: "#D8412F", opacity: blink ? 1 : 0.25 }}>●</span> WATCHING {Math.min(t, tl.impactAt).toFixed(1)}s
        </div>

        {/* stage (slow push-in on the target) */}
        <div style={{ position: "absolute", inset: 0, transform: `scale(${zoom})`, transformOrigin: `${cx}px ${cy}px` }}>
          {/* shadow */}
          <div
            style={{
              position: "absolute",
              left: cx - 150,
              top: cy + (target === "balloon" ? 300 : 196),
              width: 300,
              height: 34,
              borderRadius: "50%",
              background: "radial-gradient(ellipse, rgba(0,0,0,0.22), rgba(0,0,0,0) 70%)",
              opacity: hit ? 0 : 1,
            }}
          />
          {/* target */}
          {!hit || since < 0.05 ? (
            <div style={{ position: "absolute", left: cx, top: cy, transform: "translate(-50%, -50%)" }}>
              {target === "balloon" ? (
                <div style={{ marginTop: 110 }}>
                  <Balloon color={accent} />
                </div>
              ) : target === "image" ? (
                <SafeImg
                  src={opener.media?.src || brand.logoUrl}
                  style={{ width: 300, height: 300, objectFit: "cover", borderRadius: 36, boxShadow: "0 30px 60px rgba(0,0,0,0.25)" }}
                  fallback={<Can name={brand.name} />}
                />
              ) : (
                <Can name={brand.name} />
              )}
            </div>
          ) : null}
          {/* burst */}
          {shards.map((i) => {
            const ang = rnd(i, 1) * Math.PI * 2;
            const sp = 380 + rnd(i, 2) * 900;
            const d = sp * since;
            const sz = 14 + rnd(i, 3) * 46;
            return (
              <div
                key={i}
                style={{
                  position: "absolute",
                  left: cx + Math.cos(ang) * d + 60 * since,
                  top: cy + Math.sin(ang) * d + 900 * since * since,
                  width: sz,
                  height: sz * (0.4 + rnd(i, 4)),
                  background: target === "balloon" ? accent : i % 3 === 0 ? "#cfcfcf" : "#151515",
                  transform: `rotate(${rnd(i, 5) * 360 + since * 900 * (rnd(i, 6) - 0.5)}deg)`,
                  borderRadius: target === "balloon" ? "40% 60% 30% 70%" : 3,
                }}
              />
            );
          })}
          {/* trail + projectile */}
          {!hit ? (
            <>
              <div
                style={{
                  position: "absolute",
                  left: tip - projW - 520,
                  top: cy - 2,
                  width: 520,
                  height: 4,
                  background: "linear-gradient(90deg, rgba(0,0,0,0), rgba(0,0,0,0.16))",
                  opacity: 0.35 + 0.65 * rem,
                }}
              />
              <div style={{ position: "absolute", left: tip - projW, top: cy - (projectile === "dart" ? 30 : 28) }}>
                <Bullet kind={projectile} />
              </div>
            </>
          ) : null}
        </div>

        {/* counter */}
        <div style={{ position: "absolute", left: 0, right: 0, top: 1190, textAlign: "center", opacity: inText ? 1 - clamp01(tx / 0.25) : 1 }}>
          <div style={{ fontFamily: FONTS.mono, fontSize: 24, letterSpacing: 8, color: "rgba(0,0,0,0.5)" }}>{label}</div>
          <div style={{ fontFamily: FONTS.mono, fontWeight: 400, fontSize: 150, lineHeight: 1.1, letterSpacing: 6, color: countColor }}>{String(count).padStart(3, "0")}</div>
        </div>

        {/* reveal */}
        {inText && !hit ? (
          <div style={{ position: "absolute", left: 70, right: 70, top: 1190, textAlign: "center", fontFamily: FONTS.sans, color: INK }}>
            {!showPayoff ? (
              <div style={{ opacity: clamp01((tx - 0.15) / 0.3), transform: `translateY(${lerp(24, 0, ease((tx - 0.15) / 0.4))}px)` }}>
                {l1 ? <div style={{ fontSize: 46, fontWeight: 400, color: "rgba(0,0,0,0.6)" }}>{l1}</div> : null}
                <div style={{ fontSize: 78, fontWeight: 800, lineHeight: 1.15, marginTop: 8 }}>{l2}</div>
              </div>
            ) : (
              <div style={{ opacity: clamp01((tx - 1.15) / 0.25), transform: `translateY(${lerp(24, 0, ease((tx - 1.15) / 0.4))}px)`, fontSize: 78, fontWeight: 800, lineHeight: 1.15 }}>
                {payoff}
              </div>
            )}
          </div>
        ) : null}
      </div>
      {/* impact flash */}
      {hit ? <AbsoluteFill style={{ background: "#fff", opacity: interpolate(since, [0, 0.06, 0.35], [0.95, 0.8, 0], { extrapolateRight: "clamp" }) }} /> : null}
    </AbsoluteFill>
  );
};

// ------------------------------------------------------------------ spill
const Spill: React.FC<{ opener: ReelOpener; brand: BrandStyleRef; pal: Palette; headline: string }> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const k = width / 1080;
  const paint = contrast(pal.accent, "#EFEDE8") >= 1.6 ? pal.accent : pal.primary;
  const onPaint = readable(paint, ["#ffffff", "#111111"]);
  const handle = (brand.handle || brand.name).replace(/^@/, "").replace(/\s+/g, "").toLowerCase();
  const text = (opener.text?.trim() || headline || brand.name).trim();
  const size = text.length > 60 ? 64 : text.length > 34 ? 78 : 96;

  // frames of the mock feed
  const X = 70;
  const W = 940;
  const topY = 250;
  const topH = 560;
  const barH = 190;
  const botY = topY + topH + barH;
  const botH = 620;
  const lipX = 540;
  const lipY = topY + topH - 150;
  const landY = botY + botH / 2;

  // the stream: waits a beat, then falls and lands at textAt
  const fall = ease(clamp01((t - 0.35) / (tl.textAt - 0.35)));
  const headY = lerp(lipY, landY, Math.pow(fall, 1.6));
  const swell = 1 + 0.08 * Math.sin(t * 9);
  const pool = ease(clamp01((t - tl.textAt) / (tl.impactAt - tl.textAt)));
  const poolTop = clamp01(t / 0.5);
  const filled = clamp01((pool - 0.35) / 0.5);

  const Heart = (
    <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8">
      <path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.400 2.800 4.500 6.500 4.500c2 0 3.600 1.100 5.500 3.300 1.900-2.200 3.500-3.300 5.500-3.300 3.700 0 5.600 3.900 4.100 7.300C19.500 16.400 12 21 12 21z" />
    </svg>
  );
  const Bubble = (
    <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8">
      <path d="M21 11.500a8.500 8.500 0 0 1-12.600 7.400L3 20.500l1.700-5.100A8.500 8.500 0 1 1 21 11.500z" />
    </svg>
  );
  const Plane = (
    <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8">
      <path d="M22 3L10.500 13.500M22 3l-7 19-4.500-8.500L2 9z" />
    </svg>
  );

  return (
    <AbsoluteFill style={{ background: "#0C0C0E", overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: 1080, height: 1920, transform: `scale(${k})`, transformOrigin: "0 0" }}>
        {/* post 1: the picture the paint belongs to */}
        <div style={{ position: "absolute", left: X, top: topY, width: W, height: topH, background: "linear-gradient(180deg, #F3F1EC, #DEDBD4)", overflow: "hidden", borderRadius: "28px 28px 0 0" }}>
          <SafeImg
            src={opener.media?.src}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
            fallback={
              // a tipped cup with the brand initial
              <svg width={W} height={topH} viewBox={`0 0 ${W} ${topH}`} style={{ position: "absolute", inset: 0 }}>
                <g transform={`translate(${lipX - 250} ${topH - 370}) rotate(-62 200 150)`}>
                  <path d="M70 20 L330 20 L290 300 L110 300 Z" fill="rgba(255,255,255,0.55)" stroke="rgba(0,0,0,0.18)" strokeWidth="4" />
                  <ellipse cx="200" cy="20" rx="130" ry="20" fill="rgba(255,255,255,0.7)" stroke="rgba(0,0,0,0.18)" strokeWidth="4" />
                  <text x="200" y="190" textAnchor="middle" fontFamily="Inter, Arial, sans-serif" fontWeight={800} fontSize="120" fill={paint} opacity="0.9">
                    {(brand.name || "B").slice(0, 1).toUpperCase()}
                  </text>
                </g>
              </svg>
            }
          />
        </div>
        {/* app chrome between the two posts */}
        <div style={{ position: "absolute", left: X, top: topY + topH, width: W, height: barH, background: "#000", color: "#fff", fontFamily: FONTS.sans, padding: "22px 30px", boxSizing: "border-box" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 26 }}>
            {Heart}
            <span style={{ fontSize: 28, fontWeight: 600, marginLeft: -14 }}>18.8K</span>
            {Bubble}
            <span style={{ fontSize: 28, fontWeight: 600, marginLeft: -14 }}>2,548</span>
            {Plane}
          </div>
          <div style={{ marginTop: 20, display: "flex", alignItems: "center", gap: 16, fontSize: 28 }}>
            <div style={{ width: 52, height: 52, borderRadius: "50%", background: paint, color: onPaint, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800 }}>
              {(brand.name || "B").slice(0, 1).toUpperCase()}
            </div>
            <span style={{ fontWeight: 700 }}>{handle}</span>
          </div>
        </div>
        {/* post 2: where the paint should never reach */}
        <div style={{ position: "absolute", left: X, top: botY, width: W, height: botH, background: "linear-gradient(180deg, #EFEDE8, #E2DFD8)", borderRadius: "0 0 28px 28px" }} />

        {/* the paint (gooey: blur + threshold joins the shapes into one liquid) */}
        <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: "absolute", left: 0, top: 0 }}>
          <defs>
            <filter id="goo" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="14" result="b" />
              <feColorMatrix in="b" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -11" />
            </filter>
          </defs>
          <g filter="url(#goo)" fill={paint}>
            {/* puddle under the cup, inside post 1 */}
            <ellipse cx={lipX + 40} cy={lipY + 20} rx={300 * poolTop} ry={64 * poolTop} />
            <ellipse cx={lipX + 150} cy={lipY - 6} rx={150 * poolTop} ry={40 * poolTop} />
            {/* the stream that leaves the frame */}
            <rect x={lipX - 30} y={lipY} width={60} height={Math.max(0, headY - lipY)} rx={30} />
            <ellipse cx={lipX} cy={headY} rx={46 * swell} ry={58 / swell} />
            <ellipse cx={lipX - 8} cy={lerp(lipY, headY, 0.45)} rx={36} ry={52} />
            {/* the pool that fills post 2 */}
            <ellipse cx={lipX} cy={landY} rx={Math.max(0.01, 470 * pool)} ry={Math.max(0.01, 250 * pool)} />
            <ellipse cx={lipX - 260 * pool} cy={landY + 120 * pool} rx={Math.max(0.01, 150 * pool)} ry={Math.max(0.01, 90 * pool)} />
            <ellipse cx={lipX + 280 * pool} cy={landY - 100 * pool} rx={Math.max(0.01, 140 * pool)} ry={Math.max(0.01, 84 * pool)} />
          </g>
        </svg>

        {/* headline: waits in outline, then the paint gives it its colour */}
        <div
          style={{
            position: "absolute",
            left: X + 60,
            width: W - 120,
            top: botY,
            height: botH,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            fontFamily: FONTS.heavy,
            fontWeight: 900,
            fontSize: size,
            lineHeight: 1.08,
            color: filled > 0.5 ? onPaint : "rgba(0,0,0,0.16)",
            transform: `scale(${1 + 0.06 * Math.sin(Math.PI * filled)})`,
          }}
        >
          {text}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const Opener: React.FC<{ opener: ReelOpener; brand: BrandStyleRef; pal: Palette; headline: string }> = ({ opener, brand, pal, headline }) =>
  opener.kind === "fakeout" ? (
    <FakeOut opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "beads" ? (
    <Beads opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "loading" ? (
    <Loading opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "light" ? (
    <Light opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "ink" ? (
    <Ink opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "message" ? (
    <Message opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "prompt" ? (
    <PromptHook opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "beforeafter" ? (
    <BeforeAfter opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "realai" ? (
    <RealOrAi opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "comment" ? (
    <CommentHook opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "quiz" ? (
    <QuizTap opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "search" ? (
    <SearchHook opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : opener.kind === "spill" ? (
    <Spill opener={opener} brand={brand} pal={pal} headline={headline} />
  ) : (
    <Countdown opener={opener} brand={brand} pal={pal} />
  );
