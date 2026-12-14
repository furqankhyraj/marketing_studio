// The owner's own types of business (ICP) are added in the portal, not in code. Made-up test data.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-own-types-test-"));
const O = await import("../src/company/outreach.ts");
const P = await import("../src/company/lead-source.ts");

test("a type the owner adds is saved, and can be ticked for automatic emails", () => {
  const s = O.saveOutreach({ ownTypes: [{ name: "  Test  florist ", categories: ["Gift Shop", "florist", "florist"] }, { name: "Bakery" }] });
  assert.deepEqual(s.ownTypes, [{ name: "Test florist", categories: ["gift_shop", "florist"] }, { name: "Bakery", categories: ["bakery"] }]);
  assert.deepEqual(s.autoTrades, [], "adding a type doesn't tick it: its emails wait for the owner");
  assert.deepEqual(O.saveOutreach({ autoTrades: ["Bakery", "Unknown kind"] }).autoTrades, ["Bakery"]);
  assert.equal(O.saveOutreach({ address: "1 Test Street" }).ownTypes?.length, 2, "saving something else keeps them");
});

test("a removed type is no longer ticked", () => {
  const s = O.saveOutreach({ ownTypes: [{ name: "Test florist" }], autoTrades: ["Bakery"] });
  assert.deepEqual(s.autoTrades, []);
});

test("bad or repeated types are refused and nothing changes", () => {
  const before = JSON.stringify(O.outreachSettings().ownTypes);
  for (const bad of [[{ name: "x" }], [{ name: "<b>shop</b>" }], [{ name: "accountant" }], [{ name: "Bakery" }, { name: "bakery" }], [{ name: "Test shop", categories: ["a;b"] }], [{ name: "مٹھائی" }], Array.from({ length: 21 }, (_, i) => ({ name: `Type ${i}` })), "Bakery"])
    assert.throws(() => O.saveOutreach({ ownTypes: bad }), /./, JSON.stringify(bad));
  assert.equal(JSON.stringify(O.outreachSettings().ownTypes), before);
});

test("the Finder matches an added type by its map words only, never by a likeness of its name", () => {
  const own = [{ name: "Dental lab", categories: ["dental_laboratory"] }, { name: "Florist", categories: ["florist"] }];
  const trades = ["Dental lab", "Florist", "Dentist"];
  assert.equal(P.tradeOf("dental_laboratory", trades, own), "Dental lab");
  assert.equal(P.tradeOf("dentist", trades, own), "Dentist", "a dentist stays a dentist");
  assert.equal(P.tradeOf("florist", trades, own), "Florist");
  assert.equal(P.tradeOf("bakery", trades, own), undefined);
  const row = { names: { primary: "Test Blooms" }, websites: ["https://blooms.example.test"], taxonomy: { primary: "florist" }, addresses: [{ country: "GB", locality: "Testford" }], sources: [{ dataset: "meta", license: "CDLA-Permissive-2.0" }], confidence: 0.9 };
  assert.equal(P.toPlace(row, "UK", trades, own)?.trade, "Florist");
});

test("research looks for an added type even before it's ticked", async () => {
  const A = await import("../src/company/outreach-auto.ts");
  O.saveOutreach({ ownTypes: [{ name: "Test florist", categories: ["florist"] }], autoTrades: [] });
  O.importLeads("name,website,email,trade,country\nTest Lead,https://lead.example.test,hello@lead.example.test,Bakery,US");
  const asked: unknown[] = [];
  const read = P.places.read;
  P.places.read = async (_country, trades, own) => (asked.push({ trades, own }), []);
  const fetched = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("no network in this test"); };
  try {
    await A.research();
  } finally {
    P.places.read = read;
    globalThis.fetch = fetched;
  }
  assert.deepEqual(asked[0], { trades: ["Test florist"], own: [{ name: "Test florist", categories: ["florist"] }] });
});
