// Trial twins: pure helpers, container params for a trial copy, and keeping a copy in step with its normal reel.
// Run: cd server && npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "trial-twin-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "http://localhost:4397";
delete process.env.ANTHROPIC_API_KEY;

const db = await import("../src/db.ts");
const tt = await import("../src/trial-twin.ts");
const { reelContainerExtras, shareToFeed, stripOptional } = await import("../src/igparams.ts");
import type { Brand, Post } from "../../shared/types.ts";

after(() => {
  try {
    db.db.close();
  } catch {
    /* ignore */
  }
  fs.rmSync(DATA, { recursive: true, force: true });
});

const NOW = Date.parse("2026-12-20T10:00:00Z");
const iso = (h: number) => new Date(NOW + h * 3600_000).toISOString();
const brand: Brand = { id: "b1", name: "Azkaar", analysisStatus: "done", igConnected: false, createdAt: iso(0), updatedAt: iso(0), trialTwin: { enabled: true, leadHours: 3, graduation: "MANUAL" } } as Brand;
db.saveBrand(brand);

function reel(over: Partial<Post> = {}): Post {
  return {
    id: "r1", brandId: "b1", type: "reel", status: "approved", title: "Nazar ki dua", hook: "Nazar lagi hai?", caption: "c", hashtags: [],
    spec: { scenes: [] } as any, scheduledAt: iso(10), mediaUrls: ["/files/renders/r1/r1/reel.mp4"], revision: 1, changeRequests: [],
    createdAt: iso(-5), updatedAt: iso(-5), collaborators: ["friend"], platforms: { instagram: true, youtube: true, tiktok: true },
    ...over,
  } as Post;
}

test("settings are clamped and default to a manual trial 3 hours before", () => {
  assert.deepEqual(tt.trialTwinOf({}), { enabled: false, leadHours: 3, graduation: "MANUAL" });
  assert.equal(tt.trialTwinOf({ trialTwin: { enabled: true, leadHours: 99, graduation: "X" as any } }).leadHours, 24);
  assert.equal(tt.normalizeTrialTwin({ enabled: true, leadHours: 6, graduation: "MANUAL" }, { enabled: false }).leadHours, 6);
});

test("twin time is lead hours before the reel, never in the past", () => {
  assert.equal(tt.twinTime(iso(10), 3, NOW), iso(7));
  assert.equal(tt.twinTime(iso(1), 3, NOW), iso(0));
});

test("only approved, unposted, normal Instagram reels need a twin", () => {
  assert.ok(tt.needsTwin(reel(), NOW));
  assert.ok(!tt.needsTwin(reel({ status: "ready" }), NOW));
  assert.ok(!tt.needsTwin(reel({ type: "carousel" }), NOW));
  assert.ok(!tt.needsTwin(reel({ trial: { enabled: true, graduation: "MANUAL" } }), NOW));
  assert.ok(!tt.needsTwin(reel({ twinOf: "x" }), NOW));
  assert.ok(!tt.needsTwin(reel({ trialTwinId: "x" }), NOW));
  assert.ok(!tt.needsTwin(reel({ platforms: { instagram: false, youtube: true } }), NOW));
  assert.ok(!tt.needsTwin(reel({ scheduledAt: iso(-1) }), NOW));
});

test("picks the best other hook without problem flags", () => {
  const v = (text: string, score: number, flags?: string[]) => ({ text, score, scores: { curiosity: 5, specificity: 5, clarity: 5 }, source: "llm" as const, flags });
  assert.equal(tt.pickHook({ hook: "A", hookVariants: [v("a", 9), v("B", 8, ["weak opener"]), v("C", 6)] }), "C");
  assert.equal(tt.pickHook({ hook: "A", hookVariants: [v("B", 8, ["weak"])] }), "B");
  assert.equal(tt.pickHook({ hook: "A", hookVariants: [] }), undefined);
});

test("the twin is an Instagram-only trial copy with no collaborators or posting state", () => {
  const x = tt.twinPost(reel({ igMediaId: "m", fbPostId: "f", autopilot: true } as any), tt.trialTwinOf(brand), "t1", NOW);
  assert.equal(x.id, "t1");
  assert.equal(x.twinOf, "r1");
  assert.deepEqual(x.trial, { enabled: true, graduation: "MANUAL" });
  assert.deepEqual(x.platforms, { instagram: true, youtube: false, tiktok: false });
  assert.equal(x.scheduledAt, iso(7));
  assert.equal(x.collaborators, undefined);
  assert.equal(x.igMediaId, undefined);
  assert.equal(x.fbPostId, undefined);
  assert.equal((x as any).autopilot, undefined);
});

test("a trial container sends trial_params, no share_to_feed and no collaborators", () => {
  const t = reel({ trial: { enabled: true, graduation: "MANUAL" } });
  const x = reelContainerExtras(t);
  assert.deepEqual(x.trial_params, { graduation_strategy: "MANUAL" });
  assert.equal(x.collaborators, undefined);
  assert.equal(shareToFeed(t), false);
  assert.deepEqual(reelContainerExtras(reel()).collaborators, ["friend"]);
});

test("a twin follows its reel: moved when rescheduled, deleted when sent back", async () => {
  db.savePost(reel({ trialTwinId: "t1" }));
  db.savePost(tt.twinPost(reel(), tt.trialTwinOf(brand), "t1", NOW));
  db.updatePost("r1", (x) => void (x.scheduledAt = iso(20)));
  await tt.sweepTrialTwins(NOW); // brand not connected to Instagram: no new copies, but existing ones are synced
  assert.equal(db.getPost("t1")?.scheduledAt, iso(17));
  db.updatePost("r1", (x) => void (x.status = "ready"));
  await tt.sweepTrialTwins(NOW);
  assert.equal(db.getPost("t1"), undefined);
  assert.equal(db.getPost("r1")?.trialTwinId, undefined);
});

test("the retry without optional params never drops trial_params (a trial must not go out as a normal reel)", () => {
  const r = stripOptional({ media_type: "REELS", trial_params: { graduation_strategy: "MANUAL" }, audio_name: "x", thumb_offset: 1000 });
  assert.deepEqual(r.body.trial_params, { graduation_strategy: "MANUAL" });
  assert.equal(r.body.audio_name, undefined);
  assert.deepEqual(r.removed.sort(), ["audio_name", "thumb_offset"]);
});
