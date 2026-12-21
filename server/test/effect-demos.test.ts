// A reel that teaches a video effect plays it on screen instead of only naming it (Furqan, 21 Dec 2026: "jo hum
// keh rahay hai woh khud video may ho to user ziada engage rehta hai").
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "effect-demos-test-"));
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST"]) delete process.env[k];

const { effectNamed, EFFECTS } = await import("../../shared/effect-demos.ts");
const R = await import("../src/picture-review.ts");
const P = await import("../src/planner.ts");
const { sfxEventsFor } = await import("../src/sfx.ts");

const pic = (n: string) => ({ src: `https://x/${n}.jpg`, kind: "image" as const });

test("headlines name effects in the usual spellings", () => {
  assert.equal(effectNamed("1. Speed ramp")?.id, "speed-ramp");
  assert.equal(effectNamed("Whip pan: tez ghoom kar")?.id, "whip-pan");
  assert.equal(effectNamed("Match-cut")?.id, "match-cut");
  assert.equal(effectNamed("Dolly zoom, 5. Rack focus")?.id, "dolly-zoom"); // the first one named
  assert.equal(effectNamed("Focus pull karo")?.id, "rack-focus");
  assert.equal(effectNamed("Prompt mein naam likho"), undefined);
  assert.equal(new Set(EFFECTS.map((e) => e.id)).size, EFFECTS.length);
});

test("a scene that names an effect gets a demo, two-shot effects a different second picture", async () => {
  const pool = ["a", "a", "b"].map(pic);
  const media = { next: async () => pool.shift() };
  const scene: any = { id: "s1", durationSec: 3, headline: "Whip pan", media: pic("a") };
  const demo = await P.sceneDemo({ headline: "Whip pan" }, scene, media, "shop reel");
  assert.equal(demo?.effect, "whip-pan");
  assert.equal(demo?.media2?.src, "https://x/b.jpg"); // the same picture again is skipped
  assert.equal(await P.sceneDemo({ headline: "Speed ramp" }, { ...scene, media: undefined }, media, "q"), undefined); // nothing to play it on
  assert.equal((await P.sceneDemo({ headline: "Ek tip", demo: { effect: "crash-zoom" } }, scene, media, "q"))?.effect, "crash-zoom");
  assert.equal(await P.sceneDemo({ headline: "Ek tip", demo: { effect: "spin" } }, scene, media, "q"), undefined);
});

test("the gate holds a reel that names an effect without playing it", () => {
  const spec = (scenes: any[], extra: any = {}) => ({ type: "reel" as const, spec: { scenes, ...extra } as any });
  const named = { id: "s", headline: "2. Whip pan", media: pic("a") };
  assert.match(R.demoGap(spec([{ id: "h", headline: "Hook" }, named]))!, /scene 2 \(Whip pan\)/);
  assert.equal(R.demoGap(spec([{ ...named, demo: { effect: "whip-pan" } }])), undefined);
  // HyperFrames templates can't play effects
  assert.ok(R.demoGap({ type: "reel", spec: { engine: "hyperframes", templateInput: { scenes: [{ ...named, demo: { effect: "whip-pan" } }] } } as any }));
  assert.equal(R.demoGap(spec([{ id: "x", headline: "Prompt likho" }])), undefined);
  // an example prompt in the subtext is not a scene about that effect
  assert.equal(R.demoGap(spec([{ id: "y", headline: "Ek clip, ek effect", subtext: 'Prompt: "jhumka par speed ramp"', media: pic("a") }])), undefined);
  assert.equal(R.coverageGap({ type: "reel", spec: { scenes: [named] } as any }), R.demoGap(spec([named]))); // no brand gate needed
});

test("an effect scene sounds where the effect hits, without a cut whoosh", () => {
  const ev = sfxEventsFor({
    sfxOff: false,
    sfxTransitions: 5,
    scenes: [
      { id: "a", durationSec: 2, headline: "Hook" },
      { id: "b", durationSec: 4, headline: "Crash zoom", media: pic("a"), demo: { effect: "crash-zoom" } },
    ],
  } as any);
  const hit = ev.find((e) => e.kind === "impact");
  assert.equal(Math.round(hit!.atMs), 2000 + 4000 * 0.45);
  assert.equal(ev.filter((e) => (e.kind === "whoosh" || e.kind === "swipe") && Math.round(e.atMs) === 2000).length, 0);
});
