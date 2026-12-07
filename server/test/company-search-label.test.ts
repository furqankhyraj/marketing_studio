import assert from "node:assert/strict";
import { test } from "node:test";
import { email, searchLabel } from "../src/company/outreach-write.ts";

test("a name that is only the search that found it is never used to greet them", () => {
  assert.equal(searchLabel("Dentist in Testville", "dentist", "Testville"), true);
  assert.equal(searchLabel("Emergency Dentist near Testford", "dental practice", ""), true);
  assert.equal(searchLabel("Dentist in Exampleshire", "dentist", "Testville"), true);
  assert.equal(searchLabel("Smiles in Motion", "dentist", "Testville"), false);
  assert.equal(searchLabel("Testville Family Dental", "dentist", "Testville"), false);
  const p = { fact: "Your clinic opens on Saturdays.", quote: "", offer: "Online booking", line: "We can set up online booking.", ask: "Would you like to see how it works?", subject: "Online booking idea", hook: "idea" as const };
  const site = "Dentist in Testville. Our clinic opens on Saturdays.";
  assert.match(email(p, "Dentist in Testville", site, { trade: "dentist", city: "Testville" }).body, /^Hello,/);
  assert.match(email(p, "Sample Smiles", "Sample Smiles. " + site, { trade: "dentist", city: "Testville" }).body, /^Hi Sample Smiles team,/);
});
