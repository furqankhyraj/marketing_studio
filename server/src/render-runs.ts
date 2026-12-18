// Render history: one row per render of a post (queued → rendering → done / failed), with who started it, which
// render PC took it, how long it took and a log. The log holds Studio's own events for the job and the lines the render
// PC printed while it rendered it (sent with its progress reports). Shown on Company → Renders.
//
// Bookkeeping only: nothing here changes how a job is queued or rendered, and a failure here never fails a render.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { db, currentActor, getBrand, getPost, outsideUser } from "./db.ts";
import { currentJobLabel } from "./core/jobs.ts";

export type RunStatus = "queued" | "rendering" | "done" | "failed" | "superseded" | "stopped";
export interface RenderLogLine {
  at: string;
  /** "studio": this server's own event; "worker": a line the render PC printed. */
  from: "studio" | "worker";
  level?: "info" | "warn" | "error";
  text: string;
}
export interface RenderRun {
  id: string;
  postId: string;
  brandId: string;
  brandName?: string;
  postType: string;
  title: string;
  revision: number;
  previewOnly?: boolean;
  chapterOf?: string;
  status: RunStatus;
  startedBy: {
    /** x-actor of the request ("dashboard", "claude-mcp", "api") or "system" for background work. */
    actor: string;
    /** The feature that asked: "chat", "autopilot", "render button", … */
    via?: string;
    /** The background job it ran in, when any. */
    job?: string;
    /** The API path of the request, when any. */
    path?: string;
    /** Free text a caller sends in the x-source header (e.g. which Claude session). */
    note?: string;
  };
  queuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  worker?: string;
  progress?: number;
  error?: string;
  /** Times the job went back to the queue (render PC went quiet, server restarted). */
  requeues?: number;
  log: RenderLogLine[];
  /** Older lines dropped to keep the log small. */
  logDropped?: number;
}

const MAX_LINES = 800;
const MAX_LINE = 1000;
const KEEP_RUNS = 1500;
const OPEN: RunStatus[] = ["queued", "rendering"];

db.exec(`
CREATE TABLE IF NOT EXISTS render_runs (id TEXT PRIMARY KEY, post_id TEXT NOT NULL, status TEXT NOT NULL, queued_at TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_render_runs_post ON render_runs(post_id, queued_at);
CREATE INDEX IF NOT EXISTS idx_render_runs_at ON render_runs(queued_at);
`);

/** What the current HTTP request is (set in index.ts), so a render can say where it came from. */
export const requestInfo = new AsyncLocalStorage<{ path: string; note?: string }>();

const iso = () => new Date().toISOString();
const open = new Map<string, RenderRun>(); // post id → its open run (cache of the rows with an open status)
const dirtyAt = new Map<string, number>();

function save(r: RenderRun) {
  db.prepare("INSERT OR REPLACE INTO render_runs(id, post_id, status, queued_at, data) VALUES(?, ?, ?, ?, ?)").run(r.id, r.postId, r.status, r.queuedAt, JSON.stringify(r));
  dirtyAt.delete(r.id);
}
const parse = (row: unknown): RenderRun | undefined => (row ? (JSON.parse((row as { data: string }).data) as RenderRun) : undefined);

function openRun(postId: string): RenderRun | undefined {
  const c = open.get(postId);
  if (c) return c;
  const r = parse(db.prepare(`SELECT data FROM render_runs WHERE post_id = ? AND status IN ('queued', 'rendering') ORDER BY queued_at DESC LIMIT 1`).get(postId));
  if (r) open.set(postId, r);
  return r;
}
function push(r: RenderRun, line: Omit<RenderLogLine, "at"> & { at?: string }) {
  r.log.push({ at: line.at ?? iso(), from: line.from, ...(line.level && line.level !== "info" ? { level: line.level } : {}), text: line.text.slice(0, MAX_LINE) });
  if (r.log.length > MAX_LINES) {
    const drop = r.log.length - MAX_LINES;
    r.log.splice(0, drop);
    r.logDropped = (r.logDropped ?? 0) + drop;
  }
}
const note = (r: RenderRun, text: string, level?: RenderLogLine["level"]) => push(r, { from: "studio", level, text });
function close(r: RenderRun, status: RunStatus) {
  r.status = status;
  r.finishedAt = iso();
  open.delete(r.postId);
  save(r);
}
/** Runs every write through here: the render must go on even if the history can't be written. */
function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (e: any) {
    console.warn(`[render-runs] ${e?.message ?? e}`);
    return undefined;
  }
}

function who(via?: string): RenderRun["startedBy"] {
  const req = requestInfo.getStore();
  const job = currentJobLabel();
  return { actor: currentActor(), ...(via ? { via } : {}), ...(job ? { job } : {}), ...(req?.path ? { path: req.path } : {}), ...(req?.note ? { note: req.note } : {}) };
}
const whoText = (b: RenderRun["startedBy"]) => [b.via, b.actor !== "system" || !b.job ? b.actor : undefined, b.job, b.note].filter(Boolean).join(" · ");

/** A post went into the render queue. A post already queued or rendering keeps its run; the new ask is logged on it. */
export function runQueued(postId: string, via?: string): void {
  safe(() => {
    const post = getPost(postId);
    if (!post) return;
    const by = who(via);
    const cur = openRun(postId);
    if (cur) {
      note(cur, cur.status === "rendering" ? `Asked to render again while rendering (${whoText(by)}): it renders once more when this one ends` : `Asked to render again while waiting (${whoText(by)})`);
      return save(cur);
    }
    const r: RenderRun = {
      id: randomBytes(9).toString("base64url"),
      postId,
      brandId: post.brandId,
      brandName: getBrand(post.brandId)?.name,
      postType: post.type,
      title: (post.title || post.hook || "").slice(0, 200),
      revision: post.revision,
      ...(post.previewOnly ? { previewOnly: true } : {}),
      ...(post.chapterOf ? { chapterOf: post.chapterOf } : {}),
      status: "queued",
      startedBy: by,
      queuedAt: iso(),
      log: [],
    };
    note(r, `Queued (revision ${post.revision}${post.previewOnly ? ", preview frames only" : ""}) by ${whoText(by)}`);
    open.set(postId, r);
    save(r);
    prune();
  });
}
let inserts = 0;
function prune() {
  if (++inserts % 50) return;
  db.prepare(`DELETE FROM render_runs WHERE status NOT IN ('queued', 'rendering') AND id NOT IN (SELECT id FROM render_runs ORDER BY queued_at DESC LIMIT ?)`).run(KEEP_RUNS);
}

/** A worker (or this server) began the job. */
export function runStarted(postId: string, worker: string): void {
  safe(() => {
    const r = openRun(postId);
    if (!r) return;
    const again = !!r.startedAt;
    r.status = "rendering";
    r.worker = worker;
    r.startedAt ??= iso();
    r.progress = 0;
    note(r, again ? `Taken again by ${worker}` : `Taken by ${worker}, waited ${mins(Date.parse(r.startedAt) - Date.parse(r.queuedAt))}`);
    save(r);
  });
}
/** Progress 0..1. Written at most every 3 s (the row is read only by the Renders page). */
export function runProgress(postId: string, p: number): void {
  safe(() => {
    const r = openRun(postId);
    if (!r) return;
    r.progress = Math.max(0, Math.min(1, p));
    if (r.status === "queued") r.status = "rendering";
    const last = dirtyAt.get(r.id);
    if (last === undefined) dirtyAt.set(r.id, Date.now());
    else if (Date.now() - last > 3000) save(r);
  });
}
/** Lines the render PC printed while on this job. */
export function runLines(postId: string, lines: unknown): void {
  if (!Array.isArray(lines) || !lines.length) return;
  safe(() => {
    const r = openRun(postId);
    if (!r) return;
    for (const l of lines.slice(0, 300)) {
      const x = (typeof l === "string" ? { text: l } : l) as { at?: unknown; text?: unknown; level?: unknown };
      if (typeof x?.text !== "string" || !x.text.trim()) continue;
      const at = typeof x.at === "string" && !Number.isNaN(Date.parse(x.at)) ? new Date(x.at).toISOString() : undefined;
      const level = x.level === "warn" || x.level === "error" ? x.level : undefined;
      push(r, { from: "worker", level, at, text: x.text });
    }
    save(r);
  });
}
/** Studio's own note on the job (lease lost, returned to the queue, …). */
export function runNote(postId: string, text: string, level?: RenderLogLine["level"], requeued = false): void {
  safe(() => {
    const r = openRun(postId);
    if (!r) return;
    note(r, text, level);
    if (requeued) {
      r.status = "queued";
      r.requeues = (r.requeues ?? 0) + 1;
    }
    save(r);
  });
}
export function runDone(postId: string, text = "Done"): void {
  safe(() => {
    const r = openRun(postId);
    if (!r) return;
    r.progress = 1;
    note(r, `${text}${r.startedAt ? ` after ${mins(Date.now() - Date.parse(r.startedAt))}` : ""}`);
    close(r, "done");
  });
}
export function runFailed(postId: string, error: string): void {
  safe(() => {
    const r = openRun(postId);
    if (!r) return;
    r.error = error.slice(0, 2000);
    note(r, `Failed${r.startedAt ? ` after ${mins(Date.now() - Date.parse(r.startedAt))}` : ""}: ${error}`, "error");
    close(r, "failed");
  });
}
/** The result was for an older version of the post: this run ends, a new one is queued. */
export function runSuperseded(postId: string, why: string): void {
  safe(() => {
    const r = openRun(postId);
    if (!r) return;
    note(r, why);
    close(r, "superseded");
  });
}
/** The post left the queue without a render (deleted, or no longer waiting). */
export function runStopped(postId: string, why: string): void {
  safe(() => {
    const r = openRun(postId);
    if (!r) return;
    note(r, why, "warn");
    close(r, "stopped");
  });
}

function mins(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0 s";
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

/** Open runs whose post is gone or no longer rendering (e.g. deleted while queued): close them so they don't sit there. */
export function sweepRuns(): void {
  safe(() => {
    for (const r of (db.prepare(`SELECT data FROM render_runs WHERE status IN ('queued', 'rendering')`).all() as unknown[]).map(parse) as RenderRun[]) {
      const p = outsideUser(() => getPost(r.postId));
      if (p?.status === "rendering") continue;
      open.set(r.postId, r);
      if (!p) runStopped(r.postId, "The post was deleted");
      else if (p.status === "failed") runFailed(r.postId, p.error?.replace(/^Render failed: /, "") || "Render failed");
      else if (p.mediaUrls?.length || p.previewFrames?.urls?.length) runDone(r.postId, "Finished");
      else runStopped(r.postId, `The post is no longer rendering (now "${p.status}")`);
    }
  });
}

// ---------- reading ----------
const summary = (r: RenderRun) => {
  const { log, ...rest } = r;
  const last = [...log].reverse().find((l) => l.from === "worker") ?? log[log.length - 1];
  return { ...rest, lastLine: last?.text, lines: log.length + (r.logDropped ?? 0) };
};
export type RenderRunSummary = ReturnType<typeof summary>;

export function listRuns(opts: { limit?: number; status?: string; brandId?: string; q?: string } = {}): RenderRunSummary[] {
  const limit = Math.max(1, Math.min(500, opts.limit ?? 100));
  const rows = db.prepare(`SELECT data FROM render_runs ORDER BY queued_at DESC LIMIT ?`).all(opts.q || opts.brandId || opts.status ? 2000 : limit) as unknown[];
  const q = opts.q?.trim().toLowerCase();
  return rows
    .map((x) => {
      const r = parse(x)!;
      return open.get(r.postId)?.id === r.id ? open.get(r.postId)! : r; // the newest progress lives in memory
    })
    .filter((r) => (!opts.status || r.status === opts.status) && (!opts.brandId || r.brandId === opts.brandId))
    .filter((r) => !q || [r.title, r.postId, r.brandName, r.error, r.startedBy.via, r.startedBy.actor, r.startedBy.note].some((v) => v?.toLowerCase().includes(q)))
    .slice(0, limit)
    .map(summary);
}
export function getRun(id: string): RenderRun | undefined {
  const r = parse(db.prepare("SELECT data FROM render_runs WHERE id = ?").get(id));
  if (!r) return undefined;
  const live = open.get(r.postId);
  return live?.id === r.id ? live : r;
}
export function runStats(): { today: { done: number; failed: number }; avgMinutes?: number; failRate?: number } {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const rows = (db.prepare(`SELECT data FROM render_runs WHERE queued_at >= ? AND status IN ('done', 'failed')`).all(since) as unknown[]).map(parse) as RenderRun[];
  const done = rows.filter((r) => r.status === "done");
  const took = done.filter((r) => r.startedAt && r.finishedAt).map((r) => Date.parse(r.finishedAt!) - Date.parse(r.startedAt!));
  return {
    today: { done: done.length, failed: rows.length - done.length },
    ...(took.length ? { avgMinutes: Math.round((took.reduce((a, b) => a + b, 0) / took.length / 60_000) * 10) / 10 } : {}),
    ...(rows.length ? { failRate: Math.round(((rows.length - done.length) / rows.length) * 100) } : {}),
  };
}
/** For tests. */
export const resetRunCache = () => (open.clear(), dirtyAt.clear());
