// Page-by-page lists: which page numbers show, and the "Showing x–y of z" line.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
afterEach(cleanup);
import { Pagination, pageWindow } from "../src/components/Pagination";

describe("page numbers", () => {
  test("few pages: all of them", () => expect(pageWindow(2, 5)).toEqual([1, 2, 3, 4, 5]));
  test("start, middle and end of many pages", () => {
    expect(pageWindow(1, 20)).toEqual([1, 2, 3, 4, "…", 20]);
    expect(pageWindow(10, 20)).toEqual([1, "…", 9, 10, 11, "…", 20]);
    expect(pageWindow(20, 20)).toEqual([1, "…", 17, 18, 19, 20]);
  });
});

describe("pagination bar", () => {
  test("shows the range and moves pages", () => {
    const seen: number[] = [];
    render(<Pagination page={2} pageSize={24} total={100} onPage={(p) => seen.push(p)} noun="posts" />);
    expect(screen.getByText(/of 100 posts/).textContent).toContain("25–48");
    fireEvent.click(screen.getByLabelText("Next page"));
    fireEvent.click(screen.getByText("4"));
    expect(seen).toEqual([3, 4]);
  });
  test("nothing for an empty list", () => {
    const { container } = render(<Pagination page={1} pageSize={24} total={0} onPage={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("pages of a loaded list", async () => {
  const { Paged, matches } = await import("../src/components/Paged");
  test("shows one page and moves on", () => {
    const items = Array.from({ length: 25 }, (_, i) => `item ${i}`);
    render(<Paged items={items} size={10}>{(page) => <ul>{page.map((x) => <li key={x}>{x}</li>)}</ul>}</Paged>);
    expect(screen.getAllByRole("listitem").length).toBe(10);
    fireEvent.click(screen.getByText("3"));
    expect(screen.getAllByRole("listitem").map((l) => l.textContent)).toEqual(["item 20", "item 21", "item 22", "item 23", "item 24"]);
  });
  test("search matches every word in any field", () => {
    expect(matches("late reply", "Late", "reply to Sara")).toBe(true);
    expect(matches("late refund", "Late", "reply to Sara")).toBe(false);
    expect(matches("", "x")).toBe(true);
  });
});
