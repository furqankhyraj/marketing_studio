// Company → Renders: each render of a post is kept with who asked for it, the render PC that took it, its progress,
// the lines the PC printed and how it ended. Run: cd server && npx tsx --test test/render-runs.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "render-runs-test-"));
process.env.DATA_DIR = DATA;
process.env.STUDIO_ROLE = "cloud";

const db = await import("../src/db.ts");
const { newPost } = await import("../src/posts.ts");
const { enqueueRender, claimRemote, remoteProgress, remoteComplete, remoteFail, activeJobs } = await import("../src/render.ts");
const { listRuns, getRun, runLines, requestInfo, runStats, sweepRuns } = await import("../src/render-runs.ts");
const { rendersOverview } = await import("../src/render-routes.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const now = new Date().toISOString();
const colors = { primary: "#000000", secondary: "#111111", accent: "#ff0000", background: "#000000", text: "#ffffff" };
db.saveBrand({ id: "rb1", name: "Clay Co", analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now } as any);
const reel = (title: string) =>
  newPost({
    brandId: "rb1",
    type: "reel",
    title,
    hook: title,
    caption: title,
    spec: { width: 1080, height: 1920, fps: 30, style: "cinematic", brand: { name: "Clay Co", colors }, scenes: [{ id: "s1", durationSec: 2, headline: title }] } as any,
  });
const runOf = (postId: string) => listRuns({ limit: 50 }).find((r) => r.postId === postId)!;

test("a render is recorded from queue to done, with who asked, the worker, progress and the worker's lines", () => {
  const p = reel("Done one");
  db.actorStore.run("claude-mcp", () => requestInfo.run({ path: `POST /api/posts/${p.id}/render`, note: "Saqqa reels thread" }, () => enqueueRender(p.id, "render button")));
  let r = runOf(p.id);
  assert.equal(r.status, "queued");
  assert.deepEqual(r.startedBy, { actor: "claude-mcp", via: "render button", path: `POST /api/posts/${p.id}/render`, note: "Saqqa reels thread" });
  assert.equal(r.brandName, "Clay Co");
  assert.equal(rendersOverview().queued[0].postId, p.id);

  assert.equal(claimRemote("mac-123")?.id, p.id);
  assert.equal(runOf(p.id).status, "rendering");
  assert.equal(runOf(p.id).worker, "mac-123");
  assert.equal(activeJobs()[0].postId, p.id);
  assert.ok(remoteProgress(p.id, "mac-123", 0.4));
  runLines(p.id, [{ at: now, level: "info", text: "[render] scene 1 of 3" }, "plain line", { text: "" }, { text: "careful", level: "warn" }]);
  const ov = rendersOverview();
  assert.equal(ov.active[0].postId, p.id);
  assert.equal(ov.queued.length, 0);

  fs.mkdirSync(path.join(DATA, "renders", p.id), { recursive: true });
  assert.ok(remoteComplete(p.id, "mac-123", { revision: db.getPost(p.id)!.revision, mediaUrls: ["http://x/files/renders/a.mp4"] }).ok);
  r = runOf(p.id);
  assert.equal(r.status, "done");
  assert.equal(r.progress, 1);
  const full = getRun(r.id)!;
  const worker = full.log.filter((l) => l.from === "worker").map((l) => l.text);
  assert.deepEqual(worker, ["[render] scene 1 of 3", "plain line", "careful"]);
  assert.equal(full.log.find((l) => l.text === "careful")?.level, "warn");
  assert.match(full.log[0].text, /^Queued .* by render button · claude-mcp · Saqqa reels thread/);
  assert.match(full.log.at(-1)!.text, /^Result received: 1 file/);
  assert.equal(rendersOverview().recent[0].id, r.id);
});

test("asking again while waiting keeps one run; a failure keeps its error", () => {
  const p = reel("Fails");
  enqueueRender(p.id, "chat");
  enqueueRender(p.id, "autopilot");
  assert.equal(listRuns({ limit: 50 }).filter((r) => r.postId === p.id).length, 1);
  assert.equal(claimRemote("mac-123")?.id, p.id);
  assert.ok(remoteFail(p.id, "mac-123", "ffmpeg exited with code 1"));
  const r = runOf(p.id);
  assert.equal(r.status, "failed");
  assert.equal(r.error, "ffmpeg exited with code 1");
  assert.equal(r.startedBy.via, "chat");
  assert.equal(r.startedBy.actor, "system");
  assert.ok(getRun(r.id)!.log.some((l) => /Asked to render again while waiting \(autopilot/.test(l.text)));
  assert.equal(runStats().today.failed, 1);
  assert.equal(runStats().today.done, 1);
});

test("edited while rendering: the old run is superseded and a new one queued", () => {
  const p = reel("Edited");
  enqueueRender(p.id, "chat");
  assert.equal(claimRemote("mac-123")?.id, p.id);
  enqueueRender(p.id, "chat edit"); // the edit lands while the PC renders
  assert.ok(remoteComplete(p.id, "mac-123", { revision: db.getPost(p.id)!.revision, mediaUrls: ["http://x/files/renders/b.mp4"] }).requeued);
  const runs = listRuns({ limit: 50 }).filter((r) => r.postId === p.id);
  assert.deepEqual(runs.map((r) => r.status), ["queued", "superseded"]);
  assert.equal(runs[0].startedBy.via, "edited while rendering");
});

test("a run whose post was deleted is closed by the sweep, and search finds runs", () => {
  const p = reel("Deleted later");
  enqueueRender(p.id, "planner");
  db.deletePostRow(p.id);
  sweepRuns();
  assert.equal(runOf(p.id).status, "stopped");
  assert.equal(listRuns({ q: "deleted later" }).length, 1);
  assert.equal(listRuns({ status: "failed" }).length, 1);
});
