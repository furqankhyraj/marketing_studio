// Stills of the advent style. Usage: npx tsx scripts/advent-stills.ts
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReelSpec } from "../../shared/types.ts";
import { renderStill } from "../src/index.ts";

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "out", "advent");
const brand: ReelSpec["brand"] = { name: "Azkaar", handle: "@azkaar_org", colors: { primary: "#7C2418", secondary: "#AD7F3C", accent: "#4F6B3A", background: "#FFFBF2", text: "#2B1D15" }, logoUrl: "https://www.azkaar.org/apple-icon.png" };
const spec: ReelSpec = {
  width: 1080, height: 1920, fps: 30, style: "advent", brand,
  scenes: [
    { id: "a", durationSec: 4, counter: "18", headline: "Fruit out of season, in Maryam's prayer niche", subtext: "Aal-e-Imran 3:37" },
    { id: "b", durationSec: 4, counter: "19", headline: "پنگوڑے سے بولنے والا بچہ", subtext: "مریم 30" },
  ],
};
for (const f of [10, 26, 34, 70]) await renderStill(spec, f, path.join(OUT, `advent-${f}.png`));
console.log("ok");
