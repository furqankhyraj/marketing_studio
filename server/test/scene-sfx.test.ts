import { test } from "node:test";
import assert from "node:assert/strict";
import { sceneCues, sfxEventsFor, renderSfx, htmlSceneSfxEvents } from "../src/sfx.ts";
import { loopPlan } from "../../shared/loop-plan.ts";

test("scene cues land on the scene's timeline and replace its whoosh", () => {
  const spec: any = {
    sfxOff: false,
    endCardOff: true,
    scenes: [
      { id: "a", durationSec: 4, headline: "" },
      { id: "b", durationSec: 6, headline: "", sfx: [{ kind: "drone" }, { kind: "heartbeat", at: 1, len: 3 }, { kind: "boom", at: -1 }] },
      { id: "c", durationSec: 3, headline: "" },
    ],
  };
  const ev = sfxEventsFor(spec);
  assert.equal(ev.filter((e) => e.kind === "whoosh").length, 1); // only scene c's cut
  const drone = ev.find((e) => e.kind === "drone")!;
  assert.equal(drone.atMs, 4000);
  assert.equal(drone.lenMs, 6000);
  assert.deepEqual(ev.filter((e) => e.kind === "heartbeat").map((e) => Math.round(e.atMs)), [5000, 5950, 6900]);
  assert.equal(ev.find((e) => e.kind === "boom")!.atMs, 9000);
});

test("unknown cue kinds are ignored and the new voices synthesize without NaN", () => {
  assert.equal(sceneCues([{ kind: "nope" as any }], 0, 3).length, 0);
  const { L } = renderSfx(sceneCues([{ kind: "wind" }, { kind: "drone" }, { kind: "heartbeat", len: 2 }, { kind: "boom", at: 1 }], 0, 3), 3);
  assert.ok(L.every((x) => Number.isFinite(x)));
  assert.ok(L.some((x) => Math.abs(x) > 0.01));
});

test("film clips never run out: slow down to 0.3x, then loop", () => {
  assert.deepEqual(loopPlan(5, 300, 30), { rate: 0.5, segments: 1, segFrames: 300, xfade: 0 }); // 10 s scene
  const p = loopPlan(5, 900, 30); // 30 s scene, 5 s clip
  assert.equal(p.rate, 0.4);
  assert.ok(p.segments >= 2);
  assert.ok(p.segments * (p.segFrames - p.xfade) + p.xfade >= 900);
});

test("HyperFrames template reels play only the cues their scenes ask for (a drop per dhikr count)", () => {
  const ev = htmlSceneSfxEvents([
    { durationSec: 3.6 },
    { durationSec: 1.6, sfx: [{ kind: "drip", at: 0.08 }] },
    { durationSec: 1.6, sfx: [{ kind: "chime", at: 0.08 }] },
    { durationSec: 6 },
  ]);
  assert.deepEqual(ev.map((e) => [e.kind, Math.round(e.atMs)]), [["drip", 3680], ["chime", 5280]]);
});
