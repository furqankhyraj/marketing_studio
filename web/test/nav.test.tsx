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

describe("background job status", async () => {
  const { jobState, every } = await import("../src/pages/Health");
  const base = { name: "j", label: "J", everyMs: 60_000, skipsOnRenderPc: false, running: false, runs: 1, failures: 0 };
  const now = Date.parse("2026-12-08T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  test("states", () => {
    expect(jobState({ ...base, runs: 0 }, now).label).toBe("Not run yet");
    expect(jobState({ ...base, lastStartAt: ago(30_000), lastOkAt: ago(29_000) }, now).label).toBe("OK");
    expect(jobState({ ...base, lastStartAt: ago(30_000), lastOkAt: ago(200_000), lastErrorAt: ago(29_000), lastError: "x" }, now).label).toBe("Last run failed");
    expect(jobState({ ...base, lastStartAt: ago(30 * 60_000) }, now).label).toBe("Late");
    expect(jobState({ ...base, running: true, lastStartAt: ago(5_000) }, now).label).toBe("Running");
    expect(jobState({ ...base, running: true, lastStartAt: ago(60 * 60_000) }, now).label).toBe("Stuck");
    expect(every(5_000)).toBe("5 s");
    expect(every(12 * 3600_000)).toBe("12 h");
  });
});
