// Voice profile from the owner's own reels: speaking rate from word timings, the draft → owner approval flow (no
// prompt sees a draft), no numbers or results taken from transcripts, kept through brain edits and re-analysis,
// the hosted "needs the PC" answer, and the beat sheet using the measured rate.
// Run: cd server && node --import tsx --test test/voice-profile.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "voice-profile-test-"));
process.env.DATA_DIR = DATA;
process.env.AUTO_COVER = "0";
delete process.env.ANTHROPIC_API_KEY;

const vp = await import("../src/voice-profile.ts");
const db = await import("../src/db.ts");
const { normalizeBrain, heuristicBrain } = await import("../src/brain.ts");
import type { Brand, TranscriptSegment } from "../../shared/types.ts";

after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const now = new Date().toISOString();
function brand(id: string, extra: Partial<Brand> = {}): Brand {
  const b: Brand = { id, name: "Clay Co", analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now, ...extra };
  b.brain ??= heuristicBrain(b);
  return db.saveBrand(b);
}
function video(brandId: string, id: string): string {
  const file = path.join(DATA, `${id}.mp4`);
  fs.writeFileSync(file, "x");
  db.saveAsset({ id, brandId, kind: "video", url: `http://localhost/files/${id}.mp4`, path: file, originalName: `${id}.mp4`, mime: "video/mp4", size: 1, createdAt: now });
  return id;
}

/** n words, one every `stepMs`, each `lenMs` long, starting at `at`. */
function speech(text: string, at = 0, stepMs = 400, lenMs = 300): TranscriptSegment {
  const words = text.split(" ").map((w, i) => ({ text: w, startMs: at + i * stepMs, endMs: at + i * stepMs + lenMs }));
  return { startMs: at, endMs: words[words.length - 1].endMs, text, words };
}
/** words / speaking seconds for speech() of each line, as the measurement should add them up */
const rateOf = (lines: string[]) => {
  const n = lines.map((l) => l.split(" ").length);
  const ms = n.reduce((a, k) => a + (k - 1) * 400 + 300, 0);
  return Math.round((n.reduce((a, k) => a + k, 0) / (ms / 1000)) * 100) / 100;
};
const LINES = [
  "Honestly the glaze is where most of my mornings go and I love it. You just keep dipping and checking the colour again.",
  "Look, nobody tells you how messy the studio gets. You just keep going and clean it up at the end of the week.",
  "We made 40 mugs for a client and sales doubled last month. Honestly the kiln does most of the work.",
];

test("speaking rate: words over the time spent speaking, long pauses left out", () => {
  const twentyFive = Array.from({ length: 25 }, (_, i) => `w${i}`).join(" ");
  // 25 words, one every 400 ms → 9.9 s of speech
  assert.equal(vp.measureWordsPerSec([speech(twentyFive)]), 2.53);
  // the same speech with a 10 s pause in the middle: the pause isn't counted
  const a = speech(Array.from({ length: 12 }, (_, i) => `a${i}`).join(" "));
  const b = speech(Array.from({ length: 13 }, (_, i) => `b${i}`).join(" "), 20_000);
  assert.equal(vp.measureWordsPerSec([a, b]), Math.round((25 / ((a.endMs - a.startMs + b.endMs - b.startMs) / 1000)) * 100) / 100);
  // one list per video: every video's times start at 0, and the totals add up
  assert.equal(vp.measureWordsPerSec([[speech(twentyFive)], [speech(twentyFive)]]), 2.53);
  // too little speech to say
  assert.equal(vp.measureWordsPerSec([speech("just a few words here")]), undefined);
});

test("a profile never takes numbers or results from transcripts, keeps only real excerpts, and leaves proof to the owner", () => {
  const p = vp.normalizeProfile(
    {
      wordsUsed: ["honestly", "40 mugs", "look"],
      sampleLines: ["Honestly, the glaze is the fun part.", "Sales doubled after this.", "We got 3 new clients from one reel."],
      excerpts: ["the glaze is where most of my mornings go", "a line nobody said", "We made 40 mugs for a client"],
      proof: ["Sold to 200 cafes"],
      emoji: ["🔥"],
      approvedAt: "2026-01-01",
      by: "llm",
    },
    { transcripts: LINES },
  );
  assert.deepEqual(p.wordsUsed, ["honestly", "look"]);
  assert.deepEqual(p.sampleLines, ["Honestly, the glaze is the fun part."]);
  assert.deepEqual(p.excerpts, ["the glaze is where most of my mornings go"]);
  assert.deepEqual(p.proof, []); // model output never fills proof
  // the owner can write proof and numbers themselves
  const o = vp.normalizeProfile({ proof: ["Sold to 200 cafes"], sampleLines: ["3 glazes I use"] }, { owner: true, base: p });
  assert.deepEqual(o.proof, ["Sold to 200 cafes"]);
  assert.deepEqual(o.sampleLines, ["3 glazes I use"]);
  assert.equal(o.by, "owner");
});

test("drafting from 3 library videos: transcribed, rate measured, saved as a draft no prompt sees", async () => {
  const b = brand("vb1");
  const ids = [video(b.id, "v1"), video(b.id, "v2"), video(b.id, "v3")];
  const seen: string[] = [];
  const r = await vp.startVoiceDraft(b.id, { assetIds: ids }, {
    hosted: false,
    transcribe: async (file, lang) => {
      seen.push(`${path.basename(file)}:${lang}`);
      const i = seen.length - 1;
      return { segments: [speech(LINES[i])] };
    },
  });
  assert.equal(r.job?.state, "done", r.job?.error);
  assert.deepEqual(seen, ["v1.mp4:en", "v2.mp4:en", "v3.mp4:en"]);
  const cur = db.getBrand(b.id)!;
  const d = cur.voiceProfileDraft!;
  assert.ok(d, "draft saved");
  assert.equal(d.approvedAt, undefined);
  assert.deepEqual(d.sourceAssetIds, ids);
  assert.equal(d.wordsPerSec, rateOf(LINES));
  assert.equal(d.by, "heuristic");
  assert.ok(d.sampleLines.length > 0);
  assert.ok(d.sampleLines.every((l) => !/40|doubled|client/.test(l)), JSON.stringify(d.sampleLines));
  assert.ok(d.excerpts.every((l) => !/40|doubled/.test(l)));
  // nothing approved yet: prompts and the beat sheet see nothing
  assert.equal(cur.brain?.voiceProfile, undefined);
  assert.equal(vp.ownVoiceForPrompt(cur.brain), undefined);
  assert.equal(vp.measuredRate(cur.brain), undefined);
  assert.equal("ownVoice" in vp.brainForPrompt(cur.brain!), false);
});

test("the owner edits and approves; only then do prompts and the beat sheet use it", async () => {
  const b = db.getBrand("vb1")!;
  vp.saveVoiceProfile(b.id, { profile: { wordsNeverSaid: ["synergy"], emoji: ["🙂"] } });
  let cur = db.getBrand(b.id)!;
  assert.deepEqual(cur.voiceProfileDraft!.wordsNeverSaid, ["synergy"]);
  assert.equal(cur.brain?.voiceProfile, undefined, "saving edits is not approving");
  vp.saveVoiceProfile(b.id, { profile: { proof: ["Featured in the local paper"] }, approve: true });
  cur = db.getBrand(b.id)!;
  assert.equal(cur.voiceProfileDraft, undefined);
  assert.ok(cur.brain!.voiceProfile!.approvedAt);
  assert.deepEqual(cur.brain!.voiceProfile!.emoji, ["🙂"]);
  const own = vp.ownVoiceForPrompt(cur.brain)!;
  assert.deepEqual(own.wordsNeverSaid, ["synergy"]);
  assert.deepEqual(own.proofTheOwnerCanUse, ["Featured in the local paper"]);
  assert.equal("excerpts" in own, false);
  const pb = vp.brainForPrompt(cur.brain!);
  assert.equal("voiceProfile" in pb, false);
  assert.deepEqual(pb.ownVoice, own);
  assert.equal(vp.measuredRate(cur.brain), rateOf(LINES));
});

test("kept through brain edits and re-analysis; a brain edit can't set or approve a profile", () => {
  const cur = db.getBrand("vb1")!;
  const kept = normalizeBrain({ summary: "new summary" }, cur.brain!);
  assert.deepEqual(kept.voiceProfile, cur.brain!.voiceProfile);
  // a general brain edit (PATCH /api/brands/:id, MCP) cannot slip in its own profile
  const sneaky = normalizeBrain({ ...cur.brain, voiceProfile: { ...cur.brain!.voiceProfile, wordsUsed: ["x"], approvedAt: now } }, cur.brain!);
  assert.notDeepEqual(sneaky.voiceProfile!.wordsUsed, ["x"]);
  const other = brand("vb2");
  assert.equal("voiceProfile" in normalizeBrain({ voiceProfile: { wordsUsed: ["x"], approvedAt: now } }, other.brain!), false);
});

test("hosted Studio: library videos need the PC (clear message); pasted transcripts still work", async () => {
  const b = brand("vb3");
  const ids = [video(b.id, "h1")];
  await assert.rejects(vp.startVoiceDraft(b.id, { assetIds: ids }, { hosted: true }), (e: any) => e.status === 409 && /render PC/.test(e.message) && /paste/.test(e.message));
  const r = await vp.startVoiceDraft(b.id, { transcripts: [LINES[0], LINES[1]] }, { hosted: true });
  assert.ok(r.draft);
  assert.equal(r.draft!.wordsPerSec, undefined); // nothing to measure from text
  assert.deepEqual(r.draft!.sourceAssetIds, []);
});

test("asks for 1 to 3 of the brand's own videos", async () => {
  const b = brand("vb4");
  await assert.rejects(vp.startVoiceDraft(b.id, { assetIds: [] }, { hosted: false }), (e: any) => e.status === 400);
  await assert.rejects(vp.startVoiceDraft(b.id, { assetIds: ["a", "b", "c", "d"] }, { hosted: false }), (e: any) => e.status === 400);
  await assert.rejects(vp.startVoiceDraft(b.id, { assetIds: ["v1"] }, { hosted: false }), (e: any) => e.status === 404); // another brand's video
});

test("routes: GET/PUT/DELETE voice profile and the beat sheet using the measured rate", async () => {
  const express = (await import("express")).default;
  const { registerGrowthRoutes } = await import("../src/growth.ts");
  const app = express();
  app.use(express.json());
  vp.registerVoiceProfileRoutes(app);
  registerGrowthRoutes(app);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status ?? 500).json({ error: err.message }));
  const server = app.listen(0);
  after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const json = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(base + p, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  const g = await json("GET", "/api/brands/vb1/voice-profile");
  assert.equal(g.status, 200);
  assert.ok(g.body.approved.approvedAt);
  assert.equal(g.body.draft, null);
  const spec = { scenes: [{ id: "s1", durationSec: 3, headline: "Glaze", voiceoverText: Array.from({ length: 10 }, () => "word").join(" ") }] };
  const withRate = await json("POST", "/api/beats", { spec, brandId: "vb1" });
  assert.equal(withRate.body.wordsPerSec, rateOf(LINES));
  const plain = await json("POST", "/api/beats", { spec });
  assert.equal(plain.body.wordsPerSec, 2.6);
  const d = await json("POST", "/api/brands/vb2/voice-profile/draft", { transcripts: [LINES[1]] });
  assert.equal(d.status, 200);
  assert.ok(d.body.draft);
  assert.equal(d.body.approved, null);
  const del = await json("DELETE", "/api/brands/vb1/voice-profile?which=approved");
  assert.equal(del.body.approved, null);
  assert.equal((await json("GET", "/api/brands/nope/voice-profile")).status, 404);
});

test("re-analysis keeps the approved profile; the hook prompt gets the voice rule only when one is approved", async () => {
  const { startAnalysis } = await import("../src/brain.ts");
  const { hookSystemFor } = await import("../src/growth.ts");
  const b = brand("vb5");
  await vp.startVoiceDraft(b.id, { transcripts: [LINES[0], LINES[1]] }, { hosted: false });
  vp.saveVoiceProfile(b.id, { approve: true });
  const before = db.getBrand(b.id)!.brain!.voiceProfile!;
  startAnalysis(b.id);
  for (let i = 0; i < 100 && db.getBrand(b.id)!.analysisStatus === "running"; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(db.getBrand(b.id)!.analysisStatus, "done");
  assert.deepEqual(db.getBrand(b.id)!.brain!.voiceProfile, before);
  assert.match(hookSystemFor("Stop pricing like this", true), /brand\.ownVoice/);
  assert.doesNotMatch(hookSystemFor("Stop pricing like this", false), /ownVoice/);
});
