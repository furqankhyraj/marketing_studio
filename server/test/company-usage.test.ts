// Claude usage on the Company page: runs and cost by what they were for, and the subscription's last limit. Made-up data.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-usage-test-"));
const s = await import("../src/company/store.ts");

test("usage counts runs and cost by kind, and what was used since the limit reset", async () => {
  s.settle(s.reserve("run-a", 0.5), 0.2);
  s.settle(s.reserve("run-a", 0.5), 0.1);
  s.settle(s.reserve("run-b", 0.5), 0.3);
  let u = s.claudeUsage();
  assert.equal(u.today.reduce((n, x) => n + x.runs, 0), 2);
  assert.ok(Math.abs(u.today.reduce((n, x) => n + x.usd, 0) - 0.6) < 1e-9);
  assert.equal(u.days.length, 1);
  assert.equal(u.limit, undefined);

  s.noteLimit(Date.now() + 3600_000);
  u = s.claudeUsage();
  assert.equal(u.limit?.waiting, true);

  s.noteLimit(Date.now() + 30); // a limit that resets in a moment
  await new Promise((r) => setTimeout(r, 60));
  s.settle(s.reserve("run-c", 0.5), 0.4);
  u = s.claudeUsage();
  assert.equal(u.limit?.waiting, false);
  assert.equal(u.sinceLimit?.runs, 1);
  assert.ok(Math.abs(u.sinceLimit!.usd - 0.4) < 1e-9);
});
