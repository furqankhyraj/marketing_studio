// Voice-over clean-up before the mix: some TTS takes carry a loud "jhatka" (a ~0.15 s static thump) at line ends.
// Its signature is two loud bursts split by a short run of exact digital silence, which real speech never has, so
// it is found reliably and muted in place (timings and captions don't move). Furqan heard it in every Saqqa reel
// (18 Dec 2026); the cleaned copy sits next to the original as <name>.clean.wav and is rebuilt when the voice changes.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const SR = 48000;

function rmsAt(x: Float32Array, a: number, b: number): number {
  a = Math.max(0, a);
  b = Math.min(x.length, b);
  if (b <= a) return 0;
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / (b - a));
}

/** [start, end) sample ranges of the bursts. */
export function findVoiceBursts(x: Float32Array, sr = SR): [number, number][] {
  const w = Math.round(sr / 100); // 10 ms
  const frames: number[] = [];
  for (let i = 0; i + w <= x.length; i += w) frames.push(rmsAt(x, i, i + w));
  const voiced = frames.filter((r) => r > 0.02).sort((a, b) => a - b);
  if (!voiced.length) return [];
  const med = voiced[Math.floor(voiced.length / 2)];
  const hi = Math.max(0.35, 2.5 * med);
  const lo = Math.max(0.12, 1.1 * med);
  const out: [number, number][] = [];
  const zMin = Math.round(sr * 0.0125), zMax = Math.round(sr * 0.067);
  for (let i = 0; i < x.length; ) {
    if (Math.abs(x[i]) >= 1e-4) {
      i++;
      continue;
    }
    let j = i;
    while (j < x.length && Math.abs(x[j]) < 1e-4) j++;
    if (j - i >= zMin && j - i <= zMax && i > w && j + w < x.length && rmsAt(x, i - w, i) > hi && rmsAt(x, j, j + w) > hi) {
      // widen to the whole thump on both sides (at most 120 ms back, 220 ms on)
      let a = i;
      while (a - w >= Math.max(0, i - Math.round(sr * 0.12)) && rmsAt(x, a - w, a) > lo) a -= w;
      let b = j;
      while (b + w <= Math.min(x.length, j + Math.round(sr * 0.22)) && rmsAt(x, b, b + w) > lo) b += w;
      out.push([a, b]);
    }
    i = j;
  }
  return out;
}

/** Mute the bursts in place with 5 ms fades. Returns how many were muted. */
export function muteVoiceBursts(x: Float32Array, sr = SR): number {
  const regs = findVoiceBursts(x, sr);
  const f = Math.round(sr * 0.005);
  for (const [a, b] of regs) {
    for (let i = Math.max(0, a - f); i < Math.min(x.length, b + f); i++) {
      const g = i < a ? (a - i) / f : i >= b ? (i - b + 1) / f : 0;
      x[i] *= Math.min(1, g);
    }
  }
  return regs.length;
}

function ffmpegPcm(ffmpeg: string, file: string): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ["-v", "error", "-i", file, "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { windowsHide: true });
    const chunks: Buffer[] = [];
    p.stdout.on("data", (d) => chunks.push(d));
    p.stderr.resume();
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited ${code}`));
      const buf = Buffer.concat(chunks);
      resolve(new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4)).slice());
    });
  });
}

function writeFloatWav(file: string, x: Float32Array) {
  writeFloat(file, Buffer.from(x.buffer, x.byteOffset, x.length * 4), 1);
}

function writeFloat(file: string, data: Buffer, channels: number) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); // IEEE float
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 4 * channels, 28);
  h.writeUInt16LE(4 * channels, 32);
  h.writeUInt16LE(32, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

/** The voice file to mix: a cleaned copy when the voice has bursts, else the file itself. Never throws. */
export async function cleanVoiceFile(file: string, ffmpeg: string | undefined): Promise<string> {
  if (!ffmpeg || !fs.existsSync(file)) return file;
  const out = path.join(path.dirname(file), path.basename(file, path.extname(file)) + ".clean.wav");
  try {
    if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(file).mtimeMs) return out;
    const x = await ffmpegPcm(ffmpeg, file);
    const n = muteVoiceBursts(x);
    if (!n) return file;
    writeFloatWav(out, x);
    console.log(`[audio] voice clean-up: muted ${n} thump(s) in ${path.basename(file)}`);
    return out;
  } catch (e: any) {
    console.warn("[audio] voice clean-up skipped:", e?.message ?? e);
    return file;
  }
}

/**
 * A deeper voice for a post (spec.voicePitch, in semitones, -6..+6): the pitch moves, the pace stays, so the voice
 * still lines up with its scenes. Gemini TTS has no pitch control and Algenib is already its deepest male voice;
 * Furqan (18 Dec 2026) wanted a softer, deeper voice for heart-softening dhikr reels. Writes "<name>.pitch<N>.wav".
 */
export async function pitchVoiceFile(file: string, ffmpeg: string | undefined, semitones: number): Promise<string> {
  const st = Math.max(-6, Math.min(6, Math.round(Number(semitones) * 2) / 2));
  if (!ffmpeg || !st || !fs.existsSync(file)) return file;
  const out = path.join(path.dirname(file), `${path.basename(file, path.extname(file))}.pitch${st}.wav`);
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(file).mtimeMs) return out;
  const f = Math.pow(2, st / 12);
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(ffmpeg, ["-v", "error", "-y", "-i", file, "-af", `aresample=48000,asetrate=${Math.round(48000 * f)},aresample=48000,atempo=${(1 / f).toFixed(5)}`, "-c:a", "pcm_s16le", out], { windowsHide: true });
  if (r.status !== 0 || !fs.existsSync(out)) {
    console.warn("[audio] voice pitch skipped:", String(r.stderr ?? "").slice(0, 300));
    return file;
  }
  console.log(`[audio] voice pitch ${st} semitones: ${path.basename(out)}`);
  return out;
}

/**
 * The room of a post's "studio" voice (spec.voiceRoom): a stereo impulse response of a soft, dark hall, written once
 * per folder. Its samples add up to 1 per channel (what newer ffmpeg versions
 * scale it to anyway, so every version gives the same level), so the reverb's level is set only by the mixer (audio.ts).
 */
export function writeRoomImpulse(file: string) {
  const n = Math.round(1.6 * SR);
  const pre = Math.round(0.025 * SR); // a short gap keeps the words clear of their own echo
  let seed = 7; // fixed noise: the same room on every render
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2147483648) - 1;
  const data = Buffer.alloc(n * 8);
  const lp = 1 - Math.exp((-2 * Math.PI * 4200) / SR);
  const hp = 1 - Math.exp((-2 * Math.PI * 250) / SR);
  for (let ch = 0; ch < 2; ch++) {
    const x = new Float32Array(n);
    let a = 0;
    let b = 0;
    let sum = 0;
    for (let i = pre; i < n; i++) {
      a += lp * (rnd() * Math.exp((-4.6 * (i - pre)) / SR) - a);
      b += hp * (a - b);
      x[i] = a - b;
      sum += Math.abs(x[i]);
    }
    const g = 1 / sum;
    for (let i = 0; i < n; i++) data.writeFloatLE(x[i] * g, i * 8 + ch * 4);
  }
  writeFloat(file, data, 2);
}
