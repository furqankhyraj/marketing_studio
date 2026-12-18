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
