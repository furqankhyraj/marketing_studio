// A render worker stopped in the middle of a job must not render its local copy again when it starts: the hosted Studio
// hands the job out again. Run: cd server && npx tsx --test test/render-worker-restart.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "render-worker-restart-test-"));
process.env.DATA_DIR = DATA;
process.env.STUDIO_ROLE = "local";
process.env.CLOUD_URL = "http://127.0.0.1:9";
process.env.CLOUD_WORKER_TOKEN = "test-token";
const db = await import("../src/db.ts");
const { newPost } = await import("../src/posts.ts");
const { resumeRenderQueue, requeueOrphans, queueState } = await import("../src/render.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test("a worker drops the unfinished copy and stays free to ask for work", () => {
  const now = new Date().toISOString();
  db.saveBrand({ id: "wb1", name: "Clay Co", analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now } as any);
  const p = newPost({ brandId: "wb1", type: "reel", title: "cut off", hook: "x", caption: "x", spec: { width: 1080, height: 1920, fps: 30, style: "cinematic", scenes: [] } as any });
  db.updatePost(p.id, (x) => void Object.assign(x, { status: "rendering", renderProgress: 0.4 }));
  resumeRenderQueue();
  requeueOrphans();
  requeueOrphans();
  const q = queueState();
  assert.deepEqual([q.running, q.queued], [undefined, []]);
  assert.equal(db.getPost(p.id)!.status, "draft");
});
