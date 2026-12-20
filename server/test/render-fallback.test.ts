// The server renders only when the render PC has been away for 2 hours and jobs wait, only on the live commit, and hands
// back when the PC is steadily there again. Run: cd server && npx tsx --test test/render-fallback.test.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "render-fallback-test-"));
process.env.DATA_DIR = DATA;
process.env.STUDIO_ROLE = "cloud";
const LIVE = "a".repeat(40);
process.env.STUDIO_COMMIT = LIVE;

const db = await import("../src/db.ts");
const { newPost } = await import("../src/posts.ts");
const { enqueueRender, claimRemote, remoteFail, queueState } = await import("../src/render.ts");
const { registerWorkerRoutes } = await import("../src/remote-render.ts");
const F = await import("../src/render-fallback.ts");
const app = express();
app.use(express.json());
registerWorkerRoutes(app);
const srv = app.listen(0);
after(() => {
  srv.close();
  fs.rmSync(DATA, { recursive: true, force: true });
});
const base = () => `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
const claim = async (body: object) => ((await (await fetch(`${base()}/api/worker/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as any).job?.post?.id ?? null;

const now = new Date().toISOString();
const colors = { primary: "#000000", secondary: "#111111", accent: "#ff0000", background: "#000000", text: "#ffffff" };
db.saveBrand({ id: "fb1", name: "Clay Co", analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now } as any);
const reel = (title: string, extra: object = {}) => {
  const p = newPost({ brandId: "fb1", type: "reel", title, hook: title, caption: title, spec: { width: 1080, height: 1920, fps: 30, style: "cinematic", brand: { name: "Clay Co", colors }, scenes: [{ id: "s1", durationSec: 2, headline: title }] } as any });
  db.updatePost(p.id, (x) => void Object.assign(x, extra));
  enqueueRender(p.id, "test");
  return p.id;
};
const MIN = 60_000;
const drain = () => { for (let id = claimRemote("drain-1")?.id; id; id = claimRemote("drain-1")?.id) remoteFail(id, "drain-1", "test over"); };
/** The render PC was last steadily there `min` minutes before `t`. */
const away = (t: number, min: number) => {
  F.resetFallbackMemory(t - 24 * 60 * MIN);
  db.setSetting("renderFallback", JSON.stringify({ steadyAt: t - min * MIN, active: false }));
};

test("takes over after 2 hours away, not before, and only with jobs it can do", () => {
  const t = Date.now();
  away(t, 119);
  reel("waiting");
  assert.equal(F.fallbackTick(t).active, false);
  assert.ok(F.fallbackState(t).takesOverAt);
  assert.equal(F.fallbackTick(t + MIN).active, true);
  drain();
  away(t, 300);
  assert.equal(F.fallbackTick(t).active, false, "nothing waits");
  reel("chapter", { chapterOf: "long1" });
  assert.equal(F.fallbackTick(t).active, false, "a long video's chapter waits for the PC");
  drain();
});

test("the 2 hours survive a server restart, and Studio's own downtime does not count as the PC's", () => {
  const t = Date.now();
  away(t, 180);
  reel("after restart");
  F.resetFallbackMemory(t);
  assert.equal(F.fallbackTick(t + MIN).active, false, "the PC gets time to show up first");
  assert.equal(F.fallbackTick(t + F.BOOT_GRACE_MS).active, true);
  drain();
});

test("a sleeping Mac's short wake does not count; steady contact or a delivered render does", () => {
  const t = Date.now();
  away(t, 180);
  reel("nap");
  assert.equal(F.fallbackTick(t).active, true);
  for (let s = 0; s <= 40; s += 5) F.primaryContact(false, t + s * 1000);
  F.primaryContact(false, t + 15 * MIN); // next short wake
  assert.equal(F.fallbackTick(t + 15 * MIN).active, true);
  for (let s = 0; s <= 301; s += 5) F.primaryContact(false, t + 15 * MIN + s * 1000);
  assert.equal(F.fallbackTick(t + 21 * MIN).active, false);
  away(t, 180);
  assert.equal(F.fallbackTick(t).active, true);
  F.primaryContact(true, t + 1000);
  assert.equal(F.fallbackTick(t + 1000).active, false);
  drain();
});

test("stops after 15 idle minutes while the PC is still away", () => {
  const t = Date.now();
  away(t, 180);
  reel("one job");
  assert.equal(F.fallbackTick(t).active, true);
  drain();
  assert.equal(F.fallbackTick(t + 14 * MIN).active, true);
  assert.equal(F.fallbackTick(t + 15 * MIN).active, false);
});

test("after a Studio restart, the server's worker finishing its render does not count as the Mac being back", async () => {
  const t = Date.now();
  away(t, 180);
  const id = reel("running during a redeploy"); // no lease and no claim known here, as after a restart
  assert.equal(F.fallbackTick(t).active, true);
  const post = (p: string, body: object) => fetch(`${base()}/api/worker/jobs/${id}/${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ worker: "studio-server-77", ...body }) });
  await post("progress", { progress: 0.5 });
  assert.equal(F.fallbackState().busy, true);
  const dir = path.join(DATA, "renders", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "reel.mp4"), "x");
  const { SERVER_URL } = await import("../src/config.ts");
  const r = await post("complete", { revision: db.getPost(id)!.revision, mediaUrls: [`${SERVER_URL}/files/renders/${id}/reel.mp4`] });
  assert.equal(((await r.json()) as any).ok, true);
  assert.equal(F.fallbackState().active, true);
});

test("the backup worker gets a job only while needed and only on the live commit; the PC always does", async () => {
  const t = Date.now();
  const server = { worker: "studio-server-1", role: "backup" };
  away(t, 10);
  const a = reel("first");
  assert.equal(await claim({ ...server, commit: LIVE }), null, "the PC is not away");
  away(t, 180);
  assert.equal(await claim({ ...server, commit: "b".repeat(40) }), null, "other code");
  assert.equal(await claim(server), null, "unknown code");
  assert.equal(queueState().queued.length, 1);
  assert.equal(await claim({ ...server, commit: LIVE.slice(0, 7) }), a);
  assert.equal(F.fallbackState().busy, true);
  // the PC comes back: it gets the next job, the server keeps only the one it is on
  const b = reel("second");
  F.primaryContact(true);
  const s = F.fallbackState();
  assert.deepEqual([s.active, s.busy], [false, true]);
  assert.equal(await claim({ ...server, commit: LIVE }), null);
  assert.equal(await claim({ worker: "mac-9", commit: LIVE }), b);
});
