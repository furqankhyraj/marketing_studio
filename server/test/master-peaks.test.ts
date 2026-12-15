import { test } from "node:test";
import assert from "node:assert/strict";
import { correctedCeiling, LIMITER_CEILING, TARGET_TP, TP_RECHECK } from "../src/audio.ts";

const db = (x: number) => 20 * Math.log10(x);

test("no second encode when the encoded peak is inside the limit", () => {
  assert.equal(correctedCeiling(LIMITER_CEILING, -1.6), undefined);
  assert.equal(correctedCeiling(LIMITER_CEILING, TP_RECHECK), undefined);
  assert.equal(correctedCeiling(LIMITER_CEILING, undefined), undefined);
  assert.equal(correctedCeiling(LIMITER_CEILING, Number.NaN), undefined);
});

test("an encoder overshoot lowers the limiter ceiling by the overshoot plus a margin", () => {
  // the Azkaar chapter that failed: +4.3 dBTP after the encode
  const c = correctedCeiling(LIMITER_CEILING, 4.3)!;
  assert.ok(c < LIMITER_CEILING);
  assert.ok(Math.abs(db(LIMITER_CEILING) - db(c) - (4.3 - TARGET_TP + 0.5)) < 1e-9);
  // just over the recheck line still gets a cut
  assert.ok(correctedCeiling(LIMITER_CEILING, -1.1)! < LIMITER_CEILING);
});

test("the ceiling never drops below about -12 dBFS", () => {
  assert.equal(correctedCeiling(LIMITER_CEILING, 40), 0.25);
});
