import { AlertTriangle } from "lucide-react";
import { DESIRES, DESIRE_MEANING } from "../../../shared/desire.ts";
import type { Post } from "../lib/types";
import { Field, Input } from "./ui";

const label = (d: string) => d[0].toUpperCase() + d.slice(1);

/**
 * "Understand the WHY" (owner, 20 Dec 2026): the viewer desire a post speaks to and its one-line payoff.
 * A post with no desire (or "none") gets a warning; saving the tag never resets an approval.
 */
export function DesireField({ draft, setDraft }: { draft: Post; setDraft: (p: Post) => void }) {
  const missing = !draft.desire || draft.desire === "none";
  return (
    <Field
      label="Viewer desire (the WHY)"
      hint={draft.desire && draft.desire !== "none" ? DESIRE_MEANING[draft.desire] : "What the viewer wants from this post. The hook should promise it."}
    >
      <div className="grid gap-2 sm:grid-cols-[11rem_1fr]">
        <select
          className="rounded-lg border border-zinc-300 bg-white px-2 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          value={draft.desire ?? ""}
          onChange={(e) => setDraft({ ...draft, desire: (e.target.value || undefined) as Post["desire"] })}
          aria-label="Viewer desire"
        >
          <option value="">Not set</option>
          {DESIRES.map((d) => <option key={d} value={d}>{label(d)}</option>)}
          <option value="none">None</option>
        </select>
        <Input dir="auto" value={draft.payoff ?? ""} maxLength={140} placeholder="What the viewer gets, in one line" onChange={(e) => setDraft({ ...draft, payoff: e.target.value })} aria-label="Payoff" />
      </div>
      {missing && (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-3.5 shrink-0" />
          {draft.desire === "none" ? "This post promises the viewer nothing they want. Give the hook a payoff, or pick another angle." : "No viewer desire yet: make money, save money, save time, reduce effort, earn status or reduce risk?"}
        </p>
      )}
    </Field>
  );
}
