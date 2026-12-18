import { AsyncLocalStorage } from "node:async_hooks";
// Every background timer in the server, in one list: its name, how often it runs, whether it stays off on the render PC,
// and when it last ran, finished and failed. The Company → Health tab shows this list.
//
// startJob() keeps a timer's timing exactly as it was: an optional first run after `firstMs`, then every `everyMs`.
// A run that throws (or rejects) is logged the same way the old timers logged it, and kept as the job's last error.

export interface JobStatus {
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
  /** Things the last run couldn't do but that weren't errors, e.g. a brand skipped because nobody has a Claude token. */
  notes?: string[];
}

export interface JobOptions {
  name: string;
  label: string;
  everyMs: number;
  /** First run this long after start; leave out to wait one full interval, as a bare setInterval does. */
  firstMs?: number;
  /** The job does nothing on the render PC (it checks workerMode() itself, or is never started there). Shown, not enforced. */
  skipsOnRenderPc?: boolean;
  /** Tag for the console line when a run fails, e.g. "scheduler". Defaults to the name. */
  logTag?: string;
  /** Keep the process alive for this timer (the old code did not unref these few). Default false: unref. */
  keepAlive?: boolean;
}

const jobs = new Map<string, JobStatus>();
const current = new AsyncLocalStorage<string[]>();
const runningJob = new AsyncLocalStorage<string>();
/** The label of the background job this code runs in, if any (e.g. "Autopilot: …"). */
export const currentJobLabel = () => runningJob.getStore();
/** Adds a note to the job that is running right now (shown in Health until its next run). Outside a job it does nothing. */
export function jobNote(text: string) {
  const notes = current.getStore();
  if (notes && !notes.includes(text) && notes.length < 20) notes.push(text);
}
// ---- what is the server busy with? Named in the log when it stops answering, so a slowdown points at its cause.
const active = new Set<string>(); // jobs running now
let sinceBeat = new Set<string>(); // jobs that ran at any time since the last heartbeat
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** A heartbeat every second. When it comes late, the server could answer nobody meanwhile: say for how long and what ran. */
export function watchStalls(everyMs = 1000, warnMs = 2000): () => void {
  let last = Date.now();
  const t = setInterval(() => {
    const late = Date.now() - last - everyMs;
    if (late > warnMs) console.warn(`[slow] Studio could not answer anyone for ${secs(late)}. Jobs running then: ${[...sinceBeat].join(", ") || "none (a page request or start-up work)"}`);
    sinceBeat = new Set(active);
    last = Date.now();
  }, everyMs);
  t.unref?.();
  return () => clearInterval(t);
}
const iso = () => new Date().toISOString();
const msg = (e: unknown) => String((e as { message?: string })?.message ?? e).slice(0, 500);

/** Wraps fn so each call is counted and its outcome kept. Use for jobs whose timer lives elsewhere. */
export function track(opts: Omit<JobOptions, "firstMs" | "keepAlive">, fn: () => unknown): () => Promise<void> {
  const st: JobStatus = jobs.get(opts.name) ?? { name: opts.name, label: opts.label, everyMs: opts.everyMs, skipsOnRenderPc: !!opts.skipsOnRenderPc, running: false, runs: 0, failures: 0 };
  Object.assign(st, { label: opts.label, everyMs: opts.everyMs, skipsOnRenderPc: !!opts.skipsOnRenderPc });
  jobs.set(opts.name, st);
  const tag = opts.logTag ?? opts.name;
  return async () => {
    st.running = true;
    st.runs++;
    st.lastStartAt = iso();
    const notes: string[] = [];
    const began = Date.now();
    active.add(opts.name);
    sinceBeat.add(opts.name);
    try {
      await runningJob.run(opts.label, () => current.run(notes, fn));
      st.lastOkAt = iso();
    } catch (e) {
      st.failures++;
      st.lastError = msg(e);
      st.lastErrorAt = iso();
      console.warn(`[${tag}]`, msg(e));
    } finally {
      active.delete(opts.name);
      if (Date.now() - began > 10_000) console.log(`[job] ${opts.name} (${opts.label}) took ${secs(Date.now() - began)}`);
      st.running = false;
      st.lastEndAt = iso();
      st.notes = notes.length ? notes : undefined;
    }
  };
}

/** Starts a timer and lists it. Returns a stop function (used by tests). */
export function startJob(opts: JobOptions, fn: () => unknown): () => void {
  const run = track(opts, fn);
  const go = () => void run();
  const t1 = opts.firstMs !== undefined ? setTimeout(go, opts.firstMs) : undefined;
  const t2 = setInterval(go, opts.everyMs);
  if (!opts.keepAlive) {
    t1?.unref?.();
    t2.unref?.();
  }
  return () => {
    if (t1) clearTimeout(t1);
    clearInterval(t2);
  };
}

export const listJobs = (): JobStatus[] => [...jobs.values()].map((j) => ({ ...j })).sort((a, b) => a.label.localeCompare(b.label));
/** For tests. */
export const resetJobs = () => jobs.clear();
