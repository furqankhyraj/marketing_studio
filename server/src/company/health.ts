// The monitor: once an hour it looks at how Studio is doing and opens an issue for each problem. The fixer (a separate
// container with no access to Studio's data, scripts/fixer/) takes the ones a code change can fix, and reports back.
// An issue holds counts and kinds of errors only, never text from an email, a lead or a post: the fixer reads it, and
// text from outside could carry instructions.
import { nanoid } from "nanoid";
import type { Lead } from "../../../shared/company.ts";
import { nowIso } from "../config.ts";
import * as db from "../db.ts";
import { improvements } from "./ideas.ts";
import { mailSettings } from "./mailbox.ts";
import { all, outreachSettings } from "./outreach.ts";
import { behind } from "./outreach-auto.ts";
import { dailyLimit, httpErr, paused, say, spentBy, spentOn, today } from "./store.ts";

export type IssueStatus = "open" | "taken" | "fixed" | "cant" | "rolledBack" | "notice";
export interface Issue { id: string; key: string; kind: string; title: string; detail: string; fixable: boolean; status: IssueStatus; at: string; updatedAt: string; takenAt?: string; summary?: string; commit?: string }

const WHO = "Monitor";
const STUCK_MS = 3 * 3600_000; // taken and never reported: open again
db.db.exec("CREATE TABLE IF NOT EXISTS company_issues (id TEXT PRIMARY KEY, key TEXT UNIQUE NOT NULL, at TEXT NOT NULL, data TEXT NOT NULL)");
export const issues = (limit = 100): Issue[] => (db.db.prepare("SELECT data FROM company_issues ORDER BY at DESC LIMIT ?").all(limit) as any[]).map((r) => JSON.parse(r.data));
const save = (i: Issue) => void db.db.prepare("UPDATE company_issues SET data = ? WHERE id = ?").run(JSON.stringify(i), i.id);
function get(id: string): Issue {
  const r = db.db.prepare("SELECT data FROM company_issues WHERE id = ?").get(id) as any;
  if (!r) throw httpErr(404, "No such issue");
  return JSON.parse(r.data);
}
/** Opens it once per key: the same problem on the same day is one issue. */
function open(key: string, kind: string, title: string, detail: string, fixable: boolean): boolean {
  if (db.db.prepare("SELECT 1 FROM company_issues WHERE key = ?").get(key)) return false;
  const i: Issue = { id: nanoid(12), key, kind, title, detail, fixable, status: fixable ? "open" : "notice", at: nowIso(), updatedAt: nowIso() };
  db.db.prepare("INSERT INTO company_issues(id, key, at, data) VALUES(?, ?, ?, ?)").run(i.id, key, i.at, JSON.stringify(i));
  say(undefined, WHO, `${fixable ? "Found a problem Studio can try to fix" : "Found a problem only you can sort out"}: ${title}`, fixable ? "info" : "approval");
  return true;
}
export const checkWorking = (p: { where: string; type: string }) => /held|refused|checks|waits? for (?:you|the owner)/i.test(`${p.where} ${p.type}`);
/** Held emails, too few sent and research all live in files only a person may change: the owner's to sort out, never the fixer's. */
const OWNERS = new Set(["held", "sends", "research"]);
// Issues opened before these rules go to the owner, out of the fixer's reach.
for (const i of issues(500)) if (["open", "taken"].includes(i.status) && (OWNERS.has(i.kind) || (i.kind === "failures" && checkWorking({ where: i.title, type: "" })))) save({ ...i, fixable: false, status: "notice", updatedAt: nowIso() });
/** A day's spend past this tells the owner straight away: a normal day with 100 emails is about $10. */
export const EARLY_USD = 20;
let alert: (subject: string, text: string) => void = () => {};
/** How the monitor emails the owner (set by the server, so this file needs no mail code). */
export const onAlert = (f: typeof alert) => void (alert = f);
const day = (iso?: string) => (iso ?? "").slice(0, 10);

/** Looks at everything and opens what's wrong. Reads counts only. */
export function checkHealth(now = new Date()) {
  const d = today();
  const s = outreachSettings();
  const leads = all();
  // 1. errors that keep happening: the same kind 3 times or more in a day
  // Something a check held back or refused is the check working, never a bug: the owner hears, the fixer never takes it.
  for (const p of improvements(1, now.getTime()).problems.filter((x) => x.count >= 3)) open(`${d}|fail|${p.where}|${p.type}`, "failures", `${p.where}: ${p.type}`, `${p.count} times in the last 24 hours. Kind of error: ${p.type}. Where: ${p.where}.`, !checkWorking(p));
  // 2. outreach emails held back by the checks
  const took = leads.filter((l) => day(l.autoAt) === d);
  const held = took.filter((l) => day(l.heldAt) === d);
  if (took.length >= 6 && held.length / took.length >= 0.4) open(`${d}|held`, "held", `${held.length} of ${took.length} automatic emails were held back today`, `Held today: ${held.length}. Tried today: ${took.length}. Reasons, by kind: ${kinds(held)}.`, false);
  // 3. the watchdog: far fewer sent and booked than the owner's number during a working day, or writing stalled.
  // The owner hears once a day by email, with the cause. A stall is a fault: the fixer may take it.
  const ready = leads.filter((l) => l.state === "new" && !!l.email && !l.skip && !l.heldAt).length;
  const b = behind(now.getTime());
  if (b && open(`${d}|sends`, "sends", b.title, b.detail, false)) alert(b.title, `${b.detail}\n\n${b.stalled ? "" : "Studio keeps writing while there's time today. "}The Outreach page shows the queue.`);
  if (b?.stalled) open(`${d}|stalled`, "stalled", b.title, b.detail, true);
  // 4. lead research stalled
  const looked = db.db.prepare("SELECT text, at FROM company_events WHERE actor = 'Outreach' AND text LIKE 'Looked for leads:%' ORDER BY id DESC LIMIT 2").all() as { text: string; at: string }[];
  const lastAt = looked[0]?.at ?? "";
  if (now.getUTCHours() >= 6 && Date.now() - Date.parse(lastAt || "1970-01-01") > 30 * 3600_000) open(`${d}|research-idle`, "research", "Lead research didn't run in the last 30 hours", `Last run: ${lastAt || "never"}.`, false);
  if (looked.length === 2 && looked.every((x) => /^Looked for leads: 0 new/.test(x.text)) && ready < s.autoLimit * 10) open(`${d}|research-empty`, "research", "Lead research found no new leads twice in a row", `Last two runs: ${looked.map((x) => x.text.replace(/^Looked for leads: /, "")).join(" / ")}. Leads waiting: ${ready}.`, false);
  // 5. only the owner can sort these out: budget, safety stops, the mailbox, a pause
  const limit = dailyLimit();
  // well before the cap: about twice a normal day. It stops nothing, it only tells the owner, once a day, what used the money.
  if (limit > EARLY_USD && spentOn() >= EARLY_USD && !db.db.prepare("SELECT 1 FROM company_issues WHERE key = ?").get(`${d}|spend-early`)) {
    const by = spentBy().map((x) => `${x.what}: $${x.usd.toFixed(2)}`).join("\n");
    const title = `Today's AI spend passed $${EARLY_USD} ($${spentOn().toFixed(2)} so far)`;
    open(`${d}|spend-early`, "spend", title, `What used it:\n${by}\n\nNothing was stopped. The daily limit is still $${limit.toFixed(2)}.`, false);
    alert(title, `What used it so far today:\n${by}\n\nNothing was stopped. Studio keeps going until it reaches your daily limit of $${limit.toFixed(2)}. If this looks wrong, pause Studio in the portal.`);
  }
  if (limit > 0 && spentOn() >= limit * 0.9) open(`${d}|budget`, "budget", `The AI budget for today is almost used up ($${spentOn().toFixed(2)} of $${limit.toFixed(2)})`, "Raising it is the owner's decision.", false);
  if (s.stopped) open(`${d}|stopped|${s.stopped}`, "stopped", `Automatic sending stopped (${s.stopped})`, "A safety stop. Only the owner switches it on again.", false);
  if (mailSettings().error) open(`${d}|mailbox`, "mailbox", "Studio can't open the mailbox", "Replies and sending wait until it works again.", false);
  if (paused()) open(`${d}|paused`, "paused", "The agents are paused", "Nothing automatic runs until the owner switches them on.", false);
}
/** The kinds of reasons, counted: fixed wording only, never what an email said. */
function kinds(list: Lead[]): string {
  const n = new Map<string, number>();
  for (const l of list) {
    const w = l.warning ?? "";
    const k = /machine wrote it/.test(w) ? "reads as machine-written" : /website|proves|quote/i.test(w) ? "fact check" : /check it yourself/.test(w) ? "bank or fintech rule" : /registered|company/i.test(w) ? "UK company check" : /robots/i.test(w) ? "robots.txt" : "other";
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].map(([k, c]) => `${k} ${c}`).join(", ") || "none";
}

let last = 0;
export function healthTick(now = Date.now()) {
  if (now - last < 3600_000) return;
  last = now;
  try {
    checkHealth(new Date(now));
  } catch (e: any) {
    console.warn("[monitor]", e?.message ?? e);
  }
}

// ---------- the fixer's two endpoints ----------
/** The oldest open issue a code change may fix; it's taken until the fixer reports. */
export function nextIssue(): Issue | undefined {
  for (const i of issues(200)) if (i.status === "taken" && Date.now() - Date.parse(i.takenAt ?? i.updatedAt) > STUCK_MS) save({ ...i, status: "open", updatedAt: nowIso() });
  const i = issues(200).filter((x) => x.status === "open" && x.fixable).at(-1);
  if (!i) return;
  const t = { ...i, status: "taken" as const, takenAt: nowIso(), updatedAt: nowIso() };
  save(t);
  return t;
}
export function reportIssue(id: string, b: any): Issue {
  const i = get(id);
  if (i.status !== "taken") throw httpErr(409, "This issue isn't taken");
  const status = b?.status;
  if (!["fixed", "cant", "rolledBack"].includes(status)) throw httpErr(400, "status is fixed, cant or rolledBack");
  const commit = typeof b?.commit === "string" && /^[0-9a-f]{40}$/.test(b.commit) ? b.commit : undefined;
  if (status === "fixed" && !commit) throw httpErr(400, "A fix needs its 40-character commit id");
  const summary = typeof b?.summary === "string" ? b.summary.replace(/\s+/g, " ").trim().slice(0, 600) : "";
  const r = { ...i, status, summary, commit, updatedAt: nowIso() } as Issue;
  save(r);
  say(undefined, "Fixer", status === "fixed" ? `Fixed: ${i.title}. ${summary}` : status === "rolledBack" ? `A fix broke something and was taken back: ${i.title}. ${summary}` : `Couldn't fix it on its own: ${i.title}. ${summary}`, status === "fixed" ? "done" : "failed");
  return r;
}
