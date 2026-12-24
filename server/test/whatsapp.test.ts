// WhatsApp chats: the webhook handshake and signature, answers from the brand's site and from saved facts, the checks before
// sending, team replies pausing the bot, duplicates, outages, limits, connecting the number and the inbox. Meta, Google and
// the brand's site are stubbed; nothing real is called.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "whatsapp-test-"));
process.env.DATA_DIR = DATA;
process.env.WHATSAPP_QUIET_MS = "0";
process.env.SERVER_URL = "https://studio.example.test";
const W = await import("../src/whatsapp.ts");
const db = await import("../src/db.ts");
const express = (await import("express")).default;

const SECRET = "test-app-secret";
const PHONE = "1000000001";
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
let sent: any[] = [];
let overrides: any[] = [];
let logged: any[] = [];
let askedFor: [string, string][] = [];
let drafts: any[] = [];
let aiCalls: any[] = [];
let claudeCalls: any[] = [];
let claudeDrafts: any[] = [];
let siteDown = false;
let failures: any[] = [];
let metaDown = false;
let onAi: (() => unknown) | undefined;
let server: any;
let url = "";
let n = 0;
const brand = (name: string) => db.saveBrand({ id: name.toLowerCase().replace(" ", "-"), name, createdAt: new Date().toISOString(), status: "ready" } as any).id;
let site = "";
let facts = "";

before(async () => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const u = new URL(String(input));
    if (u.hostname === "127.0.0.1") return realFetch(input, init);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (u.hostname === "graph.facebook.com") {
      assert.equal(init.headers.authorization, "Bearer test-token");
      if (body?.webhook_configuration) return overrides.push(body.webhook_configuration), json({ success: true });
      if (u.pathname.endsWith("/messages")) return metaDown ? json({ error: { message: "token expired" } }, 401) : (sent.push(body), json({ messages: [{ id: `out-${sent.length}-${++n}` }] }));
      const media = u.pathname.split("/").at(-1)!.match(/^(pic|page|huge|evil|voice|noise)1$/)?.[1];
      if (media) return json({ url: `https://${media === "evil" ? "evil.example.test" : "lookaside.fbsbx.com"}/${media}`, mime_type: media === "voice" || media === "noise" ? "audio/ogg; codecs=opus" : media === "page" ? "text/html" : "image/jpeg", file_size: media === "huge" ? 90_000_000 : 8 });
      return json({ display_phone_number: "+92 300 0000000" });
    }
    if (u.hostname === "lookaside.fbsbx.com") {
      assert.equal(init.headers.authorization, "Bearer test-token");
      return new Response(u.pathname === "/noise" ? "NOISE" : "JPEGDATA");
    }
    if (u.hostname === "generativelanguage.googleapis.com") {
      if (!body) return json({});
      const audio = body.contents[0].parts[0].inlineData;
      if (audio) {
        assert.equal(audio.mimeType, "audio/ogg");
        const noise = Buffer.from(audio.data, "base64").toString() === "NOISE";
        return json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ clear: !noise, text: noise ? "" : "fees kitni hai" }) }] } }] });
      }
      aiCalls.push(body);
      await onAi?.();
      const d = drafts.shift();
      return d ? json({ candidates: [{ content: { parts: [{ text: JSON.stringify(d) }] } }] }) : json({}, 500);
    }
    if (u.hostname === "api.anthropic.com") {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer sk-ant-api03-test");
      claudeCalls.push(body);
      const d = claudeDrafts.shift();
      if (!d) return json({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low" } }, 400);
      return json({ id: "msg_1", type: "message", role: "assistant", model: body.model, stop_reason: d.stop ?? "end_turn", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: JSON.stringify(d) }], usage: { input_tokens: 1, output_tokens: 1 } });
    }
    if (u.hostname === "shop.example.test") {
      if (siteDown) return json({}, 503);
      const at = init.headers["x-studio-time"];
      assert.equal(init.headers["x-studio-signature"], crypto.createHmac("sha256", SECRET).update(`studio-bridge.${at}.${init.body}`).digest("hex"));
      if (body.do === "log") return logged.push(...body.messages), json({ ok: true });
      if (body.do === "failed") return failures.push(...body.messages), json({ ok: true });
      if (body.do === "followup") return json({ text: /not now/.test(body.history[0].body) ? null : "Still thinking about it?" });
      askedFor.push([body.do, body.contact]);
      const last = body.history.at(-1).body;
      if (body.do === "prepare") return json(last === "forwarded ad" ? { fixed: { text: "", silent: true } } : last === "menu" ? { fixed: { text: "MENU TEXT" } } : { system: "SITE RULES", turns: body.history.map((h: any) => ({ role: h.sender === "person" ? "user" : "model", text: h.body })), fallback: { text: "FALLBACK", alert: true } });
      return json(/bad/.test(body.draft.reply) ? { problem: "bad", note: " TRY AGAIN" } : { text: `${body.draft.reply} (checked)`, alert: body.draft.action === "team" });
    }
    throw new Error(`unexpected call to ${u.hostname}`);
  }) as any;
  site = brand("Site Brand");
  facts = brand("Facts Brand");
  W.saveAccount(site, { phoneNumberId: PHONE, bridgeUrl: "https://shop.example.test/api/bridge", token: "test-token", appSecret: SECRET, geminiKey: "k" });
  W.saveAccount(facts, { phoneNumberId: "1000000002", facts: "Delivery costs Rs 2,500. Site: https://facts.example.test/order", token: "test-token", appSecret: SECRET, geminiKey: "k" });
  const app = express();
  W.registerWhatsappWebhook(app);
  app.use(express.json());
  W.registerWhatsappRoutes(app, (req) => {
    if (req.get("x-actor") !== "dashboard") throw Object.assign(new Error("no"), { status: 403 });
    return "owner";
  });
  app.use((e: any, _q: any, res: any, _n: any) => void res.status(e.status ?? 500).json({ error: e.message }));
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  sent = []; overrides = []; logged = []; drafts = []; aiCalls = []; claudeCalls = []; claudeDrafts = []; siteDown = false; metaDown = false; onAi = undefined;
});

const post = (id: string, body: unknown, secret = SECRET) => {
  const raw = JSON.stringify(body);
  return realFetch(`${url}/api/whatsapp/webhook/${id}`, { method: "POST", headers: { "x-hub-signature-256": `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}` }, body: raw });
};
const wrap = (field: string, value: object, phone = PHONE) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ field, value: { metadata: { phone_number_id: phone }, ...value } }] }] });
const text = (from: string, body: string, extra: object = {}, phone = PHONE) =>
  wrap("messages", { contacts: [{ wa_id: from, profile: { name: "Test Person" } }], messages: [{ id: `in-${++n}`, from, type: "text", text: { body }, timestamp: String(Math.floor(Date.now() / 1000)), ...extra }] }, phone);
const echo = (to: string, body: string) => wrap("smb_message_echoes", { message_echoes: [{ id: `echo-${++n}`, to, type: "text", text: { body } }] });
/** Sends a webhook and waits until the chat is fully answered. */
async function deliver(id: string, body: any, contact?: string) {
  assert.equal((await post(id, body)).status, 200);
  if (contact) await W.answer(id, contact);
  for (let i = 0; i < 50 && db.db.prepare("SELECT 1 FROM wa_messages WHERE brand_id = ? AND synced = 0 AND handled = 1").get(site) && !siteDown; i++) await W.syncToSite(site), await new Promise((r) => setTimeout(r, 5));
}
const call = (method: string, p: string, body?: unknown) => realFetch(`${url}/api/brands/${p}`, { method, headers: { "content-type": "application/json", "x-actor": "dashboard" }, body: body ? JSON.stringify(body) : undefined });

test("handshake needs this brand's verify token", async () => {
  const token = W.getAccount(site)!.verifyToken;
  const get = (id: string, t: string) => realFetch(`${url}/api/whatsapp/webhook/${id}?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=42`);
  assert.equal(await (await get(site, token)).text(), "42");
  assert.equal((await get(site, "wrong")).status, 403);
  assert.equal((await get(facts, token)).status, 403);
  assert.equal((await get("nobody", token)).status, 403);
});

test("unsigned, wrongly signed and other numbers' messages are ignored", async () => {
  assert.equal((await post(site, text("923000000001", "hi"), "wrong")).status, 401);
  await deliver(site, text("923000000001", "hi", {}, "999"), "+923000000001");
  assert.equal(sent.length, 0);
});

test("answers with the site's rules and check, saves both sides and copies them to the site once", async () => {
  drafts = [{ reply: "Hello", action: "none" }];
  const body = text("923000000002", "price?");
  await deliver(site, body, "+923000000002");
  await deliver(site, body, "+923000000002"); // Meta delivers twice
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "923000000002");
  assert.equal(sent[0].text.body, "Hello (checked)");
  assert.equal(aiCalls[0].systemInstruction.parts[0].text, "SITE RULES");
  assert.deepEqual(logged.map((m) => [m.sender, m.body, m.alert]), [["person", "price?", null], ["bot", "Hello (checked)", null]]);
  assert.equal(logged[0].name, "Test Person");
});

test("messages sent one after the other get one reply that answers all of them", async () => {
  process.env.WHATSAPP_QUIET_MS = "80";
  try {
    drafts = [{ reply: "Both answered", action: "none" }, { reply: "Second", action: "none" }];
    await post(site, text("923000000171", "fees kitni hai?"));
    await new Promise((r) => setTimeout(r, 40));
    await post(site, text("923000000171", "aur mobile par ho jayega?"));
    await post(site, text("923000000171", "x", { type: "audio", audio: { id: "a1" }, text: undefined }));
    await W.answer(site, "+923000000171");
    assert.deepEqual(sent.map((m) => m.text.body), ["Both answered (checked)"]);
    assert.equal(aiCalls.length, 1);
    assert.equal(aiCalls[0].contents.at(-1).parts[0].text, "fees kitni hai?\naur mobile par ho jayega?");
    await W.syncToSite(site);
    assert.ok(logged.some((m) => m.body === "[audio]" && /Needs the team/.test(m.alert)));
    await W.answer(site, "+923000000171");
    assert.equal(sent.length, 1);
  } finally {
    process.env.WHATSAPP_QUIET_MS = "0";
  }
});

test("the site hears about a picture sent with the words, also when it comes while the reply is written", async () => {
  process.env.WHATSAPP_QUIET_MS = "80";
  try {
    const pic = (id: string) => ({ type: "image", image: { id }, text: undefined });
    drafts = [{ reply: "Thanks", action: "none" }];
    await post(site, text("923000000172", "here is my payment screenshot"));
    await post(site, text("923000000172", "x", pic("p1")));
    await W.answer(site, "+923000000172");
    assert.deepEqual(aiCalls[0].contents.map((c: any) => c.parts[0].text), ["[image]", "here is my payment screenshot"]);
    assert.equal(sent.length, 1);

    // Too late for the first run: its reply is dropped, and the next one knows about the picture.
    drafts = [{ reply: "No picture yet", action: "none" }, { reply: "Got it", action: "none" }];
    onAi = () => {
      onAi = undefined;
      return post(site, text("923000000173", "x", pic("p2")));
    };
    await post(site, text("923000000173", "payment kar di"));
    await W.answer(site, "+923000000173");
    await W.answer(site, "+923000000173");
    assert.deepEqual(sent.map((m) => m.text.body), ["Thanks (checked)", "Got it (checked)"]);
    assert.deepEqual(aiCalls.at(-1).contents.map((c: any) => c.parts[0].text), ["[image]", "payment kar di"]);
  } finally {
    process.env.WHATSAPP_QUIET_MS = "0";
    onAi = undefined;
  }
});

test("a voice note is written out and answered; one nobody can understand goes to the team", async () => {
  const note = (id: string) => text("923000000173", "x", { type: "audio", audio: { id }, text: undefined });
  drafts = [{ reply: "Fee answer", action: "none" }];
  await deliver(site, note("voice1"), "+923000000173");
  assert.equal(aiCalls[0].contents.at(-1).parts[0].text, "🎤 fees kitni hai");
  assert.deepEqual(sent.map((m) => m.text.body), ["Fee answer (checked)"]);
  assert.equal(logged.find((m) => m.sender === "person").body, "🎤 fees kitni hai");
  await deliver(site, note("noise1"), "+923000000173");
  assert.equal(aiCalls.at(-1).contents.at(-1).parts[0].text, "[audio]");
  await call("DELETE", `${site}/whatsapp/chats/${encodeURIComponent("+923000000173")}`);
});

test("the site is told who writes, each person by their own number only", async () => {
  askedFor = [];
  drafts = [{ reply: "One", action: "none" }, { reply: "Two", action: "none" }];
  await post(site, text("923000000174", "meri payment ka kya hua, 03000000175 se"));
  await W.answer(site, "+923000000174");
  await post(site, text("923000000175", "meri payment ka kya hua"));
  await W.answer(site, "+923000000175");
  assert.deepEqual(askedFor, [["prepare", "+923000000174"], ["finish", "+923000000174"], ["prepare", "+923000000175"], ["finish", "+923000000175"]]);
});

test("nothing is sent when the site says to stay quiet", async () => {
  await deliver(site, text("923000000172", "forwarded ad"), "+923000000172");
  assert.equal(sent.length, 0);
  assert.equal(db.db.prepare("SELECT handled FROM wa_messages WHERE contact = '+923000000172'").get()!.handled, 1);
});

test("a refused draft is written again, then the standard reply goes out and the team is told", async () => {
  drafts = [{ reply: "bad one", action: "none" }, { reply: "Good", action: "team" }];
  await deliver(site, text("923000000003", "refund"), "+923000000003");
  assert.equal(sent[0].text.body, "Good (checked)");
  assert.match(aiCalls[1].systemInstruction.parts[0].text, /TRY AGAIN/);
  assert.match(logged.find((m) => m.sender === "person").alert, /Needs the team/);
  drafts = [{ reply: "bad", action: "none" }, { reply: "bad", action: "none" }];
  await deliver(site, text("923000000003", "again"), "+923000000003");
  assert.equal(sent[1].text.body, "FALLBACK");
});

test("a team reply from the phone quiets the bot, and menu brings it back", async () => {
  drafts = [{ reply: "Hello", action: "none" }];
  await deliver(site, text("923000000004", "hi"), "+923000000004");
  sent = [];
  await deliver(site, echo("923000000004", "I will help you"));
  await deliver(site, text("923000000004", "ok"), "+923000000004");
  assert.equal(sent.length, 0);
  assert.ok(logged.some((m) => m.sender === "team" && m.body === "I will help you"));
  await deliver(site, text("923000000004", "menu"), "+923000000004");
  assert.equal(sent[0].text.body, "MENU TEXT");
});

test("the team answering while the reply is written wins", async () => {
  drafts = [{ reply: "Too late", action: "none" }];
  onAi = () => void W.receive(W.getAccount(site)!, echo("923000000005", "Team here"));
  await deliver(site, text("923000000005", "hello"), "+923000000005");
  assert.equal(sent.length, 0);
});

test("the site hears once about a message that couldn't be delivered, also after it was down", async () => {
  const status = (id: string, s: string, code?: number) => wrap("messages", { statuses: [{ id, status: s, recipient_id: "923000000088", ...(code && { errors: [{ code }] }) }] });
  siteDown = true;
  await deliver(site, status("st-1", "failed", 131026));
  await deliver(site, status("st-1", "failed", 131026));
  await deliver(site, status("st-2", "delivered"));
  await deliver(facts, wrap("messages", { statuses: [{ id: "st-3", status: "failed", recipient_id: "923000000088", errors: [{ code: 131026 }] }] }, "1000000002"));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(failures, []);
  siteDown = false;
  await W.syncToSite(site);
  await W.syncToSite(site);
  assert.deepEqual(failures, [{ contact: "+923000000088", code: 131026 }]);
  assert.equal(sent.length, 0);
});

test("hidden numbers are answered by user id; edits and reactions are not answered", async () => {
  drafts = [{ reply: "Hi", action: "none" }];
  const body: any = text("x", "hello", { from: undefined, from_user_id: "PK.123abc" });
  await deliver(site, body, "PK.123abc");
  assert.equal(sent[0].recipient, "PK.123abc");
  for (const type of ["reaction", "edit", "revoke", "system"]) await deliver(site, text("923000000006", "x", { type }), "+923000000006");
  assert.equal(sent.length, 1);
});

test("the site being down keeps the message open, and it is answered later", async () => {
  siteDown = true;
  await deliver(site, text("923000000007", "hello"), "+923000000007");
  assert.equal(sent.length, 0);
  siteDown = false;
  drafts = [{ reply: "Sorry for the wait", action: "none" }];
  await W.answer(site, "+923000000007");
  assert.equal(sent[0].text.body, "Sorry for the wait (checked)");
});

test("a failed send tells the team and shows on the page", async () => {
  metaDown = true;
  drafts = [{ reply: "Hi", action: "none" }];
  await deliver(site, text("923000000008", "hello"), "+923000000008");
  assert.match(logged.find((m) => m.sender === "person").alert, /couldn't send/);
  assert.match((await (await call("GET", `${site}/whatsapp`)).json()).lastError, /token expired/);
});

test("a reply cut off by a restart is reported and never sent twice", async () => {
  db.db.prepare("INSERT INTO wa_messages(brand_id, contact, ext_id, sender, body, at, handled) VALUES(?, '+923000000009', 'cut', 'person', 'hello', ?, 2)").run(site, new Date(Date.now() - 600_000).toISOString());
  await W.whatsappTick();
  assert.equal(sent.length, 0);
  assert.match(logged.find((m) => m.id === "cut").alert, /restarted/);
});

test("very old messages and endless chats get no automatic reply", async () => {
  await deliver(site, text("923000000010", "old", { timestamp: String(Math.floor(Date.now() / 1000) - 25 * 3600) }), "+923000000010");
  const add = db.db.prepare("INSERT INTO wa_messages(brand_id, contact, ext_id, sender, body, at, synced) VALUES(?, '+923000000011', ?, 'bot', 'x', ?, 1)");
  for (let i = 0; i < 60; i++) add.run(site, `loop-${i}`, new Date().toISOString());
  await deliver(site, text("923000000011", "loop"), "+923000000011");
  await deliver(site, text("923000000011", "loop"), "+923000000011");
  assert.equal(sent.length, 0);
  assert.equal(logged.filter((m) => /More than 60/.test(m.alert ?? "")).length, 1);
});

test("facts mode never sends a price or link that isn't in the facts", async () => {
  assert.equal(W.factsProblem("Delivery is Rs 2500, see facts.example.test/order.", "Delivery costs Rs 2,500. https://facts.example.test/order"), null);
  assert.match(W.factsProblem("Only Rs 999", "Rs 2,500")!, /number/);
  assert.match(W.factsProblem("See other-shop.com", "facts.example.test")!, /link/);
  drafts = [{ reply: "It costs Rs 999", action: "none" }, { reply: "Delivery costs Rs 2,500.", action: "none" }];
  await deliver(facts, text("923000000012", "delivery?", {}, "1000000002"), "+923000000012");
  assert.equal(sent[0].text.body, "Delivery costs Rs 2,500.");
});

test("connect points the number here, disconnect gives it back, and keys are never shown", async () => {
  const on = await (await call("POST", `${site}/whatsapp/connect`)).json();
  assert.equal(on.connected, true);
  assert.equal(overrides[0].override_callback_uri, `https://studio.example.test/api/whatsapp/webhook/${site}`);
  assert.equal(overrides[0].verify_token, W.getAccount(site)!.verifyToken);
  assert.doesNotMatch(JSON.stringify(on), /test-token|test-app-secret/);
  assert.doesNotMatch(JSON.stringify(db.db.prepare("SELECT * FROM wa_accounts").all()), /test-token|test-app-secret/);
  assert.equal((await realFetch(`${url}/api/brands/${site}/whatsapp/connect`, { method: "POST" })).status, 403);
  await call("POST", `${site}/whatsapp/disconnect`);
  assert.equal(overrides[1].override_callback_uri, "");
  siteDown = true;
  assert.equal((await call("POST", `${site}/whatsapp/connect`)).status, 502);
  assert.equal(overrides.length, 2, "a failed check never touches the number");
});

test("inbox: list, search, read, write, pause, delete", async () => {
  siteDown = false;
  await call("POST", `${site}/whatsapp/connect`);
  const list = await (await call("GET", `${site}/whatsapp/chats?q=price&pageSize=12`)).json();
  assert.equal(list.total, 1);
  const p = `${site}/whatsapp/chats/${encodeURIComponent("+923000000002")}`;
  const chat = await (await call("GET", p)).json();
  assert.equal(chat.messages.length, 2);
  assert.equal(chat.canWrite, true);
  assert.equal((await call("POST", `${p}/send`, { text: "From the team" })).status, 200);
  assert.equal(sent[0].text.body, "From the team");
  assert.ok((await (await call("GET", p)).json()).pausedUntil);
  await call("POST", `${p}/pause`, { on: false });
  assert.equal((await (await call("GET", p)).json()).pausedUntil, undefined);
  assert.equal((await call("POST", `${site}/whatsapp/chats/${encodeURIComponent("+923000000010")}/send`, { text: "late" })).status, 400);
  await call("DELETE", p);
  assert.equal((await call("GET", p)).status, 404);
  assert.equal((await (await call("GET", `${facts}/whatsapp/chats`)).json()).total, 1, "another brand's chats stay apart");
});

test("bot off saves messages without answering; site copies older than 30 days go", async () => {
  await call("POST", `${site}/whatsapp/bot`, { on: false });
  await deliver(site, text("923000000013", "anyone?"), "+923000000013");
  assert.equal(sent.length, 0);
  assert.ok(logged.some((m) => m.body === "anyone?"));
  db.db.prepare("UPDATE wa_messages SET at = ? WHERE contact = '+923000000013'").run(new Date(Date.now() - 31 * 86400_000).toISOString());
  await W.whatsappTick();
  assert.equal(db.db.prepare("SELECT 1 FROM wa_messages WHERE contact = '+923000000013'").get(), undefined);
});

test("follow-up time: the next day between 10am and 9pm, never after WhatsApp's 24 hours", () => {
  const at = (h: number) => h * 3600_000;
  const hour = (t: number) => Math.floor(t / 3600_000) % 24;
  const due = (asked: number) => { for (let t = asked; t < asked + 48; t += 0.25) if (W.followUpDue(at(asked), at(t), hour)) return t; };
  assert.equal(due(17), 24 + 11); // asked 5pm → 11am
  assert.equal(due(22.5), 24 + 16.5);
  assert.equal(due(9), 17); // tomorrow 10am would be too late
  assert.equal(due(3), 11);
  for (let h = 0; h < 24; h += 0.25) { const d = due(h); assert.ok(d && d - h < 23.5 && d % 24 >= 10 && d % 24 < 21, `asked at ${h}`); }
});

test("one follow-up to people who went quiet, never when the team has the chat or the site says no", async () => {
  const old = db.getSetting("timezone");
  const hourNow = new Date().getUTCHours();
  const shift = 14 - hourNow; // a fixed-offset zone where it is 2pm now
  db.setSetting("timezone", shift === 0 ? "UTC" : `Etc/GMT${shift > 0 ? "-" : "+"}${Math.abs(shift)}`);
  await call("POST", `${site}/whatsapp/bot`, { on: true });
  const asked = new Date(Date.now() - 20 * 3600_000).toISOString();
  const chat = (c: string, rows: [string, string, string?][]) => {
    db.db.prepare("INSERT INTO wa_contacts(brand_id, contact, first_at, last_at, last_person_at) VALUES(?, ?, ?, ?, ?)").run(site, c, asked, asked, asked);
    for (const [sender, body, alert] of rows) db.db.prepare("INSERT INTO wa_messages(brand_id, contact, ext_id, sender, body, alert, at, synced) VALUES(?, ?, ?, ?, ?, ?, ?, 1)").run(site, c, `f-${++n}`, sender, body, alert ?? null, asked);
  };
  chat("+923000000021", [["person", "price?"], ["bot", "Rs"]]);
  chat("+923000000022", [["person", "price?"], ["bot", "Rs"], ["team", "Call me"]]);
  chat("+923000000023", [["person", "refund", "Needs the team"], ["bot", "ok"]]);
  chat("+923000000024", [["person", "not now"], ["bot", "ok"]]);
  await W.whatsappTick();
  assert.equal(sent.length, 0, "off until it is switched on");
  await call("POST", `${site}/whatsapp/follow-up`, { on: true });
  await W.whatsappTick();
  await W.whatsappTick();
  assert.deepEqual(sent.map((m) => [m.to, m.text.body]), [["923000000021", "Still thinking about it?"]]);
  assert.equal((await call("POST", `${facts}/whatsapp/follow-up`, { on: true })).status, 400, "a brand without a site needs its own text");
  db.setSetting("timezone", old);
});

test("Claude writes the answers with the brand's own API key, and Google is the backup", async () => {
  await call("POST", `${site}/whatsapp/bot`, { on: true });
  const put = (claudeKey: string) => call("PUT", `${site}/whatsapp`, { claudeKey });
  const plan = await put("sk-ant-oat01-subscription");
  assert.equal(plan.status, 400, "a subscription token is refused");
  assert.equal(claudeCalls.length, 0);
  const broke = await put("sk-ant-api03-test");
  assert.equal(broke.status, 400);
  assert.match(((await broke.json()) as any).error, /credit balance is too low/);
  assert.equal(W.getAccount(site)!.secrets.claudeKey, undefined, "a key that doesn't work isn't saved");
  claudeDrafts = [{ reply: "hi" }];
  const ok = await put("sk-ant-api03-test");
  assert.equal(ok.status, 200);
  const shown = await ok.text();
  assert.match(shown, /"claudeKeySaved":true/);
  assert.ok(!shown.includes("sk-ant"), "the key is never shown");

  claudeCalls = [];
  claudeDrafts = [{ reply: "bad one", action: "none" }, { reply: "From Claude", action: "none" }];
  await deliver(site, text("923000000031", "price?"), "+923000000031");
  assert.equal(sent.at(-1).text.body, "From Claude (checked)");
  assert.equal(aiCalls.length, 0, "Google isn't asked");
  assert.equal(claudeCalls[0].system[0].text, "SITE RULES");
  assert.equal(claudeCalls[1].system[1].text, "TRY AGAIN");
  assert.deepEqual(claudeCalls[0].messages.at(-1), { role: "user", content: "price?" });

  drafts = [{ reply: "From Google", action: "none" }];
  await deliver(site, text("923000000032", "price?"), "+923000000032");
  assert.equal(sent.at(-1).text.body, "From Google (checked)");
  claudeDrafts = [{ reply: "half", stop: "refusal" }];
  await deliver(site, text("923000000033", "price?"), "+923000000033");
  assert.equal(sent.at(-1).text.body, "FALLBACK");
  assert.match(W.getAccount(site)!.lastError ?? "", /standard reply was sent.*Claude/);
  claudeDrafts = [{ reply: "Back", action: "none" }];
  await deliver(site, text("923000000034", "price?"), "+923000000034");
  assert.equal(W.getAccount(site)!.lastError, undefined);
});

test("a Claude key in the Google field is used for Claude and never sent to Google", async () => {
  const misplaced = brand("Misplaced Key");
  W.saveAccount(misplaced, { phoneNumberId: "1000000003", facts: "Open daily", token: "test-token", appSecret: SECRET, geminiKey: "sk-ant-api03-test" });
  const s = W.getAccount(misplaced)!.secrets;
  assert.equal(s.claudeKey, "sk-ant-api03-test");
  assert.equal(s.geminiKey, undefined);
  W.saveAccount(misplaced, { facts: "Open daily, 9 to 5" });
  assert.equal(W.getAccount(misplaced)!.secrets.claudeKey, "sk-ant-api03-test", "and it stays after the next save");
  const other = brand("Other Prefix");
  W.saveAccount(other, { phoneNumberId: "1000000004", facts: "Open daily", token: "test-token", appSecret: SECRET, geminiKey: "sk-ant-usr-test" });
  assert.equal(W.getAccount(other)!.secrets.claudeKey, "sk-ant-usr-test", "Console keys can start with sk-ant-usr");
  assert.equal((await call("PUT", `${misplaced}/whatsapp`, { geminiKey: "sk-ant-api03-test" })).status, 400);
});

test("old chats from the phone are saved with their own time, never answered, and copied to the site", async () => {
  const person = "923000000071";
  const at = (minutes: number) => String(Math.floor(Date.now() / 1000) - minutes * 60);
  const part = (value: any) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "history", value: { metadata: { phone_number_id: PHONE, display_phone_number: "923000000000" }, ...value } }] }] });
  const thread = (id: string, messages: any[]) => part({ history: [{ metadata: { phase: 0, chunk_order: 1, progress: 100 }, threads: [{ id, context: { wa_id: id }, messages }] }] });
  const msg = (from: string, id: string, minutes: number, body: string) => ({ from, id, timestamp: at(minutes), type: "text", text: { body }, history_context: { status: "READ" } });

  claudeDrafts = [{ reply: "Live answer", action: "none" }];
  await deliver(site, text(person, "live question"), `+${person}`);
  const sentBefore = sent.length;
  logged = [];
  const old = [
    msg(person, "h1", 300, "I saw your ad"),
    msg("923000000000", "h2", 290, "Welcome!"),
    { from: person, id: "h3", timestamp: at(280), type: "media_placeholder", history_context: { status: "READ" } },
    msg(person, "h4", 60 * 24 * 40, "too old"),
    msg(person, "h5", 0, "live question"), // the live one again, under another id
  ];
  assert.equal((await post(site, thread(person, old))).status, 200);
  assert.equal((await post(site, thread(person, old))).status, 200, "the same part twice");
  await W.syncToSite(site);
  const chat = await (await call("GET", `${site}/whatsapp/chats/${encodeURIComponent(`+${person}`)}`)).json();
  assert.deepEqual(chat.messages.map((m: any) => `${m.sender}:${m.body}`), ["person:I saw your ad", "team:Welcome!", "person:[media]", "person:live question", "bot:Live answer (checked)"]);
  assert.equal(chat.pausedUntil, undefined);
  assert.equal(sent.length, sentBefore, "nobody gets a reply to an old message");
  assert.deepEqual(logged.filter((m) => m.old).map((m) => [m.id, m.sender, m.alert]), [["h1", "person", null], ["h2", "team", null], ["h3", "person", null]]);
  assert.ok(Date.parse(logged.find((m) => m.id === "h1").at) < Date.now() - 4 * 3600_000);

  // the photo's caption comes later, also for one the business sent: it must not pause the bot
  await post(site, part({ messages: [{ from: person, id: "h3", type: "image", image: { caption: "my work" }, timestamp: at(280) }], message_echoes: [{ to: person, id: "x9", type: "image", image: {} }] }));
  const after = await (await call("GET", `${site}/whatsapp/chats/${encodeURIComponent(`+${person}`)}`)).json();
  assert.equal(after.messages[2].body, "[image] my work");
  assert.equal(after.pausedUntil, undefined);

  // the next question is answered with the old chat in mind, and is the last turn
  claudeDrafts = [{ reply: "Again", action: "none" }];
  await deliver(site, text(person, "and the price?"), `+${person}`);
  const turns = claudeCalls.at(-1).messages;
  assert.match(JSON.stringify(turns[0]), /I saw your ad/);
  assert.match(JSON.stringify(turns.at(-1)), /and the price\?/);

  // someone only in the old chats: shown in the inbox, but WhatsApp allows no free message to them
  await post(site, thread("923000000072", [msg("923000000072", "h6", 30, "Is it online?")]));
  const other = await (await call("GET", `${site}/whatsapp/chats/${encodeURIComponent("+923000000072")}`)).json();
  assert.equal(other.canWrite, false);
  await post(site, part({ history: [{ errors: [{ code: 2593109, message: "off", error_data: { details: "History sharing is turned off by the business" } }] }] }));
  assert.match(W.getAccount(site)!.lastError ?? "", /History sharing is turned off/);
});

test("pictures and files are fetched once, shown only for their own brand, and removed with the chat", async () => {
  const person = "923000000081";
  const file = (type: string, id: string, extra: object = {}) =>
    wrap("messages", { messages: [{ id: `in-${++n}`, from: person, type, [type]: { id, ...extra }, timestamp: String(Math.floor(Date.now() / 1000)) }] });
  const chat = async () => (await (await call("GET", `${site}/whatsapp/chats/${encodeURIComponent(`+${person}`)}`)).json()).messages.filter((m: any) => m.media);
  const until = async (ok: (m: any[]) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const m = await chat();
      if (ok(m)) return m;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`still ${JSON.stringify(await chat())}`);
  };
  await deliver(site, file("image", "pic1", { caption: "payment" }), `+${person}`);
  const [pic] = await until((m) => m[0]?.media.state === "show");
  assert.equal(pic.body, "[image] payment");
  const got = await call("GET", `${site}/whatsapp/media/${pic.id}`);
  assert.equal(got.headers.get("content-type"), "image/jpeg");
  assert.match(got.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.equal(await got.text(), "JPEGDATA");
  assert.equal((await call("GET", `${facts}/whatsapp/media/${pic.id}`)).status, 404, "another brand can't open it");
  const dir = path.join(DATA, "whatsapp-media");
  assert.equal(fs.readdirSync(dir).length, 1);

  // a web page sent as a file is only ever a download
  await deliver(site, file("document", "page1", { filename: "bill.html" }), `+${person}`);
  const doc = (await until((m) => m[1]?.media.state === "download"))[1];
  const dl = await call("GET", `${site}/whatsapp/media/${doc.id}`);
  assert.equal(dl.headers.get("content-type"), "application/octet-stream");
  assert.match(dl.headers.get("content-disposition") ?? "", /^attachment; filename="?bill\.html"?$/);

  // too large, and an address that isn't Meta's (the token must not go there)
  await deliver(site, file("video", "huge1"), `+${person}`);
  await until((m) => m[2]?.media.state === "missing");
  await deliver(site, file("image", "evil1"), `+${person}`);
  await new Promise((r) => setTimeout(r, 30));
  for (let i = 0; i < 6; i++) await W.whatsappTick();
  assert.equal((await chat())[3].media.state, "missing");
  assert.equal(fs.readdirSync(dir).length, 2);

  await call("DELETE", `${site}/whatsapp/chats/${encodeURIComponent(`+${person}`)}`);
  assert.equal(fs.readdirSync(dir).length, 0);
});

test("when the team writes first, the bot answers the reply; a team reply to a question still pauses it", async () => {
  const person = "923000000091";
  await post(site, echo(person, "Salam, you asked about the course"));
  drafts = [];
  claudeDrafts = [{ reply: "Happy to help", action: "none" }, { reply: "never sent", action: "none" }];
  await deliver(site, text(person, "yes, the price?"), `+${person}`);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text.body, "Happy to help (checked)");
  assert.match(JSON.stringify(claudeCalls[0].messages), /you asked about the course/, "the bot knows what the team wrote");
  await post(site, echo(person, "I will call you"));
  await deliver(site, text(person, "ok"), `+${person}`);
  assert.equal(sent.length, 1);
});

test("old chats can start from a chosen day", async () => {
  const id = "923000000095";
  const ago = (hours: number) => Math.floor(Date.now() / 1000) - hours * 3600;
  const ask = (from: unknown) => call("POST", `${site}/whatsapp/history`, { from });
  await call("POST", `${site}/whatsapp/connect`);
  assert.equal((await ask("not a date")).status, 400);
  assert.equal((await ask(new Date(Date.now() + 86_400_000).toISOString())).status, 400);
  assert.equal((await ask(new Date(Date.now() - 10 * 3600_000).toISOString())).status, 200);
  const msg = (mid: string, hours: number) => ({ from: id, id: mid, timestamp: String(ago(hours)), type: "text", text: { body: mid } });
  await post(site, wrap("history", { history: [{ threads: [{ id, messages: [msg("before-the-day", 11), msg("on-the-day", 9)] }] }] }));
  const chat = await (await call("GET", `${site}/whatsapp/chats/${encodeURIComponent(`+${id}`)}`)).json();
  assert.deepEqual(chat.messages.map((m: any) => m.body), ["on-the-day"]);
});

test("Furqan's question with four numbers doesn't pause the bot, any other message by hand does", async () => {
  const ask = "Assalam o Alaikum Test! Main Furqan, Saqqa Academy se. Aap ne course ka form bhara tha, lekin payment abhi baqi hai. Kis wajah se ruke hue hain?\n\n1. Fees\n2. Pehle kaam dekhna hai\n3. Payment ka tareeqa samajh nahi aaya\n4. Abhi time nahi\n\nSirf number likh dein.";
  const from = "923000000400";
  drafts = [{ reply: "Hello", action: "none" }, { reply: "Reason one", action: "none" }, { reply: "Never", action: "none" }];
  await deliver(site, text(from, "hi"), `+${from}`);
  await deliver(site, echo(from, ask));
  assert.deepEqual(logged.at(-1).body, ask);
  await deliver(site, text(from, "1"), `+${from}`);
  assert.equal(sent.at(-1).text.body, "Reason one (checked)");
  const count = sent.length;
  await deliver(site, echo(from, `${ask} Call me.`));
  await deliver(site, text(from, "2"), `+${from}`);
  assert.equal(sent.length, count);
});
