// Visual check for the frame runtime (no Remotion): renders every image-post design, every pin layout,
// one reel still and the first carousel slide per style into renderer/out/frames/.
// Usage: npx tsx scripts/frames-stills.ts [image|pin|reel|carousel ...]   (no args = all)
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CarouselSpec, ImageSpec, PinImageSpec, ReelSpec } from "../../shared/types.ts";
import { renderStillFrames, withBrowser } from "../src/frames/host.ts";
import { IMAGE_DESIGNS } from "../src/image.ts";
import { STYLE_LIST } from "../src/remotion/styles/meta.ts";

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "out", "frames");
const only = new Set(process.argv.slice(2));
const want = (k: string) => !only.size || only.has(k);
const brand: ReelSpec["brand"] = {
  name: "Luna & Thread",
  handle: "@lunaandthread",
  colors: { primary: "#7A3E48", secondary: "#D9A5A0", accent: "#E8B04B", background: "#FBF6F0", text: "#2B1D1F" },
};
const jpg = (f: string) => [{ file: path.join(OUT, f), format: "jpeg" as const, quality: 90 }];
let ok = 0;
let failed = 0;
const step = async (label: string, fn: () => Promise<unknown>) => {
  const t = Date.now();
  try {
    await fn();
    ok++;
    console.log(`OK   ${label} ${((Date.now() - t) / 1000).toFixed(1)}s`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${label}: ${(e as Error).message}`);
  }
};

await withBrowser(async (browser) => {
  if (want("image"))
    for (const d of IMAGE_DESIGNS) {
      const spec: ImageSpec = {
        kind: "image", width: 1080, height: 1350, design: d.id, style: "bold", brand,
        eyebrow: "Care tip", headline: "Make silver shine for years", body: "Two minutes a month keeps the shine.",
        bullets: ["Store it dry", "Polish monthly", "Skip perfume on it"], author: "Ayesha K.", rating: 5,
        badge: "20% OFF", price: "$48", oldPrice: "$60", cta: "Save this",
        options: [{ label: "A", text: "Gold" }, { label: "B", text: "Silver" }],
      } as ImageSpec;
      await step(`image ${d.id}`, () => renderStillFrames("ImagePost", { spec }, 0, jpg(`image-${d.id}.jpg`), browser));
    }
  if (want("pin"))
    for (const layout of ["text", "persian"] as const) {
      const spec: PinImageSpec = { kind: "pin", width: 1000, height: 1500, layout, brand, title: "10 ways to layer silver necklaces", subtitle: "A stylist's cheat sheet", badge: "FREE GUIDE", bullets: ["Start short", "Mix textures", "Odd numbers"], footer: "lunaandthread.com", photos: [] };
      await step(`pin ${layout}`, () => renderStillFrames("PinImage", { spec }, 0, jpg(`pin-${layout}.jpg`), browser));
    }
  for (const s of STYLE_LIST) {
    if (want("reel")) {
      const spec: ReelSpec = {
        width: 1080, height: 1920, fps: 30, style: s.id, captionStyle: "white-pill", brand,
        scenes: [{ id: "a", durationSec: 2.5, headline: "Stop scrolling, jewelry lover", subtext: "Recycled silver" }],
        cta: { text: "Get 15% off", keyword: "GIFT" },
      };
      await step(`reel ${s.id}`, () => renderStillFrames("Reel", { spec }, 50, jpg(`reel-${s.id}.jpg`), browser));
    }
    if (want("carousel")) {
      const spec: CarouselSpec = { width: 1080, height: 1350, style: s.id, brand, slides: [{ headline: "Layer it with a fine chain", body: "Mix 16 and 18 inch" }, { headline: "Make it yours" }] };
      await step(`carousel ${s.id}`, () => renderStillFrames("CarouselSlide", { spec, index: 0 }, 75, jpg(`carousel-${s.id}.jpg`), browser));
    }
  }
});
console.log(`\n${ok} ok, ${failed} failed → ${OUT}`);
process.exitCode = failed ? 1 : 0;
