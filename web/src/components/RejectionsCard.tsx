// "Why posts got rejected" for one brand: the owner's reasons from Reject & delete, counted, with the latest few.
// Studio's planner reads the same list and steers away from it.
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { fmtDate } from "../lib/format";
import type { RejectionSummary } from "../lib/types";

const TYPE: Record<string, string> = { reel: "Reel", image: "Image", carousel: "Carousel", story: "Story" };
import { REJECT_REASONS } from "../../../shared/types.ts";
import { Card, SectionTitle } from "./ui";

const LABEL = Object.fromEntries(REJECT_REASONS.map((r) => [r.id, r.label])) as Record<string, string>;

export function RejectionsCard({ brandId, className }: { brandId: string; className?: string }) {
  const [s, setS] = useState<RejectionSummary>();
  useEffect(() => {
    let alive = true;
    api.rejections(brandId).then((r) => alive && setS(r), () => {});
    return () => {
      alive = false;
    };
  }, [brandId]);
  if (!s?.total) return null;
  return (
    <Card className={className ?? "mt-6 p-5"}>
      <SectionTitle>Why posts got rejected</SectionTitle>
      <div className="mt-3 flex flex-wrap gap-2">
        {s.byReason.map((r) => (
          <span key={r.id} className="rounded-full bg-zinc-100 px-3 py-1 text-sm text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            {r.label} <span className="font-semibold">{r.count}</span>
          </span>
        ))}
      </div>
      <ul className="mt-4 divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
        {s.recent.map((r) => (
          <li key={r.id} className="py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span dir="auto" className="content-text font-medium">{r.title}</span>
              <span className="shrink-0 text-xs text-zinc-500">{fmtDate(r.createdAt)}</span>
            </div>
            <div className="text-xs text-zinc-500">
              {[TYPE[r.type] ?? r.type, r.trackName && `Music: ${r.trackName}`].filter(Boolean).join(" · ")} · {r.reasons.map((id) => LABEL[id] ?? id).join(", ")}
              {r.note ? ` · “${r.note}”` : ""}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-zinc-500">New posts for this brand are planned with these in mind, and a track rejected for its music isn't picked again.</p>
    </Card>
  );
}
