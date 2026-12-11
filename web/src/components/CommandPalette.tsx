import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { CornerDownLeft, Plus, Search } from "lucide-react";
import { cx } from "../lib/format";
import { navFor } from "./Layout";

type Entry = { to: string; label: string; group: string; icon: ReactNode };

/** Every page in the menu, plus a few actions, searchable by page or group name. */
export function paletteEntries(owner: boolean): Entry[] {
  const pages = navFor(owner).flatMap((g) => g.items.map((i) => ({ to: i.to, label: i.label, group: g.group ?? "Overview", icon: i.icon })));
  return [...pages, { to: "/new", label: "New brand", group: "Actions", icon: <Plus className="size-4" /> }];
}

/** Ranks entries for a query: label starts with it, then a word in the label does, then the group or label contains it. */
export function matchEntries<T extends { label: string; group: string }>(list: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  const score = (e: T) => {
    const l = e.label.toLowerCase();
    if (l.startsWith(q)) return 0;
    if (l.split(/[\s&]+/).some((w) => w.startsWith(q))) return 1;
    if (l.includes(q)) return 2;
    if (e.group.toLowerCase().includes(q)) return 3;
    return -1;
  };
  return list
    .map((e) => [e, score(e)] as const)
    .filter(([, s]) => s >= 0)
    .sort((a, b) => a[1] - b[1])
    .map(([e]) => e);
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function SearchButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="hidden h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-500 hover:bg-zinc-50 md:flex dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
      aria-label="Search pages"
    >
      <Search className="size-4" />
      <span>Go to…</span>
      <kbd className="rounded border border-zinc-200 px-1.5 font-sans text-[11px] dark:border-zinc-700">{isMac ? "⌘K" : "Ctrl K"}</kbd>
    </button>
  );
}

export function CommandPalette({ owner, onClose }: { owner: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const nav = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => matchEntries(paletteEntries(owner), query), [owner, query]);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => setActive(0), [query]);
  const go = (e?: Entry) => {
    if (!e) return;
    onClose();
    nav(e.to);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") go(shown[active]);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Go to a page">
      <div className="absolute inset-0 bg-zinc-950/50" onClick={onClose} />
      <div className="toast-in relative w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center gap-2 border-b border-zinc-200 px-4 dark:border-zinc-800">
          <Search className="size-4 text-zinc-400" />
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            placeholder="Go to a page…"
            aria-label="Search pages"
            className="h-12 flex-1 bg-transparent text-sm outline-none"
          />
          <kbd className="rounded border border-zinc-200 px-1.5 text-[11px] text-zinc-500 dark:border-zinc-700">Esc</kbd>
        </div>
        <ul className="max-h-80 overflow-y-auto p-1.5" role="listbox">
          {!shown.length && <li className="px-3 py-6 text-center text-sm text-zinc-500">No page matches "{query}"</li>}
          {shown.map((e, i) => (
            <li key={e.to} role="option" aria-selected={i === active}>
              <button
                onMouseEnter={() => setActive(i)}
                onClick={() => go(e)}
                className={cx("flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm", i === active ? "bg-violet-50 text-violet-800 dark:bg-violet-950/60 dark:text-violet-200" : "text-zinc-700 dark:text-zinc-300")}
              >
                {e.icon}
                <span className="flex-1">{e.label}</span>
                <span className="text-xs text-zinc-400">{e.group}</span>
                {i === active && <CornerDownLeft className="size-3.5 text-zinc-400" />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
