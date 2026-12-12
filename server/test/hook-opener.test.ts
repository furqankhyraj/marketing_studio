// Devotional brands get an opener that fits the content: light for stories, ink for an Arabic dhikr, a message otherwise.
// Run: cd server && node --import tsx --test test/hook-opener.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

const { reelOpener } = await import("../src/reel-craft.ts");
const recipe: any = { opener: "auto", pacing: "normal" };

test("story reels open with a crack of light", () => {
  assert.equal(reelOpener(recipe, 1, "The wall split open", "Azkaar", { devotional: true, story: true })?.kind, "light");
});

test("a dhikr reel writes the Arabic in ink and keeps the hook as payoff", () => {
  const o = reelOpener(recipe, 0, "Read this in every worry", "Azkaar", { devotional: true, lines: ["Read daily", "حَسْبُنَا اللّٰهُ وَنِعْمَ الْوَكِيْل"] });
  assert.equal(o?.kind, "ink");
  assert.match(o!.text!, /حَسْبُنَا/);
  assert.equal(o?.payoff, "Read this in every worry");
});

test("an everyday dua reel opens as a message from Mom", () => {
  const o = reelOpener(recipe, 0, "یہ دعا ضرور پڑھ لینا", "Azkaar", { devotional: true, urdu: true, lines: ["رزق میں برکت"] });
  assert.equal(o?.kind, "message");
  assert.match(o!.label!, /امی/);
});

test("other brands keep the every-other-reel fakeout / loading rhythm", () => {
  assert.equal(reelOpener(recipe, 0, "Stop doing this", "Acme")?.kind, "fakeout");
  assert.equal(reelOpener(recipe, 1, "Stop doing this", "Acme"), undefined);
});

const img: any = { src: "http://x/a.jpg", kind: "image" };
test("creator brands: a real-or-fake reel gets the scan, a transformation gets the wipe", () => {
  assert.equal(reelOpener(recipe, 1, "Is this photo real?", "Sacca", { creator: true, media: img, lines: ["Spot the fake"] })?.kind, "realai");
  const ba = reelOpener(recipe, 1, "I turned a selfie into a movie poster", "Sacca", { creator: true, media: img });
  assert.equal(ba?.kind, "beforeafter");
  assert.equal(ba?.media?.src, img.src);
});

test("creator brands: a question becomes a comment reply, a tutorial types its prompt", () => {
  const c = reelOpener(recipe, 2, "How did I make this in 4 minutes", "Sacca", { creator: true });
  assert.equal(c?.kind, "comment");
  assert.equal(c?.payoff, "How did I make this in 4 minutes");
  const p = reelOpener(recipe, 3, "3 prompts that replace a designer", "Sacca", { creator: true, lines: ['Prompt: "a cinematic poster of a chai stall at night"'] });
  assert.equal(p?.kind, "prompt");
  assert.match(p!.text!, /chai stall/);
  assert.equal(p?.payoff, "3 prompts that replace a designer");
});

test("before/after without a picture falls back to the prompt hook", () => {
  assert.equal(reelOpener(recipe, 0, "Before and after AI editing", "Sacca", { creator: true })?.kind, "prompt");
});
