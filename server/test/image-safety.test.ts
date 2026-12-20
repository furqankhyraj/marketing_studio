import { test } from "node:test";
import assert from "node:assert/strict";
import { pictureRefs } from "../src/image-safety.ts";

test("the brand's own logo in a HyperFrames reel is not checked as a scene picture", () => {
  const spec = {
    engine: "hyperframes",
    assets: [
      { name: "logo.png", src: "https://www.azkaar.org/apple-icon.png?x" },
      { name: "scene-1.jpg", src: "https://example.com/a.jpg" },
      { name: "arabic.ttf", src: "https://example.com/f.ttf" },
    ],
    templateInput: { scenes: [{ media: { src: "https://example.com/a.jpg", kind: "image" } }] },
  };
  assert.deepEqual(pictureRefs(spec).map((r) => r.ref.src), ["https://example.com/a.jpg", "https://example.com/a.jpg"]);
});

test("a failing scene picture leaves its scene instead of being copied into it from another scene", async () => {
  const { dropFailedScenePictures } = await import("../src/image-safety.ts");
  const spec: any = {
    engine: "hyperframes",
    template: "news-howto",
    assets: [{ name: "logo.png", src: "https://x/logo.png" }, { name: "s2.jpg", src: "https://x/bad.jpg" }],
    templateInput: { scenes: [{ media: { src: "https://x/good.jpg", kind: "image" } }, { media: { src: "https://x/bad.jpg", kind: "image" } }, { media: { src: "https://x/bad2.jpg", kind: "image" } }] },
  };
  const out = dropFailedScenePictures(spec, ["https://x/bad.jpg", "https://x/bad2.jpg"]);
  assert.deepEqual(out.templateInput.scenes.map((s: any) => s.media?.src), ["https://x/good.jpg", undefined, undefined]);
  assert.deepEqual(out.assets.map((a: any) => a.name), ["logo.png"]);
});

test("pictures outside reel scenes are still swapped for a passing picture", async () => {
  const { dropFailedScenePictures } = await import("../src/image-safety.ts");
  const spec: any = { slides: [{ image: { src: "https://x/a.jpg" } }, { image: { src: "https://x/bad.jpg" } }] };
  const out = dropFailedScenePictures(spec, ["https://x/bad.jpg"]);
  assert.equal(out.slides[1].image.src, "https://x/a.jpg");
});
