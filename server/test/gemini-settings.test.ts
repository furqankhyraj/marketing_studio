// The Google AI Studio key saved in Settings: used here, sent to the render worker with the job, never shown back.
// Run: cd server && node --import tsx --test test/gemini-settings.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-settings-test-"));
process.env.DATA_DIR = DATA;
process.env.STUDIO_ROLE = "cloud";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.GEMINI_API_KEY;

const db = await import("../src/db.ts");
const { newPost } = await import("../src/posts.ts");
const { enqueueRender } = await import("../src/render.ts");
const { registerWorkerRoutes } = await import("../src/remote-render.ts");
const express = (await import("express")).default;

const app = express();
app.use(express.json());
registerWorkerRoutes(app);
const server = app.listen(0);
after(() => {
  server.close();
  fs.rmSync(DATA, { recursive: true, force: true });
});

test("a key saved in Settings reaches the render job", async () => {
  db.setSetting("geminiApiKey", "gm_test_only");
  assert.equal(db.getSettings().geminiApiKeySet, true);
  assert.ok(!JSON.stringify(db.getSettings()).includes("gm_test_only"));
  assert.equal(db.getSettings().voice, "gemini:Algenib");

  const now = new Date().toISOString();
  db.saveBrand({ id: "b1", name: "Test brand", analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now } as never);
  const p = newPost({ brandId: "b1", type: "reel", title: "t", hook: "h", caption: "c", spec: { width: 1080, height: 1920, fps: 30, style: "cinematic", brand: { name: "Test brand", colors: {} }, scenes: [{ id: "s1", durationSec: 2, headline: "h" }] } as never });
  enqueueRender(p.id);
  const r = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/worker/claim`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ worker: "w1" }) });
  const { job } = (await r.json()) as { job: { geminiApiKey?: string; upliftApiKey?: string } };
  assert.equal(job.geminiApiKey, "gm_test_only");
  assert.equal(job.upliftApiKey, undefined);
});
