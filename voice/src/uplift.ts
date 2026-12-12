// Uplift AI voice-over (key from Settings, or UPLIFT_API_KEY): Pakistani Urdu narration, the first choice for Urdu once the key is set.
// Text goes in Urdu script with English words in English letters. Returns mono Float32 samples at 24 kHz, like the
// other voices. API: https://docs.upliftai.org/api-reference/endpoint/text-to-speech (no speed setting; a narration
// that overruns the reel is sped up by the server).

import { upliftKey } from "./config.ts";

const URL = "https://api.upliftai.org/v1/synthesis/text-to-speech";
export const UPLIFT_MAX_CHARS = 2500;
export const UPLIFT_VOICES = [
  { id: "uplift:v_8eelc901", name: "Info / Education (Uplift)", gender: "unspecified", accent: "Urdu (Pakistan)" },
  { id: "uplift:v_30s70t3a", name: "News (Uplift)", gender: "unspecified", accent: "Urdu (Pakistan)" },
  { id: "uplift:v_yypgzenx", name: "Dada Jee: older, warm (Uplift)", gender: "male", accent: "Urdu (Pakistan)" },
  { id: "uplift:v_kwmp7zxt", name: "Gen Z (Uplift)", gender: "unspecified", accent: "Urdu (Pakistan)" },
  // from the owner's Uplift dashboard (Dec 2026)
  { id: "uplift:seerah-educator", name: "Seerah Educator (Uplift)", gender: "male", accent: "Urdu (Pakistan)" },
  { id: "uplift:male-narrator", name: "Male Narrator (Uplift)", gender: "male", accent: "Urdu (Pakistan)" },
  { id: "uplift:horror-narrator", name: "Horror Narrator: deep, suspense (Uplift)", gender: "male", accent: "Urdu (Pakistan)" },
  { id: "uplift:crisp-storyteller", name: "Crisp Storyteller (Uplift)", gender: "unspecified", accent: "Urdu (Pakistan)" },
];
export const DEFAULT_UPLIFT_VOICE = "v_8eelc901";
export const isUpliftVoice = (v?: string) => !!v && v.startsWith("uplift:");

// a refused key or an exhausted limit: skip Uplift for a while so the rest of the reel goes straight to the fallback
let pausedUntil = 0;
let pausedKey = ""; // a new key in Settings is tried at once
export const upliftAvailable = () => {
  const key = upliftKey();
  return !!key && (key !== pausedKey || Date.now() > pausedUntil);
};
/** Same line and voice: one paid request. */
const cache = new Map<string, Float32Array>();

/** Pieces of at most `max` characters, cut after a sentence or comma where possible. */
export function upliftChunks(text: string, max = UPLIFT_MAX_CHARS): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const stop = Math.max(...["۔", "؟", ".", "!", "?", "،", ","].map((c) => head.lastIndexOf(c))) + 1;
    const cut = stop > max / 2 ? stop : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

async function request(text: string, voiceId: string): Promise<Buffer> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(URL, {
      method: "POST",
      headers: { authorization: `Bearer ${upliftKey()}`, "content-type": "application/json" },
      body: JSON.stringify({ voiceId, text, outputFormat: "MP3_22050_128" }),
      signal: AbortSignal.timeout(120_000),
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, res.status === 429 ? 30_000 : 2_000));
      continue;
    }
    pausedKey = upliftKey() ?? "";
    if ([401, 402, 403].includes(res.status)) pausedUntil = Date.now() + 3600_000;
    if (res.status === 429) pausedUntil = Date.now() + 60_000;
    throw new Error(`Uplift TTS ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

export async function upliftSamples(text: string, opts: { voice?: string } = {}): Promise<Float32Array> {
  const voiceId = isUpliftVoice(opts.voice) ? opts.voice!.slice(7) : DEFAULT_UPLIFT_VOICE;
  const key = `${voiceId}|${text}`;
  const hit = cache.get(key);
  if (hit) return hit.slice();
  const parts: Float32Array[] = [];
  for (const chunk of upliftChunks(text)) {
    const mp3 = await request(chunk, voiceId);
    if (mp3.length < 500) throw new Error("Uplift TTS returned no audio");
    // loaded here: edge.ts needs msedge-tts, which only the render worker (voice/) installs
    const { mp3ToPcm } = await import("./edge.ts");
    parts.push(await mp3ToPcm(mp3));
  }
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  if (cache.size >= 200) cache.delete(cache.keys().next().value as string);
  cache.set(key, out);
  return out.slice();
}
