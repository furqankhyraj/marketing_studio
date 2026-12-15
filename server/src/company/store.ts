// Storage for the company portal: tasks, their history, the agents' documents, the job queue and what each run cost.
import { nanoid } from "nanoid";
import type { ClaudeUsage, CompanyDoc, CompanyEvent, CompanyRun, CompanyTask, Department, RoleId } from "../../../shared/company.ts";
import { nowIso } from "../config.ts";
import * as db from "../db.ts";
import { localDate } from "../dailyjobs-core.ts";

const sql = db.db;
sql.exec(`
CREATE TABLE IF NOT EXISTS company_tasks (id TEXT PRIMARY KEY, brand_id TEXT, status TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS company_events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, at TEXT NOT NULL, actor TEXT NOT NULL, text TEXT NOT NULL, kind TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS company_docs (id TEXT PRIMARY KEY, task_id TEXT, brand_id TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS company_jobs (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, run_after TEXT NOT NULL, reason TEXT, lease TEXT, lease_until TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS company_runs (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, started_at TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS company_spend (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, day TEXT NOT NULL, usd REAL NOT NULL);
CREATE TABLE IF NOT EXISTS company_approvals (source TEXT NOT NULL, item_id TEXT NOT NULL, seen TEXT NOT NULL, emailed_at TEXT NOT NULL, PRIMARY KEY (source, item_id));
CREATE INDEX IF NOT EXISTS idx_company_events_task ON company_events(task_id);
CREATE INDEX IF NOT EXISTS idx_company_jobs ON company_jobs(status, run_after);
CREATE INDEX IF NOT EXISTS idx_company_docs ON company_docs(brand_id, kind);
CREATE INDEX IF NOT EXISTS idx_company_spend ON company_spend(day);
`);
// What each spend was for, so the owner can see what used the money (older rows have none).
try {
  sql.exec("ALTER TABLE company_spend ADD COLUMN what TEXT");
} catch {}
try {
  sql.exec("ALTER TABLE company_events ADD COLUMN link TEXT"); // the page with what it is about (owner, 8 Dec 2026)
} catch {}
try {
  sql.exec("ALTER TABLE company_spend ADD COLUMN at TEXT"); // when it was spent: older rows have none
} catch {}
try {
  sql.exec("ALTER TABLE company_spend ADD COLUMN open INTEGER NOT NULL DEFAULT 0"); // 1: a hold whose run hasn't reported what it used yet
} catch {}
sql.exec("UPDATE company_spend SET what = 'Sorting and answering email' WHERE what = 'Writing replies'"); // the old label: most of it sorted incoming mail
const LABELS: [RegExp, string][] = [
  [/outreach-(?:write|books)|outreach\.ts/, "Writing outreach emails"], [/outreach-auto/, "Checking outreach facts"], [/human-check/, "Checking how emails read"],
  [/mailbox/, "Sorting and answering email"], [/outreach-coaches/, "Finding coaches"], [/ebook/, "E-books"], [/social|queue/, "Social media posts"],
];
/** Which part of Studio is spending, from where the call came from. A label for the owner, nothing depends on it. */
function spender(): string {
  for (const f of (new Error().stack ?? "").split("\n").slice(2)) {
    const file = /company\/([\w-]+)\.ts/.exec(f)?.[1];
    if (!file || ["store", "agent", "harness"].includes(file)) continue;
    return LABELS.find(([re]) => re.test(`${file}.ts`))?.[1] ?? file;
  }
  return "Other";
}
/** Today's spend by what it was for, biggest first. */
export const spentBy = (day = today()): { what: string; usd: number }[] =>
  (sql.prepare("SELECT COALESCE(what, 'Other') AS what, SUM(usd) AS usd FROM company_spend WHERE day = ? GROUP BY 1 ORDER BY 2 DESC").all(day) as any[]).map((r) => ({ what: r.what, usd: r.usd }));
/** The last time the Claude subscription said its limit was used up, and when it resets if it said. */
export function noteLimit(until?: number) {
  db.setSetting("claudeLimit", JSON.stringify({ hitAt: new Date().toISOString(), until: until ? new Date(until).toISOString() : undefined }));
}
export function claudeUsage(now = Date.now()): ClaudeUsage {
  const today_ = (sql.prepare("SELECT COALESCE(what, 'Other') AS what, COUNT(DISTINCT run_id) AS runs, SUM(usd) AS usd FROM company_spend WHERE day = ? GROUP BY 1 ORDER BY 3 DESC").all(today()) as any[]).map((r) => ({ what: r.what, runs: r.runs, usd: r.usd }));
  const days = (sql.prepare("SELECT day, COUNT(DISTINCT run_id) AS runs, SUM(usd) AS usd FROM company_spend GROUP BY day ORDER BY day DESC LIMIT 7").all() as any[]).map((r) => ({ day: r.day, runs: r.runs, usd: r.usd })).reverse();
  let limit: ClaudeUsage["limit"];
  let sinceLimit: ClaudeUsage["sinceLimit"];
  try {
    const l = JSON.parse(db.getSetting("claudeLimit") ?? "null");
    if (l?.hitAt) {
      limit = { hitAt: l.hitAt, until: l.until, waiting: !!l.until && Date.parse(l.until) > now };
      // runs started after the limit reset (or after it was hit, if the reset time is unknown)
      const since = l.until && Date.parse(l.until) <= now ? l.until : l.hitAt;
      const r = sql.prepare("SELECT COUNT(DISTINCT run_id) AS runs, COALESCE(SUM(usd), 0) AS usd FROM company_spend WHERE at >= ?").get(since) as any;
      sinceLimit = { runs: r.runs, usd: r.usd };
    }
  } catch {}
  return { today: today_, days, limit, sinceLimit };
}
export const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

// ---------- tasks ----------
// A task with a brand follows that brand's visibility; one without belongs to the owner (the routes are owner-only).
const visible = (t: CompanyTask) => !t.brandId || db.canSeeBrand(t.brandId);
export function listTasks(): CompanyTask[] {
  return (sql.prepare("SELECT data FROM company_tasks ORDER BY created_at DESC").all() as any[]).map((r) => JSON.parse(r.data) as CompanyTask).filter(visible);
}
export function getTask(id: string): CompanyTask {
  const r = sql.prepare("SELECT data FROM company_tasks WHERE id = ?").get(id) as any;
  const t = r && (JSON.parse(r.data) as CompanyTask);
  if (!t || !visible(t)) throw httpErr(404, "Task not found");
  return t;
}
export function createTask(x: { title: string; detail?: string; brandId?: string; department?: Department; kind?: CompanyTask["kind"]; nextStep?: string; status?: CompanyTask["status"]; ref?: string; postCount?: number }): CompanyTask {
  const at = nowIso();
  const t: CompanyTask = { id: nanoid(12), title: x.title.slice(0, 200), detail: x.detail ?? "", brandId: x.brandId, department: x.department ?? "general", status: x.status ?? "todo", kind: x.kind ?? "task", nextStep: x.nextStep ?? "", ref: x.ref, postCount: x.postCount, createdAt: at, updatedAt: at };
  sql.prepare("INSERT INTO company_tasks(id, brand_id, status, data, created_at) VALUES(?, ?, ?, ?, ?)").run(t.id, t.brandId ?? null, t.status, JSON.stringify(t), at);
  return t;
}
export function updateTask(id: string, fn: (t: CompanyTask) => void): CompanyTask {
  const t = getTask(id);
  fn(t);
  t.updatedAt = nowIso();
  sql.prepare("UPDATE company_tasks SET brand_id = ?, status = ?, data = ? WHERE id = ?").run(t.brandId ?? null, t.status, JSON.stringify(t), id);
  return t;
}

// ---------- history ----------
/** link: where in the portal to see what it is about, like "/company/outreach?lead=…". */
export function say(taskId: string | undefined, actor: string, text: string, kind: CompanyEvent["kind"] = "info", link?: string) {
  sql.prepare("INSERT INTO company_events(task_id, at, actor, text, kind, link) VALUES(?, ?, ?, ?, ?, ?)").run(taskId ?? null, nowIso(), actor, text.slice(0, 2000), kind, link ?? null);
  console.log(`[activity] ${actor}: ${text.slice(0, 200).replace(/[^\s@<>]+@[^\s@<>]+/g, "<email>")}`); // the same line the Activity page shows
}
export function events(taskId?: string, limit = 60): CompanyEvent[] {
  const rows = taskId ? sql.prepare("SELECT * FROM company_events WHERE task_id = ? ORDER BY id DESC LIMIT ?").all(taskId, limit) : sql.prepare("SELECT * FROM company_events ORDER BY id DESC LIMIT ?").all(limit);
  return (rows as any[]).map((r) => ({ id: r.id, taskId: r.task_id ?? undefined, at: r.at, actor: r.actor, text: r.text, kind: r.kind, ...(r.link ? { link: r.link } : {}) }));
}

// ---------- documents (versioned: nothing is overwritten) ----------
const toDoc = (r: any): CompanyDoc => ({ id: r.id, taskId: r.task_id ?? undefined, brandId: r.brand_id, kind: r.kind, version: r.version, text: r.text, by: r.by, at: r.at });
export function saveDoc(x: { taskId?: string; brandId: string; kind: string; text: string; by: string }): CompanyDoc {
  const last = latestDoc(x);
  const d: CompanyDoc = { id: nanoid(12), ...x, version: (last?.version ?? 0) + 1, at: nowIso() };
  sql.prepare("INSERT INTO company_docs(id, task_id, brand_id, kind, version, text, by, at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)").run(d.id, d.taskId ?? null, d.brandId, d.kind, d.version, d.text, d.by, d.at);
  return d;
}
export function latestDoc(x: { taskId?: string; brandId: string; kind: string }): CompanyDoc | undefined {
  const r = sql.prepare("SELECT * FROM company_docs WHERE brand_id = ? AND kind = ? AND task_id IS ? ORDER BY version DESC LIMIT 1").get(x.brandId, x.kind, x.taskId ?? null);
  return r ? toDoc(r) : undefined;
}
export function taskDocs(taskId: string): CompanyDoc[] {
  return (sql.prepare("SELECT * FROM company_docs WHERE task_id = ? ORDER BY at, version").all(taskId) as any[]).map(toDoc);
}

// ---------- runs and spending ----------
export function saveRun(r: CompanyRun) {
  sql.prepare("INSERT INTO company_runs(id, task_id, started_at, data) VALUES(?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").run(r.id, r.taskId, r.startedAt, JSON.stringify(r));
}
export function listRuns(taskId?: string, limit = 100): CompanyRun[] {
  const rows = taskId ? sql.prepare("SELECT data FROM company_runs WHERE task_id = ? ORDER BY started_at DESC LIMIT ?").all(taskId, limit) : sql.prepare("SELECT data FROM company_runs ORDER BY started_at DESC LIMIT ?").all(limit);
  return (rows as any[]).map((r) => JSON.parse(r.data));
}
export const today = () => localDate(new Date(), db.timezone());
export const spentOn = (day = today()): number => (sql.prepare("SELECT COALESCE(SUM(usd), 0) AS s FROM company_spend WHERE day = ?").get(day) as any).s;
export const paused = () => db.getSetting("companyPaused") === "true";
export const dailyLimit = () => {
  const n = Number(db.getSetting("companyDailyLimit") ?? 3);
  return Number.isFinite(n) && n >= 0 ? n : 3;
};

/** The limit (or the Claude subscription) is used up, or the owner paused the agents: the job waits, it hasn't failed. */
export class WaitError extends Error {
  reason: "budget" | "paused" | "usage";
  until?: number; // when it can be tried again, if known
  constructor(reason: "budget" | "paused" | "usage", msg: string, until?: number) {
    super(msg);
    this.reason = reason;
    this.until = until;
  }
}
/** When a Claude limit resets, from its message, like "resets 1pm (UTC)" or "resets 3:30am (Asia/Karachi)". The next such time, or undefined. */
export function resetsAt(said: string, now = Date.now()): number | undefined {
  const m = /resets\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([\w/+-]+)\))?/i.exec(said);
  if (!m) return;
  const want = ((Number(m[1]) % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0)) * 60 + Number(m[2] ?? 0);
  let f: Intl.DateTimeFormat;
  try {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: m[4] ?? "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch {
    return;
  }
  const start = now - (now % 60_000) + 60_000;
  for (let t = start; t < start + 86400_000; t += 60_000) {
    const [h, mi] = f.format(t).split(":").map(Number);
    if (h * 60 + mi === want) return t;
  }
}
/** Hold the most a call could cost before making it, so parallel runs can't overspend together. Returns the hold's id. */
export function reserve(runId: string, usd: number): string {
  if (paused()) throw new WaitError("paused", "Agents are paused");
  const limit = dailyLimit();
  const spent = spentOn();
  if (usd > limit) throw httpErr(400, `One step may cost up to $${usd.toFixed(2)}, more than the $${limit.toFixed(2)} daily limit. Raise the limit, then retry`);
  if (spent + usd > limit) throw new WaitError("budget", `Daily limit reached: $${spent.toFixed(2)} of $${limit.toFixed(2)} used, and the next step may cost up to $${usd.toFixed(2)}`);
  const id = nanoid(12);
  sql.prepare("INSERT INTO company_spend(id, run_id, day, usd, what, at, open) VALUES(?, ?, ?, ?, ?, ?, 1)").run(id, runId, today(), usd, spender(), new Date().toISOString());
  return id;
}
export const settle = (holdId: string, usd: number) => void sql.prepare("UPDATE company_spend SET usd = ?, open = 0 WHERE id = ?").run(usd, holdId);
/** A run that stopped without saying what it used (stopped for taking too long, or cut off by a restart): it counts as the
 * average of the last 20 finished runs of the same kind, not the whole hold. With none to go by, the hold stays. */
export function settleUnknown(holdId: string) {
  const h = sql.prepare("SELECT what FROM company_spend WHERE id = ?").get(holdId) as any;
  if (!h) return;
  const r = sql.prepare("SELECT AVG(usd) AS a, COUNT(*) AS n FROM (SELECT usd FROM company_spend WHERE open = 0 AND usd < 1 AND what IS ? AND id != ? ORDER BY at DESC LIMIT 20)").get(h.what ?? null, holdId) as any;
  if (r?.n) settle(holdId, r.a);
  else sql.prepare("UPDATE company_spend SET open = 0 WHERE id = ?").run(holdId);
}
// holds left open by a restart: no run is going yet, so none of them will report
for (const r of sql.prepare("SELECT id FROM company_spend WHERE open = 1").all() as any[]) settleUnknown(r.id);
export const runCost = (runId: string): number => (sql.prepare("SELECT COALESCE(SUM(usd), 0) AS s FROM company_spend WHERE run_id = ?").get(runId) as any).s;

// ---------- job queue ----------
export interface Job { id: string; taskId: string; role: RoleId; attempts: number; lease: string }
const LEASE_MS = 20 * 60_000; // renewed before every model call
let wake = () => {};
export const onWork = (fn: () => void) => void (wake = fn);
export const wakeQueue = () => wake();

export function enqueue(taskId: string, role: RoleId, runAfter = new Date()) {
  const open = sql.prepare("SELECT id FROM company_jobs WHERE task_id = ? AND role = ? AND status IN ('queued','running')").get(taskId, role);
  if (open) return;
  sql.prepare("INSERT INTO company_jobs(id, task_id, role, status, run_after, created_at) VALUES(?, ?, ?, 'queued', ?, ?)").run(nanoid(12), taskId, role, runAfter.toISOString(), nowIso());
  wake();
}
/** Take the next due job. One statement, so two workers can't take the same one. */
export function claimJob(): Job | undefined {
  const lease = nanoid(12);
  const r = sql
    .prepare(
      `UPDATE company_jobs SET status = 'running', attempts = attempts + 1, lease = ?, lease_until = ?, reason = NULL
       WHERE id = (SELECT id FROM company_jobs WHERE status = 'queued' AND run_after <= ? ORDER BY run_after, rowid LIMIT 1) RETURNING *`,
    )
    .get(lease, new Date(Date.now() + LEASE_MS).toISOString(), nowIso()) as any;
  return r ? { id: r.id, taskId: r.task_id, role: r.role, attempts: r.attempts, lease } : undefined;
}
/** Still ours? False when the job was cancelled or given to another worker after a restart. */
export const renewLease = (j: Job): boolean =>
  sql.prepare("UPDATE company_jobs SET lease_until = ? WHERE id = ? AND lease = ? AND status = 'running'").run(new Date(Date.now() + LEASE_MS).toISOString(), j.id, j.lease).changes > 0;
export const endJob = (j: Job, status: "done" | "failed"): boolean => sql.prepare("UPDATE company_jobs SET status = ? WHERE id = ? AND lease = ? AND status = 'running'").run(status, j.id, j.lease).changes > 0;
export const requeueJob = (j: Job, at: Date, reason: string, sameAttempt = false) =>
  void sql.prepare("UPDATE company_jobs SET status = 'queued', run_after = ?, reason = ?, attempts = attempts - ? WHERE id = ? AND lease = ?").run(at.toISOString(), reason, sameAttempt ? 1 : 0, j.id, j.lease);
export const cancelJobs = (taskId: string) => void sql.prepare("UPDATE company_jobs SET status = 'cancelled' WHERE task_id = ? AND status IN ('queued','running')").run(taskId);
export const releaseBudgetWaits = () => {
  sql.prepare("UPDATE company_jobs SET run_after = ? WHERE status = 'queued' AND reason = 'budget'").run(nowIso());
  wake();
};
/** Jobs whose worker died (the server restarted, or a run hung). */
export function staleJobs(all = false): Job[] {
  return (sql.prepare(`SELECT * FROM company_jobs WHERE status = 'running' ${all ? "" : "AND lease_until < ?"}`).all(...(all ? [] : [nowIso()])) as any[]).map((r) => ({ id: r.id, taskId: r.task_id, role: r.role, attempts: r.attempts, lease: r.lease }));
}
export const openJobs = () => sql.prepare("SELECT task_id AS taskId, role, status, run_after AS runAfter, reason FROM company_jobs WHERE status IN ('queued','running')").all() as unknown as { taskId: string; role: RoleId; status: string; runAfter: string; reason?: string }[];
