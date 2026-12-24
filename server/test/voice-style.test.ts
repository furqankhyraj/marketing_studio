// Delivery style for Gemini 3.8+ voices: sent beside the text (never spoken), Arabic dhikr keeps its calm one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { geminiPart } from "../../voice/src/gemini.ts";

test("a style goes in speech_metadata on 3.8+, and the text stays word for word", () => {
  assert.deepEqual(geminiPart("gemini-3.8-flash-tts", "آج جمعرات ہے۔", "ur", "warm"), { text: "آج جمعرات ہے۔", speech_metadata: { style: "warm" } });
  assert.deepEqual(geminiPart("gemini-3.8-flash-tts", "Hello", "en"), { text: "Hello" });
});
test("models that can't take a style never get it", () => {
  assert.deepEqual(geminiPart("gemini-3.1-flash-tts-preview", "Hello", "en", "warm"), { text: "Hello" });
});
test("Arabic dhikr is recited calmly whatever the reel's style is", () => {
  const p: any = geminiPart("gemini-3.8-flash-tts", "سُبْحَانَ اللّٰهِ", "ar", "excited sales voice");
  assert.match(p.speech_metadata.style, /reverent/);
});
