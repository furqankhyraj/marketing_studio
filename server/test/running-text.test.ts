import { test } from "node:test";
import assert from "node:assert/strict";
import { captionLines, matchPhrases, matchWords, mergeHonorifics } from "../../hyperframes/src/templates/running-text.ts";

const w = (t: string) => t.split(" ").map((text, i) => ({ text, at: i * 0.3 }));

test("a vowelled dua on screen is found in its narration, after the lead-in words", () => {
  const said = "میرے ساتھ پڑھیں۔ اللّٰهُمَّ أَغْنِنِي بِحَلَالِكَ عَنْ حَرَامِكَ،".split(" ");
  assert.deepEqual(matchWords(said, "اللّٰهُمَّ أَغْنِنِي بِحَلَالِكَ عَنْ حَرَامِكَ،".split(" ")), [-1, -1, -1, 0, 1, 2, 3, 4]);
  assert.deepEqual(matchWords(["حسبنا", "اللہ", "ونعم"], ["حَسْبُنَا", "اللَّهُ", "وَنِعْمَ"]), [0, 1, 2]);
});

test("an honorific stays whole in one caption", () => {
  const words = mergeHonorifics(w("رسول اللہ صلی اللہ علیہ و آلہ وسلم نے فرمایا: قرض صبیر پہاڑ جتنا بھی ہو، اللہ ادا کر دے گا۔"));
  assert.equal(words[0].text, "رسول اللہ صلی اللہ علیہ و آلہ وسلم");
  const lines = captionLines(words).map((l) => l.map((x) => x.text).join(" "));
  assert.ok(lines.some((l) => l.includes("صلی اللہ علیہ و آلہ وسلم")));
  assert.equal(lines.at(-1), "اللہ ادا کر دے گا۔");
  assert.ok(lines.every((l) => l.length <= 42), lines.join(" / "));
});

test("a caption never splits a name from its title or starts with a small word", () => {
  for (const t of ["حضرت علی علیہ السلام نے رسول اللہ صلی اللہ علیہ و آلہ وسلم کو اپنے قرض کا بتایا۔", "فرشتے سونے کے قلم اور چاندی کے کاغذ لے کر اترتے ہیں،", "اللہ کی راہ میں سو گھوڑے دینے سے بہتر۔"]) {
    const lines = captionLines(mergeHonorifics(w(t))).map((l) => l.map((x) => x.text).join(" "));
    assert.ok(lines.every((l) => !/^(نے|کو|کے|کی|سے|میں|ہیں،?) /.test(l) && !/رسول$/.test(l) && l.length <= 42), lines.join(" / "));
  }
});

test("a phrase that shares one stray word with the screen is captioned whole", () => {
  const said = "آج جمعرات ہے۔ آج رات صرف ایک چیز لکھی جا رہی ہے۔".split(" ");
  assert.deepEqual(matchPhrases(said, "آج رات صرف ایک چیز لکھی جا رہی ہے".split(" ")), [-1, -1, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
});
