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
import { urduStyle } from "../lib/text.ts";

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
