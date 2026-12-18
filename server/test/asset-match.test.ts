import { test } from "node:test";
import assert from "node:assert/strict";
import { assetWords, bestMatch, words } from "../src/asset-match.ts";

const pics = [
  { originalName: "mg-H1-stressed-person-sits-front-laptop_482257.jpg" },
  { originalName: "showcase-character-portrait.jpg" },
  { originalName: "saqqa-course-2-lesson.jpg", about: "course lesson page with video" },
  { originalName: "IMG_2041.jpg" },
].map((a, i) => ({ item: a.originalName, words: assetWords(a), key: String(i) }));

test("file names and descriptions become picture words", () => {
  assert.deepEqual(words("mg-H1-stressed-person-sits-front-laptop_482257.jpg"), ["stressed", "person", "sit", "front", "laptop"]);
  assert.deepEqual(assetWords({ originalName: "x.jpg", about: "Course lesson page" }), ["course", "lesson", "page"]);
});

test("a scene gets the picture that shows what it says, and nothing when no picture fits", () => {
  const used = new Map<string, number>();
  assert.equal(bestMatch("course lesson video", pics, used), "saqqa-course-2-lesson.jpg");
  assert.equal(bestMatch("AI character portrait", pics, used), "showcase-character-portrait.jpg");
  assert.equal(bestMatch("stressed creator at laptop", pics, used), "mg-H1-stressed-person-sits-front-laptop_482257.jpg");
  assert.equal(bestMatch("microphone podcast", pics, used), undefined);
});

test("a fresh fitting picture beats one already shown twice", () => {
  const two = [
    { item: "a", words: ["course", "lesson"], key: "a" },
    { item: "b", words: ["lesson"], key: "b" },
  ];
  assert.equal(bestMatch("course lesson", two, new Map()), "a");
  assert.equal(bestMatch("course lesson", two, new Map([["a", 2]])), "b");
});
