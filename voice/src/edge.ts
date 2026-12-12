// Free neural voice-over through Microsoft Edge's online "Read aloud" voices (no key, no billing). Pakistani Urdu
// (ur-PK Asad / Uzma) and many English voices. Used for Urdu narration by default and for any "edge:<ShortName>"
// voice; Gemini (when a working key is set) and the offline voices stay as alternatives. Needs internet.
import { spawn } from "node:child_process";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { ffmpegPath } from "./config.ts";

export const EDGE_VOICES = [
  { id: "edge:ur-PK-AsadNeural", name: "Asad (Urdu, Pakistan)", gender: "male", accent: "Urdu (Pakistan)" },
  { id: "edge:ur-PK-UzmaNeural", name: "Uzma (Urdu, Pakistan)", gender: "female", accent: "Urdu (Pakistan)" },
  { id: "edge:ar-SA-HamedNeural", name: "Hamed (Arabic)", gender: "male", accent: "Arabic" },
  { id: "edge:en-US-AndrewMultilingualNeural", name: "Andrew (English, warm)", gender: "male", accent: "American" },
  { id: "edge:en-GB-RyanNeural", name: "Ryan (English)", gender: "male", accent: "British" },
  { id: "edge:en-US-AvaMultilingualNeural", name: "Ava (English, warm)", gender: "female", accent: "American" },
];
export const DEFAULT_EDGE_URDU = "ur-PK-AsadNeural";
export const DEFAULT_EDGE_EN = "en-US-AndrewMultilingualNeural";
export const isEdgeVoice = (v?: string) => !!v && v.startsWith("edge:");
// Edge offline / blocked: stop trying for the rest of the process after a failure
let edgeDown = false;
export const edgeUsable = () => process.env.EDGE_TTS !== "off" && !edgeDown;

export async function mp3ToPcm(mp3: Buffer): Promise<Float32Array> {
  const out: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", "24000", "pipe:1"]);
    p.stdout.on("data", (d) => out.push(d));
    p.on("error", reject);
    p.on("close", (c) => (c === 0 ? resolve() : reject(new Error(`ffmpeg exited ${c}`))));
    p.stdin.end(mp3);
  });
  const buf = Buffer.concat(out);
  const f = new Float32Array(Math.floor(buf.length / 2));
  for (let i = 0; i < f.length; i++) f[i] = buf.readInt16LE(i * 2) / 32768;
  return f;
}

/** Narration through an Edge neural voice. `rate` like "-8%" slows it a little for a calmer read. */
export async function edgeSamples(text: string, opts: { voice?: string; lang: "ur" | "en" | "ar"; speed?: number }): Promise<Float32Array> {
  const name = opts.lang === "ar" ? "ar-SA-HamedNeural" : isEdgeVoice(opts.voice) ? opts.voice!.slice(5) : opts.lang === "ur" ? DEFAULT_EDGE_URDU : DEFAULT_EDGE_EN;
  const pct = Math.round(((opts.speed ?? 0.92) - 1) * 100); // default a touch slower than normal: calmer, clearer
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(name, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text, { rate: `${pct >= 0 ? "+" : ""}${pct}%` });
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Edge TTS timed out")), 60_000);
      audioStream.on("data", (d: Buffer) => chunks.push(d));
      audioStream.on("end", () => (clearTimeout(t), resolve()));
      audioStream.on("error", (e: Error) => (clearTimeout(t), reject(e)));
    });
    const mp3 = Buffer.concat(chunks);
    if (mp3.length < 500) throw new Error("Edge TTS returned no audio");
    return await mp3ToPcm(mp3);
  } catch (e) {
    edgeDown = true;
    throw e;
  } finally {
    try { tts.close(); } catch { /* already closed */ }
  }
}
