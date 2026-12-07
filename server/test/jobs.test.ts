// The background jobs list: each timer is listed once, counts its runs, and keeps the last error without stopping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { listJobs, resetJobs, startJob, track } from "../src/core/jobs.ts";

test("a tracked job keeps its last run and last error", async () => {
  resetJobs();
  let fail = true;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const run = track({ name: "t1", label: "Test job", everyMs: 1000 }, async () => {
      if (fail) throw new Error("boom");
    });
    await run();
    let j = listJobs().find((x) => x.name === "t1")!;
    assert.equal(j.runs, 1);
    assert.equal(j.failures, 1);
    assert.equal(j.lastError, "boom");
    assert.equal(j.lastOkAt, undefined);
    assert.equal(j.running, false);
    fail = false;
    await run();
    j = listJobs().find((x) => x.name === "t1")!;
    assert.equal(j.runs, 2);
    assert.ok(j.lastOkAt);
    assert.equal(j.lastError, "boom", "the last error stays visible after a good run");
  } finally {
    console.warn = warn;
  }
});

test("startJob keeps the first-run delay and interval, and stops", async () => {
  resetJobs();
  let n = 0;
  const stop = startJob({ name: "t2", label: "Timer", everyMs: 30, firstMs: 5, skipsOnRenderPc: true }, () => void n++);
  await new Promise((r) => setTimeout(r, 80));
  stop();
  const seen = n;
  assert.ok(seen >= 2, `ran ${seen} times`);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(n, seen, "no runs after stop");
  const j = listJobs()[0];
  assert.equal(j.everyMs, 30);
  assert.equal(j.skipsOnRenderPc, true);
});

test("registering the same name twice keeps one entry", () => {
  resetJobs();
  track({ name: "dup", label: "A", everyMs: 1 }, () => {});
  track({ name: "dup", label: "B", everyMs: 2 }, () => {});
  assert.equal(listJobs().length, 1);
  assert.equal(listJobs()[0].label, "B");
});
