// End-to-end check of the public still API the server calls (renderImagePost, renderPinImage,
// renderCarousel, renderStill), with ffprobe on every output. Usage: npx tsx scripts/check-api-stills.ts
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ReelSpec } from "../../shared/types.ts";
import { renderCarousel, renderImagePost, renderPinImage, renderStill } from "../src/index.ts";

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "out", "api-stills");
const FFPROBE = process.env.FFPROBE_PATH || "/opt/homebrew/opt/ffmpeg-full/bin/ffprobe";
const size = (f: string) => execFileSync(FFPROBE, ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", f], { encoding: "utf8" }).trim();
const brand: ReelSpec["brand"] = { name: "Luna & Thread", handle: "@lunaandthread", colors: { primary: "#7A3E48", secondary: "#D9A5A0", accent: "#E8B04B", background: "#FBF6F0", text: "#2B1D1F" } };
const expect = (label: string, f: string, want: string) => {
  const got = size(f);
  console.log(`${got === want ? "OK  " : "FAIL"} ${label}: ${got} (want ${want}) ${path.basename(f)}`);
  if (got !== want) process.exitCode = 1;
};
const t = Date.now();
const img = await renderImagePost({ kind: "image", width: 1080, height: 1350, design: "quote", style: "paper", brand, headline: "Small things, made slowly, last.", author: "Luna & Thread" } as any, path.join(OUT, "image"));
expect("image", img.imagePath, "1080,1350");
expect("image thumb", img.thumbnailPath, "432,540");
const pin = await renderPinImage({ kind: "pin", width: 1000, height: 1500, layout: "text", brand, title: "10 ways to layer silver", bullets: ["Start short"], photos: [] }, path.join(OUT, "pin"));
expect("pin", pin.imagePath, "1000,1500");
expect("pin thumb", pin.thumbnailPath, "350,525");
const car = await renderCarousel({ width: 1080, height: 1350, style: "magazine", brand, slides: [{ headline: "One" }, { headline: "Two" }, { headline: "Three" }] }, path.join(OUT, "carousel"));
car.imagePaths.forEach((f, i) => expect(`carousel ${i + 1}`, f, "1080,1350"));
const cover = await renderStill({ width: 1080, height: 1920, fps: 30, style: "bold", captionStyle: "white-pill", brand, scenes: [{ id: "a", durationSec: 3, headline: "Cover test" }], cta: { text: "Shop" } }, 48, path.join(OUT, "cover.jpg"));
expect("cover", cover, "1080,1920");
console.log(`done in ${((Date.now() - t) / 1000).toFixed(1)}s → ${OUT}`);
