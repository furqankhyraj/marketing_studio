// Backup rendering: the owner's render PC does the rendering; when it has been away for two hours and jobs wait, a render
// worker on the server takes over until the PC is back (owner, 20 Dec 2026). This file only decides. The worker container
// is started and stopped by scripts/render-fallback/studio-worker-fallback on the server, which asks GET /api/worker/fallback
// every minute, and remote-render.ts gives the backup worker no job unless it is needed and runs this server's commit.
import * as db from "./db.ts";
import { HOSTED } from "./config.ts";
import { startJob } from "./core/jobs.ts";
import { alertOwner } from "./approvals.ts";
import { backupBusy, backupWaiting } from "./render.ts";

const MIN = 60_000;
export const OFFLINE_MS = 120 * MIN;
/** A sleeping Mac wakes for a few seconds now and then and asks for work: only this long without a gap counts as back. */
export const STEADY_MS = 5 * MIN;
const GAP_MS = 90_000;
/** After a restart of this server the render PC gets this long to show up, so Studio's own downtime isn't taken for the PC's. */
export const BOOT_GRACE_MS = 10 * MIN;
/** Nothing left for the backup worker for this long: it stops, also while the render PC is still away. */
const IDLE_MS = 15 * MIN;

interface State {
  /** The last time the render PC was really there (steadily online, or it delivered a render). Kept across restarts. */
  steadyAt: number;
  active: boolean;
  since?: number;
  /** Last time there was work for the backup worker. */
  neededAt?: number;
  /** steadyAt of the absence the owner was already emailed about. */
  emailedFor?: number;
}
const KEY = "renderFallback";
let bootAt = Date.now();
let contactFrom = 0;
let contactAt = 0;

function load(now: number): State {
  try {
    const s = JSON.parse(db.getSetting(KEY) ?? "") as State;
    if (Number.isFinite(s.steadyAt)) return s;
  } catch {
    /* first run */
  }
  const s: State = { steadyAt: now, active: false }; // the two hours start counting now
  save(s);
  return s;
}
const save = (s: State) => db.setSetting(KEY, JSON.stringify(s));

/** The render PC (not the backup worker) asked for work or reported on a job. `delivered`: it finished a render. */
export function primaryContact(delivered = false, now = Date.now()) {
  if (now - contactAt > GAP_MS) contactFrom = now;
  contactAt = now;
  if (!delivered && now - contactFrom < STEADY_MS) return;
  const s = load(now);
  if (now - s.steadyAt >= 30_000 || s.active) save({ ...s, steadyAt: now, active: false });
}

/** Decides whether the backup worker should run now. Cheap: called on every claim of the backup worker. */
export function fallbackTick(now = Date.now()): State {
  const s = load(now);
  const work = backupWaiting() + (backupBusy() ? 1 : 0);
  if (s.active) {
    if (now - s.steadyAt < OFFLINE_MS) s.active = false;
    else if (work) s.neededAt = now;
    else if (now - (s.neededAt ?? 0) >= IDLE_MS) s.active = false;
    else return s;
    save(s);
    return s;
  }
  if (now - s.steadyAt < OFFLINE_MS || now - bootAt < BOOT_GRACE_MS || !backupWaiting()) return s;
  const tell = s.emailedFor !== s.steadyAt;
  const next: State = { ...s, active: true, since: now, neededAt: now, emailedFor: s.steadyAt };
  save(next);
  console.log(`[render-fallback] the render PC has been away since ${new Date(s.steadyAt).toISOString()}: the server takes over`);
  if (tell) {
    const n = backupWaiting();
    void alertOwner(
      "The Mac is offline, so the server is rendering",
      `The render worker on the Mac has been offline for over 2 hours and ${n === 1 ? "1 post is" : `${n} posts are`} waiting to render. The server renders them now.\n\nOnce the Mac has been back for a few minutes, it takes over again by itself. Long videos wait for the Mac.`,
      "/company/renders",
    );
  }
  return next;
}

/** For the server's start/stop script and Company → Renders. */
export function fallbackState(now = Date.now()) {
  const s = fallbackTick(now);
  const away = now - Math.max(s.steadyAt, contactAt) > GAP_MS;
  return {
    active: s.active,
    busy: backupBusy(),
    waiting: backupWaiting(),
    since: s.active && s.since ? new Date(s.since).toISOString() : undefined,
    primarySeenAt: new Date(s.steadyAt).toISOString(),
    ...(away && !s.active ? { takesOverAt: new Date(s.steadyAt + OFFLINE_MS).toISOString() } : {}),
  };
}

/** Tests only: forget what is kept in memory, as a restart does. */
export function resetFallbackMemory(boot: number) {
  bootAt = boot;
  contactFrom = contactAt = 0;
}

if (HOSTED) startJob({ name: "render-fallback", label: "Rendering: the server takes over when the render PC is away for 2 hours", everyMs: MIN, logTag: "render-fallback" }, () => void fallbackTick());
