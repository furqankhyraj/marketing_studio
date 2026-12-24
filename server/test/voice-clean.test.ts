import { test } from "node:test";
import assert from "node:assert/strict";
import { findVoiceBursts, muteVoiceBursts } from "../src/voice-clean.ts";

const SR = 48000;
function speech(sec: number, seed = 1) {
  const x = new Float32Array(Math.round(sec * SR));
  let s = seed;
  for (let i = 0; i < x.length; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    x[i] = 0.2 * Math.sin((2 * Math.PI * 140 * i) / SR) * (0.7 + 0.3 * Math.sin(i / 900)) + 0.02 * ((s / 2 ** 32) * 2 - 1);
  }
  return x;
}
function thump(x: Float32Array, at: number) {
  const a = Math.round(at * SR);
  for (let i = 0; i < 0.04 * SR; i++) x[a + i] = 0.7 * Math.sin(i / 7);
  const g = a + Math.round(0.04 * SR);
  for (let i = 0; i < 0.03 * SR; i++) x[g + i] = 0; // the tell: exact digital silence inside
  const b = g + Math.round(0.03 * SR);
  for (let i = 0; i < 0.1 * SR; i++) x[b + i] = 0.7 * Math.sin(i / 5);
}

test("the TTS thump (burst, digital silence, burst) is found and muted; plain speech is left alone", () => {
  const clean = speech(4);
  assert.equal(findVoiceBursts(clean).length, 0);
  const x = speech(4);
  thump(x, 1.0);
  thump(x, 2.5);
  assert.equal(findVoiceBursts(x).length, 2);
  assert.equal(muteVoiceBursts(x), 2);
  let peak = 0;
  for (let i = Math.round(1.0 * SR); i < Math.round(1.17 * SR); i++) peak = Math.max(peak, Math.abs(x[i]));
  assert.ok(peak < 0.05, `thump still there (${peak})`);
  assert.ok(Math.abs(x[Math.round(0.5 * SR)]) === Math.abs(speech(4)[Math.round(0.5 * SR)])); // speech untouched
});

test("voicePitch lowers the voice and keeps its length (so it stays on its scenes)", async () => {
  const { FFMPEG } = await import("../src/audio.ts");
  if (!FFMPEG) return; // no ffmpeg on this machine
  const { pitchVoiceFile } = await import("../src/voice-clean.ts");
  const { spawnSync } = await import("node:child_process");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pitch-"));
  const src = path.join(dir, "v.wav");
  spawnSync(FFMPEG, ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=24000", src]);
  assert.equal(await pitchVoiceFile(src, FFMPEG, 0), src);
  const out = await pitchVoiceFile(src, FFMPEG, -9); // clamped to -6 semitones: 440 Hz -> 311 Hz
  assert.notEqual(out, src);
  const pcm = spawnSync(FFMPEG, ["-v", "error", "-i", out, "-f", "s16le", "-ac", "1", "-ar", "48000", "-"], { maxBuffer: 1 << 24 }).stdout as Buffer;
  const n = pcm.length / 2;
  assert.ok(Math.abs(n / 48000 - 2) < 0.08, `length ${n / 48000}s`);
  let zc = 0;
  let sign = 0; // crossings with hysteresis, so small resampling ripples near zero don't count
  for (let i = 0; i < n; i++) {
    const v = pcm.readInt16LE(i * 2);
    const sg = v > 2000 ? 1 : v < -2000 ? -1 : 0;
    if (sg && sg !== sign) {
      if (sign) zc++;
      sign = sg;
    }
  }
  const hz = zc / 2 / (n / 48000);
  assert.ok(Math.abs(hz - 311) < 15, `pitch ${hz} Hz`);
});

test("voiceRoom: the voice rings on into the pause, and the mix keeps its length", async () => {
  const { FFMPEG, masterAudio, probeMedia } = await import("../src/audio.ts");
  if (!FFMPEG) return; // no ffmpeg on this machine
  const { writeRoomImpulse } = await import("../src/voice-clean.ts");
  const { spawnSync } = await import("node:child_process");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "room-"));
  const f = (n: string) => path.join(dir, n);
  spawnSync(FFMPEG, ["-v", "error", "-f", "lavfi", "-i", "color=black:s=64x64:d=4:r=10", "-pix_fmt", "yuv420p", f("raw.mp4")]);
  spawnSync(FFMPEG, ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=24000", f("v.wav")]);
  writeRoomImpulse(f("room.wav"));
  const tailDb = async (room?: string) => {
    const out = f(room ? "wet.mp4" : "dry.mp4");
    await masterAudio({ videoPath: f("raw.mp4"), outPath: out, voice: { path: f("v.wav"), segments: [{ startMs: 0, endMs: 2000, atMs: 500 }], room } });
    assert.ok(Math.abs((await probeMedia(out)).durationSec - 4) < 0.15);
    const pcm = spawnSync(FFMPEG, ["-v", "error", "-i", out, "-f", "s16le", "-ac", "1", "-ar", "48000", "-"], { maxBuffer: 1 << 24 }).stdout as Buffer;
    const rms = (a: number, b: number) => {
      let e = 0;
      for (let i = Math.round(a * 48000); i < b * 48000; i++) e += (pcm.readInt16LE(i * 2) / 32768) ** 2;
      return 10 * Math.log10(e / ((b - a) * 48000) + 1e-12);
    };
    return rms(2.6, 2.8) - rms(1, 2);
  };
  assert.ok((await tailDb()) < -50);
  const wet = await tailDb(f("room.wav"));
  assert.ok(wet > -30 && wet < -10, `tail ${wet} dB under the voice`);
});
