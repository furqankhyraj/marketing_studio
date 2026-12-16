// Stills of a "made with code" creator reel in the estate style (code opener, prompt, DM, code loop-out).
// Usage: npx tsx scripts/code-reel-stills.ts [video]
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReelSpec } from "../../shared/types.ts";
import { renderStill } from "../src/index.ts";

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "out", "code-reel");
const brand: ReelSpec["brand"] = { name: "Saqqa Academy", handle: "@saqqa.academy", colors: { primary: "#0F4C81", secondary: "#38BDF8", accent: "#FACC15", background: "#F4F8FC", text: "#0B1B2B" } };
export const codeReelSpec: ReelSpec = {
  width: 1080, height: 1920, fps: 30, style: "estate", brand,
  scenes: [
    { id: "a", durationSec: 3.5, headline: "Yeh reel kisi ne *edit* nahi ki", panel: { kind: "cityroute", items: ["Code", "Animation"], code: true } },
    { id: "b", durationSec: 3.5, headline: "Sirf *ek prompt*", subtext: "Last tak dekhna", panel: { kind: "tower", title: "1 prompt", items: ["0|Editor", "0|Camera", "1|Prompt"] } },
    { id: "c", durationSec: 2.6, headline: "Naksha *khud* banta hai", panel: { kind: "floorplan", title: "Level 1", items: ["Lounge", "Kitchen", "Bed", "Bath"], label: "40 ft × 60 ft" } },
    { id: "d", durationSec: 2.6, headline: "Floors *khud* khulte hain", panel: { kind: "explode", items: ["Ground|Lounge, kitchen", "First|2 bedrooms"] } },
    { id: "e", durationSec: 2.8, headline: "Numbers *khud* chalte hain", panel: { kind: "area", label: "Covered area", from: 0, to: 84, suffix: " m²", items: ["Level 1", "Level 2"], stamp: "2 LEVELS" } },
    { id: "f", durationSec: 6, headline: "Sab ko *aisi reels* chahiye", panel: { kind: "dm", title: "Property Dealer", items: ["them|Bhai meri property ki aisi reel bana do?", "them|Kitne ki banao ge?", "me|Bilkul, bana deta hoon"] } },
    { id: "g", durationSec: 7, headline: "Yeh raha *woh prompt*", panel: { kind: "prompt", label: "Claude", title: "Ek isometric 3D shehar banao. Ek building upar uthe, ghar ka naksha khud draw ho, 1080x1920 reel, code mein.", stamp: "Comment ANIMATION", codeOut: true } },
  ],
};
if (process.argv[2] === "video") {
  const { renderReel } = await import("../src/index.ts");
  console.log((await renderReel(codeReelSpec, OUT)).videoPath);
} else {
  const frames: [number, number][] = [[0, 5], [0, 22], [0, 80], [1, 70], [2, 60], [3, 60], [4, 70], [5, 40], [5, 150], [6, 80], [6, 160], [6, 205]];
  let acc = 0;
  const starts = codeReelSpec.scenes.map((s) => { const v = acc; acc += Math.round(s.durationSec * 30); return v; });
  for (const [i, f] of frames) await renderStill(codeReelSpec, starts[i] + f, path.join(OUT, `code-${i}-${f}.png`));
  console.log("ok");
}
