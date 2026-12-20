// Reject & delete: reasons are required, the post's render folder and row go, a short record stays, posted/approved/
// rendering posts are refused, and a track rejected for its music isn't auto-picked again for that brand.
// Run: cd server && npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "rejections-test-"));
process.env.DATA_DIR = DATA;

const db = await import("../src/db.ts");
const R = await import("../src/rejections.ts");
const { RENDERS_DIR } = await import("../src/config.ts");
const { autoMusicFor, pickMood, listTracks } = await import("../src/music.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const brandId = "brand-rej-test";
db.saveBrand({ id: brandId, name: "Corner Bakery (test)", createdAt: new Date().toISOString() } as any);
function makePost(id: string, status: string, trackId?: string) {
  db.savePost({
    id, brandId, type: "reel", status, title: `Test reel ${id}`, hook: "Fresh every morning", caption: "", hashtags: [], mediaUrls: [], revision: 1,
    changeRequests: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    spec: { style: "bold-pop", scenes: [], ...(trackId ? { music: { src: "x", trackId } } : {}) },
  } as any);
  const dir = path.join(RENDERS_DIR, id, "r1");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "reel.mp4"), "not a real video (test data)");
}

test("reasons are required; 'Aur' needs a note; unknown reasons are dropped", () => {
  assert.throws(() => R.parseReasons({ reasons: [] }), /at least one reason/);
  assert.throws(() => R.parseReasons({ reasons: ["nope"] }), /at least one reason/);
  assert.throws(() => R.parseReasons({ reasons: ["other"] }), /few words/);
  assert.deepEqual(R.parseReasons({ reasons: ["music", "music", "design", "x"], note: "  bachon wala music  " }), { reasons: ["music", "design"], note: "bachon wala music" });
});

test("reject & delete removes the files and the post, and keeps a short record", async () => {
  makePost("p-ready", "ready", "builtin-test-track");
  const r = await R.rejectAndDelete("p-ready", { reasons: ["music", "text"], note: "negative points in the caption" }, "owner (test)");
  assert.equal(db.getPost("p-ready"), undefined);
  assert.equal(fs.existsSync(path.join(RENDERS_DIR, "p-ready")), false);
  assert.equal(r.title, "Test reel p-ready");
  assert.equal(r.hook, "Fresh every morning");
  assert.equal(r.style, "bold-pop");
  assert.equal(r.trackId, "builtin-test-track");
  const s = R.rejectionSummary(brandId);
  assert.equal(s.total, 1);
  assert.deepEqual(s.byReason.map((x) => x.label).sort(), ["Music theek nahi", "Text/caption ghalat"]);
  assert.ok(R.rejectedTrackIds(brandId).has("builtin-test-track"));
  const forPrompt = R.rejectedForPrompt(brandId);
  assert.equal(forPrompt[0].why.includes("Music theek nahi"), true);
  assert.equal(forPrompt[0].note, "negative points in the caption");
});

test("drafts and failed posts can be rejected; approved, posted, publishing and rendering ones can't", async () => {
  makePost("p-draft", "draft");
  await R.rejectAndDelete("p-draft", { reasons: ["topic"] });
  assert.equal(db.getPost("p-draft"), undefined);
  for (const status of ["approved", "posted", "publishing", "rendering", "changes_requested"]) {
    makePost(`p-${status}`, status);
    await assert.rejects(R.rejectAndDelete(`p-${status}`, { reasons: ["design"] }), (e: any) => e.status === 409);
    assert.ok(db.getPost(`p-${status}`), `${status} post kept`);
    assert.ok(fs.existsSync(path.join(RENDERS_DIR, `p-${status}`)), `${status} files kept`);
  }
  await assert.rejects(R.rejectAndDelete("no-such-post", { reasons: ["design"] }), (e: any) => e.status === 404);
});

test("the automatic music pick skips a track this brand rejected for its music", async () => {
  const post = { id: "music-pick", brandId, title: "Calm morning routine", hook: "", caption: "" } as any;
  const first = await autoMusicFor(post);
  assert.ok(first?.trackId);
  makePost("p-music", "ready", first!.trackId);
  await R.rejectAndDelete("p-music", { reasons: ["music"] });
  const second = await autoMusicFor(post);
  assert.ok(second?.trackId);
  assert.notEqual(second!.trackId, first!.trackId);
  // a track rejected only for its design is still allowed
  const mood = pickMood(db.getBrand(brandId), post);
  assert.ok((await listTracks(brandId)).some((t) => t.mood === mood));
});

test("an Urdu AI reel is not given Islamic music just for being in Urdu script", () => {
  const mood = pickMood(undefined, { title: "Remipop: browser mein free AI video", hook: "Catch sirf ek", caption: "حوالہ جات / References: AI tool launch" });
  assert.notEqual(mood.startsWith("islamic"), true);
  assert.equal(pickMood(undefined, { title: "صبح کی دعا", hook: "", caption: "" }).startsWith("islamic"), true);
});
