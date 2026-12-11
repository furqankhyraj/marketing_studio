import { ChevronLeft, ChevronRight } from "lucide-react";
import { cx } from "../lib/format";

/** Which page numbers to show: always the first and last, the current one with a neighbour each side, and "…" for gaps. */
export function pageWindow(page: number, pages: number): (number | "…")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  if (page <= 3) [2, 3, 4].forEach((p) => keep.add(p));
  if (page >= pages - 2) [pages - 1, pages - 2, pages - 3].forEach((p) => keep.add(p));
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  sorted.forEach((p, i) => {
    if (i && p - sorted[i - 1] > 1) out.push("…");
    out.push(p);
  });
  return out;
}

const btn = "inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2.5 text-sm font-medium transition disabled:pointer-events-none disabled:opacity-40";
const idle = "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800";

/** "Showing 25–48 of 312", page numbers, and a page-size picker. Renders nothing for an empty list. */
export function Pagination({ page, pageSize, total, onPage, onPageSize, sizes = [12, 24, 48, 96], noun = "items" }: {
  page: number; pageSize: number; total: number; onPage: (p: number) => void; onPageSize?: (n: number) => void; sizes?: number[]; noun?: string;
}) {
  if (!total) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label="Pages" className="mt-6 flex flex-col items-center justify-between gap-3 sm:flex-row">
      <p className="text-sm text-zinc-500">
        Showing <b className="font-medium text-zinc-700 dark:text-zinc-300">{from.toLocaleString()}–{to.toLocaleString()}</b> of {total.toLocaleString()} {noun}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button className={cx(btn, idle)} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft className="size-4" /></button>
        {pageWindow(page, pages).map((p, i) =>
          p === "…" ? <span key={`gap${i}`} className="px-1 text-zinc-400">…</span> : (
            <button key={p} className={cx(btn, p === page ? "border-violet-600 bg-violet-600 text-white" : idle)} aria-current={p === page ? "page" : undefined} onClick={() => onPage(p)}>{p}</button>
          ),
        )}
        <button className={cx(btn, idle)} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight className="size-4" /></button>
        {onPageSize && (
          <select
            className="ms-2 h-9 rounded-lg border border-zinc-200 bg-white px-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
            aria-label="Items per page"
          >
            {[...new Set([...sizes, pageSize])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} per page</option>)}
          </select>
        )}
      </div>
    </nav>
  );
}
