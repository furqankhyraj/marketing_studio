// The one approvals inbox (/api/approvals): posts, LinkedIn drafts and pins from every brand the caller owns, the owner's
// company items for the owner only, and an approval that covers exactly the version that was seen.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "inbox-test-"));
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST"]) delete process.env[k];

const db = await import("../src/db.ts");
const A = await import("../src/approvals.ts");
const P = await import("../src/pinterest.ts");
await import("../src/linkedin.ts");
const { dashboardOnly } = await import("../src/engage.ts");
const express = (await import("express")).default;

const OWNER = { id: "u-owner", role: "owner" as const };
const MEMBER = { id: "u-member", role: "member" as const };
const at = new Date().toISOString();
db.setSetting("ownerUserId", OWNER.id);
db.setSetting("timezone", "UTC");
for (const [id, ownerId] of [["b-own", OWNER.id], ["b-mem", MEMBER.id]]) {
  db.saveBrand({ id, name: `Test brand ${id}`, ownerId, analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
  db.savePost({ id: `post-${id}`, brandId: id, type: "image", status: "ready", title: `Post for ${id}`, caption: "Test caption", hashtags: [], mediaUrls: [], revision: 1, createdAt: at, updatedAt: at } as any);
  const pin = { id: `pin-${id}`, brandId: id, kind: "image", layout: "text", status: "ready", title: `Pin for ${id}`, description: "Test pin", board: "Test board", altText: "", keywords: [], attempts: 0, mediaPath: "/tmp/test-pin.jpg", createdAt: at, updatedAt: at };
  db.db.prepare("INSERT INTO pins(id, brand_id, status, data, created_at) VALUES(?, ?, ?, ?, ?)").run(pin.id, id, "ready", JSON.stringify(pin), at);
  const draft = { id: `li-${id}`, brandId: id, date: at.slice(0, 10), text: "A test LinkedIn post", altText: "", imageUrl: "", imageSha: "", hooks: [], sources: [], evidence: [], warnings: [], origin: "manual", status: "pending", contentHash: "h1", createdAt: at, updatedAt: at };
  db.db.prepare("INSERT INTO linkedin_drafts(id, brand_id, status, data, created_at) VALUES(?, ?, ?, ?, ?)").run(draft.id, id, "pending", JSON.stringify(draft), at);
}
// a company item (owner's work, not tied to a brand the member could see)
A.registerApprovalSource({ id: "test-company", pending: () => [{ source: "test-company", id: "c1", kind: "message", title: "Company item", text: "x", imageUrls: [], contentHash: "c", createdAt: at, detailUrl: "/company" } as any], approve: () => "ok", reject: () => "ok" });

let base = "";
let server: any;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const u = req.get("x-test-user") === "member" ? MEMBER : OWNER;
    req.user = u;
    db.userStore.run(u, next);
  });
  A.registerApprovalRoutes(app, dashboardOnly);
  app.use((e: any, _q: any, res: any, _n: any) => void res.status(e.status ?? 500).json({ error: e.message }));
  await new Promise<void>((r) => (server = app.listen(0, "127.0.0.1", () => r())));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/approvals`;
});
after(() => server.close());

const call = async (who: "owner" | "member", method: string, p = "", body?: object) => {
  const r = await fetch(base + p, { method, headers: { "content-type": "application/json", "x-actor": "dashboard", "x-test-user": who }, body: body && JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};
const keys = (items: any[]) => items.map((i) => `${i.source}:${i.id}`).sort();

test("a member sees their own posts, LinkedIn drafts and pins, and no company items", async () => {
  const r = await call("member", "GET");
  assert.equal(r.status, 200);
  assert.deepEqual(keys(r.body), ["linkedin:li-b-mem", "pin:pin-b-mem", "post:post-b-mem"]);
  assert.deepEqual((await call("member", "GET", "/count")).body, { count: 3 });
});

test("the owner sees their own brands' items plus company items, not the member's", async () => {
  const r = await call("owner", "GET");
  assert.deepEqual(keys(r.body), ["linkedin:li-b-own", "pin:pin-b-own", "post:post-b-own", "test-company:c1"]);
  const li = r.body.find((i: any) => i.source === "linkedin");
  assert.match(li.warning, /isn't connected/);
});

test("a member can't decide on company items or on someone else's brand", async () => {
  assert.equal((await call("member", "POST", "/test-company/c1/approve", { contentHash: "c" })).status, 403);
  assert.equal((await call("member", "POST", "/test-company/c1/reject", {})).status, 403);
  const own = (await call("owner", "GET")).body.find((i: any) => i.source === "pin");
  assert.ok([404, 409].includes((await call("member", "POST", `/pin/${own.id}/approve`, { contentHash: own.contentHash })).status), "hidden from the member");
  assert.equal(P.listPins({ status: "ready" }).length, 2, "nothing changed");
});

test("a pin is approved only in the version that was seen", async () => {
  const pin = (await call("member", "GET")).body.find((i: any) => i.source === "pin");
  assert.equal((await call("member", "POST", `/pin/${pin.id}/approve`, { contentHash: "old" })).status, 409);
  const r = await call("member", "POST", `/pin/${pin.id}/approve`, { contentHash: pin.contentHash });
  assert.equal(r.status, 200);
  assert.equal(db.userStore.run(MEMBER, () => P.getPin(pin.id))?.status, "queued");
  assert.ok(!keys(r.body).includes(`pin:${pin.id}`));
});

test("skipping a LinkedIn draft from the inbox; approving one with LinkedIn not connected says so", async () => {
  const r = await call("owner", "POST", "/linkedin/li-b-own/approve", { contentHash: "h1" });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Connect LinkedIn/);
  const s = await call("owner", "POST", "/linkedin/li-b-own/reject", {});
  assert.equal(s.status, 200);
  assert.ok(!keys(s.body).includes("linkedin:li-b-own"));
  const row = db.db.prepare("SELECT status FROM linkedin_drafts WHERE id = 'li-b-own'").get() as any;
  assert.equal(row.status, "skipped");
});

test("approving needs the dashboard", async () => {
  const r = await fetch(`${base}/post/post-b-own/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(r.status, 403);
});
