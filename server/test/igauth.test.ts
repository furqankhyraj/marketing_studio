// Unit tests for the two Instagram connection methods: pure builders in igauth.ts and host routing in instagram.ts
// (Unified login → graph.facebook.com, Instagram Login → graph.instagram.com) with a stubbed fetch. Never calls Meta.
// Run: cd server && npm test   (uses a throwaway DATA_DIR in the OS temp folder)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "igauth-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";
delete process.env.IG_DISABLE_PARAMS;
delete process.env.FB_APP_ID;
delete process.env.FB_APP_SECRET;
delete process.env.FB_CONFIG_ID;

const A = await import("../src/igauth.ts");
const db = await import("../src/db.ts");
const ig = await import("../src/instagram.ts");
const V = process.env.IG_API_VERSION || "v23.0";
import type { Brand, Post } from "../../shared/types.ts";

// ---------- fetch stub ----------
type Call = { url: string; method: string; body: any; headers: Record<string, string> };
let calls: Call[] = [];
let assigned: any = { data: [{ id: "17841400000000001", username: "azkaar_test" }] };
let pages: any = { data: [] };
let assignedFails = false;
const realFetch = globalThis.fetch;
let n = 0;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    let body: any = init.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        /* form */
      }
    } else if (body) body = "<binary>";
    calls.push({ url, method, body, headers: init.headers ?? {} });
    const u = new URL(url);
    if (!["graph.facebook.com", "graph.instagram.com", "rupload.facebook.com", "api.instagram.com"].includes(u.host)) throw new Error(`unexpected host ${url}`);
    if (u.host === "rupload.facebook.com") return json({ success: true });
    const p = u.pathname.replace(`/${V}`, "");
    if (p === "/oauth/access_token" && u.searchParams.get("grant_type") === "fb_exchange_token") return json({ access_token: "EAA_long_lived_user_token_000000", expires_in: 5183944 });
    if (p === "/oauth/access_token") return json({ access_token: "EAA_short_user_token_0000000000", token_type: "bearer", expires_in: 3600 });
    if (p === "/debug_token") return json({ data: { is_valid: true, expires_at: 0 } });
    if (p === "/me/assigned_instagram_accounts") return assignedFails ? json({ error: { message: "Unsupported get request", code: 100 } }, 400) : json(assigned);
    if (p === "/me/accounts") return json(pages);
    if (p === "/me") return json({ user_id: "17841499999999999", username: "legacy_ig" });
    if (method === "POST" && /\/media$/.test(p)) {
      const id = `c${++n}`;
      return json({ id, uri: `https://rupload.facebook.com/ig-api-upload/${V}/${id}` });
    }
    if (method === "POST" && /\/media_publish$/.test(p)) return json({ id: "m-published" });
    if (method === "POST" && /\/messages$/.test(p)) return json({ recipient_id: "r1", message_id: "mid1" });
    if (method === "POST" && /\/replies$/.test(p)) return json({ id: "reply1" });
    const fields = u.searchParams.get("fields") ?? "";
    if (fields.includes("status_code")) return json({ status_code: "FINISHED" });
    if (fields === "permalink") return json({ permalink: "https://instagram.com/p/x" });
    if (/\/comments$/.test(p)) return json({ data: [{ id: "c1", text: "LEARN", username: "someone", timestamp: "2026-11-30T10:00:00+0000" }] });
    if (/\/media$/.test(p)) return json({ data: [{ id: "m1", caption: "hi", like_count: 2, comments_count: 1, permalink: "https://instagram.com/p/m1", timestamp: "2026-11-30T10:00:00+0000" }] });
    if (fields === "id,username") return json({ id: p.slice(1), username: p.includes("17841400000000002") ? "second_acct" : "azkaar_test" });
    if (fields.includes("followers_count")) return json({ followers_count: 1234, media_count: 56, username: "azkaar_test" });
    return json({ error: { message: `unhandled stub route ${method} ${p}` } }, 500);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  try {
    db.db.close();
  } catch {
    /* ignore */
  }
  fs.rmSync(DATA, { recursive: true, force: true });
});
beforeEach(() => {
  calls = [];
  assignedFails = false;
  assigned = { data: [{ id: "17841400000000001", username: "azkaar_test" }] };
  pages = { data: [] };
  db.setSetting("fbAppId", null);
  db.setSetting("fbAppSecret", null);
  db.setSetting("fbConfigId", null);
  db.setSetting("igAppId", null);
});

const now = new Date().toISOString();
function mkBrand(id: string, extra: Partial<Brand> = {}): Brand {
  return db.saveBrand({ id, name: `Brand ${id}`, analysisStatus: "idle", igConnected: false, createdAt: now, updatedAt: now, ...extra });
}
const FB_TOKEN = "EAA_test_system_user_token_not_real_123456";
const IG_TOKEN = "IGAA_test_token_not_real_123456";
const graphCalls = () => calls.filter((c) => c.url.startsWith("https://graph."));

// ---------- pure helpers ----------
test("normalizeMode / graphHost / graphBase: unknown or missing mode stays on Instagram Login", () => {
  assert.equal(A.normalizeMode(undefined), "instagram_login");
  assert.equal(A.normalizeMode("bogus"), "instagram_login");
  assert.equal(A.normalizeMode("facebook_login"), "facebook_login");
  assert.equal(A.graphHost(undefined), "graph.instagram.com");
  assert.equal(A.graphHost("facebook_login"), "graph.facebook.com");
  assert.equal(A.graphBase("facebook_login", "v23.0"), "https://graph.facebook.com/v23.0");
  assert.equal(A.graphBase("instagram_login", "v23.0"), "https://graph.instagram.com/v23.0");
});

test("OAuth state round-trips the brand id and mode; Instagram Login keeps the bare brand id", () => {
  assert.equal(A.buildState("b1", "instagram_login"), "b1");
  assert.deepEqual(A.parseState("b1"), { brandId: "b1", mode: "instagram_login" });
  assert.deepEqual(A.parseState(A.buildState("brandTest1", "facebook_login")), { brandId: "brandTest1", mode: "facebook_login" });
});

test("fbLoginDialogUrl: config_id + override_default_response_type and no scope; scope only without a config", () => {
  const withCfg = new URL(A.fbLoginDialogUrl({ appId: "123", redirectUri: "https://s.test/api/instagram/callback", state: "fb:b1", version: "v23.0", configId: "999" }));
  assert.equal(withCfg.origin + withCfg.pathname, "https://www.facebook.com/v23.0/dialog/oauth");
  assert.equal(withCfg.searchParams.get("client_id"), "123");
  assert.equal(withCfg.searchParams.get("config_id"), "999");
  assert.equal(withCfg.searchParams.get("response_type"), "code");
  assert.equal(withCfg.searchParams.get("override_default_response_type"), "true");
  assert.equal(withCfg.searchParams.get("redirect_uri"), "https://s.test/api/instagram/callback");
  assert.equal(withCfg.searchParams.get("state"), "fb:b1");
  assert.equal(withCfg.searchParams.get("scope"), null);
  const noCfg = new URL(A.fbLoginDialogUrl({ appId: "123", redirectUri: "https://s.test/cb", state: "fb:b1", version: "v23.0" }));
  assert.equal(noCfg.searchParams.get("config_id"), null);
  assert.equal(noCfg.searchParams.get("scope"), "instagram_basic,instagram_content_publish,instagram_manage_comments,instagram_manage_messages,instagram_manage_insights");
});

test("fbCodeExchangeUrl hits graph.facebook.com/oauth/access_token with the matching redirect_uri", () => {
  const u = new URL(A.fbCodeExchangeUrl({ appId: "123", appSecret: "s3cret", redirectUri: "https://s.test/cb", code: "abc", version: "v23.0" }));
  assert.equal(u.origin + u.pathname, "https://graph.facebook.com/v23.0/oauth/access_token");
  assert.deepEqual(Object.fromEntries(u.searchParams), { client_id: "123", redirect_uri: "https://s.test/cb", client_secret: "s3cret", code: "abc" });
});

test("appSecretProof is the hex HMAC-SHA256 of the token keyed by the secret", () => {
  assert.equal(A.appSecretProof("tok", "sec"), crypto.createHmac("sha256", "sec").update("tok").digest("hex"));
  assert.match(A.appSecretProof("tok", "sec"), /^[0-9a-f]{64}$/);
});

test("account parsing: assigned accounts and Page-linked accounts", () => {
  assert.deepEqual(A.accountsFromAssigned({ data: [{ id: 1, username: "a" }, { username: "noid" }] }), [{ id: "1", username: "a" }]);
  assert.deepEqual(A.accountsFromAssigned({}), []);
  assert.deepEqual(
    A.accountsFromPages({ data: [{ id: "p1", instagram_business_account: { id: "ig1", username: "x" } }, { id: "p2" }] }),
    [{ id: "ig1", username: "x" }],
  );
});

test("pickIgAccount: explicit id, then handle match, then the only one; clear errors otherwise", () => {
  const two = [{ id: "1", username: "azkaar_org" }, { id: "2", username: "other" }];
  assert.equal(A.pickIgAccount(two, { wantedId: "2" }).id, "2");
  assert.throws(() => A.pickIgAccount(two, { wantedId: "9" }), /can't reach Instagram account id 9/);
  assert.equal(A.pickIgAccount([], { wantedId: "9" }).id, "9", "unknown list: trust the explicit id (checked by the follow-up read)");
  assert.equal(A.pickIgAccount(two, { handle: "@Azkaar_Org" }).id, "1");
  assert.throws(() => A.pickIgAccount(two, { handle: "nomatch" }), /several Instagram accounts \(@azkaar_org \(1\), @other \(2\)\)/);
  assert.equal(A.pickIgAccount([two[1]]).id, "2");
  assert.throws(() => A.pickIgAccount([]), /can't reach any Instagram professional account/);
});

test("expiryIso: expires_at 0 = never, unixtime, or expires_in seconds", () => {
  assert.equal(A.expiryIso({ expiresAt: 0 }), undefined);
  assert.equal(A.expiryIso({ expiresAt: 1800000000 }), new Date(1800000000 * 1000).toISOString());
  assert.equal(A.expiryIso({ expiresIn: 60 }, 0), new Date(60000).toISOString());
  assert.equal(A.expiryIso({}), undefined);
});

// ---------- routing through instagram.ts ----------
test("connect with a pasted system-user token: resolves the assigned IG account on graph.facebook.com, stores mode, no expiry", async () => {
  mkBrand("fb1", { instagramHandle: "azkaar_test" });
  const b = await ig.connectWithToken("fb1", FB_TOKEN, undefined, undefined, "facebook_login");
  assert.equal(b?.igConnected, true);
  assert.equal(b?.igAuthMode, "facebook_login");
  assert.equal(b?.igUserId, "17841400000000001");
  assert.equal(db.getIgCreds("fb1")?.username, "azkaar_test");
  assert.equal(db.getIgCreds("fb1")?.expires, undefined, "no app secret → debug_token skipped → treated as never expiring");
  assert.ok(graphCalls().length >= 2);
  for (const c of graphCalls()) assert.ok(c.url.startsWith(`https://graph.facebook.com/${V}/`), c.url);
  assert.ok(!graphCalls().some((c) => new URL(c.url).pathname === `/${V}/me` ), "never reads /me as if it were the IG account");
  assert.ok(!graphCalls().some((c) => c.url.includes("appsecret_proof")), "no proof without a saved app secret");
});

test("Unified login falls back to Page-linked accounts and needs an id when several are reachable", async () => {
  mkBrand("fb2");
  assignedFails = true;
  pages = { data: [{ id: "p1", instagram_business_account: { id: "17841400000000001", username: "azkaar_test" } }, { id: "p2", instagram_business_account: { id: "17841400000000002", username: "second_acct" } }] };
  await assert.rejects(ig.connectWithToken("fb2", FB_TOKEN, undefined, undefined, "facebook_login"), /several Instagram accounts/);
  const b = await ig.connectWithToken("fb2", FB_TOKEN, "17841400000000002", undefined, "facebook_login");
  assert.equal(b?.igUserId, "17841400000000002");
  assert.equal(db.getIgCreds("fb2")?.username, "second_acct");
});

test("with the app secret saved: appsecret_proof on every graph.facebook.com call and debug_token for expiry", async () => {
  mkBrand("fb3");
  db.setSetting("fbAppId", "1000000000000005");
  db.setSetting("fbAppSecret", "test_secret_not_real");
  await ig.connectWithToken("fb3", FB_TOKEN, undefined, undefined, "facebook_login");
  const proof = A.appSecretProof(FB_TOKEN, "test_secret_not_real");
  const api = graphCalls().filter((c) => !c.url.includes("/debug_token"));
  assert.ok(api.length >= 2);
  for (const c of api) assert.equal(new URL(c.url).searchParams.get("appsecret_proof"), proof, c.url);
  const dbg = graphCalls().find((c) => c.url.includes("/debug_token"));
  assert.ok(dbg, "debug_token called");
  assert.equal(new URL(dbg!.url).searchParams.get("access_token"), "1000000000000005|test_secret_not_real");
  assert.equal(db.getIgCreds("fb3")?.expires, undefined, "expires_at 0 → never");
});

function mkPost(brandId: string, o: Partial<Post> = {}): Post {
  const dir = path.join(DATA, "renders", "p", brandId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "reel.mp4"), Buffer.alloc(64));
  return db.savePost({
    id: `p_${brandId}_${Math.random().toString(36).slice(2, 7)}`,
    brandId,
    type: "reel",
    status: "approved",
    title: "t",
    hook: "h",
    caption: "Caption",
    hashtags: ["dhikr"],
    spec: { width: 1080, height: 1920, fps: 30, style: "cinematic", brand: { name: "B", colors: { primary: "#111111", secondary: "#222222", accent: "#333333", background: "#000000", text: "#ffffff" } }, scenes: [{ id: "s1", durationSec: 2, headline: "Hook" }] },
    mediaUrls: [`https://studio.example.test/files/renders/p/${brandId}/reel.mp4`],
    revision: 1,
    changeRequests: [],
    createdAt: now,
    updatedAt: now,
    ...o,
  } as Post);
}

test("publish a reel for a Unified-login brand: containers, status and media_publish on graph.facebook.com; upload on rupload", async () => {
  mkBrand("fb4");
  db.setSetting("fbAppSecret", "test_secret_not_real");
  await ig.connectWithToken("fb4", FB_TOKEN, undefined, undefined, "facebook_login");
  for (const b of db.listBrands()) if (b.id !== "fb4" && b.igUserId === db.getBrand("fb4")!.igUserId) db.updateBrand(b.id, (x) => void (x.igUserId = `${x.igUserId}-${b.id}`)); // one account per brand (account guard)
  calls = [];
  const out = await ig.publishPost(mkPost("fb4").id);
  assert.equal(out.status, "posted");
  const media = calls.find((c) => c.method === "POST" && /\/media$/.test(c.url))!;
  assert.equal(media.url, `https://graph.facebook.com/${V}/17841400000000001/media`);
  assert.equal(media.body.media_type, "REELS");
  assert.equal(media.body.upload_type, "resumable");
  assert.equal(media.body.appsecret_proof, A.appSecretProof(FB_TOKEN, "test_secret_not_real"));
  const up = calls.find((c) => c.url.startsWith("https://rupload.facebook.com/"))!;
  assert.equal(up.headers.Authorization, `OAuth ${FB_TOKEN}`);
  assert.ok(calls.some((c) => c.url === `https://graph.facebook.com/${V}/17841400000000001/media_publish`));
  assert.ok(!calls.some((c) => c.url.includes("graph.instagram.com")), "never touches graph.instagram.com");
});

test("comments, private replies and insights route to graph.facebook.com for a Unified-login brand", async () => {
  mkBrand("fb5");
  await ig.connectWithToken("fb5", FB_TOKEN, undefined, undefined, "facebook_login");
  calls = [];
  await ig.replyToComment("fb5", "c123", "Thanks");
  await ig.privateReply("fb5", "c123", "Here's the link");
  const ins = await ig.getInsights("fb5");
  assert.equal(ins.followers, 1234);
  assert.equal(ins.recent[0].id, "m1");
  assert.ok(calls.some((c) => c.url === `https://graph.facebook.com/${V}/c123/replies` && c.body.message === "Thanks"));
  const dm = calls.find((c) => c.url === `https://graph.facebook.com/${V}/17841400000000001/messages`)!;
  assert.deepEqual(dm.body.recipient, { comment_id: "c123" });
  assert.deepEqual(dm.body.message, { text: "Here's the link" });
  for (const c of calls) assert.ok(c.url.startsWith("https://graph.facebook.com/"), c.url);
});

test("Instagram Login brands are unchanged: graph.instagram.com, /me lookup, mode stored", async () => {
  mkBrand("ig1");
  const b = await ig.connectWithToken("ig1", IG_TOKEN);
  assert.equal(b?.igAuthMode, "instagram_login");
  assert.equal(b?.igUserId, "17841499999999999");
  calls = [];
  await ig.replyToComment("ig1", "c9", "hi");
  assert.equal(calls[0].url, `https://graph.instagram.com/${V}/c9/replies`);
  assert.equal(calls[0].body.appsecret_proof, undefined);
});

test("brands connected before modes existed (no igAuthMode) keep using graph.instagram.com", async () => {
  mkBrand("old1", { igConnected: true, igUserId: "1789" });
  db.setIgCreds("old1", { token: IG_TOKEN, expires: new Date(Date.now() + 30 * 86400000).toISOString() });
  calls = [];
  await ig.listRecentMedia("old1");
  assert.ok(calls[0].url.startsWith(`https://graph.instagram.com/${V}/1789/media?`));
});

test("refreshTokens never sends a Unified-login token to the Instagram refresh endpoint", async () => {
  mkBrand("fb6");
  await ig.connectWithToken("fb6", FB_TOKEN, undefined, 86400, "facebook_login"); // expires in 1 day
  mkBrand("ig2");
  await ig.connectWithToken("ig2", IG_TOKEN, undefined, 86400);
  calls = [];
  await ig.refreshTokens();
  const refresh = calls.filter((c) => c.url.includes("refresh_access_token"));
  assert.ok(refresh.length >= 1, "Instagram Login token refreshed");
  for (const c of refresh) assert.ok(!c.url.includes(encodeURIComponent(FB_TOKEN)) && !c.url.includes(FB_TOKEN), "FB token never refreshed via graph.instagram.com");
});

test("OAuth code exchange (Facebook Login for Business): short user token swapped for a long-lived one", async () => {
  mkBrand("fb7");
  db.setSetting("fbAppId", "1000000000000005");
  db.setSetting("fbAppSecret", "test_secret_not_real");
  await ig.exchangeCode("fb7", "CODE123#_", "facebook_login");
  const ex = calls.find((c) => c.url.includes("/oauth/access_token") && c.url.includes("code="))!;
  const u = new URL(ex.url);
  assert.equal(u.host, "graph.facebook.com");
  assert.equal(u.searchParams.get("code"), "CODE123");
  assert.equal(u.searchParams.get("redirect_uri"), "https://studio.example.test/api/instagram/callback");
  assert.ok(calls.some((c) => c.url.includes("grant_type=fb_exchange_token")));
  assert.equal(db.getBrand("fb7")?.igAuthMode, "facebook_login");
  const exp = Date.parse(db.getIgCreds("fb7")!.expires!);
  assert.ok(exp - Date.now() > 50 * 86400000, "stores the ~60-day expiry");
});

test("connectInfo / authUrl: Unified login without an app returns paste-token steps, with an app a Facebook dialog URL", () => {
  mkBrand("fb8");
  const none = ig.connectInfo("fb8", "facebook_login");
  assert.equal(none.url, undefined);
  assert.match(none.instructions!, /system-user token/i);
  assert.match(none.instructions!, /Never paste tokens into a chat/);
  db.setSetting("fbAppId", "1000000000000005");
  db.setSetting("fbAppSecret", "test_secret_not_real");
  db.setSetting("fbConfigId", "cfg42");
  const info = ig.connectInfo("fb8", "facebook_login");
  const u = new URL(info.url!);
  assert.equal(u.host, "www.facebook.com");
  assert.equal(u.searchParams.get("config_id"), "cfg42");
  assert.equal(u.searchParams.get("state"), "fb:fb8");
  assert.equal(info.instructions, undefined);
  assert.equal(ig.defaultMode("fb8"), "instagram_login", "Unified login is opt-in even when only its app is set up");
  db.setSetting("igAppId", "555");
  assert.equal(ig.defaultMode("fb8"), "instagram_login");
  assert.equal(new URL(ig.authUrl("fb8", "instagram_login")).host, "www.instagram.com");
});

test("settings expose the real redirect URL from SERVER_URL", () => {
  assert.equal(db.getSettings().igRedirectUri, "https://studio.example.test/api/instagram/callback");
});

test("disconnect clears the mode", async () => {
  mkBrand("fb9");
  await ig.connectWithToken("fb9", FB_TOKEN, undefined, undefined, "facebook_login");
  const b = ig.disconnect("fb9");
  assert.equal(b?.igConnected, false);
  assert.equal(b?.igAuthMode, undefined);
  assert.equal(db.getIgCreds("fb9"), undefined);
});

// ---------- regression: "keep both options, the old profile isn't impacted" ----------
test("regression: an Instagram-Login brand routes everything to graph.instagram.com even with the Unified-login app configured", async () => {
  // Owner has set up the new Unified-login app as well; the existing brand must not notice.
  db.setSetting("igAppId", "555");
  db.setSetting("fbAppId", "1000000000000005");
  db.setSetting("fbAppSecret", "test_secret_not_real");
  db.setSetting("fbConfigId", "cfg42");
  // Connected the way brands were before modes existed: no igAuthMode stored, token close to expiry.
  mkBrand("legacy", { igConnected: true, igUserId: "1789", instagramHandle: "legacy_ig" });
  const expires = new Date(Date.now() + 2 * 86400000).toISOString();
  db.setIgCreds("legacy", { token: IG_TOKEN, expires, username: "legacy_ig" });
  for (const b of db.listBrands()) if (b.id !== "legacy" && b.igUserId === "1789") db.updateBrand(b.id, (x) => void (x.igUserId = `1789-${b.id}`)); // one account per brand (account guard)
  calls = [];

  assert.equal(ig.defaultMode("legacy"), "instagram_login");
  assert.equal(new URL(ig.connectInfo("legacy").url!).host, "www.instagram.com", "reconnect link stays Instagram Login");
  const out = await ig.publishPost(mkPost("legacy").id);
  assert.equal(out.status, "posted");
  await ig.listMediaComments("legacy", "m1");
  await ig.replyToComment("legacy", "c1", "thanks");
  await ig.privateReply("legacy", "c1", "dm");
  await ig.getInsights("legacy");
  await ig.refreshTokens();

  const graph = calls.filter((c) => c.url.startsWith("https://graph."));
  assert.ok(graph.length >= 8);
  for (const c of graph) {
    assert.ok(c.url.startsWith("https://graph.instagram.com/"), `went to ${c.url}`);
    assert.ok(!c.url.includes("appsecret_proof") && !(c.body && typeof c.body === "object" && "appsecret_proof" in c.body), "no Facebook-only params");
  }
  assert.ok(calls.some((c) => c.url === `https://graph.instagram.com/${V}/1789/media_publish`));
  assert.ok(calls.some((c) => c.url.startsWith("https://graph.instagram.com/refresh_access_token?") && c.url.includes("grant_type=ig_refresh_token")), "Instagram token refresh unchanged");
  const b = db.getBrand("legacy")!;
  assert.equal(b.igAuthMode, undefined, "no migration: the stored brand is not rewritten to a mode");
  assert.equal(b.igUserId, "1789");
});

// ---------- a post goes out only on its own brand's account (owner, 9 Dec 2026) ----------
test("post A of brand X, approved while Approvals shows brand Y, goes only to brand X's Instagram account with X's token", async () => {
  mkBrand("x-brand", { igConnected: true, igUserId: "17841400000000101", instagramHandle: "x_shop" });
  mkBrand("y-brand", { igConnected: true, igUserId: "17841400000000202", instagramHandle: "y_shop" });
  db.setIgCreds("x-brand", { token: "IGAA_test_token_brand_x_000000", expires: new Date(Date.now() + 30 * 86400000).toISOString(), username: "x_shop" });
  db.setIgCreds("y-brand", { token: "IGAA_test_token_brand_y_000000", expires: new Date(Date.now() + 30 * 86400000).toISOString(), username: "y_shop" });
  // The brand filter on the Approvals page lives only in the browser: approving sends the item's source and id, and
  // publishing takes the brand from the stored post. Nothing on screen can point it at brand Y.
  calls = [];
  const out = await ig.publishPost(mkPost("x-brand").id);
  assert.equal(out.status, "posted");
  const graph = graphCalls();
  assert.ok(graph.some((c) => c.url.includes("/17841400000000101/media_publish")));
  for (const c of graph) {
    assert.ok(!c.url.includes("17841400000000202"), `never brand Y's account: ${c.url}`);
    assert.ok(!c.url.includes("IGAA_test_token_brand_y") && JSON.stringify(c.body ?? "").indexOf("IGAA_test_token_brand_y") < 0, "never brand Y's token");
  }
});

test("if another brand has the same Instagram account saved, nothing is published: the post goes back to Approvals, logged", async () => {
  mkBrand("z-brand", { igConnected: true, igUserId: "17841400000000101", instagramHandle: "x_shop" }); // a copy of brand X's account
  db.setIgCreds("z-brand", { token: "IGAA_test_token_brand_z_000000", expires: new Date(Date.now() + 30 * 86400000).toISOString(), username: "x_shop" });
  const p = mkPost("z-brand");
  calls = [];
  await assert.rejects(ig.publishPost(p.id), /Not published: the same Instagram account is also saved for Brand x-brand/);
  assert.equal(calls.filter((c) => c.method === "POST").length, 0, "nothing sent to Instagram");
  const after = db.getPost(p.id)!;
  assert.equal(after.status, "ready"); // waits in Approvals again; the scheduler won't retry it
  assert.match(after.error ?? "", /Not published/);
  const ev = db.db.prepare("SELECT action, detail FROM post_events WHERE post_id = ? AND action = 'wrong_account_blocked'").get(p.id) as { action: string; detail: string };
  assert.match(ev.detail, /17841400000000101/);
  // brand X itself is blocked too while the clash lasts, and works again once it's fixed
  await assert.rejects(ig.publishPost(mkPost("x-brand").id), /also saved for Brand z-brand/);
  db.updateBrand("z-brand", (b) => void (b.igUserId = "17841400000000303"));
  assert.equal((await ig.publishPost(mkPost("x-brand").id)).status, "posted");
});

test("the Facebook copy goes only to the Page saved for the post's brand: a Page saved for two brands is refused before any call", async () => {
  const fb = await import("../src/fbpage.ts");
  mkBrand("fx-brand", { facebookPage: { enabled: true, pageId: "100000000000101" } });
  mkBrand("fy-brand", { facebookPage: { enabled: true, pageId: "100000000000101" } });
  const p = mkPost("fx-brand", { status: "posted", type: "image", mediaUrls: ["https://studio.example.test/files/x.jpg"] });
  calls = [];
  const r = await fb.crossPostToPage(p.id);
  assert.equal(r?.ok, false);
  assert.match(r?.error ?? "", /also saved for Brand fy-brand/);
  assert.equal(calls.length, 0, "nothing sent to Facebook");
  assert.match(db.getPost(p.id)!.fbError ?? "", /Not published/);
  // a bare Instagram media id from another brand's post can't be reposted to this brand's Page
  db.updatePost(p.id, (x) => void (x.igMediaId = "ig-media-of-fx"));
  db.updateBrand("fy-brand", (b) => void (b.facebookPage = { enabled: true, pageId: "100000000000202" }));
  await assert.rejects(fb.repostToPage("fy-brand", { igMediaId: "ig-media-of-fx" }), /belongs to another brand/);
});
