// Gemini voice-over (Google AI Studio key): natural narration in Urdu and English. Older (2.x) models get a short
// delivery note ("warm, heartfelt, brisk reel pace") in front of the text; 3.x models read the text verbatim, so they
// get the line alone.
// Returns mono Float32 samples at 24 kHz. This is Studio's only voice engine: errors are thrown, never papered over.
import { geminiKey } from "./config.ts";
export { geminiKey };

// Each TTS model has its own free daily limit, so when one model's day is used up the next Gemini model is tried.
// GEMINI_TTS_MODEL (comma-separated) overrides the order. Only models that read Urdu cleanly are listed:
// gemini-3.8-flash-lite-tts padded short Urdu lines and garbled them (a 1.5 s line came back as 5.5 s and the sound
// check heard 81% wrong letters), and gemini-2.5-flash-preview-tts returned no audio.
export const GEMINI_TTS_MODELS = (process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts,gemini-3.1-flash-tts-preview")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);
export const GEMINI_TTS_MODEL = GEMINI_TTS_MODELS[0];
/** model -> time it may be tried again after its daily quota ran out (or the key can't use it) */
const resting = new Map<string, number>();
const liveModel = () => GEMINI_TTS_MODELS.find((m) => (resting.get(m) ?? 0) <= Date.now());
/** Same line and voice: one request. Repeated dhikr lines ("1 / 5" ... "5 / 5") cost a single call. */
const cache = new Map<string, Float32Array>();

/** Prebuilt Gemini voices offered in Studio (id "gemini:<Name>"). */
export const GEMINI_VOICES = [
  { name: "Charon", gender: "male", note: "calm, informative" },
  { name: "Algenib", gender: "male", note: "deep, gravelly" },
  { name: "Enceladus", gender: "male", note: "breathy, meditative" },
  { name: "Orus", gender: "male", note: "firm" },
  { name: "Sulafat", gender: "female", note: "warm" },
  { name: "Kore", gender: "female", note: "firm" },
  { name: "Achernar", gender: "female", note: "soft" },
];
export const DEFAULT_GEMINI_VOICE = "Algenib";

const MIN_GAP_MS = Number(process.env.GEMINI_TTS_GAP_MS) || 6000; // free tier: a few requests per minute
let lastCallAt = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const isGeminiVoice = (v?: string) => !!v && v.startsWith("gemini:");
// after a quota/billing failure, stop calling Gemini for an hour (the rest of the reel fails fast with the reason)
let pausedUntil = 0;
let pausedWhy = "";
export const geminiAvailable = () => !geminiUnavailableReason();
/** Why Gemini can't voice a line right now, or "" when it can. */
export function geminiUnavailableReason(): string {
  if (!geminiKey()) return "no Google AI Studio API key (Settings > Voice-over)";
  if (Date.now() <= pausedUntil) return `${pausedWhy || "quota used up"}; try again after ${new Date(pausedUntil).toISOString().slice(11, 16)} UTC`;
  if (!liveModel()) return "every Gemini TTS model's free daily limit is used up; try again tomorrow";
  return "";
}

/** Models that speak everything in the text field (no stage directions in the transcript). */
export const speaksPrompt = (model: string) => /^gemini-(?:[3-9]|\d{2,})\./.test(model);

const DELIVERY: Record<string, string> = {
  ur: "Read this in natural Pakistani Urdu, warm and heartfelt, like a reminder to a friend, at a natural brisk pace for a short reel, with only brief pauses between lines:",
  ar: "Recite this Arabic dhikr in classical Arabic (fusha), not in an Urdu or Persian accent: pronounce every letter and every harakah exactly as written, with correct Arabic sounds (ع ح ق ض ظ), calm, clear and reverent:",
  en: "Read this warmly and heartfelt at a natural brisk pace for a short reel, with only brief pauses between lines:",
};

/** 3.8+ takes the delivery next to the text (part.speech_metadata.style), so it is acted, not spoken. */
export const takesStyle = (model: string) => {
  const [major, minor] = (model.match(/^gemini-(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
  return major > 3 || (major === 3 && minor >= 8);
};
const DHIKR_STYLE = "calm and reverent, every letter and vowel at its proper length, flowing at a natural speaking pace with no pauses between words";

/** The request part for one line. `style` is the reel's delivery; Arabic dhikr always keeps its own calm one. */
export function geminiPart(model: string, text: string, lang: "ur" | "en" | "ar", style?: string) {
  if (!speaksPrompt(model)) return { text: `${DELIVERY[lang]}\n${text}` };
  if (!style?.trim() || !takesStyle(model)) return { text };
  return { text, speech_metadata: { style: lang === "ar" ? DHIKR_STYLE : style.trim().slice(0, 300) } };
}

export async function geminiSamples(text: string, opts: { voice?: string; lang: "ur" | "en" | "ar"; style?: string }): Promise<Float32Array> {
  const key = geminiKey();
  if (!key) throw new Error("No Gemini API key");
  const name = (opts.voice && isGeminiVoice(opts.voice) ? opts.voice.slice(7) : "") || DEFAULT_GEMINI_VOICE;
  // Gemini 3.x TTS reads the whole text field as a verbatim transcript: a delivery note in front of the line is
  // spoken aloud (15 Dec 2026: "Read this warmly…" came out in an English reel). Only older models get the note.
  const bodyFor = (model: string) => ({
    contents: [{ parts: [geminiPart(model, text, opts.lang, opts.style)] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: name } } },
    },
  });
  const cacheKey = `${name}|${opts.lang}|${opts.style ?? ""}|${text}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit.slice();
  // The free tier allows only a few requests a minute: on 429 wait as long as Google asks (retryDelay), up to
  // 4 tries, and keep calls spaced so a 10-scene reel doesn't trip the limit in the first place.
  let res: Response | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    const model = liveModel();
    if (!model) throw new Error("Gemini TTS: every model's free daily limit is used up");
    const gap = MIN_GAP_MS - (Date.now() - lastCallAt);
    if (gap > 0) await sleep(gap);
    lastCallAt = Date.now();
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(bodyFor(model)),
      signal: AbortSignal.timeout(90_000),
    });
    if (res.status === 404) {
      resting.set(model, Date.now() + 24 * 3600_000); // this key can't use the model
      attempt--;
      continue;
    }
    if (res.status !== 429) break;
    const txt = await res.text();
    if (/per ?day|PerDay|daily/i.test(txt) && GEMINI_TTS_MODELS.some((m) => m !== model && (resting.get(m) ?? 0) <= Date.now())) {
      // this model's day is used up: rest it for an hour and try the next model at once
      resting.set(model, Date.now() + 3600_000);
      console.warn(`[voice] Gemini ${model}: free daily limit reached, trying the next model`);
      attempt--;
      continue;
    }
    // a daily quota that is used up won't come back in a minute: give up (the render fails with this reason)
    if (/per ?day|PerDay|daily/i.test(txt) || attempt === 3) {
      pausedUntil = Date.now() + 3600_000;
      pausedWhy = /per ?day|PerDay|daily/i.test(txt) ? "Gemini free daily limit reached" : "Gemini rate limit (429) kept failing";
    }
    if (/per ?day|PerDay|daily/i.test(txt) || attempt === 3) throw new Error(`Gemini TTS 429: ${txt.slice(0, 200)}`);
    const sec = Number(txt.match(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/)?.[1]) || 20 * (attempt + 1);
    await sleep(Math.min(65, sec + 1) * 1000);
  }
  if (!res || !res.ok) throw new Error(`Gemini TTS ${res?.status}: ${(await res?.text())?.slice(0, 200)}`);
  const json: any = await res.json();
  const part = json?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data);
  if (!part) throw new Error("Gemini TTS returned no audio");
  let buf = Buffer.from(part.inlineData.data, "base64");
  // WAV (44-byte RIFF header) or raw 16-bit PCM, both 24 kHz mono
  if (buf.subarray(0, 4).toString("ascii") === "RIFF") {
    const at = buf.indexOf("data");
    buf = buf.subarray(at >= 0 ? at + 8 : 44);
  }
  const out = new Float32Array(Math.floor(buf.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  if (cache.size >= 200) cache.delete(cache.keys().next().value as string);
  cache.set(cacheKey, out);
  return out.slice();
}
