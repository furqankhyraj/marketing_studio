// The Long videos page's script box (lib/longScript.ts): chapters from "#" lines, "headline | narration" scenes.
// Run: cd web && npm test
import { describe, expect, test } from "vitest";
import { headlineOf, narrationMinutes, parseLongScript } from "../src/lib/longScript";

describe("parseLongScript", () => {
  test("splits chapters on # lines and scenes on the rest", () => {
    const ch = parseLongScript("# Hook\nامام محمد تقیؑ | صرف نو سال کی عمر میں امامت\n\n## Wiladat\nAap ki wiladat Madina mein hui. Yeh 10 Rajab tha.\n#\n");
    expect(ch).toEqual([
      { title: "Hook", scenes: [{ headline: "امام محمد تقیؑ", voiceoverText: "صرف نو سال کی عمر میں امامت" }] },
      { title: "Wiladat", scenes: [{ headline: "Aap ki wiladat Madina mein hui.", voiceoverText: "Aap ki wiladat Madina mein hui. Yeh 10 Rajab tha." }] },
    ]);
  });
  test("lines before the first chapter go into Intro; empty chapters are dropped", () => {
    expect(parseLongScript("one two\n# Empty\n").map((c) => c.title)).toEqual(["Intro"]);
  });
  test("a long first sentence becomes a short headline", () => {
    expect(headlineOf("one two three four five six seven eight")).toBe("one two three four five six…");
    expect(headlineOf("پہلا جملہ۔ دوسرا جملہ")).toBe("پہلا جملہ۔");
  });
  test("narration length at about 130 words a minute", () => {
    expect(narrationMinutes(parseLongScript(Array(260).fill("word").join(" ")))).toBe(2);
  });
});
