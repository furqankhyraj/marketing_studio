// A reel that fails the picture check fixes itself and stays out of Approvals until it passes (18 Dec 2026: a failed
// reel reached the owner's approvals with the failure as a note).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "picture-fix-test-"));
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST"]) delete process.env[k];

const db = await import("../src/db.ts");
const A = await import("../src/approvals.ts");
const R = await import("../src/picture-review.ts");

const at = new Date().toISOString();
db.saveBrand({ id: "b1", name: "Test brand", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
const U = "https://x/files/uploads/b1/";
db.saveAsset({ id: "a-wm", brandId: "b1", kind: "image", originalName: "stressed-man.jpg", url: `${U}man.jpg`, path: "/tmp/none", createdAt: at } as any);
const media = "https://x/files/renders/p1/r1/reel.mp4?v=1";
const fail = (problems: any[]) => ({ revision: 1, media, checkedAt: at, status: "fail" as const, checked: 3, problems });
db.savePost({
  id: "p1", brandId: "b1", type: "reel", status: "ready", title: "Same character", caption: "c", hashtags: [], mediaUrls: [media], revision: 1, createdAt: at, updatedAt: at,
  spec: {
    opener: { kind: "beforeafter", text: "Chehra badal jata hai?", media: { src: `${U}man.jpg`, kind: "image" } },
    scenes: [
      { id: "s1", headline: "Naya chehra?", media: { src: `${U}man.jpg`, kind: "image" } },
      { id: "s2", headline: "Reference image", media: { src: `${U}ok.jpg`, kind: "image" } },
      { id: "s3", headline: "Save karein", media: { src: `${U}bottle.jpg`, kind: "image" } },
    ],
  },
  pictureReview: fail([
    { n: 1, where: "opener, scene 1", src: `${U}man.jpg`, problem: "Stock photo with a faint watermark", query: "two different faces" },
    { n: 3, where: "scene 3", src: `${U}bottle.jpg`, problem: "A perfume bottle is off-topic", query: "phone save button" },
  ]),
} as any);

const ids = async () => (await A.pendingApprovals()).filter((i) => i.source === "post").map((i) => i.id);

test("a reel whose pictures failed is not in Approvals", async () => {
  assert.deepEqual(await ids(), []);
});

test("a failed check swaps the failed pictures (everywhere they are shown) and renders again", async () => {
  const asked: { q: string; ex: string[] }[] = [];
  const rendered: string[] = [];
  const done = await R.fixPictures("p1", async (_b, q, ex) => (asked.push({ q, ex: [...ex] }), { src: `${U}new-${asked.length}.jpg`, kind: "image" }), (id) => rendered.push(id));
  assert.equal(done?.length, 2);
  assert.deepEqual(rendered, ["p1"]);
  assert.equal(asked[0].q, "two different faces");
  assert.ok(asked[0].ex.includes(`${U}man.jpg`) && asked[0].ex.includes(`${U}bottle.jpg`), "a failed picture never comes back");
  assert.ok(asked[1].ex.includes(`${U}new-1.jpg`), "two scenes don't get the same new picture");
  const p = db.getPost("p1")! as any;
  assert.equal(p.spec.opener.media.src, `${U}new-1.jpg`);
  assert.equal(p.spec.scenes[0].media.src, `${U}new-1.jpg`);
  assert.equal(p.spec.scenes[1].media.src, `${U}ok.jpg`);
  assert.equal(p.spec.scenes[2].media.src, `${U}new-2.jpg`);
  assert.equal(p.pictureFixes, 1);
  assert.equal(db.getAsset("a-wm")!.noReels, true, "a watermarked brand picture is kept out of every reel");
});

test("the last round takes failed pictures out; after that the reel waits for the owner", async () => {
  const fixAgain = (round: number) => db.updatePost("p1", (x: any) => {
    x.pictureFixes = round;
    x.pictureReview = fail([{ n: 3, where: "scene 3", src: x.spec.scenes[2].media?.src ?? `${U}gone.jpg`, problem: "off-topic", query: "phone" }]);
  });
  fixAgain(R.MAX_FIXES - 1);
  const rendered: string[] = [];
  await R.fixPictures("p1", async () => ({ src: `${U}never.jpg`, kind: "image" }), (id) => rendered.push(id));
  assert.equal((db.getPost("p1") as any).spec.scenes[2].media, undefined);
  assert.deepEqual(rendered, ["p1"]);
  fixAgain(R.MAX_FIXES);
  const r2: string[] = [];
  assert.equal(await R.fixPictures("p1", async () => undefined, (id) => r2.push(id)), undefined);
  assert.deepEqual(r2, []);
  assert.match(db.getPost("p1")!.error!, /still fails after 3 automatic picture swaps/);
  assert.deepEqual(await ids(), []);
});

test("approved anyway or passed: back in Approvals, and no swaps", async () => {
  db.updatePost("p1", (x: any) => void (x.pictureCheckOverride = 1));
  assert.equal(await R.fixPictures("p1", async () => undefined, () => assert.fail("no render")), undefined);
  assert.deepEqual(await ids(), ["p1"]);
});
