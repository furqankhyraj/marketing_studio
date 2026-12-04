// The owner's daily progress email. Made-up test data; the email service is a stand-in.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-report-test-"));
for (const k of ["SMTP_HOST", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]) delete process.env[k];
Object.assign(process.env, { RESEND_API_KEY: "test", MAIL_FROM: "studio@example.test" });
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-07T15:00:00Z") }); // 20:00 in Karachi
const db = await import("../src/db.ts");
await import("../src/company/routes.ts");
const R = await import("../src/company/daily-report.ts");
const A = await import("../src/approvals.ts");
const s = await import("../src/company/store.ts");
const sent: any[] = [];
let status = 200;
globalThis.fetch = (async (_u: string, o: any) => (sent.push(JSON.parse(o.body)), new Response(JSON.stringify(status === 200 ? { id: "x" } : { message: "Test refusal" }), { status }))) as any;
after(() => setTimeout(() => process.exit(), 100).unref());

const at = (t: string) => (mock.timers.setTime(Date.parse(t)), R.reportTick());
const ask = (n: number): any => ({ source: "test", id: `i${n}`, kind: "message", title: `First email to Sample ${n}`, text: "SECRET BODY", imageUrls: [], contentHash: "x", createdAt: `2026-12-0${n}T10:00:00Z`, detailUrl: "/", canSendBack: false });
let items: any[] = [];
let breaks = false;
A.registerApprovalSource({ id: "test", pending: () => { if (breaks) throw new Error("test"); return items; }, approve: () => 0, reject: () => 0 });
db.setSetting("timezone", "Asia/Karachi");

test("nothing happened: each part says so in one line, and it goes out once a day at 21:00", async () => {
  await at("2026-12-07T16:30:00Z");
  assert.equal(sent.length, 0, "no owner address yet");
  A.setOwnerEmail("owner@example.test");
  mock.timers.setTime(Date.parse("2026-12-07T15:59:00Z"));
  await R.reportTick();
  assert.equal(sent.length, 0);
  await at("2026-12-07T16:00:00Z");
  await at("2026-12-07T16:01:00Z");
  await at("2026-12-07T21:00:00Z"); // 2 in the night
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["owner@example.test"]);
  assert.match(sent[0].text, /Koi approval baqi nahi[\s\S]*Aaj koi naya kaam nahi hua[\s\S]*Koi masla nahi/);
});

test("approvals come first, the nearest deadline on top, then work and problems from the records", async () => {
  mock.timers.setTime(Date.parse("2026-12-08T10:00:00Z"));
  items = [1, 2, 3, 4, 5, 6].map(ask);
  items.push({ ...ask(7), kind: "publish", title: "Sample post", when: "2026-12-09T13:00:00Z" });
  const now = new Date().toISOString();
  const lead = (id: string, x: object) => db.db.prepare("INSERT INTO company_leads(id, state, data) VALUES(?, 'sent', ?)").run(id, JSON.stringify({ id, name: "Sample", at: "2026-12-01T00:00:00Z", ...x }));
  lead("a", { sentAt: now, reply: { at: now, from: "x", text: "PRIVATE REPLY" } });
  lead("b", { sentAt: "2026-12-06T00:00:00Z" }); // before the last email
  lead("c", { at: now });
  const t = s.createTask({ title: "Sample task" });
  s.updateTask(t.id, (x) => void (x.status = "done"));
  s.saveRun({ id: "r", taskId: t.id, role: "copywriter", status: "failed", model: "", startedAt: now, endedAt: now, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  const q = s.createTask({ title: "Sample question?", status: "waiting" });
  s.updateTask(q.id, (x) => void (x.ask = { question: "Sample question?", about: "", link: "", yes: "Yes", no: "No" }));
  s.say(undefined, "Outreach", "Automatic outreach stopped: test reason", "failed");
  await at("2026-12-08T16:00:00Z");
  const m = sent.at(-1);
  assert.match(m.subject, /7 approval baqi/);
  assert.match(m.text, /^Aapki approval chahiye\n- Sample post \(Post · kal 18:00 se pehle\)\n.*company\/approvals\?item=test%3Ai7\n/);
  assert.match(m.text, /- aur 2\n.*\/company\/approvals\n/);
  for (const x of ["Kaam mukammal: 1 (Sample task)", "Emails bheji gayin: 1", "Leads ke jawab aaye: 1", "Naye leads: 1", "Agents ke steps fail hue: 1", "Automatic outreach stopped: test reason", "Aapse sawal: Sample question?"]) assert.ok(m.text.includes(x), x);
  assert.ok(!/SECRET|PRIVATE/.test(m.text + m.html));
  if (process.env.REPORT_HTML) fs.writeFileSync(process.env.REPORT_HTML, m.html);
});

test("a part that can't be read says so; a failed email is retried and shown on the board", async () => {
  breaks = true;
  db.db.exec("ALTER TABLE company_leads RENAME TO gone");
  status = 500;
  const n = sent.length;
  await at("2026-12-09T16:00:00Z");
  await at("2026-12-09T16:05:00Z");
  await at("2026-12-09T16:15:00Z");
  assert.equal(sent.length, n + 2);
  assert.equal(s.events().filter((e) => e.actor === "Daily email" && e.kind === "failed").length, 1);
  status = 200;
  await at("2026-12-09T19:30:00Z"); // after midnight in Karachi: still today's email
  await at("2026-12-09T19:50:00Z");
  assert.equal(sent.length, n + 3);
  assert.match(sent.at(-1).text, /Kuch approvals: check nahi ho saka/);
  assert.match(sent.at(-1).text, /Emails: check nahi ho saka/);
});

test("the owner can change the time or switch it off", async () => {
  assert.throws(() => R.setReport({ reportTime: "9pm" }), /time/);
  R.setReport({ reportTime: "08:00" });
  const n = sent.length;
  await at("2026-12-11T03:01:00Z");
  assert.equal(sent.length, n + 1);
  R.setReport({ reportOn: false });
  await at("2026-12-12T03:01:00Z");
  assert.equal(sent.length, n + 1);
});
