import fs from "node:fs";
import path from "node:path";
import { modelsDir } from "./config.ts";
import { writeWav } from "./wav.ts";
import { PIPER_VOICES, DEFAULT_URDU_VOICE, isPiperVoice, detectLang, piperSamples } from "./piper.ts";
import { GEMINI_VOICES, geminiAvailable, geminiSamples, isGeminiVoice } from "./gemini.ts";
import { EDGE_VOICES, edgeSamples, edgeUsable, isEdgeVoice } from "./edge.ts";
import { UPLIFT_VOICES, isUpliftVoice, upliftAvailable, upliftSamples } from "./uplift.ts";

/** Narration language. "auto" (default) picks per chunk: Arabic-script text → Urdu (Piper), else English (Kokoro). */
export type VoiceLang = "en" | "ur" | "auto";

export const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const SAMPLE_RATE = 24000;
export const DEFAULT_VOICE = "af_heart";
const SCENE_GAP_MS = 250;
const SENTENCE_GAP_MS = 120;

export interface VoiceMeta {
  id: string;
  name: string;
  gender: string;
  accent: string;
}

/** Kokoro-82M v1.0 English voices (American "a*", British "b*"; f = female, m = male). */
const VOICES: VoiceMeta[] = [
  ["af_heart", "Heart"], ["af_alloy", "Alloy"], ["af_aoede", "Aoede"], ["af_bella", "Bella"],
  ["af_jessica", "Jessica"], ["af_kore", "Kore"], ["af_nicole", "Nicole"], ["af_nova", "Nova"],
  ["af_river", "River"], ["af_sarah", "Sarah"], ["af_sky", "Sky"],
  ["am_adam", "Adam"], ["am_echo", "Echo"], ["am_eric", "Eric"], ["am_fenrir", "Fenrir"],
  ["am_liam", "Liam"], ["am_michael", "Michael"], ["am_onyx", "Onyx"], ["am_puck", "Puck"],
  ["am_santa", "Santa"],
  ["bf_alice", "Alice"], ["bf_emma", "Emma"], ["bf_isabella", "Isabella"], ["bf_lily", "Lily"],
  ["bm_daniel", "Daniel"], ["bm_fable", "Fable"], ["bm_george", "George"], ["bm_lewis", "Lewis"],
].map(([id, name]) => ({
  id,
  name,
  gender: id[1] === "f" ? "female" : "male",
  accent: id[0] === "a" ? "American" : "British",
}));

export function listVoices(): VoiceMeta[] {
  return [
    ...VOICES.map((v) => ({ ...v })),
    ...PIPER_VOICES.map((v) => ({ id: v.id, name: v.name, gender: v.gender, accent: v.accent })),
    ...EDGE_VOICES.map((v) => ({ ...v })),
    ...(process.env.UPLIFT_API_KEY ? UPLIFT_VOICES.map((v) => ({ ...v })) : []),
    ...(geminiAvailable() ? GEMINI_VOICES.map((v) => ({ id: `gemini:${v.name}`, name: `${v.name} (Gemini, ${v.note})`, gender: v.gender, accent: "Urdu + English" })) : []),
  ];
}

// ---- lazy model load (once per process) ----
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type KokoroInstance = any;
let ttsPromise: Promise<KokoroInstance> | null = null;
export let lastLoadInfo: { loadMs: number; dtype: string; cacheDir: string } | null = null;

function getTTS(): Promise<KokoroInstance> {
  if (!ttsPromise) {
    ttsPromise = (async () => {
      const t0 = Date.now();
      const cacheDir = modelsDir();
      fs.mkdirSync(cacheDir, { recursive: true });
      const hf = await import("@huggingface/transformers");
      hf.env.cacheDir = cacheDir;
      hf.env.allowRemoteModels = true;
      const { KokoroTTS } = await import("kokoro-js");
      const dtype = (process.env.KOKORO_DTYPE as "q8" | "fp32" | undefined) || "q8";
      const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, { dtype, device: "cpu" });
      lastLoadInfo = { loadMs: Date.now() - t0, dtype, cacheDir };
      return tts;
    })().catch((e) => {
      ttsPromise = null; // allow retry next call
      throw e;
    });
  }
  return ttsPromise;
}

/** Pre-load the model (downloads it on first run). */
export async function warmup(): Promise<void> {
  await getTTS();
}

function resolveVoice(voice?: string): string {
  if (voice && VOICES.some((v) => v.id === voice)) return voice;
  return DEFAULT_VOICE;
}

/** Split long text into sentence-ish chunks so Kokoro's ~510-token context is never exceeded. */
function chunkText(text: string, maxChars = 350): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) ?? [clean];
  const out: string[] = [];
  let cur = "";
  for (const s0 of sentences) {
    const s = s0.trim();
    if (!s) continue;
    if (s.length > maxChars) {
      if (cur) { out.push(cur); cur = ""; }
      // hard-split on commas / words
      let part = "";
      for (const w of s.split(/(?<=,)\s+|\s+/)) {
        if ((part + " " + w).length > maxChars && part) { out.push(part); part = w; }
        else part = part ? part + " " + w : w;
      }
      if (part) out.push(part);
      continue;
    }
    if ((cur + " " + s).length > maxChars && cur) { out.push(cur); cur = s; }
    else cur = cur ? cur + " " + s : s;
  }
  if (cur) out.push(cur);
  return out;
}

function trimSilence(a: Float32Array, threshold = 0.004, padSamples = Math.round(SAMPLE_RATE * 0.03)): Float32Array {
  let s = 0;
  let e = a.length - 1;
  while (s < a.length && Math.abs(a[s]) < threshold) s++;
  while (e > s && Math.abs(a[e]) < threshold) e--;
  if (s >= e) return new Float32Array(0);
  return a.subarray(Math.max(0, s - padSamples), Math.min(a.length, e + padSamples + 1));
}

function concat(parts: Float32Array[]): Float32Array {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Float32Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const silence = (ms: number) => new Float32Array(Math.round((SAMPLE_RATE * ms) / 1000));

/**
 * Raw synthesis to samples (24 kHz mono float). Urdu-script text goes to Piper (Urdu voice); Latin text always
 * goes to Kokoro, so Latin is never fed to the Urdu voice (espeak "ur" can't read Roman Urdu / English).
 */
// Arabic dhikr and verses inside an Urdu line ("حَسْبُنَا اللّٰہُ وَنِعْمَ الْوَکِیْلُ۔ ہمیں اللہ کافی ہے") must be read as
// Arabic, not with Urdu sounds. Urdu prose almost never carries harakat, so a sentence where at least a fifth of the
// letters carry a harakah is treated as Arabic and read by an Arabic delivery (Gemini) or the Arabic Edge voice.
const HARAKAT = /[\u064B-\u0652\u0670]/g;
const AR_LETTER = /[\u0621-\u064A\u0671-\u06D3]/g;
export function isArabicRecitation(s: string): boolean {
  const letters = (s.match(AR_LETTER) ?? []).length;
  return letters >= 3 && (s.match(HARAKAT) ?? []).length / letters >= 0.2;
}
/** Urdu spellings of Arabic letters (ہ ک ی ۃ) → Arabic ones, so an Arabic voice reads them as Arabic. */
export const toArabicLetters = (s: string) => s.replace(/[\u06C1\u06BE]/g, "\u0647").replace(/\u06A9/g, "\u0643").replace(/\u06CC/g, "\u064A").replace(/\u06C3/g, "\u0629").replace(/\u06D4/g, ".");
/** Split a line into Urdu and Arabic-recitation sentences, merging neighbours of the same kind. */
export function splitRecitation(text: string): { text: string; ar: boolean }[] {
  const parts = text.split(/(?<=[\u06D4.!?\u061F])\s+/).filter((p) => p.trim());
  const out: { text: string; ar: boolean }[] = [];
  for (const p of parts) {
    const ar = isArabicRecitation(p);
    const last = out[out.length - 1];
    if (last && last.ar === ar) last.text += " " + p; else out.push({ text: p, ar });
  }
  return out;
}

async function synthSamples(text: string, voice?: string, speed?: number, lang: VoiceLang = "auto"): Promise<Float32Array> {
  if (detectLang(text) === "ur") {
    const segs = splitRecitation(text);
    if (segs.some((g) => g.ar)) {
      const out: Float32Array[] = [];
      for (const g of segs) {
        if (out.length) out.push(silence(180));
        out.push(g.ar ? await arabicSamples(toArabicLetters(g.text), voice, speed) : await synthOne(g.text, voice, speed, lang));
      }
      return concat(out);
    }
  }
  return synthOne(text, voice, speed, lang);
}

/** Arabic recitation: Gemini with an Arabic delivery (same speaker as the Urdu lines), else the free Arabic Edge voice. */
async function arabicSamples(text: string, voice?: string, speed?: number): Promise<Float32Array> {
  if (geminiAvailable() && !isEdgeVoice(voice)) {
    try { return trimSilence(await geminiSamples(text, { voice: isGeminiVoice(voice) ? voice : undefined, lang: "ar" })); }
    catch (e: any) { console.warn("[voice] Gemini Arabic failed, using Edge:", e?.message ?? e); }
  }
  if (edgeUsable()) {
    try { return trimSilence(await edgeSamples(text, { lang: "ar", speed })); }
    catch (e: any) { console.warn("[voice] Edge Arabic failed, using the Urdu voice:", e?.message ?? e); }
  }
  return synthOne(text, voice, speed, "auto");
}

async function synthOne(text: string, voice?: string, speed?: number, lang: VoiceLang = "auto"): Promise<Float32Array> {
  // `lang` only steers voice defaults: Urdu-script text always needs Piper (Kokoro can't read it even if "en"
  // was requested), and Latin text always needs Kokoro (even if "ur" was requested).
  void lang;
  const textLang = detectLang(text) === "ur" ? "ur" : "en";
  // Uplift AI (UPLIFT_API_KEY): the default for Urdu once the key is set. A voice chosen by name (Gemini, Edge,
  // Piper, including the Arabic one) still wins; without the key, or if a call fails, the voices below take over.
  if (upliftAvailable() && textLang === "ur" && (!voice || isUpliftVoice(voice))) {
    try {
      return trimSilence(await upliftSamples(text, { voice }));
    } catch (e: any) {
      console.warn("[voice] Uplift TTS failed, using the next voice:", e?.message ?? e);
    }
  }
  // Gemini (Google AI Studio key): chosen explicitly, or the default for Urdu once a key is set (far more natural
  // than the offline Urdu voice). Any failure falls back to the offline voices so a render never breaks.
  if (geminiAvailable() && (isGeminiVoice(voice) || textLang === "ur")) {
    try {
      return trimSilence(await geminiSamples(text, { voice, lang: textLang }));
    } catch (e: any) {
      console.warn("[voice] Gemini TTS failed, using the offline voice:", e?.message ?? e);
    }
  }
  // Free Edge neural voices (no key): chosen explicitly, or the default for Urdu (Pakistani Asad) when Gemini isn't set.
  if (edgeUsable() && (isEdgeVoice(voice) || (textLang === "ur" && !isPiperVoice(voice)))) {
    try {
      return trimSilence(await edgeSamples(text, { voice: isEdgeVoice(voice) ? voice : undefined, lang: textLang, speed }));
    } catch (e: any) {
      console.warn("[voice] Edge TTS failed, using the offline voice:", e?.message ?? e);
    }
  }
  if (isGeminiVoice(voice) || isEdgeVoice(voice) || isUpliftVoice(voice)) voice = undefined;
  if (detectLang(text) === "ur") {
    const uv = isPiperVoice(voice) ? voice : DEFAULT_URDU_VOICE;
    return trimSilence(await piperSamples(text, { voice: uv, speed, sampleRate: SAMPLE_RATE }));
  }
  const tts = await getTTS();
  // A Piper voice id with Latin text: fall back to a Kokoro voice of the same gender.
  const v = isPiperVoice(voice) ? (/female/.test(voice!) ? DEFAULT_VOICE : "am_michael") : resolveVoice(voice);
  const sp = Math.min(2, Math.max(0.5, speed ?? 1));
  const parts: Float32Array[] = [];
  for (const chunk of chunkText(text)) {
    const audio = await tts.generate(chunk, { voice: v, speed: sp });
    const data: Float32Array = audio.audio;
    if (audio.sampling_rate && audio.sampling_rate !== SAMPLE_RATE) {
      throw new Error(`Unexpected Kokoro sample rate ${audio.sampling_rate}`);
    }
    if (parts.length) parts.push(silence(SENTENCE_GAP_MS));
    parts.push(trimSilence(data));
  }
  return concat(parts);
}

export async function synthesize(
  text: string,
  opts: { voice?: string; speed?: number; lang?: VoiceLang; outFile: string },
): Promise<{ path: string; durationMs: number }> {
  const samples = await synthSamples(text, opts.voice, opts.speed, opts.lang);
  const outFile = path.resolve(opts.outFile);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  writeWav(outFile, samples, SAMPLE_RATE);
  return { path: outFile, durationMs: Math.round((samples.length / SAMPLE_RATE) * 1000) };
}

export async function synthesizeScenes(
  scenes: { id: string; text: string }[],
  opts: { voice?: string; speed?: number; lang?: VoiceLang; outDir: string },
): Promise<{ path: string; durationMs: number; scenes: { id: string; startMs: number; endMs: number }[] }> {
  const parts: Float32Array[] = [];
  const timings: { id: string; startMs: number; endMs: number }[] = [];
  let cursor = 0; // samples
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    if (i > 0) {
      const gap = silence(SCENE_GAP_MS);
      parts.push(gap);
      cursor += gap.length;
    }
    const s = sc.text?.trim() ? await synthSamples(sc.text, opts.voice, opts.speed, opts.lang) : new Float32Array(0);
    const startMs = Math.round((cursor / SAMPLE_RATE) * 1000);
    parts.push(s);
    cursor += s.length;
    timings.push({ id: sc.id, startMs, endMs: Math.round((cursor / SAMPLE_RATE) * 1000) });
  }
  const all = concat(parts);
  const outDir = path.resolve(opts.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "voiceover.wav");
  writeWav(outFile, all, SAMPLE_RATE);
  return { path: outFile, durationMs: Math.round((all.length / SAMPLE_RATE) * 1000), scenes: timings };
}
