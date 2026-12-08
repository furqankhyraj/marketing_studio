// Urdu check: one still of each kind (reel with captions, story, carousel, image post) so Lateef, right to left and the
// line height can be looked at. Test data only (a made-up bakery). Usage: npx tsx scripts/urdu-stills.ts
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReelSpec } from "../../shared/types.ts";
import { renderCarousel, renderStill } from "../src/index.ts";
import { renderImagePost } from "../src/image.ts";

const OUT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "out", "urdu");
const brand: ReelSpec["brand"] = {
  name: "Tandoor Ghar (test)",
  handle: "@tandoorghar_test",
  colors: { primary: "#8A3B12", secondary: "#E9C79B", accent: "#1F5F4A", background: "#FFF7EC", text: "#2A1708" },
};
const words = "ہر صبح تازہ روٹی ہمارے چھوٹے تنور سے آپ کے گھر تک".split(" ");
const captions = words.map((text, i) => ({ text, startMs: i * 320, endMs: i * 320 + 300 }));

const reel = (style: string, height = 1920): ReelSpec => ({
  width: 1080,
  height,
  fps: 30,
  style,
  captionStyle: "white-pill",
  language: "ur",
  brand,
  captions,
  scenes: [{ id: "a", durationSec: 4, headline: "گھر کی بنی روٹی کا اصل ذائقہ", subtext: "آٹا ہم خود پیستے ہیں", voiceoverText: words.join(" ") }],
  cta: { text: "مینو کے لیے لکھیں", keyword: "ROTI" },
});

await renderStill(reel("bold"), 70, path.join(OUT, "reel.png"));
await renderStill({ ...reel("magazine"), captions: undefined }, 60, path.join(OUT, "story.png"));
await renderCarousel(
  {
    width: 1080,
    height: 1350,
    style: "bold",
    brand,
    slides: [
      { headline: "روٹی کو نرم رکھنے کے تین طریقے", body: "ہمارے تنور سے آپ کے کچن تک" },
      { headline: "کپڑے میں لپیٹیں", body: "گرم روٹی کو صاف سوتی کپڑے میں رکھیں تاکہ وہ نرم رہے۔" },
    ],
  } as never,
  path.join(OUT, "carousel"),
);
await renderImagePost(
  {
    kind: "image",
    width: 1080,
    height: 1350,
    design: "tip",
    brand,
    eyebrow: "آج کا مشورہ",
    headline: "روٹی فریج میں نہ رکھیں",
    bullets: ["ٹھنڈک سے روٹی سخت ہو جاتی ہے", "کمرے کے درجہ حرارت پر رکھیں", "کھانے سے پہلے توے پر گرم کریں"],
  } as never,
  path.join(OUT, "image"),
);
console.log("written to", OUT);
