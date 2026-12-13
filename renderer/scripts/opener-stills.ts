// Stills of the quiz and search openers at a few moments. Usage: npx tsx scripts/opener-stills.ts
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReelSpec } from "../../shared/types.ts";
import { renderStill } from "../src/index.ts";

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "out", "q");
const brand: ReelSpec["brand"] = { name: "Azkaar", handle: "@azkaar_org", colors: { primary: "#7C2418", secondary: "#AD7F3C", accent: "#4F6B3A", background: "#FFFBF2", text: "#2B1D15" }, logoUrl: "https://www.azkaar.org/apple-icon.png" };
const base = (opener: ReelSpec["opener"]): ReelSpec => ({ width: 1080, height: 1920, fps: 30, style: opener?.kind === "search" ? "ember" : "text-list", brand, opener, scenes: [{ id: "a", durationSec: 3, headline: "25 بار، نام لے کر", subtext: "قرآن میں حضرت عیسیٰؑ کا نام" }] });
const quiz = base({ kind: "quiz", text: "Which holy book has a whole chapter named after Mary?", options: ["Bible", "Torah", "Quran"], answer: 2, payoff: "Surah Maryam. Chapter 19." });
const search = base({ kind: "search", text: "قرآن میں حضرت عیسیٰؑ کا ذکر…", options: ["…کتنی بار؟", "…پنگوڑے میں کیا بولے؟"], answer: 0, reveal: "25 بار، نام لے کر", payoff: "25 دسمبر… پوری کہانی" });
for (const [name, spec, frames] of [["quiz", quiz, [45, 125]], ["search", search, [70, 135, 190]]] as const) {
  for (const f of frames) await renderStill(spec, f, path.join(OUT, `${name}-${f}.png`));
  console.log(name, "ok");
}
