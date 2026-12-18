import { test } from "node:test";
import assert from "node:assert/strict";
import { angles, offerOf, offerOn, offers, resetCatalog, setAngles, setOffers } from "../src/company/catalog.ts";
import { match, noSignals } from "../src/company/outreach-match.ts";
import { DEFAULT_ANGLES, DEFAULT_SERVICES } from "../src/company/outreach-defaults.ts";

test("offers: edit wording, switch off, reset", () => {
  resetCatalog("offers", "test");
  const list = offers().map((o) => (o.service === "social" ? { ...o, offer: "Instagram growth" } : ["white_label", "dev_partner", "video_partner"].includes(o.service) ? { ...o, on: false } : o));
  setOffers(list, "test");
  assert.equal(offerOf("social").offer, "Instagram growth");
  assert.equal(offerOn("white_label"), false);
  // a marketing agency is only ever offered white_label, dev_partner or video_partner: all switched off, so no pitch and the lead waits
  assert.equal(match({ trade: "marketing agency" }, noSignals(), undefined), undefined);
  assert.throws(() => setOffers(offers().map((o) => ({ ...o, on: false })), "test"), /at least one/);
  assert.throws(() => setOffers([{ service: "social", offer: "", does: "x", about: "x" }], "test"), /can't be empty/);
  resetCatalog("offers", "test");
  assert.equal(offerOf("social").offer, DEFAULT_SERVICES.social.offer);
});

test("angles: validated, fixed ones kept, used by matching", () => {
  resetCatalog("angles", "test");
  assert.equal(angles().length, DEFAULT_ANGLES.length);
  assert.throws(() => setAngles([{ id: "x y", industry: "any", services: ["social"], idea: "i" }], "test"), /id uses/);
  assert.throws(() => setAngles([{ id: "a1", industry: "any", services: ["social"], idea: "i" }], "test"), /any-hiring/);
  const mine = [...DEFAULT_ANGLES.filter((a) => a.id === "any-hiring"), { id: "my-social", industry: "any" as const, services: ["social" as const], idea: "People check social pages before they visit" }];
  setAngles(mine, "test");
  const p = match({ trade: "bakery" }, { ...noSignals(), https: true, viewport: true, analytics: true, schema: true }, undefined);
  if (p?.service === "social") assert.equal(p.angle, "my-social");
  resetCatalog("angles", "test");
});

test("a switched-off offer stops its emails and follow-ups, e-book ideas included", async () => {
  const { offerOff } = await import("../src/company/outreach.ts");
  resetCatalog("offers", "test");
  const pitch = (service: string) => ({ pitch: { service, angle: "x", industry: "any", why: "" } as any, offer: "" });
  assert.equal(offerOff(pitch("social")), undefined);
  assert.equal(offerOff({ offer: "E-book idea: Off the Tools" }), undefined);
  setOffers(offers().map((o) => ({ ...o, on: ["ai_video", "video_partner"].includes(o.service) })), "test");
  assert.match(offerOff(pitch("social"))!, /switched off/);
  assert.match(offerOff({ offer: "E-book idea: Off the Tools" })!, /switched off/);
  assert.equal(offerOff(pitch("ai_video")), undefined);
  assert.equal(offerOff({ offer: "Chosen when the email is written" }), undefined); // nothing picked yet: the writer only picks offers that are on
  resetCatalog("offers", "test");
});
