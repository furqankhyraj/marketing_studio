// Caption check: the feed preview and the advisory warnings. Pure; warnings only.
// Run: cd server && node --import tsx --test test/caption-check.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCaption, feedPreview, FEED_PREVIEW_CHARS } from "../src/caption-check.ts";

const codes = (c: string) => checkCaption(c).warnings.map((w) => w.code);

test("feed preview: about 125 characters, at most the first two lines", () => {
  const long = "Meal prep for a busy week ".repeat(10).trim();
  const r = checkCaption(long);
  assert.equal(r.preview.length <= FEED_PREVIEW_CHARS, true);
  assert.ok(long.startsWith(r.preview));
  assert.equal(r.truncated, true);
  assert.equal(feedPreview("Line one\nLine two\nLine three"), "Line one\nLine two");
  const short = checkCaption("Short and done");
  assert.equal(short.preview, "Short and done");
  assert.equal(short.truncated, false);
  assert.deepEqual(checkCaption("").warnings, []);
});

test("a clean search-first caption has no warnings", () => {
  const c = "Meal prep for a busy week: three boxes, one hour.\nEverything keeps for four days in the fridge.\n\nComment PLAN and I'll DM you the shopping list.\n\n#mealprep #healthylunch";
  assert.deepEqual(checkCaption(c).warnings, []);
});

test("links in a caption are flagged; emails and 'link in bio' are not", () => {
  assert.ok(codes("Book now at https://example.com/book").includes("link"));
  assert.ok(codes("Details on www.example.org").includes("link"));
  assert.ok(codes("Order from saqqa.pk today").includes("link"));
  assert.ok(!codes("Email hello@saqqa.pk for orders").includes("link"));
  assert.ok(!codes("Everything is in the link in bio").includes("link"));
  assert.ok(!codes("#example.com is a tag here").includes("link"));
});

test("more than one kind of ask is flagged; a single ask (even with 'I'll DM you') is not", () => {
  assert.ok(codes("Great tip.\nSave this for later and share it with a friend.").includes("many-asks"));
  assert.ok(codes("Follow us for more. Comment GUIDE below.").includes("many-asks"));
  assert.ok(codes("Tag a friend who needs this. Link in bio.").includes("many-asks"));
  assert.ok(!codes("Comment GUIDE and I'll DM you the checklist.").includes("many-asks"));
  assert.ok(!codes("We save money by buying in bulk. Follow these steps. Comment PLAN for the list.").includes("many-asks"));
});

test("filler hashtags are named; niche tags are not", () => {
  const w = checkCaption("Meal prep in an hour\n\n#mealprep #fyp #Viral #explorepage").warnings.find((x) => x.code === "filler-hashtag");
  assert.ok(w);
  assert.match(w!.message, /#fyp #viral #explorepage/);
  assert.ok(!codes("Meal prep in an hour\n\n#mealprep #lunchbox").includes("filler-hashtag"));
});

test("hashtags in the visible preview, and a first line starting with # or @", () => {
  assert.ok(codes("Meal prep #mealprep in an hour, here's how").includes("hashtag-in-preview"));
  assert.ok(!codes("Meal prep in an hour\n\n#mealprep").includes("hashtag-in-preview")); // tags after the break sit behind "more"
  assert.ok(!codes("x".repeat(130) + " #mealprep").includes("hashtag-in-preview"));
  assert.deepEqual(codes("#mealprep in an hour"), ["starts-with-tag"]);
  assert.deepEqual(codes("\n@saqqa made this one"), ["starts-with-tag"]);
  assert.ok(!codes("Email me at hi@x.com").includes("starts-with-tag"));
});

test("the check never changes the caption text it is given", () => {
  const c = "#fyp https://x.com Save this and share it";
  const copy = String(c);
  checkCaption(c);
  assert.equal(c, copy);
});
