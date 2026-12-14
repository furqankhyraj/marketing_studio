// Hosted Studio: a post left in "rendering" with no job behind it (its /render reached a server process that went away
// in a redeploy) goes back in the queue on the second sweep, and the render PC can claim it. Posts already queued or
// claimed are left alone. Run: cd server && npx tsx --test test/render-orphans.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "render-orphans-test-"));
process.env.DATA_DIR = DATA;
process.env.STUDIO_ROLE = "cloud";

const db = await import("../src/db.ts");
const { newPost } = await import("../src/posts.ts");
const { enqueueRender, requeueOrphans, claimRemote, queueState } = await import("../src/render.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const now = new Date().toISOString();
const colors = { primary: "#000000", secondary: "#111111", accent: "#ff0000", background: "#000000", text: "#ffffff" };
db.saveBrand({ id: "ob1", name: "Clay Co", analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now } as any);
const reel = (title: string) =>
  newPost({
    brandId: "ob1",
    type: "reel",
    title,
    hook: title,
    caption: title,
    spec: { width: 1080, height: 1920, fps: 30, style: "cinematic", brand: { name: "Clay Co", colors }, scenes: [{ id: "s1", durationSec: 2, headline: title }] } as any,
  });

test("an orphaned 'rendering' post is re-queued on the second sweep; queued and claimed ones are not", () => {
  const orphan = reel("Orphan");
  db.updatePost(orphan.id, (x) => {
    x.status = "rendering"; // as if an old process took the /render and then went away
    x.renderProgress = 0;
  });
  const claimed = reel("Claimed");
  enqueueRender(claimed.id);
  assert.equal(claimRemote("w1")?.id, claimed.id);
  const queued = reel("Queued");
  enqueueRender(queued.id);

  assert.deepEqual(requeueOrphans(), [], "first sight only marks it");
  assert.deepEqual(requeueOrphans(), [orphan.id]);
  assert.deepEqual(queueState().queued, [queued.id, orphan.id]);
  assert.deepEqual(requeueOrphans(), [], "not queued twice");
  assert.equal(claimRemote("w1")?.id, queued.id);
  assert.equal(claimRemote("w1")?.id, orphan.id);
});
