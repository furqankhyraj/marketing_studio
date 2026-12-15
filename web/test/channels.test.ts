import { describe, expect, it } from "vitest";
import { channelRows } from "../src/lib/channels";
import type { Post } from "../src/lib/types";

const base = { id: "p", brandId: "b", type: "reel", title: "t", caption: "", hashtags: [], mediaUrls: ["x"], revision: 1, changeRequests: [], createdAt: "", updatedAt: "" } as unknown as Post;

describe("channelRows", () => {
  it("Instagram failed while YouTube went live and TikTok is a draft", () => {
    const p = { ...base, status: "failed", error: "Video upload failed (HTTP 400)", platforms: { instagram: true, youtube: true, tiktok: true },
      channels: { youtube: { status: "posted", url: "u", at: "" }, tiktok: { status: "draft", at: "" } } } as Post;
    expect(channelRows(p).map((r) => [r.name, r.state, r.error])).toEqual([
      ["Instagram", "failed", "Video upload failed (HTTP 400)"],
      ["YouTube", "posted", undefined],
      ["TikTok", "draft", undefined],
    ]);
  });
  it("a YouTube/TikTok-only failure isn't blamed on Instagram", () => {
    const p = { ...base, status: "failed", error: "YouTube: quota", platforms: { instagram: false, youtube: true }, channels: { youtube: { status: "failed", error: "quota", at: "" } } } as Post;
    expect(channelRows(p).map((r) => r.name)).toEqual(["YouTube"]);
  });
  it("nothing shows before it's published", () => {
    expect(channelRows({ ...base, status: "approved", platforms: { instagram: true, youtube: true } } as Post)).toEqual([]);
  });
  it("posted to Instagram shows its link", () => {
    expect(channelRows({ ...base, status: "posted", igMediaId: "1", igPermalink: "L" } as Post)[0]).toMatchObject({ state: "posted", url: "L" });
  });
});
