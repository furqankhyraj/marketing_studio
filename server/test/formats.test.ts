import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "formats-test-"));
process.env.DATA_DIR = DATA;
const { cleanFormats, labDue, labOf, DEFAULT_SOURCES } = await import("../src/formats.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test("cleanFormats drops known names, junk and bad fits", () => {
  const raw = {
    formats: [
      { name: "Fake search bar", hook: "Typing a question", fit: "ready", studioOpener: "search", platforms: ["TikTok", "myspace"], sources: [{ title: "a", url: "https://x.com/a" }, { url: "javascript:1" }] },
      { name: "fake  SEARCH bar!", hook: "dupe" },
      { name: "Known one", hook: "h" },
      { name: "No hook" },
      { name: "Paper cut reveal", hook: "Scissors cut", fit: "ready", studioStyle: "nope" },
    ],
  };
  const out = cleanFormats(raw, "b1", ["Known One"], ["paper"]);
  assert.deepEqual(out.map((f) => f.name), ["Fake search bar", "Paper cut reveal"]);
  assert.equal(out[0].fit, "ready");
  assert.equal(out[0].studioOpener, "search");
  assert.deepEqual(out[0].platforms, ["tiktok"]);
  assert.equal(out[0].sources.length, 1);
  assert.equal(out[1].fit, "needs-build"); // unknown style can't be "ready"
  assert.equal(out[1].status, "new");
});

test("labDue follows the interval", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  assert.equal(labDue({ enabled: false, everyHours: 24 }, now), false);
  assert.equal(labDue({ enabled: true, everyHours: 24 }, now), true);
  assert.equal(labDue({ enabled: true, everyHours: 6, lastRunAt: "2026-12-13T07:00:00Z" }, now), false);
  assert.equal(labDue({ enabled: true, everyHours: 6, lastRunAt: "2026-12-13T05:59:00Z" }, now), true);
});

test("labOf: default trend pages, and only web addresses from saved ones", () => {
  const b = { id: "b", name: "B" } as any;
  assert.deepEqual(labOf(b).sources, DEFAULT_SOURCES);
  assert.deepEqual(labOf({ ...b, formatLab: { sources: ["https://a.test/x", "nope", 5] } }).sources, ["https://a.test/x"]);
  assert.deepEqual(labOf({ ...b, formatLab: { sources: [] } }).sources, []);
});
