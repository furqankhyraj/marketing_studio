// Music tagging for the audio reviewer: LAION CLAP (laion/clap-htsat-unfused, Apache-2.0), the quantized ONNX export
// Xenova/clap-htsat-unfused, run on the CPU by @huggingface/transformers (Apache-2.0), which kokoro-js already brings.
// Zero-shot: the track is compared with short text descriptions, so the label sets live with the caller.
// Downloads ~160 MB into <dataDir>/models on first use. The loaded model takes ~700 MB of RAM that isn't given back,
// so the server runs it in a short-lived process (engines.ts callOnce); loading it from disk takes a few seconds.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { modelsDir } from "./config.ts";
import { readWav } from "./wav.ts";
import { ffmpegPath, run } from "./whisper.ts";

export const CLAP_MODEL = process.env.CLAP_MODEL || "Xenova/clap-htsat-unfused";
const RATE = 48_000; // CLAP's feature extractor works on 48 kHz mono
const WINDOW_SEC = 10;

type Classifier = (audio: Float32Array, labels: string[], opts?: { hypothesis_template?: string }) => Promise<{ label: string; score: number }[]>;
let classifier: Promise<Classifier> | null = null;
function getClassifier(): Promise<Classifier> {
  if (!classifier) {
    classifier = (async () => {
      const hf = await import("@huggingface/transformers");
      const cacheDir = modelsDir();
      fs.mkdirSync(cacheDir, { recursive: true });
      hf.env.cacheDir = cacheDir;
      hf.env.allowRemoteModels = true;
      const pipe = await hf.pipeline("zero-shot-audio-classification", CLAP_MODEL, { dtype: "q8", device: "cpu" });
      return pipe as unknown as Classifier;
    })().catch((e) => {
      classifier = null; // try again next time
      throw e;
    });
  }
  return classifier;
}

/** Start times of up to `count` windows spread over the first `usedSec` seconds of the audio. */
export function windowStarts(durationSec: number, usedSec: number, count = 3): number[] {
  const span = Math.max(0, Math.min(durationSec, usedSec || durationSec));
  if (span <= WINDOW_SEC) return [0];
  const last = span - WINDOW_SEC;
  return Array.from({ length: count }, (_, i) => Math.round((last * (i + 0.5)) / count * 10) / 10);
}

/**
 * How well each label describes the audio, averaged over a few 10-second windows of the part the reel uses.
 * groups: { name: [label prompts] }; each group is scored on its own (softmax within the group).
 */
export async function tagAudio(
  file: string,
  groups: Record<string, string[]>,
  opts: { usedSec?: number; durationSec?: number } = {},
): Promise<Record<string, { label: string; score: number }[]>> {
  const ff = ffmpegPath();
  if (!ff) throw new Error("ffmpeg-static binary not available");
  const clap = await getClassifier();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "smcp-clap-"));
  try {
    const starts = windowStarts(opts.durationSec ?? opts.usedSec ?? WINDOW_SEC, opts.usedSec ?? 0);
    const sums: Record<string, Map<string, number>> = Object.fromEntries(Object.keys(groups).map((g) => [g, new Map<string, number>()]));
    let n = 0;
    for (const [i, at] of starts.entries()) {
      const wav = path.join(tmp, `w${i}.wav`);
      await run(ff, ["-y", "-loglevel", "error", "-ss", String(at), "-t", String(WINDOW_SEC), "-i", path.resolve(file), "-ar", String(RATE), "-ac", "1", "-c:a", "pcm_s16le", wav]);
      const { samples } = readWav(wav);
      if (samples.length < RATE) continue; // under a second of audio: nothing to judge
      for (const [g, labels] of Object.entries(groups)) {
        for (const r of await clap(samples, labels, { hypothesis_template: "{}" })) sums[g].set(r.label, (sums[g].get(r.label) ?? 0) + r.score);
      }
      n++;
    }
    if (!n) throw new Error("the track has less than a second of audio");
    return Object.fromEntries(
      Object.entries(sums).map(([g, m]) => [g, [...m.entries()].map(([label, s]) => ({ label, score: s / n })).sort((a, b) => b.score - a.score)]),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
