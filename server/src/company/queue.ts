// Runs the agents when there is work: a new task, an approval, or a date that has come. Nothing runs (or costs money) in
// between. Every attempt is logged; one that fails shows as failed and the owner is told.
import Anthropic from "@anthropic-ai/sdk";
import { nanoid } from "nanoid";
import type { CompanyRun } from "../../../shared/company.ts";
import { nowIso } from "../config.ts";
import { workerMode } from "../cloud-config.ts";
import { addDays, atLocal } from "../dailyjobs-core.ts";
import * as db from "../db.ts";
import { llmMode } from "../llm.ts";
import { NO_ACCESS } from "./agent.ts";
import { roleName } from "./roles.ts";
import { advance, afterWork, work } from "./social.ts";
import { claimJob, endJob, getTask, listRuns, listTasks, onWork, openJobs, paused, renewLease, requeueJob, saveRun, say, staleJobs, today, updateTask, WaitError, type Job } from "./store.ts";
import { startJob } from "../core/jobs.ts";
import { limit } from "../core/limits.ts";

let active = 0;
let started = false;
let alertOwner: (subject: string, text: string) => void = () => {};
export const onFailure = (fn: typeof alertOwner) => void (alertOwner = fn);

/** Why agents can't work right now (undefined = they can). */
export const blocked = (): string | undefined => db.companyView(() => (llmMode() ? undefined : NO_ACCESS)); // the company token, not the viewer's

export function pump() {
  while (started && active < limit("agents.atOnce") && !paused() && !blocked()) {
    const job = claimJob();
    if (!job) return;
    active++;
    void db.outsideUser(() => runJob(job)).catch((e) => console.warn("[company]", e?.message ?? e)).finally(() => {
      active--;
      pump();
    });
  }
}

const temporary = (e: any) => e?.temporary === true || e instanceof Anthropic.APIError && (e.status === undefined || e.status === 408 || e.status === 429 || e.status >= 500);

function failTask(taskId: string, who: string, reason: string) {
  const t = updateTask(taskId, (x) => Object.assign(x, { status: "failed", nextStep: `${who} couldn't finish: ${reason}` }));
  say(taskId, who, `Failed: ${reason}`, "failed");
  alertOwner(`${who} couldn't finish: ${t.title}`, `${reason}\n\nOpen the task and press Try again once it's sorted.`);
}

/** The agent team is shared company work: it always runs on the company's Claude token and settings, never on the
 *  personal token of whoever happened to press a button. */
export const runJob = (job: Job) => db.companyView(() => runJobAsCompany(job));
async function runJobAsCompany(job: Job) {
  const who = roleName(job.role);
  const run: CompanyRun = { id: nanoid(12), taskId: job.taskId, role: job.role, status: "running", model: db.getSettings().anthropicModel, startedAt: nowIso(), inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const close = (x: Partial<CompanyRun>) => saveRun(Object.assign(run, x, { endedAt: nowIso() }));
  try {
    const t = getTask(job.taskId);
    updateTask(t.id, (x) => Object.assign(x, { status: "working", agent: job.role }));
    saveRun(run);
    say(t.id, who, "Started", "info");
    const summary = await work(run, () => renewLease(job));
    close({ status: "done", summary });
    if (!endJob(job, "done")) return;
    await afterWork(job.taskId, job.role).catch((e) => failTask(job.taskId, "Studio", String(e?.message ?? e).slice(0, 500)));
  } catch (e: any) {
    const reason = String(e?.message ?? e).slice(0, 500);
    if (e instanceof WaitError) {
      close({ status: "stopped", error: reason });
      const until = e.reason === "budget" ? atLocal(addDays(today(), 1), { h: 0, mi: 1 }, db.timezone()) : new Date(Date.now() + (e.reason === "usage" ? 3600_000 : 0));
      requeueJob(job, until, e.reason, true);
      updateTask(job.taskId, (x) => void (x.nextStep = `${reason}. Carries on ${e.reason === "budget" ? "tomorrow, or when you raise the limit" : e.reason === "usage" ? "by itself: it tries again every hour" : "when you resume"}`));
      say(job.taskId, who, reason, "info");
      return;
    }
    close({ status: "failed", error: reason });
    if (!renewLease(job)) return; // cancelled, or another run has it
    if (temporary(e) && job.attempts < limit("agents.tries")) {
      requeueJob(job, new Date(Date.now() + 5 * 60_000), "retry");
      say(job.taskId, who, `Failed, trying again in 5 minutes: ${reason}`, "failed");
      return;
    }
    endJob(job, "failed");
    failTask(job.taskId, who, reason);
  }
}

/** Jobs left running by a stopped server: try once more, then show them as failed. */
function recover(all: boolean) {
  const stale = staleJobs(all);
  if (all) for (const r of listRuns(undefined, 500)) if (r.status === "running") saveRun({ ...r, status: "failed", endedAt: nowIso(), error: "The server restarted during this run" });
  for (const j of stale) {
    if (j.attempts < limit("agents.tries")) {
      requeueJob(j, new Date(), "restart");
      say(j.taskId, roleName(j.role), "Interrupted by a server restart, starting again", "failed");
    } else if (endJob(j, "failed")) {
      try {
        failTask(j.taskId, roleName(j.role), "The run was interrupted twice");
      } catch {
        /* the task was deleted */
      }
    }
  }
}

/** Time-based work only: reads the database, never calls a model by itself. */
export async function companyTick() {
  recover(false);
  const busy = new Set(openJobs().filter((j) => j.role !== "analyst").map((j) => j.taskId));
  for (const t of listTasks()) {
    if (t.kind !== "social" || !t.planHash || !["waiting", "working"].includes(t.status) || busy.has(t.id)) continue;
    await advance(t.id).catch((e) => {
      const reason = String(e?.message ?? e);
      console.warn("[company]", reason);
      if (getTask(t.id).status !== "failed") failTask(t.id, "Studio", reason);
    });
  }
  pump();
}

export function startCompany() {
  if (workerMode() || started) return; // a render PC never runs agents: the hosted Studio does
  started = true;
  onWork(() => setImmediate(pump));
  recover(true);
  pump();
  startJob({ name: "agent-queue", label: "Agents: run the team's queue", everyMs: 60_000, firstMs: 10_000, skipsOnRenderPc: true, logTag: "company" }, companyTick);
}
