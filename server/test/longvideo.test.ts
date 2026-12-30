// Long videos (longvideo.ts): chapter list for the YouTube description, creating a video with its 16:9 chapter posts,
// the chapters → merge hand-over, and the ffmpeg merge itself (skipped where no ffmpeg is installed).
// Run: cd server && npm test   (uses a throwaway DATA_DIR in the OS temp folder)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "longvideo-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";
for (const [env, bin] of [["FFMPEG_PATH", "ffmpeg"], ["FFPROBE_PATH", "ffprobe"]] as const) {
  if (process.env[env]) continue;
  const w = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { encoding: "utf8" });
  const p = w.status === 0 ? w.stdout.split(/\r?\n/)[0].trim() : "";
  if (p) process.env[env] = p;
}

const L = await import("../src/longvideo.ts");
const db = await import("../src/db.ts");
const { FFMPEG, FFPROBE } = await import("../src/audio.ts");
const { fileUrlFor } = await import("../src/config.ts");
const { platformsForApproval } = await import("../src/video-channels.ts");
import type { Brand, LongVideoSpec, Post, ReelSpec } from "../../shared/types.ts";

function brand(): Brand {
  const now = new Date().toISOString();
  return db.saveBrand({ id: `b${Math.random().toString(36).slice(2, 8)}`, name: "Azkaar", website: "https://azkaar.org", createdAt: now, updatedAt: now } as Brand);
}
const scenes = (n: number) => Array.from({ length: n }, (_, i) => ({ headline: `Line ${i + 1}`, voiceoverText: `Narration ${i + 1}` }));

test("ytTime writes YouTube chapter times", () => {
  assert.equal(L.ytTime(0), "00:00");
  assert.equal(L.ytTime(72.9), "01:12");
  assert.equal(L.ytTime(3723), "1:02:03");
});

test("chapterLines needs 3+ chapters of 10 s+ with known times, and starts at 00:00", () => {
  const ch = [
    { postId: "a", title: "Hook", startSec: 0.2, durationSec: 30 },
    { postId: "b", title: "Wiladat", startSec: 30.2, durationSec: 200 },
    { postId: "c", title: "Imamat <b>", startSec: 230.2, durationSec: 90 },
  ];
  assert.equal(L.chapterLines(ch), "00:00 Hook\n00:30 Wiladat\n03:50 Imamat  b");
  assert.equal(L.chapterLines(ch.slice(0, 2)), "", "two chapters: YouTube shows none");
  assert.equal(L.chapterLines([...ch.slice(0, 2), { ...ch[2], durationSec: 8 }]), "", "a chapter under 10 s");
  assert.equal(L.chapterLines(ch.map(({ startSec: _s, ...c }) => c)), "", "times unknown before the merge");
  const d = L.longDescription({ caption: "Imam ki zindagi.", hashtags: ["Azkaar", "#13Rajab"], spec: { engine: "long", width: 1920, height: 1080, chapters: ch } as LongVideoSpec });
  assert.equal(d, "Imam ki zindagi.\n\n00:00 Hook\n00:30 Wiladat\n03:50 Imamat  b\n\n#Azkaar #13Rajab");
});

test("createLongVideo makes a draft video and one 16:9 chapter reel per chapter, hidden from post lists", () => {
  const b = brand();
  assert.throws(() => L.createLongVideo(b, { title: "x", chapters: [] }), /chapters/);
  assert.throws(() => L.createLongVideo(b, { title: "x", chapters: [{ title: "a", scenes: [] }] }), /needs scenes/);
  const { video, chapters } = L.createLongVideo(b, { title: "Imam Muhammad Taqi (AS) ki zindagi", caption: "desc", hashtags: ["Azkaar"], tags: ["#imam jawad", "imam jawad", "imam taqi"], style: "noor", chapters: [{ title: "Hook", scenes: scenes(2) }, { title: "Wiladat", scenes: scenes(3), style: "persian" }] });
  assert.equal(video.type, "video");
  assert.equal(video.status, "draft");
  const spec = video.spec as LongVideoSpec;
  assert.deepEqual(spec.tags, ["imam jawad", "imam taqi"]);
  assert.deepEqual(spec.chapters.map((c) => c.title), ["Hook", "Wiladat"]);
  assert.deepEqual(spec.chapters.map((c) => c.postId), chapters.map((c) => c.id));
  for (const c of chapters) {
    const s = c.spec as ReelSpec;
    assert.equal(c.chapterOf, video.id);
    assert.deepEqual([s.width, s.height], [1920, 1080]);
    assert.equal(s.renderScale, 2, "drawn at 3840x2160");
    assert.equal(s.musicOff, true);
    assert.equal(s.hookPunch, false);
    assert.deepEqual(c.platforms, { instagram: false, youtube: false, tiktok: false });
  }
  assert.equal((chapters[0].spec as ReelSpec).endCardOff, true, "no end card between chapters");
  assert.equal((chapters[1].spec as ReelSpec).endCardOff, undefined, "the last chapter ends on the brand's card");
  assert.equal((chapters[0].spec as ReelSpec).style, "noor");
  assert.equal((chapters[1].spec as ReelSpec).style, "persian");
  const ids = db.listPosts({ brandId: b.id }).map((p) => p.id);
  assert.deepEqual(ids, [video.id], "chapters stay out of post lists");
  assert.equal(db.listPosts({ brandId: b.id, includeChapters: true }).length, 3);
  assert.throws(() => platformsForApproval(video, ["instagram"]), /YouTube only/);
  assert.throws(() => platformsForApproval(video), /YouTube isn't connected/);
});

test("advanceLongVideo waits for chapters, fails with the chapter's error, then queues the merge", async () => {
  const b = brand();
  const { video, chapters } = L.createLongVideo(b, { title: "T", chapters: [{ title: "One", scenes: scenes(1) }, { title: "Two", scenes: scenes(1) }] });
  const setRendering = () => db.updatePost(video.id, (x: Post) => Object.assign(x, { status: "rendering", spec: { ...(x.spec as LongVideoSpec), stage: "chapters" } }));
  setRendering();
  db.updatePost(chapters[0].id, (x: Post) => Object.assign(x, { status: "ready", mediaUrls: ["https://studio.example.test/files/renders/a/reel.mp4?v=1"] }));
  db.updatePost(chapters[1].id, (x: Post) => Object.assign(x, { status: "rendering" }));
  await L.advanceLongVideo(video.id);
  let v = db.getPost(video.id)!;
  assert.equal(v.status, "rendering");
  assert.equal((v.spec as LongVideoSpec).stage, "chapters");
  assert.ok(Math.abs((v.renderProgress ?? 0) - 0.45) < 1e-9);

  db.updatePost(chapters[1].id, (x: Post) => Object.assign(x, { status: "failed", error: "Render failed: boom" }));
  await L.advanceLongVideo(video.id);
  v = db.getPost(video.id)!;
  assert.equal(v.status, "failed");
  assert.match(v.error ?? "", /Chapter 2 \("Two"\) failed: Render failed: boom/);

  setRendering();
  db.updatePost(chapters[1].id, (x: Post) => Object.assign(x, { status: "ready", error: undefined, mediaUrls: ["https://studio.example.test/files/renders/b/reel.mp4"] }));
  await L.advanceLongVideo(video.id);
  v = db.getPost(video.id)!;
  const spec = v.spec as LongVideoSpec;
  assert.equal(spec.stage, "merge");
  assert.equal(v.status, "rendering", "queued for the merge");
  assert.deepEqual(spec.chapters.map((c) => c.mediaUrl), ["https://studio.example.test/files/renders/a/reel.mp4?v=1", "https://studio.example.test/files/renders/b/reel.mp4"]);
});

test("concatList quotes paths for ffmpeg's concat demuxer", () => {
  assert.equal(L.concatList(["/a/b.mp4", "/c/it's.mp4"]), "file '/a/b.mp4'\nfile '/c/it'\\''s.mp4'\n");
});

test("mergeLongVideo joins chapters, records their start times and lays a ducked music bed", { skip: !FFMPEG || !FFPROBE ? "no ffmpeg on this machine" : false }, async () => {
  const b = brand();
  const { video, chapters } = L.createLongVideo(b, { title: "Merge", chapters: [1, 2, 3].map((i) => ({ title: `Ch ${i}`, scenes: scenes(1) })) });
  const urls: string[] = [];
  for (const [i, c] of chapters.entries()) {
    const dir = path.join(DATA, "renders", c.id, "r1");
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, "reel.mp4");
    const r = spawnSync(FFMPEG!, ["-v", "error", "-f", "lavfi", "-i", `color=c=blue:s=320x180:r=30:d=${i + 1}`, "-f", "lavfi", "-i", `sine=f=${300 + i * 100}:d=${i + 1}:sample_rate=48000`, "-ac", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ar", "48000", "-shortest", "-y", f]);
    assert.equal(r.status, 0, String(r.stderr));
    urls.push(fileUrlFor(f));
  }
  const music = path.join(DATA, "music.wav");
  assert.equal(spawnSync(FFMPEG!, ["-v", "error", "-f", "lavfi", "-i", "sine=f=220:d=2:sample_rate=48000", "-y", music]).status, 0);
  db.updatePost(video.id, (x: Post) => {
    const s = x.spec as LongVideoSpec;
    s.stage = "merge";
    s.chapters = s.chapters.map((c, i) => ({ ...c, mediaUrl: urls[i] }));
    s.music = { src: fileUrlFor(music), volume: 0.3 };
  });
  const out = path.join(DATA, "renders", video.id, "r1");
  const seen: number[] = [];
  const r = await L.mergeLongVideo(db.getPost(video.id)!, out, (p) => seen.push(p));
  assert.ok(fs.existsSync(r.videoPath));
  assert.ok(r.thumbPath && fs.existsSync(r.thumbPath));
  const { probeMedia } = await import("../src/audio.ts");
  const info = await probeMedia(r.videoPath);
  assert.ok(info.hasAudio && info.hasVideo);
  assert.ok(Math.abs(info.durationSec - 6) < 0.3, `about 6 s, got ${info.durationSec}`);
  const spec = db.getPost(video.id)!.spec as LongVideoSpec;
  assert.equal(spec.stage, undefined);
  assert.deepEqual(spec.chapters.map((c) => Math.round(c.startSec!)), [0, 1, 3]);
  assert.deepEqual(spec.chapters.map((c) => Math.round(c.durationSec!)), [1, 2, 3]);
  assert.ok(seen.length && seen.every((p) => p < 1));

  // a chapter of another size (one still at 1080p among 4K ones) is refused, not joined into a broken file
  const odd = path.join(DATA, "renders", chapters[1].id, "r1", "reel.mp4");
  assert.equal(spawnSync(FFMPEG!, ["-v", "error", "-f", "lavfi", "-i", "color=c=red:s=640x360:r=30:d=1", "-pix_fmt", "yuv420p", "-y", odd]).status, 0);
  await assert.rejects(L.mergeLongVideo(db.getPost(video.id)!, path.join(DATA, "renders", video.id, "r2"), () => {}), /chapter 2 .* is 640x360 but the chapters before it are 320x180/);
});

test("big files are refused while there is still room to spare; small ones are never checked", async () => {
  const D = await import("../src/core/disk.ts");
  const GB = 1024 ** 3;
  assert.equal(D.noRoom(3 * GB, 10 * GB, 40 * GB, "x"), undefined);
  assert.match(D.noRoom(3 * GB, 10 * GB, 12 * GB, "this file") ?? "", /needs 3\.0 GB with 10\.0 GB left over, and 12\.0 GB is free/);
  assert.equal(D.noRoom(3 * GB, 10 * GB, undefined, "x"), undefined, "free space unknown: not blocked");
  D.checkIncoming(100 * 1024 * 1024, DATA, Number.MAX_SAFE_INTEGER);
  assert.throws(() => D.checkIncoming(GB, DATA, 1e18), (e: any) => e.status === 507);
});

test("a long video that repeats one of the channel's approved ones is held; a new one, a draft and another brand are not compared", () => {
  const b = brand();
  const say = (k: string) => [{ headline: k, voiceoverText: Array.from({ length: 60 }, (_, i) => `${k}${i}`).join(" ") }];
  const make = (br: Brand, title: string, keys: string[]) => L.createLongVideo(br, { title, chapters: keys.map((k) => ({ title: `${title} ${k}`, scenes: say(k) })) }).video;
  const first = make(b, "First", ["a", "b", "c"]);
  const copy = make(b, "Copy", ["a", "b", "c"]);
  assert.equal(L.repeatBlock(copy), undefined, "a draft is not one of the channel's videos");
  db.updatePost(first.id, (x: Post) => void (x.status = "approved"));
  assert.match(L.repeatBlock(copy)!, /First/);
  assert.equal(L.repeatBlock(db.getPost(first.id)!), undefined, "never compared with itself");
  assert.equal(L.repeatBlock(make(b, "New", ["d", "e", "f"])), undefined);
  assert.equal(L.repeatBlock(make(brand(), "Copy", ["a", "b", "c"])), undefined, "another channel");
  for (const k of ["g", "h", "i", "j", "k"]) db.updatePost(make(b, k, [`${k}x`, `${k}y`]).id, (x: Post) => void (x.status = "posted"));
  assert.equal(L.repeatBlock(copy), undefined, "only the last 5 count");
});
