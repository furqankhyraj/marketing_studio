// Outreach: import, who may be emailed, drafting, approval, sending and replies. Made-up test data; mail server and Claude are local stand-ins.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { startStandIn } from "./standin-api.ts";
import { mail, startMail } from "./mail-standin.ts";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-outreach-test-"));
process.env.ANTHROPIC_API_KEY = "test-key";
const api = await startStandIn();
process.env.ANTHROPIC_BASE_URL = api.url;
for (const k of ["CLAUDE_CODE_OAUTH_TOKEN", "RESEND_API_KEY", "SMTP_HOST", "MAIL_FROM"]) delete process.env[k];
const server = await startMail("owner@example.test", "test-password");
const db = await import("../src/db.ts");
const M = await import("../src/company/mailbox.ts");
const O = await import("../src/company/outreach.ts");
const U = await import("../src/company/uk-register.ts");
// a stand-in for the Companies House API: one active company, found by its number; no one else is on the register
U.register.key = () => "test-key";
U.register.get = async (url) => (url.endsWith("/company/00000000") ? { status: 200, json: { company_number: "00000000", company_name: "SAMPLE BEST EYES LIMITED", company_status: "active", type: "ltd", registered_office_address: { locality: "Testford" } } } : { status: 200, json: { items: [] } });
const { offeredNo } = await import("../src/company/mail-text.ts");
const { pendingApprovals } = await import("../src/approvals.ts");
const { registerCompanyRoutes } = await import("../src/company/routes.ts");
O.writer.prepare = undefined; // these tests cover the draft checks of the plain writer; every live draft goes through the one writer, tested in company-outreach-auto.test.ts
const express = (await import("express")).default;

let http: any;
let base = "";
before(async () => {
  const app = express();
  app.use(express.json());
  registerCompanyRoutes(app);
  app.use((e: any, _q: any, res: any, _n: any) => void res.status(e.status ?? 500).json({ error: e.message }));
  await new Promise<void>((r) => (http = app.listen(0, "127.0.0.1", () => r())));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api/company`;
});
after(() => {
  http.close();
  api.close();
  server.close();
  setTimeout(() => process.exit(), 200).unref();
});
const call = async (method: string, p: string, body?: unknown, dashboard = true) => {
  const r = await fetch(base + p, { method, headers: { "Content-Type": "application/json", ...(dashboard ? { "x-actor": "dashboard" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: (await r.json()) as any };
};
const of = (name: string) => O.lead(O.leads({ limit: 1000 }).leads.find((l) => l.name === name)!.id);
const approve = async (name: string) => call("POST", `/approvals/outreach/${of(name).id}/approve`, { contentHash: of(name).contentHash });
let clock = Date.now();
const tick = () => O.outreachTick((clock += 6 * 60_000));
const checkMail = () => M.mailTick((clock += 6 * 60_000));
const until = async (ok: () => boolean) => {
  for (let i = 0; !ok() && i < 100; i++) await new Promise((r) => setTimeout(r, 30));
  assert.ok(ok());
};
const CSV = `﻿Score,Country,Type,Name,City,Website,Email,Phone,Company (UK),What we found (automatic check),What we could offer,Status
3,US,dentist,Sample Dental,Testville,https://dental.example,hello@dental.example,,,No booking words on the home page,Online booking,Not contacted
5,UK,optical,"Sample ""Best"" Eyes, Ltd",Testford,eyes.example,info@eyes.example,,Company no. 00000000,,Website chat,Not contacted
4,UK,optical,Sole Sample,Testford,https://sole.example,me@sole.example,,,,Website chat,Not contacted
2,US,dentist,No Mail Dental,Testville,https://nomail.example,,,,,,Not contacted
1,France,optical,Sample Lunettes,Testville,https://fr.example,a@fr.example,,,,,
1,US,dentist,Dental Again,Testville,https://other.example,HELLO@dental.example,,,,,
1,US,dentist,Dental Third,Testville,http://www.dental.example/,x@dental.example,,,,,
1,US,dentist,Already Written,Testville,https://aw.example,a@aw.example,,,,,Contacted
1,US,dentist,Gone Dental,Testville,https://gone.example,a@gone.example,,,,,Opted out
1,UK,optical,Marked Sole,Testford,https://ms.example,a@ms.example,,Sole trader,,,
`;

test("import reads the columns, skips duplicates and keeps track of who was written to", async () => {
  assert.equal((await call("POST", "/outreach/import", { csv: CSV }, false)).status, 403);
  assert.match((await call("POST", "/outreach/import", { csv: "a,b\n1,2" })).body.error, /Name, Country and Email/);
  assert.deepEqual((await call("POST", "/outreach/import", { csv: CSV })).body, { added: 8, duplicates: 2, noEmail: 1, unreadable: 0 });
  assert.equal((await call("POST", "/outreach/import", { csv: CSV })).body.added, 0);
  const eyes = of('Sample "Best" Eyes, Ltd');
  assert.deepEqual([eyes.website, eyes.company], ["https://eyes.example", "Company no. 00000000"]);
  assert.deepEqual([of("Already Written").state, of("Gone Dental").state], ["sent", "out"]);
  // every UK lead is checked on the Companies House register: a company goes ahead, the others are skipped quietly
  assert.match(of('Sample "Best" Eyes, Ltd').blocked!, /Not confirmed yet as an active company on the UK register/);
  await U.ukTick();
  assert.deepEqual([of('Sample "Best" Eyes, Ltd').ukCheck?.ok, of('Sample "Best" Eyes, Ltd').company], [true, "SAMPLE BEST EYES LIMITED (Companies House no. 00000000)"]);
  for (const n of ["Sole Sample", "Marked Sole"]) assert.deepEqual([of(n).ukCheck?.ok, of(n).ukCheck?.why, of(n).skip], [false, U.NOT_COMPANY, undefined]);
});

test("search and filters", () => {
  const names = (q: object) => O.leads(q).leads.map((l) => l.name);
  assert.deepEqual(names({ q: "dental testville", country: "US", state: "new" }), ["Sample Dental", "No Mail Dental"]);
  assert.deepEqual(names({ email: "no" }), ["No Mail Dental"]);
  assert.deepEqual(names({ email: "can", state: "new" }).sort(), ["Marked Sole", 'Sample "Best" Eyes, Ltd', "Sample Dental", "Sample Lunettes", "Sole Sample"]); // the owner may send to other countries, and to UK businesses the register didn't confirm
  assert.deepEqual(names({ trade: "optical", email: "yes", country: "France" }), ["Sample Lunettes"]);
});

test("leads without an email or who asked not to be emailed can't get one; other countries and UK businesses the register didn't confirm wait for the owner", async () => {
  for (const [n, re] of [["No Mail Dental", /No email/], ["Gone Dental", /not to be emailed/]] as const) {
    assert.match(of(n).blocked!, re);
    assert.equal((await call("POST", "/outreach/draft", { ids: [of(n).id] })).status, 409);
  }
  assert.equal(of("Sample Lunettes").blocked, undefined);
  assert.match(O.blocked(of("Sample Lunettes"))!, /only sends to UK and US businesses on its own/); // never sent automatically
  // an email to another country shows the owner why Studio didn't send it
  await call("PATCH", `/outreach/${of("Sample Lunettes").id}`, { subject: "Hello", body: "Hi" });
  const item = (await call("GET", "/approvals")).body.find((x: any) => x.id === of("Sample Lunettes").id);
  assert.match(item.warning, /only sends to UK and US businesses on its own/);
  await call("POST", `/approvals/outreach/${of("Sample Lunettes").id}/reject`, {});
  assert.equal(of("Sample Lunettes").state, "new");
  // a UK business the register didn't confirm: never sent automatically, the owner reads it and sends it (UK Manual Review and Send)
  for (const n of ["Sole Sample", "Marked Sole"]) assert.ok(!of(n).blocked && /^For UK Manual Review and Send\. The UK company register doesn't show it/.test(O.blocked(of(n))!), n);
  await call("PATCH", `/outreach/${of("Sole Sample").id}`, { subject: "Hello", body: "Hi" });
  assert.match((await call("GET", "/approvals")).body.find((x: any) => x.id === of("Sole Sample").id).warning, /UK Manual Review and Send/);
  assert.equal(O.leads({}).ukManual.map((u) => u.name).join(), "Sole Sample");
  await call("POST", `/approvals/outreach/${of("Sole Sample").id}/reject`, {});
});

test("a draft uses only the lead's facts and waits for approval of its exact text", async () => {
  const before = api.requests.length;
  let n = 0;
  api.mail = () => (n++ ? { subject: "Online booking", email: "Hi Sample Dental team,\n\nYour home page doesn't seem to mention online booking. We can set it up.\n\nWould that help?" } : { subject: "Booking", email: "Hi, it costs $99." });
  assert.equal((await call("POST", "/outreach/draft", { ids: [of("Sample Dental").id] }, false)).status, 403);
  await call("POST", "/outreach/draft", { ids: [of("Sample Dental").id] });
  await until(() => of("Sample Dental").state === "drafted");
  assert.equal(api.requests.length, before + 2, "the made-up price was sent back");
  assert.deepEqual(api.requests.at(-1).tools.map((t: any) => t.name), ["save_work"]);
  assert.match((await approve("Sample Dental")).body.error, /mailbox/i);
  await M.saveMailSettings({ address: "owner@example.test", password: "test-password", name: "Sample Owner", imapHost: "127.0.0.1", imapPort: server.imapPort, smtpHost: "127.0.0.1", smtpPort: server.smtpPort, signature: "Sample Owner\nSample Co" });
  assert.match((await approve("Sample Dental")).body.error, /postal address/);
  assert.equal((await call("PUT", "/outreach/settings", { dailyLimit: 500 })).status, 400);
  await call("PUT", "/outreach/settings", { address: "1 Sample Street, Testville", dailyLimit: 1 });
  const l = of("Sample Dental");
  assert.match(l.text!, /^From: owner@example\.test\nTo: hello@dental\.example\nSubject: Online booking\n\n[\s\S]+Sample Co\n1 Sample Street, Testville\n\n[\s\S]+reply "no"/);
  assert.ok(offeredNo(l.text!), "the mailbox recognises a no to it");
  await call("PATCH", `/outreach/${l.id}`, { body: "Hi Sample Dental team,\n\nWould online booking help?" });
  assert.equal((await call("POST", `/approvals/outreach/${l.id}/approve`, { contentHash: l.contentHash })).status, 409, "an edit needs a new approval");
  assert.equal((await call("POST", `/approvals/outreach/${l.id}/approve`, { contentHash: of("Sample Dental").contentHash }, false)).status, 403);
  await tick();
  assert.equal(server.delivered.length, 0, "nothing goes out without approval");
  assert.ok((await pendingApprovals()).some((i) => i.source === "outreach" && i.id === l.id));
  await call("PATCH", `/outreach/${l.id}`, { subject: "Re: your booking" });
  assert.match((await approve("Sample Dental")).body.error, /look like a reply/);
  await call("PATCH", `/outreach/${l.id}`, { subject: "Online booking" });
  assert.equal((await approve("Sample Dental")).status, 200);
});

test("approved emails go out once, within the daily limit, and not if anything changed or they opted out", async () => {
  const eyes = 'Sample "Best" Eyes, Ltd';
  await call("PATCH", `/outreach/${of(eyes).id}`, { subject: "Website chat", body: "Hi,\n\nWould website chat help?" });
  assert.equal((await approve(eyes)).status, 200);
  db.setSetting("companyPaused", "true");
  await tick();
  assert.equal(server.delivered.length, 0, "paused");
  db.setSetting("companyPaused", "false");
  await Promise.all([tick(), tick()]);
  assert.deepEqual(server.delivered.map((d) => d.to), ["hello@dental.example"]);
  assert.match(server.delivered[0].raw.replace(/=\r\n/g, ""), /1 Sample Street, Testville[\s\S]+reply "no"/);
  assert.equal(server.sentBox.length, 1);
  assert.equal(of("Sample Dental").state, "sent");
  await tick();
  assert.equal(server.delivered.length, 1, "the daily limit is 1");
  O.saveOutreach({ dailyLimit: 20 });
  await O.outreachTick(Date.now());
  assert.equal(server.delivered.length, 1, "5 minutes apart");
  O.saveOutreach({ address: "2 Sample Street, Testville" });
  await tick();
  assert.deepEqual([of(eyes).state, /approve again/.test(of(eyes).warning!)], ["drafted", true]);
  await approve(eyes);
  M.barAddress("info@eyes.example", "Test");
  await tick();
  assert.equal(server.delivered.length, 1, "opted out after approval");
  M.unbar("info@eyes.example");
  await tick();
  assert.equal(of(eyes).state, "drafted", "taking them off the list needs a new approval too");
  assert.equal(server.delivered.length, 1);
});

test("a reply is matched to its lead; a no from a colleague stops both addresses; automatic replies don't count", async () => {
  const id = of("Sample Dental").messageId!;
  api.mail = () => ({ sort: "reply", why: "Asks", stop: "no", reply: "Hi,\n\nSure." });
  server.add(mail({ from: "Desk <hello@dental.example>", subject: "Away", text: "We're closed", head: `In-Reply-To: ${id}\nAuto-Submitted: auto-replied` }));
  server.add(mail({ from: "MAILER-DAEMON@example.test", subject: "Undelivered", text: "Couldn't deliver to hello@dental.example yet: mailbox full, we will try again later" }));
  await checkMail();
  assert.equal(of("Sample Dental").state, "sent"); // a soft bounce: a hard one bars the address (company-outreach-auto test)
  assert.match(of("Sample Dental").warning!, /came back/);
  server.add(mail({ from: "Pat <pat@dental.example>", subject: "Re: Online booking", text: "How does it work?", head: `In-Reply-To: ${id}` }));
  await checkMail();
  assert.deepEqual([of("Sample Dental").state, of("Sample Dental").reply!.text], ["replied", "How does it work?"]);
  assert.equal(M.mailView().mail.find((m) => m.from === "pat@dental.example")!.lead!.name, "Sample Dental");
  server.add(mail({ from: "Pat <pat@dental.example>", subject: "Re: Online booking 2", text: "No thanks", head: `In-Reply-To: ${id}` }));
  await checkMail();
  assert.equal(of("Sample Dental").state, "out");
  assert.ok(M.barred("pat@dental.example"));
});

test("an interrupted or refused send is never repeated by itself", async () => {
  const eyes = 'Sample "Best" Eyes, Ltd';
  await approve(eyes);
  const l = of(eyes);
  db.db.prepare("UPDATE company_leads SET state = 'sending', data = ? WHERE id = ?").run(JSON.stringify({ ...l, state: "sending" }), l.id);
  const n = server.delivered.length;
  O.recoverOutreach();
  await tick();
  assert.match(of(eyes).warning!, /Sent folder/);
  assert.equal(server.delivered.length, n);
  // a mailbox that can't send keeps the email approved, for later
  await approve(eyes);
  const c = JSON.parse(db.getSetting("companyMail")!);
  db.setSetting("companyMail", JSON.stringify({ ...c, smtpPort: 1 }));
  await tick();
  assert.equal(of(eyes).state, "approved");
  assert.match(O.leads({}).problem!, /couldn't send/);
  db.setSetting("companyMail", JSON.stringify(c));
  await tick();
  assert.equal(of(eyes).state, "sent");
});

test("drafts never count branches, claim anyone looked, or use another company's job page", async () => {
  const found = "3 branches on the map; Job page mentions front desk staff (check if still open); No booking words on the home page";
  const use = (jobs: string, website = "https://www.sample.example/shop") => O.usableFindings({ found, website, jobs });
  assert.equal(use("https://other.example/jobs"), "No booking words on the home page");
  assert.equal(use("https://notsample.example/jobs"), "No booking words on the home page");
  assert.equal(use(""), "No booking words on the home page");
  assert.match(use("https://sample.example/jobs"), /^Job page/);
  assert.match(use("https://careers.sample.example/"), /^Job page/);
  for (const t of ["You have four branches.", "Across your 3 busy shops", "Both of your stores", "One team for all twelve locations"]) assert.match(O.claimProblem(t, "Sample")!, /how many/, t);
  for (const t of ["I was looking at opticians in Testville.", "We recently visited your website.", "I noticed you have no booking.", "I couldn't see online booking.", "While browsing your site", "I've been looking at your site", "I came across Sample", "Your site caught my eye", "I had a look at your website"]) assert.match(O.claimProblem(t, "Sample")!, /looked/, t);
  for (const t of ["We can answer messages for all your branches while your team is off.", "We can look after your inbox.", "Your home page doesn't seem to mention booking. Would you like to see how it works?", "We can check orders and returns for you.", "Customers looking for glasses can book online before they visit your practice.", "We can answer people while browsing your site.", "Hi Two Shops team, would chat help?"]) assert.equal(O.claimProblem(t, "Two Shops"), undefined, t);

  // the rules reach the real drafting run: what's handed over, and what's sent back
  O.importLeads("Name,Country,Type,Website,Email,Job page,What we found (automatic check)\nSampel Group,US,optical,https://group.example,a@group.example,https://elsewhere.example/jobs,4 branches on the map; Job page mentions reception");
  const l = of("Sampel Group");
  assert.equal((await call("PATCH", `/outreach/${l.id}`, { name: " " })).status, 400);
  assert.equal((await call("PATCH", `/outreach/${l.id}`, { name: "Sample Group" })).body.name, "Sample Group");
  const from = api.requests.length;
  let n = 0;
  api.mail = () => ({ subject: "Customer messages", email: n++ ? "Hi Sample Group team,\n\nWe can answer messages for all your branches. Would that help?" : "Hi, you have four branches." });
  await call("POST", "/outreach/draft", { ids: [l.id] });
  await until(() => of("Sample Group").state === "drafted");
  assert.equal(api.requests.length, from + 2);
  const prompt = api.requests[from].messages[0].content[0].text;
  assert.match(prompt, /Name: Sample Group/);
  assert.doesNotMatch(prompt, /branches on the map|Job page/);
});

test("subject styles take turns, and replies are counted for each", async () => {
  O.importLeads(`Name,Country,Type,City,Email\n${[1, 2, 3, 4].map((i) => `Turn ${i},US,dentist,Testville,t${i}@turn.example`).join("\n")}\nTurn 5,US,,,t5@turn.example`);
  const draft = async (n: string) => {
    await call("POST", "/outreach/draft", { ids: [of(n).id] });
    await until(() => of(n).state === "drafted");
    return of(n).hook;
  };
  const before = O.leads({}).hooks.length;
  const got = [];
  api.mail = () => ({ subject: "Online booking for dentists?", email: "Hi,\n\nWould online booking help your patients?" });
  for (const i of [1, 2, 3, 4]) got.push(await draft(`Turn ${i}`));
  assert.equal(new Set(got).size, before, "each style once");
  assert.match(JSON.stringify(api.requests.at(-1).messages), /Subject style: /);
  assert.notEqual(await draft("Turn 5"), "local", "no city or trade");

  const l = of("Turn 1");
  await call("PATCH", `/outreach/${l.id}`, { subject: l.subject, body: "Hi,\n\nWould it help?" });
  assert.equal(of("Turn 1").hook, l.hook, "the subject is the same");
  await call("PATCH", `/outreach/${of("Turn 2").id}`, { subject: "My own subject" });
  assert.equal(of("Turn 2").hook, undefined);
  const was = O.leads({}).hooks.find((h) => h.hook === l.hook)!;
  await approve("Turn 1");
  await tick();
  assert.equal(of("Turn 1").state, "sent");
  server.add(mail({ from: "t1@turn.example", subject: "Re: booking", text: "Yes, tell me more" }));
  await checkMail();
  assert.deepEqual(O.leads({}).hooks.find((h) => h.hook === l.hook), { ...was, sent: was.sent + 1, replied: was.replied + 1 });
  M.barAddress("t1@turn.example", "Test");
  assert.equal(O.leads({}).hooks.find((h) => h.hook === l.hook)!.replied, was.replied, "opted out");

  for (const s of ["Last chance for booking", "Your appointment on Monday", "Booking enquiry", "Booking question for Sample", "Book now!", "x".repeat(51), " "]) assert.ok(O.hookProblem(s), s);
  for (const s of ["Online booking for Sample Dental?", "When a patient wants to book online", "Online booking for dentists in Testville"]) assert.equal(O.hookProblem(s), undefined, s);
});
