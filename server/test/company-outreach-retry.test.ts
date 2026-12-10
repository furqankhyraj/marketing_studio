// "Try again now" on the Writer, and send times on booked emails (owner, 10 Dec 2026). Made-up test data on .example domains.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-retry-test-"));
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST", "MAIL_FROM"]) delete process.env[k];
const db = await import("../src/db.ts");
// a usage limit noted before the start, as after a restart; the mailbox was checked a moment ago
const later = new Date(Date.now() + 3 * 3600_000).toISOString();
db.setSetting("claudeLimit", JSON.stringify({ hitAt: new Date().toISOString(), until: later }));
db.setSetting("companyMail", JSON.stringify({ checkedAt: new Date().toISOString() }));
const O = await import("../src/company/outreach.ts");
const A = await import("../src/company/outreach-auto.ts");

const now = new Date().toISOString();
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
let k = 0;
const lead = (extra: object = {}) => {
  const id = `r${k++}`;
  const l = { id, state: "new", at: ago(5), score: 1, country: "US", trade: "Dentist", name: `Sample Lead ${k}`, city: "Testford", region: "OH", website: `https://lead${k}.example`, email: `hello@lead${k}.example`, phone: "", company: "", found: "", offer: "", jobs: "", source: "research", ...extra };
  db.db.prepare("INSERT INTO company_leads(id, state, data) VALUES(?, ?, ?)").run(id, l.state, JSON.stringify(l));
  return id;
};
const failedToday = lead({ tries: 1, autoAt: now, warning: "Couldn't write or check the email. Invalid token." });
const failedOther = lead({ tries: 2, autoAt: ago(3 * 1440), warning: "Couldn't write or check the email. Invalid token." });
const heldByCheck = lead({ tries: 1, autoAt: now, warning: "The fact check found a sentence the website doesn't prove." });
const soon = new Date(Date.now() + 2 * 3600_000).toISOString();
const sooner = new Date(Date.now() + 3600_000).toISOString();
const bookedLate = lead({ stage: "booked", readyAt: ago(2), sendAt: soon, subject: "s", body: "b" });
const bookedEarly = lead({ stage: "booked", readyAt: ago(2), sendAt: sooner, subject: "s", body: "b" });
const approved = lead({ stage: "booked", state: "approved", subject: "s", body: "b" });

const writer = () => O.leads({}).health.find((a) => a.agent === "Writer")!;

test("after a Claude limit or error the Writer offers Try again now", () => {
  const w = writer();
  assert.equal(w.retry, true);
  assert.match(w.line, /^Waiting until/);
});

test("Try again now ends the wait and gives today's failed leads their turn back, nothing else", () => {
  assert.deepEqual(A.retryWriting(), { leads: 1 });
  const l = O.get(failedToday);
  assert.equal(l.tries, 0);
  assert.equal(l.warning, undefined);
  assert.equal(l.autoAt, undefined);
  assert.equal(O.get(failedOther).tries, 2); // an older failure keeps its count
  assert.match(O.get(heldByCheck).warning!, /fact check/); // a check's verdict isn't undone
  assert.ok(Date.parse(JSON.parse(db.getSetting("claudeLimit")!).until) <= Date.now()); // a restart doesn't bring the wait back
  assert.equal(writer().line.startsWith("Waiting until"), false);
});

test("Try again now is refused while Studio is paused", () => {
  db.setSetting("companyPaused", "true");
  assert.throws(() => A.retryWriting(), /paused/);
  assert.equal(writer().retry, undefined);
  db.setSetting("companyPaused", "false");
});

test("booked emails show their send time, soonest first", () => {
  const v = O.leads({ stage: "booked" });
  assert.deepEqual(v.leads.map((l) => l.id), [bookedEarly, bookedLate, approved]);
  assert.equal(v.leads[0].sendAt, sooner);
  const col = v.board.find((c) => c.stage === "booked")!;
  assert.deepEqual(col.top.map((t) => t.at), [sooner, soon, undefined]); // an approved email without a send time shows none, not when it was found
});
