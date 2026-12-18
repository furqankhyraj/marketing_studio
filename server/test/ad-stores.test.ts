// The ads-first finder: online stores from the Meta Ad Library (owner, 18 Dec 2026). Made-up ads.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ad-stores-test-"));
const S = await import("../src/company/ad-stores.ts");
const C = await import("../src/company/catalog.ts");

const ad = (page: string, name: string, link: string, likes = 1200, more: object = {}) => ({ page_id: page, page_name: name, snapshot: { link_url: link, page_like_count: likes, page_profile_uri: `https://www.facebook.com/${name.replace(/\W/g, "").toLowerCase()}/` }, ...more });

test("one store per page, own website only, big brands left out", () => {
  const got = S.storesFrom([
    ad("1", "Kestrel Leather", "https://www.kestrel-leather.example/products/bag?utm_source=facebook"),
    ad("1", "Kestrel Leather", "https://kestrel-leather.example/"), // same page again
    ad("2", "Big Brand", "https://bigbrand.example/", 2_000_000),
    ad("3", "Shop On Etsy", "https://www.etsy.com/shop/x"),
    ad("4", "Only Facebook", "https://www.facebook.com/4"),
    ad("5", "Deleted Page", "https://deleted.example/", 10, { page_is_deleted: true }),
    ad("6", "No Link", ""),
    ad("7", "Tango Prints", "https://tango-prints.example/"),
  ], "UK");
  assert.deepEqual(got.map((p) => [p.name, p.website, p.country, p.trade, p.id]), [
    ["Kestrel Leather", "https://kestrel-leather.example", "UK", "Online store", "fb:1"],
    ["Tango Prints", "https://tango-prints.example", "UK", "Online store", "fb:7"],
  ]);
  assert.equal(got[0].facebook, "https://www.facebook.com/kestrelleather/");
});

test("searches only running image ads in that country, the UK as GB", () => {
  const u = new URL(S.searchUrl("UK", "free shipping"));
  assert.deepEqual([u.searchParams.get("country"), u.searchParams.get("q"), u.searchParams.get("active_status"), u.searchParams.get("media_type")], ["GB", "free shipping", "active", "image"]);
});

test("off without the AI video ads offer, an Apify token or online stores on the list", () => {
  assert.equal(S.adsFirst(["Online store"]), false); // no Apify token here
  C.setOffers(C.offers().map((o) => ({ ...o, on: o.service !== "ai_video" })), "test");
  assert.equal(S.adsFirst(["Online store"]), false);
  C.resetCatalog("offers", "test");
  assert.equal(S.adsFirst(["Marketing agency"]), false);
});
