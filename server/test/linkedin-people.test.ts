import { test } from "node:test";
import assert from "node:assert/strict";
import { peopleStats, profileKey, toPerson } from "../src/company/linkedin-people.ts";
import { nextCase } from "../src/linkedin-core.ts";

test("a Google result for a public LinkedIn profile becomes a person; other pages don't", () => {
  const p = toPerson({ title: "Jan Kowalski – CEO – Acme Software House | LinkedIn", url: "https://pl.linkedin.com/in/jan-kowalski-123?trk=x", description: "Warsaw. We build apps." }, "PL", "software house")!;
  assert.equal(p.name, "Jan Kowalski");
  assert.equal(p.headline, "CEO · Acme Software House");
  assert.equal(p.url, "https://www.linkedin.com/in/jan-kowalski-123/");
  assert.equal(profileKey(p.url), "jan-kowalski-123");
  assert.equal(toPerson({ title: "Acme | LinkedIn", url: "https://www.linkedin.com/company/acme", description: "" }, "PL", "x"), undefined);
  assert.equal(toPerson({ title: "500+ profiles | LinkedIn", url: "https://www.linkedin.com/in/x", description: "" }, "PL", "x")?.name, undefined);
});

test("invites this week count against LinkedIn's weekly limit", () => {
  const now = Date.parse("2026-12-14T12:00:00Z");
  const s = peopleStats([
    { invitedAt: "2026-12-13T00:00:00Z", acceptedAt: "2026-12-14T00:00:00Z" },
    { invitedAt: "2026-12-01T00:00:00Z" },
    {},
  ] as any, now);
  assert.deepEqual(s, { week: 1, invited: 2, accepted: 1, replied: 0 });
});

test("case-study posts tell a project never told before, then the one told longest ago", () => {
  assert.equal(nextCase(["a", "b", "c"], ["a", "b"]), 2);
  assert.equal(nextCase(["a", "b"], ["a", "b"]), 1);
  assert.equal(nextCase(["a", "b"], ["b", "a"]), 0); // "b" was told last
  assert.equal(nextCase([], []), -1);
});
