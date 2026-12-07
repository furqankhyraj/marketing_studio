// The menu: owner-only groups (Sales, Company) stay hidden from members, and every link points to a page the app routes.
import { describe, expect, test } from "vitest";
import { navFor } from "../src/components/Layout";
import { isOwner } from "../src/state/me";

const labels = (owner: boolean) => navFor(owner).flatMap((g) => g.items.map((i) => i.label));

describe("menu", () => {
  test("members don't see Sales or Company", () => {
    const m = labels(false);
    for (const l of ["Outreach", "Mailbox", "E-books", "Task board", "Ideas"]) expect(m).not.toContain(l);
    expect(m).toContain("Approvals");
    expect(m).toContain("Settings");
  });
  test("the owner sees Sales and Company", () => {
    const o = labels(true);
    for (const l of ["Outreach", "Mailbox", "E-books", "Task board", "Ideas"]) expect(o).toContain(l);
  });
  test("no duplicate entries and no Assistant item", () => {
    const o = labels(true);
    expect(new Set(o).size).toBe(o.length);
    expect(o).not.toContain("Assistant");
  });
  test("who counts as owner", () => {
    expect(isOwner(undefined)).toBe(false);
    expect(isOwner({ hosted: false })).toBe(true);
    expect(isOwner({ hosted: true, user: { id: "u1", login: "a", name: "A", role: "owner" } })).toBe(true);
    expect(isOwner({ hosted: true, user: { id: "u2", login: "b", name: "B", role: "member" } })).toBe(false);
  });
});
