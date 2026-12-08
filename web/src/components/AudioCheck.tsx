// The audio reviewer's verdict on a reel: what to fix first, the measurements underneath.
import { useState } from "react";
import { ChevronDown, Ear } from "lucide-react";
import type { AudioReview } from "../lib/types";
import { Badge } from "./ui";
import { cx } from "../lib/format";

const HEAD: Record<AudioReview["status"], { tone: "green" | "amber" | "red" | "gray"; label: string }> = {
  pass: { tone: "green", label: "Sound checked" },
  warn: { tone: "amber", label: "Sound OK, with notes" },
  fail: { tone: "red", label: "Sound needs fixing" },
  error: { tone: "gray", label: "Sound not checked" },
};
const pct = (n?: number) => (n === undefined ? "" : `${Math.round(n * 100)}%`);

export function AudioCheck({ review, revision, className }: { review?: AudioReview; revision?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!review) return null;
  const stale = revision !== undefined && review.revision !== revision;
  const head = HEAD[review.status];
  const v = review.voice;
  const m = review.music && "fit" in review.music ? review.music : undefined;
  const l = review.levels;
  const rows: [string, string][] = [];
  if (v && v.status !== "skipped") rows.push(["Voice vs script", `${v.wordErrorRate !== undefined ? pct(v.wordErrorRate) + " of words" : pct(v.charErrorRate) + " of letters"} differ${v.cutEnd ? ", ending cut off" : ""}`]);
  if (l.lufs !== undefined) rows.push(["Loudness", `${l.lufs} LUFS (aim −14)`]);
  if (l.truePeak !== undefined) rows.push(["Peak", `${l.truePeak} dBTP`]);
  if (l.voiceOverMusicDb !== undefined) rows.push(["Voice above music", `${l.voiceOverMusicDb} dB`]);
  rows.push(["Longest silence", `${l.longestSilenceSec} s`]);
  if (m) rows.push(["Music", `${m.track}: sounds ${m.heardMood}, energy ${m.energy}/5 (reel wants ${m.targetMood}, ${m.targetEnergy}/5)`]);
  else if (review.music && "note" in review.music && review.music.note) rows.push(["Music", review.music.note]);

  return (
    <div className={cx("rounded-xl border border-zinc-200 p-3 text-sm dark:border-zinc-800", className)}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 text-start" aria-expanded={open}>
        <Ear className="size-4 shrink-0 text-zinc-500" />
        <Badge tone={stale ? "gray" : head.tone}>{stale ? "Sound checked on an older version" : head.label}</Badge>
        <ChevronDown className={cx("ms-auto size-4 text-zinc-400 transition", open && "rotate-180")} />
      </button>
      {review.status === "error" && <p className="mt-2 text-zinc-600 dark:text-zinc-400">{(review.error ?? "Unknown error").replace(/\.+$/, "")}. Render it again to rerun the check.</p>}
      {review.reasons.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 ps-5 text-rose-700 dark:text-rose-300">
          {review.reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {review.warnings.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 ps-5 text-amber-800 dark:text-amber-300">
          {review.warnings.map((r) => <li key={r}>{r}</li>)}
        </ul>
      )}
      {open && (
        <div className="mt-3 space-y-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            {rows.map(([k, val]) => (
              <div key={k} className="contents">
                <dt className="text-zinc-500">{k}</dt>
                <dd className="text-zinc-800 dark:text-zinc-200">{val}</dd>
              </div>
            ))}
          </dl>
          {v?.heard && (
            <div className="text-xs">
              <div className="text-zinc-500">What the check heard</div>
              <p dir="auto" className="content-text mt-1 text-zinc-700 dark:text-zinc-300">{v.heard}</p>
            </div>
          )}
          {m && m.suggestions.length > 0 && (
            <div className="text-xs">
              <div className="text-zinc-500">Tracks that may fit better</div>
              <p className="mt-1 text-zinc-700 dark:text-zinc-300">{m.suggestions.map((s) => s.name).join(", ")}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
