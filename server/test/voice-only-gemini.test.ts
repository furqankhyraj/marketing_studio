// Studio's only voice-over is Google AI Studio (Gemini TTS): no Edge / Uplift / Piper / Kokoro fallback.
// Run: cd server && node --import tsx --test test/voice-only-gemini.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { narrationFor } from "../src/language.ts";
import { listVoices, synthesizeScenes, configure } from "../../voice/src/index.ts";

const urdu = { scenes: [{ voiceoverText: "آج کی video" }] } as never;
const english = { scenes: [{ voiceoverText: "Hello there" }] } as never;

test("every narration gets a Google AI Studio voice", () => {
  assert.deepEqual(narrationFor(urdu, undefined), { lang: "ur", voice: "gemini:Algenib" });
  assert.deepEqual(narrationFor(english, undefined, "af_heart"), { lang: "en", voice: "gemini:Algenib" });
  // old picks (Edge, Uplift, Piper) are ignored; a Gemini pick wins
  assert.equal(narrationFor({ ...(urdu as object), voice: "edge:ur-PK-AsadNeural" } as never, { brain: { voiceId: "uplift:v_8eelc901" } } as never).voice, "gemini:Algenib");
  assert.equal(narrationFor(urdu, { brain: { voiceId: "gemini:Charon" } } as never).voice, "gemini:Charon");
  assert.equal(narrationFor({ ...(urdu as object), language: "ar" } as never, undefined).lang, "ar");
});

test("only Gemini voices are listed", () => {
  const ids = listVoices().map((v) => v.id);
  assert.ok(ids.length > 0 && ids.every((id) => id.startsWith("gemini:")));
});

test("without a key the voice-over fails clearly instead of using another voice", async () => {
  delete process.env.GEMINI_API_KEY;
  configure({ geminiApiKey: "" });
  await assert.rejects(
    synthesizeScenes([{ id: "s1", text: "Hello" }], { outDir: path.join(os.tmpdir(), "vo-only-gemini") }),
    /Google AI Studio/,
  );
});
