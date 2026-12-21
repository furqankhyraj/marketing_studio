// Automatic outreach: who is next, the fact check, sending, stopping and finding leads. Made-up test data; websites, mail server and Claude are local stand-ins.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { startStandIn } from "./standin-api.ts";
import { mail, startMail } from "./mail-standin.ts";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-auto-test-"));
const api = await startStandIn();
process.env.ANTHROPIC_BASE_URL = api.url;
for (const k of ["ANTHROPIC_API_KEY", "RESEND_API_KEY", "SMTP_HOST", "MAIL_FROM"]) delete process.env[k];
// Agents run in Claude Code, as on the live server. This stand-in asks the API above and hands the answer in through the run's real tool server.
process.env.CLAUDE_CODE_OAUTH_TOKEN = "test-token";
process.env.CLAUDE_CLI = path.join(process.env.DATA_DIR, "cli.mjs");
fs.writeFileSync(
  process.env.CLAUDE_CLI,
  `#!${process.execPath}
const a = process.argv, arg = (k) => a[a.indexOf(k) + 1];
let raw = ""; for await (const d of process.stdin) raw += d;
const url = JSON.parse(arg("--mcp-config")).mcpServers.studio.url;
const post = (u, b) => fetch(u, { method: "POST", body: JSON.stringify(b) });
const rpc = async (method, params) => (await (await post(url, { jsonrpc: "2.0", id: 1, method, params })).json()).result;
const { tools } = await rpc("tools/list");
const sse = await (await post(process.env.ANTHROPIC_BASE_URL, { system: arg("--system-prompt"), messages: [JSON.parse(raw).message], tools })).text();
await rpc("tools/call", { name: "save_work", arguments: JSON.parse(JSON.parse(/^data: (.*input_json_delta.*)$/m.exec(sse)[1]).delta.partial_json) });
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "ok", total_cost_usd: 0.01, usage: {} }));
`,
  { mode: 0o755 },
);
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-02T15:30:00Z") }); // a Wednesday: 15:30 in London, 10:30 in New York
const server = await startMail("owner@example.test", "test-password");
const db = await import("../src/db.ts");
const M = await import("../src/company/mailbox.ts");
const O = await import("../src/company/outreach.ts");
const A = await import("../src/company/outreach-auto.ts");
const noMail = new Set<string>(); // made-up domains that take no email
A.mailDns.takes = async (d) => (noMail.has(d) ? "no" : "yes"); // no DNS in tests
const S = await import("../src/company/lead-site.ts");
const { noSignals: noSig } = await import("../src/company/outreach-match.ts");
const W = await import("../src/company/outreach-write.ts");
W.rules.oneOpening = false;
W.rules.style = "ask"; // the A/B test's style B has its own test
W.rules.followUps = false; // its own test switches follow-ups on
// the stand-in writes the same opening every time; its own test switches the rule on
const P = await import("../src/company/lead-source.ts");
const { net } = await import("../src/web/read.ts");
const { events } = await import("../src/company/store.ts");
const S2 = await import("../src/company/store.ts");
const { pendingApprovals } = await import("../src/approvals.ts");
after(() => {
  api.close();
  server.close();
  setTimeout(() => process.exit(), 200).unref();
});

// ----- made-up websites -----
const FILL = "This is a made-up website for a test. ".repeat(12);
const sites: Record<string, string | number> = {};
const visited: string[] = [];
net.gapMs = 0;
net.get = async (url, o) => {
  const u = new URL(url);
  if (u.pathname !== "/robots.txt") await o?.onHop?.(u);
  const key = u.pathname === "/" ? u.host : u.host + u.pathname;
  if (u.pathname !== "/robots.txt") visited.push(key);
  const page = sites[key] ?? 404;
  return { url, type: "text/html", status: typeof page === "number" ? page : 200, body: typeof page === "number" ? "" : page };
};
const page = (name: string, more = "") => `<html><head><meta name="viewport" content="width=device-width"><meta name="description" content="Test data"></head><body><h1>${name}</h1><p>We offer children’s eye tests every Saturday.</p><p>${FILL}</p><footer>${more}</footer></body></html>`;

/** A page with business details for Google, a blog and online booking: only social media is missing, so social is the offer. */
const onlySocial = (name: string) => page(name, `<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness"}</script><a href="/blog">Blog</a> <a href="https://calendly.com/test-data">Book</a>`);
const add = (x: object) => {
  const l = { id: `t${O.all().length}`, state: "new" as const, at: new Date().toISOString(), score: 1, country: "US", region: "OH", trade: "optical", city: "Testville", phone: "", company: "", found: "", offer: "Website chat", jobs: "", name: "", website: "", email: "", ...x } as any;
  if (l.country === "UK" && l.company && !("ukCheck" in x)) l.ukCheck = { at: l.at, ok: true }; // confirmed on the register (its own test below)
  O.put(l);
  O.saveOutreach({ autoTrades: ["optical"] });
  return l.id;
};
const lead = (name: string, x: object = {}) => {
  const d = `${name.split(" ")[0].toLowerCase()}.example`;
  sites[d] ??= page(name);
  return add({ name, website: `https://${d}`, email: `info@${d}`, ...x });
};
/** A little later: the mailbox is checked again, then the next one may go. */
const go = async (minutes = 6) => {
  mock.timers.tick(minutes * 60_000);
  await M.mailTick();
  await O.outreachTick();
  await A.autoNext();
};
const GOOD = { fact: "Your children's eye tests run every Saturday.", quote: "We offer children's eye tests every Saturday.", ask: "Do most parents book those online or by phone?", subject: "Chat for parents" };
const write = (x: object = {}) => (api.mail = (p) => (/^You draft|Draft the first email/m.test(p) ? { subject: "Test data: a question", email: "Hi Sample team,\n\nTest data: would a website chat help?" } : { ...GOOD, ...x }));
const facts = (change: object = {}, n = 0) =>
  (api.facts = (p) => ({ sentences: [...p.matchAll(/^(\d+)\. (.*)$/gm)].map((m) => ({ n: Number(m[1]), aboutThem: /^Your/.test(m[2]) ? "yes" : "no", quote: /^Your/.test(m[2]) ? "We offer children's eye tests every Saturday." : "", offer: /^We can/.test(m[2]) ? "yes" : "no", offered: "yes", haveIt: "no", ...(Number(m[1]) === n ? change : {}) })) }));
const on = (x: object = {}) => O.saveOutreach({ auto: true, ...x });
db.setSetting("timezone", "Asia/Karachi");
db.setSetting("limit:finder.refillBelow", "0"); // the Finder stops at the day's numbers; its own test refills
db.setSetting("limit:outreach.writeAtOnce", "1"); // one at a time, so each test sees the emails in order; its own test writes several // the owner's: the same on every machine, the fixer's container too
write();
facts();

test("it's off until the owner switches it on, and needs a mailbox and an address", async () => {
  assert.equal(O.outreachSettings().auto, false);
  assert.throws(() => on(), /Connect your mailbox/);
  await M.saveMailSettings({ address: "owner@example.test", name: "Test Owner", password: "test-password", imapHost: "127.0.0.1", imapPort: server.imapPort, smtpHost: "127.0.0.1", smtpPort: server.smtpPort, signature: "Test Owner" });
  assert.throws(() => on(), /postal address/);
  O.saveOutreach({ address: "1 Test Street, Testford" });
  lead("Alpha Eyes");
  O.saveOutreach({ autoWrite: false });
  await go();
  assert.equal(server.delivered.length, 0);
  assert.equal(api.requests.length, 0); // writing and sending both off: nothing is written
  O.saveOutreach({ autoWrite: true });
  await go();
  assert.equal(server.delivered.length, 0); // writing on, sending off: written and checked, and it waits
  assert.ok(O.get("t0").readyAt, JSON.stringify(O.get("t0")) + JSON.stringify(A.queue()));
  assert.equal(O.get("t0").sendAt, undefined);
});

test("a checked email goes out by itself; drafts that were waiting still need the owner", async () => {
  const old = lead("Waiting Eyes", { state: "drafted", subject: "Test data", body: "Test data" });
  on();
  await go();
  assert.equal(server.delivered.length, 1);
  assert.equal(server.delivered[0].to, "info@alpha.example");
  const l = O.get("t0");
  assert.deepEqual([l.state, l.auto, l.triedAt!.slice(0, 10)], ["sent", true, "2026-12-02"]);
  assert.match(l.sentText!, /1 Test Street/);
  assert.equal(O.get(old).state, "drafted");
  assert.ok((await pendingApprovals()).some((a) => a.id === old));
  const check = api.requests.at(-1);
  assert.match(check.system, /did not write it/);
  assert.deepEqual(check.tools.map((t: any) => t.name), ["save_work"]);
  await go(); // the one email this business gets
  assert.equal(server.delivered.length, 1);
});

test("an email that fails a check goes to Rewriting, never to the owner: written again on its own with the owner's instructions, then dropped after its tries", async () => {
  const sent = server.delivered.length;
  const fixing = async (name: string, why: RegExp, x: object = {}) => {
    const id = lead(name, x);
    await go();
    const l = O.get(id);
    assert.deepEqual([l.state, l.stage, l.heldAt, l.readyAt], ["new", "fixing", undefined, undefined], `${name}: ${JSON.stringify(l)}`);
    assert.match(l.fix!.why, why);
    assert.equal(l.fix!.tries, 0);
    assert.ok(!(await pendingApprovals()).some((a) => a.id === id)); // nothing waits for the owner (owner, 15 Dec 2026)
    O.change(id, { skip: "Test data", fix: undefined }); // out of the way of the next one
    return id;
  };
  facts({ quote: "We open on Sundays too" }, 1);
  await fixing("Bravo Eyes", /isn't on their website/);
  facts({ aboutThem: "no", quote: "" }, 1); // the checker may not wave through a sentence that starts with "Your"
  await fixing("Charlie Eyes", /isn't on their website/);
  facts({ offer: "yes" }, 2); // the checker called a plain question about how they work now an offer: it isn't, so it is booked (20 Dec 2026)
  const delta = lead("Delta Eyes");
  await go();
  assert.ok(O.get(delta).readyAt || O.get(delta).state === "sent", JSON.stringify(O.get(delta)));
  O.change(delta, { skip: "Test data" });
  facts({ aboutThem: "yes", quote: "" }, 2); // a question states nothing, so it needs no passage on their website (61 good emails held on 15 Dec 2026)
  const echo = lead("Echo Eyes");
  await go();
  assert.ok(O.get(echo).readyAt || O.get(echo).state === "sent", JSON.stringify(O.get(echo)));
  O.change(echo, { skip: "Test data" });
  // written again on its own, with the owner's instructions and another opening, then booked like any other
  facts({ quote: "We open on Sundays too" }, 1);
  const re = lead("Rewrite Eyes");
  await go();
  assert.equal(O.get(re).stage, "fixing");
  O.saveOutreach({ fixNote: "Test data: open with the Saturday eye tests" });
  facts();
  write({ fact: "Saw you run children's eye tests on Saturdays." });
  const n = api.requests.length;
  await go(4); // not yet: a few minutes after the last try
  assert.equal(O.get(re).stage, "fixing");
  await go();
  const prompts = JSON.stringify(api.requests.slice(n));
  assert.match(prompts, /Test data: open with the Saturday eye tests/);
  assert.match(prompts, /Your last version was refused/);
  assert.ok(O.get(re).readyAt || O.get(re).state === "sent", JSON.stringify(O.get(re)));
  assert.equal(O.get(re).fix, undefined);
  O.change(re, { skip: "Test data" });
  write();
  // still failing after its tries (Settings → Limits, 2 by default): dropped, and the next lead gets its turn
  facts({ quote: "We open on Sundays too" }, 1);
  const stuck = lead("Stuck Eyes");
  for (let i = 0; i < 3; i++) await go();
  assert.equal(O.get(stuck).stage, "dropped", JSON.stringify(O.get(stuck)));
  assert.match(O.get(stuck).skip!, /wrote its email again 2 times and it still didn't pass/);
  facts();
  write({ quote: "We open on Sundays too" }); // the writer may not make up its proof
  const m = api.requests.length;
  const id = lead("Busy Eyes");
  await go();
  assert.match(O.get(id).warning!, /isn't on their website word for word/);
  assert.equal(api.requests.length, m + 1); // refused before the fact check
  O.change(id, { skip: "Test data", tries: 0 });
  mock.timers.tick(11 * 60_000);
  write();
  // a website that can't be read, or that isn't theirs, or says no sales emails: never written, and never held (master, 8 Dec 2026)
  const skipped = async (name: string, why: RegExp) => {
    const id = lead(name);
    await go();
    const l = O.get(id);
    assert.deepEqual([l.state, l.body], ["new", undefined], `${name}: ${JSON.stringify(l)}`);
    assert.match(l.skip ?? "", why);
  };
  sites["foxtrot.example"] = 403;
  await skipped("Foxtrot Eyes", /couldn't be read: the site blocked Studio/);
  sites["golf.example"] = page("Golf Eyes");
  sites["golf.example/robots.txt"] = "User-agent: *\nDisallow: /";
  await skipped("Golf Eyes", /couldn't be read: the site blocked Studio/);
  assert.ok(!visited.includes("golf.example"));
  sites["hotel.example"] = page("Another Shop");
  await skipped("Hotel Eyes", /doesn't mention/);
  assert.ok(server.delivered.length >= sent);
});

test("UK businesses are only written to once the register confirms them; office hours are the lead's own", async () => {
  const n = server.delivered.length;
  sites["india.example"] = page("India Eyes");
  const india = lead("India Eyes", { country: "UK", region: undefined, company: "India Eyes Ltd", ukCheck: undefined }); // not checked yet
  mock.timers.setTime(Date.parse("2026-12-03T08:40:00Z"));
  await go(); // 8:46 in London
  assert.equal([O.get(india).autoAt, O.get(india).readyAt].join(), ","); // nothing is written before the register confirms it
  assert.equal(server.delivered.length, n);
  await go(20);
  sites["juliet.example"] = page("Juliet Eyes", "Juliet Eyes Limited. Registered in England no. 00000000");
  const juliet = lead("Juliet Eyes", { country: "UK", region: undefined, company: "Juliet Eyes Ltd" });
  const kilo = lead("Kilo Eyes"); // 4 in the morning in Ohio
  await go();
  await go();
  assert.equal(O.get(juliet).state, "sent");
  assert.equal(O.get(kilo).state, "new"); // written for 9:00 in Ohio, not sent before
  assert.ok(Date.parse(O.get(kilo).sendAt!) >= Date.parse("2026-12-03T14:00:00Z"));
  assert.equal(server.delivered.length, n + 1);
  mock.timers.setTime(Date.parse("2026-12-05T15:00:00Z")); // Saturday
  await go();
  assert.equal(O.get(kilo).state, "new");
  mock.timers.setTime(Date.parse("2026-12-07T15:00:00Z"));
  await go();
  assert.equal(O.get(kilo).state, "sent");
});

test("never twice to one business, nor to anyone written to before or who opted out", async () => {
  const n = server.delivered.length;
  const branch = add({ name: "Alpha North", website: "https://north.alpha.example", email: "north@alpha.example" });
  const same = add({ name: "Kilo Eyes LLC", website: "https://kilo-two.example", email: "info@kilo-two.example" });
  M.barAddress("someone@lima.example", "Test data");
  const lima = lead("Lima Eyes");
  await go();
  for (const id of [branch, same, lima]) assert.equal(O.get(id).autoAt, undefined);
  server.sentBox.push("From: owner@example.test\r\nTo: Sample <reception@mike.example>\r\nSubject: Test\r\n\r\nTest");
  const mike = lead("Mike Eyes");
  await go();
  assert.match(O.get(mike).skip!, /in your mailbox already/);
  sites["november.example"] = page("November Eyes", "No unsolicited sales emails please.");
  const november = lead("November Eyes");
  await go();
  assert.deepEqual([O.get(november).state, O.get(november).heldAt, O.get(november).skip], ["new", undefined, "Their website says no sales emails"]); // left alone, not held (owner, 15 Dec 2026)
  assert.equal(server.delivered.length, n);
});

test("about 2 a minute at most, at most the chosen number a day, and one click stops it", async () => {
  mock.timers.setTime(Date.parse("2026-12-08T15:00:00Z"));
  on({ autoLimit: 2 });
  const n = server.delivered.length;
  for (const x of ["Oscar Eyes", "Papa Eyes", "Quebec Eyes"]) lead(x);
  await go();
  await go(3);
  await go(3);
  await go();
  assert.equal(server.delivered.length, n + 2); // the day's number, no more
  const times = O.all().filter((l) => ["Oscar Eyes", "Papa Eyes"].includes(l.name) && l.triedAt).map((l) => Date.parse(l.triedAt!));
  assert.ok(Math.abs(times[0] - times[1]) >= 25_000); // at least 25 seconds apart
  // an email booked for later moves up when an earlier time is free (here: its booked time was far off)
  const q1 = O.all("new").find((l) => l.name === "Quebec Eyes")!;
  if (q1.sendAt) {
    const late = new Date(Date.parse(q1.sendAt) + 3600_000).toISOString();
    O.change(q1.id, { sendAt: late });
    await A.autoSend();
    assert.ok(O.get(q1.id).sendAt! < late);
  }
  // the third is written ahead for the next day, with its own time in their office hours
  const quebec = O.all("new").find((l) => l.name === "Quebec Eyes")!;
  assert.ok(quebec.readyAt && quebec.sendAt);
  assert.notEqual(A.queue().day, quebec.forDay);
  O.saveOutreach({ auto: false }); // one click stops it: a ready email doesn't go out
  mock.timers.setTime(Date.parse(quebec.sendAt!) + 60_000);
  await go();
  assert.equal(server.delivered.length, n + 2);
  assert.equal(O.get(quebec.id).state, "new");
  // switched off while an email is being checked: it isn't kept
  mock.timers.setTime(Date.parse("2026-12-09T15:00:00Z"));
  on({ autoLimit: 2 });
  O.change(quebec.id, { readyAt: undefined, sendAt: undefined, forDay: undefined, autoAt: undefined });
  api.facts = ((old) => (p: string) => (O.saveOutreach({ auto: false, autoWrite: false }), old!(p)))(api.facts);
  await go();
  facts();
  O.saveOutreach({ autoWrite: true });
  assert.equal(server.delivered.length, n + 2);
  assert.equal(O.get(quebec.id).readyAt, undefined);
  assert.equal(O.all("new").filter((l) => l.name === "Quebec Eyes").length, 1);
  await go();
  assert.equal(server.delivered.length, n + 2);
  assert.equal(O.saveOutreach({ autoLimit: 50 }).autoLimit, 20); // never above the limit for all emails
});

test("bounces and complaints bar the address and tell the owner without stopping it, and a no opts the lead out at once", async () => {
  const arrives = async (x: Parameters<typeof mail>[0]) => {
    server.add(mail(x));
    mock.timers.tick(6 * 60_000);
    await M.mailTick();
  };
  const bounce = (to: string) => arrives({ from: "mailer-daemon@example.test", subject: `Undelivered ${to}`, text: `550 no such user: ${to}` });
  on();
  await bounce("info@alpha.example");
  await bounce("info@juliet.example");
  assert.equal(O.outreachSettings().auto, true);
  await arrives({ from: "mailer-daemon@example.test", subject: "Delayed", text: "452 4.2.2 mailbox full: info@papa.example" }); // soft: doesn't count
  await bounce("info@kilo.example");
  assert.equal(M.barred("info@kilo.example"), true); // a hard bounce: never written to again
  assert.equal(M.barred("info@papa.example"), false); // a soft one may still arrive
  // hard bounces don't stop sending (owner, 7 Dec 2026): each address is barred, and the daily email counts them
  for (let i = 0; i < 20; i++) O.put({ ...O.get(add({ name: `Test Sent ${i}`, email: `sent${i}@sample.example` })), state: "sent", triedAt: new Date().toISOString(), sentAt: new Date().toISOString(), messageId: `<test-${i}@example.test>` });
  await bounce("sent0@sample.example");
  assert.deepEqual([O.outreachSettings().auto, O.outreachSettings().stopped], [true, undefined]);
  assert.ok(M.barred("sent0@sample.example"));
  const back = events().find((e) => /^The email to Test Sent 0 came back, so that address won't be emailed again/.test(e.text));
  assert.match(back?.link ?? "", /^\/company\/outreach\?lead=/); // the owner can open the lead it was about (8 Dec 2026)
  // a Google Group bounce quotes our own headers, and "X-AntiAbuse: … abuse report" is in every one we send: not a spam report (8 Dec 2026)
  const warned = () => events().filter((e) => /^Spam warning/.test(e.text)).length;
  const before = warned();
  await arrives({ from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", text: "We're writing to let you know that the group you tried to contact (sent1) may not exist.\n\n----- Original message -----\n> X-AntiAbuse: This header was added to track abuse, please include it with any abuse report\n> X-AntiAbuse: Primary Hostname - test.example\n> To: sent1@sample.example\n> Subject: Chat for parents" });
  assert.equal(warned(), before);
  await arrives({ from: "info@lima.example", subject: "Fwd: your message", text: "FYI\n> X-AntiAbuse: please include it with any abuse report" }); // the same header quoted in an ordinary email
  assert.equal(warned(), before);
  await arrives({ from: "info@oscar.example", subject: "Re: Chat for parents", text: "This is spam. Remove us from your list." });
  assert.deepEqual([O.outreachSettings().auto, O.outreachSettings().stopped], [true, undefined]); // the owner hears; sending goes on (owner, 7 Dec 2026)
  assert.ok(events().some((e) => /^Spam warning: Oscar Eyes replied that your email is spam/.test(e.text)));
  assert.ok(M.barred("info@oscar.example"));
  api.mail = undefined;
  await arrives({ from: "info@papa.example", subject: "Re: Chat for parents", text: "Sounds good. What does it cost?" });
  write();
  assert.equal(O.outreachSettings().auto, true);
  const v = O.leads({});
  assert.deepEqual(v.replies.map((r) => r.name), ["Papa Eyes"]);
  assert.equal(v.days.reduce((n, d) => n + d.replies, 0), 2);
  assert.ok(v.days.some((d) => d.sent));
});

test("research completes known leads and adds similar businesses from open data, only with what their own site says, with sending switched off too", async () => {
  mock.timers.setTime(Date.parse("2026-12-10T15:00:00Z"));
  O.saveOutreach({ auto: false });
  const old = add({ name: "Romeo Eyes", country: "UK", website: "https://romeo.example" });
  sites["romeo.example"] = page("Romeo Eyes", `<a href="/contact">Contact</a> Website by Other Studio Ltd`);
  sites["romeo.example/contact"] = page("Romeo Eyes", `<a href="mailto:hello@romeo.example">Write to us</a> jane.sample@romeo.example. Company number 00000001`);
  const row = (name: string, x: object = {}) => ({ names: { primary: name }, taxonomy: { primary: "optometry" }, websites: [`http://${name.split(" ")[0].toLowerCase()}.example`], addresses: [{ country: "US", region: "US-NY", locality: "Testville" }], operating_status: "open", sources: [{ dataset: "meta", license: "CDLA-Permissive-2.0" }], confidence: 0.9, ...x });
  const site = (d: string, name: string, more = `info@${d}`) => (sites[d] = page(name, more));
  site("sierra.example", "Sierra Eyes");
  site("tango.example", "Tango Eyes", "jane.sample@tango.example"); // only a person's address
  site("alpha.example", "Alpha Eyes");
  site("kestrel.example", "Kestrel Eyes");
  const rows = [row("Kestrel Eyes", { addresses: [{ country: "GB", locality: "Testtown" }] }), row("Sierra Eyes"), row("Tango Eyes"), row("Alpha Eyes"), row("Uniform Eyes", { sources: [{ dataset: "Foursquare", license: "Apache-2.0" }] }), row("Victor Eyes", { operating_status: "permanently_closed" }), row("Whiskey Eyes", { brand: { names: { primary: "Big Chain" } } }), row("Xray Food", { taxonomy: { primary: "restaurant" } })];
  P.places.read = async (country, trades) => rows.map((r) => P.toPlace(r, country, trades)).filter((p) => !!p);
  await A.research();
  assert.deepEqual([O.get(old).email, O.get(old).company], ["hello@romeo.example", "Company no. 00000001 (on their website)"]);
  const found = O.all().filter((l) => l.source === "research");
  assert.deepEqual(found.map((l) => [l.name, l.email, l.country, l.offer]).sort(), [["Kestrel Eyes", "info@kestrel.example", "UK", "Website chat"], ["Sierra Eyes", "info@sierra.example", "US", "Website chat"]]);
  const golf = found.find((l) => l.name === "Kestrel Eyes")!;
  assert.equal(golf.ukCheck, undefined); // a UK business waits for the register check before anything is written
  assert.equal(O.usable.is(golf), false);
  assert.equal(O.leads({}).days[0].found, 2);
  assert.deepEqual([O.leads({}).leadsToday.found, O.leads({}).leadsToday.target], [2, 1000]);
  // every business read is kept, lead or not, with what its website showed and why it isn't a lead (owner, 8 Dec 2026)
  const kept = (name: string) => db.db.prepare("SELECT * FROM company_businesses WHERE name = ?").get(name) as any;
  assert.equal(kept("Sierra Eyes").lead_id, found.find((l) => l.name === "Sierra Eyes")!.id);
  assert.equal(kept("Sierra Eyes").why, null);
  assert.deepEqual([kept("Tango Eyes").why, kept("Tango Eyes").country, kept("Tango Eyes").category, kept("Tango Eyes").city], ["No email on their own website", "US", "optometry", "Testville"]);
  assert.ok(JSON.parse(kept("Tango Eyes").signals).pages >= 1);
  assert.equal(kept("Uniform Eyes"), undefined); // never read: its data may not be used
  const n = visited.length;
  await A.research(); // nothing new to read: it rests for an hour
  assert.equal(visited.length, n);
  db.setSetting("companyPaused", "true");
  mock.timers.setTime(Date.parse("2026-12-11T15:00:00Z"));
  await A.research(); // paused agents: nothing
  assert.equal(visited.length, n);
  db.setSetting("companyPaused", "false");
  // a website read before anything was kept about it is read once more; one already kept is not
  site("marmoset.example", "Marmoset Eyes", "jane.sample@marmoset.example");
  db.db.prepare("INSERT INTO company_lead_seen (domain, at) VALUES ('marmoset.example', ?)").run(new Date().toISOString()); // read before anything was kept
  rows.push(row("Marmoset Eyes"));
  db.setSetting("companyLeadDay", "null");
  const m = visited.length;
  await A.research();
  assert.ok(visited.slice(m).some((u) => u.includes("marmoset.example")));
  assert.ok(!visited.slice(m).some((u) => u.includes("tango.example")));
  assert.equal(kept("Marmoset Eyes").why, "No email on their own website");
  // the read marks go after 90 days; what was kept about each business stays
  db.db.prepare("INSERT OR REPLACE INTO company_lead_seen (domain, at) VALUES ('old.example', '2026-01-01T00:00:00Z')").run();
  db.setSetting("outreachSeenCleaned", "");
  A.forgetOldSeen();
  assert.equal(db.db.prepare("SELECT 1 FROM company_lead_seen WHERE domain = 'old.example'").get(), undefined);
  assert.ok(db.db.prepare("SELECT 1 FROM company_lead_seen WHERE domain = 'tango.example'").get());
  assert.ok(kept("Tango Eyes"));
});

test("an error shows on the lead at once, the owner hears about several in a row, and a restart lets them be tried again", async () => {
  mock.timers.setTime(Date.parse("2026-12-14T15:00:00Z"));
  on({ autoLimit: 10 });
  const n = server.delivered.length;
  const alerts = () => events().filter((a) => /keep failing/.test(a.text));
  api.facts = () => ({ sentences: "Test data" });
  for (const x of ["Zulu Eyes", "Yonder Eyes", "Xenon Eyes"]) lead(x);
  const failing = () => O.all("new").filter((l) => l.tries);
  await go(11);
  assert.match(failing()[0].warning!, /Couldn't write or check the email\. .*must be a list/);
  await go(11);
  assert.equal(alerts().length, 0);
  await go(11);
  await go(11);
  assert.equal(alerts().length, 1);
  assert.equal(server.delivered.length, n);
  O.recoverOutreach();
  assert.equal(failing().length, 0);
  facts();
  mock.timers.setTime(Date.parse("2026-12-15T16:00:00Z"));
  await go();
  assert.equal(server.delivered.length, n + 1);
  assert.equal(O.get(O.all("sent").find((l) => l.autoAt!.startsWith("2026-12-15"))!.id).warning, undefined);
  O.saveOutreach({ auto: false });
});

test("research completes known leads and looks for new ones through the day until the day's number is found, then stops", async () => {
  mock.timers.setTime(Date.parse("2026-12-16T15:00:00Z"));
  on({ autoLimit: 5 });
  await M.mailTick();
  O.saveOutreach({ leadTarget: 3 });
  for (let i = 0; i < 20; i++) lead(`Gap${i} Eyes`, { email: "" });
  sites["gap0.example"] = page("Gap0 Eyes", "info@gap0.example");
  const gaps = () => O.all().filter((l) => l.name.startsWith("Gap"));
  let k = 0;
  const row = () => { const name = `Echo${k++} Eyes`; sites[`${name.split(" ")[0].toLowerCase()}.example`] = page(name, `info@${name.split(" ")[0].toLowerCase()}.example`); return { names: { primary: name }, taxonomy: { primary: "optometry" }, websites: [`https://${name.split(" ")[0].toLowerCase()}.example`], addresses: [{ country: "US", region: "US-OH", locality: "Testville" }], operating_status: "open", sources: [{ dataset: "meta", license: "CDLA-Permissive-2.0" }], confidence: 0.9 }; };
  P.places.read = async (country, trades) => [row(), row()].map((r) => P.toPlace(r, country, trades)).filter((p) => !!p);
  await A.research();
  assert.equal(gaps().find((l) => l.name === "Gap0 Eyes")!.email, "info@gap0.example");
  assert.equal(gaps().filter((l) => l.readAt).length, 20);
  assert.equal(O.leads({}).leadsToday.found, 3); // the target, no more
  const n = visited.length;
  await A.research(); // the day's number is reached
  assert.equal(visited.length, n);
  // the next day, the owner hears how the day before went
  O.saveOutreach({ leadTarget: 1000 });
  mock.timers.setTime(Date.parse("2026-12-17T15:00:00Z"));
  P.places.read = async () => [];
  await A.research();
  assert.ok(events().some((e) => /^On 16 Dec Studio found 3 of the 1,000 new leads/.test(e.text)));
  assert.match(A.shortBy({ day: "2026-12-16", visits: 25000, found: 500, filled: 0 }, 1000), /stopped at its limit of 25,000 websites a day, so the limit is the cause: reaching 1,000 at that pace would need about 50,000 websites a day\./);
});

test("the first email is two lines, a fact and an easy question, with no pitch; a refused subject is replaced by a plain one", async () => {
  mock.timers.setTime(Date.parse("2026-12-18T15:00:00Z"));
  on({ autoLimit: 20 });
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  const sent = async (name: string) => {
    const id = lead(name, { offer: "Online booking; Website chat" });
    await go();
    assert.equal(O.get(id).state, "sent", O.get(id).warning);
    return O.get(id);
  };
  const good = await sent("Amber Eyes");
  assert.equal(good.subject, "Chat for parents");
  assert.match(good.body!, /^Hi Amber Eyes team,\n\nYour children's eye tests run every Saturday\.\n\nDo most parents book those online or by phone\?$/);
  assert.match(good.proof!, /every Saturday/);
  facts({ aboutThem: "yes", quote: "" }, 3); // the subject says something their website doesn't: a plain one instead
  assert.equal((await sent("Beryl Eyes")).subject, "A question");
  facts();
  write({ subject: "URGENT: your booking" });
  assert.equal((await sent("Denim Eyes")).subject, "A question");
  // a question that pitches, assumes a problem or asks for a call is never used: the writer must try again
  for (const [ask, why] of [["Shall I show you how online booking would look?", /no pitch/], ["Do parents struggle to book on weekends?", /Ask, don't assume/], ["Could we hop on a quick call this week?", /call or a meeting/]] as const) {
    let n = 0;
    api.mail = (p) => ({ ...GOOD, ask: n++ ? GOOD.ask : ask });
    const id = lead(`${ask.split(" ")[1]}x Eyes`, { offer: "Online booking; Website chat" });
    await go();
    assert.match(O.get(id).warning!, why);
    O.change(id, { autoAt: undefined }); // as on the next day
    await go(11);
    assert.match(O.get(id).sentText!, /Do most parents book those online or by phone\?/);
    assert.equal(n, 2);
  }
  write();
  // the human-feel check: a draft that reads as machine-written goes back to the writer with the auditor's notes once; then it's dropped, not held
  const tell = (p: string) => ({ verdict: "machine", tells: [{ quote: "every Saturday", why: "Test data: sounds like a template" }, { quote: "not in the email", why: "Test data: a guess" }] });
  let human = 0;
  api.human = (p) => (human++ ? { verdict: "person", tells: [] } : tell(p));
  await sent("Fern Eyes");
  assert.equal(human, 2);
  let tries = 0;
  const asked = api.mail;
  api.mail = (p: string) => (tries++ && assert.match(p, /“every Saturday”: Test data: sounds like a template/), asked!(p)); // the auditor's own notes; a quote that isn't in the email is left out
  api.human = tell;
  const robot = lead("Gale Eyes");
  await go();
  api.mail = asked;
  assert.deepEqual([O.get(robot).state, O.get(robot).heldAt, O.get(robot).stage], ["new", undefined, "fixing"]); // never in the owner's approvals: written again later
  O.change(robot, { skip: "Test data", fix: undefined });
  assert.equal(tries, 2); // the first version and one rewrite
  api.human = undefined;
  write({ offer: "Free glasses" }); // the writer can't choose the service: the signals did (outreach-match.ts)
  const id = lead("Ebony Eyes");
  await go();
  assert.match(O.get(id).warning!, /offer isn't a known field/);
  O.change(id, { skip: "Test data", tries: 0 });
  mock.timers.tick(11 * 60_000);
  write();
});

test("rules: companies, domains and time zones", () => {
  // a website that isn't about the trade belongs to someone else (open data mixes them up)
  assert.ok(!S.fitsTrade("Coliving in the tropics: your own room, shared kitchens, a community to connect with", "dentist"));
  assert.ok(S.fitsTrade("Family dental care, cleanings and check-ups", "dentist"));
  assert.ok(S.fitsTrade("Eye tests and designer glasses", "optical"));
  assert.ok(!S.fitsTrade("Eye tests and designer glasses", "chiropractic"));
  assert.ok(S.fitsTrade("Anything at all", "bookkeeping")); // a trade without a word list isn't checked
  const coliving = "Coliving in the tropics: your own room, shared kitchens and a community to connect with. ".repeat(8);
  assert.ok(S.wrongTrade(coliving, "dentist")); // plenty read, none of it dental: someone else's site
  assert.ok(!S.wrongTrade("Welcome. Our new site is coming soon.", "dentist")); // a holding page proves nothing: never skipped for it
  assert.ok(!S.wrongTrade(`${coliving} Our dentist is on site on Mondays.`, "dentist"));
  assert.equal(S.companyOnSite("Site by Other Studio Ltd. VAT 123456789", "Sample Eyes"), undefined);
  assert.match(S.companyOnSite("© 2026 Sample Vision Ltd. All rights reserved", "Sample Eyes")!, /Sample Vision Ltd/);
  assert.match(S.companyOnSite("Registered in Scotland, company number SC000000", "Any")!, /SC000000/);
  assert.match(S.companyOnSite("© Sample Eyes. Company No: 1234567", "Any")!, /01234567/); // the first 0 left out
  assert.match(S.companyOnSite("Other Name Ltd, 00000001. Menu", "Any")!, /00000001/);
  assert.match(S.companyOnSite("Sample Eyes - Registered No: SC000000.", "Any")!, /SC000000/);
  for (const t of ["Website by Other Studio Ltd, 00000001", "Call 01234567", "Registered charity number 1234567", "Design by Other Studio, company number 00000001"]) assert.equal(S.companyOnSite(t, "Sample Eyes"), undefined, t);
  assert.equal(S.domainOf("https://www.shop.sample.co.uk/x"), "sample.co.uk");
  assert.equal(S.ownDomain("https://www.facebook.com/sample"), "");
  assert.equal(S.mailDomain("sample@gmail.com"), "");
  const at = (t: string, country: string, region?: string) => S.officeHours(Date.parse(t), S.zonesOf({ country, region }));
  assert.equal(at("2026-12-02T14:30:00Z", "US", "FL"), false); // 9:30 in Miami, 8:30 in Pensacola
  assert.equal(at("2026-12-02T15:30:00Z", "US", "FL"), true);
  assert.equal(at("2026-12-02T15:30:00Z", "US"), false); // state not known
  assert.equal(at("2026-12-02T16:00:00Z", "UK"), false);
});

test("the owner picks countries, a number a day for each, and US states", () => {
  assert.throws(() => O.saveOutreach({ countries: { XX: 10 } }), /can't send to XX/);
  assert.throws(() => O.saveOutreach({ countries: { US: -1 } }), /0 to 5,000/);
  const s = O.saveOutreach({ countries: { US: 40, UK: 0 }, usStates: ["tx", "ca", "bad!"] });
  assert.deepEqual(s.countries, { US: 40 }); // 0 is the same as not chosen
  assert.deepEqual(s.usStates, ["TX", "CA"]);
  assert.ok(O.countryWanted({ country: "US", region: "TX" }));
  assert.ok(!O.countryWanted({ country: "US", region: "OH" })); // not one of the states
  assert.ok(!O.countryWanted({ country: "UK" })); // no number for it
  assert.equal(O.countryQuota("US"), 40);
  assert.equal(O.countryQuota("UK"), 0);
  const id = lead("Quota Eyes", { region: "OH" });
  assert.ok(!O.usable.is(O.get(id))); // Ohio isn't chosen: not written to
  // Europe: only countries that allow a first business email, only at a general address, in their own office hours
  assert.throws(() => O.saveOutreach({ countries: { DE: 5 } }), /can't send to DE/);
  assert.deepEqual(O.saveOutreach({ countries: { US: 40, IE: 10, FR: 5 } }).countries, { US: 40, IE: 10, FR: 5 });
  assert.ok(O.generalAddress("info@sample.ie") && O.generalAddress("Contact@sample.fr") && !O.generalAddress("mary@sample.ie"));
  assert.match(O.blocked({ ...O.get(id), country: "IE", email: "mary@sample.ie" })!, /general company address/);
  assert.equal(O.blocked({ ...O.get(id), country: "IE", email: "info@sample.ie" }), undefined);
  assert.equal(O.blocked({ ...O.get(id), country: "FR", email: "contact@sample.fr" }), undefined); // written in French and sent like the others (owner, 15 Dec 2026)
  assert.match(O.blocked({ ...O.get(id), country: "DE", email: "info@sample.de" })!, /consent/);
  assert.deepEqual(S.zonesOf({ country: "FI" }), ["Europe/Helsinki"]);
  // Canada, Australia, New Zealand: their own zones; Quebec, or a province not known, isn't written to
  assert.deepEqual(S.zonesOf({ country: "AU", region: "WA" }), ["Australia/Perth"]);
  assert.deepEqual(S.zonesOf({ country: "NZ" }), ["Pacific/Auckland"]);
  assert.equal(O.blocked({ ...O.get(id), country: "CA", region: "ON", email: "mary@sample.ca" }), undefined);
  assert.match(O.blocked({ ...O.get(id), country: "CA", region: "QC" })!, /French/);
  assert.match(O.blocked({ ...O.get(id), country: "CA", region: undefined })!, /province isn't known/);
  assert.equal(S.officeHours(Date.parse("2026-12-02T08:30:00Z"), S.zonesOf({ country: "FR" })), true); // 9:30 in Paris
  // Poland: one fixed email that only asks permission, at a general address, with no follow-up; a yes is answered from every offer
  const ask = O.consentEmail({ name: "Próbna Firma" });
  assert.match(ask.body, /Próbna Firma/);
  assert.match(ask.body, /reply "yes"/);
  assert.match(O.blocked({ ...O.get(id), country: "PL", email: "jan@sample.pl" })!, /general company address/);
  assert.equal(O.blocked({ ...O.get(id), country: "PL", email: "biuro@sample.pl" }), undefined);
  assert.match(O.consentPitch(), /only asked if we may send information/);
  assert.equal(A.touchDue({ ...O.get(id), state: "sent", consentAsk: true, pitch: { service: "social" } as any, sentText: "x", sentAt: "2026-11-01T10:00:00Z" }, Date.now()), false);
  O.saveOutreach({ countries: {}, usStates: [] });
  assert.ok(O.countryWanted({ country: "UK" }));
  assert.equal(O.countryQuota("US"), undefined);
  assert.ok(O.usable.is(O.get(id)));
  O.put({ ...O.get(id), skip: "test over" });
});
test("an email that fails the check is written again with the reason, once; waiting drafts can go back in the queue", async () => {
  mock.timers.setTime(Date.parse("2026-12-21T15:00:00Z"));
  on({ autoLimit: 20 });
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  const asked: string[] = [];
  api.mail = ((old) => (p: string) => (asked.push(p), old!(p)))(api.mail);
  facts();
  const pass = api.facts!;
  let checks = 0;
  const check = (n: number) => {
    asked.length = checks = 0;
    const bad = (facts({ quote: "We open on Sundays too" }, 1), api.facts!);
    api.facts = (p) => (checks++ < n ? bad(p) : pass(p));
  };
  sites["zebra.example"] = page("Zebra Eyes & Co");
  const id = lead("Zebra Eyes and Co, LLC.", { website: "https://zebra.example", email: "info@zebra.example" });
  check(1);
  await go();
  assert.equal(O.get(id).state, "sent", O.get(id).warning);
  assert.equal(asked.length, 2);
  assert.match(asked[1], /Refused: “Your children's eye tests run every Saturday\.” isn't on their website/);
  assert.match(O.get(id).sentText!, /\n\nHi Zebra Eyes and Co team,\n\nYour children's/); // whatever name the writer used

  sites["yeti.example"] = page("Yeti Eyes");
  const held = lead("Yeti Eyes", { website: "https://yeti.example", email: "info@yeti.example" });
  check(99);
  await go();
  assert.deepEqual([O.get(held).state, O.get(held).stage], ["new", "fixing"]); // not held: Studio writes it again itself
  assert.equal(asked.length, 2);
  const edited = lead("Edited Eyes");
  O.changeLead(edited, { subject: "Test data", body: "Test data" });
  const waiting = lead("Waitingtoo Eyes", { state: "drafted", subject: "Test data", body: "Test data", heldAt: new Date().toISOString(), heldWhy: "Test data" });
  const n = O.redoDrafts();
  assert.ok(n >= 1);
  assert.equal(O.get(edited).state, "drafted"); // the owner's own words stay
  assert.deepEqual([O.get(waiting).state, O.get(waiting).body, O.get(waiting).heldAt, O.get(waiting).heldWhy], ["new", undefined, undefined, undefined]);
  for (const l of O.all("new")) if (l.id !== held) O.change(l.id, { skip: "Test data" });
  mock.timers.setTime(Date.parse("2026-12-22T15:00:00Z"));
  check(0);
  await go();
  assert.equal(O.get(held).state, "sent", JSON.stringify(O.get(held)));
  assert.equal(O.get(held).fix, undefined);
  assert.match(O.get(held).sentText!, /\n\nHi Yeti Eyes team,\n\nYour children's/);
});

test("an answer to our outreach goes out by itself when every check passes, and waits for the owner otherwise", async () => {
  mock.timers.setTime(Date.parse("2027-01-04T15:00:00Z"));
  let n = 0;
  const arrives = async (x: Parameters<typeof mail>[0]) => {
    server.add(mail({ id: `<answer${++n}@example.test>`, ...x }));
    mock.timers.tick(6 * 60_000);
    await M.mailTick();
  };
  const waits = async (from: string) => (await pendingApprovals()).find((a) => a.source === "mail" && a.about?.includes(from));
  const sent = (who: string) => server.delivered.filter((d) => d.to === who).length;
  for (const x of ["Qxanswer", "Rxanswer", "Sxanswer", "Txanswer", "Uxanswer", "Vxanswerbank", "Yxanswer"]) lead(`${x} Eyes`, { state: "sent", messageId: `<${x}@studio.test>`, sentAt: "2026-12-20T15:00:00Z" });
  const clear = "Hi,\n\nTest data: yes, it works on phones too.";
  on();
  const answer = (reply: string) => (api.mail = () => ({ sort: "reply", why: "Test data: asks a question", stop: "no", reply }));
  answer(clear);
  await arrives({ from: "info@qxanswer.example", subject: "Re: Chat for parents", text: "Test data: does it work on phones?", head: "In-Reply-To: <Qxanswer@studio.test>" });
  assert.equal(sent("info@qxanswer.example"), 1);
  assert.equal(await waits("info@qxanswer.example"), undefined);
  // a gap only the owner can fill: waits
  answer("Hi,\n\nTest data: the price is [[price]].");
  await arrives({ from: "info@rxanswer.example", subject: "Re: Chat for parents", text: "Test data: what does it cost?" });
  assert.equal(sent("info@rxanswer.example"), 0);
  assert.ok(await waits("info@rxanswer.example"));
  // reads as if a machine wrote it, even after a second try: waits
  answer(clear);
  api.human = () => ({ verdict: "machine", tells: [{ quote: "works on phones", why: "Test data: stiff" }] });
  await arrives({ from: "info@sxanswer.example", subject: "Re: Chat for parents", text: "Test data: does it work on phones?" });
  api.human = undefined;
  assert.equal(sent("info@sxanswer.example"), 0);
  assert.ok(await waits("info@sxanswer.example"));
  // not an answer to our outreach: waits
  await arrives({ from: "someone@other.example", subject: "A question", text: "Test data: does it work on phones?" });
  assert.equal(sent("someone@other.example"), 0);
  assert.ok(await waits("someone@other.example"));
  // the owner's rule: banks, fintech, Finastra and T24 always wait
  await arrives({ from: "info@uxanswer.example", subject: "Re: Chat for parents", text: "Test data: we also run a fintech arm. Does it work on phones?" });
  assert.equal(sent("info@uxanswer.example"), 0);
  assert.ok(await waits("info@uxanswer.example"));
  await arrives({ from: "info@vxanswerbank.example", subject: "Re: Chat for parents", text: "Test data: does it work on phones?" });
  assert.equal(sent("info@vxanswerbank.example"), 0);
  assert.ok(await waits("info@vxanswerbank.example"));
  // outside their working hours: it passed, so it waits for 9:00 their time, then goes on its own
  mock.timers.setTime(Date.parse("2027-01-09T15:00:00Z")); // a Saturday
  await arrives({ from: "info@yxanswer.example", subject: "Re: Chat for parents", text: "Test data: does it work on phones?" });
  assert.equal(sent("info@yxanswer.example"), 0);
  assert.equal(M.mailView().mail.find((m) => m.from === "info@yxanswer.example")!.later, true);
  mock.timers.setTime(Date.parse("2027-01-11T15:00:00Z")); // Monday, 10:00 in Ohio
  await M.mailTick();
  assert.equal(sent("info@yxanswer.example"), 1);
  // automatic sending switched off: waits
  O.saveOutreach({ auto: false });
  await arrives({ from: "info@txanswer.example", subject: "Re: Chat for parents", text: "Test data: does it work on phones?" });
  assert.equal(sent("info@txanswer.example"), 0);
  assert.ok(await waits("info@txanswer.example"));
  write();
});

test("a lead whose email domain takes no email is skipped before anything is written, and so is a booked one before it goes", async () => {
  mock.timers.setTime(Date.parse("2027-01-11T15:00:00Z"));
  write();
  facts();
  on({ autoLimit: 20 });
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  noMail.add("deadmail.example");
  let asked = 0;
  const old = api.mail;
  api.mail = (p) => (asked++, old!(p));
  const id = lead("Deadmail Eyes");
  await go();
  api.mail = old;
  assert.equal(O.get(id).skip, A.NO_MAIL);
  assert.equal(asked, 0); // no Claude run was spent on it
  // the pool is checked ahead of time; a lookup that times out is tried again later, and skipped after 3 tries
  noMail.add("gonemail.example");
  const gone = lead("Gonemail Eyes");
  const slow = lead("Slowdns Eyes");
  const takes = A.mailDns.takes;
  A.mailDns.takes = async (d) => (d === "slowdns.example" ? "unsure" : takes(d));
  await A.mxTick();
  assert.equal(O.get(gone).skip, A.NO_MAIL);
  assert.deepEqual([O.get(slow).skip, O.get(slow).mx?.tries], [undefined, 1]);
  await A.mxTick(); // too soon: not tried again
  assert.equal(O.get(slow).mx?.tries, 1);
  for (let i = 0; i < 2; i++) await A.mxTick(Date.now() + (i + 1) * 4 * 3600_000);
  assert.equal(O.get(slow).skip, A.NO_DNS);
  A.mailDns.takes = takes;
  noMail.clear();
  O.saveOutreach({ auto: false });
});

test("the owner's rule: anything to or about banks, fintech, Finastra or T24 waits for them, even a first email that passed", async () => {
  const { ownerOnly } = await import("../src/company/owner-only.ts");
  assert.ok(ownerOnly({ to: "info@samplebank.example", texts: [] }));
  assert.ok(ownerOnly({ to: "a@b.example", trade: "Fintech", texts: [] }));
  for (const t of ["We know Finastra well", "Temenos T24 upgrades", "a fintech startup", "core banking", "for banks"]) assert.ok(ownerOnly({ to: "a@b.example", texts: [t] }), t);
  for (const t of ["Closed on the bank holiday", "Eye tests for children", "a riverbank view", "You can pay by bank transfer", "Our bank details are below"]) assert.equal(ownerOnly({ to: "a@b.example", texts: [t] }), undefined, t);
  mock.timers.setTime(Date.parse("2027-01-12T15:00:00Z"));
  write(); // the writer and checker as at the start: the test before left its reply stand-in
  facts();
  on({ autoLimit: 20 });
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  const id = lead("Wxfirst Eyes", { email: "info@wxfirstbank.example" });
  const n = server.delivered.length;
  await go();
  assert.equal(server.delivered.length, n);
  assert.match(O.get(id).warning!, /check it yourself/);
  // its own section, where the owner reads it and sends it (owner, 15 Dec 2026)
  const card = O.leads({}).fintech.find((u) => u.id === id)!;
  assert.deepEqual([card.email, card.state], ["info@wxfirstbank.example", "drafted"]);
  assert.match(card.why, /bank or fintech/);
  assert.ok(!O.leads({}).ukManual.some((u) => u.id === id));
  O.saveOutreach({ auto: false });
});

test("once: emails held for the owner go back into the automatic flow; bank or fintech, the owner's own and edited ones stay", async () => {
  const held = (name: string, why: string, x: object = {}) => lead(name, { state: "drafted", subject: "Test data", body: "Hello,\n\nTest data: a fact.\n\nTest data: a question?", heldAt: new Date().toISOString(), heldWhy: `Not sent automatically. ${why}`, warning: `Not sent automatically. ${why}`, ...x });
  const fact = held("Mgfact Eyes", "“Test data: a fact.” isn't on their website");
  const pitchy = held("Mgpitch Eyes", "“Test data?” offers something that isn't on your list for this lead");
  const uk = held("Mguk Eyes", "For UK Manual Review and Send. Test data", { country: "UK", region: undefined, ukCheck: { at: new Date().toISOString(), ok: false, why: "Test data: not on the register" } });
  const nosales = held("Mgnosales Eyes", "Their website says no sales emails");
  const bank = held("Mgbank Eyes", "It's going to a bank or fintech, so you check it yourself", { email: "info@mgbank.example" });
  const mine = held("Mgmine Eyes", "You held it so you could read it first");
  const edited = held("Mgedited Eyes", "“Test data: a fact.” isn't on their website", { edited: true });
  db.setSetting("outreachHeldToFix", "");
  assert.equal(A.heldToFix(), 4);
  assert.equal(A.heldToFix(), 0); // once
  for (const id of [fact, pitchy]) {
    const l = O.get(id);
    assert.deepEqual([l.state, l.stage, l.body, l.heldAt, l.fix?.tries, l.fix?.fact], ["new", "fixing", undefined, undefined, 0, "Test data: a fact."], JSON.stringify(l));
  }
  assert.match(O.get(uk).skip!, /sole trader, who must agree before a business email \(PECR\)/);
  assert.equal(O.get(nosales).skip, A.NO_SALES);
  for (const id of [bank, mine, edited]) assert.equal(O.get(id).state, "drafted");
  for (const id of [fact, pitchy, uk, nosales, bank, mine, edited]) O.change(id, { skip: "Test data" });
});

test("sessions send email through Studio: from the owner's mailbox, checked, logged, and bank or fintech email only with the owner's yes", async () => {
  const SE = await import("../src/company/send-email.ts");
  const send = (x: object) => SE.sendEmail(SE.readEmail({ to: ["person@sample.example"], subject: "Test data: the plan", text: "Hi,\n\nTest data: here is the plan we talked about.", ...x }, "A session"));
  const n = server.delivered.length;
  const r = await send({ cc: ["other@sample.example"], attachments: [{ filename: "plan.pdf", contentBase64: Buffer.from("%PDF-test").toString("base64"), contentType: "application/pdf" }] });
  assert.equal(server.delivered.length, n + 1);
  assert.match(server.delivered.at(-1)!.raw, /Cc: other@sample\.example/);
  assert.match(server.delivered.at(-1)!.raw, /Subject: Test data: the plan/);
  assert.match(server.delivered.at(-1)!.raw, /plan\.pdf/);
  assert.deepEqual([r.audit, r.attachments, SE.sentLog()[0].id], ["passed", ["plan.pdf"], r.id]);
  await assert.rejects(send({ to: ["someone@samplebank.example"] }), /ownerApproved: true/);
  await assert.rejects(send({ text: "Hi,\n\nTest data: about the Finastra project." }), /ownerApproved: true/);
  await send({ to: ["someone@samplebank.example"], ownerApproved: true });
  api.human = () => ({ verdict: "machine", tells: [{ quote: "here is the plan", why: "Test data: stiff" }] });
  await assert.rejects(send({}), /reads as if a machine wrote it/);
  api.human = undefined;
  M.barAddress("nomore@sample.example", "Test data");
  await assert.rejects(send({ to: ["nomore@sample.example"] }), /do-not-email/);
  assert.throws(() => SE.readEmail({ to: [], subject: "x", text: "y" }, "A session"), /who it goes to/);
  // a follow-up stays in the thread: by its Message-ID, or found in Sent by address and subject
  const f1 = await send({ inReplyTo: r.messageId });
  assert.equal(f1.subject, "Re: Test data: the plan");
  assert.match(server.delivered.at(-1)!.raw, new RegExp(`In-Reply-To: ${r.messageId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  const f2 = await send({ thread: true, text: "Hi,\n\nTest data: just checking in on the plan." });
  assert.equal(f2.inReplyTo, f1.messageId); // the newest one
  assert.match(server.delivered.at(-1)!.raw, /References: .*\r?\n?.*/);
  await assert.rejects(send({ thread: true, to: ["new@sample.example"] }), /No earlier email/);
  assert.throws(() => SE.readEmail({ to: ["a@b.example"], subject: "x", text: "y", inReplyTo: "not an id" }, "A session"), /Message-ID/);
});

test("the monitor opens one issue per problem with counts only; the fixer takes it and reports; only the owner sorts out budget and safety stops", async () => {
  const H = await import("../src/company/health.ts");
  mock.timers.setTime(Date.parse("2027-01-13T15:00:00Z"));
  const day = new Date().toISOString();
  for (let i = 0; i < 6; i++) lead(`Zheld${i} Eyes`, { autoAt: day, heldAt: i < 4 ? day : undefined, state: i < 4 ? "drafted" : "sent", warning: i < 4 ? "Not sent automatically. It reads as if a machine wrote it: “Test data”: stiff" : undefined });
  O.saveOutreach({ auto: true, stopped: undefined });
  H.checkHealth();
  H.checkHealth(); // the same problem the same day: still one issue
  const held = H.issues().filter((i) => i.kind === "held");
  assert.equal(held.length, 1);
  assert.match(held[0].detail, /Held today: 4\. Tried today: 6\. Reasons, by kind: reads as machine-written 4/);
  assert.ok(!held[0].detail.includes("Test data")); // never text from an email
  assert.equal([held[0].status, held[0].fixable].join(), "notice,false"); // held emails are the owner's, never the fixer's
  // an error that keeps coming back is the fixer's
  for (let i = 0; i < 3; i++) db.db.prepare("INSERT INTO company_mail(id, state, data, at) VALUES(?, 'failed', ?, ?)").run(`test-fail-${i}`, JSON.stringify({ id: `test-fail-${i}`, state: "failed", why: "fetch failed", at: day }), day);
  H.checkHealth();
  const t = H.nextIssue()!;
  assert.match(t.title, /Email that couldn't be sorted: connection problem/);
  assert.equal(t.status, "taken");
  assert.throws(() => H.reportIssue(t.id, { status: "fixed" }), /commit id/);
  const done = H.reportIssue(t.id, { status: "fixed", commit: "a".repeat(40), summary: "Test data: the writer keeps sentences short" });
  assert.equal(done.status, "fixed");
  assert.throws(() => H.reportIssue(t.id, { status: "fixed", commit: "a".repeat(40) }), /isn't taken/);
  db.setSetting("companyDailyLimit", "1");
  db.db.prepare("INSERT INTO company_spend(id, run_id, day, usd) VALUES('test-spend', 'test-run', ?, 0.95)").run(S2.today());
  H.checkHealth();
  const budget = H.issues().find((i) => i.kind === "budget")!;
  assert.equal([budget.status, budget.fixable].join(), "notice,false");
  while (H.nextIssue()) {} // the fixer never gets the budget
  assert.equal(H.issues().find((i) => i.kind === "budget")!.status, "notice");
  // well before a high cap, the owner hears what used the money, once a day; nothing stops
  db.setSetting("companyDailyLimit", "100");
  const sent: string[][] = [];
  H.onAlert((subject, text) => sent.push([subject, text]));
  db.db.prepare("INSERT INTO company_spend(id, run_id, day, usd, what) VALUES('test-spend-2', 'test-run', ?, 14, 'Writing outreach emails')").run(S2.today());
  db.db.prepare("INSERT INTO company_spend(id, run_id, day, usd, what) VALUES('test-spend-3', 'test-run', ?, 6.5, 'Writing replies')").run(S2.today());
  H.checkHealth();
  H.checkHealth();
  assert.equal(sent.length, 1);
  assert.match(sent[0][0], /passed \$20 \(\$21\.45 so far\)$/);
  assert.match(sent[0][1], /Writing outreach emails: \$14\.00\nWriting replies: \$6\.50\nOther: \$0\.95/);
  assert.match(sent[0][1], /Nothing was stopped/);
  const early = H.issues().find((i) => i.kind === "spend")!;
  assert.equal([early.status, early.fixable].join(), "notice,false");
  assert.equal(db.getSetting("companyDailyLimit"), "100"); // the owner's cap, untouched
  db.db.prepare("DELETE FROM company_spend WHERE id IN ('test-spend', 'test-spend-2', 'test-spend-3')").run();
  db.setSetting("companyDailyLimit", "10");
  O.saveOutreach({ auto: false });
  // a check holding something back is the check working: the owner's, never the fixer's
  assert.ok(H.checkWorking({ where: "Post held back by the reviewer", type: "failed its checks" }));
  assert.ok(H.checkWorking({ where: "Post: reel", type: "failed its checks" }));
  assert.ok(H.checkWorking({ where: "Outreach email held for the owner", type: "other error" }));
  assert.ok(!H.checkWorking({ where: "Post: reel", type: "rendering problem" }));
});

test("the fixer's token opens only the fixer's endpoints", async () => {
  process.env.STUDIO_FIXER_TOKEN = "f".repeat(40);
  const { callerOf } = await import(`../src/hosted.ts?fixer=${Date.now()}`);
  assert.equal(callerOf({ headers: { authorization: `Bearer ${"f".repeat(40)}` } } as any)?.kind, "fixer");
  assert.equal(callerOf({ headers: { authorization: `Bearer ${"g".repeat(40)}` } } as any), undefined);
});

test("the next days' emails are written ahead whenever Claude is free and go out at their time without Claude; the owner hears early when fewer are ready", async () => {
  mock.timers.setTime(Date.parse("2027-01-21T08:30:00Z")); // Thursday, before UK office hours
  on({ autoLimit: 1 });
  O.saveOutreach({ autoTrades: ["optical"] });
  const uk = (name: string) => {
    sites[`${name.split(" ")[0].toLowerCase()}.example`] = page(name, `${name} Limited. Registered in England no. 00000000`);
    return lead(name, { country: "UK", region: undefined, company: `${name} Ltd`, score: 9 });
  };
  const sierra = uk("Sierra Eyes");
  const tango = uk("Tango Eyes");
  await go();
  await go();
  assert.ok(O.get(sierra).readyAt);
  assert.equal(O.get(sierra).sendAt, "2027-01-21T09:00:00.000Z"); // 9:00 in London
  assert.equal(O.get(tango).sendAt, "2027-01-22T09:00:00.000Z"); // today's number (1) is reached: tomorrow's is written now, not in the evening
  // at the send time Claude isn't needed: it can't be reached, and the email still goes out
  const n = server.delivered.length;
  const broken = () => {
    throw new Error("Test data: Claude can't be reached");
  };
  api.mail = broken;
  api.facts = broken;
  mock.timers.setTime(Date.parse("2027-01-21T09:01:00Z"));
  await go();
  assert.equal(server.delivered.length, n + 1);
  assert.equal(O.get(sierra).state, "sent");
  write();
  facts();
  // tomorrow's email keeps its time
  mock.timers.setTime(Date.parse("2027-01-21T13:00:00Z")); // 18:00 in Karachi
  await go();
  assert.ok(O.get(tango).readyAt);
  assert.equal(O.get(tango).sendAt, "2027-01-22T09:00:00.000Z");
  const q = A.queue();
  assert.equal([q.scheduled, q.sentToday].join(), "1,1");
  assert.equal(q.next[0].id, tango);
  // before UK office hours, if fewer are ready than the owner asked for, they hear it then, not at the send time
  O.saveOutreach({ autoLimit: 2 });
  mock.timers.setTime(Date.parse("2027-01-22T08:00:00Z")); // 13:00 in Karachi
  A.shortfall(Date.now());
  A.shortfall(Date.now());
  assert.equal(events().filter((e) => /Only 1 of 2 emails are ready for today/.test(e.text)).length, 1);
  O.saveOutreach({ auto: false });
});

test("UK leads are checked on Companies House's free bulk file when there's no API key: companies go ahead, the rest are skipped quietly", async () => {
  const U = await import("../src/company/uk-register.ts");
  const t0 = Date.now();
  U.register.key = () => "";
  // a made-up bulk file, zipped as Companies House does: one CSV, headers with spaces and dotted names
  const csv = [
    'CompanyName, CompanyNumber,RegAddress.CareOf,RegAddress.PostTown,RegAddress.PostCode,CompanyCategory,CompanyStatus,IncorporationDate,SICCode.SicText_1',
    '"UMA EYES LIMITED",00000001,,TESTFORD,TF1 1AA,Private Limited Company,Active,01/06/2026,47782 - Retail sale by opticians',
    '"UMA EYES LIMITED",00000002,,ELSEWHERE,EL1 1AA,Private Limited Company,Active,01/06/2020,', // the same name in another town
    '"VERA, EYES LTD",00000003,,TESTFORD,TF1 1AA,Private Limited Company,Dissolved,,',
    '"XENA EYES LLP",OC000004,,TESTFORD,TF1 1AA,Limited Liability Partnership,Active,,',
    '"YARA EYES",LP000005,,TESTFORD,TF1 1AA,Limited Partnership,Active,,',
    '"PIA EYES LTD",00000006,,ELSEWHERE,EL2 2BB,Private Limited Company,Active,,', // registered at their accountant's, in another town
    '"QUILL EYES LIMITED",00000007,,ELSEWHERE,EL3 3CC,Private Limited Company,Active,,',
  ].join("\r\n") + "\r\n";
  const data = zlib.deflateRawSync(Buffer.from(csv));
  const name = Buffer.from("BasicCompanyDataAsOneFile-2027-01-01.csv");
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(8, 8);
  head.writeUInt16LE(name.length, 26);
  const zip = Buffer.concat([head, name, data, Buffer.from("PK\x01\x02 Test data: the zip's directory")]);
  const fetched: string[] = [];
  U.register.fetch = async (url: string) => (fetched.push(url), url.endsWith(".zip") ? new Response(zip) : new Response('<a href="BasicCompanyDataAsOneFile-2027-01-01.zip">Company data as one file</a>'));
  U.ENOUGH.companies = 1; // a real file has millions
  const uk = (n: string, x: object = {}) => lead(n, { country: "UK", region: undefined, city: "Testford", company: "", ukCheck: undefined, ...x });
  const uma = uk("Uma Eyes");
  sites["uma2.example"] = page("Uma Eyes");
  const other = uk("Other Town Eyes", { name: "Uma Eyes", city: "Nowhere", website: "https://uma2.example", email: "info@uma2.example" }); // the name matches, the town doesn't, the website doesn't help
  const vera = uk("Vera Eyes");
  const xena = uk("Xena Eyes");
  const yara = uk("Yara Eyes");
  const zoe = uk("Zoe Eyes"); // not on the register: a sole trader
  const site = uk("Site Eyes", { company: "Company no. OC000004 (on their website)" }); // the website gives the number
  sites["pia.example"] = page("Pia Eyes", "Pia Eyes Ltd, 2 Sample Road, Elsewhere EL2 2BB");
  const pia = uk("Pia Eyes");
  await U.ukTick(); // the register isn't in yet: nothing is decided
  assert.equal(O.get(uma).ukCheck, undefined);
  for (let i = 0; i < 200 && !U.registerDb(); i++) await new Promise((r) => setTimeout(r, 20)); // that tick started reading the file in
  assert.ok(U.registerDb());
  await U.ukTick();
  assert.deepEqual([O.get(uma).ukCheck?.ok, O.get(uma).company], [true, "UMA EYES LIMITED (Companies House no. 00000001)"]); // same name, same town
  assert.deepEqual([O.get(site).ukCheck?.ok, O.get(site).ukCheck?.no], [true, "OC000004"]);
  assert.equal(O.get(xena).ukCheck?.ok, true); // an LLP is a company
  assert.equal(O.get(pia).ukCheck?.no, "00000006"); // their own website shows the registered postcode
  for (const id of [other, vera, yara, zoe]) assert.deepEqual([O.get(id).skip, O.get(id).ukCheck?.ok, O.get(id).ukCheck?.why], [undefined, false, U.NOT_COMPANY], O.get(id).name); // another town, dissolved, a limited partnership, not there: for the owner
  assert.equal(fetched.filter((u) => u.endsWith(".zip")).length, 1);
  assert.ok(A.forOwner(O.get(zoe)) && !!O.blocked(O.get(zoe)) && !O.blocked(O.get(uma))); // the owner reads and sends it; the company may get an automatic email
  assert.ok(events().some((e) => /^Checked \d+ UK businesses on the Companies House register: \d+ are registered companies, \d+ left for you in UK Manual Review and Send\.$/.test(e.text)));
  // the stored register is used again; the file isn't fetched again until there's a newer one
  mock.timers.tick(4 * 3600_000);
  await U.refresh();
  assert.equal(fetched.filter((u) => u.endsWith(".zip")).length, 1);
  // a stored file under a week old isn't replaced, though Companies House puts out a new one most days: the download page isn't even read
  const pages = fetched.length;
  mock.timers.setTime(Date.parse("2027-01-04T12:00:00Z"));
  await U.refresh();
  assert.equal(fetched.length, pages);
  // a lookup that fails (their website can't be read) is tried again later, and skipped after 3 tries
  const late = uk("Quill Eyes");
  sites["quill.example"] = 500;
  for (let i = 0; i < 3; i++) {
    mock.timers.tick(4 * 3600_000);
    await U.ukTick();
  }
  assert.deepEqual([O.get(late).ukCheck?.tries, O.get(late).ukCheck?.ok, O.get(late).ukCheck?.why, O.get(late).skip], [3, false, U.NOT_CHECKED, undefined]);
  // an email written before the check waits for it at its send time, instead of being skipped
  const early = uk("Early Eyes", { readyAt: new Date().toISOString(), sendAt: new Date().toISOString(), subject: "Test data", body: "Test data" });
  await M.mailTick();
  on({ autoLimit: 20 });
  await A.autoSend();
  assert.deepEqual([O.get(early).sendAt, O.get(early).skip, !!O.get(early).readyAt], [undefined, undefined, true]);
  O.change(early, { skip: "Test data: done" });
  // UK emails held earlier for the owner to look at the website leave their approvals and go back through the check
  const held = uk("Held Eyes", { state: "drafted", heldAt: new Date().toISOString(), subject: "Test data", body: "Test data", warning: "Their website doesn't show that they're a registered company" });
  assert.ok(!(await pendingApprovals()).some((x) => x.id === held));
  assert.equal(U.resetHeld(), 1);
  assert.deepEqual([O.get(held).state, O.get(held).heldAt, O.get(held).body], ["new", undefined, undefined]);
  for (const id of [uma, other, vera, xena, yara, zoe, site, pia, late, held]) O.change(id, { skip: "Test data: done" });
  mock.timers.setTime(t0);
});

test("a UK business the register didn't confirm may be a sole trader, who must agree first (PECR): Studio never writes to it, and nothing waits for the owner", async () => {
  const U = await import("../src/company/uk-register.ts");
  on({ autoLimit: 20 });
  const sent = server.delivered.length;
  const checks = api.requests.length;
  const id = lead("Solemanual Eyes", { country: "UK", region: undefined, city: "Testford", company: "", ukCheck: { at: new Date().toISOString(), ok: false, why: U.NOT_COMPANY } });
  assert.ok(O.blocked(O.get(id)) && !O.usable.is(O.get(id)));
  for (let i = 0; i < 4; i++) await go();
  const l = O.get(id);
  assert.deepEqual([l.state, l.autoAt, l.body, l.heldAt], ["new", undefined, undefined, undefined], JSON.stringify(l));
  assert.equal(api.requests.length, checks); // no Claude run spent on it
  assert.equal(server.delivered.length, sent);
  assert.ok(!O.leads({}).ukManual.some((u) => u.id === id));
  O.change(id, { skip: "Test data" });
  O.saveOutreach({ auto: false });
});

test("the fixer waits while outreach still has emails to write, but not for ever", async () => {
  await M.mailTick();
  on({ autoLimit: 100 });
  const now = Date.now();
  lead("Victor Eyes", { score: 9 }); // one more email to write
  assert.match(A.outreachFirst(now)!, /still writing/);
  assert.match(A.outreachFirst(now + 5 * 3600_000)!, /still writing/);
  assert.equal(A.outreachFirst(now + 6.5 * 3600_000), undefined); // the fixer's hour
  assert.match(A.outreachFirst(now + 7 * 3600_000)!, /still writing/);
  O.saveOutreach({ auto: false });
  assert.match(A.outreachFirst(now + 7.25 * 3600_000)!, /still writing/); // sending off: writing goes on
  O.saveOutreach({ autoWrite: false });
  assert.equal(A.outreachFirst(now + 7.5 * 3600_000), undefined);
  O.saveOutreach({ autoWrite: true });
});

test("the watchdog: far fewer sent and booked than the owner's number tells the owner once, with the cause; a stall goes to the fixer", async () => {
  const H = await import("../src/company/health.ts");
  mock.timers.setTime(Date.parse("2027-01-22T11:00:00Z")); // a Friday, in UK office hours
  await M.mailTick();
  on({ autoLimit: 100 });
  lead("Walter Eyes", { score: 9 }); // one to write, but nothing written for hours
  const sent: string[][] = [];
  H.onAlert((subject, text) => sent.push([subject, text]));
  H.checkHealth();
  H.checkHealth();
  const d = new Date().toISOString().slice(0, 10);
  const owner = H.issues().find((i) => i.key === `${d}|sends`)!;
  const stall = H.issues().find((i) => i.key === `${d}|stalled`)!;
  assert.equal([owner.status, owner.fixable].join(), "notice,false");
  assert.equal([stall.status, stall.fixable].join(), "open,true"); // a fault: the fixer may take it
  assert.match(owner.detail, /^\d+ sent so far today, \d+ booked for later today, and \d+ checked but without a send time\. You asked for \d+ a day\. .*Writing has stopped\./);
  assert.equal(sent.length, 1); // once a day
  assert.match(sent[0][0], /stopped writing/);
  // written a moment ago: no stall, only the count
  A.behind(); // no side effects
  O.change(O.all("new").find((l) => l.name === "Walter Eyes")!.id, { autoAt: new Date().toISOString() });
  const b = A.behind()!;
  assert.equal(b.stalled, false);
  assert.match(b.title, /^Only \d+ of \d+ automatic emails are sent or booked for today$/);
  mock.timers.setTime(Date.parse("2027-01-23T11:00:00Z")); // Saturday: no sending, no watchdog
  assert.equal(A.behind(), undefined);
  O.saveOutreach({ auto: false });
  H.onAlert(() => {});
});

test("leads whose office is open now are written before tomorrow's, even with a lower score", async () => {
  mock.timers.setTime(Date.parse("2027-02-03T19:00:00Z")); // Wednesday: 14:00 in New York, London closed
  on({ autoLimit: 5 });
  sites["uniform.example"] = page("Uniform Eyes", "Uniform Eyes Limited. Registered in England no. 00000000");
  const uk = lead("Uniform Eyes", { country: "UK", region: undefined, company: "Uniform Eyes Ltd", score: 99 });
  const us = lead("Victor Eyes", { score: 2 });
  await go();
  await A.autoNext();
  assert.equal(O.get(uk).autoAt, undefined); // tomorrow's, though its score is highest
  assert.ok(O.all().some((l) => l.country === "US" && l.autoAt && Date.now() - Date.parse(l.autoAt) < 3600_000), "a lead open now was written instead");
  O.saveOutreach({ auto: false });
});

test("a website that asks for a long crawl-delay is read from its first page only, without holding up writing", async () => {
  sites["whiskey.example"] = page("Whiskey Eyes", `<a href="/contact">Contact us</a>`);
  sites["whiskey.example/robots.txt"] = "User-agent: *\nCrawl-delay: 600";
  sites["whiskey.example/contact"] = page("Whiskey Eyes contact");
  const started = performance.now();
  const site = await S.readSite("https://whiskey.example");
  assert.ok(performance.now() - started < 5_000);
  assert.match(site.text, /Whiskey Eyes/);
  assert.ok(!visited.includes("whiskey.example/contact"));
});

test("lead finding waits while the server's memory runs short", async () => {
  mock.timers.setTime(Date.parse("2026-12-20T15:00:00Z"));
  const was = A.host.memory;
  A.host.memory = () => 1.4 * 1024 ** 3;
  sites["yankee.example"] = page("Yankee Eyes", "info@yankee.example");
  const id = lead("Yankee Eyes", { email: "" });
  await A.research();
  assert.equal(O.get(id).readAt, undefined);
  A.host.memory = () => 0.9 * 1024 ** 3;
  await A.research();
  assert.ok(O.get(id).readAt);
  A.host.memory = was;
});

test("the queue says why nothing is being written", async () => {
  O.saveOutreach({ auto: false });
  mock.timers.setTime(Date.parse("2026-12-21T15:00:00Z"));
  on({ autoLimit: 5 });
  await M.mailTick();
  db.setSetting("companyPaused", "true");
  await A.autoNext();
  assert.match(A.queue().idle!.why, /paused/);
  db.setSetting("companyPaused", "false");
  O.saveOutreach({ auto: false });
});

test("a lead with a free email address (gmail and the like) gets its mail server checked, so it isn't picked again every minute", async () => {
  mock.timers.setTime(Date.parse("2026-12-22T15:00:00Z"));
  sites["zebra.example"] = page("Zebra Eyes");
  const id = lead("Zebra Eyes", { email: "zebraeyes.test@gmail.com" });
  await A.mxTick();
  assert.equal(O.get(id).mx?.ok, true);
});

test("a top lead that fails a pre-check keeps its reason and never blocks the next lead", async () => {
  mock.timers.setTime(Date.parse("2026-12-23T15:00:00Z")); // a Wednesday: 10:00 in New York
  on({ autoLimit: 100 });
  await M.mailTick();
  const was = A.mailDns.takes;
  const cases: [string, (d: string) => void, (id: string) => boolean][] = [
    ["nomx", (d) => noMail.add(d), (id) => O.get(id).skip === "Their mail server doesn't exist, so the email would bounce"],
    ["unsure", (d) => { const before = A.mailDns.takes; A.mailDns.takes = async (x) => (x === d ? "unsure" : before(x)); }, (id) => !!O.get(id).mx?.tries],
    ["unread", (d) => (sites[d] = 404), (id) => !!O.get(id).heldWhy || !!O.get(id).skip],
  ];
  for (const [tag, fail, saved] of cases) {
    const bad = lead(`Topfail${tag} Eyes`, { score: 5000 });
    fail(`topfail${tag}.example`);
    const good = lead(`Nextok${tag} Eyes`, { score: 4000 });
    for (let i = 0; i < 20 && !O.get(good).autoAt; i++) await go(1);
    assert.ok(saved(bad), `${tag}: the reason is kept on the lead`);
    assert.ok(O.get(good).autoAt, `${tag}: the next lead was written`);
  }
  A.mailDns.takes = was;
  O.saveOutreach({ auto: false });
});

test("every lead has a stage, and its timeline says who moved it and why", async () => {
  mock.timers.setTime(Date.parse("2026-12-24T15:00:00Z")); // a Thursday: 10:00 in New York
  on({ autoLimit: 100 });
  await M.mailTick();
  const id = lead("Stagey Eyes", { score: 9000 });
  assert.equal(O.get(id).stage, "checked");
  const none = add({ name: "Nomail Eyes", website: "https://nomail.example" });
  assert.equal(O.get(none).stage, "found");
  for (let i = 0; i < 20 && !["booked", "sent"].includes(O.get(id).stage!); i++) await go(1);
  const l = O.get(id);
  assert.ok(["booked", "sent"].includes(l.stage!));
  const steps = l.log!.map((s) => `${s.stage}:${s.by}`);
  assert.equal(steps[0], "checked:Checker");
  assert.ok(steps.includes("booked:Scheduler"));
  O.change(id, { state: "out", skip: "Test data: they asked not to be emailed" });
  assert.deepEqual([O.get(id).stage, O.get(id).log!.at(-1)!.why], ["dropped", "Test data: they asked not to be emailed"]);
  assert.equal(O.leads({}).leads.find((x) => x.id === id)?.log, undefined); // the list stays light: the timeline is on the lead itself
  O.saveOutreach({ auto: false });
});

test("the daily email counts US leads ready to email by time zone", () => {
  const of = (z: string) => A.usableByZone().find((x) => x.zone === z)?.n ?? 0;
  const before = { pacific: of("Pacific"), central: of("Central"), unknown: of("State unknown") };
  const ids = [lead("Westcoast Eyes", { region: "CA" }), lead("Prairie Eyes", { region: "IL" }), lead("Nowhere Eyes", { region: undefined })];
  assert.deepEqual([of("Pacific") - before.pacific, of("Central") - before.central, of("State unknown") - before.unknown], [1, 1, 1]);
  for (const id of ids) O.change(id, { skip: "Test data: done" });
});

test("a name that only says what and where is dropped with the reason, and a website that already runs a chat assistant is never offered chat", async () => {
  assert.deepEqual(["Dentist in Oregon", "Dental Clinic", "Emergency Dentist Near Me", "Portland Family Dental", "Smile Bright Dental"].map((n) => S.genericName(n, "Portland", "OR")), [true, true, true, false, false]);
  on({ autoLimit: 20 });
  const plain = lead("Dentist in Oregon", { region: "OR", city: "Salem" });
  sites["chatty.example"] = page("Chatty Eyes", '<script src="https://code.tidio.co/test-data.js"></script>');
  const chatty = lead("Chatty Eyes"); // offered a website chat on the imported list, and already has one
  for (let i = 0; i < 12 && [plain, chatty].some((id) => !O.get(id).skip && O.get(id).state === "new" && !O.get(id).readyAt); i++) await go();
  assert.equal(O.get(plain).skip, A.generic("Dentist in Oregon"));
  assert.equal(O.get(chatty).signals?.chat, "Tidio");
  assert.ok(O.get(chatty).pitch && O.get(chatty).pitch!.service !== "chat_booking"); // the signals pick another service (owner, 8 Dec 2026)
  assert.equal((await S.readSite("https://chatty.example")).chat, "Tidio");
  O.saveOutreach({ auto: false });
});

test("the owner can read a written email before its send time, hold it, change it or send it now, and have any lead written with the same checks", async () => {
  const Ap = await import("../src/approvals.ts");
  const at = new Date(Date.now() + 3600_000).toISOString();
  const id = lead("Readme Eyes", { readyAt: new Date().toISOString(), sendAt: at, subject: "Test data: a question", body: "Test data: the written email" });
  const d = O.lead(id);
  assert.match(d.text!, /Test data: the written email[\s\S]*1 Test Street/);
  O.changeLead(id, { hold: true });
  assert.deepEqual([O.get(id).state, O.get(id).sendAt, O.get(id).readyAt, O.get(id).heldWhy], ["drafted", undefined, undefined, O.HELD_BY_YOU]);
  const sent = server.delivered.length;
  const was = O.outreachSettings().dailyLimit;
  O.saveOutreach({ dailyLimit: 100 }); // the earlier tests used up today's emails
  mock.timers.setTime(Math.max(Date.now(), ...O.all().filter((l) => l.triedAt).map((l) => Date.parse(l.triedAt!) + 60_000))); // an earlier test set the clock back
  await Ap.approve("outreach", id, O.lead(id).contentHash, "owner"); // "Send now"
  for (let i = 0; i < 3 && O.get(id).state !== "sent"; i++) await go();
  assert.equal(O.get(id).state, "sent");
  assert.equal(server.delivered.length, sent + 1);
  O.saveOutreach({ dailyLimit: was });
  // an edit takes a written email out of the automatic queue: it waits for the owner's approval
  const ed = lead("Editme Eyes", { readyAt: new Date().toISOString(), sendAt: at, subject: "Test data", body: "Test data" });
  O.changeLead(ed, { subject: "Test data: mine", body: "Test data: my words" });
  assert.deepEqual([O.get(ed).state, O.get(ed).sendAt, O.get(ed).readyAt], ["drafted", undefined, undefined]);
  O.change(ed, { state: "new", skip: "Test data: done", subject: undefined, body: undefined });
  // "Draft email" on any lead: written from their website and fact checked, like the automatic ones
  const mine = lead("Pickme Eyes", { skip: "Test data: dropped earlier" });
  const checks = api.requests.length;
  O.wantDrafts([mine]);
  for (let i = 0; i < 5 && O.get(mine).state === "new"; i++) await go();
  assert.equal(O.get(mine).state, "drafted", JSON.stringify(O.get(mine)));
  assert.ok(api.requests.slice(checks).some((r) => /did not write it/.test(r.system)));
  assert.ok(O.get(mine).proof);
  await Ap.reject("outreach", mine, "owner");
});

test("no two emails written on one day open with the same line, and the timeline keeps the signals and why that service was offered", async () => {
  mock.timers.setTime(Date.parse("2026-12-29T15:00:00Z"));
  on({ autoLimit: 20 });
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  W.rules.oneOpening = true;
  write();
  facts();
  sites["opal.example"] = onlySocial("Opal Eyes");
  sites["onyx.example"] = onlySocial("Onyx Eyes");
  const one = lead("Opal Eyes");
  for (let i = 0; i < 3 && !O.get(one).readyAt && O.get(one).state === "new"; i++) await go();
  assert.ok(O.get(one).readyAt || O.get(one).state === "sent", O.get(one).warning);
  assert.deepEqual([O.get(one).pitch?.service, O.get(one).signals?.pages], ["social", 1]); // no social links on its page
  assert.match(O.get(one).pitch!.why, /doesn't link to any social media/);
  const two = lead("Onyx Eyes");
  await go();
  assert.match(O.get(two).warning ?? "", /opens with the same line/);
  write({ fact: "Your eye tests for children are on Saturdays." });
  O.change(two, { autoAt: undefined, warning: undefined });
  for (let i = 0; i < 3 && !O.get(two).readyAt && O.get(two).state === "new"; i++) await go(11);
  assert.ok(O.get(two).readyAt || O.get(two).state === "sent", O.get(two).warning);
  W.rules.oneOpening = false;
  write();
  O.saveOutreach({ auto: false });
});

test("emails written the old way, booked or held, are written again before they can go out; sent, edited and owner drafts stay", async () => {
  O.saveOutreach({ auto: false });
  const t = new Date().toISOString();
  const booked = lead("Rewrite Booked Eyes", { readyAt: t, sendAt: t, forDay: t.slice(0, 10), subject: "Test data", body: "Test data: old style" });
  const held = lead("Rewrite Held Eyes", { state: "drafted", heldAt: t, heldWhy: "Test data", subject: "Test data", body: "Test data: old style" });
  const edited = lead("Rewrite Edited Eyes", { state: "drafted", heldAt: t, edited: true, subject: "Test data", body: "Test data: the owner's words" });
  const fresh = lead("Rewrite New Eyes", { readyAt: t, sendAt: t, subject: "Test data", body: "Test data: new style", pitch: { service: "social", offer: "Social media management", why: "Test data", industry: "clinic", angle: "any-social", kind: "customer" } });
  db.setSetting("outreachRewroteOld", undefined);
  assert.ok(A.rewriteOldStyle() >= 2); // with any written by earlier tests
  for (const id of [booked, held]) assert.deepEqual([O.get(id).state, O.get(id).readyAt, O.get(id).sendAt, O.get(id).body, O.get(id).heldAt], ["new", undefined, undefined, undefined, undefined]);
  assert.equal(O.get(edited).body, "Test data: the owner's words");
  assert.ok(O.get(fresh).readyAt);
  assert.equal(A.rewriteOldStyle(), 0); // once
  for (const id of [booked, held, edited, fresh]) O.change(id, { skip: "Test data" });
});

test("a matched offer gets two follow-ups, on day 3 and day 7, each from a new angle and threaded under the first; a reply ends it", async () => {
  mock.timers.setTime(Date.parse("2027-03-01T15:00:00Z")); // a Monday, after every earlier test's clock
  on({ autoLimit: 20, dailyLimit: 100 });
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  for (const l of [...O.all("approved"), ...O.all("sending")]) O.change(l.id, { state: "drafted", approved: undefined }); // left by earlier tests: they'd hold up sending
  for (const l of O.all("sent")) O.change(l.id, { tries: 3 }); // earlier tests' emails: no follow-ups for them here
  const FOLLOW = { problem: "Parents can find it hard to ask about eye tests before a first visit.", line: "We can plan and post updates on Instagram." };
  const ASK = { ask: "Do most new parents find you through Instagram or word of mouth?" };
  const asked: string[] = [];
  const both = () => (api.mail = (p) => (/second email/.test(p) ? (asked.push(p), ASK) : /last email in the thread/.test(p) ? (asked.push(p), FOLLOW) : GOOD));
  both();
  facts();
  W.rules.followUps = true;
  sites["thread.example"] = onlySocial("Thread Eyes");
  const id = lead("Thread Eyes");
  for (let i = 0; i < 30 && O.get(id).state !== "sent"; i++) await go(11);
  assert.equal(O.get(id).state, "sent", O.get(id).warning);
  const first = O.get(id);
  assert.ok(first.pitch && first.auto);
  const n = server.delivered.length;
  mock.timers.setTime(Date.parse(first.sentAt!) + 2 * 86400_000); // day 2: nothing yet
  await go();
  assert.equal(server.delivered.length, n);
  mock.timers.setTime(Date.parse(first.sentAt!) + 3 * 86400_000 + 60_000); // day 3
  for (let i = 0; i < 3 && O.get(id).touch !== 2; i++) await go();
  const two = O.get(id);
  assert.deepEqual([two.state, two.touch, two.earlier?.length, two.subject], ["sent", 2, 1, `Re: ${first.subject}`], two.warning);
  assert.match(asked[0], /This is the second email/);
  assert.match(asked[0], /Topic: /);
  assert.doesNotMatch(asked[0], /The service: /); // day 3 still doesn't pitch
  assert.notEqual(two.touchAngle, first.pitch!.angle); // a new angle
  const raw = server.delivered.at(-1)!.raw;
  assert.match(raw, new RegExp(`In-Reply-To: ${first.messageId!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(two.sentText!, /^Hi Thread Eyes team,|\n\nHi Thread Eyes team,/m);
  // a stock follow-up phrase is refused and written again
  mock.timers.setTime(Date.parse(first.sentAt!) + 7 * 86400_000 + 60_000); // day 7
  let k = 0;
  api.mail = (p) => (/last email in the thread/.test(p) ? (asked.push(p), k++ ? { problem: "A booking request sent at night may wait for the morning.", line: "We can make short videos for Instagram." } : { ...FOLLOW, line: "We can, just following up, post updates on Instagram." }) : GOOD);
  await go();
  assert.match(O.get(id).warning ?? "", /stock follow-up phrases/); // refused: tried again later, never sent
  assert.equal(O.get(id).touch, 2);
  O.change(id, { autoAt: undefined });
  for (let i = 0; i < 3 && O.get(id).touch !== 3; i++) await go();
  const three = O.get(id);
  assert.deepEqual([three.state, three.touch, three.earlier?.length, three.threadIds?.length], ["sent", 3, 2, 2], three.warning);
  assert.match(asked.at(-1)!, /This is the last email in the thread/);
  assert.match(asked.at(-1)!, /The service: /);
  assert.match(two.sentText!, /Hi Thread Eyes team,\n\nDo most new parents find you through Instagram or word of mouth\?\n\n/); // one line: the new question
  assert.match(three.sentText!, /Hi Thread Eyes team,\n\nA booking request sent at night may wait for the morning\. We can make short videos for Instagram\.\n\nWant me to share how it works\?\n\n/); // no result: the owner gave none
  // no fourth email
  mock.timers.setTime(Date.parse(first.sentAt!) + 14 * 86400_000);
  const m = server.delivered.length;
  await go();
  assert.equal(server.delivered.length, m);
  // a reply to the first email in the thread is matched to the lead
  both();
  const other = lead("Quiet Eyes");
  for (let i = 0; i < 30 && O.get(other).state !== "sent"; i++) await go(11);
  server.add(mail({ from: "info@quiet.example", subject: `Re: ${O.get(other).subject}`, text: "Test data: yes please, send the ideas.", head: `In-Reply-To: ${O.get(other).messageId}` }));
  mock.timers.tick(6 * 60_000);
  await M.mailTick();
  mock.timers.setTime(Date.parse(O.get(other).sentAt!) + 3 * 86400_000 + 60_000);
  const before = server.delivered.length;
  await go();
  assert.notEqual(O.get(other).state, "sent"); // they replied: no follow-up
  assert.equal(server.delivered.length, before);
  W.rules.followUps = false;
  write();
  O.saveOutreach({ auto: false });
});

test("the opening is something their website has: never a missing feature, never “Your website…”, and no treatment their website doesn't name", async () => {
  mock.timers.setTime(Date.parse("2027-04-05T15:00:00Z")); // a Monday, after every earlier test's clock
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  facts();
  const refused = async (name: string, x: object, why: RegExp) => {
    write(x);
    const id = lead(name);
    await go(11);
    assert.match(O.get(id).warning ?? "", why, JSON.stringify(O.get(id)));
    assert.equal(O.get(id).body, undefined);
    O.change(id, { skip: "Test data" });
  };
  await refused("Lack Eyes", { fact: "Your website has no contact form.", quote: "We offer children's eye tests every Saturday." }, /never something it lacks/);
  await refused("Site Eyes", { fact: "Your website mentions children's eye tests every Saturday." }, /Don't start with “Your website”/);
  await refused("Topaz Eyes", { ask: "Do parents ask about hearing tests online or by phone?" }, /Don't mention hearing tests?: their website doesn't/);
  write();
});

test("the owner's note: the email is written again with it, checked, every version kept, and never sent on its own", async () => {
  const sent = server.delivered.length;
  const id = lead("Quetzal Eyes", { subject: "Old test subject", body: "Old test body", readyAt: new Date().toISOString(), sendAt: new Date(Date.now() + 3600_000).toISOString() });
  const note = "Open with their second shop in Testford opened this spring, and keep it short";
  const asked: string[] = [];
  api.mail = (p) => (asked.push(p), { ...GOOD, fact: "Your second shop in Testford opened this spring.", quote: "second shop in Testford opened this spring" });
  assert.throws(() => A.startRewrite(id, "  ", "Test Owner"), /what to change/);
  const l = A.startRewrite(id, note, "Test Owner");
  assert.deepEqual([l.state, l.readyAt, l.sendAt, l.rewriting?.note], ["drafted", undefined, undefined, note]); // held at once: the old version can't go out meanwhile
  assert.deepEqual(l.versions?.map((v) => [v.by, v.body]), [["Studio", "Old test body"]]);
  assert.throws(() => A.startRewrite(id, note, "Test Owner"), /being rewritten already/);
  for (let i = 0; i < 400 && O.get(id).rewriting; i++) await new Promise((r) => setTimeout(r, 50));
  const x = O.get(id);
  assert.equal(x.rewriting, undefined, x.rewriteError);
  assert.match(asked[0], /<owner-note-[\w-]+>\nOpen with their second shop/);
  assert.equal(x.versions?.length, 2);
  assert.deepEqual([x.versions![1].by, x.versions![1].note, x.versions![1].unverified], ["Test Owner", note, ["Your second shop in Testford opened this spring."]]);
  assert.match(x.body!, /second shop in Testford/);
  assert.match(x.warning!, /Owner-supplied, not verified on site/);
  assert.deepEqual([x.state, x.heldWhy, x.edited, x.readyAt], ["drafted", A.REWRITTEN, true, undefined]);
  await go();
  assert.equal(O.get(id).state, "drafted"); // waits for the owner: never sent after a rewrite
  assert.equal(server.delivered.length, sent);
  const c = O.corrections(O.all());
  assert.deepEqual(c.map((k) => k.kind).sort(), ["Shorter or simpler", "The opening line"]);
  assert.equal(c[0].last.leadId, id);
  write();
});

test("a note that names one service asks for it; a note that says what not to offer doesn't", () => {
  const p = { service: "website" as const, offer: "Website refresh", why: "Test data", industry: "clinic" as const, angle: "x" };
  assert.equal(A.askedFor(p, "SEO ki bajaye offer karo... actually offer local search").service, "local_seo");
  assert.equal(A.askedFor(p, "don't offer SEO").service, "website");
  assert.equal(A.askedFor(p, "offer SEO or Shopify").service, "website"); // two: Studio's choice stays
  assert.equal(A.askedFor({ ...p, kind: "partner" }, "offer SEO").service, "website");
});

test("an opening on their careers page beats every other signal: the email names the role and offers help while they hire", async () => {
  const cheerio = await import("cheerio");
  const C = await import("../src/company/careers.ts");
  const at = (html: string) => C.openingOn(cheerio.load(html));
  assert.deepEqual(at("<h2>Current vacancies</h2><ul><li>Marketting Intern - London</li><li>Dental Nurse</li></ul>"), { role: "Marketing Intern", kind: "marketing", service: "social" });
  assert.equal(at("<h3>Front-end Developer (Shopify)</h3>")?.role, "Front-end Developer");
  assert.equal(at("<li>Receptionist</li>")?.service, "chat_booking");
  assert.equal(at("<li>Bookkeeper</li>")?.service, undefined); // DouzeSuite work: never offered to US or UK businesses
  assert.equal(at("<nav><a>Marketing</a></nav><p>Do you love marketing? Join us!</p>"), undefined); // not a job title
  const link = (html: string) => C.careersLink(cheerio.load(html), "https://kestrel.example/", (h) => h.endsWith("kestrel.example"));
  assert.equal(link('<a href="/blog">Blog</a><a href="/careers">Careers</a>'), "https://kestrel.example/careers");
  assert.equal(link('<a href="https://www.linkedin.com/company/x/jobs">Jobs</a><a href="/recent-jobs">Jobs we\'ve completed</a>'), undefined); // other sites, and a trade's past work

  sites["kestrel.example"] = page("Kestrel Eyes", '<a href="/join-us">Join our team</a>');
  sites["kestrel.example/join-us"] = "<html><body><h1>Work with Kestrel Eyes</h1><h2>Open roles</h2><ul><li>Social Media Assistant</li></ul></body></html>";
  const site = await S.readSite("https://kestrel.example");
  assert.deepEqual([site.signals?.hiring?.role, site.signals?.hiring?.service, site.signals?.hiring?.url], ["Social Media Assistant", "social", "https://kestrel.example/join-us"]);
  assert.match(site.text, /Their careers page:\nWork with Kestrel Eyes/);
  const id = lead("Kestrel Eyes");
  const asked: string[] = [];
  api.mail = (p) => (asked.push(p), { ...GOOD, fact: "Saw the Social Media Assistant role on your careers page.", quote: "Work with Kestrel Eyes" });
  const r = await A.prepare(O.get(id), true);
  assert.ok(!("skip" in r));
  if ("skip" in r) return;
  assert.equal(r.w.pitch?.service, "social");
  assert.equal(r.w.pitch?.role, "Social Media Assistant");
  assert.match(r.w.pitch!.why, /careers page lists a Social Media Assistant opening, so the offer is to cover that work until they've hired/);
  assert.match(asked[0], /careers page lists a Social Media Assistant opening\. Open with it/);
  assert.match(asked[0], /Never suggest they don't hire/);
  assert.doesNotMatch(asked[0], /The service: /); // the first email never names the offer
  assert.match(r.w.body!, /Saw the Social Media Assistant role on your careers page\./);
  write();
  await assert.rejects(A.prepare(O.get(id), true), /Open with the Social Media Assistant opening/); // an opening line that skips the role is refused
  sites["kestrel.example/join-us"] = "<html><body><h1>Work with Kestrel Eyes</h1><p>No openings right now. Check back soon for new roles at our clinic and team.</p></body></html>";
  write();
  const later = await A.prepare(O.get(id), true); // read again at write time: the role is gone, so it isn't the offer any more
  assert.ok(!("skip" in later) && !later.w.pitch?.role && !later.w.signals?.hiring);
});

test("send times are spread over the working day: 100 a day is one every 4 minutes, never closer than 30 seconds or further than 5 minutes", () => {
  assert.deepEqual([A.spread(100), A.spread(1000), A.spread(2)], [240_000, 30_000, 300_000]);
});

test("when today's tries are used up, the Writer keeps writing and books the email into the next working day's office hours", async () => {
  mock.timers.setTime(Date.parse("2027-04-12T15:00:00Z")); // a Monday, 11:00 in Ohio, after the wait an earlier test left
  O.saveOutreach({ dailyLimit: 200, autoLimit: 1, auto: true, autoWrite: true });
  assert.equal(O.outreachSettings().dailyLimit, 200); // no fixed ceiling of 100 any more (owner, 8 Dec 2026)
  assert.equal(O.saveOutreach({ dailyLimit: 5000 }).dailyLimit, 5000); // no maximum (owner, 8 Dec 2026)
  assert.throws(() => O.saveOutreach({ dailyLimit: -1 }), /0 or more/);
  O.saveOutreach({ dailyLimit: 200 });
  const day = S2.today();
  const { setLimits } = await import("../src/core/limits.ts");
  setLimits({ "outreach.writePerDay": 2 }, "test"); // a sending day takes at most this many tries ("Emails written a day")
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  for (const n of ["Umber Eyes", "Vireo Eyes"]) O.change(lead(n), { forDay: day, autoAt: yesterday, skip: "Test data" }); // today's 2 tries, written ahead yesterday
  const id = lead("Wren Eyes");
  write();
  facts();
  await go();
  const later = O.all().filter((x) => (x.readyAt || x.sentAt) && x.forDay && x.forDay > day); // written for the next working day, not passed over
  assert.ok(later.length, JSON.stringify([day, O.all().filter((x) => x.name === "Kestrel Eyes").map((x) => [x.state, x.readyAt, x.forDay, x.sendAt, x.skip]), O.pipeline.health?.().find((h) => h.agent === "Writer")?.line]));
  assert.match(O.pipeline.health?.().find((h) => h.agent === "Writer")?.line ?? "", /^Wrote .+'s email\. Picking the next lead\.$/);
  // "Emails written a day" also caps the day's writing: with 1, the email written above is today's last
  setLimits({ "outreach.writePerDay": 1 }, "test");
  const ready = O.all().filter((x) => x.readyAt).length;
  lead("Yarrow Eyes");
  write();
  facts();
  await go();
  assert.equal(O.all().filter((x) => x.readyAt).length, ready);
  assert.match(O.pipeline.health?.().find((h) => h.agent === "Writer")?.line ?? "", /Today's limit of 1 emails is reached/);
  O.saveOutreach({ dailyLimit: 20, autoLimit: 10 });
  setLimits({ "outreach.writePerDay": null }, "test");
});

test("at night, only emails Studio can book are written: an unconfirmed UK business gets no turn", async () => {
  mock.timers.setTime(Date.parse("2027-04-14T01:00:00Z")); // a Wednesday: 2 at night in London, 9 in the evening in Ohio
  O.saveOutreach({ dailyLimit: 200, autoLimit: 100, auto: true, autoWrite: true });
  const xerus = lead("Xerus Eyes", { country: "UK", region: undefined, company: "Xerus Eyes Ltd", ukCheck: { at: new Date().toISOString(), ok: false, why: "Test data" } });
  lead("Yak Eyes");
  lead("Zebu Eyes");
  write();
  facts();
  const since = new Date().toISOString();
  for (let i = 0; i < 3; i++) await go(2);
  const order = O.all().filter((x) => x.autoAt && x.autoAt >= since).sort((a, b) => a.autoAt!.localeCompare(b.autoAt!)).map((x) => x.forDay?.startsWith("owner:") ? "manual" : "booked");
  assert.ok(!order.includes("manual") && order.length >= 2, JSON.stringify(order));
  assert.equal(O.get(xerus).autoAt, undefined);
});

test("when the owner raises the day's lead number after it was reached, the Finder carries on the same day", async () => {
  db.setSetting("companyLeadDay", JSON.stringify({ day: S2.today(), visits: 100, found: 5, filled: 0, done: true }));
  O.saveOutreach({ leadTarget: 5 });
  await A.research();
  assert.equal(A.leadDay().done, true); // the number is reached: stays stopped
  O.saveOutreach({ leadTarget: 10 });
  await A.research();
  assert.notEqual(A.leadDay().done, true);
  O.saveOutreach({ leadTarget: 1000 });
});

test("with few leads left to write to, the Finder keeps going past the day's numbers until there are enough", async () => {
  db.setSetting("companyLeadDay", JSON.stringify({ day: S2.today(), visits: 999_999, found: 5, filled: 0, done: true }));
  O.saveOutreach({ leadTarget: 5 });
  await A.research();
  assert.equal(A.leadDay().done, true); // enough leads left (the refill is off): stays stopped
  const left = A.leadsLeft(true);
  db.setSetting("limit:finder.refillBelow", String(left + 1));
  mock.timers.setTime(Date.now() + 6_000); // past the 5-second cache of the limits
  await A.research();
  assert.notEqual(A.leadDay().done, true); // fewer than the threshold: it starts again, though the day's number and websites are used up
  db.setSetting("limit:finder.refillBelow", "0");
  mock.timers.setTime(Date.now() + 6_000);
  O.saveOutreach({ leadTarget: 1000 });
});

test("the pipeline page shows the day's goal against the send limit and the yield per day", () => {
  db.setSetting("limit:outreach.sendGoal", "250");
  O.saveOutreach({ dailyLimit: 100, auto: false });
  const v = O.leads({});
  assert.equal(v.goal.goal, 250);
  assert.equal(v.goal.sendCap, 100); // the page then says to raise it in Sending; Studio doesn't change it
  const today = v.days.find((d) => d.day === S2.today())!;
  for (const k of ["found", "usable", "written", "dropped", "booked"] as const) assert.equal(typeof today[k], "number");
  assert.ok(today.usable <= today.found);
  assert.ok(today.booked <= today.written);
  assert.equal(v.goal.ahead[0].day, S2.today());
  assert.equal(v.goal.ahead.length, 3); // today and 'Keep booked ahead' (2) days after
});

test("several emails are written at once (Settings → Limits), each lead once, and a lead with nothing to offer is dropped without being read again", async () => {
  mock.timers.setTime(Date.parse("2027-04-19T15:00:00Z")); // a Monday, 11:00 in Ohio
  O.saveOutreach({ dailyLimit: 200, autoLimit: 100, auto: true, autoWrite: true });
  db.setSetting("limit:outreach.writeAtOnce", "3");
  const ids = ["Agouti Eyes", "Bongo Eyes", "Civet Eyes"].map((n) => lead(n));
  const dull = lead("Dingo Eyes", { signals: { ...noSig(), pages: 2, instagram: "x", facebook: "x", pixel: true, analytics: "Google Analytics", booking: "Calendly", chat: "Tidio", blog: true, newsletter: "Klaviyo", reviews: "Judge.me", schema: true, description: true, https: true, viewport: true, contactForm: true } });
  write();
  facts();
  const reads = visited.length;
  await go(2);
  const done = O.all().filter((x) => x.autoAt && x.autoAt >= new Date(Date.now() - 3 * 60_000).toISOString());
  assert.ok(done.length >= 3, JSON.stringify(done.map((x) => x.name)));
  assert.equal(new Set(done.map((x) => x.id)).size, done.length);
  const d = O.get(dull);
  if (d.autoAt) assert.match(d.skip ?? "", /Nothing on their website points/); // dropped from what the Finder saw
  assert.ok(!visited.slice(reads).includes("dingo.example"));
  db.setSetting("limit:outreach.writeAtOnce", "1");
  void ids;
});

test("a company number without its leading zeros or its SC is still found on the register", async () => {
  const U = await import("../src/company/uk-register.ts");
  assert.deepEqual(U.numbersOnSite("Company no. 5000696"), ["05000696"]);
  assert.deepEqual(U.numbersOnSite("Company no. 738707"), ["00738707", "SC738707", "NI738707"]);
  assert.deepEqual(U.numbersOnSite("Company no. 00738707 (on their website)"), ["00738707", "SC738707", "NI738707"]);
  assert.deepEqual(U.numbersOnSite("Company no. SC123456"), ["SC123456"]);
  const reg = (no: string) => ({ no, name: "Test Data Optometry Ltd", status: "active", type: "ltd", town: "Aberdeen" });
  assert.equal(U.decide({ name: "Test Data Optometry", city: "Aberdeen", company: "Company no. 738707" }, [reg("SC738707")])?.no, "SC738707");
  assert.equal(U.decide({ name: "Test Data Optometry", city: "Frome", company: "Company no. 2180315" }, [reg("02180315")])?.no, "02180315");
});

test("warm-up: with Settings → Limits → Warm up on social first above 0, a lead with social profiles gets no email until the days have passed", async () => {
  mock.timers.setTime(Date.parse("2027-05-03T15:00:00Z")); // a Monday, after every earlier test's clock
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  O.saveOutreach({ dailyLimit: 200, autoLimit: 100, auto: true, autoWrite: true });
  write();
  facts();
  sites["warm.example"] = page("Warm Eyes", '<a href="https://www.instagram.com/testdata.warm/">Instagram</a>');
  const id = lead("Warm Eyes");
  db.setSetting("limit:outreach.warmUpDays", "14");
  const r = await A.prepare(O.get(id));
  assert.ok("warm" in r && /instagram\.com/.test(r.warm.instagram ?? ""));
  assert.ok("w" in (await A.prepare(O.get(id), true))); // the owner's own "Draft email" is never held for warm-up
  await go();
  const l = O.get(id);
  assert.ok(l.warmUntil && Date.parse(l.warmUntil) - Date.now() >= 13 * 86400_000, JSON.stringify(l));
  assert.deepEqual([l.state, l.body, l.readyAt], ["new", undefined, undefined]);
  assert.match(l.warm?.instagram ?? "", /instagram\.com/);
  mock.timers.setTime(Date.parse(l.warmUntil!) + 3600_000);
  for (let i = 0; i < 6 && !O.get(id).body; i++) await go(11);
  assert.ok(O.get(id).body, O.get(id).warning); // warmed up: written as usual, never warmed again
  db.setSetting("limit:outreach.warmUpDays", "0");
  O.saveOutreach({ auto: false });
});

test("A/B test: the first email takes turns between a question about them and an offer to send ideas, and Insights counts replies by style", async () => {
  mock.timers.setTime(Date.parse("2027-05-24T15:00:00Z")); // a Monday, after every earlier test's clock
  for (const l of O.all("new")) O.change(l.id, { skip: "Test data" });
  O.saveOutreach({ dailyLimit: 200, autoLimit: 100, auto: true, autoWrite: true });
  facts();
  const OFFER = { ...GOOD, ask: "Want me to send over two ideas on weekend bookings for parents?" };
  // style B: an offer to send ideas, never a call, a price or the service's name; the checker taking it for an offer doesn't hold it
  W.rules.style = "offer";
  let n = 0;
  const asked: string[] = [];
  api.mail = (p) => (asked.push(p), n++ ? OFFER : { ...OFFER, ask: "Want me to send a price for this?" });
  api.facts = (p) => ({ sentences: [...p.matchAll(/^(\d+)\. (.*)$/gm)].map((m) => ({ n: Number(m[1]), aboutThem: /^Your/.test(m[2]) ? "yes" : "no", quote: /^Your/.test(m[2]) ? "We offer children's eye tests every Saturday." : "", offer: /^Want me/.test(m[2]) ? "yes" : "no", offered: "yes", haveIt: "no" })) });
  const b = lead("Offer Eyes");
  await go();
  assert.match(O.get(b).warning ?? "", /not a call, demo, price or proposal/);
  O.change(b, { autoAt: undefined });
  await go(11);
  const sent = O.get(b);
  assert.equal(sent.state, "sent", sent.warning);
  assert.equal(sent.style, "offer");
  assert.match(sent.body!, /\n\nWant me to send over two ideas on weekend bookings for parents\?$/);
  assert.match(asked[0], /style B/);
  // the next lead with no style pinned gets the style used least
  W.rules.style = undefined;
  assert.equal(O.nextStyle(), (O.all().filter((l) => l.style === "offer").length < O.all().filter((l) => l.style === "ask").length) ? "offer" : "ask");
  W.rules.style = "ask";
  facts();
  write();
  const stats = O.pitchStats(O.all()).filter((p) => p.by === "style");
  assert.ok(stats.some((p) => p.key === "offer" && p.sent >= 1));
  assert.ok(stats.some((p) => p.key === "ask" && p.sent >= 1));
  O.saveOutreach({ auto: false });
});

test("a mail server's \"try again later\" doesn't switch sending off: the email keeps its place and goes on a later turn", async () => {
  on();
  facts();
  write();
  server.busy = 1;
  const id = lead("Busy Eyes");
  await go();
  assert.equal(O.outreachSettings().auto, true, O.outreachSettings().stopped);
  assert.notEqual(O.get(id).state, "drafted", JSON.stringify(O.get(id)));
  assert.notEqual(O.get(id).state, "sent");
  server.busy = 0;
  for (let i = 0; i < 8 && O.get(id).state !== "sent"; i++) await go(5);
  assert.equal(O.get(id).state, "sent", JSON.stringify(O.get(id)));
});
