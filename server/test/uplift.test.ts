import { test } from "node:test";
import assert from "node:assert/strict";
import { upliftChunks } from "../../voice/src/uplift.ts";
import { languageGuide, narrationFor } from "../src/language.ts";

const spec = { scenes: [{ voiceoverText: "آج کی video" }] } as never;

test("Uplift is the default Urdu voice only when its key is set", () => {
  delete process.env.UPLIFT_API_KEY;
  assert.notEqual(narrationFor(spec, undefined).voice, "uplift:v_8eelc901");
  assert.match(languageGuide("ur"), /never Roman Urdu or English letters/);
  process.env.UPLIFT_API_KEY = "test-key";
  assert.equal(narrationFor(spec, undefined).voice, "uplift:v_8eelc901");
  assert.match(languageGuide("ur"), /keep English words in English letters/);
  assert.match(languageGuide("ur-roman"), /keep English words in English letters/);
  delete process.env.UPLIFT_API_KEY;
});

test("long text is split under the 2500-character limit without losing words", () => {
  const text = "یہ ایک جملہ ہے۔ ".repeat(400).trim();
  const parts = upliftChunks(text);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 2500));
  assert.equal(parts.join(" "), text);
});
