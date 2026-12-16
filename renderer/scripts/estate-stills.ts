// Stills of the Property Plan (estate) style, one scene per panel. Usage: npx tsx scripts/estate-stills.ts [video]
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReelSpec } from "../../shared/types.ts";
import { renderStill } from "../src/index.ts";

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "out", "estate");
const brand: ReelSpec["brand"] = { name: "Aslam Ameen Builders", handle: "@aslamameen8", colors: { primary: "#F2A900", secondary: "#1F2933", accent: "#F2A900", background: "#1F2933", text: "#FFFFFF" } };
const photo = { kind: "image" as const, src: "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=800" };
export const estateSpec: ReelSpec = {
  width: 1080, height: 1920, fps: 30, style: "estate", brand,
  scenes: [
    { id: "a", durationSec: 4, headline: "Site se office, 6 minute", subtext: "Location", panel: { kind: "cityroute", items: ["Office", "Aapka plot"] } },
    { id: "b", durationSec: 4, headline: "Double storey, khol kar dekhein", subtext: "2 floors", panel: { kind: "explode", items: ["Ground|Drawing, kitchen", "First|3 bedrooms"] } },
    { id: "c", durationSec: 4, headline: "Naksha pehle, eent baad mein", subtext: "Floor plan", panel: { kind: "floorplan", title: "Ground floor", items: ["Drawing", "Kitchen", "Lounge", "Bed 1", "Bath"], label: "40 ft × 60 ft" } },
    { id: "d", durationSec: 4, headline: "120 gaz, *aapka* ghar", subtext: "Gulshan · Karachi", panel: { kind: "tower", title: "Plot 24", items: ["120 gaz|Plot", "2|Floors", "4|Bedrooms"] } },
    { id: "e", durationSec: 4, headline: "Covered area", subtext: "Double storey", panel: { kind: "area", label: "Total covered", from: 0, to: 2160, suffix: "sq ft", items: ["Ground", "First"], stamp: "2 FLOORS" } },
    { id: "f", durationSec: 4, headline: "Masjid se 3 minute paidal", subtext: "Neighbourhood", media: photo, panel: { kind: "walk", items: ["Masjid", "Aapka ghar"] } },
  ],
};
if (process.argv[2] === "video") {
  const { renderReel } = await import("../src/index.ts");
  console.log((await renderReel(estateSpec, OUT)).videoPath);
} else {
  for (let i = 0; i < estateSpec.scenes.length; i++) {
    const start = i * 120;
    for (const f of [50, 105]) await renderStill(estateSpec, start + f, path.join(OUT, `estate-${i}-${f}.png`));
  }
  console.log("ok");
}
