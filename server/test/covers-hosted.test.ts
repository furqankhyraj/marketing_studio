// Reel covers on a hosted Studio: the render PC sends the cover with the reel it rendered (coverUrl on
// /api/worker/jobs/:id/complete), an older worker that sends none still completes, a cover outside the post's own
// render folder is ignored, the hosted Studio never tries to render a cover itself, and a machine without a
// renderer stops its auto-cover loop instead of retrying. Run: cd server && node --import tsx --test test/covers-hosted.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "covers-hosted-test-"));
process.env.DATA_DIR = DATA;
process.env.STUDIO_ROLE = "cloud";
process.env.AUTO_COVER = "1";
delete process.env.ANTHROPIC_API_KEY;

const { SERVER_URL, HOSTED } = await import("../src/config.ts");
const db = await import("../src/db.ts");
const { newPost } = await import("../src/posts.ts");
const { enqueueRender } = await import("../src/render.ts");
const { registerWorkerRoutes, coverUrlOf } = await import("../src/remote-render.ts");
const { renderCover, startCoverWatcher, HOSTED_COVER_MESSAGE } = await import("../src/growth.ts");
const express = (await import("express")).default;

const app = express();
app.use(express.json());
registerWorkerRoutes(app);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status ?? 500).json({ error: err.message }));
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as any).port}`;
after(() => {
  server.close();
  fs.rmSync(DATA, { recursive: true, force: true });
});

const now = new Date().toISOString();
const colors = { primary: "#000000", secondary: "#111111", accent: "#ff0000", background: "#000000", text: "#ffffff" };
db.saveBrand({ id: "cb1", name: "Clay Co", analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now } as any);
const reel = () =>
  newPost({
    brandId: "cb1",
    type: "reel",
    title: "Glaze",
    hook: "Same mug, better photo",
    caption: "Glaze day",
    spec: { width: 1080, height: 1920, fps: 30, style: "cinematic", brand: { name: "Clay Co", colors }, scenes: [{ id: "s1", durationSec: 2, headline: "Same mug, better photo" }] } as any,
  });

const post = (p: string, body: unknown) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function claimAndUpload(id: string, files: string[]) {
  const c = await (await post("/api/worker/claim", { worker: "w1" })).json();
  assert.equal(c.job?.post?.id, id);
  for (const rel of files) {
    const r = await fetch(`${base}/api/worker/jobs/${id}/file?path=${encodeURIComponent(rel)}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: Buffer.from("data") });
    assert.equal(r.status, 200, await r.text());
  }
}

test("runs as a hosted Studio", () => assert.equal(HOSTED, true));

test("the render PC's cover arrives with the reel and is set for that revision", async () => {
  const p = reel();
  enqueueRender(p.id);
  await claimAndUpload(p.id, [`renders/${p.id}/r1/video.mp4`, `renders/${p.id}/r1/cover.jpg`]);
  const r = await post(`/api/worker/jobs/${p.id}/complete`, {
    worker: "w1",
    revision: 1,
    mediaUrls: [`${SERVER_URL}/files/renders/${p.id}/r1/video.mp4`],
    coverUrl: `${SERVER_URL}/files/renders/${p.id}/r1/cover.jpg?v=abc`,
  });
  assert.deepEqual(await r.json(), { ok: true });
  const done = db.getPost(p.id)!;
  assert.equal(done.status, "ready");
  assert.equal(done.coverUrl, `${SERVER_URL}/files/renders/${p.id}/r1/cover.jpg?v=abc`);
  assert.equal(done.coverRevision, done.revision);
});

test("an older worker that sends no cover still completes; the post just has none", async () => {
  const p = reel();
  enqueueRender(p.id);
  await claimAndUpload(p.id, [`renders/${p.id}/r1/video.mp4`]);
  const r = await post(`/api/worker/jobs/${p.id}/complete`, { worker: "w1", revision: 1, mediaUrls: [`${SERVER_URL}/files/renders/${p.id}/r1/video.mp4`] });
  assert.deepEqual(await r.json(), { ok: true });
  const done = db.getPost(p.id)!;
  assert.equal(done.status, "ready");
  assert.equal(done.coverUrl, undefined);
});

test("a cover outside the post's own render folder, or one that never arrived, is ignored without failing the job", async () => {
  const other = reel();
  const p = reel();
  enqueueRender(p.id);
  await claimAndUpload(p.id, [`renders/${p.id}/r1/video.mp4`]);
  fs.mkdirSync(path.join(DATA, "renders", other.id, "r1"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "renders", other.id, "r1", "cover.jpg"), "x");
  assert.equal(coverUrlOf(p.id, `${SERVER_URL}/files/renders/${other.id}/r1/cover.jpg`), undefined);
  assert.equal(coverUrlOf(p.id, `${SERVER_URL}/files/renders/${p.id}/r1/cover.jpg`), undefined); // not uploaded
  assert.equal(coverUrlOf(p.id, `${SERVER_URL}/files/renders/${p.id}/../${other.id}/r1/cover.jpg`), undefined);
  assert.equal(coverUrlOf(p.id, 42), undefined);
  // a post whose id starts with this one's: its folder is not this post's
  fs.mkdirSync(path.join(DATA, "renders", p.id + "x", "r1"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "renders", p.id + "x", "r1", "cover.jpg"), "x");
  assert.equal(coverUrlOf(p.id, `${SERVER_URL}/files/renders/${p.id}x/r1/cover.jpg`), undefined);
  const r = await post(`/api/worker/jobs/${p.id}/complete`, {
    worker: "w1",
    revision: 1,
    mediaUrls: [`${SERVER_URL}/files/renders/${p.id}/r1/video.mp4`],
    coverUrl: `${SERVER_URL}/files/renders/${other.id}/r1/cover.jpg`,
  });
  assert.deepEqual(await r.json(), { ok: true });
  assert.equal(db.getPost(p.id)!.status, "ready");
  assert.equal(db.getPost(p.id)!.coverUrl, undefined);
});

test("the hosted Studio never renders a cover itself: a clear message instead of a renderer error", async () => {
  const p = reel();
  await assert.rejects(renderCover(p.id), (e: any) => e.status === 409 && e.message === HOSTED_COVER_MESSAGE && /render PC/.test(e.message));
});

test("the auto-cover loop doesn't run on a hosted Studio, and stops on a machine without a renderer", async () => {
  assert.equal(startCoverWatcher(10), false);
  assert.equal(startCoverWatcher(10, { hosted: true }), false);
  let asked = 0;
  assert.equal(startCoverWatcher(10, { hosted: false, renderer: async () => (asked++, undefined) }), true);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(asked, 1, "asked once, then stopped");
});
