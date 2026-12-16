import assert from "node:assert/strict";
import { test } from "node:test";
import { homePage, privacyPage, termsPage } from "../src/site-pages.ts";

test("the public homepage, privacy policy and terms name the app, the company and show the app icon", () => {
  for (const html of [homePage(), privacyPage(), termsPage()]) {
    assert.match(html, /DouzeTech Studio/);
    assert.match(html, /<link rel="icon" href="\/favicon.ico"/);
    assert.match(html, /<img src="\/icons\/icon-192.png" alt="DouzeTech Studio app icon"/);
    assert.match(html, /href="\/privacy"/);
    assert.match(html, /href="\/terms"/);
  }
  for (const html of [privacyPage(), termsPage()]) {
    assert.match(html, /"<b>we<\/b>", "<b>us<\/b>" and "<b>our<\/b>" mean DouzeTech/);
    assert.match(html, /Effective date/);
  }
  assert.match(privacyPage(), /user\.info\.basic/);
  assert.match(termsPage(), /TikTok Terms of Service/);
});
