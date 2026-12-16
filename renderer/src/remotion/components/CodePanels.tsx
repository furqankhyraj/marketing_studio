// "Made with code" shots for creator / course reels (estate style): the code that draws a shot types itself and then
// gives way to the animation (panel.code), the same code can take the screen back at the end so the reel loops
// (panel.codeOut), a prompt types into a chat box ("prompt"), and a client's DM arrives on a phone ("dm").
// All drawn in code; no images. Own code (Dec 2026).
import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import type { ScenePanel } from "../../../../shared/types.ts";
import { FONTS } from "../lib/fonts.ts";
import { isUrdu, urduStyle } from "../lib/text.ts";

export const CODE_PANEL_KINDS = ["prompt", "dm"] as const;
export const isCodePanel = (p: ScenePanel | undefined): p is ScenePanel => !!p && (CODE_PANEL_KINDS as readonly string[]).includes(p.kind);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
const easeIn = (v: number) => Math.pow(clamp01(v), 3);
const fontOf = (t: string, latin: string = FONTS.sans) => (isUrdu(t) ? FONTS.urdu : latin);

const EDITOR = "#0B1020";
const KW = "#C792EA";
const FN = "#82AAFF";
const STR = "#C3E88D";
const NUM = "#F78C6C";
const PLAIN = "#D6DEEB";
const DIMC = "#5C6773";

type Tok = [string, string];
/** A few lines of plausible drawing code for a panel kind, as coloured tokens. */
function codeFor(kind: string): Tok[][] {
  const common: Tok[][] = [
    [["export const ", KW], ["Scene", FN], [" = () => {", PLAIN]],
    [["  const ", KW], ["t", PLAIN], [" = ", PLAIN], ["useCurrentFrame", FN], ["();", PLAIN]],
  ];
  const body: Record<string, Tok[][]> = {
    cityroute: [
      [["  const ", KW], ["city", PLAIN], [" = ", PLAIN], ["isoGrid", FN], ["(", PLAIN], ["8", NUM], [", ", PLAIN], ["8", NUM], [");", PLAIN]],
      [["  const ", KW], ["route", PLAIN], [" = ", PLAIN], ["path", FN], ["(city, ", PLAIN], ['"A"', STR], [", ", PLAIN], ['"B"', STR], [");", PLAIN]],
      [["  ", PLAIN], ["draw", FN], ["(route, ", PLAIN], ["ease", FN], ["(t / ", PLAIN], ["90", NUM], ["));", PLAIN]],
      [["  ", PLAIN], ["dropPin", FN], ["(route.", PLAIN], ["end", FN], [");", PLAIN]],
    ],
    tower: [
      [["  const ", KW], ["blocks", PLAIN], [" = ", PLAIN], ["isoCity", FN], ["(", PLAIN], ["7", NUM], [");", PLAIN]],
      [["  ", PLAIN], ["rise", FN], ["(blocks[", PLAIN], ["24", NUM], ["], { h: ", PLAIN], ["4.2", NUM], [" });", PLAIN]],
      [["  ", PLAIN], ["tag", FN], ["(", PLAIN], ['"No. 24"', STR], [");", PLAIN]],
    ],
    floorplan: [
      [["  const ", KW], ["rooms", PLAIN], [" = ", PLAIN], ["plan", FN], ["([", PLAIN], ['"Lounge"', STR], [", ", PLAIN], ['"Kitchen"', STR], ["]);", PLAIN]],
      [["  ", PLAIN], ["walls", FN], ["(rooms).", PLAIN], ["stroke", FN], ["(t / ", PLAIN], ["40", NUM], [");", PLAIN]],
      [["  ", PLAIN], ["blueprint", FN], ["(", PLAIN], ['"#1F4FA3"', STR], [");", PLAIN]],
    ],
    explode: [
      [["  const ", KW], ["floors", PLAIN], [" = ", PLAIN], ["house", FN], ["(", PLAIN], ["2", NUM], [");", PLAIN]],
      [["  ", PLAIN], ["floors", PLAIN], [".", PLAIN], ["lift", FN], ["(", PLAIN], ["ease", FN], ["(t), ", PLAIN], ["120", NUM], [");", PLAIN]],
    ],
    area: [
      [["  ", PLAIN], ["countUp", FN], ["(", PLAIN], ["0", NUM], [", ", PLAIN], ["84", NUM], [", ", PLAIN], ['"m²"', STR], [");", PLAIN]],
      [["  ", PLAIN], ["outline", FN], ["(levels);", PLAIN]],
    ],
    prompt: [
      [["  ", PLAIN], ["render", FN], ["(", PLAIN], ['"1080x1920"', STR], [", ", PLAIN], ["30", NUM], [");", PLAIN]],
    ],
  };
  return [...common, ...(body[kind] ?? body.cityroute), [["  return ", KW], ["<", PLAIN], ["svg", FN], ["/>", PLAIN], [";", PLAIN]], [["}", PLAIN]]];
}

/** Tokens cut to the first n characters of the line. */
function cutLine(line: Tok[], n: number): Tok[] {
  const out: Tok[] = [];
  let left = n;
  for (const [s, c] of line) {
    if (left <= 0) break;
    out.push([s.slice(0, left), c]);
    left -= s.length;
  }
  return out;
}

/**
 * The code that draws the shot: types in fast, then (mode "in") the lines fly up and a widening slit lets the
 * animation through; mode "out" runs the other way at the scene's end so the last frame matches a code-first opener.
 */
export const CodeReveal: React.FC<{ kind: string; dur: number; mode: "in" | "out"; accent: string }> = ({ kind, dur, mode, accent }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const lines = codeFor(kind);
  const total = lines.reduce((n, l) => n + l.reduce((m, [s]) => m + s.length, 0), 0);
  const typeLen = Math.round(fps * 0.75); // all the code types in 0.75 s
  const openAt = typeLen + 2;
  const openLen = Math.round(fps * 0.35);
  // "in": 0 → typed → opens. "out": starts covering dur - (type + cover) and is fully typed on the last frame
  let typed: number;
  let cover: number; // 1 = editor fills the screen, 0 = gone
  let fly: number;
  if (mode === "in") {
    typed = clamp01(frame / typeLen);
    const o = (frame - openAt) / openLen;
    cover = 1 - easeIn(o);
    fly = easeIn(o);
  } else {
    const start = dur - typeLen - openLen - 2;
    const c = (frame - start) / openLen;
    cover = easeOut(c);
    fly = 1 - easeOut(c);
    typed = clamp01((frame - start - openLen) / typeLen);
  }
  if (cover <= 0.001) return null;
  let chars = Math.round(typed * total);
  const fs = Math.round(W * 0.034);
  const blink = Math.floor(frame / 8) % 2 === 0;
  // the editor closes as a horizontal slit opening from the middle
  const gap = (1 - cover) * 50;
  return (
    <div style={{ position: "absolute", inset: 0, clipPath: `polygon(0 0, 100% 0, 100% ${50 - gap}%, 0 ${50 - gap}%, 0 ${50 + gap}%, 100% ${50 + gap}%, 100% 100%, 0 100%)`, background: EDITOR }}>
      <div style={{ position: "absolute", left: W * 0.08, top: H * 0.3, transform: `translateY(${-fly * H * 0.08}px)`, opacity: 1 - fly * 0.6, fontFamily: FONTS.mono, fontSize: fs, lineHeight: 1.55, whiteSpace: "pre" }}>
        {lines.map((line, i) => {
          const len = line.reduce((m, [s]) => m + s.length, 0);
          const show = Math.max(0, Math.min(len, chars));
          chars -= show;
          const active = show > 0 && show < len;
          return (
            <div key={i} style={{ display: "flex" }}>
              <span style={{ color: DIMC, width: fs * 1.6, display: "inline-block" }}>{i + 1}</span>
              {cutLine(line, show).map(([s, c], j) => (
                <span key={j} style={{ color: c }}>{s}</span>
              ))}
              {active && blink ? <span style={{ background: accent, width: fs * 0.55, display: "inline-block" }}>&nbsp;</span> : null}
            </div>
          );
        })}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: `calc(50% - 1px)`, height: 2, background: accent, opacity: cover < 1 ? 0.9 : 0, boxShadow: `0 0 24px ${accent}` }} />
    </div>
  );
};

/** "prompt": a chat box; title (the prompt) types in, the send button flashes, a "drawing…" strip runs, the stamp (keyword) pops. */
const PromptPanel: React.FC<{ panel: ScenePanel; dur: number; accent: string }> = ({ panel, dur, accent }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const text = panel.title ?? "";
  const tStart = fps * 0.4;
  const tLen = Math.max(fps * 1.2, dur * 0.45);
  const n = Math.round(clamp01((frame - tStart) / tLen) * text.length);
  const sendAt = tStart + tLen + fps * 0.2;
  const sent = clamp01((frame - sendAt) / 6);
  const run = clamp01((frame - sendAt - 6) / (fps * 1.2));
  const stampT = (frame - sendAt - fps * 0.6) / (fps * 0.4);
  const fs = Math.round(W * 0.044);
  const cardW = W * 0.84;
  const top = H * 0.3;
  const blink = Math.floor(frame / 10) % 2 === 0;
  const label = panel.label ?? "Claude";
  return (
    <div style={{ position: "absolute", inset: 0, background: "radial-gradient(120% 70% at 50% 40%, #18213A 0%, #0B1020 70%)" }}>
      <div style={{ position: "absolute", left: (W - cardW) / 2, top, width: cardW, display: "flex", flexDirection: "column", gap: fs * 0.7 }}>
      <div style={{ width: cardW, boxSizing: "border-box", borderRadius: 34, background: "#F7F5F0", boxShadow: "0 30px 80px rgba(0,0,0,0.5)", padding: fs * 0.9, transform: `scale(${0.94 + 0.06 * easeOut(frame / (fps * 0.4))})`, opacity: clamp01(frame / 6) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, fontFamily: FONTS.sans, fontWeight: 600, fontSize: fs * 0.62, color: "#6B6457", marginBottom: fs * 0.5 }}>
          <svg width={fs * 0.8} height={fs * 0.8} viewBox="0 0 24 24">
            {[0, 45, 90, 135].map((r) => (
              <rect key={r} x={11} y={2} width={2} height={20} rx={1} fill="#D97757" transform={`rotate(${r} 12 12)`} />
            ))}
          </svg>
          {label}
        </div>
        <div style={{ fontFamily: fontOf(text), fontSize: fs, lineHeight: 1.4, color: "#1E1B16", minHeight: fs * 1.4 * 4, ...urduStyle(text, 1.5) }}>
          {text.slice(0, n)}
          {n < text.length || (sent === 0 && blink) ? <span style={{ display: "inline-block", width: 3, height: fs * 1.1, background: "#1E1B16", verticalAlign: "middle", marginLeft: 3, opacity: blink ? 1 : 0 }} /> : null}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: fs * 0.5 }}>
          <div style={{ width: fs * 1.5, height: fs * 1.5, borderRadius: 14, background: sent > 0 ? "#D97757" : "#E4DED3", display: "flex", alignItems: "center", justifyContent: "center", transform: `scale(${1 + 0.15 * Math.sin(sent * Math.PI)})` }}>
            <svg width={fs * 0.7} height={fs * 0.7} viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7" stroke="#fff" strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </div>
        </div>
      </div>
      <div style={{ height: fs * 1.4, opacity: run > 0 ? 1 : 0, fontFamily: FONTS.mono, fontSize: fs * 0.5, color: "#9AA5B8", letterSpacing: 2 }}>
          <div style={{ height: 6, borderRadius: 3, background: "rgba(255,255,255,0.12)", overflow: "hidden", marginBottom: 14 }}>
            <div style={{ width: `${run * 100}%`, height: "100%", background: accent }} />
          </div>
          {run < 1 ? "CODE LIKH RAHA HAI…" : "REEL READY ✓"}
      </div>
      {panel.stamp ? (
        <div style={{ display: "flex", justifyContent: "center", marginTop: fs * 0.3, visibility: stampT > 0 ? "visible" : "hidden" }}>
          <div style={{ background: accent, color: "#111", fontFamily: fontOf(panel.stamp, FONTS.heavy), fontWeight: 800, fontSize: fs * 0.95, padding: `${fs * 0.35}px ${fs * 0.8}px`, borderRadius: 14, transform: `scale(${0.6 + 0.4 * easeOut(stampT)}) rotate(${-3 * (1 - easeOut(stampT))}deg)`, opacity: clamp01(stampT * 2), boxShadow: `0 0 40px ${accent}66`, ...urduStyle(panel.stamp, 1.3) }}>
            {panel.stamp}
          </div>
        </div>
      ) : null}
      </div>
    </div>
  );
};

/** "dm": a phone; items "them|text" / "me|text" arrive one by one (typing dots before theirs); title = the sender's name. */
const DmPanel: React.FC<{ panel: ScenePanel; dur: number; accent: string }> = ({ panel, dur, accent }) => {
  const frame = useCurrentFrame();
  const { width: W, height: H, fps } = useVideoConfig();
  const msgs = (panel.items ?? []).map((s) => {
    const [who, ...rest] = s.split("|");
    return rest.length ? { me: who.trim().toLowerCase() === "me", text: rest.join("|").trim() } : { me: false, text: who.trim() };
  });
  const pw = W * 0.76;
  const ph = H * 0.4;
  const px = (W - pw) / 2;
  const py = H * 0.3;
  const fs = Math.round(W * 0.042);
  const step = Math.max(fps * 0.9, (dur - fps * 1) / Math.max(1, msgs.length));
  const name = panel.title ?? "Client";
  const slide = easeOut(frame / (fps * 0.45));
  return (
    <div style={{ position: "absolute", inset: 0, background: "radial-gradient(110% 60% at 50% 45%, #1B2440 0%, #0B1020 75%)" }}>
      <div style={{ position: "absolute", left: px, top: py + (1 - slide) * H * 0.2, width: pw, height: ph, borderRadius: 54, background: "#0F0F12", border: "10px solid #24252B", boxShadow: "0 40px 90px rgba(0,0,0,0.6)", overflow: "hidden", opacity: clamp01(slide * 1.5) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, padding: `${fs * 1.4}px ${fs}px ${fs * 0.7}px`, borderBottom: "1px solid #26272E" }}>
          <div style={{ width: fs * 1.6, height: fs * 1.6, borderRadius: "50%", background: `linear-gradient(135deg, ${accent}, #F97316)` }} />
          <div style={{ fontFamily: fontOf(name), fontWeight: 600, fontSize: fs * 0.85, color: "#F2F2F2", ...urduStyle(name, 1.2) }}>{name}</div>
        </div>
        <div style={{ padding: fs * 0.8, display: "flex", flexDirection: "column", gap: fs * 0.5 }}>
          {msgs.map((m, i) => {
            const at = fps * 0.5 + i * step;
            const typing = !m.me && frame >= at - fps * 0.5 && frame < at;
            const a = (frame - at) / 6;
            if (typing)
              return (
                <div key={i} style={{ alignSelf: "flex-start", background: "#26262C", borderRadius: 22, padding: `${fs * 0.45}px ${fs * 0.6}px`, display: "flex", gap: 8 }}>
                  {[0, 1, 2].map((d) => (
                    <span key={d} style={{ width: 10, height: 10, borderRadius: 5, background: "#9A9AA2", opacity: 0.4 + 0.6 * ((Math.floor(frame / 5) + d) % 3 === 0 ? 1 : 0) }} />
                  ))}
                </div>
              );
            if (a <= 0) return null;
            return (
              <div key={i} style={{ alignSelf: m.me ? "flex-end" : "flex-start", maxWidth: "82%", background: m.me ? "#3B5BFD" : "#26262C", color: "#F5F5F7", borderRadius: 24, padding: `${fs * 0.4}px ${fs * 0.6}px`, fontFamily: fontOf(m.text), fontSize: fs * 0.82, lineHeight: 1.35, transform: `scale(${0.85 + 0.15 * easeOut(a)})`, transformOrigin: m.me ? "100% 100%" : "0% 100%", opacity: clamp01(a), ...urduStyle(m.text, 1.4) }}>
                {m.text}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const CodePanel: React.FC<{ panel: ScenePanel; dur: number; accent: string }> = ({ panel, dur, accent }) => {
  switch (panel.kind) {
    case "prompt":
      return <PromptPanel panel={panel} dur={dur} accent={accent} />;
    case "dm":
      return <DmPanel panel={panel} dur={dur} accent={accent} />;
    default:
      return null;
  }
};
