// The Library's list: search, status filter, sort and pages, done on the server so a big library stays fast.
import type { Post } from "../../shared/types.ts";
import { paginate, type Page } from "./core/paging.ts";

export type PostSort = "newest" | "oldest" | "title";
export type PostPage = Page<Post> & { counts: Record<string, number> };

const when = (p: Post) => Date.parse(p.scheduledAt ?? p.createdAt) || 0;

/** `list` is already narrowed by brand and type. `counts` are per status before the status filter, for the filter chips. */
export function pagePosts(list: Post[], q: Record<string, unknown>): PostPage {
  const words = String(q.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const found = list.filter((p) => words.every((w) => `${p.title ?? ""} ${p.caption ?? ""} ${p.hook ?? ""}`.toLowerCase().includes(w)));
  const counts: Record<string, number> = {};
  for (const p of found) counts[p.status] = (counts[p.status] ?? 0) + 1;
  const status = typeof q.status === "string" && q.status ? q.status : undefined;
  const sort = (["newest", "oldest", "title"] as const).find((s) => s === q.sort) ?? "newest";
  const shown = found
    .filter((p) => !status || p.status === status)
    .sort((a, b) => (sort === "title" ? (a.title ?? "").localeCompare(b.title ?? "") : sort === "oldest" ? when(a) - when(b) : when(b) - when(a)));
  return { ...paginate(shown, q, 24), counts };
}
