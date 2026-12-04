// Browser side of the frame runtime: mounts one composition and seeks it frame by frame.
// Bundled by ./host.ts with esbuild ("remotion" is aliased to ./index.tsx, so the compositions in
// ../remotion run unchanged). The host drives it through window.__frames.
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import "../remotion/entry.ts"; // registerRoot(Root)
import { FrameProvider, getAudioTracks, getComposition, getRoot, listCompositions, whenReady, type VideoConfig } from "./index.tsx";

let reactRoot: Root | null = null;
let current: { config: VideoConfig; Component: React.ComponentType<any> } | null = null;

function collect() {
  const R = getRoot();
  if (!R) throw new Error("no root registered");
  renderToStaticMarkup(<R />); // <Composition> elements register themselves
}

async function settle() {
  await whenReady();
  await document.fonts.ready;
  await whenReady(); // fonts can mount images; check once more
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

function draw(frame: number) {
  if (!current || !reactRoot) throw new Error("mount() first");
  const { config, Component } = current;
  flushSync(() => {
    reactRoot!.render(
      <FrameProvider config={config} frame={frame}>
        <Component {...config.props} />
      </FrameProvider>,
    );
  });
}

const api = {
  list: () => {
    collect();
    return listCompositions();
  },
  async mount(id: string, props: Record<string, unknown>) {
    collect();
    const def = getComposition(id);
    if (!def) throw new Error(`unknown composition ${id} (have: ${listCompositions().join(", ")})`);
    const defaultProps = (def.defaultProps ?? {}) as Record<string, unknown>;
    const merged = { ...defaultProps, ...props };
    const meta = def.calculateMetadata ? await def.calculateMetadata({ props: merged, defaultProps }) : {};
    const config: VideoConfig = {
      id,
      width: meta.width ?? def.width,
      height: meta.height ?? def.height,
      fps: meta.fps ?? def.fps,
      durationInFrames: meta.durationInFrames ?? def.durationInFrames,
      defaultProps,
      props: (meta.props as Record<string, unknown>) ?? merged,
    };
    const el = document.getElementById("root")!;
    Object.assign(el.style, { position: "relative", width: `${config.width}px`, height: `${config.height}px`, overflow: "hidden" });
    reactRoot = createRoot(el);
    current = { config, Component: def.component };
    draw(0);
    await settle();
    return { width: config.width, height: config.height, fps: config.fps, durationInFrames: config.durationInFrames };
  },
  async seek(frame: number) {
    draw(Math.max(0, Math.floor(frame)));
    await settle();
  },
  audio: () => getAudioTracks(),
};
(window as unknown as { __frames: typeof api }).__frames = api;
