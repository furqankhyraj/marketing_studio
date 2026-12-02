// Meta Ads module with a fake Graph transport (never calls Meta). Response fixtures follow the Marketing API
// shapes (adaccounts, insights with actions/action_values/purchase_roas, campaigns, adsets with targeting,
// ads with creative object_story_spec / asset_feed_spec, adimages, video source).
// Run: cd server && npm test   (throwaway DATA_DIR in the OS temp folder, .env ignored)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "meta-ads-test-"));
process.env.DATA_DIR = DATA;
process.env.SOCIAL_MCP_NO_DOTENV = "1";
for (const k of ["META_ACCESS_TOKEN", "META_AD_ACCOUNT_ID", "META_PAGE_ID", "META_API_VERSION"]) delete process.env[k];

const graph = await import("../src/meta-ads/graph.ts");
const read = await import("../src/meta-ads/read.ts");
const store = await import("../src/meta-ads/store.ts");
const db = await import("../src/db.ts");
const express = (await import("express")).default;
const { registerMetaAdsRoutes } = await import("../src/meta-ads/routes.ts");

const TOKEN = "EAAtestTOKENdoNotLeak123";
const ACT = "act_1234567890";

// ---------------------------------------------------------------- fake Graph
type Call = { method: string; path: string; params: Record<string, unknown> };
const calls: Call[] = [];
const fbError = (code: number, message: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}, status = 400) =>
  Object.assign(new Error(message), { status, response: { error: { code, message, type: "OAuthException", ...extra } }, headers, url: `https://graph.facebook.com/v27.0/x?access_token=${TOKEN}` });

const ACCOUNT = { id: ACT, account_id: "1234567890", name: "Sample Store Ads", currency: "PKR", timezone_name: "Asia/Karachi", account_status: 1, amount_spent: "12345600", spend_cap: "0", business: { name: "Sample Store" } };
let routes: Record<string, (p: Record<string, unknown>) => any> = {};
function fake(): graph.Transport {
  return async (method, p, params) => {
    const key = `${method} ${p.join("/")}`;
    calls.push({ method, path: p.join("/"), params });
    const h = routes[key];
    if (!h) throw fbError(100, `Unsupported get request. Object with ID '${p[0]}' does not exist`, { error_subcode: 33 });
    return h(params);
  };
}
function baseRoutes() {
  routes = {
    [`GET ${ACT}`]: () => ACCOUNT,
    "GET me/adaccounts": () => ({ data: [ACCOUNT, { ...ACCOUNT, id: "act_999990", account_id: "999990", name: "Other", currency: "USD", account_status: 2, amount_spent: "5000" }] }),
  };
}

before(() => {
  store.setTransportFactory(() => fake());
  store.setGraphOptions({ sleep: async () => {} });
  baseRoutes();
});
after(() => {
  store.setTransportFactory(null);
  fs.rmSync(DATA, { recursive: true, force: true });
});
const g = () => new graph.MetaGraph(fake(), { sleep: async () => {} });

// ---------------------------------------------------------------- errors
test("errors: expired token, missing permission, rate limit, invalid params, not found", () => {
  const exp = graph.toMetaError(fbError(190, "Error validating access token: Session has expired", { error_subcode: 463 }, {}, 401));
  assert.equal(exp.kind, "auth");
  assert.match(exp.message, /has expired/);
  assert.match(exp.message, /System User token/);

  const perm = graph.toMetaError(fbError(200, "(#200) Requires ads_read permission to manage the object"));
  assert.equal(perm.kind, "permission");
  assert.equal(perm.status, 403);
  assert.match(perm.message, /ads_read/);

  const usage = JSON.stringify({ "1234567890": [{ type: "ads_insights", call_count: 100, estimated_time_to_regain_access: 7 }] });
  const rl = graph.toMetaError(fbError(80004, "There have been too many calls to this ad-account.", {}, { "x-business-use-case-usage": usage }));
  assert.equal(rl.kind, "rate_limit");
  assert.equal(rl.retryAfterSec, 420);
  assert.match(rl.message, /7 min/);
  assert.equal(graph.toMetaError(fbError(17, "User request limit reached")).kind, "rate_limit");

  assert.equal(graph.toMetaError(fbError(100, "Invalid parameter")).kind, "invalid_param");
  assert.equal(graph.toMetaError(fbError(100, "Object does not exist", { error_subcode: 33 })).kind, "not_found");
  assert.equal(graph.toMetaError(fbError(2, "Service temporarily unavailable", {}, {}, 503)).kind, "transient");
});

test("errors never contain the access token or the request URL", () => {
  const withToken = fbError(100, `Bad thing access_token=${TOKEN} here`);
  const net = Object.assign(new Error(`connect ECONNRESET https://graph.facebook.com/v27.0/act_1?access_token=${TOKEN}`), {});
  for (const e of [withToken, net, fbError(190, "x", {}, {}, 401), fbError(200, "y")]) {
    const m = graph.toMetaError(e);
    assert.ok(!m.message.includes(TOKEN), m.message);
    assert.ok(!/graph\.facebook\.com/.test(m.message), m.message);
  }
});

// ---------------------------------------------------------------- retry + pagination
test("retries transient and rate-limit errors with backoff, then succeeds", async () => {
  let n = 0;
  const sleeps: number[] = [];
  const mg = new graph.MetaGraph(async () => {
    n++;
    if (n === 1) throw fbError(2, "temporarily unavailable", {}, {}, 503);
    if (n === 2) throw fbError(17, "User request limit reached");
    return { ok: true };
  }, { sleep: async (ms) => void sleeps.push(ms) });
  assert.deepEqual(await mg.get(["x"]), { ok: true });
  assert.equal(n, 3);
  assert.equal(sleeps.length, 2);
  assert.ok(sleeps[1] >= sleeps[0], "backoff grows");
});

test("does not retry auth errors, gives up after maxRetries, and does not sleep through long lockouts", async () => {
  let n = 0;
  const auth = new graph.MetaGraph(async () => {
    n++;
    throw fbError(190, "expired", { error_subcode: 463 }, {}, 401);
  }, { sleep: async () => {} });
  await assert.rejects(auth.get(["x"]), (e: any) => e.kind === "auth");
  assert.equal(n, 1);

  let m = 0;
  const flaky = new graph.MetaGraph(async () => {
    m++;
    throw fbError(2, "down", {}, {}, 503);
  }, { sleep: async () => {}, maxRetries: 2 });
  await assert.rejects(flaky.get(["x"]), (e: any) => e.kind === "transient");
  assert.equal(m, 3);

  const usage = JSON.stringify({ "1": [{ estimated_time_to_regain_access: 30 }] });
  let k = 0;
  const locked = new graph.MetaGraph(async () => {
    k++;
    throw fbError(80004, "too many calls", {}, { "x-business-use-case-usage": usage });
  }, { sleep: async () => assert.fail("must not sleep 30 minutes"), maxWaitSec: 60 });
  await assert.rejects(locked.get(["x"]), (e: any) => e.kind === "rate_limit" && e.retryAfterSec === 1800);
  assert.equal(k, 1);
});

test("writes are not retried on rate limits", async () => {
  let n = 0;
  const mg = new graph.MetaGraph(async () => {
    n++;
    throw fbError(17, "limit");
  }, { sleep: async () => {} });
  await assert.rejects(mg.call("POST", ["x"], { status: "PAUSED" }), (e: any) => e.kind === "rate_limit");
  assert.equal(n, 1);
});

test("list() follows cursors and stops at max", async () => {
  const pages = [
    { data: [{ i: 1 }, { i: 2 }], paging: { cursors: { after: "A" }, next: "https://graph.facebook.com/next?after=A" } },
    { data: [{ i: 3 }, { i: 4 }], paging: { cursors: { after: "B" }, next: "https://graph.facebook.com/next?after=B" } },
    { data: [{ i: 5 }], paging: { cursors: { after: "C" } } },
  ];
  const seen: unknown[] = [];
  const mg = new graph.MetaGraph(async (_m, _p, params) => {
    seen.push(params.after);
    return pages[params.after === "A" ? 1 : params.after === "B" ? 2 : 0];
  });
  assert.deepEqual((await mg.list(["x"])).map((r: any) => r.i), [1, 2, 3, 4, 5]);
  assert.deepEqual(seen, [undefined, "A", "B"]);
  assert.equal((await mg.list(["x"], {}, 3)).length, 3);
});

// ---------------------------------------------------------------- mapping
test("currency offsets: PKR budgets in paisa, JPY in whole yen", () => {
  assert.equal(read.fromMinor("150000", "PKR"), 1500);
  assert.equal(read.toMinor(1500.5, "PKR"), 150050);
  assert.equal(read.fromMinor("1500", "JPY"), 1500);
  assert.equal(read.fromMinor(undefined, "PKR"), undefined);
  assert.equal(read.normalizeAccountId("1234567890"), ACT);
  assert.equal(read.normalizeAccountId("act_1234567890"), ACT);
  assert.equal(read.normalizeAccountId("act_abc"), undefined);
});

test("list_ad_accounts maps status, currency and lifetime spend", async () => {
  baseRoutes();
  const rows = await read.listAdAccounts(g());
  assert.equal(rows[0].id, ACT);
  assert.equal(rows[0].currency, "PKR");
  assert.equal(rows[0].status, "ACTIVE");
  assert.equal(rows[0].amountSpent, 123456);
  assert.equal(rows[0].spendCap, undefined);
  assert.equal(rows[1].status, "DISABLED");
  assert.equal(rows[1].amountSpent, 50);
});

const insightRow = (o: Record<string, unknown>) => ({
  account_currency: "PKR",
  date_start: "2026-11-14",
  date_stop: "2026-11-20",
  impressions: "10000",
  reach: "8000",
  frequency: "1.25",
  ctr: "2",
  cpc: "25",
  cpm: "500",
  inline_link_clicks: "150",
  ...o,
});

test("performance: purchases counted once (omni first), ROAS, totals recomputed from sums", async () => {
  read.clearAccountCache();
  baseRoutes();
  routes[`GET ${ACT}/insights`] = (p) => {
    assert.equal(p.level, "campaign");
    assert.equal(p.date_preset, "last_7d");
    assert.match(String(p.fields), /campaign_name/);
    return {
      data: [
        insightRow({
          campaign_id: "111", campaign_name: "Tees - Prospecting", spend: "5000",
          actions: [{ action_type: "omni_purchase", value: "4" }, { action_type: "offsite_conversion.fb_pixel_purchase", value: "4" }, { action_type: "purchase", value: "4" }, { action_type: "omni_add_to_cart", value: "20" }, { action_type: "add_to_cart", value: "20" }],
          action_values: [{ action_type: "omni_purchase", value: "16000" }, { action_type: "purchase", value: "16000" }],
          purchase_roas: [{ action_type: "omni_purchase", value: "3.2" }],
        }),
        insightRow({ campaign_id: "222", campaign_name: "Retargeting", spend: "15000", impressions: "30000", reach: "10000", ctr: "1", actions: [{ action_type: "purchase", value: "6" }], action_values: [{ action_type: "purchase", value: "30000" }] }),
      ],
    };
  };
  const r = await read.getPerformance(g(), ACT, { level: "campaign" });
  assert.equal(r.currency, "PKR");
  assert.equal(r.rows[0].id, "222", "sorted by spend");
  const tees = r.rows.find((x) => x.id === "111")!;
  assert.equal(tees.purchases, 4, "not 12");
  assert.equal(tees.addToCart, 20, "not 40");
  assert.equal(tees.purchaseValue, 16000);
  assert.equal(tees.roas, 3.2);
  const retarget = r.rows.find((x) => x.id === "222")!;
  assert.equal(retarget.roas, 2, "computed when purchase_roas is missing");
  assert.equal(r.totals.spend, 20000);
  assert.equal(r.totals.purchases, 10);
  assert.equal(r.totals.roas, 2.3);
  assert.equal(r.totals.ctr, 1.25, "(200 + 300) clicks / 40000 impressions");
  assert.equal(r.totals.cpm, 500);
  assert.equal(r.totals.frequency, 2.22);
});

test("performance: since/until and validation", async () => {
  read.clearAccountCache();
  baseRoutes();
  routes[`GET ${ACT}/insights`] = (p) => {
    assert.deepEqual(p.time_range, { since: "2026-11-01", until: "2026-11-20" });
    assert.equal(p.date_preset, undefined);
    return { data: [] };
  };
  const r = await read.getPerformance(g(), ACT, { since: "2026-11-01", until: "2026-11-20" });
  assert.equal(r.rows.length, 0);
  assert.equal(r.totals.spend, 0);
  await assert.rejects(read.getPerformance(g(), ACT, { since: "2026-11-20", until: "2026-11-01" }), /on or before/);
  await assert.rejects(read.getPerformance(g(), ACT, { since: "Nov 1", until: "2026-11-20" }), /YYYY-MM-DD/);
  await assert.rejects(read.getPerformance(g(), ACT, { datePreset: "last_fortnight" }), /datePreset must be one of/);
  await assert.rejects(read.getPerformance(g(), ACT, { level: "campaign", filterIds: ["1; DROP"] }), /numeric/);
});

test("campaigns and ad sets: budgets in major units, targeting summary with city radius and Advantage+", async () => {
  read.clearAccountCache();
  baseRoutes();
  routes[`GET ${ACT}/campaigns`] = (p) => {
    assert.deepEqual(p.effective_status, ["ACTIVE"]);
    return { data: [{ id: "111", name: "Tees", status: "ACTIVE", effective_status: "ACTIVE", objective: "OUTCOME_SALES", daily_budget: "300000", bid_strategy: "LOWEST_COST_WITHOUT_CAP" }] };
  };
  const camps = await read.listCampaigns(g(), ACT, { statuses: ["active", "bogus"] });
  assert.equal(camps[0].dailyBudget, 3000);
  assert.equal(camps[0].objective, "OUTCOME_SALES");

  routes["GET 111/adsets"] = () => ({
    data: [{
      id: "333", name: "Karachi 18-34", campaign_id: "111", status: "ACTIVE", effective_status: "ACTIVE", optimization_goal: "OFFSITE_CONVERSIONS", billing_event: "IMPRESSIONS", daily_budget: "150000",
      targeting: { geo_locations: { cities: [{ key: "2511244", name: "Karachi", radius: 40, distance_unit: "kilometer" }] }, age_min: 18, age_max: 34, genders: [1], flexible_spec: [{ interests: [{ id: "6003", name: "Streetwear" }] }], targeting_automation: { advantage_audience: 1 }, publisher_platforms: ["instagram"] },
    }],
  });
  const sets = await read.listAdSets(g(), ACT, { campaignId: "111" });
  assert.equal(sets[0].dailyBudget, 1500);
  assert.equal(sets[0].targetingSummary, "Karachi +40km · 18–34 · men · interests: Streetwear · Advantage+ audience on · placements: instagram");
  await assert.rejects(read.listAdSets(g(), ACT, { campaignId: "../me" }), /numeric/);
});

test("creatives: text, headline, CTA, image hashes resolved, video source, dynamic variants", async () => {
  read.clearAccountCache();
  baseRoutes();
  routes["GET 555"] = (p) => {
    assert.match(String(p.fields), /creative\{/);
    return {
      id: "555",
      creative: {
        id: "777", name: "Drop 04",
        object_story_spec: { page_id: "4242", link_data: { message: "280GSM. Cut for Karachi heat.", name: "The Heavyweight Tee", description: "Free delivery", link: "https://example.com/tee", image_hash: "abc123", call_to_action: { type: "SHOP_NOW" } } },
        asset_feed_spec: { bodies: [{ text: "A" }, { text: "B" }], titles: [{ text: "T1" }, { text: "T2" }], videos: [{ video_id: "888888" }] },
      },
    };
  };
  routes[`GET ${ACT}/adimages`] = (p) => {
    assert.deepEqual(p.hashes, ["abc123"]);
    return { data: [{ hash: "abc123", url: "https://scontent.example/tee.jpg", permalink_url: "https://www.facebook.com/ads/image/?d=abc" }] };
  };
  routes["GET 888888"] = () => ({ source: "https://video.example/888.mp4", picture: "https://video.example/888.jpg" });
  const [c] = await read.getAdCreatives(g(), ACT, { adId: "555" });
  assert.equal(c.primaryText, "280GSM. Cut for Karachi heat.");
  assert.equal(c.headline, "The Heavyweight Tee");
  assert.equal(c.callToAction, "SHOP_NOW");
  assert.equal(c.linkUrl, "https://example.com/tee");
  assert.deepEqual(c.imageUrls, ["https://www.facebook.com/ads/image/?d=abc"]);
  assert.deepEqual(c.videoIds, ["888888"]);
  assert.deepEqual(c.videoUrls, ["https://video.example/888.mp4"]);
  assert.deepEqual(c.variants, { primaryText: ["A", "B"], headlines: ["T1", "T2"] });
  assert.equal((c as any).imageHashes, undefined, "internal field not returned");
});

// ---------------------------------------------------------------- routes (per brand)
test("routes: per-brand config, env token, validation, and no token in any response", async () => {
  read.clearAccountCache();
  baseRoutes();
  routes[`GET ${ACT}/insights`] = () => ({ data: [insightRow({ account_id: "1234567890", account_name: "Sample Store Ads", spend: "1000" })] });
  const now = new Date().toISOString();
  db.saveBrand({ id: "b1", name: "Sample Store", analysisStatus: "idle", igConnected: false, createdAt: now, updatedAt: now });
  db.saveBrand({ id: "b2", name: "Other brand", analysisStatus: "idle", igConnected: false, createdAt: now, updatedAt: now });

  const app = express();
  app.use(express.json());
  registerMetaAdsRoutes(app);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err?.status ?? 500).json({ error: String(err?.message ?? err) }));
  const srv = http.createServer(app).listen(0);
  const port = (srv.address() as any).port;
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    assert.ok(!text.includes(TOKEN), `token leaked in ${method} ${p}: ${text}`);
    return { status: r.status, json: JSON.parse(text) };
  };
  try {
    // no token anywhere yet
    let r = await call("GET", "/api/brands/b1/meta-ads/performance");
    assert.equal(r.status, 400);
    assert.match(r.json.error, /META_ACCESS_TOKEN/);

    process.env.META_ACCESS_TOKEN = TOKEN;
    r = await call("GET", "/api/brands/b1/meta-ads/performance");
    assert.equal(r.status, 409, "no ad account linked yet");
    assert.match(r.json.error, /meta_ads_connect/);

    r = await call("PUT", "/api/brands/b1/meta-ads", { adAccountId: "act_bad" });
    assert.equal(r.status, 400);

    process.env.META_AD_ACCOUNT_ID = "1234567890";
    process.env.META_PAGE_ID = "4242424242";
    r = await call("PUT", "/api/brands/b1/meta-ads", { fromEnv: true });
    assert.equal(r.status, 200);
    assert.equal(r.json.adAccountId, ACT);
    assert.equal(r.json.pageId, "4242424242");
    assert.equal(r.json.tokenSource, "env");
    assert.equal(r.json.account.name, "Sample Store Ads", "verified on save");

    // env account ids are never used implicitly for another brand
    r = await call("GET", "/api/brands/b2/meta-ads/campaigns");
    assert.equal(r.status, 409);

    r = await call("GET", "/api/brands/b1/meta-ads/performance?datePreset=yesterday");
    assert.equal(r.status, 200);
    assert.equal(r.json.totals.spend, 1000);
    assert.equal(r.json.currency, "PKR");

    // a brand-specific token is stored write-only and wins over the env token
    r = await call("PUT", "/api/brands/b2/meta-ads", { token: "EAAbrandTwoToken999", adAccountId: "999990" });
    assert.equal(r.json.tokenSource, "brand");
    assert.ok(!JSON.stringify(r.json).includes("EAAbrandTwoToken999"));
    assert.ok(!JSON.stringify(db.getBrand("b2")).includes("EAAbrandTwoToken999"), "token not in the brand document");
    r = await call("GET", "/api/brands/b2/meta-ads");
    assert.equal(r.json.tokenSource, "brand");
    r = await call("PUT", "/api/brands/b2/meta-ads", { token: "" });
    assert.equal(r.json.tokenSource, "env");

    // errors from Meta come back as clear messages with the right status
    routes[`GET ${ACT}/campaigns`] = () => {
      throw fbError(200, "(#200) Requires ads_read permission");
    };
    r = await call("GET", "/api/brands/b1/meta-ads/campaigns");
    assert.equal(r.status, 403);
    assert.match(r.json.error, /ads_read/);

    r = await call("GET", "/api/brands/nope/meta-ads");
    assert.equal(r.status, 404);

    // config changes are in the brand's action history
    assert.ok(db.listBrandEvents("b1").some((e) => e.action === "meta_ads_config"));
    // deleting a brand removes its stored token
    db.deleteBrand("b2");
    assert.equal(store.tokenSource("b2"), "env");
  } finally {
    srv.close();
    for (const k of ["META_ACCESS_TOKEN", "META_AD_ACCOUNT_ID", "META_PAGE_ID"]) delete process.env[k];
  }
  // every call that reached the transport was a read
  assert.ok(calls.every((c) => c.method === "GET"));
});
