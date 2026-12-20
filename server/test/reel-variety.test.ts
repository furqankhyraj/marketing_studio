import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "variety-test-"));
process.env.DATA_DIR = DATA;
const { variedOpener, recentOpeners, openerChoices } = await import("../src/reel-craft.ts");
const { normalizeReelRecipe } = await import("../../shared/reel-recipe.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const recipe = normalizeReelRecipe({ opener: "auto" });
const base = { recipe, idx: 0, hook: "AI ke haath ajeeb kyun bante hain?", brandName: "Saqqa", ctx: { creator: true, urdu: true } };

test("the writer's opener is used when recent reels didn't use it", () => {
  const o = variedOpener({ kind: "quiz", text: "Kitni ungliyan hain?", options: ["5", "6"], answer: 1 }, { ...base, recent: ["comment"] });
  assert.equal(o?.kind, "quiz");
  assert.deepEqual(o?.options, ["5", "6"]);
  assert.equal(o?.answer, 1);
});

test("a question hook no longer gets the comment bubble every time", () => {
  const o = variedOpener(undefined, { ...base, recent: ["comment", "prompt"] });
  assert.ok(o && o.kind !== "comment" && o.kind !== "prompt", o?.kind);
});

test("the writer's pick is skipped when it repeats a recent opener", () => {
  const o = variedOpener({ kind: "comment" }, { ...base, recent: ["comment"] });
  assert.notEqual(o?.kind, "comment");
});

test("a quiz without answers falls back to another opener", () => {
  const o = variedOpener({ kind: "quiz", text: "?" }, { ...base, recent: [] });
  assert.ok(o && o.kind !== "quiz");
});

test("picture openers only when the reel has a picture", () => {
  assert.ok(!openerChoices(false).includes("beforeafter"));
  assert.ok(openerChoices(true).includes("realai"));
});

test("recentOpeners lists the last reels' opener kinds, oldest first", () => {
  const posts = [
    { type: "reel", status: "posted", spec: { opener: { kind: "comment" } } },
    { type: "carousel", status: "posted", spec: {} },
    { type: "reel", status: "failed", spec: { opener: { kind: "quiz" } } },
    { type: "reel", status: "ready", spec: { opener: { kind: "spill" } } },
  ];
  assert.deepEqual(recentOpeners(posts), ["comment", "spill"]);
});
