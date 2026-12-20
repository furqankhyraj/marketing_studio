// Tool reels show the tool's own pictures (Furqan, 20 Dec 2026: "viewer jab tak kuch real screen nahi dekhta nahi rukta").
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "tool-screens-test-"));
const T = await import("../src/tool-screens.ts");
const db = await import("../src/db.ts");

test("tool words come from the topic's head, not filler", () => {
  assert.deepEqual(T.toolWords("Remipop: browser mein free AI video"), ["remipop"]);
  assert.deepEqual(T.toolWords("Kling 4.5 Draft Mode: pehle 480p"), ["kling", "draft", "mode"]);
});

test("the official site wins over news and social links", () => {
  const urls = ["https://www.globenewswire.com/news/remipop", "https://www.youtube.com/watch?v=1", "https://remipop.ai/", "https://example.org/x"];
  assert.equal(T.pickToolSite(urls, ["remipop"]), "https://remipop.ai/");
  assert.equal(T.pickToolSite(urls.slice(0, 2).concat("https://example.org/x"), ["nothing"]), "https://example.org/x");
  assert.equal(T.pickToolSite(urls.slice(0, 2), ["nothing"]), undefined);
});

test("page media: share image, big shots, demo clip; icons and logos skipped", () => {
  const html = `<html><head><meta property="og:image" content="/og.jpg"></head><body>
    <img src="/logo.png" width="120"><img src="/icon-star.png"><img src="/shot-small.png" width="200">
    <img srcset="/hero-640.jpg 640w, /hero-1600.jpg 1600w" alt="editor screen">
    <video poster="/poster.jpg"><source src="/demo.mp4"></video><a href="https://remipop.ai/app">app</a></body></html>`;
  const m = T.pageMedia(html, "https://remipop.ai/");
  assert.deepEqual(m.images, ["https://remipop.ai/og.jpg", "https://remipop.ai/hero-1600.jpg"]);
  assert.deepEqual(m.videos, ["https://remipop.ai/demo.mp4"]);
  assert.ok(m.links.includes("https://remipop.ai/app"));
});

test("from a news lead, the site linked in the article gives the screens; they go on scene 1 and empty scenes", async () => {
  const at = new Date().toISOString();
  db.saveBrand({ id: "b1", name: "B", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
  db.savePost({
    id: "p1", brandId: "b1", type: "reel", status: "draft", title: "Remipop", caption: "", hashtags: [], revision: 1, createdAt: at, updatedAt: at,
    topic: { text: "Remipop: browser mein free AI video", source: "web", url: "https://www.globenewswire.com/news/remipop" },
    spec: { scenes: [{ id: "1", headline: "Hook", media: { src: "https://x/stock.jpg", kind: "image" } }, { id: "2", headline: "Kholo" }, { id: "3", headline: "Own", media: { src: "https://x/own.jpg", kind: "image" } }, { id: "4", headline: "Check" }] },
  } as any);
  const pages: Record<string, string> = {
    "https://www.globenewswire.com/news/remipop": `<a href="https://remipop.ai/">Remipop</a><meta property="og:image" content="https://www.globenewswire.com/press.jpg">`,
    "https://remipop.ai/": `<meta property="og:image" content="https://remipop.ai/og.jpg"><img src="https://remipop.ai/ui.jpg"><video src="https://remipop.ai/demo.mp4"></video>`,
  };
  const saved: string[] = [];
  const n = await T.addToolScreens("p1", {
    html: async (u) => ({ url: u, html: pages[u] ?? "" }),
    save: async (_b, u) => (saved.push(u), { src: `https://studio/${saved.length}`, kind: u.endsWith(".mp4") ? "video" : "image" }),
  });
  assert.equal(n, 3);
  assert.deepEqual(saved.slice(0, 3), ["https://remipop.ai/demo.mp4", "https://remipop.ai/og.jpg", "https://remipop.ai/ui.jpg"]);
  const sc = (db.getPost("p1")!.spec as any).scenes;
  assert.deepEqual(sc.map((s: any) => s.media?.src), ["https://studio/1", "https://studio/2", "https://x/own.jpg", "https://studio/3"]);
});

test("a picture already on a scene is not placed on a second scene", async () => {
  const { placeScreens } = await import("../src/tool-screens.ts");
  const spec: any = { scenes: [{ media: { src: "v.mp4" } }, { media: { src: "a.jpg" } }, {}, {}] };
  const n = placeScreens(spec, [{ src: "v.mp4" }, { src: "a.jpg" }, { src: "b.jpg" }, { src: "b.jpg" }] as any);
  assert.deepEqual(spec.scenes.map((s: any) => s.media?.src), ["v.mp4", "a.jpg", "b.jpg", undefined]);
  assert.equal(n, 2);
});

test("a blurred colour blob is not a screen", async () => {
  const { plainPicture } = await import("../src/tool-screens.ts");
  assert.equal(plainPicture({ entropy: 3.26, sharpness: 0.08 }), false);
  assert.equal(plainPicture({ entropy: 6.35, sharpness: 3.03 }), true);
});
