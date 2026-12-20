import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "yt-outliers-test-"));
process.env.DATA_DIR = DATA;
const db = await import("../src/db.ts");
const { youtubeOutliers } = await import("../src/research/youtube-outliers.ts");
const { provenHooks, rankReels } = await import("../src/research/outliers.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test("a known channel baseline beats the median of our few samples", () => {
  const [r] = rankReels([{ account: "yt:a", views: 40000, baseline: 2000 }]);
  assert.equal(r.multiple, 20);
  assert.equal(r.confidence, "medium");
});

test("YouTube Shorts are ranked against their channel's average and reach the planner's proven hooks", async () => {
  const at = "2026-12-20T00:00:00.000Z";
  const brand = db.saveBrand({ id: "yt-test", name: "Test AI", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
  const calls: string[] = [];
  const get = async (url: string) => {
    calls.push(url);
    if (url.includes("/search?")) return { items: [{ id: { videoId: "v1" } }, { id: { videoId: "v2" } }, { id: { videoId: "v3" } }] };
    if (url.includes("/videos?")) return { items: [
      { id: "v1", snippet: { channelId: "c1", channelTitle: "Small Creator", title: "6 ungliyan? AI haath fix #shorts", publishedAt: "2026-12-10T00:00:00Z" }, statistics: { viewCount: "90000", likeCount: "5000", commentCount: "300" } },
      { id: "v2", snippet: { channelId: "c2", channelTitle: "Big Channel", title: "AI news today", publishedAt: "2026-12-11T00:00:00Z" }, statistics: { viewCount: "100000" } },
      { id: "v3", snippet: { channelId: "c3", channelTitle: "New", title: "first video", publishedAt: "2026-12-12T00:00:00Z" }, statistics: { viewCount: "5000" } },
    ] };
    if (url.includes("/channels?")) return { items: [
      { id: "c1", statistics: { viewCount: "300000", videoCount: "100", subscriberCount: "2000" } },
      { id: "c2", statistics: { viewCount: "50000000", videoCount: "500", subscriberCount: "900000" } },
      { id: "c3", statistics: { viewCount: "5000", videoCount: "1" } },
    ] };
    return {};
  };
  const run = await youtubeOutliers(brand.id, ["ai video", "ai video"], { country: "PK", get, now: Date.parse("2026-12-20T00:00:00Z") });
  assert.equal(calls.filter((u) => u.includes("/search?")).length, 1, "duplicate queries are searched once");
  assert.match(calls[0], /regionCode=PK/);
  assert.match(calls[0], /videoDuration=short/);
  assert.equal(run.found, 2, "a channel with under 10 videos has no usual to beat");
  assert.equal(run.top[0].multiple, 30);
  assert.equal(run.top[0].title, "6 ungliyan? AI haath fix");
  const hooks = provenHooks(brand.id);
  assert.equal(hooks.length, 1, "only the Short far above its channel's usual is a proven hook");
  assert.equal(hooks[0].hook, "6 ungliyan? AI haath fix");
});
