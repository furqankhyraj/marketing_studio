import { test } from "node:test";
import assert from "node:assert/strict";
import { libraryBrief, referenceLine, searchLibrary, toLibraryItem } from "../src/library.ts";

test("Azkaar items become library items, searchable by purpose, with the reference kept as written", () => {
  const it = toLibraryItem({
    id: 7n.toString(), title: "Surah al-Kawthar", titleUr: "سورۃ الکوثر", arabicText: "إِنَّا أَعْطَيْنَاكَ الْكَوْثَرَ",
    defaultTranslation: "Indeed We have given you Kawthar", translationUr: "بے شک ہم نے آپ کو کوثر عطا کیا",
    referenceSource: "ثواب الاعمال — شیخ صدوق", purposes: ["rizq"], kinds: ["quran"], contentType: "azkar",
  })!;
  assert.equal(it.translation, "بے شک ہم نے آپ کو کوثر عطا کیا");
  assert.deepEqual(it.tags, ["rizq", "quran", "azkar"]);
  assert.equal(searchLibrary([it], "kawthar").length, 1);
  assert.equal(searchLibrary([it], undefined, "protection").length, 0);
  assert.match(libraryBrief(it), /exactly as written[^\n]*إِنَّا أَعْطَيْنَاكَ/);
  assert.equal(referenceLine(it), "حوالہ / Reference: ثواب الاعمال — شیخ صدوق");
  assert.equal(toLibraryItem({ title: "no text" }), undefined);
});
