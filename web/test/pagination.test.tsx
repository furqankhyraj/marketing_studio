// Page-by-page lists: which page numbers show, and the "Showing x–y of z" line.
import { describe, expect, test } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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
