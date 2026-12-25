import { test } from "node:test";
import assert from "node:assert/strict";
import { pictureBlock, scenePictures, UNSEEN } from "../src/picture-review.ts";

const reel = (over: Record<string, unknown> = {}) => ({
  type: "reel" as const,
  title: "Gift card video",
  revision: 3,
  mediaUrls: ["https://x/files/renders/a/r3/reel.mp4"],
  spec: {
    opener: { kind: "beforeafter", text: "Bina camera ke?", media: { src: "https://x/files/uploads/b/phone.jpg", kind: "image" } },
    scenes: [
      { id: "s1", headline: "Photo se video", media: { src: "https://x/files/uploads/b/phone.jpg", kind: "image" } },
      { id: "s2", headline: "Photo ab chal rahi hai", captionText: "Photo ab video ban gayi.", media: { src: "https://x/files/uploads/b/icon.jpg", kind: "image" } },
      { id: "s3", headline: "Clip", media: { src: "https://x/files/uploads/b/clip.mp4", kind: "video" } },
      { id: "s4", headline: "Kaaba", stickers: [{ query: "kaaba", media: { src: "https://x/s.png", kind: "image" } }] },
    ],
  },
  ...over,
});

test("every picture of a reel is listed once, with its scene's words (videos skipped)", () => {
  const pics = scenePictures(reel() as any);
  assert.deepEqual(pics.map((p) => p.where), ["opener, scene 1", "scene 2", "scene 4 sticker"]);
  assert.match(pics[0].words, /\| scene 1: Photo se video/);
  assert.match(pics[1].words, /Photo ab chal rahi hai · Photo ab video ban gayi/);
  assert.deepEqual(scenePictures({ ...reel(), type: "image" } as any), []);
});

test("a failed picture check blocks approval of that version, unless the owner approved anyway", () => {
  const fail = { revision: 3, checkedAt: "", status: "fail" as const, checked: 3, problems: [{ n: 2, where: "scene 2", src: "", problem: "3D icon placeholder" }] };
  assert.match(pictureBlock(reel({ pictureReview: fail }) as any, true)!, /scene 2: 3D icon placeholder/);
  assert.equal(pictureBlock(reel({ pictureReview: fail, pictureCheckOverride: 3 }) as any, true), undefined);
  assert.equal(pictureBlock(reel({ pictureReview: { ...fail, status: "pass", problems: [] } }) as any, true), undefined);
  // the check couldn't run: shown as a warning, never a block
  assert.equal(pictureBlock(reel({ pictureReview: { ...fail, status: "error", problems: [] } }) as any, true), undefined);
  // rendered again since (same revision, new file): the old verdict doesn't count, a new check is due
  assert.match(pictureBlock(reel({ pictureReview: { ...fail, media: "https://x/files/renders/a/r3/reel.mp4?v=1" }, mediaUrls: ["https://x/files/renders/a/r3/reel.mp4?v=2"] }) as any, true) ?? "still running", /still running/);
  // not rendered yet: nothing to check
  assert.equal(pictureBlock(reel({ mediaUrls: [] }) as any, true), undefined);
});

test("a sheet the checker couldn't open is no verdict on the pictures", () => {
  assert.match("I couldn't open the picture file because it doesn't exist at that path, so I couldn't check this picture.", UNSEEN);
  assert.match("Unable to read the image", UNSEEN);
  assert.doesNotMatch("It's a generic desk photo. It doesn't show text being added in a text editor.", UNSEEN);
});
