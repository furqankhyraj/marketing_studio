// Approvals, one brand at a time: chips with a count for each brand that has waiting items, the choice in the URL
// (?brand=) and remembered, an approval only touches its own item, and an empty state for a brand with nothing waiting.
// Run: cd web && npm test
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";

const item = (id: string, brandId: string | undefined, brandName: string | undefined, source = "post") => ({
  source, id, brandId, brandName, kind: source === "post" ? "publish" : "message", title: `Test item ${id}`, text: `Text ${id}`, imageUrls: [], contentHash: `h-${id}`, createdAt: "2026-12-01T10:00:00Z", detailUrl: "/", canSendBack: false,
});
let items: any[] = [];
const calls: string[] = [];
vi.mock("../src/lib/api", async (orig) => ({
  ...(await orig<typeof import("../src/lib/api")>()),
  request: vi.fn(async (method: string, url: string) => {
    calls.push(`${method} ${url}`);
    const m = url.match(/\/api\/approvals\/(\w+)\/([\w-]+)\/approve/);
    if (m) items = items.filter((i) => i.id !== m[2]);
    return items;
  }),
}));

let where = "";
function Where() {
  const l = useLocation();
  where = l.search;
  return null;
}
async function mount(path = "/approvals") {
  const [{ ApprovalsInbox }, { ToastProvider }] = await Promise.all([import("../src/components/ApprovalsInbox"), import("../src/state/toast")]);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <ApprovalsInbox />
        <Where />
      </ToastProvider>
    </MemoryRouter>,
  );
}
const chips = () => within(screen.getByRole("group", { name: "Filter by brand" }));

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  items = [item("p1", "b-sample", "Sample Academy"), item("p2", "b-sample", "Sample Academy"), item("p3", "b-other", "Other Shop"), item("o1", undefined, undefined, "outreach")];
});
afterEach(() => cleanup());

test("chips show each brand with its count; picking one shows only its items and puts it in the URL", async () => {
  await mount();
  await screen.findByText("Test item p3");
  expect(chips().getByRole("button", { name: /All brands\s*4/ })).toBeTruthy();
  expect(chips().getByRole("button", { name: /Sample Academy\s*2/ })).toBeTruthy();
  expect(chips().getByRole("button", { name: /Other Shop\s*1/ })).toBeTruthy();
  expect(chips().getByRole("button", { name: /Company work\s*1/ })).toBeTruthy();
  fireEvent.click(chips().getByRole("button", { name: /Sample Academy/ }));
  expect(where).toBe("?brand=b-sample");
  expect(screen.queryByText("Test item p3")).toBeNull();
  expect(screen.queryByText("Test item o1")).toBeNull();
  expect(screen.getByText("Test item p1")).toBeTruthy();
  expect(localStorage.getItem("sms-approvals-brand")).toBe("b-sample");
});

test("a link with ?brand= opens that brand; approving touches only the item shown", async () => {
  await mount("/approvals?brand=b-other");
  await screen.findByText("Test item p3");
  expect(screen.queryByText("Test item p1")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Approve and schedule" }));
  await screen.findByText(/Nothing from Other Shop is waiting for you/);
  expect(calls.filter((c) => c.startsWith("POST"))).toEqual(["POST /api/approvals/post/p3/approve"]);
  expect(chips().getByRole("button", { name: /Other Shop\s*0/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show all brands" }));
  expect(where).toBe("");
  expect(await screen.findByText("Test item p1")).toBeTruthy();
});

test("the company's own work (no brand) has its own chip, and an item link shows its item whichever brand is picked", async () => {
  await mount("/approvals?brand=company&item=post:p1");
  await screen.findByText("Test item o1");
  expect(screen.getByText("Test item p1")).toBeTruthy(); // the linked item
  expect(screen.queryByText("Test item p2")).toBeNull();
});
