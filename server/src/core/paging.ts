/** Page-by-page lists for the dashboard: `?page=2&pageSize=25`. One shape for every list endpoint. */
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number; pages: number };

export const PAGE_SIZES = [12, 24, 48, 96] as const;
const MAX_PAGE_SIZE = 200;

/** Reads page and pageSize from a query, clamped to sane values (page from 1, size 1 to 200, default `size`). */
export function pageArgs(q: Record<string, unknown>, size = 24): { page: number; pageSize: number } {
  const n = (v: unknown, d: number) => (Number.isFinite(Number(v)) && Number(v) >= 1 ? Math.floor(Number(v)) : d);
  return { page: n(q.page, 1), pageSize: Math.min(n(q.pageSize, size), MAX_PAGE_SIZE) };
}

/** Cuts one page from an already filtered and sorted list. A page past the end returns the last page. */
export function paginate<T>(list: T[], q: Record<string, unknown>, size?: number): Page<T> {
  const { page, pageSize } = pageArgs(q, size);
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const p = Math.min(page, pages);
  return { items: list.slice((p - 1) * pageSize, p * pageSize), total: list.length, page: p, pageSize, pages };
}

/** True when the caller asked for a page, so older callers that expect a plain array keep getting one. */
export const wantsPage = (q: Record<string, unknown>) => q.page !== undefined || q.pageSize !== undefined;
