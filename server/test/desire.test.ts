// Understand the WHY: desire names, balancing the next desire, the feed's topic → desire match and the post check.
// Pure functions only. Run: cd server && npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { DESIRES, desireMix, nextDesire, normDesire } from "../../shared/desire.ts";
import { feedDesire, renderCaption } from "../src/dailyjobs-core.ts";
import { readDesire, whyCheck } from "../src/desire.ts";

test("normDesire: names, short forms and none", () => {
  assert.equal(normDesire("Reduce Risk"), "reduce risk");
  assert.equal(normDesire("reduce_effort"), "reduce effort");
  assert.equal(normDesire("risk"), "reduce risk");
  assert.equal(normDesire("status"), "earn status");
  assert.equal(normDesire("none"), "none");
  assert.equal(normDesire("be happy"), undefined);
  assert.equal(normDesire(3), undefined);
});

test("nextDesire: the one used least lately, list order on ties", () => {
  assert.equal(nextDesire([]), "make money");
  assert.equal(nextDesire(["make money", "save money", "save time", "reduce effort", "earn status"]), "reduce risk");
  assert.equal(nextDesire(["reduce risk", "reduce risk", "none", undefined], ["reduce risk", "save time"]), "save time");
  // a new brand: ties rotate with the seed instead of always starting at the first desire
  assert.equal(nextDesire([], DESIRES, 2), "save time");
  assert.equal(nextDesire([], DESIRES, 6), "make money");
});

test("desireMix counts every desire, none and unset", () => {
  const m = desireMix([{ desire: "save time" }, { desire: "save time" }, { desire: "none" }, {}]);
  assert.equal(m["save time"], 2);
  assert.equal(m.none, 1);
  assert.equal(m.unset, 1);
  assert.equal(Object.keys(m).length, DESIRES.length + 2);
});

test("readDesire keeps the writer's pick, falls back to the target, trims the payoff", () => {
  assert.deepEqual(readDesire({ desire: "Save Money", payoff: "  credits aadhe  " }), { desire: "save money", payoff: "credits aadhe" });
  assert.deepEqual(readDesire({ desire: "nonsense" }, "save time"), { desire: "save time" });
  assert.deepEqual(readDesire({}), {});
});

test("whyCheck: ok with a desire, a note without one", () => {
  assert.deepEqual(whyCheck({ desire: "reduce risk", payoff: "scam se bacho" }), { ok: true, desire: "reduce risk", payoff: "scam se bacho" });
  assert.equal(whyCheck({}).ok, false);
  const none = whyCheck({ desire: "none", occasion: "Quaid-e-Azam Day 2026" });
  assert.equal(none.ok, false);
  assert.match(none.note!, /Occasion/);
});

test("feedDesire: first matching desire with the owner's line; none when set but unmatched; off when unset", () => {
  const desires = { "reduce risk": { topics: ["anger", "Protection"], line: "Gusse se bachne ke liye" }, "earn status": { topics: ["knowledge"] } };
  assert.deepEqual(feedDesire({ topics: ["#protection"] }, "topics", desires), { desire: "reduce risk", line: "Gusse se bachne ke liye" });
  assert.deepEqual(feedDesire({ topics: ["knowledge"] }, "topics", desires), { desire: "earn status" });
  assert.deepEqual(feedDesire({ topics: ["history"] }, "topics", desires), { desire: "none" });
  assert.equal(feedDesire({ topics: ["anger"] }, "topics", undefined), undefined);
  assert.equal(feedDesire({ topics: ["anger"] }, "topics", { "save time": { topics: [] } }), undefined);
});

test("{{desireLine}}: filled from the owner's line, the line is dropped when empty", () => {
  const t = "{{textUr}}\n{{desireLine}}\n— {{speakerUr}}";
  assert.equal(renderCaption(t, { textUr: "متن", speakerUr: "امام", desireLine: "آپ کے لیے" }), "متن\nآپ کے لیے\n— امام");
  assert.equal(renderCaption(t, { textUr: "متن", speakerUr: "امام", desireLine: "" }), "متن\n— امام");
});

test("pickLibraryItem: unused item that fits the desire, else the first unused, else none", async () => {
  const { pickLibraryItem } = await import("../src/desire.ts");
  const it = (id: string, tags: string[], virtue = "") => ({ id, title: id, text: "متن", tags, virtue });
  const items = [it("a", ["zikr"]), it("b", ["rizq"]), it("c", ["protection"], "nazar se hifazat")];
  assert.equal(pickLibraryItem(items, "make money", new Set())?.id, "b");
  assert.equal(pickLibraryItem(items, "reduce risk", new Set())?.id, "c");
  assert.equal(pickLibraryItem(items, "make money", new Set(["b"]))?.id, "a");
  assert.equal(pickLibraryItem(items, "earn status", new Set(["a", "b", "c"])), undefined);
});

test("feedItemAsLibrary: a hadith from the feed keeps its exact text, meaning and reference", async () => {
  const { feedItemAsLibrary } = await import("../src/dailyjobs-core.ts");
  const it = feedItemAsLibrary({ id: "147", textAr: "نص", textUr: "اردو", textEn: "English", speakerUr: "امام علی علیہ السلام", referenceUr: "نہج البلاغہ، حکمت ۱۴۷", topics: ["knowledge"] });
  assert.deepEqual(it, { id: "feed:147", title: "امام علی علیہ السلام", titleUr: "امام علی علیہ السلام", text: "نص", translation: "اردو", translationEn: "English", reference: "نہج البلاغہ، حکمت ۱۴۷", tags: ["knowledge"] });
  assert.equal(feedItemAsLibrary({ id: "1" }), undefined);
});
