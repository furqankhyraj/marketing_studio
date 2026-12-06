// Beat sheet: estimated and rendered scene timings, the opener as part of the hook window, and the advisory flags.
// Also the GET /api/posts/:id/beats and POST /api/beats routes. Run: cd server && node --import tsx --test test/beats.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "beats-test-"));
process.env.DATA_DIR = DATA;
process.env.AUTO_COVER = "0";

const { beatSheet, WORDS_PER_SEC } = await import("../src/beats.ts");
import type { ReelSpec, Scene } from "../../shared/types.ts";

const words = (n: number, w = "word") => Array.from({ length: n }, () => w).join(" ");
const reel = (scenes: Partial<Scene>[], extra: Partial<ReelSpec> = {}): ReelSpec => ({
  width: 1080,
  height: 1920,
  fps: 30,
  style: "cinematic",
  brand: { name: "B", colors: { primary: "#000", secondary: "#111", accent: "#f00", background: "#000", text: "#fff" } },
  scenes: scenes.map((s, i) => ({ id: `s${i + 1}`, durationSec: 3, headline: "A plain point", ...s })),
  ...extra,
});
const codes = (r: { flags: { code: string }[] }) => r.flags.map((f) => f.code);

test("estimates scene lengths from the narration's words at Studio's rate, labelled as estimates", () => {
  assert.equal(WORDS_PER_SEC, 2.6);
  const r = beatSheet(reel([{ voiceoverText: words(3) }, { voiceoverText: words(13) }, { durationSec: 2.5 }]));
  assert.equal(r.estimate, true);
  assert.equal(r.source, "estimate");
  assert.equal(r.beats[0].dur, 1.5); // 3 words: under the 1.5 s floor the voiceover step uses
  assert.equal(r.beats[1].dur, 5.4); // 13 / 2.6 + 0.35
  assert.equal(r.beats[2].dur, 2.5); // no narration: the authored duration
  assert.equal(r.beats[1].start, 1.5);
  assert.equal(r.totalSec, 9.4);
  assert.match(r.note, /Estimates/);
  // a custom rate
  assert.equal(beatSheet(reel([{ voiceoverText: words(13) }]), { wps: 13 / 1.65 }).beats[0].dur, 2);
});

test("after a render the real scene lengths are used as they are", () => {
  const spec = reel([{ durationSec: 1.8, voiceoverText: words(20) }, { durationSec: 3.2, voiceoverText: words(2) }], { voiceover: { src: "http://x/narration.wav" } });
  const r = beatSheet(spec);
  assert.equal(r.estimate, false);
  assert.equal(r.source, "render");
  assert.deepEqual(r.beats.map((b) => b.dur), [1.8, 3.2]);
  assert.ok(!codes(r).includes("hook-slow"));
  assert.match(r.note, /last render/);
});

test("flags a slow hook scene and any scene over 4 s", () => {
  const r = beatSheet(reel([{ voiceoverText: words(8) }, { voiceoverText: words(12) }, { voiceoverText: words(4) }]));
  assert.deepEqual(codes(r).filter((c) => c !== "nothing-concrete" && c !== "no-hook-echo"), ["hook-slow", "scene-long"]);
  const slow = r.flags.find((f) => f.code === "hook-slow")!;
  assert.match(slow.message, /~3\.4 s/);
  assert.deepEqual(r.flags.find((f) => f.code === "scene-long")!.scenes, [2]);
});

test("the opener counts toward the hook window, not as a slow hook", () => {
  const r = beatSheet(reel([{ voiceoverText: words(3), headline: "Stop pricing like this" }, { voiceoverText: "Stop pricing like this, use 3 tiers" }], { opener: { kind: "fakeout", durationSec: 4.2 } }));
  assert.equal(r.openerSec, 4.2);
  assert.equal(r.hookWindowSec, 5.7);
  assert.ok(!codes(r).includes("hook-slow"));
  assert.equal(r.totalSec, r.openerSec + r.beats[0].dur + r.beats[1].dur);
  // and when scene 1 itself is slow, the message says the opener isn't counted
  const slow = beatSheet(reel([{ voiceoverText: words(9) }], { opener: { kind: "loading" } }));
  assert.match(slow.flags.find((f) => f.code === "hook-slow")!.message, /6 s opener is part of the hook window/);
});

test("three scenes in a row with no number or name are flagged once; numbers, spoken numbers and names break the run", () => {
  const dull = "this part matters a lot for you";
  const r = beatSheet(reel([{ voiceoverText: dull }, { voiceoverText: dull }, { voiceoverText: dull }, { voiceoverText: dull }, { voiceoverText: "Then we shipped it" }]));
  const runs = r.flags.filter((f) => f.code === "nothing-concrete");
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].scenes, [1, 2, 3, 4, 5]);
  for (const concrete of ["It took 3 weeks", "It took twenty minutes", "We filmed it in Lahore last spring", "We cut it in CapCut", "Our AI tool did this"]) {
    const s = beatSheet(reel([{ voiceoverText: dull }, { voiceoverText: concrete }, { voiceoverText: dull }, { voiceoverText: dull }]));
    assert.ok(!codes(s).includes("nothing-concrete"), concrete);
  }
  // a capital at the start of a sentence is not a name
  const starts = beatSheet(reel([{ voiceoverText: "Honestly. Nothing works. Really." }, { voiceoverText: "Try again. Then wait." }, { voiceoverText: "Keep going." }]));
  assert.ok(codes(starts).includes("nothing-concrete"));
  // Urdu-script narration can't be judged for names, so it neither starts nor extends a run
  const urdu = "یہ بات بہت اہم ہے";
  const u = beatSheet(reel([{ voiceoverText: urdu }, { voiceoverText: urdu }, { voiceoverText: urdu }]));
  assert.ok(!codes(u).includes("nothing-concrete"));
});

test("flags a last scene that shares no word with the hook; word forms and the CTA count", () => {
  const scenes = [{ headline: "3 pricing mistakes", voiceoverText: "Three pricing mistakes" }, { voiceoverText: "First one" }, { headline: "That's all", voiceoverText: "Thanks for watching" }];
  assert.ok(codes(beatSheet(reel(scenes))).includes("no-hook-echo"));
  const echoed = [...scenes.slice(0, 2), { headline: "Fix your price", voiceoverText: "Now fix the price" }];
  assert.ok(!codes(beatSheet(reel(echoed))).includes("no-hook-echo"));
  assert.ok(!codes(beatSheet(reel(scenes, { cta: { text: "Comment MISTAKE for the list" } }))).includes("no-hook-echo"));
  // the post's own hook is used when given
  assert.ok(!codes(beatSheet(reel(scenes), { hook: "Say thanks properly" })).includes("no-hook-echo"));
  // a single scene has no separate ending to check
  assert.ok(!codes(beatSheet(reel([{ headline: "Hello there" }]))).includes("no-hook-echo"));
});

test("reports the gap to a target length and flags only a real gap", () => {
  const spec = reel([{ voiceoverText: words(4) }, { voiceoverText: words(9) }, { voiceoverText: words(9) }]);
  const r = beatSheet(spec, { targetSec: 20 });
  assert.equal(r.targetSec, 20);
  assert.equal(r.targetGapSec, Math.round((r.totalSec - 20) * 10) / 10);
  assert.match(r.flags.find((f) => f.code === "length-gap")!.message, /room for about/);
  const close = beatSheet(spec, { targetSec: Math.round(r.totalSec) });
  assert.ok(!codes(close).includes("length-gap"));
  assert.equal(beatSheet(spec).targetGapSec, undefined);
});

test("routes: GET /api/posts/:id/beats and POST /api/beats return the sheet; carousels get a 400; nothing on the post changes", async () => {
  const express = (await import("express")).default;
  const db = await import("../src/db.ts");
  const { registerGrowthRoutes } = await import("../src/growth.ts");
  const app = express();
  app.use(express.json());
  registerGrowthRoutes(app);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status ?? 500).json({ error: err.message }));
  const server = app.listen(0);
  after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const now = new Date().toISOString();
  const post = db.savePost({
    id: "pb1", brandId: "b1", type: "reel", status: "approved", title: "t", hook: "3 pricing mistakes", caption: "", hashtags: [],
    spec: reel([{ voiceoverText: words(9) }, { voiceoverText: "Fix the pricing" }]), mediaUrls: [], revision: 1, changeRequests: [], createdAt: now, updatedAt: now,
  } as any);
  const before = JSON.stringify(db.getPost(post.id));
  const r = await (await fetch(`${base}/api/posts/pb1/beats?target=30`)).json();
  assert.equal(r.estimate, true);
  assert.equal(r.targetSec, 30);
  assert.ok(r.flags.some((f: any) => f.code === "hook-slow"));
  assert.equal(JSON.stringify(db.getPost(post.id)), before, "the beat sheet never changes the post or its status");
  db.savePost({ ...post, id: "pc1", type: "carousel", spec: { width: 1080, height: 1350, style: "x", brand: post.spec.brand, slides: [{ headline: "a" }] } } as any);
  assert.equal((await fetch(`${base}/api/posts/pc1/beats`)).status, 400);
  const pr = await fetch(`${base}/api/beats`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spec: { scenes: [{ id: "a", durationSec: 3, headline: "Hi", voiceoverText: words(2) }] }, targetSec: 15 }) });
  const pj = await pr.json();
  assert.equal(pj.beats.length, 1);
  assert.equal(pj.targetGapSec, -13.5);
  assert.equal((await fetch(`${base}/api/beats`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 400);
  const odd = await fetch(`${base}/api/beats`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spec: { scenes: [null, { id: "a", headline: 5, bullets: "x" }] } }) });
  assert.equal(odd.status, 200, "malformed scenes are skipped, not a server error");
});
