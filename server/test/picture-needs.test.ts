import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "picture-needs-test-"));
process.env.DATA_DIR = DATA;
const db = await import("../src/db.ts");
const { pictureNeeds } = await import("../src/picture-needs.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const at = "2026-12-20T00:00:00.000Z";
const B = "pn-brand";
db.saveBrand({ id: B, name: "Test AI", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
const own = (name: string) => `http://x/files/uploads/${B}/${name}.jpg`;
db.saveAsset({ id: "a1", brandId: B, kind: "image", url: own("a1"), path: "/tmp/a1.jpg", originalName: "mg-laptop-coffee-desk-licensed.jpg", mime: "image/jpeg", size: 1, createdAt: at });
const reel = (id: string, status: string, scenes: any[], extra: any = {}) =>
  db.savePost({ id, brandId: B, type: "reel", status, title: id, hook: "", caption: "", hashtags: [], spec: { scenes }, revision: 1, createdAt: at, updatedAt: at, ...extra } as any);

reel("r1", "ready", [
  { headline: "Yeh haath dekhein", mediaQuery: "hand with six fingers" },
  { headline: "Kaam", mediaQuery: "laptop coffee desk", media: { src: own("a1"), kind: "image" } },
  { headline: "Poster", mediaQuery: "misspelled poster", media: { src: "https://live.staticflickr.com/1/x.jpg", kind: "image" } },
  { headline: "Bad", mediaQuery: "phone screen app", media: { src: own("bad"), kind: "image" } },
  { headline: "Storm", backdrop: "storm-calm" },
], { pictureRejected: [own("bad")] });
reel("r2", "posted", [{ headline: "Old", mediaQuery: "old posted reel" }]);
reel("r3", "approved", [{ headline: "Same", mediaQuery: "hand with six fingers" }, { headline: "Desk", mediaQuery: "coffee laptop desk" }]);

test("lists missing, stock and rejected pictures of reels not posted yet, once each", () => {
  const n = pictureNeeds(B);
  assert.deepEqual(n.map((x) => [x.query, x.why]), [
    ["hand with six fingers", "none"],
    ["misspelled poster", "stock"],
    ["phone screen app", "rejected"],
  ]);
});

test("a need the library already covers is left out", () => {
  assert.ok(!pictureNeeds(B).some((x) => x.query === "coffee laptop desk"));
});
