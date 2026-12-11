import { useEffect, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Pagination } from "./Pagination";
import { Input } from "./ui";

/** Splits an already loaded list into pages of `size`, with a pagination bar under it once there's more than one page. */
export function Paged<T>({ items, size = 10, noun, children }: { items: T[]; size?: number; noun?: string; children: (page: T[]) => ReactNode }) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / size));
  useEffect(() => void (page > pages && setPage(pages)), [page, pages]); // the list shrank (an item was decided or filtered out)
  const p = Math.min(page, pages);
  return (
    <>
      {children(items.slice((p - 1) * size, p * size))}
      {items.length > size && <Pagination page={p} pageSize={size} total={items.length} onPage={setPage} noun={noun} />}
    </>
  );
}

/** Case-insensitive "every word appears somewhere in these fields". */
export const matches = (query: string, ...fields: (string | undefined)[]) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = fields.join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
};

export function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
      <Input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} className="w-full pl-9 sm:w-64" />
    </div>
  );
}
