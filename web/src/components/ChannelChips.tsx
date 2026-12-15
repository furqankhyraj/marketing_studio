import type { Post } from "../lib/types";
import { channelRows, isBad, isDone, STATE_LABEL } from "../lib/channels";
import { cx } from "../lib/format";

/** Small per-platform chips: green = went out, red = failed, grey = not yet. Hover shows the reason. */
export function ChannelChips({ post, className }: { post: Post; className?: string }) {
  const rows = channelRows(post);
  if (!rows.length) return null;
  return (
    <div className={cx("flex flex-wrap items-center gap-1", className)}>
      {rows.map((r) => (
        <span
          key={r.key}
          title={`${r.name}: ${STATE_LABEL[r.state]}${r.error ? ` · ${r.error}` : ""}`}
          className={cx(
            "rounded px-1.5 py-0.5 text-[10px] font-semibold",
            isDone(r.state) ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200"
              : isBad(r.state) ? "bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200"
              : "bg-zinc-200 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300",
          )}
        >
          {isDone(r.state) ? "✓" : isBad(r.state) ? "✕" : "…"} {r.name}
        </span>
      ))}
    </div>
  );
}
