// Shopify connection: client-credentials token (and renewal), scope check, products/policies/pages → knowledge-base
// facts, Shopify changes applying without re-approval, live lookup from Shopify, webhook HMAC + dedupe + debounced
// sync, webhook registration. Shopify is stubbed; nothing real is called.
// Run: cd server && npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "shopify-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";

const S = await import("../src/shopify.ts");
const K = await import("../src/kb.ts");
const db = await import("../src/db.ts");
const express = (await import("express")).default;

const SECRET = "shpss_test_secret_not_real";
let price = "2200.00";
let qty = 5;
let tokenCalls = 0;
let scopes = ["read_products", "read_inventory", "read_legal_policies", "read_content", "write_discounts"];
let gqlLog: { query: string; variables: any; token: string }[] = [];
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const u = new URL(url);
    if (u.hostname === "127.0.0.1") return realFetch(input, init);
    if (u.hostname === "test-shop.myshopify.com" && u.pathname === "/admin/oauth/access_token") {
      const body = new URLSearchParams(String(init.body));
      if (body.get("client_secret") !== SECRET) return json({ error: "invalid_client", error_description: "bad secret" }, 401);
      assert.equal(body.get("grant_type"), "client_credentials");
      assert.match(String(init.headers["Content-Type"]), /x-www-form-urlencoded/);
      tokenCalls++;
      return json({ access_token: `shpat_test_${tokenCalls}`, scope: scopes.join(","), expires_in: 86399 });
    }
    if (u.hostname === "test-shop.myshopify.com" && u.pathname === "/admin/api/2026-10/graphql.json") {
      const { query, variables } = JSON.parse(String(init.body));
      gqlLog.push({ query, variables, token: init.headers["X-Shopify-Access-Token"] });
      if (query.includes("currentAppInstallation"))
        return json({ data: { shop: { name: "TEST SHOP", myshopifyDomain: "test-shop.myshopify.com", currencyCode: "PKR", primaryDomain: { url: "https://shop.example.test" }, currencyFormats: { moneyFormat: "Rs.{{amount}}" } }, currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) } } });
      if (query.includes("products("))
        return json({ data: { products: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ title: "Wolves Tee", handle: "wolves-tee", productType: "Drop Shoulder", description: "Heavy cotton.", status: "ACTIVE", onlineStoreUrl: "https://shop.example.test/products/wolves-tee", tags: [], options: [{ name: "Size", values: ["S", "M"] }], totalInventory: qty, variants: { nodes: ["S", "M"].map((s) => ({ title: s, price, compareAtPrice: "2600.00", availableForSale: s === "S" || qty > 3, inventoryQuantity: s === "S" ? qty : 0, selectedOptions: [{ name: "Size", value: s }] })) } }] } } });
      if (query.includes("shopPolicies"))
        return json({ data: { shop: { shopPolicies: [{ type: "SHIPPING_POLICY", title: "Shipping policy", body: "<p>Cash on delivery across Pakistan.</p>", url: "https://shop.example.test/policies/shipping-policy" }, { type: "PRIVACY_POLICY", title: "Privacy", body: "<p>long legal text ...</p>", url: "x" }] } } });
      if (query.includes("pages("))
        return json({ data: { pages: { nodes: [{ title: "Contact", handle: "contact", body: "<p>WhatsApp us from this page.</p>", isPublished: true }, { title: "Draft", handle: "draft", body: "<p>not published yet</p>", isPublished: false }] } } });
      if (query.includes("webhookSubscriptions(")) return json({ data: { webhookSubscriptions: { nodes: [{ id: "gid://1", topic: "PRODUCTS_UPDATE" }] } } });
      if (query.includes("webhookSubscriptionCreate")) return json({ data: { webhookSubscriptionCreate: { webhookSubscription: { id: "gid://x", topic: variables.topic }, userErrors: [] } } });
      return json({ errors: [{ message: "unhandled" }] }, 400);
    }
    return json({ error: `unhandled ${url}` }, 500);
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
  gqlLog = [];
  K.clearLiveCache();
});
const now = new Date().toISOString();
function brand(id: string) {
  db.saveBrand({ id, name: id, analysisStatus: "done", igConnected: false, createdAt: now, updatedAt: now } as any);
}
const connect = (id: string, secret = SECRET) => S.connectShopify(id, { shopDomain: "https://Test-Shop.myshopify.com/admin", clientId: "client-id-test", clientSecret: secret });

test("only the store's myshopify.com address is accepted", () => {
  assert.equal(S.normalizeShopDomain("https://Test-Shop.myshopify.com/admin"), "test-shop.myshopify.com");
  assert.throws(() => S.normalizeShopDomain("shop.example"), /myshopify\.com address/);
});

test("connect: client-credentials token, shop info and granted scopes; a bad secret saves nothing; the secret is never shown", async () => {
  brand("c1");
  await assert.rejects(connect("c1", "wrong"), /Shopify refused the connection: bad secret.*Client ID and Client secret/);
  assert.equal(S.shopifyView(db.getBrand("c1")!).secretSaved, false);
  const b = await connect("c1");
  const v = S.shopifyView(b);
  assert.equal(v.connected, true);
  assert.equal(v.shopName, "TEST SHOP");
  assert.equal(v.primaryDomain, "https://shop.example.test");
  assert.deepEqual(v.missingRequired, []);
  assert.deepEqual(v.missingOptional, ["read_locations", "read_orders"], "write_discounts covers read_discounts");
  assert.ok(!JSON.stringify(v).includes(SECRET) && !JSON.stringify(db.getBrand("c1")).includes(SECRET));
  assert.ok(!JSON.stringify(v).includes("shpat_"));
});

test("the 24-hour token is reused until it's nearly expired, then renewed", async () => {
  brand("t1");
  await connect("t1");
  const n = tokenCalls;
  await S.gql("t1", "{ currentAppInstallation { accessScopes { handle } } }");
  assert.equal(tokenCalls, n, "reused");
  db.db.prepare("UPDATE shopify_creds SET token_expires = ? WHERE brand_id = ?").run(new Date(Date.now() + 60_000).toISOString(), "t1");
  await S.gql("t1", "{ currentAppInstallation { accessScopes { handle } } }");
  assert.equal(tokenCalls, n + 1, "renewed with < 10 min left");
  assert.equal(gqlLog.at(-1)!.token, `shpat_test_${tokenCalls}`);
});

test("products, stock, policies and pages become knowledge-base facts (no privacy policy, no unpublished pages)", async () => {
  brand("f1");
  await connect("f1");
  const facts = await S.shopifyFacts("f1");
  const ids = facts.map((f) => f.id);
  assert.deepEqual(ids, ["store", "product:wolves-tee", "policy:shipping_policy", "page:contact"]);
  assert.ok(facts.every((f) => f.source === "shopify"));
  const p = facts[1];
  assert.match(p.text, /Price on the website: Rs\.2200 \(compare-at price on the site: Rs\.2600\)/);
  assert.match(p.text, /Sizes listed: S, M/);
  assert.match(p.text, /Total stock in Shopify when last synced: 5/);
  assert.equal(p.url, "https://shop.example.test/products/wolves-tee");
});

test("approved once, Shopify price/stock changes apply at once (no re-approval) and are logged; owner facts are kept", async () => {
  brand("k1");
  await connect("k1");
  price = "2200.00";
  await S.syncShopify("k1");
  K.upsertFact("k1", { title: "12.12 sale", text: "Buy 2 get 50% off" });
  K.approveKb("k1", "owner");
  assert.ok(K.usableFacts(K.getKb("k1")).some((f) => f.id === "product:wolves-tee"));
  price = "1999.00";
  const r = await S.syncShopify("k1");
  assert.equal(r.changed, 1);
  const kb = K.getKb("k1");
  assert.ok(K.kbApproved(kb), "still approved");
  assert.match(K.usableFacts(kb).find((f) => f.id === "product:wolves-tee")!.text, /Rs\.1999/);
  assert.ok(kb.facts.some((f) => f.source === "owner" && f.title === "12.12 sale"));
  assert.ok(db.listBrandEvents("k1").some((e) => e.action === "kb_shopify_synced"));
  K.upsertFact("k1", { title: "12.12 sale", text: "Buy 2 get 40% off", id: kb.facts.find((f) => f.title === "12.12 sale")!.id });
  assert.equal(K.kbApproved(K.getKb("k1")), false, "owner facts still need approval");
  price = "2200.00";
});

test("refreshKb and the live lookup read Shopify (not the website) when connected", async () => {
  brand("l1");
  await connect("l1");
  await K.refreshKb("l1");
  assert.ok(K.getKb("l1").facts.some((f) => f.source === "shopify"));
  const live = await K.liveFacts("l1");
  assert.ok(live.some((f) => f.id === "live:product:wolves-tee"));
});

test("webhooks: registered for the missing topics only, at the Studio's public URL", async () => {
  brand("w1");
  await connect("w1");
  const done = await S.registerWebhooks("w1");
  assert.deepEqual(done.sort(), [...S.WEBHOOK_TOPICS].sort());
  const creates = gqlLog.filter((g) => g.query.includes("webhookSubscriptionCreate"));
  assert.equal(creates.length, 3, "PRODUCTS_UPDATE already existed");
  assert.equal(creates[0].variables.sub.uri, "https://studio.example.test/api/shopify/webhooks/w1");
  assert.equal(creates[0].variables.sub.format, "JSON");
});

test("webhook endpoint: HMAC over the raw body, duplicates ignored, one debounced sync", async () => {
  brand("h1");
  await connect("h1");
  const app = express();
  S.registerShopifyWebhook(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/shopify/webhooks/h1`;
  const body = JSON.stringify({ id: 1, title: "Wolves Tee" });
  const sig = crypto.createHmac("sha256", SECRET).update(body).digest("base64");
  const send = (s: string, id: string) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Hmac-Sha256": s, "X-Shopify-Webhook-Id": id, "X-Shopify-Topic": "products/update" }, body });
  try {
    assert.equal((await send("bm90LXRoZS1yaWdodC1zaWc=", "w-0")).status, 401);
    const ok = await send(sig, "w-1");
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true });
    assert.deepEqual(await (await send(sig, "w-1")).json(), { ok: true, duplicate: true });
  } finally {
    server.close();
  }
  // a sync was scheduled; run it now instead of waiting 30 s
  S.scheduleSync("h1", 0);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(db.getBrand("h1")!.shopify?.lastSyncAt, "synced");
});
