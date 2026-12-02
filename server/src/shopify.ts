// Per-brand Shopify connection (read-mostly). Shopify docs checked 2026-12-02, Admin API 2026-10:
//  - Since 1 Jan 2026 new custom apps are made in the Dev Dashboard; the admin shows no token. A backend in the same
//    organization gets one with the client credentials grant: POST https://{shop}.myshopify.com/admin/oauth/access_token,
//    form-encoded grant_type=client_credentials + client_id + client_secret → { access_token, scope, expires_in: 86399 }
//    (https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant).
//    Studio keeps the Client ID on the brand and the Client secret + current token in a write-only table, and renews
//    the 24-hour token itself. The owner pastes them in the dashboard; they are never returned by the API.
//  - Scopes (https://shopify.dev/docs/api/usage/access-scopes): read_products (products, variants, collections),
//    read_inventory, read_locations, read_legal_policies (shopPolicies), read_content (pages), read_orders,
//    read_discounts + write_discounts.
//  - Webhooks: webhookSubscriptionCreate(topic, webhookSubscription: { uri, format: JSON }); deliveries are verified
//    with X-Shopify-Hmac-SHA256 = base64 HMAC-SHA256 of the raw body keyed with the client secret, deduped by
//    X-Shopify-Webhook-Id, answered within 5 s (https://shopify.dev/docs/apps/build/webhooks/verify-deliveries).
// The knowledge base (kb.ts) uses Shopify as the source of truth for products, prices, stock, policies and pages
// when a brand is connected; price/stock changes apply without re-approval (the owner's decision, 2026-12-02).
import crypto from "node:crypto";
import express from "express";
import type { Express, Request } from "express";
import type { Brand, KbFact, ShopifySettings } from "../../shared/types.ts";
import { HOSTED, nowIso, SERVER_URL } from "./config.ts";
import * as db from "./db.ts";
import { htmlToText, productFact, textFacts, type ShopifyMeta, type ShopifyProduct } from "./answer-core.ts";

export const SHOPIFY_API_VERSION = "2026-10";
export const REQUIRED_SCOPES = ["read_products", "read_inventory", "read_legal_policies", "read_content"];
export const OPTIONAL_SCOPES = ["read_locations", "read_orders", "read_discounts", "write_discounts"];
export const WEBHOOK_TOPICS = ["PRODUCTS_CREATE", "PRODUCTS_UPDATE", "PRODUCTS_DELETE", "INVENTORY_LEVELS_UPDATE"];

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
class ShopifyError extends Error {}

db.db.exec("CREATE TABLE IF NOT EXISTS shopify_creds (brand_id TEXT PRIMARY KEY, client_secret TEXT NOT NULL, token TEXT, token_expires TEXT, updated_at TEXT)");
db.db.exec("CREATE TABLE IF NOT EXISTS shopify_webhook_seen (id TEXT PRIMARY KEY, at TEXT NOT NULL)");

type Creds = { clientSecret: string; token?: string; tokenExpires?: string };
function getCreds(brandId: string): Creds | undefined {
  const r = db.db.prepare("SELECT client_secret, token, token_expires FROM shopify_creds WHERE brand_id = ?").get(brandId) as Record<string, string> | undefined;
  return r ? { clientSecret: r.client_secret, token: r.token || undefined, tokenExpires: r.token_expires || undefined } : undefined;
}
function setCreds(brandId: string, c: Creds | null) {
  if (!c) return void db.db.prepare("DELETE FROM shopify_creds WHERE brand_id = ?").run(brandId);
  db.db
    .prepare("INSERT INTO shopify_creds(brand_id, client_secret, token, token_expires, updated_at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(brand_id) DO UPDATE SET client_secret = excluded.client_secret, token = excluded.token, token_expires = excluded.token_expires, updated_at = excluded.updated_at")
    .run(brandId, c.clientSecret, c.token ?? null, c.tokenExpires ?? null, nowIso());
}

export function shopifyOf(b: Brand): ShopifySettings | undefined {
  return b.shopify?.shopDomain ? b.shopify : undefined;
}
export const shopifyConnected = (b: Brand) => !!shopifyOf(b)?.connectedAt && !!getCreds(b.id);

/** "shop.example" is not accepted: the client credentials grant needs the store's own xxx.myshopify.com address. */
export function normalizeShopDomain(s: string): string {
  const d = String(s ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(d)) throw httpErr(400, "Use the store's myshopify.com address (e.g. your-store.myshopify.com): Shopify admin → Settings → Domains shows it");
  return d;
}

async function requestToken(shop: string, clientId: string, clientSecret: string): Promise<{ token: string; expires: string; scope: string }> {
  let res: Response;
  try {
    res = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e: any) {
    throw new ShopifyError(`Couldn't reach Shopify: ${e?.cause?.code ?? e?.message ?? "network error"}`);
  }
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j?.access_token) {
    const why = String(j?.error_description ?? j?.error ?? j?.errors ?? `HTTP ${res.status}`);
    const all = `${j?.error ?? ""} ${why} ${res.status}`;
    const hint = /shop_not_permitted/i.test(all)
      ? " The app and the store must be in the same Shopify organization: create the app in the Dev Dashboard from this store's admin (Settings → Apps → Develop apps → Build apps in Dev Dashboard) and install it on this store."
      : /invalid_client|unauthorized|\b40[13]\b/i.test(all)
        ? " Check the Client ID and Client secret (Dev Dashboard → your app → Settings), and that the app is installed on this store."
        : "";
    throw new ShopifyError(`Shopify refused the connection: ${why}.${hint}`);
  }
  return { token: String(j.access_token), expires: new Date(Date.now() + (Number(j.expires_in) || 86399) * 1000).toISOString(), scope: String(j.scope ?? "") };
}

/** A valid Admin API token for the brand, renewed when it has less than 10 minutes left. */
async function tokenFor(brandId: string): Promise<{ shop: string; token: string }> {
  const b = db.getBrand(brandId);
  const s = b && shopifyOf(b);
  const c = getCreds(brandId);
  if (!b || !s?.clientId || !c) throw new ShopifyError("Shopify isn't connected for this brand");
  if (c.token && c.tokenExpires && Date.parse(c.tokenExpires) - Date.now() > 10 * 60_000) return { shop: s.shopDomain, token: c.token };
  const t = await requestToken(s.shopDomain, s.clientId, c.clientSecret);
  setCreds(brandId, { ...c, token: t.token, tokenExpires: t.expires });
  return { shop: s.shopDomain, token: t.token };
}

/** Admin GraphQL call. Throws ShopifyError with Shopify's own message (never the token). */
export async function gql<T = any>(brandId: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const { shop, token } = await tokenFor(brandId);
  let res: Response;
  try {
    res = await fetch(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e: any) {
    throw new ShopifyError(`Shopify request failed: ${e?.cause?.code ?? e?.message ?? "network error"}`);
  }
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || j?.errors) {
    const msg = Array.isArray(j?.errors) ? j.errors.map((e: any) => e?.message).join("; ") : String(j?.errors ?? `HTTP ${res.status}`);
    const hint = /access denied|scope/i.test(msg) ? " The app is missing an access scope: Dev Dashboard → your app → Versions → new version with the scope ticked → Release, then reinstall." : "";
    throw new ShopifyError(`Shopify API error: ${msg}${hint}`);
  }
  return j.data as T;
}

const SHOP_Q = `{ shop { name myshopifyDomain currencyCode primaryDomain { url } currencyFormats { moneyFormat } } currentAppInstallation { accessScopes { handle } } }`;

/** Connect (or reconnect) a brand: checks the credentials and the granted scopes before saving anything. */
export async function connectShopify(brandId: string, body: any): Promise<Brand> {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const shop = normalizeShopDomain(body?.shopDomain ?? b.shopify?.shopDomain ?? "");
  const clientId = String(body?.clientId ?? b.shopify?.clientId ?? "").trim();
  const clientSecret = String(body?.clientSecret ?? "").trim() || getCreds(brandId)?.clientSecret || "";
  if (!clientId || !clientSecret) throw httpErr(400, "Client ID and Client secret are required (Dev Dashboard → your app → Settings)");
  let t: Awaited<ReturnType<typeof requestToken>>;
  try {
    t = await requestToken(shop, clientId, clientSecret);
  } catch (e: any) {
    throw httpErr(400, e.message);
  }
  setCreds(brandId, { clientSecret, token: t.token, tokenExpires: t.expires });
  db.updateBrand(brandId, (x) => void (x.shopify = { ...(x.shopify ?? {}), shopDomain: shop, clientId, connectedAt: undefined }));
  let info: any;
  try {
    info = await gql(brandId, SHOP_Q);
  } catch (e: any) {
    db.updateBrand(brandId, (x) => void (x.shopify = { ...x.shopify!, lastError: e.message }));
    throw httpErr(400, e.message);
  }
  const scopes: string[] = (info?.currentAppInstallation?.accessScopes ?? []).map((s: any) => String(s.handle));
  const out = db.updateBrand(brandId, (x) => {
    x.shopify = {
      ...x.shopify!,
      connectedAt: nowIso(),
      shopName: info?.shop?.name,
      primaryDomain: info?.shop?.primaryDomain?.url,
      currency: info?.shop?.currencyCode,
      moneyFormat: info?.shop?.currencyFormats?.moneyFormat,
      scopes,
      lastError: undefined,
    };
  })!;
  db.logEvent({ brandId, action: "shopify_connected", detail: { shop, scopes } });
  return out;
}

export function disconnectShopify(brandId: string): Brand {
  setCreds(brandId, null);
  const b = db.updateBrand(brandId, (x) => void (x.shopify = x.shopify ? { shopDomain: x.shopify.shopDomain } : undefined));
  if (!b) throw httpErr(404, "Brand not found");
  db.logEvent({ brandId, action: "shopify_disconnected" });
  return b;
}

export function shopifyView(b: Brand) {
  const s = b.shopify;
  const scopes = s?.scopes ?? [];
  return {
    connected: shopifyConnected(b),
    shopDomain: s?.shopDomain,
    clientId: s?.clientId,
    secretSaved: !!getCreds(b.id),
    shopName: s?.shopName,
    primaryDomain: s?.primaryDomain,
    currency: s?.currency,
    scopes,
    missingRequired: s?.connectedAt ? REQUIRED_SCOPES.filter((x) => !scopes.includes(x)) : [],
    missingOptional: s?.connectedAt ? OPTIONAL_SCOPES.filter((x) => !scopes.includes(x) && !(x === "read_discounts" && scopes.includes("write_discounts"))) : [],
    lastSyncAt: s?.lastSyncAt,
    lastError: s?.lastError,
    webhooks: s?.webhooks ?? [],
    webhookUrl: webhookUrl(b.id),
  };
}

// ---------- facts ----------
const PRODUCTS_Q = `query($after: String) { products(first: 50, after: $after, query: "status:active") { pageInfo { hasNextPage endCursor }
  nodes { title handle productType description status onlineStoreUrl tags options { name values } totalInventory
    variants(first: 100) { nodes { title price compareAtPrice availableForSale inventoryQuantity selectedOptions { name value } } } } } }`;
const POLICIES_Q = `{ shop { shopPolicies { type title body url } } }`;
const PAGES_Q = `{ pages(first: 50) { nodes { title handle body isPublished } } }`;

const POLICY_KIND: Record<string, KbFact["kind"]> = { CONTACT_INFORMATION: "contact" };
const SKIP_POLICIES = new Set(["PRIVACY_POLICY", "LEGAL_NOTICE"]);

/** Map a GraphQL product to the shape productFact() takes (shared with the public products.json path). */
export function toShopifyProduct(p: any): ShopifyProduct {
  const opts: { name: string }[] = (p.options ?? []).map((o: any) => ({ name: String(o.name) }));
  const variants = (p.variants?.nodes ?? []).map((v: any) => {
    const byName = new Map((v.selectedOptions ?? []).map((o: any) => [String(o.name), String(o.value)]));
    const optVal = (i: number) => (opts[i] ? ((byName.get(opts[i].name) as string | undefined) ?? null) : null);
    const qty = typeof v.inventoryQuantity === "number" ? v.inventoryQuantity : undefined;
    return {
      title: String(v.title ?? ""),
      price: String(v.price ?? ""),
      compare_at_price: v.compareAtPrice != null ? String(v.compareAtPrice) : null,
      available: typeof v.availableForSale === "boolean" ? v.availableForSale : qty !== undefined ? qty > 0 : undefined,
      option1: optVal(0),
      option2: optVal(1),
      option3: optVal(2),
    };
  });
  return { title: String(p.title ?? ""), handle: String(p.handle ?? ""), body_html: String(p.description ?? ""), product_type: p.productType || undefined, tags: p.tags, options: opts, variants };
}

/** Every fact Studio takes from Shopify for this brand (source "shopify"). */
export async function shopifyFacts(brandId: string): Promise<KbFact[]> {
  const b = db.getBrand(brandId);
  const s = b && shopifyOf(b);
  if (!b || !s) throw new ShopifyError("Shopify isn't connected for this brand");
  const base = (s.primaryDomain || `https://${s.shopDomain}`).replace(/\/+$/, "");
  const meta: ShopifyMeta = { name: s.shopName, currency: s.currency, money_format: s.moneyFormat };
  const facts: KbFact[] = [];
  const storeLines = [s.shopName ? `Store: ${s.shopName}.` : "", s.currency ? `Prices are in ${s.currency}.` : "", `Website: ${base}`].filter(Boolean);
  facts.push({ id: "store", kind: "store", source: "shopify", title: s.shopName ?? "Store", text: storeLines.join("\n"), url: base });
  let after: string | null = null;
  for (let page = 0; page < 20; page++) {
    const d: any = await gql(brandId, PRODUCTS_Q, { after });
    for (const p of d?.products?.nodes ?? []) {
      const f = productFact(toShopifyProduct(p), meta, base);
      const stock = typeof p.totalInventory === "number" ? `\nTotal stock in Shopify when last synced: ${p.totalInventory} (changes; don't promise it).` : "";
      facts.push({ ...f, source: "shopify", text: f.text + stock, url: p.onlineStoreUrl || f.url });
    }
    if (!d?.products?.pageInfo?.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }
  try {
    const d: any = await gql(brandId, POLICIES_Q);
    for (const p of d?.shop?.shopPolicies ?? []) {
      if (SKIP_POLICIES.has(p.type)) continue;
      const text = htmlToText(p.body ?? "");
      if (text.length > 20) facts.push(...textFacts(`policy:${String(p.type).toLowerCase()}`, POLICY_KIND[p.type] ?? "policy", p.title || p.type, text, p.url || base).map((f) => ({ ...f, source: "shopify" as const })));
    }
  } catch (e: any) {
    if (!/scope|access denied/i.test(e?.message ?? "")) throw e; // read_legal_policies not granted: carry on without
  }
  try {
    const d: any = await gql(brandId, PAGES_Q);
    for (const p of d?.pages?.nodes ?? []) {
      if (p.isPublished === false) continue;
      const text = htmlToText(p.body ?? "");
      if (text.length > 20) facts.push(...textFacts(`page:${p.handle}`, /contact/i.test(p.handle) ? "contact" : "page", p.title || p.handle, text, `${base}/pages/${p.handle}`).map((f) => ({ ...f, source: "shopify" as const })));
    }
  } catch (e: any) {
    if (!/scope|access denied/i.test(e?.message ?? "")) throw e;
  }
  return facts;
}

/** Re-read everything from Shopify into the knowledge base (kb.ts applies it). Records the outcome on the brand. */
export async function syncShopify(brandId: string): Promise<{ facts: number; changed: number }> {
  const { applyShopifyFacts } = await import("./kb.ts");
  try {
    const facts = await shopifyFacts(brandId);
    const changed = applyShopifyFacts(brandId, facts);
    db.updateBrand(brandId, (x) => void (x.shopify = { ...x.shopify!, lastSyncAt: nowIso(), lastError: undefined }));
    return { facts: facts.length, changed };
  } catch (e: any) {
    db.updateBrand(brandId, (x) => void (x.shopify = { ...x.shopify!, lastError: String(e?.message ?? e).slice(0, 300) }));
    throw e;
  }
}

// ---------- webhooks ----------
export const webhookUrl = (brandId: string) => `${SERVER_URL}/api/shopify/webhooks/${encodeURIComponent(brandId)}`;

/** Subscribe to product and inventory changes (idempotent: existing subscriptions for this URL are kept). */
export async function registerWebhooks(brandId: string): Promise<string[]> {
  if (!/^https:\/\//.test(SERVER_URL)) throw httpErr(400, "Webhooks need the Studio's public https address (SERVER_URL)");
  const uri = webhookUrl(brandId);
  const topics = [...WEBHOOK_TOPICS, ...((db.getBrand(brandId)?.shopify?.scopes ?? []).includes("read_orders") ? ["ORDERS_CREATE"] : [])]; // orders → offer attribution
  const have: any = await gql(brandId, `query($uri: String) { webhookSubscriptions(first: 50, uri: $uri) { nodes { id topic } } }`, { uri });
  const existing = new Set<string>((have?.webhookSubscriptions?.nodes ?? []).map((n: any) => String(n.topic)));
  const done: string[] = [...existing].filter((t) => topics.includes(t));
  const errors: string[] = [];
  for (const topic of topics.filter((t) => !existing.has(t))) {
    const r: any = await gql(
      brandId,
      `mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) { webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id topic } userErrors { field message } } }`,
      { topic, sub: { uri, format: "JSON" } },
    );
    const errs = r?.webhookSubscriptionCreate?.userErrors ?? [];
    if (errs.length) errors.push(`${topic}: ${errs.map((e: any) => e.message).join("; ")}`);
    else done.push(topic);
  }
  db.updateBrand(brandId, (x) => void (x.shopify = { ...x.shopify!, webhooks: done, ...(errors.length ? { lastError: `Webhooks: ${errors.join(" | ")}` } : {}) }));
  return done;
}

export function verifyHmac(rawBody: Buffer, header: string | undefined, secret: string): boolean {
  if (!header) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  let given: Buffer;
  try {
    given = Buffer.from(header, "base64");
  } catch {
    return false;
  }
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

const pendingSync = new Map<string, NodeJS.Timeout>();
/** Many webhooks arrive together (one per variant / location): one sync 30 s after the last one. */
export function scheduleSync(brandId: string, delayMs = 30_000) {
  clearTimeout(pendingSync.get(brandId));
  pendingSync.set(
    brandId,
    setTimeout(() => {
      pendingSync.delete(brandId);
      void db.outsideUser(() => syncShopify(brandId)).catch((e) => console.warn(`[shopify] sync ${brandId}: ${e?.message ?? e}`));
    }, delayMs),
  );
}

/** Registered BEFORE the JSON body parser: HMAC needs the raw body. Public path (hosted.ts); the HMAC is the auth. */
export function registerShopifyWebhook(app: Express) {
  app.post("/api/shopify/webhooks/:brandId", express.raw({ type: "*/*", limit: "2mb" }), (req: Request, res) => {
    const brandId = String(req.params.brandId);
    const c = getCreds(brandId);
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    if (!c || !verifyHmac(raw, req.get("x-shopify-hmac-sha256"), c.clientSecret)) return void res.status(401).json({ error: "invalid signature" });
    const id = req.get("x-shopify-webhook-id");
    if (id) {
      const fresh = db.db.prepare("INSERT OR IGNORE INTO shopify_webhook_seen(id, at) VALUES(?, ?)").run(id, nowIso());
      if (!fresh.changes) return void res.json({ ok: true, duplicate: true });
      db.db.prepare("DELETE FROM shopify_webhook_seen WHERE at < ?").run(new Date(Date.now() - 3 * 86400_000).toISOString());
    }
    const topic = String(req.get("x-shopify-topic") ?? "");
    if (/^(products|inventory_levels)\//.test(topic)) scheduleSync(brandId);
    else if (topic === "orders/create") {
      // attribution only: the order's codes and landing page are matched to the offer log; nothing else is kept
      let o: any = {};
      try {
        o = JSON.parse(raw.toString("utf8"));
      } catch {
        /* ignore */
      }
      void import("./offers.ts").then((m) =>
        m.attributeOrder(brandId, {
          name: String(o?.name ?? o?.id ?? ""),
          codes: (Array.isArray(o?.discount_codes) ? o.discount_codes : []).map((d: any) => String(d?.code ?? "")).filter(Boolean),
          landingSite: typeof o?.landing_site === "string" ? o.landing_site : undefined,
          total: o?.total_price != null ? String(o.total_price) : undefined,
          currency: typeof o?.currency === "string" ? o.currency : undefined,
        }),
      ).catch((e) => console.warn(`[shopify] attribution ${brandId}: ${e?.message ?? e}`));
    }
    res.json({ ok: true }); // within Shopify's 5 seconds; the sync runs afterwards
  });
}

// ---------- discount codes (personalised offers) ----------
// discountCodeBasicCreate (write_discounts), 2026-10: context { all: ALL }, customerGets { value { percentage 0.00–1.00 |
// discountAmount { amount, appliesOnEachItem } }, items { all: true } }, minimumRequirement { quantity {
// greaterThanOrEqualToQuantity } | subtotal { greaterThanOrEqualToSubtotal } }, usageLimit, appliesOncePerCustomer,
// startsAt, endsAt (https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/discountCodeBasicCreate).
export interface NewCode {
  code: string;
  title: string;
  percentage?: number; // 0–100
  amount?: number;
  minQuantity?: number;
  minSubtotal?: number;
  endsAt: string;
}
export function discountInput(o: NewCode, now = new Date()) {
  const pct = o.percentage !== undefined ? Number(o.percentage) : undefined;
  const amt = o.amount !== undefined ? Number(o.amount) : undefined;
  if ((pct === undefined) === (amt === undefined)) throw new ShopifyError("A code needs exactly one of percentage or amount");
  if (pct !== undefined && !(pct > 0 && pct <= 100)) throw new ShopifyError("percentage must be between 0 and 100");
  if (amt !== undefined && !(amt > 0)) throw new ShopifyError("amount must be positive");
  return {
    title: o.title.slice(0, 255),
    code: o.code,
    startsAt: now.toISOString(),
    endsAt: o.endsAt,
    usageLimit: 1,
    appliesOncePerCustomer: true,
    context: { all: "ALL" },
    customerGets: { value: pct !== undefined ? { percentage: Math.round(pct * 100) / 10000 } : { discountAmount: { amount: amt!.toFixed(2), appliesOnEachItem: false } }, items: { all: true } },
    ...(o.minQuantity ? { minimumRequirement: { quantity: { greaterThanOrEqualToQuantity: String(Math.round(o.minQuantity)) } } } : o.minSubtotal ? { minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: Number(o.minSubtotal).toFixed(2) } } } : {}),
  };
}
export async function createDiscountCode(brandId: string, o: NewCode): Promise<{ id: string; code: string }> {
  const b = db.getBrand(brandId);
  if (!b || !shopifyConnected(b)) throw new ShopifyError("Shopify isn't connected for this brand");
  if (!(b.shopify?.scopes ?? []).includes("write_discounts")) throw new ShopifyError("The Shopify app needs the write_discounts scope to create codes");
  const r: any = await gql(
    brandId,
    `mutation($d: DiscountCodeBasicInput!) { discountCodeBasicCreate(basicCodeDiscount: $d) { codeDiscountNode { id } userErrors { field message code } } }`,
    { d: discountInput(o) },
  );
  const errs = r?.discountCodeBasicCreate?.userErrors ?? [];
  if (errs.length) throw new ShopifyError(`Shopify didn't create the code: ${errs.map((e: any) => e.message).join("; ")}`);
  const id = String(r?.discountCodeBasicCreate?.codeDiscountNode?.id ?? "");
  if (!id) throw new ShopifyError("Shopify didn't return the new code");
  db.logEvent({ brandId, action: "shopify_code_created", actor: "system", detail: { code: o.code, id, endsAt: o.endsAt } });
  return { id, code: o.code };
}

// ---------- periodic resync ----------
export const RESYNC_MS = 6 * 3600_000;
export async function shopifyResyncTick() {
  for (const b of db.listBrands()) {
    const s = shopifyOf(b);
    if (!s?.connectedAt || !getCreds(b.id)) continue;
    if (s.lastSyncAt && Date.now() - Date.parse(s.lastSyncAt) < RESYNC_MS) continue;
    await syncShopify(b.id).catch((e) => console.warn(`[shopify] resync ${b.id}: ${e?.message ?? e}`));
  }
}

// ---------- routes ----------
export function registerShopifyRoutes(app: Express) {
  const brandOr404 = (id: string) => {
    const b = db.getBrand(id);
    if (!b) throw httpErr(404, "Brand not found");
    return b;
  };
  const dashboardOnly = (req: Request) => {
    if ((HOSTED && (req as any).principal !== "session") || req.get("x-actor") !== "dashboard") throw httpErr(403, "Connect Shopify yourself in the Studio dashboard (Brand → Shopify); never paste the secret into a chat");
  };
  app.get("/api/brands/:id/shopify", (req, res) => res.json(shopifyView(brandOr404(String(req.params.id)))));
  app.post("/api/brands/:id/shopify/connect", async (req, res) => {
    dashboardOnly(req); // secrets only through the dashboard
    const b = await connectShopify(brandOr404(String(req.params.id)).id, req.body ?? {});
    let warning: string | undefined;
    try {
      await syncShopify(b.id);
      await registerWebhooks(b.id);
    } catch (e: any) {
      warning = String(e?.message ?? e);
    }
    res.json({ ...shopifyView(db.getBrand(b.id)!), warning });
  });
  app.post("/api/brands/:id/shopify/sync", async (req, res) => {
    const id = brandOr404(String(req.params.id)).id;
    const r = await syncShopify(id).catch((e) => {
      throw httpErr(502, e.message);
    });
    res.json({ ...shopifyView(db.getBrand(id)!), ...r });
  });
  app.post("/api/brands/:id/shopify/webhooks", async (req, res) => {
    const id = brandOr404(String(req.params.id)).id;
    await registerWebhooks(id).catch((e) => {
      throw httpErr(502, e.message);
    });
    res.json(shopifyView(db.getBrand(id)!));
  });
  app.delete("/api/brands/:id/shopify", (req, res) => {
    dashboardOnly(req);
    res.json(shopifyView(disconnectShopify(brandOr404(String(req.params.id)).id)));
  });
}

