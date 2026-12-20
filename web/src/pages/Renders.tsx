// Company → Renders: what the render PC is doing right now, what waits in the queue, every render's history and its
// log (Studio's own events plus the lines the render PC printed). Read-only; polls while open.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clapperboard, Cpu, ExternalLink, Hourglass, ListOrdered, RefreshCw, ScrollText } from "lucide-react";
import { Badge, Button, Card, Drawer, EmptyState, FilterChip, Progress, SectionTitle, Skeleton, Spinner } from "../components/ui";
import { SearchBox } from "../components/Paged";
import { PostDrawer } from "../components/PostDrawer";
import { api, request } from "../lib/api";
import { cx, relTime, type Tone } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import type { Post } from "../../../shared/types";

export type RunStatus = "queued" | "rendering" | "done" | "failed" | "superseded" | "stopped";
export type LogLine = { at: string; from: "studio" | "worker"; level?: "warn" | "error"; text: string };
export type StartedBy = { actor: string; via?: string; job?: string; path?: string; note?: string };
export type RunSummary = {
  id: string;
  postId: string;
  brandId: string;
  brandName?: string;
  postType: string;
  title: string;
  revision: number;
  previewOnly?: boolean;
  chapterOf?: string;
  status: RunStatus | string;
  startedBy: StartedBy;
  queuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  worker?: string;
  progress?: number;
  error?: string;
  requeues?: number;
  lastLine?: string;
  lines: number;
};
export type Run = Omit<RunSummary, "lastLine" | "lines"> & { log: LogLine[]; logDropped?: number };
export type WorkerInfo = { name: string; commit?: string; platform?: string; lastSeenAt: string; upSince?: string; updatingTo?: string; updateAskedAt?: string; busyWith?: string; lastJobAt?: string; backup?: boolean };
export type Overview = {
  mode: "remote" | "worker" | "local";
  server: { commit?: string; builtAt?: string; startedAt?: string };
  workerOnline: boolean;
  workerSeenAt?: string;
  workers: WorkerInfo[];
  /** The server's own render worker, which steps in when the render PC is away for 2 hours. */
  fallback?: { active: boolean; busy: boolean; waiting: number; since?: string; primarySeenAt: string; takesOverAt?: string };
  thisWorker?: { configured: boolean; busy: boolean; lastOkAt?: string; lastError?: string };
  active: { postId: string; worker: string; since: string; lastHeardAt: string; progress: number; run?: RunSummary }[];
  queued: { position: number; postId: string; run?: RunSummary }[];
  stats: { today: { done: number; failed: number }; avgMinutes?: number; failRate?: number };
  recent: RunSummary[];
};

export const STATUS: Record<string, { label: string; tone: Tone }> = {
  queued: { label: "Waiting", tone: "amber" },
  rendering: { label: "Rendering", tone: "violet" },
  done: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "red" },
  superseded: { label: "Replaced by a newer render", tone: "gray" },
  stopped: { label: "Stopped", tone: "gray" },
};
const ACTOR: Record<string, string> = { dashboard: "You (dashboard)", "claude-mcp": "Claude (MCP)", api: "API / Claude session", system: "Studio (automatic)", unknown: "Unknown" };
const short = (c?: string) => c?.slice(0, 7);
const PKT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const clock = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? PKT.format(new Date(iso)) : "—");
const timeOnly = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
/** "3 min 20 s" between two times (to now when `to` is missing). */
export function span(from?: string, to?: string): string {
  if (!from) return "—";
  const ms = (to ? Date.parse(to) : Date.now()) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
/** Who asked for a render, in words. */
export function startedByText(b: StartedBy): string {
  const parts = [b.via, ACTOR[b.actor] ?? b.actor];
  if (b.job) parts.push(b.job);
  if (b.note) parts.push(b.note);
  return parts.filter(Boolean).join(" · ");
}
const typeLabel = (r: Pick<RunSummary, "postType" | "previewOnly" | "chapterOf">) => `${r.postType}${r.chapterOf ? " chapter" : ""}${r.previewOnly ? " · preview" : ""}`;

function Stat({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; tone?: "red" | "amber" | "green" }) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-zinc-500">{icon}{label}</div>
      <div className={cx("mt-1.5 text-lg font-semibold", tone === "red" && "text-red-700 dark:text-red-300", tone === "amber" && "text-amber-700 dark:text-amber-300", tone === "green" && "text-emerald-700 dark:text-emerald-300")}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-zinc-500">{sub}</div>}
    </Card>
  );
}

export function Renders() {
  const ov = useApi(() => request<Overview>("GET", "/api/company/renders"), [], { poll: (d) => (d?.active.length || d?.queued.length ? 3000 : 8000) });
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [post, setPost] = useState<Post | null>(null);
  const { fail } = useToast();
  const openPost = async (id: string) => {
    try {
      setPost(await api.post(id));
    } catch (e) {
      fail(e, "Couldn't open that post (it may be deleted)");
    }
  };
  if (ov.error && !ov.data) return <EmptyState icon={<Clapperboard className="size-6" />} title="Couldn't load the render queue. Try refreshing.">{(ov.error as Error).message}</EmptyState>;
  const d = ov.data;
  if (!d) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-6">
      <WorkerStrip d={d} />
      <ActiveJobs d={d} onLog={setOpenRun} onPost={openPost} />
      <Queue d={d} onLog={setOpenRun} onPost={openPost} />
      <History recent={d.recent} onLog={setOpenRun} onPost={openPost} />
      <RunDrawer id={openRun} onClose={() => setOpenRun(null)} onPost={openPost} />
      <PostDrawer post={post} onClose={() => setPost(null)} onChanged={(p) => setPost(p)} onDeleted={() => setPost(null)} />
    </div>
  );
}

// ---------- render PCs + numbers ----------
/** When the server steps in for an offline render PC, if it will. */
const takeover = (d: Overview) => {
  if (d.fallback?.active) return "The server is taking these until the Mac is back.";
  const at = d.fallback?.takesOverAt;
  if (!at) return undefined;
  return Date.parse(at) > Date.now() ? `If it stays offline, the server renders waiting jobs from ${clock(at)} PKT.` : "The server starts on waiting jobs shortly.";
};
function WorkerStrip({ d }: { d: Overview }) {
  const live = short(d.server.commit);
  const server = d.workers.find((x) => x.backup);
  const w = d.workers.find((x) => !x.backup);
  const pcOnline = d.workerOnline && !!w && Date.now() - Date.parse(w.lastSeenAt) < 60_000;
  let pc: ReactNode;
  if (d.mode !== "remote") pc = <Stat icon={<Cpu className="size-3.5" />} label="Renders on" value="This machine" sub={d.thisWorker?.configured ? (d.thisWorker.lastError ? `Can't reach the hosted Studio: ${d.thisWorker.lastError}` : `Also renders for the hosted Studio${d.thisWorker.lastOkAt ? `, last asked ${relTime(d.thisWorker.lastOkAt)}` : ""}`) : "Local Studio"} tone={d.thisWorker?.lastError ? "red" : undefined} />;
  else if (d.fallback?.active && !pcOnline)
    pc = <Stat icon={<Cpu className="size-3.5" />} label="Rendering on the server" tone="amber" value={server?.busyWith ? "Rendering" : server && Date.now() - Date.parse(server.lastSeenAt) < 60_000 ? "Ready, no job running" : "Starting"} sub={`The Mac has been offline since ${clock(d.fallback.primarySeenAt)} PKT. The server renders until it is back.${server?.commit ? ` Code ${short(server.commit)}.` : ""}`} />;
  else if (!w || !pcOnline)
    pc = <Stat icon={<Cpu className="size-3.5" />} label="Render PC" value="Offline" tone="red" sub={w ? `${w.name} last seen ${relTime(w.lastSeenAt)} (${clock(w.lastSeenAt)} PKT). ${takeover(d) ?? "Jobs wait until it is back."}` : "No render PC has asked for work since the server started. Is the Mac on and the worker running?"} />;
  else {
    const behind = w.commit && live && short(w.commit) !== live;
    pc = (
      <Stat
        icon={<Cpu className="size-3.5" />}
        label="Render PC"
        tone={w.updatingTo ? "amber" : "green"}
        value={w.updatingTo ? `Updating to ${short(w.updatingTo)}` : w.busyWith ? "Online · rendering" : "Online · idle"}
        sub={
          <>
            {w.name}{w.platform ? ` (${w.platform})` : ""} · code {short(w.commit) ?? "?"}{behind && !w.updatingTo ? " (not on the live commit)" : ""} · last asked {relTime(w.lastSeenAt)}
            {w.updatingTo && w.updateAskedAt ? <> · update started {relTime(w.updateAskedAt)}, usually back in ~10 min</> : null}
          </>
        }
      />
    );
  }
  const q = d.queued.length;
  const oldest = d.queued[0]?.run?.queuedAt;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {pc}
      <Stat icon={<Clapperboard className="size-3.5" />} label="Rendering now" value={d.active.length ? `${d.active.length} job${d.active.length === 1 ? "" : "s"}` : "Nothing"} sub={d.active[0] ? `${Math.round(d.active[0].progress * 100)}% · ${span(d.active[0].since)}` : "The render PC is free"} />
      <Stat icon={<ListOrdered className="size-3.5" />} label="Waiting" value={q ? `${q} in the queue` : "Queue empty"} tone={q && !d.workerOnline ? "amber" : undefined} sub={oldest ? `Oldest waiting ${span(oldest)}` : undefined} />
      <Stat
        icon={<CheckCircle2 className="size-3.5" />}
        label="Last 24 h"
        value={<>{d.stats.today.done} done{d.stats.today.failed ? <span className="text-red-700 dark:text-red-300"> · {d.stats.today.failed} failed</span> : null}</>}
        sub={[d.stats.avgMinutes !== undefined ? `Avg ${d.stats.avgMinutes} min per render` : undefined, d.stats.failRate ? `${d.stats.failRate}% failed` : undefined, live ? `Studio on ${live}` : undefined].filter(Boolean).join(" · ") || undefined}
      />
    </div>
  );
}

// ---------- what renders now ----------
function ActiveJobs({ d, onLog, onPost }: { d: Overview; onLog: (id: string) => void; onPost: (id: string) => void }) {
  if (!d.active.length) return null;
  return (
    <section>
      <SectionTitle>Rendering now</SectionTitle>
      <div className="space-y-3">
        {d.active.map((a) => {
          const r = a.run;
          const quiet = Date.now() - Date.parse(a.lastHeardAt) > 60_000;
          return (
            <Card key={a.postId} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div dir="auto" className="truncate font-semibold">{r?.title || a.postId}</div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    {r?.brandName ?? "?"} · {r ? typeLabel(r) : "post"} · revision {r?.revision ?? "?"} · on {a.worker} · started {clock(a.since)} PKT ({span(a.since)} ago)
                    {r?.requeues ? ` · back in the queue ${r.requeues}×` : ""}
                  </div>
                  {r && <div className="mt-0.5 text-xs text-zinc-500">Asked by {startedByText(r.startedBy)}</div>}
                </div>
                <div className="flex gap-2">
                  {r?.id && <Button size="sm" icon={<ScrollText className="size-4" />} onClick={() => onLog(r.id)}>Live log</Button>}
                  <Button size="sm" icon={<ExternalLink className="size-4" />} onClick={() => onPost(a.postId)}>Post</Button>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-3">
                <Progress value={a.progress} className="flex-1" />
                <span className="w-12 text-right text-sm font-medium tabular-nums">{Math.round(a.progress * 100)}%</span>
              </div>
              {quiet && <div className="mt-2 text-xs text-amber-700 dark:text-amber-300">No word from the render PC for {span(a.lastHeardAt)}: after 2 min the job goes back to the queue.</div>}
              {r?.lastLine && <div dir="auto" className="mt-2 truncate font-mono text-xs text-zinc-500" title={r.lastLine}>{r.lastLine}</div>}
            </Card>
          );
        })}
      </div>
    </section>
  );
}

// ---------- queue ----------
function Queue({ d, onLog, onPost }: { d: Overview; onLog: (id: string) => void; onPost: (id: string) => void }) {
  if (!d.queued.length) return null;
  return (
    <section>
      <SectionTitle>Waiting ({d.queued.length})</SectionTitle>
      {(!d.workerOnline || d.fallback?.active) && d.mode === "remote" && <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">The Mac is offline. {takeover(d) ?? "These wait until it is back."} Long videos always wait for the Mac.</div>}
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="border-b border-zinc-200 text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
            <tr>
              <th className="w-10 px-4 py-2.5 font-medium">#</th>
              <th className="px-4 py-2.5 font-medium">Post</th>
              <th className="px-4 py-2.5 font-medium">Asked by</th>
              <th className="px-4 py-2.5 font-medium">Waiting</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {d.queued.map(({ position, postId, run: r }) => (
              <tr key={postId} className="align-top">
                <td className="px-4 py-2.5 tabular-nums text-zinc-500">{position}</td>
                <td className="max-w-xs px-4 py-2.5">
                  <div dir="auto" className="truncate font-medium">{r?.title || postId}</div>
                  <div className="text-xs text-zinc-500">{r?.brandName ?? "?"} · {r ? typeLabel(r) : "post"}{r?.requeues ? ` · back in the queue ${r.requeues}×` : ""}</div>
                </td>
                <td className="max-w-xs px-4 py-2.5 text-xs text-zinc-600 dark:text-zinc-400">{r ? startedByText(r.startedBy) : "—"}</td>
                <td className="whitespace-nowrap px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{r ? span(r.queuedAt) : "—"}</td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right">
                  {r?.id && <Button size="sm" variant="ghost" onClick={() => onLog(r.id)}>Log</Button>}
                  <Button size="sm" variant="ghost" onClick={() => onPost(postId)}>Post</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </section>
  );
}

// ---------- history ----------
const FILTERS = [
  { value: "", label: "All" },
  { value: "done", label: "Done" },
  { value: "failed", label: "Failed" },
  { value: "superseded", label: "Replaced" },
  { value: "stopped", label: "Stopped" },
];
function History({ recent, onLog, onPost }: { recent: RunSummary[]; onLog: (id: string) => void; onPost: (id: string) => void }) {
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(50);
  const filtered = status || q.trim() || limit > 50;
  const more = useApi(
    () => request<{ runs: RunSummary[] }>("GET", `/api/company/renders/history?limit=${limit}${status ? `&status=${status}` : ""}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`),
    [status, q, limit],
    { enabled: !!filtered },
  );
  const rows = filtered ? more.data?.runs : recent;
  return (
    <section>
      <SectionTitle right={<SearchBox value={q} onChange={setQ} label="Search title, brand, error, who…" />}>Render history</SectionTitle>
      <div className="mb-3 flex flex-wrap gap-2">
        {FILTERS.map((f) => <FilterChip key={f.value} active={status === f.value} onClick={() => setStatus(f.value)}>{f.label}</FilterChip>)}
      </div>
      {!rows ? (
        <Skeleton className="h-40" />
      ) : !rows.length ? (
        <EmptyState icon={<Hourglass className="size-6" />} title={filtered ? "No renders match" : "No finished renders yet"}>Renders show up here from now on: each one with who asked for it, the render PC, how long it took and its log.</EmptyState>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[52rem] text-left text-sm">
            <thead className="border-b border-zinc-200 text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-2.5 font-medium">Post</th>
                <th className="px-4 py-2.5 font-medium">Result</th>
                <th className="px-4 py-2.5 font-medium">Asked by</th>
                <th className="px-4 py-2.5 font-medium">When (PKT)</th>
                <th className="px-4 py-2.5 font-medium">Took</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {rows.map((r) => {
                const st = STATUS[r.status] ?? { label: r.status, tone: "gray" as Tone };
                return (
                  <tr key={r.id} className="cursor-pointer align-top hover:bg-zinc-50 dark:hover:bg-zinc-800/40" onClick={() => onLog(r.id)}>
                    <td className="max-w-xs px-4 py-2.5">
                      <div dir="auto" className="truncate font-medium">{r.title || r.postId}</div>
                      <div className="text-xs text-zinc-500">{r.brandName ?? "?"} · {typeLabel(r)} · rev {r.revision}{r.worker ? ` · ${r.worker}` : ""}</div>
                    </td>
                    <td className="max-w-xs px-4 py-2.5">
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {r.error && <div dir="auto" className="mt-1 line-clamp-2 break-words text-xs text-red-700 dark:text-red-300">{r.error}</div>}
                    </td>
                    <td className="max-w-[14rem] px-4 py-2.5 text-xs text-zinc-600 dark:text-zinc-400">{startedByText(r.startedBy)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-zinc-600 dark:text-zinc-400">{clock(r.queuedAt)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-zinc-600 dark:text-zinc-400">
                      {r.startedAt ? span(r.startedAt, r.finishedAt) : "—"}
                      {r.startedAt && <div className="text-zinc-400">waited {span(r.queuedAt, r.startedAt)}</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="ghost" onClick={() => onLog(r.id)}>Log</Button>
                      <Button size="sm" variant="ghost" onClick={() => onPost(r.postId)}>Post</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {rows && rows.length >= limit && <div className="mt-3 text-center"><Button size="sm" onClick={() => setLimit(limit + 100)}>Show more</Button></div>}
    </section>
  );
}

// ---------- one render's log ----------
function RunDrawer({ id, onClose, onPost }: { id: string | null; onClose: () => void; onPost: (id: string) => void }) {
  const r = useApi(() => request<Run>("GET", `/api/company/renders/${id}`), [id], { enabled: !!id, poll: (d) => (d && ["queued", "rendering"].includes(d.status) ? 2500 : false) });
  const [studioOnly, setStudioOnly] = useState(false);
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const run = r.data;
  const lines = run?.log.filter((l) => !studioOnly || l.from === "studio" || l.level) ?? [];
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines.length, follow]);
  const st = run ? STATUS[run.status] ?? { label: run.status, tone: "gray" as Tone } : undefined;
  const copy = () => run && navigator.clipboard?.writeText(run.log.map((l) => `${l.at} [${l.from}${l.level ? ` ${l.level}` : ""}] ${l.text}`).join("\n"));
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={run ? <span dir="auto">{run.title || run.postId}</span> : "Render log"}
      footer={run && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" onClick={copy}>Copy log</Button>
          <Button size="sm" icon={<RefreshCw className="size-4" />} onClick={() => r.reload(true)}>Refresh</Button>
          <Button size="sm" variant="primary" icon={<ExternalLink className="size-4" />} onClick={() => onPost(run.postId)}>Open post</Button>
        </div>
      )}
    >
      {!run ? (
        r.error ? <EmptyState icon={<AlertTriangle className="size-6" />} title="Couldn't load this render">{(r.error as Error).message}</EmptyState> : <div className="flex justify-center py-10"><Spinner /></div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Field label="Result">{st && <Badge tone={st.tone}>{st.label}</Badge>} {run.status === "rendering" && run.progress !== undefined && <span className="ml-1 tabular-nums">{Math.round(run.progress * 100)}%</span>}</Field>
            <Field label="Post">{run.brandName ?? "?"} · {typeLabel(run)} · revision {run.revision}</Field>
            <Field label="Asked by">{startedByText(run.startedBy)}{run.startedBy.path && <div className="font-mono text-xs text-zinc-500">{run.startedBy.path}</div>}</Field>
            <Field label="Render PC">{run.worker ?? "Not taken yet"}</Field>
            <Field label="Queued">{clock(run.queuedAt)} PKT</Field>
            <Field label="Started">{run.startedAt ? `${clock(run.startedAt)} PKT (waited ${span(run.queuedAt, run.startedAt)})` : "—"}</Field>
            <Field label="Finished">{run.finishedAt ? `${clock(run.finishedAt)} PKT` : "—"}</Field>
            <Field label="Took">{run.startedAt ? span(run.startedAt, run.finishedAt) : "—"}{run.requeues ? ` · back in the queue ${run.requeues}×` : ""}</Field>
          </div>
          {run.status === "rendering" && run.progress !== undefined && <Progress value={run.progress} />}
          {run.error && <div dir="auto" className="whitespace-pre-wrap break-words rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">{run.error}</div>}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold">Log <span className="font-normal text-zinc-500">({run.log.length} lines{run.logDropped ? `, ${run.logDropped} older lines dropped` : ""})</span></div>
              <div className="flex gap-2">
                <FilterChip active={studioOnly} onClick={() => setStudioOnly(!studioOnly)}>Studio events + warnings only</FilterChip>
                {["queued", "rendering"].includes(run.status) && <FilterChip active={follow} onClick={() => setFollow(!follow)}>Follow</FilterChip>}
              </div>
            </div>
            <div ref={box} className="max-h-[55vh] overflow-auto rounded-xl bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200">
              {!lines.length && <div className="text-zinc-500">No lines yet.{run.status === "rendering" ? " The render PC sends its lines every few seconds." : ""}</div>}
              {lines.map((l, i) => (
                <div key={i} className={cx("flex gap-3 whitespace-pre-wrap break-words", l.level === "error" ? "text-red-300" : l.level === "warn" ? "text-amber-300" : l.from === "studio" ? "text-sky-300" : "")}>
                  <span className="shrink-0 text-zinc-500">{timeOnly.format(new Date(l.at))}</span>
                  <span className="shrink-0 text-zinc-500">{l.from === "studio" ? "studio" : "pc    "}</span>
                  <span dir="auto" className="min-w-0">{l.text}</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-zinc-500">Blue lines are Studio's own events (queued, taken, returned to the queue, result). The rest is what the render PC printed while working on this job. Times are PKT.</p>
          </div>
        </div>
      )}
    </Drawer>
  );
}
const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <div className="text-xs font-medium uppercase tracking-wide text-zinc-500">{label}</div>
    <div className="mt-0.5">{children}</div>
  </div>
);
