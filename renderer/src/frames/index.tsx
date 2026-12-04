// The studio's frame runtime: the small React API the compositions use (current frame, video config,
// Sequence, media elements, render-blocking handles, composition registry). Written from scratch for Social
// MCP Studio (MIT) to replace Remotion. Frames are driven by HyperFrames (video) or the still host (images)
// through window.__frames (see ./browser.tsx).
import React, { createContext, useContext, useEffect, useLayoutEffect, useRef } from "react";

export { interpolate, spring, measureSpring, Easing, random } from "./math.ts";
export type { SpringConfig, InterpolateOptions } from "./math.ts";

// ---------------------------------------------------------------- frame + config context
export interface VideoConfig {
  id: string;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  defaultProps: Record<string, unknown>;
  props: Record<string, unknown>;
}
const ConfigCtx = createContext<VideoConfig | null>(null);
/** Absolute frame of the composition. */
const FrameCtx = createContext<number>(0);
/** Start frame of the enclosing Sequence (relative frames = absolute - offset). */
const OffsetCtx = createContext<number>(0);

export const FrameProvider: React.FC<{ config: VideoConfig; frame: number; children: React.ReactNode }> = ({ config, frame, children }) => (
  <ConfigCtx.Provider value={config}>
    <FrameCtx.Provider value={frame}>
      <OffsetCtx.Provider value={0}>{children}</OffsetCtx.Provider>
    </FrameCtx.Provider>
  </ConfigCtx.Provider>
);

export function useCurrentFrame(): number {
  return useContext(FrameCtx) - useContext(OffsetCtx);
}
export function useVideoConfig(): VideoConfig {
  const c = useContext(ConfigCtx);
  if (!c) throw new Error("useVideoConfig() outside a composition");
  return c;
}

// ---------------------------------------------------------------- layout primitives
export const AbsoluteFill = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ style, ...rest }, ref) => (
  <div ref={ref} {...rest} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, display: "flex", flexDirection: "column", ...style }} />
));
AbsoluteFill.displayName = "AbsoluteFill";

export const Sequence: React.FC<{ from?: number; durationInFrames?: number; name?: string; layout?: "absolute-fill" | "none"; style?: React.CSSProperties; children?: React.ReactNode }> = ({
  from = 0,
  durationInFrames = Infinity,
  layout = "absolute-fill",
  style,
  children,
}) => {
  const abs = useContext(FrameCtx);
  const parent = useContext(OffsetCtx);
  const start = parent + from;
  if (abs < start || abs >= start + durationInFrames) return null;
  const inner = <OffsetCtx.Provider value={start}>{children}</OffsetCtx.Provider>;
  return layout === "none" ? inner : <AbsoluteFill style={style}>{inner}</AbsoluteFill>;
};

// ---------------------------------------------------------------- render-blocking handles
// A frame is captured only when every open handle is released (fonts, images, video seeks).
let nextHandle = 1;
const open = new Map<number, { label: string; timer: ReturnType<typeof setTimeout> }>();
let waiters: (() => void)[] = [];
function flush() {
  if (open.size) return;
  const w = waiters;
  waiters = [];
  w.forEach((f) => f());
}
export function delayRender(label = "delayRender", opts: { timeoutInMilliseconds?: number } = {}): number {
  const h = nextHandle++;
  // Never hang a render: a stuck handle is released (and logged) after its timeout.
  const timer = setTimeout(() => {
    console.warn(`[frames] released after timeout: ${label}`);
    continueRender(h);
  }, opts.timeoutInMilliseconds ?? 30_000);
  open.set(h, { label, timer });
  return h;
}
export function continueRender(handle: number): void {
  const o = open.get(handle);
  if (!o) return;
  clearTimeout(o.timer);
  open.delete(handle);
  queueMicrotask(flush);
}
/** Resolves when no handle is open. */
export function whenReady(): Promise<void> {
  return new Promise((r) => {
    waiters.push(r);
    queueMicrotask(flush);
  });
}

// ---------------------------------------------------------------- media
type ImgProps = React.ImgHTMLAttributes<HTMLImageElement> & { maxRetries?: number; delayRenderTimeoutInMilliseconds?: number; pauseWhenLoading?: boolean };
/** <img> that holds the frame until it has loaded (or failed: onError lets the composition fall back). */
export const Img: React.FC<ImgProps> = ({ maxRetries: _r, delayRenderTimeoutInMilliseconds, pauseWhenLoading: _p, onLoad, onError, src, ...rest }) => {
  const handle = useRef<number | null>(null);
  if (handle.current === null && typeof document !== "undefined") handle.current = delayRender(`image ${String(src).slice(0, 80)}`, { timeoutInMilliseconds: delayRenderTimeoutInMilliseconds ?? 20_000 });
  const release = () => {
    if (handle.current !== null) continueRender(handle.current);
  };
  useEffect(() => release, []);
  return (
    <img
      {...rest}
      src={src}
      decoding="sync"
      onLoad={(e) => {
        release();
        onLoad?.(e);
      }}
      onError={(e) => {
        release();
        onError?.(e);
      }}
    />
  );
};

type VideoProps = React.VideoHTMLAttributes<HTMLVideoElement> & { startFrom?: number; trimBefore?: number; volume?: number; playbackRate?: number };
/** Muted background video, seeked to the composition time on every frame (never played in real time). */
export const OffthreadVideo: React.FC<VideoProps> = ({ startFrom, trimBefore, volume: _v, playbackRate = 1, onError, src, ...rest }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ref = useRef<HTMLVideoElement>(null);
  const skip = (trimBefore ?? startFrom ?? 0) / fps;
  useLayoutEffect(() => {
    const v = ref.current;
    if (!v) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
    const t = Math.min(skip + (frame / fps) * playbackRate, dur - 0.001);
    if (Math.abs(v.currentTime - t) < 0.5 / fps && v.readyState >= 2) return;
    const h = delayRender(`video seek ${t.toFixed(3)}s`, { timeoutInMilliseconds: 20_000 });
    const done = () => {
      v.removeEventListener("seeked", done);
      v.removeEventListener("error", done);
      continueRender(h);
    };
    v.addEventListener("seeked", done);
    v.addEventListener("error", done);
    const go = () => {
      v.currentTime = Math.max(0, t);
    };
    if (v.readyState >= 1) go();
    else v.addEventListener("loadedmetadata", go, { once: true });
  }, [frame, fps, skip, playbackRate]);
  return <video ref={ref} src={src} muted playsInline preload="auto" onError={onError} {...rest} />;
};
export const Video = OffthreadVideo;

/**
 * Audio is not played in the page: every mounted <Audio> registers its track (src, start frame, volume)
 * and the host mixes the tracks with ffmpeg after the frames are captured.
 */
export interface AudioTrack { src: string; startFrame: number; volume: number }
const audioTracks = new Map<string, AudioTrack>();
export function getAudioTracks(): AudioTrack[] {
  return [...audioTracks.values()];
}
export const Audio: React.FC<{ src: string; volume?: number | ((f: number) => number); onError?: () => void; startFrom?: number }> = ({ src, volume }) => {
  const offset = useContext(OffsetCtx);
  const vol = typeof volume === "function" ? volume(0) : volume ?? 1;
  audioTracks.set(`${src}@${offset}`, { src, startFrame: offset, volume: vol });
  return null;
};

export function staticFile(p: string): string {
  return p;
}

// ---------------------------------------------------------------- composition registry
export type CalculateMetadataFunction<P> = (o: { props: P; defaultProps: P }) =>
  | Partial<Pick<VideoConfig, "width" | "height" | "fps" | "durationInFrames">> & { props?: P }
  | Promise<Partial<Pick<VideoConfig, "width" | "height" | "fps" | "durationInFrames">> & { props?: P }>;

export interface CompositionDef {
  id: string;
  component: React.ComponentType<any>;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  defaultProps?: Record<string, unknown>;
  calculateMetadata?: CalculateMetadataFunction<any>;
}
const registry = new Map<string, CompositionDef>();
export function getComposition(id: string): CompositionDef | undefined {
  return registry.get(id);
}
export function listCompositions(): string[] {
  return [...registry.keys()];
}
/** Declares a composition. Rendering <Root/> once (in collect mode) fills the registry. */
export function Composition<P>(p: { id: string; component: React.ComponentType<P>; width: number; height: number; fps: number; durationInFrames: number; defaultProps?: P; calculateMetadata?: CalculateMetadataFunction<P> }): null {
  registry.set(p.id, p as unknown as CompositionDef);
  return null;
}
let root: React.ComponentType | null = null;
export function registerRoot(r: React.ComponentType): void {
  root = r;
}
export function getRoot(): React.ComponentType | null {
  return root;
}
