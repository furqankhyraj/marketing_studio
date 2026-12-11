import { test } from "node:test";
import assert from "node:assert/strict";
import { pageArgs, paginate, wantsPage } from "../src/core/paging.ts";

const list = Array.from({ length: 53 }, (_, i) => i);

test("pages cut the list in order", () => {
  assert.deepEqual(paginate(list, { page: "1", pageSize: "10" }).items, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const last = paginate(list, { page: "6", pageSize: "10" });
  assert.deepEqual(last.items, [50, 51, 52]);
  assert.equal(last.pages, 6);
  assert.equal(last.total, 53);
});
test("bad or missing values fall back", () => {
  assert.deepEqual(pageArgs({}), { page: 1, pageSize: 24 });
  assert.deepEqual(pageArgs({ page: "-3", pageSize: "abc" }, 12), { page: 1, pageSize: 12 });
  assert.equal(pageArgs({ pageSize: "5000" }).pageSize, 200);
});
test("a page past the end shows the last page", () => {
  assert.equal(paginate(list, { page: "99", pageSize: "10" }).page, 6);
  assert.equal(paginate([], { page: "3" }).page, 1);
});
test("only paged requests get the paged shape", () => {
  assert.equal(wantsPage({}), false);
  assert.equal(wantsPage({ page: "1" }), true);
});

test("library pages: search, status counts and sort", async () => {
  const { pagePosts } = await import("../src/posts-page.ts");
  const mk = (i: number, status: string, title: string) => ({ id: `p${i}`, status, title, caption: "", hook: "", createdAt: `2026-12-0${i}T10:00:00Z` }) as any;
  const posts = [mk(1, "ready", "Coffee beans"), mk(2, "posted", "Latte art"), mk(3, "ready", "Coffee cups"), mk(4, "draft", "Tea")];
  const r = pagePosts(posts, { q: "coffee", page: "1", pageSize: "10" });
  assert.deepEqual(r.items.map((p) => p.id), ["p3", "p1"]);
  assert.deepEqual(r.counts, { ready: 2 });
  assert.deepEqual(pagePosts(posts, { status: "ready", sort: "oldest", page: "1" }).items.map((p) => p.id), ["p1", "p3"]);
  assert.deepEqual(pagePosts(posts, { sort: "title", page: "1" }).items.map((p) => p.title), ["Coffee beans", "Coffee cups", "Latte art", "Tea"]);
  assert.equal(pagePosts(posts, { page: "2", pageSize: "3" }).items.length, 1);
});
