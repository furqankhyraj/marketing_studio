// Meta Ads writes (phase 2 + 3) and the setup checklist, against a fake Graph (never calls Meta).
// Run: cd server && npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "meta-ads-write-"));
process.env.DATA_DIR = DATA;
process.env.SOCIAL_MCP_NO_DOTENV = "1";
for (const k of ["META_ACCESS_TOKEN", "META_AD_ACCOUNT_ID", "META_PAGE_ID", "META_API_VERSION", "META_BUSINESS_ID", "META_APP_ID"]) delete process.env[k];

const graph = await import("../src/meta-ads/graph.ts");
const write = await import("../src/meta-ads/write.ts");
const media = await import("../src/meta-ads/media.ts");
const read = await import("../src/meta-ads/read.ts");
const store = await import("../src/meta-ads/store.ts");
const db = await import("../src/db.ts");
const express = (await import("express")).default;
const { registerMetaAdsRoutes } = await import("../src/meta-ads/routes.ts");

const ACT = "act_1234567890";
const OTHER = "9999999999";
const ACCOUNT = { id: ACT, name: "Sample Store Ads", currency: "PKR", status: "ACTIVE" };

type Call = { method: string; path: string; params: Record<string, any> };
let calls: Call[] = [];
let routes: Record<string, (p: Record<string, any>) => any> = {};
const fake: graph.Transport = async (method, p, params) => {
  const key = `${method} ${p.join("/")}`;
  calls.push({ method, path: p.join("/"), params });
  const h = routes[key];
  if (!h) throw Object.assign(new Error("nope"), { status: 400, response: { error: { code: 100, error_subcode: 33, message: `no route ${key}` } } });
  return h(params);
};
const g = () => new graph.MetaGraph(fake, { sleep: async () => {} });
const posts = () => calls.filter((c) => c.method === "POST");
const own = (o: Record<string, any>) => ({ account_id: "1234567890", ...o });

function reset() {
  calls = [];
  read.clearAccountCache();
  routes = {
    [`GET ${ACT}`]: () => ({ id: ACT, account_id: "1234567890", name: "Sample Store Ads", currency: "PKR", account_status: 1 }),
    "GET 111": () => own({ id: "111", name: "Tees - Sales", status: "PAUSED", effective_status: "PAUSED", objective: "OUTCOME_SALES", daily_budget: "0" }),
    "GET 222": () => own({ id: "222", name: "Karachi 18-34", status: "ACTIVE", effective_status: "ACTIVE", daily_budget: "300000", campaign_id: "111", ads: { data: [{ id: "501", name: "A" }, { id: "502", name: "B" }] } }),
    "GET 333": () => ({ id: "333", name: "Someone else's", status: "PAUSED", account_id: OTHER }),
    "GET 444": () => own({ id: "444", name: "CBO campaign", objective: "OUTCOME_TRAFFIC", daily_budget: "500000" }),
    "GET 555": () => own({ id: "555", name: "Big set", campaign_id: "111", ads: { data: [1, 2, 3, 4, 5].map((i) => ({ id: `60${i}`, name: `ad ${i}` })) } }),
    "GET 777": () => own({ id: "777", name: "creative" }),
    "GET 4242": () => ({ name: "Sample Store", instagram_business_account: { id: "17841400000000001", username: "sample.store" } }),
    "GET 888888": () => ({ picture: "https://video.example/888.jpg", status: { video_status: "ready" } }),
    "POST 222": () => ({ success: true }),
    "POST 222/copies": () => ({ copied_adset_id: "2229", ad_object_ids: [{ copied_id: "5019" }, { copied_id: "5029" }] }),
    "POST 555/copies": () => ({ copied_adset_id: "5559" }),
    [`POST ${ACT}/campaigns`]: () => ({ id: "900001" }),
    [`POST ${ACT}/adsets`]: () => ({ id: "900002" }),
    [`POST ${ACT}/adcreatives`]: () => ({ id: "900003" }),
    [`POST ${ACT}/ads`]: () => ({ id: "900004" }),
  };
  for (let i = 1; i <= 5; i++) routes[`POST 60${i}/copies`] = () => ({ copied_ad_id: `70${i}` });
}

before(() => {
  store.setTransportFactory(() => fake);
  store.setGraphOptions({ sleep: async () => {} });
});
after(() => {
  store.setTransportFactory(null);
  store.setUploaderFactory(null);
  fs.rmSync(DATA, { recursive: true, force: true });
});

// ---------------------------------------------------------------- preview / confirm engine
test("set_status: preview sends nothing; confirm with matching changeId applies; stale changeId refused", async () => {
  reset();
  const plan = await write.planSetStatus(g(), ACCOUNT, { objectType: "adset", id: "222", status: "PAUSED" });
  const prev = await write.runWrite(g(), plan, {});
  assert.equal(prev.mode, "preview");
  assert.deepEqual(prev.before, { status: "ACTIVE", effectiveStatus: "ACTIVE" });
  assert.deepEqual(prev.after, { status: "PAUSED" });
  assert.equal(posts().length, 0, "preview must not write");

  const applied = await write.runWrite(g(), await write.planSetStatus(g(), ACCOUNT, { objectType: "adset", id: "222", status: "PAUSED" }), { confirm: true, changeId: prev.changeId });
  assert.equal(applied.mode, "applied");
  assert.deepEqual(posts(), [{ method: "POST", path: "222", params: { status: "PAUSED" } }]);

  // the ad set was resumed by someone else meanwhile → the previewed change no longer matches
  routes["GET 222"] = () => own({ id: "222", name: "Karachi 18-34", status: "ACTIVE", effective_status: "ACTIVE", daily_budget: "450000" });
  const budgetPrev = await write.runWrite(g(), await write.planDailyBudget(g(), ACCOUNT, { objectType: "adset", id: "222", dailyBudget: 5000 }), {});
  routes["GET 222"] = () => own({ id: "222", name: "Karachi 18-34", status: "ACTIVE", daily_budget: "600000" });
  await assert.rejects(write.runWrite(g(), await write.planDailyBudget(g(), ACCOUNT, { objectType: "adset", id: "222", dailyBudget: 5000 }), { confirm: true, changeId: budgetPrev.changeId }), (e: any) => e.status === 409);
});

test("every target must belong to this brand's ad account", async () => {
  reset();
  await assert.rejects(write.planSetStatus(g(), ACCOUNT, { objectType: "campaign", id: "333", status: "PAUSED" }), (e: any) => e.kind === "permission" && /different ad account/.test(e.message));
  await assert.rejects(write.planCreateAd(g(), ACCOUNT, { adsetId: "333", creativeId: "777", name: "x" }), /different ad account/);
  await assert.rejects(write.planSetStatus(g(), ACCOUNT, { objectType: "ad", id: "../me", status: "PAUSED" }), /numeric/);
});

test("resume warns that it spends money and when a parent is paused; no-op refused", async () => {
  reset();
  routes["GET 222"] = () => own({ id: "222", name: "Karachi 18-34", status: "PAUSED", effective_status: "CAMPAIGN_PAUSED" });
  const p = await write.planSetStatus(g(), ACCOUNT, { objectType: "adset", id: "222", status: "ACTIVE" });
  assert.ok(p.warnings.some((w) => /spend money/.test(w)));
  assert.ok(p.warnings.some((w) => /parent is paused/.test(w)));
  await assert.rejects(write.planSetStatus(g(), ACCOUNT, { objectType: "adset", id: "222", status: "PAUSED" }), /already PAUSED/);
});

// ---------------------------------------------------------------- budgets + duplicate
test("daily budget: PKR in paisa, before → after, big-jump warning, campaign-budget and lifetime cases", async () => {
  reset();
  const p = await write.planDailyBudget(g(), ACCOUNT, { objectType: "adset", id: "222", dailyBudget: 7500 });
  assert.deepEqual(p.before, { dailyBudget: 3000, currency: "PKR" });
  assert.deepEqual(p.after, { dailyBudget: 7500, currency: "PKR" });
  assert.deepEqual(p.request.params, { daily_budget: 750000 });
  assert.ok(p.warnings.some((w) => /2\.5×/.test(w)));
  routes["GET 222"] = () => own({ id: "222", name: "Under CBO", daily_budget: "0" });
  await assert.rejects(write.planDailyBudget(g(), ACCOUNT, { objectType: "adset", id: "222", dailyBudget: 100 }), /campaign sets the budget/);
  routes["GET 222"] = () => own({ id: "222", name: "Lifetime", lifetime_budget: "9000000" });
  await assert.rejects(write.planDailyBudget(g(), ACCOUNT, { objectType: "adset", id: "222", dailyBudget: 100 }), /lifetime budget/);
  await assert.rejects(write.planDailyBudget(g(), ACCOUNT, { objectType: "adset", id: "222", dailyBudget: -5 }), /positive/);
});

test("duplicate ad set: deep copy for ≤3 ads, ad-by-ad copy beyond; always PAUSED", async () => {
  reset();
  const small = await write.runWrite(g(), await write.planDuplicateAdset(g(), ACCOUNT, { adsetId: "222" }), { confirm: true });
  assert.equal(posts()[0].params.deep_copy, true);
  assert.equal(posts()[0].params.status_option, "PAUSED");
  assert.deepEqual(small.result, { adsetId: "2229", adIds: ["5019", "5029"], status: "PAUSED" });

  calls = [];
  const big = await write.runWrite(g(), await write.planDuplicateAdset(g(), ACCOUNT, { adsetId: "555", nameSuffix: " v2" }), { confirm: true });
  assert.equal(posts()[0].params.deep_copy, false);
  assert.equal(posts().length, 6, "1 ad set copy + 5 ad copies");
  assert.ok(posts().slice(1).every((c) => c.params.adset_id === "5559" && c.params.status_option === "PAUSED"));
  assert.deepEqual((big.result as any).adIds, ["701", "702", "703", "704", "705"]);
});

// ---------------------------------------------------------------- phase 3: create (PAUSED)
test("create campaign: forced PAUSED, budget on ad sets needs the budget-sharing flag, CBO in paisa", () => {
  const a = write.planCreateCampaign(ACCOUNT, { name: "Winter drop", objective: "OUTCOME_SALES" });
  assert.equal(a.request.params.status, "PAUSED");
  assert.deepEqual(a.request.params.special_ad_categories, []);
  assert.equal(a.request.params.is_adset_budget_sharing_enabled, false);
  const b = write.planCreateCampaign(ACCOUNT, { name: "CBO", objective: "OUTCOME_TRAFFIC", dailyBudget: 2500 });
  assert.equal(b.request.params.daily_budget, 250000);
  assert.equal(b.request.params.is_adset_budget_sharing_enabled, undefined);
  assert.throws(() => write.planCreateCampaign(ACCOUNT, { name: "x", objective: "OUTCOME_APP_PROMOTION" as any }), /objective must be one of/);
});

test("create ad set: Karachi radius, ages, interests, Advantage+ audience, placements, pixel, PAUSED", async () => {
  reset();
  const p = await write.planCreateAdSet(g(), ACCOUNT, { pixelId: "123456789" }, {
    campaignId: "111", name: "Karachi 18-34 streetwear", dailyBudget: 3000,
    cities: [{ key: "2511244", name: "Karachi", radiusKm: 40 }], ageMin: 18, ageMax: 34, genders: ["men"],
    interests: [{ id: "6003139266461", name: "Streetwear" }], advantageAudience: true,
    placements: { platforms: ["instagram"], instagramPositions: ["stream", "reels", "story"] },
  });
  const t = p.request.params.targeting as any;
  assert.deepEqual(t.geo_locations, { cities: [{ key: "2511244", radius: 40, distance_unit: "kilometer" }] });
  assert.equal(t.age_min, 18);
  assert.equal(t.age_max, 34);
  assert.deepEqual(t.genders, [1]);
  assert.deepEqual(t.flexible_spec, [{ interests: [{ id: "6003139266461", name: "Streetwear" }] }]);
  assert.deepEqual(t.targeting_automation, { advantage_audience: 1 });
  assert.deepEqual(t.publisher_platforms, ["instagram"]);
  assert.equal(p.request.params.status, "PAUSED");
  assert.equal(p.request.params.optimization_goal, "OFFSITE_CONVERSIONS");
  assert.deepEqual(p.request.params.promoted_object, { pixel_id: "123456789", custom_event_type: "PURCHASE" });
  assert.equal(p.request.params.daily_budget, 300000);
  assert.ok(p.warnings.some((w) => /Advantage\+ audience is on/.test(w)));

  await assert.rejects(write.planCreateAdSet(g(), ACCOUNT, {}, { campaignId: "111", name: "x", dailyBudget: 100, countries: ["PK"] }), /needs the brand's Meta Pixel/);
  await assert.rejects(write.planCreateAdSet(g(), ACCOUNT, {}, { campaignId: "444", name: "x", dailyBudget: 100, countries: ["PK"] }), /campaign budget/);
  await assert.rejects(write.planCreateAdSet(g(), ACCOUNT, { pixelId: "1" }, { campaignId: "111", name: "x", dailyBudget: 100 }), /at least one location/);
  await assert.rejects(write.planCreateAdSet(g(), ACCOUNT, { pixelId: "1" }, { campaignId: "111", name: "x", dailyBudget: 100, cities: [{ key: "Karachi" }] }), /meta_ads_lookup/);
  const traffic = await write.planCreateAdSet(g(), ACCOUNT, {}, { campaignId: "444", name: "t", countries: ["pk"] });
  assert.equal(traffic.request.params.daily_budget, undefined, "CBO campaign");
  assert.equal(traffic.request.params.optimization_goal, "LINK_CLICKS");
  assert.deepEqual((traffic.request.params.targeting as any).geo_locations, { countries: ["PK"] });
});

test("create creative: image and video specs, Instagram identity from the Page, copy warnings, https only", async () => {
  reset();
  const lint = (t: string) => (/unlock/i.test(t) ? ['"unlock": machine-sounding'] : []);
  const img = await write.planCreateCreative(g(), ACCOUNT, { pageId: "4242" }, { imageHash: "abc123", primaryText: "280GSM. Cut for Karachi heat. Unlock your style today with our new heavyweight tee collection made for summer evenings in the city.", headline: "The Heavyweight Tee", link: "https://store.example.test/tee?utm_source=meta" }, lint);
  const spec = img.request.params.object_story_spec as any;
  assert.equal(spec.page_id, "4242");
  assert.equal(spec.instagram_user_id, "17841400000000001");
  assert.equal(spec.link_data.image_hash, "abc123");
  assert.equal(spec.link_data.name, "The Heavyweight Tee");
  assert.deepEqual(spec.link_data.call_to_action, { type: "SHOP_NOW", value: { link: "https://store.example.test/tee?utm_source=meta" } });
  assert.ok(img.warnings.some((w) => /@sample\.store/.test(w)));
  assert.ok(img.warnings.some((w) => /See more/.test(w)));
  assert.ok(img.warnings.some((w) => /Copy: "unlock"/.test(w)));

  const vid = await write.planCreateCreative(g(), ACCOUNT, { pageId: "4242", instagramUserId: "17841400000000001" }, { videoId: "888888", primaryText: "Drop 04 is live", link: "https://sample.store", callToAction: "ORDER_NOW" });
  const v = (vid.request.params.object_story_spec as any).video_data;
  assert.equal(v.video_id, "888888");
  assert.equal(v.image_url, "https://video.example/888.jpg");
  assert.equal(v.call_to_action.type, "ORDER_NOW");

  await assert.rejects(write.planCreateCreative(g(), ACCOUNT, { pageId: "4242" }, { imageHash: "a", primaryText: "x", link: "http://insecure.example" }), /https/);
  await assert.rejects(write.planCreateCreative(g(), ACCOUNT, { pageId: "4242" }, { imageHash: "a", videoId: "888888", primaryText: "x", link: "https://a.example" }), /exactly one/);
  await assert.rejects(write.planCreateCreative(g(), ACCOUNT, {}, { imageHash: "a", primaryText: "x", link: "https://a.example" }), /Page/);
});

test("create ad: PAUSED, ad set and creative checked", async () => {
  reset();
  const p = await write.planCreateAd(g(), ACCOUNT, { adsetId: "222", creativeId: "777", name: "Tee - video 1" });
  assert.deepEqual(p.request.params, { name: "Tee - video 1", adset_id: "222", creative: { creative_id: "777" }, status: "PAUSED" });
});

test("nothing created by phase 3 can be ACTIVE", async () => {
  reset();
  const plans = [
    write.planCreateCampaign(ACCOUNT, { name: "c", objective: "OUTCOME_TRAFFIC" }),
    await write.planCreateAdSet(g(), ACCOUNT, {}, { campaignId: "444", name: "s", countries: ["PK"] }),
    await write.planCreateAd(g(), ACCOUNT, { adsetId: "222", creativeId: "777", name: "a" }),
    await write.planDuplicateAdset(g(), ACCOUNT, { adsetId: "222" }),
  ];
  for (const p of plans) assert.ok(!JSON.stringify(p.request.params).includes('"ACTIVE"'), p.action);
});

// ---------------------------------------------------------------- uploads
test("upload: only studio files of this brand; image hash and video id returned", async () => {
  reset();
  const now = new Date().toISOString();
  db.saveBrand({ id: "b1", name: "Sample Store", analysisStatus: "idle", igConnected: false, createdAt: now, updatedAt: now });
  const dir = path.join(DATA, "uploads", "b1");
  fs.mkdirSync(dir, { recursive: true });
  const jpg = path.join(dir, "tee.jpg");
  fs.writeFileSync(jpg, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const mp4 = path.join(dir, "reel.mp4");
  fs.writeFileSync(mp4, Buffer.alloc(64));
  db.saveAsset({ id: "img1", brandId: "b1", kind: "image", url: "http://localhost/files/uploads/b1/tee.jpg", path: jpg, originalName: "tee.jpg", mime: "image/jpeg", size: 4, createdAt: now });
  db.saveAsset({ id: "vid1", brandId: "b1", kind: "video", url: "http://localhost/files/uploads/b1/reel.mp4", path: mp4, originalName: "reel.mp4", mime: "video/mp4", size: 64, createdAt: now });
  db.saveAsset({ id: "evil", brandId: "b1", kind: "image", url: "x", path: "/etc/hosts", originalName: "hosts", mime: "image/jpeg", size: 1, createdAt: now });

  const uploads: { kind: string; name: string; size: number }[] = [];
  const up: media.Uploader = async (kind, _acct, file) => {
    uploads.push({ kind, name: file.name, size: file.bytes.length });
    return kind === "image" ? { images: { [file.name]: { hash: "HASH123", url: "https://scontent.example/tee.jpg" } } } : { id: "888888" };
  };
  const prev = await media.uploadMedia(g(), up, ACCOUNT, "b1", { assetId: "img1" }, {});
  assert.equal(prev.mode, "preview");
  assert.equal(uploads.length, 0);
  const img = await media.uploadMedia(g(), up, ACCOUNT, "b1", { assetId: "img1" }, { confirm: true, changeId: prev.changeId });
  assert.deepEqual(img.result, { imageHash: "HASH123", url: "https://scontent.example/tee.jpg" });
  const vid = await media.uploadMedia(g(), up, ACCOUNT, "b1", { assetId: "vid1" }, { confirm: true, sleep: async () => {} });
  assert.deepEqual(vid.result, { videoId: "888888", status: "ready" });
  assert.deepEqual(uploads.map((u) => u.kind), ["image", "video"]);

  assert.throws(() => media.resolveMedia("b1", { assetId: "evil" }), /missing from the studio data folder/);
  assert.throws(() => media.resolveMedia("other-brand", { assetId: "img1" }), /not found for this brand/);
});

// ---------------------------------------------------------------- routes + setup checklist
test("routes: preview writes nothing, apply is logged, setup checklist links to the exact Meta pages", async () => {
  reset();
  const now = new Date().toISOString();
  db.saveBrand({ id: "b2", name: "Sample Store (client)", analysisStatus: "idle", igConnected: false, createdAt: now, updatedAt: now });
  const app = express();
  app.use(express.json());
  registerMetaAdsRoutes(app);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err?.status ?? 500).json({ error: String(err?.message ?? err) }));
  const srv = http.createServer(app).listen(0);
  const port = (srv.address() as any).port;
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  try {
    // before any token: the checklist still works and points at the right pages
    await call("PUT", "/api/meta-ads/setup", { businessId: "1000000000000001", appId: "2000000000000002" });
    let r = await call("GET", "/api/brands/b2/meta-ads/setup");
    assert.equal(r.status, 200);
    const step = (id: string) => r.json.steps.find((s: any) => s.id === id);
    assert.equal(step("ids").status, "done");
    assert.match(step("app").link, /developers\.facebook\.com\/apps\/2000000000000002\/dashboard\/\?business_id=1000000000000001/);
    assert.match(step("system_user").link, /latest\/settings\/system_users\?business_id=1000000000000001/);
    assert.equal(step("env").status, "todo");
    assert.equal(r.json.next, "system_user");
    assert.equal(r.json.readyToLaunch, false);

    process.env.META_ACCESS_TOKEN = "EAAfakeTokenForTests";
    r = await call("PUT", "/api/brands/b2/meta-ads", { adAccountId: ACT, pageId: "424242424242", clientBusinessId: "1000000000000006" });
    assert.equal(r.status, 200);
    routes["GET me/adaccounts"] = () => ({ data: [{ id: ACT, account_id: "1234567890", name: "Sample Store Ads", currency: "PKR", account_status: 1 }] });
    routes["GET me/permissions"] = () => ({ data: ["ads_read", "business_management", "ads_management", "pages_show_list", "pages_read_engagement"].map((permission) => ({ permission, status: "granted" })) });
    r = await call("GET", "/api/brands/b2/meta-ads/setup");
    assert.match(step("partner").link, /latest\/settings\/partners\?business_id=1000000000000006/);
    assert.match(step("partner").detail, /1000000000000001/);
    assert.equal(step("partner").status, "done");
    assert.equal(step("token").status, "todo");
    assert.match(step("token").detail, /pages_manage_ads, instagram_basic/);
    assert.equal(step("billing").status, "done");
    assert.match(step("billing").link, /adsmanager\.facebook\.com\/adsmanager\/manage\/campaigns\?act=1234567890/);
    assert.equal(r.json.readyToRead, true);
    assert.equal(r.json.readyToLaunch, false);

    // preview over HTTP sends no POST to Meta
    calls = [];
    r = await call("POST", "/api/brands/b2/meta-ads/write/update_daily_budget", { objectType: "adset", id: "222", dailyBudget: 3600 });
    assert.equal(r.json.mode, "preview");
    assert.equal(r.json.request.path, "222");
    assert.equal(posts().length, 0);
    const changeId = r.json.changeId;
    r = await call("POST", "/api/brands/b2/meta-ads/write/update_daily_budget", { objectType: "adset", id: "222", dailyBudget: 3600, confirm: true, changeId });
    assert.equal(r.status, 400, "spending money needs userConfirmed");
    assert.match(r.json.error, /userConfirmed: true/);
    assert.equal(posts().length, 0);
    r = await call("POST", "/api/brands/b2/meta-ads/write/update_daily_budget", { objectType: "adset", id: "222", dailyBudget: 3600, confirm: true, changeId, userConfirmed: true });
    assert.equal(r.json.mode, "applied");
    assert.deepEqual(posts().map((c) => c.params), [{ daily_budget: 360000 }]);
    const ev = db.listBrandEvents("b2").find((e) => e.action === "meta_ads_update_daily_budget");
    assert.ok(ev, "applied write is in the action history");
    assert.deepEqual((ev!.detail as any).before, { dailyBudget: 3000, currency: "PKR" });

    r = await call("POST", "/api/brands/b2/meta-ads/write/launch_rockets", {});
    assert.equal(r.status, 404);
    r = await call("POST", "/api/brands/b2/meta-ads/write/set_status", { objectType: "campaign", id: "333", status: "ACTIVE", confirm: true, userConfirmed: true });
    assert.equal(r.status, 403, "another account's campaign");
  } finally {
    srv.close();
    delete process.env.META_ACCESS_TOKEN;
  }
});

// ---------------------------------------------------------------- audience estimate (read-only)
test("estimate: total range, age split with shares, -1 means unavailable, never writes", async () => {
  reset();
  const { estimateAudience } = await import("../src/meta-ads/estimate.ts");
  const seen: any[] = [];
  routes[`GET ${ACT}/reachestimate`] = (p) => {
    seen.push(p.targeting_spec);
    const t = p.targeting_spec;
    if (t.age_min === 18 && t.age_max === 24) return { data: { estimate_ready: true, users_lower_bound: 300000, users_upper_bound: 400000 } };
    if (t.age_min === 25 && t.age_max === 30) return { data: { estimate_ready: true, users_lower_bound: 100000, users_upper_bound: 200000 } };
    return { data: { estimate_ready: true, users_lower_bound: 400000, users_upper_bound: 600000 } };
  };
  const r = await estimateAudience(g(), ACCOUNT, { cities: [{ key: "2511244", name: "Karachi", radiusKm: 40 }], ageMin: 18, ageMax: 30, breakdown: "age" });
  assert.deepEqual(r.total, { lower: 400000, upper: 600000, ready: true, available: true });
  assert.deepEqual(r.breakdown!.slices.map((s) => [s.label, s.sharePct]), [["18–24", 70], ["25–30", 30]]);
  assert.equal(seen[0].geo_locations.cities[0].key, "2511244");
  assert.equal(posts().length, 0);

  routes[`GET ${ACT}/reachestimate`] = () => ({ data: [{ estimate_ready: true, users_lower_bound: -1, users_upper_bound: -1 }] });
  const none = await estimateAudience(g(), ACCOUNT, { countries: ["PK"], breakdown: "gender" });
  assert.equal(none.total.available, false);
  assert.ok(none.notes.some((n) => /does not mean the audience is empty/.test(n)));
  assert.ok(none.breakdown!.slices.every((s) => s.sharePct === null));
  await assert.rejects(estimateAudience(g(), ACCOUNT, { countries: ["PK"], breakdown: "city" }), /at least two cities/);
});

test("click-to-message: Instagram Direct / WhatsApp ad sets and creatives use Meta's documented fields; retargeting audiences", async () => {
  reset();
  routes["GET 666"] = () => own({ id: "666", name: "DM campaign", objective: "OUTCOME_ENGAGEMENT", daily_budget: "0" });
  const ig = await write.planCreateAdSet(g(), ACCOUNT, { pageId: "4242" }, { campaignId: "666", name: "DM", dailyBudget: 1000, countries: ["PK"], destination: "instagram_direct", customAudiences: [{ id: "238000000000001" }] });
  const p = ig.request.params as any;
  assert.equal(p.destination_type, "INSTAGRAM_DIRECT");
  assert.equal(p.optimization_goal, "CONVERSATIONS");
  assert.equal(p.billing_event, "IMPRESSIONS");
  assert.deepEqual(p.promoted_object, { page_id: "4242" });
  assert.deepEqual(p.targeting.custom_audiences, [{ id: "238000000000001" }]);
  assert.equal(p.status, "PAUSED");
  const wa = await write.planCreateAdSet(g(), ACCOUNT, { pageId: "4242" }, { campaignId: "111", name: "WA", dailyBudget: 1000, countries: ["PK"], destination: "whatsapp", whatsappPhoneNumber: "+92 300 0000000" });
  assert.equal((wa.request.params as any).destination_type, "WHATSAPP");
  assert.deepEqual((wa.request.params as any).promoted_object, { page_id: "4242", whatsapp_phone_number: "+923000000000" });
  assert.equal((wa.request.params as any).pixel_id, undefined, "no pixel needed for a sales campaign's message ad set");
  await assert.rejects(write.planCreateAdSet(g(), ACCOUNT, {}, { campaignId: "666", name: "x", dailyBudget: 100, countries: ["PK"], destination: "messenger" }), /brand's Page/);
  routes["GET 999"] = () => own({ id: "999", name: "Awareness", objective: "OUTCOME_AWARENESS", daily_budget: "0" });
  await assert.rejects(write.planCreateAdSet(g(), ACCOUNT, { pageId: "4242" }, { campaignId: "999", name: "x", dailyBudget: 100, countries: ["PK"], destination: "whatsapp" }), /objective of OUTCOME_ENGAGEMENT/);

  const c = await write.planCreateCreative(g(), ACCOUNT, { pageId: "4242" }, { imageHash: "abc", primaryText: "Ask us about sizes", link: "https://shop.example/p", messageApp: "instagram_direct" });
  assert.deepEqual((c.request.params as any).object_story_spec.link_data.call_to_action, { type: "INSTAGRAM_MESSAGE", value: { app_destination: "INSTAGRAM_DIRECT" } });
  const w = await write.planCreateCreative(g(), ACCOUNT, { pageId: "4242" }, { imageHash: "abc", primaryText: "Order on WhatsApp", link: "https://shop.example/p", messageApp: "whatsapp" });
  assert.deepEqual((w.request.params as any).object_story_spec.link_data.call_to_action, { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP", link: "https://api.whatsapp.com/send" } });
  const m = await write.planCreateCreative(g(), ACCOUNT, { pageId: "4242" }, { imageHash: "abc", primaryText: "Chat with us", link: "https://shop.example/p", messageApp: "messenger", greeting: "Hi! Which size?" });
  assert.equal((m.request.params as any).object_story_spec.link_data.page_welcome_message, "Hi! Which size?");
  assert.equal(posts().length, 0, "planning never writes");
});

test("token: a brand connected with Unified login uses its own System User token", async () => {
  const now = new Date().toISOString();
  db.saveBrand({ id: "u1", name: "u1", analysisStatus: "done", igConnected: true, igUserId: "1784", igAuthMode: "facebook_login", createdAt: now, updatedAt: now } as any);
  db.setIgCreds("u1", { token: "EAAB_test_system_user_token", username: "u1" });
  const saved = process.env.META_ACCESS_TOKEN;
  delete process.env.META_ACCESS_TOKEN;
  try {
    assert.equal(store.tokenSource("u1"), "instagram");
    db.saveBrand({ id: "u2", name: "u2", analysisStatus: "done", igConnected: true, igUserId: "1785", igAuthMode: "instagram_login", createdAt: now, updatedAt: now } as any);
    db.setIgCreds("u2", { token: "IGAA_test_token", username: "u2" });
    assert.equal(store.tokenSource("u2"), "none", "an Instagram Login token can't run ads");
  } finally {
    if (saved !== undefined) process.env.META_ACCESS_TOKEN = saved;
  }
});
