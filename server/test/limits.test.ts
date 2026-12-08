// Settings → Limits: today's numbers are the defaults, a change applies without a restart, a typo is refused, only the
// owner may change them from the dashboard, and every change is logged with who, when, old and new value.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "limits-test-"));

const db = await import("../src/db.ts");
const L = await import("../src/core/limits.ts");
const { officeHours } = await import("../src/company/lead-site.ts");
const { dashboardOnly } = await import("../src/engage.ts");
const express = (await import("express")).default;

const OWNER = { id: "u-test-owner", role: "owner" as const, login: "testowner" };
const MEMBER = { id: "u-test-member", role: "member" as const, login: "testmember" };

let base = "";
let server: any;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = req.get("x-test-user") === "member" ? MEMBER : OWNER;
    db.userStore.run(req.user, next);
  });
  L.registerLimitRoutes(app, dashboardOnly);
  app.use((e: any, _q: any, res: any, _n: any) => void res.status(e.status ?? 500).json({ error: e.message }));
  await new Promise<void>((r) => (server = app.listen(0, "127.0.0.1", () => r())));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/limits`;
});
after(() => server.close());

const call = async (who: "owner" | "member", method: string, body?: object, dashboard = true) => {
  const r = await fetch(base, { method, headers: { "content-type": "application/json", "x-test-user": who, ...(dashboard ? { "x-actor": "dashboard" } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};

test("every limit starts at today's value; only clock hours have a maximum", () => {
  for (const d of L.LIMITS) {
    assert.ok(d.def >= d.min && (d.max === undefined || d.def <= d.max), d.key);
    assert.ok(d.max === undefined || d.unit === "hour", `${d.key} has a maximum`);
    assert.equal(L.limit(d.key), d.def);
  }
  assert.equal(L.limit("outreach.sendGapSeconds"), 30);
  assert.equal(L.limit("finder.parallel"), 6);
  assert.equal(L.limit("outreach.followUp1Days"), 3);
  assert.equal(L.limit("outreach.writePerDay"), 250);
  assert.equal(new Set(L.LIMITS.map((d) => d.key)).size, L.LIMITS.length);
});

test("the owner's change applies at once, and is logged with who, old and new value", async () => {
  const r = await call("owner", "PATCH", { "finder.parallel": 4, "outreach.officeEnd": 17 });
  assert.equal(r.status, 200);
  assert.equal(L.limit("finder.parallel"), 4);
  assert.equal(r.body.changes[0].who, "testowner");
  const parallel = r.body.changes.find((c: any) => c.key === "finder.parallel");
  assert.deepEqual([parallel.oldValue, parallel.newValue], [6, 4]);
  // office hours follow the new end hour: 16:30 on a Wednesday in London is now open
  assert.equal(officeHours(Date.parse("2026-12-09T16:30:00Z"), ["Europe/London"]), true);
  await call("owner", "PATCH", { "outreach.officeEnd": null });
  assert.equal(officeHours(Date.parse("2026-12-09T16:30:00Z"), ["Europe/London"]), false);
});

test("typos, empty and negative values are refused, and nothing is saved; there is no maximum", async () => {
  for (const bad of [{ "finder.parallel": 0 }, { "finder.parallel": 2.5 }, { "finder.parallel": "six" }, { "finder.parallel": "" }, { "outreach.rewrites": -1 }, { "nope.key": 1 }, { "outreach.officeStart": 17 }, { "outreach.officeEnd": 25 }, { "outreach.followUp2Days": 2 }, { "finder.parallel": 5, "outreach.rewrites": -2 }]) {
    const r = await call("owner", "PATCH", bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  assert.equal(L.limit("finder.parallel"), 4);
  assert.equal(L.limit("outreach.rewrites"), 1);
  // no upper limit: a big number is fine
  const big = await call("owner", "PATCH", { "outreach.writePerDay": 5000, "outreach.rewrites": 0 });
  assert.equal(big.status, 200);
  assert.equal(L.limit("outreach.writePerDay"), 5000);
  assert.equal(L.limit("outreach.rewrites"), 0);
  await call("owner", "PATCH", { "outreach.writePerDay": null, "outreach.rewrites": null });
  assert.equal(L.limit("outreach.writePerDay"), 250);
});

test("a member can see the limits but not change them; changes come only from the dashboard", async () => {
  const g = await call("member", "GET");
  assert.equal(g.status, 200);
  assert.ok(g.body.limits.length >= 30);
  assert.equal((await call("member", "PATCH", { "finder.parallel": 3 })).status, 403);
  assert.equal((await call("owner", "PATCH", { "finder.parallel": 3 }, false)).status, 403);
  assert.equal(L.limit("finder.parallel"), 4);
});

test("putting a limit back to its default is logged too", async () => {
  const r = await call("owner", "PATCH", { "finder.parallel": null });
  assert.equal(L.limit("finder.parallel"), 6);
  assert.deepEqual([r.body.changes[0].oldValue, r.body.changes[0].newValue], [4, 6]);
});
