// Operational limits the owner can tune in Settings → Limits without a code change: how fast Studio sends, reads websites,
// retries and how long a step may take. Each has today's value as its default. No maximums (owner's call); only a number, 0 or more.
// A change applies on the next read (no restart) and is logged: who, when, old value, new value.
//
// Safety checks are deliberately NOT here and stay in code: the fact check, the human-feel auditor, the UK Companies
// House rule, the opt-out footer, the owner's approval of client e-books, and "nothing posts without approval".
import type { Express, Request } from "express";
import * as db from "../db.ts";

export interface LimitDef {
  key: string;
  group: string;
  label: string;
  hint: string;
  unit: string;
  def: number;
  /** Lowest value: 0, or 1 where 0 would stop the work or make it spin. There is no maximum (owner, 8 Dec 2026). */
  min: number;
  /** Only for clock hours (an hour of the day can't be 30). */
  max?: number;
  /** Whole numbers only (most); the rest allow decimals. */
  whole?: boolean;
}

const L = (group: string, key: string, label: string, hint: string, unit: string, def: number, min = 0, whole = true, max?: number): LimitDef => ({ group, key, label, hint, unit, def, min, max, whole });
const HOUR = (group: string, key: string, label: string, hint: string, def: number, min = 0, max = 23) => L(group, key, label, hint, "hour", def, min, true, max);

export const LIMITS: LimitDef[] = [
  // outreach: writing and sending
  L("Outreach", "outreach.writePerDay", "Emails written a day", "How many first emails Studio writes and checks each day. It can be higher than the daily send number (Outreach → Sending); the extra emails are booked for the following days.", "emails", 250),
  L("Outreach", "outreach.writeAtOnce", "Emails written at once", "How many emails Studio writes at the same time. More is faster but uses Claude faster; the budget caps and the server's memory and CPU checks still apply.", "emails", 3, 1),
  L("Outreach", "outreach.sendGoal", "Emails sent a day (goal)", "The Finder, checker and Writer keep going until this many emails are written and booked for the next sending day. What actually goes out still follows the daily send limit in Outreach → Sending, office hours and the UK rule.", "emails", 250),
  L("Outreach", "outreach.qualityPerDay", "Quality emails a day", "While Quality emails is on (Outreach), Studio writes and sends at most this many first emails a day, whatever the other numbers say.", "emails", 25, 1),
  L("Outreach", "outreach.bookAheadDays", "Keep booked ahead (sending days)", "Once today is full, Studio keeps writing and booking emails for this many more sending days. Each day is filled up to the goal or the send limit, whichever is lower. Every booked email is checked again just before it goes out.", "days", 2),
  L("Outreach", "outreach.ukRegisterDays", "UK register: get a newer file after", "Studio keeps its copy of the Companies House register for this many days before downloading a newer one. Each download takes the server about 11 minutes at half its CPU. With a Companies House API key, companies newer than the copy are still checked online.", "days", 7),
  L("Outreach", "outreach.ukManualPerDay", "UK Manual Review written a day", "UK businesses the company register didn't confirm are written for you to send yourself. Studio writes at most this many a day, taking turns with emails it can book; the rest of the day goes to emails it can book.", "emails", 20),
  L("Outreach", "outreach.sendGapSeconds", "Gap between two emails", "Studio waits at least this long between two sends.", "seconds", 30, 1),
  HOUR("Outreach", "outreach.officeStart", "Office hours start", "Emails go out only after this hour in the business's own time zone, Monday to Friday.", 9),
  HOUR("Outreach", "outreach.officeEnd", "Office hours end", "No emails go out from this hour onwards, in the business's time zone.", 16, 1, 24),
  L("Outreach", "outreach.warmUpDays", "Warm up on social first", "When above 0, a lead whose website links to Instagram, Facebook or TikTok gets no first email for this many days. It shows under its lead as \"Warming up\" with the profiles, so you can like and comment on their posts first; then Studio writes to it as usual. 0 turns warm-up off.", "days", 0),
  L("Outreach", "outreach.followUp1Days", "First follow-up after", "Days after the first email before the first follow-up, if they haven't replied.", "days", 3, 1),
  L("Outreach", "outreach.followUp2Days", "Second follow-up after", "Days after the first email before the second (and last) follow-up.", "days", 7, 1),
  L("Outreach", "outreach.rewrites", "Rewrites after a failed check", "When the fact check or the auditor rejects an email, Studio writes it again this many times before moving on.", "times", 1),
  L("Outreach", "outreach.fixTries", "Automatic rewrites from another angle", "An email that still fails the fact check or the wording check goes to Rewriting instead of waiting for you. Studio writes it again this many times, a few minutes apart, from another angle and with your rewrite instructions (Outreach → Sending), then moves on to the next lead. 0 drops it at once.", "times", 2),
  L("Outreach", "outreach.writeMinutes", "Time to write one email", "If writing takes longer than this, Studio gives up and moves on to the next lead.", "minutes", 20, 1),
  L("Outreach", "outreach.staleDays", "Rewrite unsent emails after", "An email still unsent after this many days is rewritten using the lead's website as it is now.", "days", 4, 1),
  L("Outreach", "outreach.planAheadHours", "Book send times up to", "How far ahead send times are booked.", "hours", 72, 1),
  HOUR("Outreach", "outreach.readyByHour", "Warn if not ready by", "If today's emails aren't all written by this hour (your time), you get an email.", 13),
  L("Outreach", "outreach.mxTries", "Mail server checks per lead", "How many times Studio checks that a lead's domain can receive email before giving up.", "times", 3, 1),
  L("Outreach", "outreach.mxRetryHours", "Wait between mail server checks", "", "hours", 3),
  // finding leads
  L("Finder", "finder.refillBelow", "Start finding more leads below", "When fewer leads than this are left to write to, the Finder starts again on its own, even if the day's lead number is already reached. It stops once more than this are left.", "leads", 400),
  L("Finder", "finder.sitesPerLead", "Websites read per lead", "Studio reads this many websites for each lead in the daily target.", "sites", 25, 1),
  L("Finder", "finder.minSitesPerDay", "Minimum websites read a day", "", "sites", 1500),
  L("Finder", "finder.parallel", "Websites read at once", "Each site is still read at a gentle pace. More is faster but uses more memory.", "sites", 6, 1),
  L("Finder", "finder.memoryPauseGiB", "Pause reading when memory use is above", "The server has 1.5 GiB. Above this, reading websites waits until memory is free.", "GiB", 1.3, 0, false),
  L("Finder", "finder.cpuPause", "Pause reading above this CPU load", "Load per CPU core while emails are being written. 1 means every core busy.", "per core", 1, 0, false),
  L("Finder", "finder.batchMinutes", "Reading session length", "Studio reads websites for this long at a time, then starts again on its next round.", "minutes", 10, 1),
  L("Finder", "finder.restMinutes", "Wait when there's nothing new to read", "", "minutes", 60, 1),
  L("Finder", "finder.seenDays", "Don't read a website again for", "", "days", 90),
  L("Finder", "finder.adSearchesPerDay", "Meta Ad Library searches a day for online stores", "Finds stores that already run Meta ads, for the AI video ads offer. Each search reads 60 ads through Apify, about 5 cents. 0 turns it off.", "searches", 20, 0),
  // the agent team
  L("Agents", "agents.emailRunMinutes", "Time limit for one email step", "Writing, checking or auditing one email is stopped after this.", "minutes", 5, 1),
  L("Agents", "agents.runMinutes", "Time limit for one agent step", "Any other single step stops after this.", "minutes", 30, 1),
  L("Agents", "agents.runUsd", "Cost limit for one step", "Counted at API prices. It also counts towards the daily spending limit.", "US dollars", 1, 0, false),
  L("Agents", "agents.atOnce", "Steps running at the same time", "", "steps", 2, 1),
  L("Agents", "agents.tries", "Retries after a temporary error", "", "times", 2, 1),
  L("Agents", "agents.maxTurns", "Turns per step", "Back-and-forth turns one agent may take.", "turns", 8, 1),
  L("Agents", "agents.webTurns", "Extra turns for web research", "", "turns", 10),
  // the company mailbox
  L("Mailbox", "mailbox.checkMinutes", "Check for new email every", "", "minutes", 5, 1),
  L("Mailbox", "mailbox.perCheck", "Emails handled per check", "", "emails", 20, 1),
  L("Mailbox", "mailbox.keepDays", "Keep email for", "", "days", 90, 1),
  L("Mailbox", "mailbox.autoPerAddress", "Automatic replies to one address, per day", "Stops Studio and another auto-responder replying to each other in a loop.", "replies", 2),
  L("Mailbox", "mailbox.autoPerDay", "Automatic replies a day", "", "replies", 30),
  L("Mailbox", "mailbox.sendPerDay", "Emails sent from chat, per day", "Emails sent on request, outside outreach.", "emails", 50),
  // brand jobs
  L("Brands", "brands.maxPostsPerRun", "Posts autopilot makes in one run", "", "posts", 12),
  L("Brands", "brands.maxPostsPerWeek", "Highest weekly post target per format", "The highest number a brand's weekly target can be set to.", "posts", 14),
  L("Brands", "brands.linkedinTries", "LinkedIn draft tries a day", "", "tries", 3),
  L("Brands", "brands.linkedinRetryMinutes", "Wait between LinkedIn tries", "", "minutes", 30, 1),
  L("Brands", "brands.pinTries", "Tries to post one pin", "", "tries", 3),
  L("Brands", "brands.reportRetryMinutes", "Retry the daily report after", "If your daily report couldn't be sent, Studio tries again after this.", "minutes", 15, 1),
];

/** A job's runMs set to this means "one email step": its time limit is agents.emailRunMinutes. */
export const EMAIL_STEP = -1;

const BY_KEY = new Map(LIMITS.map((d) => [d.key, d]));
const KEY = (k: string) => `limit:${k}`;
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

db.db.exec(`CREATE TABLE IF NOT EXISTS limit_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, key TEXT NOT NULL, old_value REAL, new_value REAL)`);

/** The value in use now: the owner's, or today's default. Read it where it's used, so a change applies without a restart. */
const cache = new Map<string, { v: number; at: number }>(); // some are read thousands of times a minute (office hours)
export function limit(key: string): number {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5_000) return hit.v;
  const d = BY_KEY.get(key);
  if (!d) throw new Error(`Unknown limit ${key}`);
  const raw = db.getSetting(KEY(key));
  const n = raw === undefined ? NaN : Number(raw);
  const v = Number.isFinite(n) && n >= d.min && (d.max === undefined || n <= d.max) ? n : d.def;
  cache.set(key, { v, at: Date.now() });
  return v;
}

export interface LimitView extends LimitDef {
  value: number;
}
export interface LimitChange {
  at: string;
  who: string;
  key: string;
  label: string;
  oldValue: number;
  newValue: number;
}
export const viewLimits = (): LimitView[] => LIMITS.map((d) => ({ ...d, value: limit(d.key) }));
export function recentChanges(n = 30): LimitChange[] {
  const rows = db.db.prepare("SELECT at, who, key, old_value, new_value FROM limit_changes ORDER BY id DESC LIMIT ?").all(n) as { at: string; who: string; key: string; old_value: number; new_value: number }[];
  return rows.map((r) => ({ at: r.at, who: r.who, key: r.key, label: BY_KEY.get(r.key)?.label ?? r.key, oldValue: r.old_value, newValue: r.new_value }));
}

/** Saves the limits in the patch, all or none. null puts one back to its default. Each change is logged. */
export function setLimits(patch: Record<string, unknown>, who: string): LimitView[] {
  const writes: [LimitDef, number, number | undefined][] = [];
  for (const [k, raw] of Object.entries(patch ?? {})) {
    const d = BY_KEY.get(k);
    if (!d) throw httpErr(400, `Unknown setting: ${k}`);
    const next = raw === null ? undefined : Number(raw);
    if (next !== undefined) {
      if ((typeof raw !== "number" && typeof raw !== "string") || String(raw).trim() === "" || !Number.isFinite(next)) throw httpErr(400, `${d.label}: enter a number`);
      if (d.max !== undefined && (next < d.min || next > d.max)) throw httpErr(400, `${d.label}: choose an hour from ${d.min} to ${d.max}`);
      if (next < d.min) throw httpErr(400, d.min === 0 ? `${d.label}: enter 0 or more` : `${d.label}: enter ${d.min} or more`);
      if (d.whole && !Number.isInteger(next)) throw httpErr(400, `${d.label}: enter a whole number`);
    }
    writes.push([d, limit(k), next === undefined ? undefined : d.whole ? next : Math.round(next * 100) / 100]);
  }
  const after = (k: string, cur: number) => writes.find(([d]) => d.key === k)?.[2] ?? (writes.some(([d]) => d.key === k) ? BY_KEY.get(k)!.def : cur);
  if (after("outreach.officeEnd", limit("outreach.officeEnd")) <= after("outreach.officeStart", limit("outreach.officeStart"))) throw httpErr(400, "Office hours must end after they start");
  if (after("outreach.followUp2Days", limit("outreach.followUp2Days")) <= after("outreach.followUp1Days", limit("outreach.followUp1Days"))) throw httpErr(400, "The second follow-up must come after the first");
  const at = new Date().toISOString();
  const log = db.db.prepare("INSERT INTO limit_changes(at, who, key, old_value, new_value) VALUES(?, ?, ?, ?, ?)");
  for (const [d, old, next] of writes) {
    db.setSetting(KEY(d.key), next === undefined ? undefined : String(next));
    cache.delete(d.key);
    const now = limit(d.key);
    if (now === old) continue;
    log.run(at, who, d.key, old, now);
    console.log(`[limits] ${who} changed "${d.label}" from ${old} to ${now} ${d.unit}`);
  }
  return viewLimits();
}

/** GET /api/limits: everyone signed in may look. PATCH: the owner, from the dashboard. */
export function registerLimitRoutes(app: Express, dashboardOnly: (req: Request) => void) {
  app.get("/api/limits", (_req, res) => res.json({ limits: viewLimits(), changes: recentChanges() }));
  app.patch("/api/limits", (req, res) => {
    dashboardOnly(req);
    const u = (req as any).user as { id: string; role: string; login?: string; name?: string } | undefined;
    if (u && u.role !== "owner") throw httpErr(403, "Only the owner of this Studio can do that");
    const who = u ? u.login ?? u.name ?? u.id : "owner";
    res.json({ limits: setLimits(req.body ?? {}, who), changes: recentChanges() });
  });
}
