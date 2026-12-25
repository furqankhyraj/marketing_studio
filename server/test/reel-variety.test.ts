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

test("no reel asks for a comment: every reel ends on its own share or follow ask", async () => {
  const { asksForComment, asksToShareOrFollow, endOnShare, shareRecipe, withoutCommentAsks } = await import("../src/reel-cta.ts");
  for (const t of ["Comment AI, roadmap DM mein milega", "Pehla qadam aaj. Comment karein AI", "Aisi tips chahiye? Comment mein AI likho.", "Free site visit ke liye WhatsApp karein ya comment mein GHAR likhein", "کمنٹ میں سیلہ لکھیں۔", "دعا پڑھنے کے لیے کمنٹ کریں DUA", "Comment GUIDE and we'll DM you the link", "SILAH کمنٹ کریں، یہ جملہ آپ کو بھیجا جائے گا"]) assert.ok(asksForComment(t), t);
  for (const t of ["Stop posting your prices in the comments", "Ek comment ne sab badal diya", "Share this hadith with your family on WhatsApp", "Send this to the teammate who chases payments", "AI se video banao"]) assert.ok(!asksForComment(t), t);
  const brain = { language: "ur-roman", niche: "AI", ctas: ["Comment AI and we'll send free guides", "Send this to a friend who wants to learn AI"] } as any;
  assert.deepEqual(withoutCommentAsks(brain).ctas, ["Send this to a friend who wants to learn AI"]);
  assert.equal(shareRecipe({ ...normalizeReelRecipe({ cta: { text: "Free site visit ke liye WhatsApp karein", keyword: "GHAR" } }) }).cta, undefined);

  const own = endOnShare({ type: "reel", caption: "AI hooks\n\nUs dost ko bhejo jo reels banata hai", cta: { text: "Us dost ko bhejo jo reels banata hai", keyword: "" } }, brain);
  assert.deepEqual([own.cta, own.caption], [{ text: "Us dost ko bhejo jo reels banata hai" }, "AI hooks\n\nUs dost ko bhejo jo reels banata hai"], "the writer's own ask stays");

  const bad = endOnShare({ type: "reel", caption: "AI hooks. Teen tareeqe.\n\nComment mein AI likho", cta: { text: "Comment AI", keyword: "AI" },
    scenes: [{ headline: "Teen hooks" }, { headline: "Aisi tips chahiye? Comment AI", voiceoverText: "کمنٹ میں اے آئی لکھو۔", captionText: "Comment mein AI likho." }] }, brain);
  assert.ok(!asksForComment(JSON.stringify([bad.caption, bad.cta, bad.scenes])));
  assert.ok(asksToShareOrFollow(bad.caption) && asksToShareOrFollow(bad.cta!.text));
  assert.equal(bad.scenes![1].headline, "Aisi tips chahiye?");
  assert.match(bad.scenes![1].voiceoverText!, /بھیجیں/, "the Urdu voice gets Urdu script");
  assert.ok(bad.scenes![1].captionText);
});
