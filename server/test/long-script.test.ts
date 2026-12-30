// The long-video script check (shared/long-script.ts). Run: cd server && npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLongScript, pullsOn } from "../../shared/long-script.ts";

const words = (n: number) => Array(n).fill("word").join(" ");
const ch = (title: string, ...lines: string[]) => ({ title, scenes: lines.map((voiceoverText) => ({ voiceoverText })) });
const codes = (c: ReturnType<typeof ch>[]) => checkLongScript(c).map((n) => n.code);

test("pullsOn: questions, trailing lines and turns, in English, Roman Urdu and Urdu", () => {
  for (const s of ["What did he do next?", "تو اس رات ہوا کیا؟", "Par asli game to abhi shuru hua hai", "سب بہہ گئے، مگر ایک قلم رک گیا۔", "Darwaza toota…"]) assert.ok(pullsOn(s), s);
  for (const s of ["He was born in Madina.", "یہ قول تحف العقول میں موجود ہے۔", "Sab log khush the.", "دیگر لوگ بھی آئے۔"]) assert.ok(!pullsOn(s), s);
});

test("a script that opens, re-hooks and ends well has no notes", () => {
  assert.deepEqual(
    codes([
      ch("Hook", "Why did a whole city go silent that night?", words(30), "But the real reason was hidden…", words(40), "And who knew it first?"),
      ch("One", words(200), "So who opened the door?"),
      ch("Two", words(200), "That is why the city went silent.", "Share this with a friend, and watch the next video."),
    ]),
    [],
  );
});

test("a flat script: greeting, no tease, slow first minute, long gap, flat chapter ends, long goodbye, no next video", () => {
  const got = new Set(codes([ch("Intro", "Assalam o alaikum dosto", words(100)), ch("One", words(300)), ch("Two", words(50), `Please subscribe ${words(80)}`)]));
  assert.deepEqual([...got].sort(), ["flat-chapter-end", "greeting", "long-ending", "long-gap", "no-next", "no-question", "no-tease", "slow-first-minute"]);
});

test("after the first minute 2 minutes without a re-hook is the limit, and under a minute of script is not checked", () => {
  const head = ch("Hook", "What happened?", words(35), "Who came?", words(35), "Why?", words(35), "But then…");
  const end = (n: number) => ch("End", words(n), "Subscribe for the next video.");
  assert.ok(!codes([head, end(240)]).includes("long-gap"));
  assert.ok(codes([head, end(280)]).includes("long-gap"));
  assert.deepEqual(checkLongScript([ch("Hook", words(50))]), []);
  assert.deepEqual(checkLongScript([]), []);
});
