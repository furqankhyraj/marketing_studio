// Company → Health: every background job the server runs, when it last ran and the last error it hit. Read-only.
import { Activity } from "lucide-react";
import { Badge, Card, EmptyState, Skeleton } from "../components/ui";
import { request } from "../lib/api";
import { relTime, type Tone } from "../lib/format";
import { useApi } from "../lib/useApi";

export type JobStatus = {
  name: string;
  label: string;
  everyMs: number;
  skipsOnRenderPc: boolean;
  running: boolean;
  runs: number;
  failures: number;
  lastStartAt?: string;
  lastEndAt?: string;
  lastOkAt?: string;
  lastError?: string;
  lastErrorAt?: string;
  notes?: string[];
};

export function every(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  if (ms < 3600_000) return `${Math.round(ms / 60_000)} min`;
  if (ms < 86400_000) return `${Math.round(ms / 3600_000)} h`;
  return `${Math.round(ms / 86400_000)} d`;
}

/** What to show for one job. "Late" means it hasn't started for three of its intervals (a stuck run or a dead timer). */
export function jobState(j: JobStatus, now = Date.now()): { label: string; tone: Tone } {
  if (j.running && j.lastStartAt && now - Date.parse(j.lastStartAt) > Math.max(3 * j.everyMs, 10 * 60_000)) return { label: "Stuck", tone: "red" };
  if (j.running) return { label: "Running", tone: "violet" };
  if (!j.lastStartAt) return { label: "Not run yet", tone: "gray" };
  if (now - Date.parse(j.lastStartAt) > 3 * j.everyMs + 60_000) return { label: "Late", tone: "amber" };
  if (j.lastErrorAt && (!j.lastOkAt || j.lastErrorAt > j.lastOkAt)) return { label: "Last run failed", tone: "red" };
  if (j.notes?.some((n) => /no Claude token/.test(n))) return { label: "No token", tone: "amber" };
  return { label: "OK", tone: "green" };
}

export function Health() {
  const r = useApi(() => request<{ jobs: JobStatus[]; renderPc: boolean }>("GET", "/api/company/jobs"), [], { poll: () => 10_000 });
  if (r.error && !r.data) return <EmptyState icon={<Activity className="size-6" />} title="Couldn't load the job list. Try refreshing.">{(r.error as Error).message}</EmptyState>;
  if (!r.data) return <Skeleton className="h-64" />;
  const jobs = r.data.jobs;
  const failing = jobs.filter((j) => ["Last run failed", "Late", "Stuck", "No token"].includes(jobState(j).label)).length;
  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {jobs.length} background jobs on this server.{" "}
        {failing ? <b className="text-red-700 dark:text-red-300">{failing} {failing === 1 ? "job needs" : "jobs need"} a look.</b> : "All fine."} Run history starts over when the server restarts.
      </p>
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="border-b border-zinc-200 text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
            <tr>
              <th className="px-4 py-2.5 font-medium">Job</th>
              <th className="px-4 py-2.5 font-medium">Every</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Last run</th>
              <th className="px-4 py-2.5 font-medium">Last error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {jobs.map((j) => {
              const st = jobState(j);
              return (
                <tr key={j.name} className="align-top">
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{j.label}</div>
                    <div className="text-xs text-zinc-500">
                      {j.runs} {j.runs === 1 ? "run" : "runs"}{j.failures ? `, ${j.failures} failed` : ""}
                      {j.skipsOnRenderPc ? " · never runs on the render PC" : ""}
                    </div>
                    {j.notes?.map((n) => <div key={n} className="mt-1 text-xs text-amber-700 dark:text-amber-300">{n}</div>)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{every(j.everyMs)}</td>
                  <td className="px-4 py-2.5"><Badge tone={st.tone}>{st.label}</Badge></td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{j.lastStartAt ? relTime(j.lastStartAt) : "—"}</td>
                  <td className="max-w-xs px-4 py-2.5">
                    {j.lastError ? (
                      <>
                        <div className="break-words text-red-700 dark:text-red-300">{j.lastError}</div>
                        {j.lastErrorAt && <div className="text-xs text-zinc-500">{relTime(j.lastErrorAt)}</div>}
                      </>
                    ) : (
                      <span className="text-zinc-400">None</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
