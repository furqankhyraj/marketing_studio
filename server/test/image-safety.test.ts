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
