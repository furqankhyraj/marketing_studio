import fs from "node:fs";
import path from "node:path";
import { writeWav } from "./wav.ts";
import { detectLang } from "./lang.ts";
import { GEMINI_VOICES, geminiKey, geminiSamples, geminiUnavailableReason } from "./gemini.ts";

/** Narration language. "auto" (default) picks per chunk from the script; "ar" reads Arabic-script lines as Arabic. */
export type VoiceLang = "en" | "ur" | "ar" | "auto";

// Every voice-over comes from Google AI Studio (Gemini TTS). There is no other engine and no fallback: when Gemini
// can't voice a line, synthesis throws and the render fails with that message (owner, 14 Dec 2026).
export const SAMPLE_RATE = 24000;
const SCENE_GAP_MS = 250;

export interface VoiceMeta {
  id: string;
  name: string;
  gender: string;
  accent: string;
}

export function listVoices(): VoiceMeta[] {
  return GEMINI_VOICES.map((v) => ({ id: `gemini:${v.name}`, name: `${v.name} (Google AI Studio, ${v.note})`, gender: v.gender, accent: "Urdu + English + Arabic" }));
}

/** Nothing to load: the voice is an online API. Kept so callers that warm up still work. */
export async function warmup(): Promise<void> {}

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

// Arabic dhikr and verses inside an Urdu line ("حَسْبُنَا اللّٰہُ وَنِعْمَ الْوَکِیْلُ۔ ہمیں اللہ کافی ہے") must be read as
// Arabic, not with Urdu sounds. Urdu prose almost never carries harakat, so a sentence where at least a fifth of the
// letters carry a harakah is treated as Arabic and read with Gemini's Arabic delivery (same speaker).
const HARAKAT = /[\u064B-\u0652\u0670]/g;
const AR_LETTER = /[\u0621-\u064A\u0671-\u06D3]/g;
export function isArabicRecitation(s: string): boolean {
  const letters = (s.match(AR_LETTER) ?? []).length;
  return letters >= 3 && (s.match(HARAKAT) ?? []).length / letters >= 0.2;
}
/** Urdu spellings of Arabic letters (ہ ک ی ۃ) → Arabic ones, so the Arabic delivery reads them as Arabic. */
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

async function synthSamples(text: string, voice?: string, lang?: VoiceLang, style?: string): Promise<Float32Array> {
  if (!geminiKey()) throw new Error("Voice-over needs a Google AI Studio (Gemini) API key: add it in Settings > Voice-over. Studio has no other voice.");
  const textLang = detectLang(text);
  if (textLang === "ur" && lang === "ar") return geminiLine(toArabicLetters(text), voice, "ar", style);
  if (textLang === "ur") {
    const segs = splitRecitation(text);
    if (segs.some((g) => g.ar)) {
      const out: Float32Array[] = [];
      for (const g of segs) {
        if (out.length) out.push(silence(180));
        out.push(await geminiLine(g.ar ? toArabicLetters(g.text) : g.text, voice, g.ar ? "ar" : "ur", style));
      }
      return concat(out);
    }
  }
  return geminiLine(text, voice, textLang, style);
}

async function geminiLine(text: string, voice: string | undefined, lang: "ur" | "en" | "ar", style?: string): Promise<Float32Array> {
  const why = geminiUnavailableReason();
  if (why) throw new Error(`Google AI Studio voice unavailable: ${why}`);
  try {
    return trimSilence(await geminiSamples(text, { voice, lang, style }));
  } catch (e: any) {
    throw new Error(`Google AI Studio voice failed: ${e?.message ?? e}`);
  }
}

export async function synthesize(
  text: string,
  opts: { voice?: string; speed?: number; lang?: VoiceLang; style?: string; outFile: string },
): Promise<{ path: string; durationMs: number }> {
  const samples = await synthSamples(text, opts.voice, opts.lang, opts.style);
  const outFile = path.resolve(opts.outFile);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  writeWav(outFile, samples, SAMPLE_RATE);
  return { path: outFile, durationMs: Math.round((samples.length / SAMPLE_RATE) * 1000) };
}

export async function synthesizeScenes(
  scenes: { id: string; text: string }[],
  opts: { voice?: string; speed?: number; lang?: VoiceLang; style?: string; outDir: string },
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
    const s = sc.text?.trim() ? await synthSamples(sc.text, opts.voice, opts.lang, opts.style) : new Float32Array(0);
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
