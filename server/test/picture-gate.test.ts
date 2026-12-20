// A reel that is mostly text cards waits outside Approvals until scene 1 and enough scenes show a real picture or clip
// (Furqan, 20 Dec 2026: "reels totally text hain, viewer jab tak real screen nahi dekhta nahi rukta").
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "picture-gate-test-"));
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST"]) delete process.env[k];

const db = await import("../src/db.ts");
const A = await import("../src/approvals.ts");
const R = await import("../src/picture-review.ts");
const { normalizeReelRecipe } = await import("../../shared/reel-recipe.ts");

const at = new Date().toISOString();
const U = "https://x/files/uploads/b1/";
db.saveBrand({ id: "b1", name: "Gate brand", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at, reelRecipe: normalizeReelRecipe({ pictureGate: 0.5 }) } as any);
db.saveBrand({ id: "b2", name: "No gate", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
const media = "https://x/files/renders/p/r1/reel.mp4";
const reel = (id: string, brandId: string, scenes: any[], spec: any = {}) =>
  db.savePost({ id, brandId, type: "reel", status: "ready", title: id, caption: "c", hashtags: [], mediaUrls: [media], revision: 1, createdAt: at, updatedAt: at, spec: { scenes, ...spec } } as any);
const text = (h: string, q?: string) => ({ id: h, headline: h, ...(q ? { mediaQuery: q } : {}) });
const pic = (h: string) => ({ id: h, headline: h, media: { src: `${U}${h}.jpg`, kind: "image" } });

reel("textonly", "b1", [text("Browser kholo", "laptop browser ai video"), text("Check 1"), text("Check 2"), pic("result")]);
reel("good", "b1", [pic("hook"), text("Step"), pic("screen"), text("Save")]);
reel("nofirst", "b1", [text("Hook"), pic("a"), pic("b"), pic("c")]);
reel("hf", "b1", [], { engine: "hyperframes", templateInput: { scenes: [{ id: "1", headline: "3 apps", panel: { kind: "split", items: [`A|${U}a.mp4`] } }, text("Prompt")] } });
reel("free", "b2", [text("a"), text("b")]);

test("pictureGate is clamped and kept in the recipe", () => {
  assert.equal(normalizeReelRecipe({ pictureGate: 0.1 }).pictureGate, 0.3);
  assert.equal(normalizeReelRecipe({ pictureGate: 2 }).pictureGate, 1);
  assert.equal(normalizeReelRecipe({}).pictureGate, undefined);
});

test("coverage counts scene media and picture URLs in panel items", () => {
  assert.deepEqual(R.pictureCoverage(db.getPost("textonly")!), { scenes: 4, pictured: 1, first: false, empty: [0, 1, 2] });
  assert.equal(R.pictureCoverage(db.getPost("hf")!).first, true);
});

test("a text-heavy reel or one with no picture in scene 1 is blocked; brands without a gate are not", () => {
  assert.match(R.coverageGap(db.getPost("textonly")!) ?? "", /1 of 4 scenes/);
  assert.match(R.coverageGap(db.getPost("nofirst")!) ?? "", /scene 1 shows none/);
  assert.equal(R.coverageGap(db.getPost("good")!), undefined);
  assert.equal(R.coverageGap(db.getPost("hf")!), undefined);
  assert.equal(R.coverageGap(db.getPost("free")!), undefined);
});

test("blocked reels stay out of Approvals", async () => {
  const ids = (await A.pendingApprovals()).filter((i) => i.source === "post").map((i) => i.id);
  assert.ok(!ids.includes("textonly"));
  assert.ok(!ids.includes("nofirst"));
  assert.ok(ids.includes("free"));
});

test("empty scenes are filled from the scene's search words (else headline) and the reel renders again", async () => {
  const asked: string[] = [];
  const rendered: string[] = [];
  const done = await R.fillEmptyScenes("textonly", async (_b, q) => (asked.push(q), { src: `${U}found-${asked.length}.jpg`, kind: "image" }), (id) => rendered.push(id));
  assert.equal(done?.length, 3);
  assert.deepEqual(asked, ["laptop browser ai video", "Check 1", "Check 2"]);
  assert.deepEqual(rendered, ["textonly"]);
  const p = db.getPost("textonly")!;
  assert.equal(p.pictureFixes, 1);
  assert.equal(R.coverageGap(p), undefined);
});

test("nothing found: nothing changes and no render", async () => {
  const rendered: string[] = [];
  const done = await R.fillEmptyScenes("nofirst", async () => undefined, (id) => rendered.push(id));
  assert.equal(done, undefined);
  assert.deepEqual(rendered, []);
});

test("a before/after reel with the same picture twice is held", () => {
  reel("dayone", "b1", [pic("same"), pic("same"), pic("x")].map((s, i) => ({ ...s, id: String(i) })));
  const p = { ...db.getPost("dayone")!, title: "Day 1 vs aaj: meri AI photo" };
  // two scenes share one picture but a third differs: fine
  assert.equal(R.sameProof(p), undefined);
  const q = { ...p, spec: { scenes: [pic("same"), { ...pic("same"), id: "b" }, text("Save")] } };
  assert.match(R.sameProof(q as any) ?? "", /two different real pictures/);
  assert.match(R.coverageGap(q as any) ?? "", /two different/);
  assert.equal(R.sameProof({ ...q, title: "Prompt tips" } as any), undefined);
});

test("a chat skit is a phone screen, not a text-card reel", () => {
  reel("chat", "b1", [], { engine: "hyperframes", template: "chat-skit", templateInput: { scenes: [text("a"), text("b")] } });
  assert.equal(R.coverageGap(db.getPost("chat")!), undefined);
});
