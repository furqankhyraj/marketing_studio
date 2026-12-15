// The Outreach page's board, the filters behind every number, and how each part is doing. Made-up test data on .example domains.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-board-test-"));
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST", "MAIL_FROM"]) delete process.env[k];
const db = await import("../src/db.ts");
const O = await import("../src/company/outreach.ts");
await import("../src/company/outreach-auto.ts");

const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
const day = O.dayOf(new Date().toISOString());
let k = 0;
const lead = (stage: string, extra: object = {}, by = "Finder") => {
  const id = `b${k++}`;
  const l = { id, state: "new", at: ago(5), score: 1, country: "US", trade: "Dentist", name: `Sample Lead ${k}`, city: "Testford", region: "OH", website: `https://lead${k}.example`, email: `hello@lead${k}.example`, phone: "", company: "", found: "", offer: "", jobs: "", source: "research", stage, log: [{ at: ago(4), stage, by }], ...extra };
  db.db.prepare("INSERT INTO company_leads(id, state, data) VALUES(?, ?, ?)").run(id, l.state, JSON.stringify(l));
  return id;
};
const found = [lead("found"), lead("found"), lead("found")];
const old = lead("found", { at: ago(3 * 1440) });
const written = lead("written", { readyAt: ago(3) }, "Writer");
const sent = lead("sent", { state: "sent", sentAt: ago(2) }, "Scheduler");
const held = lead("held", { state: "drafted", heldAt: ago(2), heldWhy: "Not sent automatically. A bank or fintech" }, "Writer");
const dropped = lead("dropped", { skip: "Mail server takes no email" }, "Checker");

test("the board counts each stage and shows the latest leads in it", () => {
  const v = O.leads({});
  const col = (s: string) => v.board.find((c) => c.stage === s)!;
  assert.deepEqual(v.board.map((c) => c.stage), ["found", "checked", "written", "fixing", "booked", "sent", "replied", "held", "dropped"]);
  assert.equal(col("found").n, 4);
  assert.equal(col("found").top.length, 3);
  assert.equal(col("written").top[0].id, written);
  assert.equal(col("sent").n, 1);
  assert.equal(col("dropped").top[0].note, "Mail server takes no email");
  assert.match(col("held").top[0].note!, /bank or fintech/);
});

test("found (usable) has one meaning: today's research leads, on the strip and in the 7-day table", () => {
  const v = O.leads({});
  assert.equal(v.leadsToday.found, v.days.find((d) => d.day === day)!.found);
  assert.equal(O.leads({ day, what: "found" }).total, v.leadsToday.found);
  assert.ok(!O.leads({ day, what: "found" }).leads.some((l) => l.id === old));
});

test("every number opens its leads: by stage, by day and by agent", () => {
  assert.deepEqual(O.leads({ stage: "found" }).leads.map((l) => l.id).sort(), [...found, old].sort());
  assert.deepEqual(O.leads({ stage: "sent" }).leads.map((l) => l.id), [sent]);
  assert.deepEqual(O.leads({ day, what: "sent" }).leads.map((l) => l.id), [sent]);
  assert.deepEqual(O.leads({ day, what: "held" }).leads.map((l) => l.id), [held]);
  assert.deepEqual(O.leads({ agent: "Writer" }).leads.map((l) => l.id).sort(), [written, held].sort());
  assert.deepEqual(O.leads({ agent: "Checker" }).leads.map((l) => l.id), [dropped]);
});

test("each part reports its state, what it did lately and its problems", () => {
  const h = O.leads({}).health;
  assert.deepEqual(h.map((a) => a.agent), ["Finder", "Checker", "Writer", "Scheduler"]);
  for (const a of h) assert.ok(["working", "waiting", "stopped"].includes(a.state) && a.line.length > 5, a.agent);
  const w = h.find((a) => a.agent === "Writer")!;
  assert.deepEqual(w.recent.map((r) => r.id).sort(), [written, held].sort());
  assert.equal(h.find((a) => a.agent === "Scheduler")!.state, "stopped"); // sending is off on a new install
});

test("Market data filters every business read by country, kind, platform and what the website has, and only the owner's confirmed clear deletes", async () => {
  const B = await import("../src/company/businesses.ts");
  const sig = (x: object) => ({ at: ago(1), pages: 2, ...x });
  B.keepBusiness({ overtureId: "m1", domain: "m1.example", name: "Sample Dental One", trade: "Dentist", country: "US", city: "Testford", website: "https://m1.example", email: "hello@m1.example", signals: sig({ booking: "Calendly" }), why: undefined });
  B.keepBusiness({ overtureId: "m2", domain: "m2.example", name: "Sample Dental Two", trade: "Dentist", country: "US", city: "Testford", website: "https://m2.example", email: "hello@m2.example", signals: sig({}), why: "Read after today's lead target was reached" });
  B.keepBusiness({ overtureId: "m3", domain: "m3.example", name: "Sample Shop", trade: "Online store", country: "UK", city: "Testtown", website: "https://m3.example", signals: sig({ platform: "Shopify" }), why: "No email on their own website" });
  B.keepBusiness({ overtureId: "m3", domain: "m3.example", name: "Sample Shop", trade: "Online store", country: "UK", city: "Testtown", website: "https://m3.example", signals: sig({ platform: "Shopify", pixel: true }), why: "No email on their own website" }); // read again: one row, updated
  assert.equal(B.market({}).all, 3);
  assert.equal(B.market({ country: "US", trade: "Dentist", no: "booking" }).total, 1);
  assert.equal(B.market({ platform: "Shopify", has: "pixel" }).total, 1);
  assert.equal(B.market({ country: "US", trade: "Dentist" }).withEmail, 2);
  assert.equal(B.market({ has: "pixel'; DROP TABLE company_businesses; --" }).total, 3); // only known signals are filtered on
  const [row] = B.forLeads({ no: "booking", country: "US" }, 10);
  B.linkLead(row.key, "lead-1");
  assert.equal(B.market({ country: "US", lead: "no" }).total, 1);
  assert.throws(() => B.clearMarket({ country: "UK" }, 5), /count changed to 1/);
  assert.equal(B.market({}).all, 3);
  assert.equal(B.clearMarket({ country: "UK" }, 1), 1);
  assert.equal(B.market({}).all, 2);
  assert.deepEqual(B.filterOf({ country: "US", olderThan: "abc", lead: "maybe" }), { country: "US", trade: undefined, platform: undefined, has: undefined, no: undefined, lead: undefined, email: undefined, olderThan: undefined });
});
