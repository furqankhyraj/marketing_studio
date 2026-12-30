// 4K for YouTube (uhd.ts): which posts are drawn in 4K, which file each app gets, the 1080p copy, and the owner's own
// 4K file. Run: cd server && npm test   (uses a throwaway DATA_DIR in the OS temp folder)
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "uhd-test-"));
process.env.DATA_DIR = DATA;
process.env.STUDIO_ROLE = "cloud"; // the hosted Studio: renders wait for the render PC
process.env.SERVER_URL = "https://studio.example.test";
process.env.STUDIO_SECRET_KEY = "test-secret-key-for-vault-0123456789";
process.env.STUDIO_PASSWORD = "test-password";
process.env.STUDIO_WORKER_TOKEN = "test-worker-token";

const U = await import("../src/uhd.ts");
const db = await import("../src/db.ts");
const vc = await import("../src/video-channels.ts");
const R = await import("../src/render.ts");
const { probeMp4 } = await import("../src/mp4probe.ts");
import type { Post } from "../../shared/types.ts";

after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const which = (bin: string) => spawnSync("which", [bin], { encoding: "utf8" }).stdout?.trim() || undefined;
const FF = process.env.FFMPEG_PATH || which("ffmpeg");
const now = new Date().toISOString();
function brand(id: string, youtube: boolean) {
  db.saveBrand({ id, name: id, analysisStatus: "done", createdAt: now, updatedAt: now } as any);
  if (youtube) {
    vc.saveTokens(id, "youtube", { accessToken: "ya29.test", expiresAt: new Date(Date.now() + 3600_000).toISOString(), refreshToken: "r", scopes: [] });
    vc.setChannelSettings(id, "youtube", { enabled: true });
  }
}
const post = (id: string, brandId: string, o: Partial<Post> = {}) =>
  db.savePost({ id, brandId, type: "reel", status: "draft", title: "t", hook: "h", caption: "c", hashtags: [], mediaUrls: [], revision: 1, changeRequests: [], createdAt: now, updatedAt: now, spec: { width: 1080, height: 1920, fps: 30, brand: { name: "x" }, scenes: [] }, ...o } as any as Post);
const url = (rel: string) => `https://studio.example.test/files/${rel}`;
const put = (rel: string, body = "x") => {
  const f = path.join(DATA, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
  return f;
};
const video = (rel: string, size: string) => {
  const f = put(rel);
  execFileSync(FF!, ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=s=${size}:r=30:d=4`, "-f", "lavfi", "-i", "sine=d=4:r=48000", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", f]);
  return f;
};

test("only reels that go to YouTube are drawn in 4K", () => {
  brand("yt", true);
  brand("noyt", false);
  assert.equal(R.enqueueRender(post("a1", "yt").id)!.uhd, true);
  assert.equal(R.enqueueRender(post("a2", "noyt").id)!.uhd, undefined);
  assert.equal(R.enqueueRender(post("a3", "yt", { platforms: { instagram: true, youtube: false } }).id)!.uhd, undefined, "approved without YouTube");
  assert.equal(R.enqueueRender(post("a4", "yt", { type: "story" }).id)!.uhd, undefined);
  assert.equal(R.enqueueRender(post("a5", "yt", { chapterOf: "x" }).id)!.uhd, undefined, "chapters have their own renderScale");
  assert.equal(R.enqueueRender(post("a6", "noyt", { uhd: true }).id, R.WORKER_JOB)!.uhd, true, "the render PC keeps the server's answer");
});

test("a finished 4K render keeps both files; the next render without 4K drops the old one", () => {
  const p = R.claimRemote("pc-1", (x) => x.id === "a1")!;
  R.remoteComplete(p.id, "pc-1", { revision: 1, mediaUrls: [url("renders/a1/r1/reel.mp4")], uhdUrl: url("renders/a1/r1/reel-4k.mp4") });
  const done = db.getPost("a1")!;
  assert.equal(done.status, "ready");
  assert.match(done.mediaUrls[0], /reel\.mp4\?v=/);
  assert.match(done.uhdUrl!, /reel-4k\.mp4\?v=/);
  assert.match(vc.describeTargets(done, { youtube: true }), /YouTube Shorts \(public, 4K\)/);
  R.enqueueRender("a1");
  R.claimRemote("pc-1", (x) => x.id === "a1");
  R.remoteComplete("a1", "pc-1", { revision: 1, mediaUrls: [url("renders/a1/r1/reel.mp4")] });
  assert.equal(db.getPost("a1")!.uhdUrl, undefined);
});

test("YouTube gets the 4K file of the same render, else the normal video", () => {
  const n = put("renders/b1/r2/reel.mp4");
  const mediaUrls = [url("renders/b1/r2/reel.mp4?v=2")];
  assert.equal(U.youtubeFile({ mediaUrls, spec: {} as any }), n);
  assert.equal(U.youtubeFile({ mediaUrls, spec: {} as any, uhdUrl: url("renders/b1/r2/reel-4k.mp4?v=2") }), n, "the 4K file is gone");
  const big = put("renders/b1/r2/reel-4k.mp4");
  assert.equal(U.youtubeFile({ mediaUrls, spec: {} as any, uhdUrl: url("renders/b1/r2/reel-4k.mp4?v=2") }), big);
  put("renders/b1/r1/reel-4k.mp4");
  assert.equal(U.youtubeFile({ mediaUrls, spec: {} as any, uhdUrl: url("renders/b1/r1/reel-4k.mp4") }), n, "a 4K file of another revision");
});

test("splitUhd: the 4K file is kept and the normal video becomes a 1080x1920 copy with sound", { skip: !FF }, async () => {
  const f = video("renders/c1/r1/reel.mp4", "2160x3840");
  const big = await U.splitUhd(FF, f);
  const [a, b] = [probeMp4(big), probeMp4(f)];
  assert.deepEqual([a.width, a.height], [2160, 3840]);
  assert.deepEqual([b.width, b.height, b.audioCodec, b.moovFirst], [1080, 1920, "mp4a", true]);
  assert.ok(Math.abs(a.durationSec - b.durationSec) < 0.1);
  assert.deepEqual(fs.readdirSync(path.dirname(f)).sort(), ["reel-4k.mp4", "reel.mp4"], "no temporary file left");
});

test("the owner's own 4K video: waits for its 1080p copy, YouTube gets the original", { skip: !FF }, async () => {
  const f = video("uploads/yt/own.mp4", "2160x3840");
  db.saveAsset({ id: "own1", brandId: "yt", kind: "video", url: url("uploads/yt/own.mp4"), path: f, originalName: "own.mp4", mime: "video/mp4", size: fs.statSync(f).size, createdAt: now } as any);
  post("d1", "yt", { status: "rendering", spec: { kind: "video", source: { assetId: "own1", url: url("uploads/yt/own.mp4") } } as any });
  const { runVideoJob } = await import("../src/videopost.ts");
  await runVideoJob("d1");
  let p = db.getPost("d1")!;
  assert.deepEqual([p.status, p.error, p.mediaUrls.length], ["rendering", undefined, 0]);
  assert.ok(R.claimRemote("pc-1", (x) => x.id === "d1"), "the render PC is asked for the copy");
  put("renders/d1/r1/reel.mp4");
  R.remoteComplete("d1", "pc-1", { revision: 1, mediaUrls: [url("renders/d1/r1/reel.mp4")] });
  p = db.getPost("d1")!;
  assert.equal(p.status, "ready");
  assert.equal(U.youtubeFile(p), f);
});
