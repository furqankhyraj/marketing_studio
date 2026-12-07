// The default reel shape in the prompts: proof first, show don't explain, few words, one CTA. Numbered lists and
// open loops stay available as options but are not the default. Run: cd server && node --import tsx --test test/reel-shape.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const { REEL_STRUCTURE } = await import("../src/copy.ts");

test("REEL_STRUCTURE leads with a selling hook and visible proof, and keeps lists and loops as options", () => {
  const [def, others] = REEL_STRUCTURE.split(/\nOther shapes/);
  assert.ok(others, "the alternatives are listed after the default");
  assert.match(def, /show, don't explain/i);
  assert.match(def, /proof/i);
  assert.match(def, /One clear CTA/i);
  assert.match(def, /music-led/i);
  assert.doesNotMatch(def, /open loop|numbered|count in the hook/i);
  assert.match(others, /numbered list/);
  assert.match(others, /open loop/);
});

test("the planner and the MCP reel guide no longer ask for narration on every scene or open loops by default", () => {
  const planner = fs.readFileSync(new URL("../src/planner.ts", import.meta.url), "utf8");
  const guides = fs.readFileSync(new URL("../../mcp/src/guides.ts", import.meta.url), "utf8");
  assert.match(planner, /selling hook with the proof visible/);
  assert.match(planner, /one option among several, not the default/);
  assert.doesNotMatch(guides, /voiceoverText on EVERY scene|ALWAYS fill voiceoverText on every scene/);
  assert.match(guides, /Open loops \(one option\)/);
  assert.match(guides, /Default shape: sell first, show the proof/);
});
