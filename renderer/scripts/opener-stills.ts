// Stills of the quiz and search openers at a few moments. Usage: npx tsx scripts/opener-stills.ts
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReelSpec } from "../../shared/types.ts";
import { renderStill } from "../src/index.ts";

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "out", "q");
const brand: ReelSpec["brand"] = { name: "Azkaar", handle: "@azkaar_org", colors: { primary: "#2E6B4F", secondary: "#E9DFC8", accent: "#C8963E", background: "#FBF7EF", text: "#1E2A24" } };
const base = (opener: ReelSpec["opener"]): ReelSpec => ({ width: 1080, height: 1920, fps: 30, style: "ember", brand, opener, scenes: [{ id: "a", durationSec: 3, headline: "Surah Maryam", subtext: "Chapter 19" }] });
const quiz = base({ kind: "quiz", text: "Which holy book has a whole chapter named after Mary?", options: ["Bible", "Torah", "Quran"], answer: 2, payoff: "Surah Maryam. Chapter 19." });
const search = base({ kind: "search", text: "قرآن میں حضرت عیسیٰؑ کا ذکر…", options: ["…کتنی بار؟", "…پنگوڑے میں کیا بولے؟"], answer: 0, reveal: "25 بار، نام لے کر", payoff: "25 دسمبر… پوری کہانی" });
for (const [name, spec, frames] of [["quiz", quiz, [10, 45, 80, 100, 125]], ["search", search, [20, 50, 70, 100, 130]]] as const) {
  for (const f of frames) await renderStill(spec, f, path.join(OUT, `${name}-${f}.png`));
  console.log(name, "ok");
}
