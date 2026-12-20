// The same course-page screenshot came back in reel after reel (owner, 20 Dec 2026): a picture the brand's last posts
// showed is not picked again.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "recent-pictures-test-"));
const db = await import("../src/db.ts");
const { recentPictures } = await import("../src/planner.ts");

const at = new Date().toISOString();
db.saveBrand({ id: "b1", name: "Test brand", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
const U = "https://x/files/uploads/b1/";
const reel = (id: string, srcs: string[], extra: any = {}) =>
  db.savePost({ id, brandId: "b1", type: "reel", status: "ready", title: id, caption: "", hashtags: [], mediaUrls: [], createdAt: at, updatedAt: at, spec: { scenes: srcs.map((s, i) => ({ id: `s${i}`, headline: "h", media: { src: `${U}${s}?v=1`, kind: "image" } })), ...extra }, ...extra.post } as any);

test("pictures, stickers and opener pictures of recent posts are remembered without their query string", () => {
  reel("old", ["old.jpg"]);
  for (let i = 0; i < 8; i++) reel(`r${i}`, [`p${i}.jpg`]);
  reel("x", ["course-page.jpg"], { opener: { kind: "beforeafter", media: { src: `${U}opener.jpg` } } });
  const r = recentPictures("b1");
  assert.ok(r.has(`${U}course-page.jpg`));
  assert.ok(r.has(`${U}opener.jpg`));
  assert.ok(!r.has(`${U}old.jpg`), "only the last 8 posts count");
});
