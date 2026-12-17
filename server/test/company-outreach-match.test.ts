// Which one service a lead is offered: read from their website's code, matched to what the agency delivers. Made-up test pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "cheerio";
import type { Lead, Signals } from "../../shared/company.ts";
import { industryOf, match, noSignals, notes, scan, usedToday } from "../src/company/outreach-match.ts";
import { DEFAULT_ANGLES as ANGLES, DEFAULT_SERVICES as SERVICES } from "../src/company/outreach-defaults.ts";

const read = (...pages: string[]) => {
  const s = noSignals();
  for (const html of pages) scan(s, html, cheerio.load(html));
  return s;
};
const SHOP = `<html><head><meta name="viewport" content="width=device-width"><script src="https://cdn.shopify.com/s/files/test.js"></script></head><body><a href="https://www.instagram.com/test.data.shop/">Instagram</a><a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a></body></html>`;

test("signals: the platform, social profiles, pixel, booking, reviews, signup and blog come from the page code", () => {
  const shop = read(SHOP);
  assert.deepEqual([shop.platform, shop.instagram, shop.facebook, shop.pixel, shop.reviews, shop.newsletter], ["Shopify", "https://www.instagram.com/test.data.shop", undefined, undefined, undefined, undefined]); // a share button isn't their page
  const salon = read(
    `<html><body><script>fbq('init', '000');</script><a href="https://calendly.com/test-data">Book</a><a href="/blog/">Blog</a></body></html>`,
    `<html><body><form><input type="email"><button>Subscribe to our newsletter</button></form><a href="https://facebook.com/TestDataSalon">fb</a></body></html>`,
  );
  assert.deepEqual([salon.pages, salon.pixel, salon.booking, salon.blog, salon.newsletter, salon.facebook], [2, true, "Calendly", true, "an email signup form", "https://facebook.com/TestDataSalon"]);
  assert.equal(read(`<html><body><script src="https://cdn.judge.me/test.js"></script></body></html>`).reviews, "Judge.me");
});

test("notes say only what is there: a missing feature may pick the offer but never goes in the email", () => {
  const n = notes({ ...read(SHOP), pages: 3 });
  assert.match(n, /The website runs on Shopify\./);
  assert.match(n, /The website links to their Instagram\./);
  assert.doesNotMatch(n, /isn't|doesn't|\bno\b|not found|wasn't/i);
  assert.equal(notes(read("<html><body></body></html>")), "");
});

test("the offer follows the signals: chat or booking only when the site has neither, and close calls rotate", () => {
  const l = (trade: string) => ({ trade }) as Pick<Lead, "trade">;
  const bare: Signals = { ...noSignals(), pages: 2 };
  assert.equal(match(l("clothing store"), read(SHOP), undefined)!.service, "meta_ads"); // a store without the pixel
  assert.equal(match(l("clothing store"), { ...read(SHOP), pixel: true }, undefined)!.service, "shopify"); // pixel there, no reviews
  assert.equal(match(l("plumber"), { ...bare, schema: true, booking: "Jobber", analytics: "Google Analytics" }, undefined)!.service, "social"); // no social links at all
  const withChat = match(l("dentist"), { ...bare, instagram: "https://www.instagram.com/test" }, "Tidio")!;
  assert.notEqual(withChat.service, "chat_booking");
  const booked = match(l("hair salon"), { ...bare, instagram: "https://www.instagram.com/test", booking: "Fresha" }, undefined)!;
  assert.notEqual(booked.service, "chat_booking");
  assert.equal(match(l("software startup"), bare, undefined)!.service, "automation");
  // close calls go to the service used least today
  const s: Signals = { ...bare, instagram: "https://www.instagram.com/test", schema: true };
  const first = match(l("dentist"), s, undefined)!;
  const used = usedToday([{ pitch: first, autoAt: "2026-12-08T10:00:00Z" } as Lead, { pitch: first, autoAt: "2026-12-08T11:00:00Z" } as Lead], "2026-12-08");
  assert.notEqual(match(l("dentist"), s, undefined, used)!.service, first.service);
  // every pitch says why, names a real service and an angle for it
  for (const p of [first, withChat, booked]) {
    assert.ok(p.why.length > 10 && SERVICES[p.service].offer === p.offer);
    assert.ok(ANGLES.find((a) => a.id === p.angle)!.services.includes(p.service));
  }
});

test("industries and angles: every service has an angle for any industry, and banks or fintech aren't a startup", () => {
  assert.deepEqual(["Hair salon", "Family dentist", "Optician", "Plumber", "Pizza restaurant", "Marketing agency", "Animal charity", "SaaS startup"].map((t) => industryOf(t)), ["salon", "dental", "clinic", "trades", "restaurant", "agency", "charity", "startup"]);
  assert.equal(industryOf("Fintech lender"), "other");
  for (const sv of Object.keys(SERVICES)) assert.ok(ANGLES.some((a) => a.industry === "any" && a.services.includes(sv as never)), sv);
  assert.equal(new Set(ANGLES.map((a) => a.id)).size, ANGLES.length);
  for (const a of ANGLES) assert.doesNotMatch(a.idea, /\d|\byour?\b/i, a.id); // general points, never about them, no numbers
});

test("website health: no https, no phone setup, an old footer, no analytics and no search details lead to the matching offer", () => {
  const l = (trade: string) => ({ trade }) as Pick<Lead, "trade">;
  const home = `<html><head><title>Test Data Plumbing</title></head><body><h1>Test Data Plumbing</h1><footer>© 2019 Test Data Plumbing</footer></body></html>`;
  const s = noSignals();
  scan(s, home, cheerio.load(home), "http://plumbing.example/");
  assert.deepEqual([s.https, s.viewport, s.title, s.description, s.h1, s.copyright, s.analytics, s.schema], [false, false, true, false, true, 2019, undefined, undefined]);
  assert.equal(match(l("plumber"), s, undefined)!.service, "website");
  assert.doesNotMatch(notes(s), /https|viewport|description|2019/); // what's wrong picks the offer; the email opens with something they have
  const fine = noSignals();
  const good = `<html><head><meta name="viewport" content="width=device-width"><meta name="description" content="Test data"><script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST0000"></script><script type="application/ld+json">{"@context":"https://schema.org","@type":"Plumber"}</script></head><body><form><textarea></textarea></form><footer>© ${new Date().getFullYear()}</footer></body></html>`;
  scan(fine, good, cheerio.load(good), "https://plumbing.example/");
  assert.deepEqual([fine.https, fine.viewport, fine.description, fine.analytics, fine.schema, fine.contactForm], [true, true, true, "Google Analytics", true, true]);
  assert.notEqual(match(l("plumber"), fine, undefined)?.service, "website");
  const noSearch = { ...fine, schema: undefined, description: false, instagram: "https://www.instagram.com/test" };
  assert.equal(match(l("dentist"), noSearch, undefined)!.service, "local_seo");
});

test("firms that sell what we sell get a partner offer; HR, payroll and accounting firms get only what fits their own growth", () => {
  const l = (trade: string) => ({ trade }) as Pick<Lead, "trade">;
  const s: Signals = { ...noSignals(), pages: 2, viewport: true, https: true, instagram: "https://www.instagram.com/test" };
  const mk = match(l("Social media marketing agency"), s, undefined)!;
  assert.ok(["white_label", "video_partner"].includes(mk.service) && mk.kind === "partner", mk.service);
  const web = match(l("Web design and development"), s, undefined)!;
  assert.deepEqual([web.service, web.kind], ["ai_partner", "partner"]);
  const acct = match(l("Payroll and bookkeeping services"), s, undefined)!;
  assert.equal(acct.industry, "finance");
  assert.equal(acct.kind, "customer");
  assert.ok(!["automation", "chat_booking", "white_label", "ai_partner"].includes(acct.service), acct.service);
  assert.equal(industryOf("Travel agency"), "other"); // an agency that doesn't sell what we sell
  assert.equal(industryOf("Payment processing platform"), "other"); // fintech stays out
});

test("replies are counted by offer, angle, kind of business and email in the thread", async () => {
  const { pitchStats } = await import("../src/company/outreach.ts");
  const pitch = { service: "social", offer: "Social media management", why: "Test data", industry: "dental", angle: "dental-friendly", kind: "customer" } as const;
  const t = "2026-12-01T10:00:00Z";
  const list = [
    { id: "a", state: "sent", pitch, sentAt: t },
    { id: "b", state: "replied", pitch, sentAt: t, reply: { at: t, from: "x", text: "Test data" } },
    { id: "c", state: "sent", pitch, sentAt: t, touch: 2, touchAngle: "any-social", earlier: [{ sentAt: t, sentText: "Test data" }] },
    { id: "d", state: "replied", pitch, sentAt: t, touch: 2, touchAngle: "any-social", earlier: [{ sentAt: t, sentText: "Test data" }], reply: { at: t, from: "x", text: "Test data" } },
  ] as unknown as Lead[];
  const s = pitchStats(list);
  const get = (by: string, key: string) => s.find((x) => x.by === by && x.key === key);
  assert.deepEqual([get("offer", "social")?.sent, get("offer", "social")?.replied], [4, 2]);
  assert.deepEqual([get("email", "1")?.sent, get("email", "1")?.replied, get("email", "2")?.sent, get("email", "2")?.replied], [4, 1, 2, 1]);
  assert.deepEqual([get("angle", "dental-friendly")?.replied, get("angle", "any-social")?.replied], [1, 1]);
});

test("clinics get no store or sales offers, a booking tool or page rules out booking, and no real gap means no email", () => {
  const l = (trade: string) => ({ trade }) as Pick<Lead, "trade">;
  const woo: Signals = { ...noSignals(), pages: 3, platform: "WooCommerce", https: true, viewport: true, instagram: "https://www.instagram.com/test" };
  for (const trade of ["Family dentist", "Chiropractor", "Physiotherapy clinic", "Optician"]) {
    const p = match(l(trade), woo, undefined)!;
    assert.ok(!["meta_ads", "shopify", "analytics"].includes(p.service), `${trade}: ${p.service}`);
    assert.doesNotMatch(p.why, /store|sale|pixel/i);
  }
  const jane = read(`<html><body><a href="https://testclinic.janeapp.com/">Book online</a></body></html>`);
  assert.equal(jane.booking, "Jane");
  const own = read(`<html><body><a href="/book-online">Book now</a></body></html>`);
  assert.equal(own.booking, "a booking page");
  assert.notEqual(match(l("Chiropractor"), { ...own, instagram: "https://www.instagram.com/test", schema: true }, undefined)?.service, "chat_booking");
  // everything a plumber needs is there: no made-up reason
  const all: Signals = { ...noSignals(), pages: 3, https: true, viewport: true, schema: true, analytics: "Google Analytics", booking: "Jobber", instagram: "https://www.instagram.com/test", copyright: new Date().getUTCFullYear() };
  assert.equal(match(l("plumber"), all, undefined), undefined);
  // links to social media are not a gap
  assert.ok(!match(l("plumber"), { ...all, booking: undefined }, undefined)?.why.match(/links to/));
});

test("online stores running Meta ads with few videos get AI video ads, and the note says only how many ads run", () => {
  const l = { trade: "Online clothing store" } as Pick<Lead, "trade">;
  const base: Signals = { ...noSignals(), pages: 2, viewport: true, https: true, platform: "Shopify", pixel: true, reviews: "Judge.me", newsletter: "Klaviyo", facebook: "https://www.facebook.com/shop" };
  const at = new Date().toISOString();
  const p = match(l, { ...base, metaAds: { at, active: 6, video: 0 } }, undefined)!;
  assert.equal(p.service, "ai_video");
  assert.match(p.why, /6 ads .* none of them video/);
  assert.ok(["shop-adfresh", "shop-advideo"].includes(p.angle), p.angle);
  assert.notEqual(match(l, { ...base, metaAds: { at, active: 12, video: 8 } }, undefined)?.service, "ai_video");
  assert.notEqual(match(l, { ...base, metaAds: { at, active: 0, video: 0 } }, undefined)?.service, "ai_video");
  const n = notes({ ...base, metaAds: { at, active: 6, video: 0 } });
  assert.match(n, /Meta Ad Library shows their Facebook page running 6 ads right now/);
  assert.doesNotMatch(n, /video/i);
});
