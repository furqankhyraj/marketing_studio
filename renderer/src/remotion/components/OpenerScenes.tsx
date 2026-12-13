// The Studio's own hook openers (see shared/opener.ts for the timing the renderer and the sound bed agree on).
//  - FakeOut: pattern break. The reel scrolls itself away to the next post, then snaps back: "Not yet."
//  - Beads:   anticipation. The last beads of a tasbih cross one at a time; the final one hesitates.
//  - Loading: anticipation + payoff. A bar stalls at 99% until the missing piece drops in.
import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import type { BrandStyleRef, ReelOpener } from "../../../../shared/types.ts";
import { beadPlan, beadState, loadingPercent, openerTimeline } from "../../../../shared/opener.ts";
import type { Palette } from "../lib/color.ts";
import { contrast, darken, ensureContrast, lighten, readable, rgba } from "../lib/color.ts";
import { FONTS } from "../lib/fonts.ts";
import { isUrdu as isUrduText, urduStyle } from "../lib/text.ts";
import { MediaFill } from "./Media.tsx";

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const easeOut = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
const easeIn = (t: number) => Math.pow(clamp01(t), 3);
const easeInOut = (t: number) => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const backOut = (t: number, c = 1.1) => {
  const x = clamp01(t) - 1;
  return 1 + (c + 1) * x * x * x + c * x * x;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const fit = (text: string, sizes: [number, number][], base: number) => sizes.find(([max]) => text.length <= max)?.[1] ?? base;

type Props = { opener: ReelOpener; brand: BrandStyleRef; pal: Palette; headline: string };
const Stage: React.FC<{ bg: string; children: React.ReactNode }> = ({ bg, children }) => {
  const { width } = useVideoConfig();
  return (
    <AbsoluteFill style={{ background: bg, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: 1080, height: 1920, transform: `scale(${width / 1080})`, transformOrigin: "0 0" }}>{children}</div>
    </AbsoluteFill>
  );
};

// ------------------------------------------------------------------ fake-out
const RAIL_ICONS = [
  "M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.8 4.5 6.5 4.5c2 0 3.600 1.100 5.500 3.300 1.900-2.200 3.500-3.300 5.500-3.300 3.700 0 5.600 3.900 4.100 7.300C19.500 16.400 12 21 12 21z",
  "M21 11.500a8.500 8.500 0 0 1-12.600 7.400L3 20.500l1.700-5.100A8.500 8.500 0 1 1 21 11.500z",
  "M22 3L10.500 13.500M22 3l-7 19-4.500-8.500L2 9z",
];
const Rail: React.FC<{ color: string }> = ({ color }) => (
  <div style={{ position: "absolute", right: 44, top: 1150, display: "flex", flexDirection: "column", gap: 54, alignItems: "center" }}>
    {RAIL_ICONS.map((d, i) => (
      <svg key={i} width="62" height="62" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.7" strokeLinejoin="round">
        <path d={d} />
      </svg>
    ))}
  </div>
);

export const FakeOut: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const bg = pal.deep;
  const fg = readable(bg, ["#ffffff", "#111111"]);
  const hot = contrast(pal.accent, bg) >= 3 ? pal.accent : ensureContrast(pal.pop, bg, 3);
  const onHot = readable(hot, ["#111111", "#ffffff"]);
  const text = (opener.text?.trim() || headline || brand.name).trim();
  const stamp = opener.reveal?.trim() || "Not yet.";
  const payoff = opener.payoff?.trim() || "You almost scrolled past this.";
  const handle = (brand.handle || brand.name).replace(/^@/, "").replace(/\s+/g, "").toLowerCase();

  // the feed leaves by itself, waits on the next post, then is pulled back
  const up = easeInOut((t - tl.textAt) / 0.42);
  const back = t >= tl.impactAt ? backOut((t - tl.impactAt) / 0.4) : 0;
  const y = -1920 * (up - back);
  const stampT = t - tl.impactAt - 0.3;
  const shake = stampT > 0 ? Math.sin(stampT * 70) * 14 * Math.exp(-stampT * 9) : 0;
  const thumbIn = clamp01((t - (tl.textAt - 0.28)) / 0.14);
  const thumbOut = clamp01((t - (tl.textAt + 0.44)) / 0.2);
  const shimmer = ((t * 0.9) % 1) * 1400 - 300;
  const size = fit(text, [[22, 128], [40, 108], [70, 88]], 72);
  const bar = (w: number, h = 26): React.CSSProperties => ({ width: w, height: h, borderRadius: h / 2, background: "rgba(255,255,255,0.1)" });

  return (
    <Stage bg={bg}>
      <div style={{ position: "absolute", left: 0, top: 0, width: 1080, transform: `translate(${shake}px, ${y}px)` }}>
        {/* this reel */}
        <div style={{ position: "absolute", left: 0, top: 0, width: 1080, height: 1920, background: `radial-gradient(120% 80% at 30% 20%, ${lighten(bg, 0.12)}, ${bg} 60%, ${darken(bg, 0.3)})` }}>
          <div style={{ position: "absolute", left: 70, top: 150, display: "flex", alignItems: "center", gap: 22, fontFamily: FONTS.sans, color: fg }}>
            <div style={{ width: 84, height: 84, borderRadius: "50%", background: hot, color: onHot, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 40 }}>
              {(brand.name || "B").slice(0, 1).toUpperCase()}
            </div>
            <div style={{ fontSize: 36, fontWeight: 600 }}>{handle}</div>
          </div>
          <div
            style={{
              position: "absolute",
              left: 80,
              right: 170,
              top: 560,
              height: 720,
              display: "flex",
              alignItems: "center",
              fontFamily: FONTS.heavy,
              fontWeight: 900,
              fontSize: size,
              lineHeight: 1.06,
              color: fg,
              opacity: stampT > 0 ? 1 - clamp01(stampT / 0.12) : 1,
              ...urduStyle(text, 1.9),
            }}
          >
            {text}
          </div>
          <Rail color={rgba(fg, 0.85)} />
          {/* the stamp */}
          {stampT > 0 ? (
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: 700,
                display: "flex",
                justifyContent: "center",
                transform: `rotate(-5deg) scale(${lerp(2.6, 1, easeOut(stampT / 0.16))})`,
                opacity: clamp01(stampT / 0.06),
              }}
            >
              <div
                style={{
                  background: hot,
                  color: onHot,
                  fontFamily: FONTS.heavy,
                  fontWeight: 900,
                  fontSize: fit(stamp, [[9, 190], [16, 130]], 96),
                  lineHeight: 1,
                  padding: "34px 56px 40px",
                  borderRadius: 26,
                  boxShadow: "0 30px 80px rgba(0,0,0,0.45)",
                  ...urduStyle(stamp, 1.7),
                }}
              >
                {stamp}
              </div>
            </div>
          ) : null}
          {stampT > 0.5 ? (
            <div
              style={{
                position: "absolute",
                left: 90,
                right: 90,
                top: 1100,
                textAlign: "center",
                fontFamily: FONTS.sans,
                fontWeight: 600,
                fontSize: fit(payoff, [[34, 68], [60, 56]], 46),
                lineHeight: 1.25,
                color: fg,
                opacity: clamp01((stampT - 0.5) / 0.25),
                transform: `translateY(${lerp(30, 0, easeOut((stampT - 0.5) / 0.35))}px)`,
                ...urduStyle(payoff, 2),
              }}
            >
              {payoff}
            </div>
          ) : null}
        </div>
        {/* the next post: still loading, nothing to see there */}
        <div style={{ position: "absolute", left: 0, top: 1920, width: 1080, height: 1920, background: "#0D0D10", overflow: "hidden" }}>
          <div style={{ position: "absolute", left: 70, top: 150, display: "flex", alignItems: "center", gap: 22 }}>
            <div style={{ width: 84, height: 84, borderRadius: "50%", background: "rgba(255,255,255,0.1)" }} />
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={bar(260)} />
              <div style={bar(170, 20)} />
            </div>
          </div>
          <div style={{ position: "absolute", left: 70, top: 330, width: 800, height: 1040, borderRadius: 36, background: "rgba(255,255,255,0.06)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg width="150" height="150" viewBox="0 0 24 24" fill="rgba(255,255,255,0.14)">
              <path d="M8 5v14l11-7z" />
            </svg>
          </div>
          <div style={{ position: "absolute", left: 70, top: 1440, display: "flex", flexDirection: "column", gap: 22 }}>
            <div style={bar(640)} />
            <div style={bar(480)} />
            <div style={bar(300)} />
          </div>
          <Rail color="rgba(255,255,255,0.22)" />
          <div style={{ position: "absolute", top: 0, left: shimmer, width: 320, height: 1920, background: "linear-gradient(90deg, rgba(255,255,255,0), rgba(255,255,255,0.05), rgba(255,255,255,0))", transform: "skewX(-12deg)" }} />
        </div>
      </div>
      {/* the thumb nobody moved */}
      <div
        style={{
          position: "absolute",
          left: 610,
          top: lerp(1400, 560, up),
          width: 120,
          height: 120,
          borderRadius: "50%",
          background: "rgba(255,255,255,0.22)",
          border: "4px solid rgba(255,255,255,0.55)",
          opacity: thumbIn * (1 - thumbOut),
          transform: `scale(${lerp(1.3, 1, thumbIn)})`,
        }}
      />
    </Stage>
  );
};

// ------------------------------------------------------------------ beads
const P0 = [-90, 700];
const P1 = [540, 1250];
const P2 = [1170, 700];
const onStrand = (s: number): [number, number] => {
  const a = (1 - s) * (1 - s);
  const b = 2 * s * (1 - s);
  const c = s * s;
  return [a * P0[0] + b * P1[0] + c * P2[0], a * P0[1] + b * P1[1] + c * P2[1]];
};

export const Beads: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const plan = beadPlan(opener);
  const { done, p, sinceLanding } = beadState(plan, t);
  const bg = pal.deep;
  const fg = readable(bg, ["#FBF6EA", "#1b1b1b"]);
  const bead = contrast(pal.secondary, bg) >= 2.2 ? pal.secondary : contrast(pal.accent, bg) >= 2.2 ? pal.accent : "#C9A45C";
  const count = plan.from + done;
  const landed = t >= tl.impactAt;
  const since = t - tl.impactAt;
  const text = opener.text?.trim() || "SubhanAllah";
  const payoff = opener.payoff?.trim() || headline || brand.name;
  const label = (opener.label?.trim() || `of ${plan.to}`).toUpperCase();

  const DS = 0.058;
  const SL = 0.37;
  const SR = 0.63;
  const R = 36;
  const moving = !landed && done < plan.moves.length;
  const makeRoom = clamp01((p - 0.8) / 0.2);
  const closeIn = clamp01(p / 0.3);
  const left = [...Array(8)].map((_, j) => onStrand(SL - (j + (moving ? makeRoom : 0)) * DS));
  const rightCount = Math.max(0, plan.moves.length - done - (moving ? 1 : 0));
  const right = [...Array(rightCount)].map((_, j) => onStrand(SR + (j + (moving ? 1 - closeIn : 0)) * DS));
  const mover = moving ? onStrand(lerp(SR, SL, p)) : undefined;
  const pop = 1 + 0.14 * Math.exp(-Math.max(0, sinceLanding) * 9);
  const glow = landed ? easeOut(since / 0.5) : 0;
  const end = onStrand(SL);

  return (
    <Stage bg={bg}>
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(90% 60% at 50% 46%, ${lighten(bg, 0.14 + 0.1 * glow)}, ${bg} 55%, ${darken(bg, 0.4)})` }} />
      {/* the count */}
      <div style={{ position: "absolute", left: 0, right: 0, top: 250, textAlign: "center", color: landed ? lighten(bead, 0.25 * glow) : fg, fontFamily: FONTS.soft, fontWeight: 700, fontSize: 330, lineHeight: 1, transform: `scale(${pop})` }}>
        {count}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 610, textAlign: "center", color: rgba(fg, 0.55), fontFamily: FONTS.mono, fontSize: 30, letterSpacing: 10 }}>{label}</div>

      <svg width={1080} height={1920} viewBox="0 0 1080 1920" style={{ position: "absolute", left: 0, top: 0 }}>
        <defs>
          <radialGradient id="beadFill" cx="0.34" cy="0.3" r="0.8">
            <stop offset="0" stopColor={lighten(bead, 0.55)} />
            <stop offset="0.4" stopColor={bead} />
            <stop offset="1" stopColor={darken(bead, 0.55)} />
          </radialGradient>
          <radialGradient id="beadHot" cx="0.34" cy="0.3" r="0.8">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="0.45" stopColor={lighten(bead, 0.4)} />
            <stop offset="1" stopColor={darken(bead, 0.3)} />
          </radialGradient>
          <filter id="beadGlow" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="22" />
          </filter>
        </defs>
        <path d={`M${P0[0]} ${P0[1]} Q${P1[0]} ${P1[1]} ${P2[0]} ${P2[1]}`} stroke={rgba(fg, 0.4)} strokeWidth={4} fill="none" />
        {left.map(([x, y], j) => (
          <g key={"l" + j}>
            <ellipse cx={x + 6} cy={y + R + 14} rx={R * 0.8} ry={8} fill="rgba(0,0,0,0.25)" />
            <circle cx={x} cy={y} r={R} fill={j === 0 && sinceLanding < 0.6 ? "url(#beadHot)" : "url(#beadFill)"} opacity={0.55 + 0.45 * Math.max(glow, 1 - j * 0.09)} />
          </g>
        ))}
        {right.map(([x, y], j) => (
          <g key={"r" + j}>
            <ellipse cx={x + 6} cy={y + R + 14} rx={R * 0.8} ry={8} fill="rgba(0,0,0,0.25)" />
            <circle cx={x} cy={y} r={R} fill="url(#beadFill)" />
          </g>
        ))}
        {mover ? (
          <g>
            <circle cx={mover[0]} cy={mover[1]} r={R + 26} fill={lighten(bead, 0.3)} opacity={0.35} filter="url(#beadGlow)" />
            <circle cx={mover[0]} cy={mover[1]} r={R + 4} fill="url(#beadHot)" />
          </g>
        ) : null}
        {landed ? (
          <>
            <circle cx={end[0]} cy={end[1]} r={R + 520 * easeOut(since / 0.9)} fill="none" stroke={lighten(bead, 0.4)} strokeWidth={5} opacity={1 - clamp01(since / 0.9)} />
            <circle cx={end[0]} cy={end[1]} r={R + 280 * easeOut(since / 0.7)} fill="none" stroke={lighten(bead, 0.4)} strokeWidth={3} opacity={0.7 * (1 - clamp01(since / 0.7))} />
          </>
        ) : null}
      </svg>

      {/* what the count was for */}
      {landed ? (
        <>
          <div
            style={{
              position: "absolute",
              left: 80,
              right: 80,
              top: 1210,
              textAlign: "center",
              color: fg,
              fontFamily: FONTS.soft,
              fontWeight: 700,
              fontSize: fit(text.replace(/[ً-ٰٟ]/g, ""), [[14, 150], [26, 104]], 76),
              lineHeight: 1.15,
              opacity: clamp01((since - 0.12) / 0.3),
              transform: `translateY(${lerp(26, 0, easeOut((since - 0.12) / 0.45))}px)`,
              ...urduStyle(text, 1.7),
            }}
          >
            {text}
          </div>
          <div
            style={{
              position: "absolute",
              left: 100,
              right: 100,
              top: 1480,
              textAlign: "center",
              color: rgba(fg, 0.82),
              fontFamily: FONTS.sans,
              fontWeight: 400,
              fontSize: fit(payoff, [[36, 54], [64, 46]], 40),
              lineHeight: 1.3,
              opacity: clamp01((since - 0.6) / 0.3),
              ...urduStyle(payoff, 2),
            }}
          >
            {payoff}
          </div>
        </>
      ) : null}
    </Stage>
  );
};

// ------------------------------------------------------------------ loading
export const Loading: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const bg = "#0E1116";
  const fg = "#F4F6FA";
  const hot = ensureContrast(pal.accent, bg, 3.2);
  const onHot = readable(hot, ["#0E1116", "#ffffff"]);
  const pct = loadingPercent(t, tl);
  const done = t >= tl.impactAt;
  const since = t - tl.impactAt;
  const stalled = t >= tl.textAt && !done;
  const label = (opener.label?.trim() || "Loading").toUpperCase();
  const stuck = opener.reveal?.trim() || "Stuck at 99%.";
  const piece = opener.text?.trim() || "+1%";
  const payoff = opener.payoff?.trim() || headline || brand.name;

  // the bar: everything but a notch at the end fills by itself
  const X = 130;
  const W = 820;
  const H = 48;
  const Y = 1120;
  const NOTCH = 104;
  const fillW = (W - NOTCH - 8) * Math.min(1, pct / 99);
  // someone knocks on it twice while it is stuck
  const knocks = [tl.textAt + 0.55, tl.textAt + 0.95].filter((kT) => kT < tl.impactAt - 1);
  const shudder = knocks.reduce((a, kT) => (t > kT ? a + Math.sin((t - kT) * 60) * 12 * Math.exp(-(t - kT) * 10) : a), 0);
  // the missing piece: arrives above the notch, hangs, drops in
  const arrive = easeOut((t - (tl.impactAt - 1)) / 0.5);
  const drop = easeIn((t - (tl.impactAt - 0.28)) / 0.28);
  const chipW = lerp(Math.max(220, piece.length * 46 + 90), NOTCH, drop);
  const chipH = lerp(108, H, drop);
  const chipCx = lerp(Math.min(1080 - 40 - chipW / 2, X + W - NOTCH / 2), X + W - NOTCH / 2, drop);
  const chipCy = lerp(lerp(-140, Y - 96, arrive), Y + H / 2, drop);
  const dots = ".".repeat(1 + (Math.floor(t * 3) % 3));
  const stuckIn = clamp01((t - tl.textAt - 0.25) / 0.3);

  return (
    <Stage bg={bg}>
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(80% 50% at 50% 48%, ${rgba(hot, done ? 0.2 * (1 - clamp01(since / 1.2)) + 0.08 : 0.05)}, rgba(0,0,0,0) 70%)` }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 590, textAlign: "center", fontFamily: FONTS.mono, fontSize: 32, letterSpacing: 8, color: rgba(fg, 0.6), ...urduStyle(label, 1.8) }}>
        {label}
        {done ? "" : dots}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 660, textAlign: "center", fontFamily: FONTS.heavy, fontWeight: 900, fontSize: 300, lineHeight: 1, color: done ? hot : fg, transform: `scale(${done ? 1 + 0.12 * Math.exp(-since * 7) : 1})` }}>
        {pct}
        <span style={{ fontSize: 130, marginLeft: 8 }}>%</span>
      </div>
      {/* bar */}
      <div style={{ position: "absolute", left: X + shudder, top: Y, width: W, height: H, borderRadius: H / 2, background: "rgba(255,255,255,0.1)" }}>
        <div style={{ position: "absolute", left: 4, top: 4, width: done ? W - 8 : fillW, height: H - 8, borderRadius: (H - 8) / 2, background: hot, boxShadow: done ? `0 0 ${60 * Math.exp(-since * 2) + 14}px ${rgba(hot, 0.8)}` : "none" }} />
        {!done ? (
          <div
            style={{
              position: "absolute",
              right: 4,
              top: 4,
              width: NOTCH - 8,
              height: H - 8,
              boxSizing: "border-box",
              borderRadius: (H - 8) / 2,
              border: `3px dashed ${rgba(fg, stalled ? 0.35 + 0.3 * Math.abs(Math.sin(t * 4)) : 0.25)}`,
            }}
          />
        ) : null}
      </div>
      {/* the piece */}
      {!done && t > tl.impactAt - 1 ? (
        <div
          style={{
            position: "absolute",
            left: chipCx - chipW / 2,
            top: chipCy - chipH / 2,
            width: chipW,
            height: chipH,
            borderRadius: chipH / 2,
            background: hot,
            color: onHot,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: FONTS.heavy,
            fontWeight: 900,
            fontSize: /[؀-ۿ]/.test(piece) ? 66 : 50,
            boxShadow: `0 20px 50px ${rgba(hot, 0.45)}`,
            transform: `rotate(${lerp(-10, 0, arrive) + Math.sin(t * 5) * 2 * (1 - drop)}deg)`,
            overflow: "hidden",
            whiteSpace: "nowrap",
            ...urduStyle(piece, 1.6),
          }}
        >
          <span style={{ opacity: 1 - clamp01(drop * 1.6) }}>{piece}</span>
        </div>
      ) : null}
      {/* lines */}
      {!done ? (
        <div
          style={{
            position: "absolute",
            left: 90,
            right: 90,
            top: 1290,
            textAlign: "center",
            fontFamily: FONTS.sans,
            fontWeight: 600,
            fontSize: fit(stuck, [[30, 62], [56, 52]], 44),
            lineHeight: 1.25,
            color: rgba(fg, 0.9),
            opacity: stuckIn,
            transform: `translateY(${lerp(20, 0, easeOut((t - tl.textAt - 0.25) / 0.4))}px)`,
            ...urduStyle(stuck, 2),
          }}
        >
          {stuck}
        </div>
      ) : (
        <div
          style={{
            position: "absolute",
            left: 80,
            right: 80,
            top: 1280,
            textAlign: "center",
            fontFamily: FONTS.heavy,
            fontWeight: 900,
            fontSize: fit(payoff, [[24, 92], [44, 76]], 60),
            lineHeight: 1.12,
            color: fg,
            opacity: clamp01((since - 0.1) / 0.25),
            transform: `translateY(${lerp(28, 0, easeOut((since - 0.1) / 0.4))}px)`,
            ...urduStyle(payoff, 1.9),
          }}
        >
          {payoff}
        </div>
      )}
    </Stage>
  );
};

// ------------------------------------------------------------------ light (noor crack)
// Story hook: a dark wall, a thin crack of light runs down it, opens, and the hook line comes out of the light.
const CRACK = [0, 0.07, -0.05, 0.09, -0.03, 0.06, -0.08, 0.04, 0.0]; // x offsets (share of width) down the crack
export const Light: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const glow = brand.colors?.accent && contrast(brand.colors.accent, "#0b0a08") > 3 ? brand.colors.accent : "#F5C76B";
  const draw = easeInOut(t / Math.max(0.3, tl.textAt * 0.75)); // the crack runs down
  const open = easeOut((t - tl.textAt) / Math.max(0.2, tl.impactAt - tl.textAt)); // and opens
  const flash = t >= tl.impactAt ? Math.exp(-(t - tl.impactAt) * 5) : 0;
  const line = opener.text?.trim() || headline || brand.name;
  const payoff = opener.payoff?.trim();
  const pts = CRACK.map((dx, i) => [540 + dx * 1080, 260 + (i / (CRACK.length - 1)) * 1400] as const);
  const len = pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join(" ");
  const wide = 4 + 22 * open; // the core stays a crack; the glow around it does the opening
  const textIn = clamp01((t - tl.textAt - 0.1) / 0.5);
  return (
    <Stage bg="#0b0a08">
      {/* stone: soft blocks */}
      <div style={{ position: "absolute", inset: 0, opacity: 0.55, backgroundImage: "linear-gradient(rgba(255,255,255,0.05) 2px, transparent 2px), linear-gradient(90deg, rgba(255,255,255,0.04) 2px, transparent 2px)", backgroundSize: "270px 150px, 270px 300px", backgroundPosition: "0 0, 135px 0" }} />
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(60% 45% at 50% 50%, ${rgba(glow, 0.06 + 0.3 * open)}, rgba(0,0,0,0.85) 75%)` }} />
      <svg width="1080" height="1920" style={{ position: "absolute", inset: 0 }}>
        <defs>
          <filter id="lightBlur" x="-100%" y="-20%" width="300%" height="140%"><feGaussianBlur stdDeviation={10 + 30 * open} /></filter>
        </defs>
        <path d={d} fill="none" stroke={glow} strokeWidth={wide * 3 + 140 * open} strokeLinejoin="round" strokeLinecap="round" opacity={0.55 * Math.max(draw, 0.2)} filter="url(#lightBlur)" strokeDasharray={len} strokeDashoffset={len * (1 - draw)} />
        <path d={d} fill="none" stroke="#FFF8E7" opacity={1 - 0.55 * textIn} strokeWidth={wide} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - draw)} />
      </svg>
      {/* dust in the light */}
      {[...Array(18)].map((_, i) => {
        const x = 540 + Math.sin(i * 12.9) * (60 + 160 * open);
        const y = 1700 - (((t * (40 + (i % 5) * 18)) + i * 97) % 1500);
        return <div key={i} style={{ position: "absolute", left: x, top: y, width: 6, height: 6, borderRadius: 3, background: "#FFF3D6", opacity: 0.5 * open * (0.4 + 0.6 * ((i * 7) % 3) / 2) }} />;
      })}
      <div style={{ position: "absolute", left: 80, right: 80, top: 820, textAlign: "center", fontFamily: FONTS.heavy, fontWeight: 900, fontSize: fit(line, [[18, 96], [32, 78], [50, 64]], 54), lineHeight: 1.15, color: "#FFFDF6", textShadow: `0 3px 14px rgba(0,0,0,0.95), 0 0 40px rgba(0,0,0,0.7), 0 0 90px ${rgba(glow, 0.6)}`, opacity: textIn, filter: `blur(${(1 - textIn) * 14}px)`, transform: `scale(${lerp(0.86, 1, easeOut(textIn))})`, ...urduStyle(line, 1.7) }}>
        {line}
      </div>
      {payoff ? (
        <div style={{ position: "absolute", left: 100, right: 100, top: 1240, textAlign: "center", fontFamily: FONTS.sans, fontWeight: 600, fontSize: 48, color: rgba("#FFF8E7", 0.9), opacity: clamp01((t - tl.impactAt) / 0.3), ...urduStyle(payoff, 1.8) }}>{payoff}</div>
      ) : null}
      <div style={{ position: "absolute", inset: 0, background: "#FFF8E7", opacity: flash * 0.85 }} />
    </Stage>
  );
};

// ------------------------------------------------------------------ ink (calligraphy writes itself)
// Dhikr hook: the Arabic words are traced in gold ink stroke by stroke, fill, shine, then the line under them.
// Sacred text is only ever drawn and lit, never glitched or torn.
export const Ink: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const bg = "#0d0b09";
  const gold = "#E7C47A";
  const word = opener.text?.trim() || headline || brand.name;
  const payoff = opener.payoff?.trim() || headline;
  const trace = easeInOut(t / Math.max(0.4, tl.textAt)); // outline is drawn
  const fill = easeOut((t - tl.textAt * 0.8) / Math.max(0.2, tl.impactAt - tl.textAt * 0.8));
  const shine = clamp01((t - tl.impactAt) / 0.7);
  const size = fit(word, [[8, 230], [14, 190], [24, 160], [40, 130]], 100);
  const DASH = 2600;
  const nib = 1 - trace; // the moving glint follows the trace
  return (
    <Stage bg={bg}>
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(55% 35% at 50% 44%, ${rgba(gold, 0.08 + 0.14 * fill)}, rgba(0,0,0,0) 70%)` }} />
      {/* paper grain */}
      <div style={{ position: "absolute", inset: 0, opacity: 0.08, backgroundImage: "repeating-linear-gradient(0deg, #fff 0 1px, transparent 1px 4px)" }} />
      <svg width="1080" height="1920" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
        <defs>
          <linearGradient id="inkShine" x1="0" x2="1" y1="0" y2="0">
            <stop offset={Math.max(0, shine - 0.15)} stopColor={gold} />
            <stop offset={shine} stopColor="#FFF6DA" />
            <stop offset={Math.min(1, shine + 0.15)} stopColor={gold} />
          </linearGradient>
        </defs>
        <text x="540" y="850" textAnchor="middle" direction="rtl" fontFamily={FONTS.arabic} fontSize={size} fill={fill > 0 ? "url(#inkShine)" : "none"} fillOpacity={fill} stroke={gold} strokeWidth={3} strokeDasharray={DASH} strokeDashoffset={DASH * nib} style={{ filter: `drop-shadow(0 0 ${12 + 20 * fill}px ${rgba(gold, 0.45)})` }}>
          {word}
        </text>
      </svg>
      {/* a thin rule draws under the word */}
      <div style={{ position: "absolute", left: 540 - 260 * fill, width: 520 * fill, top: 960, height: 3, background: `linear-gradient(90deg, transparent, ${gold}, transparent)` }} />
      {payoff ? (
        <div style={{ position: "absolute", left: 90, right: 90, top: 1020, textAlign: "center", fontFamily: FONTS.sans, fontWeight: 700, fontSize: fit(payoff, [[24, 62], [44, 52]], 44), lineHeight: 1.3, color: "#F7EEDB", opacity: clamp01((t - tl.impactAt) / 0.35), transform: `translateY(${lerp(18, 0, easeOut((t - tl.impactAt) / 0.4))}px)`, ...urduStyle(payoff, 1.8) }}>
          {payoff}
        </div>
      ) : null}
    </Stage>
  );
};

// ------------------------------------------------------------------ message (notification drop)
// Everyday-dua hook: a phone lock screen, a chat notification drops in ("Ammi: beta ye dua parh lo"),
// a second one nudges, then the message opens into the reel. A generic chat icon, no app's logo.
export const Message: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const from = opener.label?.trim() || "Ammi ❤️";
  const msg = opener.text?.trim() || headline || brand.name;
  const nudge = opener.reveal?.trim();
  const payoff = opener.payoff?.trim();
  const drop = backOut((t - tl.textAt) / 0.45, 1.3);
  const second = nudge ? backOut((t - tl.textAt - 0.9) / 0.4, 1.2) : 0;
  const tap = easeInOut((t - tl.impactAt) / Math.max(0.2, tl.dur - tl.impactAt));
  const bg = pal.deep;
  const green = "#25A35A";
  const card = (y: number, title: string, body: string, k: number, key: string) => (
    <div key={key} style={{ position: "absolute", left: lerp(48, 0, tap), right: lerp(48, 0, tap), top: lerp(y, 0, tap), minHeight: lerp(0, 1920, tap), borderRadius: lerp(44, 0, tap), padding: "34px 38px", background: `rgba(245,245,247,${lerp(0.9, 1, tap)})`, boxShadow: "0 24px 60px rgba(0,0,0,0.35)", transform: `translateY(${lerp(-260, 0, k)}px)`, opacity: clamp01(k * 2), display: "flex", gap: 28, alignItems: "flex-start", boxSizing: "border-box" }}>
      <div style={{ width: 92, height: 92, borderRadius: 24, background: green, flex: "none", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg width="56" height="56" viewBox="0 0 24 24" fill="#fff"><path d="M12 3C6.5 3 2 6.9 2 11.6c0 2.4 1.2 4.6 3.1 6.1L4.3 21l3.9-1.9c1.2.4 2.5.6 3.8.6 5.5 0 10-3.9 10-8.6S17.5 3 12 3z" /></svg>
      </div>
      <div style={{ flex: 1, minWidth: 0, color: "#111" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.sans, fontSize: 34, color: "#6b6b70" }}>
          <span>Messages</span>
          <span>now</span>
        </div>
        <div style={{ fontFamily: FONTS.sans, fontWeight: 700, fontSize: 44, marginTop: 6, ...urduStyle(title, 1.6) }}>{title}</div>
        <div style={{ fontFamily: FONTS.sans, fontSize: fit(body, [[40, 46], [80, 40]], 36), lineHeight: 1.3, marginTop: 6, ...urduStyle(body, 1.9) }}>{body}</div>
        {tap > 0.6 ? <div style={{ marginTop: 220, fontFamily: FONTS.heavy, fontWeight: 900, fontSize: fit(payoff || body, [[30, 80], [60, 64]], 56), lineHeight: 1.25, opacity: clamp01((tap - 0.6) / 0.3), ...urduStyle(payoff || body, 1.7) }}>{payoff || body}</div> : null}
      </div>
    </div>
  );
  return (
    <Stage bg={bg}>
      <div style={{ position: "absolute", inset: 0, background: `linear-gradient(180deg, ${lighten(bg, 0.12)}, ${darken(bg, 0.25)})` }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 300, textAlign: "center", fontFamily: FONTS.sans, fontWeight: 300, fontSize: 210, color: "rgba(255,255,255,0.92)", letterSpacing: -4 }}>11:47</div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 260, textAlign: "center", fontFamily: FONTS.sans, fontSize: 40, color: "rgba(255,255,255,0.75)" }}>Friday</div>
      {nudge && second > 0 && tap === 0 ? card(1110, from, nudge, second, "b") : null}
      {t >= tl.textAt ? card(760, from, msg, drop, "a") : null}
    </Stage>
  );
};

// ------------------------------------------------------------------ creator / tech hooks
const accentOf = (brand: BrandStyleRef, fallback = "#7C5CFF") => {
  const a = brand.colors?.accent || brand.colors?.primary;
  return a && contrast(a, "#0B0B10") > 2.5 ? a : fallback;
};
const Headline: React.FC<{ text: string; top: number; accent: string; opacity: number; y?: number; size?: number }> = ({ text, top, accent, opacity, y = 0, size }) => (
  <div style={{ position: "absolute", left: 70, right: 70, top, textAlign: "center", fontFamily: FONTS.heavy, fontWeight: 900, fontSize: size ?? fit(text, [[16, 104], [28, 88], [44, 72]], 60), lineHeight: 1.08, letterSpacing: -1, color: "#fff", textShadow: `0 6px 30px rgba(0,0,0,0.85), 0 0 60px ${rgba(accent, 0.45)}`, opacity, transform: `translateY(${y}px)`, ...urduStyle(text, 1.6) }}>
    {text}
  </div>
);

// prompt → result: a prompt types itself into an AI chat box, Enter, and the result bursts out
export const PromptHook: React.FC<Props> = ({ opener, brand, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const accent = accentOf(brand);
  const prompt = opener.text?.trim() || headline || brand.name;
  const payoff = opener.payoff?.trim();
  const typed = Math.round(prompt.length * clamp01((t - 0.15) / Math.max(0.3, tl.textAt - 0.25)));
  const sent = clamp01((t - tl.textAt) / 0.15);
  const burst = easeOut((t - tl.impactAt) / 0.45);
  const flash = t >= tl.impactAt ? Math.exp(-(t - tl.impactAt) * 7) : 0;
  const caret = Math.floor(t * 3) % 2 === 0 && t < tl.textAt;
  const boxY = lerp(880, 1480, burst);
  return (
    <Stage bg="#0B0B10">
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(70% 45% at 50% 45%, ${rgba(accent, 0.18 + 0.25 * burst)}, rgba(0,0,0,0) 70%)` }} />
      <div style={{ position: "absolute", inset: 0, opacity: 0.25, backgroundImage: "radial-gradient(rgba(255,255,255,0.18) 1.5px, transparent 1.5px)", backgroundSize: "44px 44px" }} />
      {/* the result */}
      <div style={{ position: "absolute", left: lerp(240, 90, burst), right: lerp(240, 90, burst), top: lerp(700, 330, burst), height: lerp(0, 1050, burst), borderRadius: 48, overflow: "hidden", opacity: burst > 0 ? 1 : 0, boxShadow: `0 0 120px ${rgba(accent, 0.6)}`, border: `3px solid ${rgba(accent, 0.8)}`, background: `linear-gradient(135deg, ${accent}, ${darken(accent, 0.5)})` }}>
        {opener.media ? <MediaFill media={opener.media} dur={tl.dur * fps} kenBurns="in" strength={0.08} /> : null}
        <div style={{ position: "absolute", left: 0, right: 0, top: `${lerp(0, 110, burst)}%`, height: 160, background: `linear-gradient(180deg, transparent, ${rgba("#ffffff", 0.35)}, transparent)` }} />
      </div>
      {payoff ? <Headline text={payoff} top={lerp(330, 150, burst)} accent={accent} opacity={burst} size={fit(payoff, [[16, 92], [28, 78], [44, 64]], 56)} /> : null}
      {/* the chat box */}
      <div style={{ position: "absolute", left: 70, right: 70, top: boxY, minHeight: 170, borderRadius: 44, padding: "36px 150px 36px 44px", background: "rgba(28,28,36,0.96)", border: `2px solid ${rgba(accent, 0.35 + 0.5 * sent)}`, boxShadow: `0 20px 60px rgba(0,0,0,0.5), 0 0 ${40 * sent}px ${rgba(accent, 0.6)}`, boxSizing: "border-box", transform: `scale(${1 - 0.04 * Math.sin(Math.PI * clamp01((t - tl.textAt) / 0.25))})` }}>
        <div style={{ fontFamily: FONTS.sans, fontSize: fit(prompt, [[40, 50], [80, 42], [140, 36]], 32), lineHeight: 1.35, color: "#F2F2F7", ...urduStyle(prompt, 1.8) }}>
          {prompt.slice(0, typed)}
          <span style={{ display: "inline-block", width: 4, height: 48, marginLeft: 4, verticalAlign: "middle", background: accent, opacity: caret ? 1 : 0 }} />
        </div>
        <div style={{ position: "absolute", right: 30, bottom: 30, width: 96, height: 96, borderRadius: 48, background: sent > 0 ? accent : "rgba(255,255,255,0.12)", display: "flex", alignItems: "center", justifyContent: "center", transform: `scale(${1 + 0.25 * Math.sin(Math.PI * sent)})` }}>
          <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
        </div>
      </div>
      {t < tl.impactAt && t > tl.textAt ? (
        <div style={{ position: "absolute", left: 0, right: 0, top: 1120, display: "flex", justifyContent: "center", gap: 22 }}>
          {[0, 1, 2].map((i) => <div key={i} style={{ width: 26, height: 26, borderRadius: 13, background: accent, opacity: 0.35 + 0.65 * Math.abs(Math.sin(t * 9 - i * 0.8)) }} />)}
        </div>
      ) : null}
      <div style={{ position: "absolute", inset: 0, background: "#fff", opacity: flash * 0.7 }} />
    </Stage>
  );
};

// before / after: a slider wipes from the dull "before" to the "after"
export const BeforeAfter: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const accent = accentOf(brand, "#FFD43B");
  const hook = opener.text?.trim() || headline || brand.name;
  const wipe = easeInOut((t - tl.textAt) / Math.max(0.3, tl.impactAt - tl.textAt));
  const x = lerp(1080, 0, wipe);
  const pop = backOut((t - tl.impactAt) / 0.35, 1.6);
  const chip = (label: string, side: "l" | "r", on: number) => (
    <div style={{ position: "absolute", top: 1560, [side === "l" ? "left" : "right"]: 60, padding: "16px 34px", borderRadius: 40, fontFamily: FONTS.heavy, fontWeight: 900, fontSize: 44, letterSpacing: 2, background: side === "l" ? "rgba(0,0,0,0.6)" : accent, color: side === "l" ? "#fff" : readable(accent, ["#111111", "#ffffff"]), opacity: on, transform: `scale(${0.6 + 0.4 * on})`, ...urduStyle(label, 1.3) } as React.CSSProperties}>
      {label}
    </div>
  );
  const fallback = <div style={{ position: "absolute", inset: 0, background: `linear-gradient(160deg, ${pal.deep}, ${accent})` }} />;
  return (
    <Stage bg="#111">
      {opener.before ? (
        <MediaFill media={opener.before} dur={tl.dur * fps} kenBurns="in" strength={0.04} filter="saturate(0.85) brightness(0.9)" fallback={fallback} />
      ) : (
        <MediaFill media={opener.media} dur={tl.dur * fps} kenBurns="none" filter="grayscale(1) contrast(0.75) brightness(0.7) blur(3px)" fallback={fallback} />
      )}
      <div style={{ position: "absolute", inset: 0, clipPath: `inset(0 0 0 ${x}px)` }}>
        <MediaFill media={opener.media} dur={tl.dur * fps} kenBurns="in" strength={0.06} filter="saturate(1.35) contrast(1.08)" fallback={fallback} />
      </div>
      {wipe > 0 && wipe < 1 ? (
        <div style={{ position: "absolute", top: 0, bottom: 0, left: x - 4, width: 8, background: "#fff", boxShadow: `0 0 40px ${accent}` }}>
          <div style={{ position: "absolute", top: 920, left: -40, width: 88, height: 88, borderRadius: 44, background: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 40, color: "#111", fontFamily: FONTS.heavy }}>⟷</div>
        </div>
      ) : null}
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 620, background: "linear-gradient(180deg, rgba(0,0,0,0.8), rgba(0,0,0,0))" }} />
      <Headline text={hook} top={170} accent={accent} opacity={clamp01(t / 0.2)} />
      {chip(opener.label?.trim() || "BEFORE", "l", clamp01(1 - wipe * 1.4))}
      {chip(opener.reveal?.trim() || "AFTER", "r", clamp01(pop))}
    </Stage>
  );
};

// real or AI: a scan runs over the picture, the percentage climbs, and the verdict stamp lands
export const RealOrAi: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const accent = accentOf(brand, "#00E5A0");
  const hook = opener.text?.trim() || headline || "Real or AI?";
  const verdict = opener.reveal?.trim() || "AI";
  const scan = clamp01((t - tl.textAt) / Math.max(0.3, tl.impactAt - tl.textAt));
  const pct = Math.min(99, Math.round(99 * easeOut(scan)));
  const stamp = backOut((t - tl.impactAt) / 0.3, 2);
  const shake = t >= tl.impactAt ? Math.exp(-(t - tl.impactAt) * 9) * Math.sin(t * 90) * 14 : 0;
  const red = "#FF3B4E";
  const fallback = <div style={{ position: "absolute", inset: 0, background: `radial-gradient(circle at 50% 40%, ${lighten(pal.deep, 0.2)}, ${pal.deep})` }} />;
  const bx = 190, by = 560, bw = 700, bh = 820;
  return (
    <Stage bg="#000">
      <div style={{ position: "absolute", inset: 0, transform: `translateX(${shake}px)` }}>
        <MediaFill media={opener.media} dur={tl.dur * fps} kenBurns="in" strength={0.1} fallback={fallback} />
      </div>
      <div style={{ position: "absolute", inset: 0, background: `rgba(0,0,0,${0.25 + 0.2 * scan})` }} />
      {/* grid inside the box + scan line */}
      <div style={{ position: "absolute", left: bx, top: by, width: bw, height: bh, opacity: scan > 0 && t < tl.impactAt + 0.2 ? 1 : 0.0, backgroundImage: `linear-gradient(${rgba(accent, 0.25)} 1px, transparent 1px), linear-gradient(90deg, ${rgba(accent, 0.25)} 1px, transparent 1px)`, backgroundSize: "50px 50px" }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: `${(scan * 3 % 1) * 100}%`, height: 6, background: accent, boxShadow: `0 0 30px 8px ${rgba(accent, 0.7)}` }} />
      </div>
      {[[0, 0], [1, 0], [0, 1], [1, 1]].map(([cx, cy], i) => (
        <div key={i} style={{ position: "absolute", left: bx + cx * bw - 10, top: by + cy * bh - 10, width: 90, height: 90, borderColor: accent, borderStyle: "solid", borderWidth: 0, [cy ? "borderBottomWidth" : "borderTopWidth"]: 10, [cx ? "borderRightWidth" : "borderLeftWidth"]: 10, transform: `translate(${cx ? -70 : 0}px, ${cy ? -70 : 0}px)`, opacity: clamp01(t / 0.25) } as React.CSSProperties} />
      ))}
      <div style={{ position: "absolute", left: bx, top: by + bh + 30, fontFamily: FONTS.mono, fontSize: 40, fontWeight: 700, color: accent, letterSpacing: 2, opacity: scan > 0 ? 1 : 0 }}>
        {t < tl.impactAt ? `SCANNING… ${pct}%` : "RESULT"}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 520, background: "linear-gradient(180deg, rgba(0,0,0,0.8), rgba(0,0,0,0))" }} />
      <Headline text={hook} top={170} accent={accent} opacity={clamp01(t / 0.2)} />
      {t >= tl.impactAt ? (
        <div style={{ position: "absolute", left: 0, right: 0, top: 830, display: "flex", justifyContent: "center" }}>
          <div style={{ padding: "18px 60px", border: `14px solid ${red}`, borderRadius: 30, color: red, fontFamily: FONTS.heavy, fontWeight: 900, fontSize: fit(verdict, [[4, 210], [10, 130]], 96), letterSpacing: 6, background: "rgba(255,255,255,0.08)", transform: `rotate(-9deg) scale(${lerp(2.4, 1, clamp01(stamp))})`, opacity: clamp01(stamp * 2), textShadow: "0 0 30px rgba(255,59,78,0.6)", ...urduStyle(verdict, 1.4) }}>
            {verdict}
          </div>
        </div>
      ) : null}
    </Stage>
  );
};

// comment reply: a viewer's question pops up as a reply sticker, then the reel answers it
export const CommentHook: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const accent = accentOf(brand, "#FF4D8D");
  const who = (opener.label?.trim() || "ali.creates").replace(/^@/, "");
  const comment = opener.text?.trim() || "How did you make this? 😳";
  const payoff = opener.payoff?.trim() || headline;
  const popIn = backOut((t - tl.textAt) / 0.4, 1.5);
  const up = easeInOut((t - tl.impactAt) / 0.45);
  const fallback = <div style={{ position: "absolute", inset: 0, background: `linear-gradient(170deg, ${lighten(pal.deep, 0.1)}, ${darken(pal.deep, 0.3)})` }} />;
  return (
    <Stage bg={pal.deep}>
      <MediaFill media={opener.media} dur={tl.dur * fps} kenBurns="in" strength={0.06} filter={`blur(${lerp(0, 18, up)}px) brightness(${lerp(0.85, 0.5, up)})`} fallback={fallback} />
      <div style={{ position: "absolute", left: 90, right: 90, top: lerp(760, 300, up), transform: `scale(${clamp01(popIn) * lerp(1, 0.86, up)}) rotate(${lerp(-3, 0, up)}deg)`, transformOrigin: "50% 0", opacity: clamp01(popIn * 2) }}>
        <div style={{ background: "#fff", borderRadius: 36, padding: "30px 38px 38px", boxShadow: "0 30px 80px rgba(0,0,0,0.45)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            <div style={{ width: 70, height: 70, borderRadius: 35, background: `linear-gradient(135deg, ${accent}, ${darken(accent, 0.4)})`, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.heavy, fontWeight: 900, fontSize: 34 }}>{who.slice(0, 1).toUpperCase()}</div>
            <div style={{ fontFamily: FONTS.sans, fontSize: 38, color: "#6b6b70" }}>Reply to <b style={{ color: "#111" }}>{who}</b>'s comment</div>
          </div>
          <div style={{ marginTop: 22, fontFamily: FONTS.heavy, fontWeight: 800, fontSize: fit(comment, [[30, 64], [60, 54], [100, 44]], 38), lineHeight: 1.2, color: "#111", ...urduStyle(comment, 1.7) }}>{comment}</div>
        </div>
        <div style={{ position: "absolute", left: 70, bottom: -26, width: 0, height: 0, borderLeft: "26px solid transparent", borderRight: "26px solid transparent", borderTop: "30px solid #fff" }} />
      </div>
      {payoff ? <Headline text={payoff} top={1020} accent={accent} opacity={up} y={lerp(40, 0, up)} /> : null}
    </Stage>
  );
};

// quiz tap: a question card, the options drop in, a finger taps the right one and it turns green
export const QuizTap: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const accent = accentOf(brand, "#2F6BFF");
  const green = "#1FA855";
  const question = opener.text?.trim() || headline || brand.name;
  const options = (opener.options ?? []).map((o) => o.trim()).filter(Boolean).slice(0, 4);
  const opts = options.length >= 2 ? options : ["A", "B", "C"];
  const ans = Math.max(0, Math.min(opts.length - 1, Math.round(Number(opener.answer) || 0)));
  const payoff = opener.payoff?.trim();
  const qIn = backOut(t / 0.45, 1.3);
  const rowH = 172, gap = 36, top0 = 980;
  const rowY = (i: number) => top0 + i * (rowH + gap);
  const lastIn = tl.textAt + (opts.length - 1) * 0.22 + 0.35;
  // the finger glides from below to the right answer, presses, lifts
  const go = easeInOut((t - lastIn) / Math.max(0.2, tl.impactAt - lastIn - 0.05));
  const press = t >= tl.impactAt ? Math.exp(-(t - tl.impactAt) * 8) : 0;
  const fx = lerp(760, 820, go), fy = lerp(1900, rowY(ans) + rowH * 0.55, go);
  const ring = clamp01((t - tl.impactAt) / 0.5);
  const done = t >= tl.impactAt;
  const pay = easeOut((t - tl.impactAt - 0.25) / 0.4);
  const ink = "#15171C";
  return (
    <Stage bg="#F6F1E7">
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(80% 50% at 50% 30%, ${rgba(accent, 0.12)}, rgba(0,0,0,0) 70%)` }} />
      <div style={{ position: "absolute", inset: 0, opacity: 0.35, backgroundImage: `radial-gradient(${rgba(ink, 0.12)} 1.5px, transparent 1.5px)`, backgroundSize: "40px 40px" }} />
      {/* question card */}
      <div style={{ position: "absolute", left: 70, right: 70, top: 300, padding: "64px 60px", borderRadius: 44, background: "#fff", boxShadow: "0 24px 70px rgba(20,20,30,0.14)", transform: `scale(${clamp01(qIn)}) rotate(${lerp(-2, 0, clamp01(qIn))}deg)`, opacity: clamp01(qIn * 2) }}>
        <div style={{ fontFamily: FONTS.heavy, fontWeight: 800, fontSize: 30, letterSpacing: 4, color: accent, marginBottom: 18 }}>QUIZ</div>
        <div style={{ fontFamily: FONTS.heavy, fontWeight: 900, fontSize: fit(question, [[40, 92], [70, 80], [110, 64]], 54), lineHeight: 1.12, color: ink, ...urduStyle(question, 1.7) }}>{question}</div>
      </div>
      {opts.map((o, i) => {
        const inP = backOut((t - tl.textAt - i * 0.22) / 0.4, 1.4);
        const right = done && i === ans;
        const dim = done && i !== ans ? 0.45 : 1;
        const shake = right ? Math.sin((t - tl.impactAt) * 40) * 6 * Math.exp(-(t - tl.impactAt) * 6) : 0;
        return (
          <div key={i} style={{ position: "absolute", left: 90, right: 90, top: rowY(i), height: rowH, borderRadius: 75, display: "flex", alignItems: "center", gap: 30, padding: "0 46px", boxSizing: "border-box", background: right ? green : "#fff", border: `4px solid ${right ? green : rgba(ink, 0.12)}`, boxShadow: right ? `0 0 60px ${rgba(green, 0.55)}` : "0 10px 30px rgba(20,20,30,0.08)", opacity: clamp01(inP * 2) * dim, transform: `translateX(${lerp(260, 0, clamp01(inP)) + shake}px) scale(${right ? 1 + 0.06 * press : 1})` }}>
            <div style={{ width: 74, height: 74, borderRadius: 37, flex: "none", background: right ? "#fff" : rgba(accent, 0.12), color: right ? green : accent, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONTS.heavy, fontWeight: 900, fontSize: 40 }}>{right ? "✓" : String.fromCharCode(65 + i)}</div>
            <div style={{ fontFamily: FONTS.heavy, fontWeight: 800, fontSize: fit(o, [[14, 70], [24, 58], [40, 46]], 40), color: right ? "#fff" : ink, ...urduStyle(o, 1.5) }}>{o}</div>
          </div>
        );
      })}
      {/* tap ripple + finger */}
      {done ? <div style={{ position: "absolute", left: fx - 30 - 90 * ring, top: fy - 30 - 90 * ring, width: 60 + 180 * ring, height: 60 + 180 * ring, borderRadius: "50%", border: `6px solid ${rgba("#ffffff", 1 - ring)}` }} /> : null}
      {go > 0 && t < tl.impactAt + 0.7 ? (
        <div style={{ position: "absolute", left: fx - 20, top: fy - 10, fontSize: 130, transform: `scale(${1 - 0.12 * press}) rotate(-12deg)`, filter: "drop-shadow(0 12px 18px rgba(0,0,0,0.3))", opacity: clamp01((tl.impactAt + 0.7 - t) / 0.25) }}>👆</div>
      ) : null}
      {payoff ? (
        <div style={{ position: "absolute", left: 80, right: 80, top: rowY(opts.length) + 30, textAlign: "center", fontFamily: FONTS.heavy, fontWeight: 900, fontSize: fit(payoff, [[24, 80], [44, 66], [80, 54]], 46), lineHeight: 1.15, color: ink, opacity: pay, transform: `translateY(${lerp(30, 0, pay)}px)`, ...urduStyle(payoff, 1.6) }}>{payoff}</div>
      ) : null}
    </Stage>
  );
};

// search: a query types into a search bar, suggestions drop in, one is picked and opens with its answer
export const SearchHook: React.FC<Props> = ({ opener, brand, pal, headline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const tl = openerTimeline(opener)!;
  const t = frame / fps;
  const accent = accentOf(brand, "#2F6BFF");
  const ink = "#1D1F24";
  const query = opener.text?.trim() || headline || brand.name;
  const rows = (opener.options ?? []).map((o) => o.trim()).filter(Boolean).slice(0, 4);
  const pick = Math.max(0, Math.min(Math.max(0, rows.length - 1), Math.round(Number(opener.answer) || 0)));
  const answer = opener.reveal?.trim();
  const payoff = opener.payoff?.trim();
  const rtl = isUrduText(query);
  const typed = Math.round(query.length * clamp01((t - 0.2) / Math.max(0.3, tl.textAt - 0.3)));
  const caret = Math.floor(t * 3) % 2 === 0 && t < tl.textAt + 0.4;
  const open = easeOut((t - tl.impactAt) / 0.4);
  const hi = t >= tl.impactAt - 0.35 ? clamp01((t - (tl.impactAt - 0.35)) / 0.2) : 0;
  const barTop = lerp(820, 520, easeInOut((t - tl.textAt + 0.2) / 0.5));
  const rowH = 150;
  const icon = (d: string, c: string, size = 50) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
  const SEARCH = "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3";
  return (
    <Stage bg="#FFFFFF">
      <div style={{ position: "absolute", inset: 0, background: `linear-gradient(180deg, ${rgba(accent, 0.07)}, rgba(255,255,255,0) 55%)` }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: barTop - 170, textAlign: "center", fontFamily: FONTS.heavy, fontWeight: 900, fontSize: 64, letterSpacing: -1, color: accent, opacity: clamp01(1 - (t - tl.textAt) / 0.4) }}>{brand.name}</div>
      {/* the search bar + suggestion panel */}
      <div style={{ position: "absolute", left: 60, right: 60, top: barTop, borderRadius: 46, background: "#fff", boxShadow: "0 18px 60px rgba(20,25,40,0.16)", border: `2px solid ${rgba(ink, 0.08)}`, overflow: "hidden" }}>
        <div style={{ display: "flex", flexDirection: rtl ? "row-reverse" : "row", alignItems: "center", gap: 24, padding: "30px 40px", minHeight: 120, boxSizing: "border-box" }}>
          {icon(SEARCH, "#8A8F98")}
          <div style={{ flex: 1, fontFamily: FONTS.sans, fontSize: fit(query, [[30, 62], [60, 52], [100, 42]], 36), color: ink, textAlign: rtl ? "right" : "left", ...urduStyle(query, 1.7) }}>
            {query.slice(0, typed)}
            <span style={{ display: "inline-block", width: 4, height: 50, margin: "0 4px", verticalAlign: "middle", background: accent, opacity: caret ? 1 : 0 }} />
          </div>
        </div>
        {rows.map((r, i) => {
          const inP = easeOut((t - tl.textAt - i * 0.16) / 0.3);
          const on = i === pick ? hi : 0;
          const expanded = i === pick && answer ? open : 0;
          return (
            <div key={i} style={{ height: (rowH + expanded * 230) * clamp01(inP), opacity: clamp01(inP), overflow: "hidden", borderTop: `1px solid ${rgba(ink, 0.07)}`, background: on ? rgba(accent, 0.1 * on) : "transparent" }}>
              <div style={{ display: "flex", flexDirection: rtl ? "row-reverse" : "row", alignItems: "center", gap: 24, padding: "0 40px", height: rowH }}>
                {icon(SEARCH, on ? accent : "#B0B4BB", 40)}
                <div style={{ flex: 1, fontFamily: FONTS.sans, fontWeight: on ? 800 : 500, fontSize: fit(r, [[30, 56], [60, 46]], 38), color: on ? ink : "#4A4F58", textAlign: rtl ? "right" : "left", ...urduStyle(r, 1.6) }}>{r}</div>
              </div>
              {answer && i === pick ? (
                <div style={{ margin: "0 40px 30px", padding: "26px 34px", borderRadius: 28, background: accent, color: readable(accent, ["#111111", "#ffffff"]), fontFamily: FONTS.heavy, fontWeight: 900, fontSize: fit(answer, [[16, 88], [30, 68], [60, 52]], 42), textAlign: rtl ? "right" : "left", transform: `scale(${lerp(0.9, 1, expanded)})`, opacity: expanded, ...urduStyle(answer, 1.5) }}>{answer}</div>
              ) : null}
            </div>
          );
        })}
      </div>
      {payoff ? (
        <div style={{ position: "absolute", left: 80, right: 80, bottom: 380, textAlign: "center", fontFamily: FONTS.heavy, fontWeight: 900, fontSize: fit(payoff, [[24, 76], [44, 62], [80, 50]], 42), lineHeight: 1.15, color: ink, opacity: easeOut((t - tl.impactAt - 0.3) / 0.4), ...urduStyle(payoff, 1.6) }}>{payoff}</div>
      ) : null}
    </Stage>
  );
};
