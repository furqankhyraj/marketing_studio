import { useEffect, useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, Play, Repeat } from "lucide-react";
import { request } from "../lib/api";
import { fmtDateTime, mediaUrl, relTime } from "../lib/format";
import type { FeedJob, SeriesJob, Weekday } from "../lib/types";
import { useToast } from "../state/toast";
import { Badge, Button, Card, ChipInput, Field, Input, Select, Textarea, Toggle } from "./ui";
import { DESIRES, DEVOTIONAL_DESIRE_MEANING, type Desire } from "../../../shared/desire.ts";

type Status = {
  feed: { settings: FeedJob; queue: { postId: string; date: string; itemId?: string; status: string; scheduledAt?: string; error?: string }[]; usedCount: number };
  series: { settings: SeriesJob; needsApproval: boolean; upcoming: { date: string; weekday: Weekday; seriesId?: string; hasItem: boolean; postId?: string; status?: string; scheduledAt?: string }[] };
};
const DAYS: Weekday[] = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"];

/** Autopilot page: the two server-side daily jobs (feed drafts that need approval, and the pre-approved weekday series). */
export function DailyJobsCard({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [slot, setSlot] = useState("");
  const [offset, setOffset] = useState("");
  const base = `/api/brands/${brandId}/daily-jobs`;
  const load = () => request<Status>("GET", base).then((x) => { setS(x); setSlot(x.feed.settings.slot ?? "18:00"); setOffset(String(x.series.settings.timing.offsetMin ?? 15)); }).catch(() => setS(null));
  useEffect(() => { void load(); }, [brandId]);
  const act = async (key: string, fn: () => Promise<Status | { status: Status }>, ok?: string) => {
    setBusy(key);
    try {
      const r = await fn();
      setS("status" in r ? r.status : r);
      if (ok) toast("success", ok);
    } catch (e) { fail(e); } finally { setBusy(null); }
  };
  if (!s) return null;
  const f = s.feed.settings;
  const se = s.series.settings;
  const nextSeries = s.series.upcoming.find((u) => u.hasItem)?.seriesId;

  return (
    <Card className="space-y-6 p-5">
      <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold"><CalendarClock className="size-4" />Daily feed</div>
          <Toggle checked={f.enabled} disabled={busy !== null || !f.sourceUrl} label="Daily feed" onChange={(v) => act("feed", () => request("PATCH", `${base}/feed`, { enabled: v }), v ? "Daily feed on" : "Daily feed off")} />
        </div>
        <p className="text-xs text-zinc-500">
          One ready-made post per day from {f.sourceUrl ? <code className="break-all">{f.sourceUrl}</code> : "a source API (set it with Claude or the API)"}. Drafts for the next {f.leadDays} days wait for your approval; one not approved by its time is {f.missed === "roll" ? "moved to the next free day" : "skipped"}.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label="Time each day">
            <div className="flex gap-2">
              <Input value={slot} onChange={(e) => setSlot(e.target.value)} placeholder="18:00" className="max-w-24" />
              <Button size="sm" variant="secondary" disabled={slot === f.slot || busy !== null} onClick={() => act("slot", () => request("PATCH", `${base}/feed`, { slot }), "Saved")}>Save</Button>
            </div>
          </Field>
          <Field label="Not approved in time">
            <Select value={f.missed} onChange={(e) => act("missed", () => request("PATCH", `${base}/feed`, { missed: e.target.value }))}>
              <option value="skip">Skip it</option>
              <option value="roll">Move to next free day</option>
            </Select>
          </Field>
          <div className="text-xs text-zinc-500 sm:pt-6">{s.feed.usedCount} used{f.lastRunAt ? ` · checked ${relTime(f.lastRunAt)}` : ""}</div>
        </div>
        <CaptionTemplate value={f.captionTemplate ?? ""} busy={busy !== null} onSave={(captionTemplate) => act("template", () => request("PATCH", `${base}/feed`, { captionTemplate }), "Saved")} />
        <FeedDesires desires={f.desires} busy={busy !== null} onSave={(desires) => act("desires", () => request("PATCH", `${base}/feed`, { desires }), "Saved")} />
        {f.exhaustedAt && <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle className="size-3.5" />Every item from the source has been used. No new drafts until it has new ones.</p>}
        {f.lastError && <p className="mt-2 text-xs text-rose-600">Last run: {f.lastError}</p>}
        {s.feed.queue.length > 0 && (
          <ul className="mt-3 divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
            {s.feed.queue.map((q) => (
              <li key={q.postId} className="flex items-center gap-3 py-1.5">
                <span className="w-24 tabular-nums text-zinc-500">{q.date}</span>
                <span className="flex-1 truncate">#{q.itemId}</span>
                <Badge tone={q.status === "approved" || q.status === "posted" ? "green" : q.status === "failed" ? "red" : "gray"}>{q.status === "ready" ? "needs your yes" : q.error?.startsWith("Skipped") ? "skipped" : q.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-zinc-200 pt-5 dark:border-zinc-800">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold"><Repeat className="size-4" />Weekday series</div>
          <Toggle checked={se.enabled} disabled={busy !== null || !se.series.length} label="Weekday series (pause switch)" onChange={(v) => act("series", () => request("PATCH", `${base}/series`, { enabled: v }), v ? "Series on" : "Series paused")} />
        </div>
        <p className="text-xs text-zinc-500">
          The same image and caption for each weekday{se.series.length > 1 ? `, alternating ${se.series.map((x) => x.id).join(" / ")} week by week` : ", every week"}, posted {se.timing.mode === "fajr" ? `${se.timing.offsetMin ?? 15} min after Fajr` : `at ${se.timing.fixedTime ?? "a fixed time"}`}. Approved once as a set: each day posts without asking, exactly as approved.
        </p>
        {se.series.length > 0 && (
          <div className="mt-3 space-y-2">
            {se.series.map((set) => (
              <div key={set.id}>
                {se.series.length > 1 && <div className="mb-1 text-xs font-medium">Series {set.id}{set.id === nextSeries ? " · this week" : ""}</div>}
                <div className="grid grid-cols-7 gap-1.5">
                  {DAYS.map((d) => {
                    const it = set.items.find((i) => i.weekday === d);
                    return (
                      <div key={d} className="overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-800" title={it?.caption}>
                        {it ? <img src={mediaUrl(it.url)} alt={`${set.id} ${d}`} className="aspect-[4/5] w-full object-cover" /> : <div className="aspect-[4/5]" />}
                        <div className="py-0.5 text-center text-[10px] uppercase text-zinc-500">{d}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {se.timing.mode === "fajr" ? (
            <Field label="Minutes after Fajr" hint={se.timing.fixedTime ? `If the prayer times can't be fetched and no recent Fajr is known: ${se.timing.fixedTime}` : undefined}>
              <div className="flex gap-2">
                <Input inputMode="numeric" value={offset} onChange={(e) => setOffset(e.target.value.replace(/[^\d-]/g, ""))} className="max-w-24" />
                <Button size="sm" variant="secondary" disabled={offset === String(se.timing.offsetMin ?? 15) || busy !== null} onClick={() => act("offset", () => request("PATCH", `${base}/series`, { timing: { offsetMin: Number(offset) } }), "Saved")}>Save</Button>
              </div>
            </Field>
          ) : (
            <Field label="Time each day"><Input disabled value={se.timing.fixedTime ?? "not set"} className="max-w-24" /></Field>
          )}
          <div className="text-xs text-zinc-500 sm:pt-6">
            {s.series.upcoming.filter((u) => u.postId).map((u) => <div key={u.date}>{u.date} · series {u.seriesId} · {u.scheduledAt ? fmtDateTime(u.scheduledAt) : ""} · {u.status}</div>)}
          </div>
        </div>
        {se.series.length > 0 && (
          s.series.needsApproval ? (
            <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <span className="flex-1">{se.approval ? "The series changed since you approved it. Nothing posts until you approve it again." : "Check every image and caption above. Once approved, each day posts on its own."}</span>
              <Button size="sm" variant="primary" icon={<CheckCircle2 className="size-4" />} loading={busy === "approve"} onClick={() => confirm("Approve this whole series? Each day's image and caption will post automatically, exactly as shown, until you pause it or change it.") && act("approve", () => request("POST", `${base}/series/approve`, {}), "Series approved")}>Approve series</Button>
            </div>
          ) : (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3.5" />Approved {se.approval ? `${relTime(se.approval.at)} by ${se.approval.by}` : ""}</p>
          )
        )}
        {se.lastError && <p className="mt-2 text-xs text-rose-600">Last run: {se.lastError}</p>}
      </div>
      <Button size="sm" variant="ghost" icon={<Play className="size-4" />} loading={busy === "run"} disabled={!f.enabled && !se.enabled} onClick={() => act("run", () => request("POST", `${base}/run`, {}), "Checked")}>Check now</Button>
    </Card>
  );
}

/**
 * Understand the WHY for the daily feed: which item topics speak to which viewer desire, and the owner's own line for
 * it ({{desireLine}} in the caption template). Nothing is made up per item: the line is the owner's words.
 */
function FeedDesires({ desires, busy, onSave }: { desires: FeedJob["desires"]; busy: boolean; onSave: (d: FeedJob["desires"]) => void }) {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<NonNullable<FeedJob["desires"]>>(desires ?? {});
  useEffect(() => setD(desires ?? {}), [desires]);
  const set = (k: Desire, v: { topics: string[]; line?: string }) => setD({ ...d, [k]: v });
  const count = Object.values(desires ?? {}).filter((x) => x?.topics?.length).length;
  return (
    <div className="mt-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
      <button type="button" className="flex w-full items-center justify-between text-left text-sm font-medium" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>Viewer desire by topic (the WHY)</span>
        <span className="text-xs font-normal text-zinc-500">{count ? `${count} set` : "not set"}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-zinc-500">Each day's item gets the first desire whose topics it has (else "none"). Your line for that desire goes where the caption template says {"{{desireLine}}"}; a line left empty is dropped.</p>
          {DESIRES.map((k) => (
            <div key={k} className="grid gap-2 sm:grid-cols-[9rem_1fr_1fr] sm:items-start">
              <div className="pt-2 text-sm" title={DEVOTIONAL_DESIRE_MEANING[k]}>{k[0].toUpperCase() + k.slice(1)}</div>
              <ChipInput value={d[k]?.topics ?? []} onChange={(v) => set(k, { ...d[k], topics: v })} placeholder="topics, e.g. rizq" />
              <Input dir="auto" value={d[k]?.line ?? ""} maxLength={200} placeholder="Your line, e.g. رزق کی فکر ہو تو یہ حدیث یاد رکھیں" onChange={(e) => set(k, { topics: d[k]?.topics ?? [], line: e.target.value })} />
            </div>
          ))}
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSave(d)}>Save desires</Button>
        </div>
      )}
    </div>
  );
}

/** The feed's caption template: {{field}} takes the item's field, {{a|b}} the first that is set, {{desireLine}} your line for its desire. */
function CaptionTemplate({ value, busy, onSave }: { value: string; busy: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <Field label="Caption template" hint="{{field}} = the item's field, {{a|b}} = the first one that is set, {{desireLine}} = your line for the item's viewer desire. A line whose fields are all empty is dropped.">
      <Textarea dir="auto" className="content-text min-h-24 font-mono text-xs" value={v} maxLength={2200} onChange={(e) => setV(e.target.value)} />
      <Button className="mt-2" size="sm" variant="secondary" disabled={busy || v === value} onClick={() => onSave(v)}>Save template</Button>
    </Field>
  );
}
