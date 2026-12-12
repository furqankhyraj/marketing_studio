import { test } from "node:test";
import assert from "node:assert/strict";
import { contentStyle } from "../src/reel-craft.ts";

const azkaar: any = { niche: "morning evening", summary: "Morning and evening azkaar app with tasbih counter", voice: "", products: [], keywords: ["azkaar"] };
const bakery: any = { niche: "bakery", summary: "Sourdough bakery", voice: "", products: [], keywords: [] };

test("content picks the reel type", () => {
  assert.deepEqual(contentStyle("Hasbunallah, say it with me", azkaar), { style: "noor", backdrop: "storm-calm" });
  assert.equal(contentStyle("حسبنا اللہ کا اصل مطلب کیا ہے؟", azkaar)?.style, "vox");
  assert.equal(contentStyle("یا رب! سن رہے ہیں؟", azkaar)?.style, "pukaar");
  assert.equal(contentStyle("Morning adhkar reminder", azkaar), undefined);
  // devotional looks never go to other brands; the explainer does
  assert.equal(contentStyle("Ya Allah help", bakery), undefined);
  assert.equal(contentStyle("What sourdough starter actually means", bakery)?.style, "vox");
});

test("stories and history topics get the explainer", () => {
  assert.equal(contentStyle("Write about: the birth of Imam Ali (AS) in the Kaaba", { niche: "Shia dhikr app" } as any)?.style, "vox");
  assert.equal(contentStyle("امام علیؑ کی ولادت کا واقعہ", {} as any)?.style, "vox");
});
