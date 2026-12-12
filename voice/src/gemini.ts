// Gemini voice-over (Google AI Studio key): natural, directable narration in Urdu and English. The text is sent
// with a short delivery note ("warm, slow, heartfelt") so the read fits devotional and emotional reels.
// Returns mono Float32 samples at 24 kHz, the same rate as the offline voices, so the rest of the pipeline is unchanged.
import { geminiKey } from "./config.ts";

export const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";

/** Prebuilt Gemini voices offered in Studio (id "gemini:<Name>"). */
export const GEMINI_VOICES = [
  { name: "Charon", gender: "male", note: "calm, informative" },
  { name: "Algenib", gender: "male", note: "deep, gravelly" },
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
// after a quota/billing failure, skip Gemini for an hour so the rest of the reel goes straight to the free Edge voice
let pausedUntil = 0;
export const geminiAvailable = () => !!geminiKey() && Date.now() > pausedUntil;

const DELIVERY: Record<string, string> = {
  ur: "Read this in natural Pakistani Urdu, warm, slow and heartfelt, like a gentle reminder to a friend, with small pauses between lines:",
  en: "Read this warmly and slowly, heartfelt and calm, with small pauses between lines:",
};

export async function geminiSamples(text: string, opts: { voice?: string; lang: "ur" | "en" }): Promise<Float32Array> {
  const key = geminiKey();
  if (!key) throw new Error("No Gemini API key");
  const name = (opts.voice && isGeminiVoice(opts.voice) ? opts.voice.slice(7) : "") || DEFAULT_GEMINI_VOICE;
  const body = {
    contents: [{ parts: [{ text: `${DELIVERY[opts.lang]}\n${text}` }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: name } } },
    },
  };
  // The free tier allows only a few requests a minute: on 429 wait as long as Google asks (retryDelay), up to
  // 4 tries, and keep calls spaced so a 10-scene reel doesn't trip the limit in the first place.
  let res: Response | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    const gap = MIN_GAP_MS - (Date.now() - lastCallAt);
    if (gap > 0) await sleep(gap);
    lastCallAt = Date.now();
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    if (res.status !== 429) break;
    const txt = await res.text();
    // a daily quota that is used up won't come back in a minute: give up and let the free Edge voice take over
    if (/per ?day|PerDay|daily/i.test(txt) || attempt === 3) pausedUntil = Date.now() + 3600_000;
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
  return out;
}
