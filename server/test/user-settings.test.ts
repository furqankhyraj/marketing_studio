// Personal settings: each login's own token and defaults, sealed at rest, shown only as the last 4 characters, never
// logged, falling back to the company value, and used by background jobs for the brand's owner.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "user-settings-test-"));
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "PEXELS_API_KEY"]) delete process.env[k];

const db = await import("../src/db.ts");
const U = await import("../src/core/user-settings.ts");
const express = (await import("express")).default;

// fake values made up for this test, shaped like the real thing
const TOKEN_A = `sk-ant-oat01-${"a".repeat(40)}TSTA`;
const TOKEN_B = `sk-ant-oat01-${"b".repeat(40)}TSTB`;
const COMPANY = `sk-ant-oat01-${"c".repeat(40)}COMP`;
const OWNER = { id: "u-test-owner", role: "owner" as const };
const MEMBER = { id: "u-test-member", role: "member" as const };
const at = new Date().toISOString();
db.setSetting("ownerUserId", OWNER.id);
db.setSetting("claudeOauthToken", COMPANY);
db.setSetting("voice", "gemini:Charon");
db.saveBrand({ id: "b-member", name: "Test brand", ownerId: MEMBER.id, analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);
db.saveBrand({ id: "b-legacy", name: "Old brand", analysisStatus: "done", igConnected: false, createdAt: at, updatedAt: at } as any);

const logged: string[] = [];
const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };
for (const k of Object.keys(orig) as (keyof typeof orig)[]) console[k] = (...a: unknown[]) => void logged.push(a.map(String).join(" "));

let base = "";
let server: any;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.user = req.get("x-test-user") === "member" ? MEMBER : OWNER;
    req.principal = req.get("x-test-principal") ?? "session";
    db.userStore.run(req.user, next);
  });
  U.registerUserSettingsRoutes(app);
  app.use((e: any, _q: any, res: any, _n: any) => void res.status(e.status ?? 500).json({ error: e.message }));
  await new Promise<void>((r) => (server = app.listen(0, "127.0.0.1", () => r())));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/me/settings`;
});
after(() => {
  server.close();
  Object.assign(console, orig);
});

const call = async (who: "owner" | "member", method: string, body?: object, principal = "session") => {
  const r = await fetch(base, { method, headers: { "content-type": "application/json", "x-test-user": who, "x-test-principal": principal }, body: body && JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
};

test("a saved token is sealed in the database and shown only as its last 4 characters", async () => {
  const r = await call("member", "PATCH", { claudeOauthToken: TOKEN_A, voice: "gemini:Kore" });
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(TOKEN_A) && !r.text.includes("a".repeat(10)));
  assert.deepEqual(JSON.parse(r.text).claudeOauthToken, { set: true, last4: "TSTA" });
  const raw = db.db.prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = 'claudeOauthToken'").get(MEMBER.id) as { value: string };
  assert.ok(!raw.value.includes(TOKEN_A) && !raw.value.includes("TSTA"));
  const g = await call("member", "GET");
  assert.ok(!g.text.includes(TOKEN_A));
  assert.equal(JSON.parse(g.text).voice, "gemini:Kore");
});

test("each person gets their own token and defaults; anyone without one gets the company's", () => {
  db.userStore.run(MEMBER, () => {
    assert.equal(db.secrets.claudeOauth(), TOKEN_A);
    assert.equal(db.getSettings().voice, "gemini:Kore");
  });
  db.userStore.run(OWNER, () => {
    assert.equal(db.secrets.claudeOauth(), COMPANY);
    assert.equal(db.getSettings().voice, "gemini:Charon");
  });
  db.userStore.run(MEMBER, () => db.companyView(() => assert.equal(db.secrets.claudeOauth(), COMPANY)));
  assert.equal(db.outsideUser(() => db.secrets.claudeOauth()), COMPANY);
});

test("a brand's background job uses that brand owner's token; old brands without an owner use the Studio owner's", () => {
  db.outsideUser(() => {
    assert.equal(U.asBrandOwner("b-member", () => db.secrets.claudeOauth()), TOKEN_A);
    assert.equal(U.asBrandOwner("b-legacy", () => db.secrets.claudeOauth()), COMPANY);
  });
});

test("the Studio owner has one token for everything: kept sealed as theirs, it is also the company's", () => {
  U.updateFor(OWNER.id, { claudeOauthToken: TOKEN_B });
  assert.equal(db.getSetting("claudeOauthToken"), COMPANY); // nothing new in plain settings
  assert.equal(db.outsideUser(() => db.companyView(() => db.secrets.claudeOauth())), TOKEN_B); // Outreach and the agent team
  assert.equal(U.asBrandOwner(undefined, () => db.secrets.claudeOauth()), TOKEN_B);
  db.userStore.run(MEMBER, () => assert.equal(db.secrets.claudeOauth(), TOKEN_A)); // a member's own still comes first
  // Settings → Studio → AI saves the owner's sealed copy, not plain text
  assert.equal(U.saveOwnerSecret("claudeOauthToken", TOKEN_A), true);
  assert.equal(db.getSetting("claudeOauthToken"), COMPANY);
  assert.equal(db.companyView(() => db.secrets.claudeOauth()), TOKEN_A);
  const raw = db.db.prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = 'claudeOauthToken'").get(OWNER.id) as { value: string };
  assert.ok(!raw.value.includes("TSTA"));
  assert.ok(!logged.some((l) => l.includes("TSTA") || l.includes("TSTB")));
  U.updateFor(OWNER.id, { claudeOauthToken: "" });
  assert.equal(db.companyView(() => db.secrets.claudeOauth()), COMPANY);
});

test("an Apify token saved in My settings is the one research uses, also in background and company jobs", async () => {
  delete process.env.APIFY_TOKEN;
  const { apifyAvailable, apifyToken } = await import("../src/research/apify.ts");
  const APIFY = `apify_api_${"x".repeat(30)}TEST`;
  U.updateFor(OWNER.id, { apifyToken: APIFY });
  assert.equal(db.userStore.run(OWNER as any, apifyToken), APIFY); // the Research page, as the owner
  assert.equal(apifyToken(), APIFY); // a background job with nobody signed in
  assert.equal(db.companyView(apifyToken), APIFY); // LinkedIn people / job posts
  assert.equal(db.userStore.run(OWNER as any, () => db.getSettings().apifyTokenSet), true);
  assert.equal(apifyAvailable(), true);
  U.updateFor(OWNER.id, { apifyToken: "" });
});

test("only the dashboard can change personal settings, and bad input is refused without echoing it", async () => {
  assert.equal((await call("member", "PATCH", { voice: "x" }, "token")).status, 403);
  const bad = await call("member", "PATCH", { claudeOauthToken: "not-a-token-TSTZ" });
  assert.equal(bad.status, 400);
  assert.ok(!bad.text.includes("TSTZ"));
  assert.equal((await call("member", "PATCH", { timezone: "UTC" })).status, 400); // a company setting isn't personal
  assert.equal(db.getSetting("timezone"), undefined);
});

test("clearing a value brings the company value back", async () => {
  const r = await call("member", "PATCH", { claudeOauthToken: "", voice: "" });
  assert.deepEqual(JSON.parse(r.text).claudeOauthToken, { set: false });
  db.userStore.run(MEMBER, () => assert.equal(db.secrets.claudeOauth(), COMPANY));
});


test("the company token and API key are sealed when saved, and old plain ones are sealed in place without changing", () => {
  const raw = (k: string) => (db.db.prepare("SELECT value FROM settings WHERE key = ?").get(k) as { value: string }).value;
  assert.ok(raw("claudeOauthToken").startsWith("sealed:") && !raw("claudeOauthToken").includes("COMP"));
  assert.equal(db.outsideUser(() => db.secrets.claudeOauth()), COMPANY);
  const KEY = `sk-ant-api03-${"k".repeat(30)}KEYZ`;
  db.db.prepare("INSERT INTO settings(key, value) VALUES('anthropicApiKey', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY); // saved before sealing existed
  assert.deepEqual(db.sealCompanySecrets(), ["anthropicApiKey"]);
  assert.ok(!raw("anthropicApiKey").includes("KEYZ"));
  assert.equal(db.outsideUser(() => db.anthropicKey()), KEY);
  assert.deepEqual(db.sealCompanySecrets(), []); // nothing left to do
  db.db.prepare("UPDATE settings SET value = 'sealed:bm90LWEtcmVhbC1ibG9i' WHERE key = 'anthropicApiKey'").run(); // sealed with another server's key
  assert.equal(db.outsideUser(() => db.anthropicKey()), undefined);
  assert.ok(logged.some((l) => l.includes("anthropicApiKey can't be opened")));
  db.setSetting("anthropicApiKey", undefined);
  // the owner's own token, which is the company's (e114ce1): sealed at rest, real last 4 on the settings page, the Writer reads it
  U.updateFor(OWNER.id, { claudeOauthToken: TOKEN_B });
  const plain = db.db.prepare("SELECT 1 FROM settings WHERE value LIKE '%TSTB%' UNION ALL SELECT 1 FROM user_settings WHERE value LIKE '%TSTB%'").get();
  assert.equal(plain, undefined, "the owner's token is nowhere in plain text");
  assert.ok(raw("claudeOauthToken").startsWith("sealed:"));
  assert.deepEqual(U.viewFor(OWNER.id).claudeOauthToken, { set: true, last4: "TSTB" });
  assert.equal(db.outsideUser(() => db.companyView(() => db.secrets.claudeOauth())), TOKEN_B);
  assert.ok(!logged.some((l) => l.includes("TSTB") || l.includes("KEYZ")));
  U.updateFor(OWNER.id, { claudeOauthToken: "" });
  db.setSetting("claudeOauthToken", COMPANY);
});

test("a brand job whose owner and company have no Claude token says so in its Health row", async () => {
  const J = await import("../src/core/jobs.ts");
  const saved = db.getSetting("claudeOauthToken");
  db.db.prepare("DELETE FROM settings WHERE key = 'claudeOauthToken'").run();
  let ready: boolean | undefined;
  await J.track({ name: "t-claude", label: "Test: needs Claude", everyMs: 60_000 }, () => db.outsideUser(() => void (ready = U.claudeReady("b-legacy"))))();
  assert.equal(ready, false);
  assert.deepEqual(J.listJobs().find((j) => j.name === "t-claude")?.notes, ["Old brand: no Claude token or API key for its owner or the company"]);
  db.db.prepare("INSERT INTO settings(key, value) VALUES('claudeOauthToken', ?)").run(saved!);
  await J.track({ name: "t-claude", label: "Test: needs Claude", everyMs: 60_000 }, () => db.outsideUser(() => void (ready = U.claudeReady("b-legacy"))))();
  assert.equal(ready, true);
  assert.equal(J.listJobs().find((j) => j.name === "t-claude")?.notes, undefined);
});

test("no token ever reaches the log", () => {
  for (const line of logged) for (const t of [TOKEN_A, TOKEN_B, COMPANY, "KEYZ"]) assert.ok(!line.includes(t), line);
});
