import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { removeRenders } from "../src/remove-renders.ts";

const setup = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "renders-"));
  fs.mkdirSync(path.join(root, "old", "r1", "voice"), { recursive: true });
  fs.writeFileSync(path.join(root, "old", "r1", "reel.mp4"), "v");
  fs.writeFileSync(path.join(root, "old", "r1", "voice", "voiceover.wav"), "a");
  return root;
};

test("a deleted reel's voice stays while a copy of it still speaks with it; its video goes", () => {
  const root = setup();
  const copy = { spec: { voiceover: { src: "https://x/files/renders/old/r1/voice/voiceover.wav?v=1" } } };
  assert.deepEqual(removeRenders(root, "old", [copy, {}]), [path.join("r1", "voice", "voiceover.wav")]);
  assert.ok(fs.existsSync(path.join(root, "old", "r1", "voice", "voiceover.wav")));
  assert.ok(!fs.existsSync(path.join(root, "old", "r1", "reel.mp4")));
  fs.rmSync(root, { recursive: true });
});

test("with no other post using its files, everything goes", () => {
  const root = setup();
  assert.deepEqual(removeRenders(root, "old", [{ spec: { src: "/files/renders/older/r1/reel.mp4" } }]), []);
  assert.ok(!fs.existsSync(path.join(root, "old")));
  fs.rmSync(root, { recursive: true });
});
