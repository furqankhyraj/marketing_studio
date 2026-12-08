// One email a day to the owner, in Roman Urdu: what needs their yes, what got done, what went wrong.
// Every number is counted from Studio's own records. A part that can't be read says so instead of showing zero.
import type { ApprovalItem, CompanyTask, Lead, Mail } from "../../../shared/company.ts";
import { approvalLink, asOwner, emailProblem, esc, ownerEmail, pendingApprovals, portalUrl } from "../approvals.ts";
import { workerMode } from "../cloud-config.ts";
import { nowIso } from "../config.ts";
import { addDays, atLocal, localDate, parseHm } from "../dailyjobs-core.ts";
import * as db from "../db.ts";
import { sendMail } from "../digest-email.ts";
import { ideas } from "./ideas.ts";
import { issues } from "./health.ts";
import { ukCounts } from "./uk-register.ts";
import { lastDeliverability } from "./deliverability.ts";
import { planToday, usableByZone } from "./outreach-auto.ts";
import { pitchStats } from "./outreach.ts";
import { dailyLimit, httpErr, listRuns, listTasks, openJobs, paused, say, spentOn } from "./store.ts";
import { limit } from "../core/limits.ts";

const WHO = "Daily email";
const SHOWN = 5;
const LATE_MS = 12 * 3600_000; // a server that was off sends it late, but not the next evening

interface Saved { enabled: boolean; time: string; day?: string; sentAt?: string; failedDay?: string }
const saved = (): Saved => ({ enabled: true, time: "21:00", ...JSON.parse(db.getSetting("companyReport") ?? "{}") });
const save = (x: Partial<Saved>) => db.setSetting("companyReport", JSON.stringify({ ...saved(), ...x }));
export const reportSettings = () => ({ reportOn: saved().enabled, reportTime: saved().time });
export function setReport(b: { reportOn?: unknown; reportTime?: unknown }) {
  if (b.reportTime !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.reportTime))) throw httpErr(400, "Choose a time for the daily email");
  save({ ...(typeof b.reportOn === "boolean" ? { enabled: b.reportOn } : {}), ...(b.reportTime !== undefined ? { time: String(b.reportTime) } : {}) });
}

export interface Line { text: string; url?: string; note?: string }
export interface Report { urgent: Line[]; more: number; done: Line[]; trouble: Line[]; date: string }
const tz = () => db.timezone();
const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const rows = <T>(table: string): T[] => (db.db.prepare(`SELECT data FROM ${table}`).all() as any[]).map((r) => JSON.parse(r.data));
const KIND: Record<ApprovalItem["kind"], string> = { publish: "Post", spend: "Kharcha", message: "Email", delete: "Delete karna", deploy: "Live karna", plan: "Plan" };
function deadline(iso: string | undefined, now: Date): string {
  if (!iso) return "";
  const at = new Date(iso);
  const day = localDate(at, tz());
  const time = at.toLocaleTimeString("en-GB", { timeZone: tz(), hour: "2-digit", minute: "2-digit" });
  const name = day === localDate(now, tz()) ? "aaj" : day === addDays(localDate(now, tz()), 1) ? "kal" : at.toLocaleDateString("en-GB", { timeZone: tz(), day: "numeric", month: "short" });
  return at < now ? "waqt guzar gaya" : `${name} ${time} se pehle`;
}

export async function gatherReport(since: string, now = new Date()): Promise<Report> {
  const recent = (iso?: string) => !!iso && iso > since && iso <= now.toISOString();
  const r: Report = { urgent: [], more: 0, done: [], trouble: [], date: now.toLocaleDateString("en-GB", { timeZone: tz(), weekday: "short", day: "numeric", month: "short" }) };
  const part = (to: Line[], what: string, fn: () => void) => {
    try {
      fn();
    } catch (e: any) {
      console.warn(`[daily email] ${what}:`, e?.message ?? e);
      to.push({ text: `${what}: check nahi ho saka` });
    }
  };
  const count = (to: Line[], label: string, n: number, note?: string) => n && to.push({ text: `${label}: ${n}`, note });
  const names = (list: string[]) => list.slice(0, 3).map((s) => short(s, 60)).join(", ") + (list.length > 3 ? ` aur ${list.length - 3}` : "");

  const broken: string[] = [];
  const items = await pendingApprovals(broken);
  items.sort((a, b) => (a.when ?? "9").localeCompare(b.when ?? "9") || a.createdAt.localeCompare(b.createdAt)); // those with a deadline first
  r.urgent = items.slice(0, SHOWN).map((i) => ({ text: short(i.title), url: approvalLink(i), note: [KIND[i.kind], i.brandName, deadline(i.when, now)].filter(Boolean).join(" · ") }));
  r.more = Math.max(0, items.length - SHOWN);
  if (broken.length) r.urgent.push({ text: "Kuch approvals: check nahi ho saka", url: `${portalUrl}/approvals` });

  let tasks: CompanyTask[] = [];
  part(r.done, "Agents ka kaam", () => {
    tasks = listTasks();
    const done = tasks.filter((t) => t.status === "done" && recent(t.updatedAt));
    count(r.done, "Kaam mukammal", done.length, names(done.map((t) => t.title)));
    count(r.done, "Agents ke steps mukammal", listRuns(undefined, 1000).filter((x) => x.status === "done" && recent(x.endedAt)).length);
  });
  part(r.done, "Posts", () => {
    const posted = db.listPosts({ status: "posted" }).filter((p) => recent(p.postedAt));
    count(r.done, "Posts publish hui", posted.length, names(posted.map((p) => p.title)));
  });
  part(r.done, "Ideas", () => {
    const built = ideas().filter((i) => recent(i.readyAt));
    count(r.done, "Studio ke ideas ban gaye", built.length, names(built.map((i) => i.text.split("\n")[0])));
    for (const i of ideas().filter((x) => x.question).slice(0, 3)) r.trouble.push({ text: `Aapse sawal: ${short(i.question!)}`, url: `${portalUrl}/company/ideas` });
  });
  part(r.done, "Emails", () => {
    const leads = rows<Lead>("company_leads");
    const mail = rows<Mail>("company_mail");
    count(r.done, "Emails bheji gayin", leads.filter((l) => recent(l.sentAt)).length + mail.filter((m) => recent(m.sentAt)).length);
    count(r.done, "Leads ke jawab aaye", leads.filter((l) => recent(l.reply?.at)).length);
    count(r.done, "Naye leads", leads.filter((l) => recent(l.at)).length);
    const p = planToday();
    if (p.on) r.done.push({ text: `Outreach aaj: ${p.target} mein se ${p.sent} bheji gayin, ${p.bookedToday} aaj ke liye booked, ${p.later} agle dino ke liye tayyar`, note: p.why });
    const zones = usableByZone();
    if (zones.length) r.done.push({ text: `US leads email ke liye tayyar, time zone ke hisaab se: ${zones.map((z) => `${z.zone} ${z.n}`).join(", ")}` });
    // which offers and angles get replies: the best and the weakest with enough sent to tell (owner, 8 Dec 2026)
    const stats = pitchStats(leads);
    const rate = (x: { sent: number; replied: number }) => x.replied / x.sent;
    const enough = stats.filter((x) => x.by === "angle" && x.sent >= 5).sort((a, b) => rate(b) - rate(a) || b.sent - a.sent);
    if (enough.length >= 2) r.done.push({ text: `Abhi tak sab se zyada jawab is topic par: "${enough[0].label}" (${enough[0].sent} mein se ${enough[0].replied}). Sab se kam: "${enough.at(-1)!.label}" (${enough.at(-1)!.sent} mein se ${enough.at(-1)!.replied})`, url: `${portalUrl}/company/outreach` });
    const touches = stats.filter((x) => x.by === "email");
    if (touches.some((x) => x.by === "email" && x.key !== "1")) r.done.push({ text: `Jawab email ke hisaab se: ${touches.map((x) => `${{ "1": "pehli email", "2": "teesre din wali", "3": "saatve din wali" }[x.key]}: ${x.sent} mein se ${x.replied}`).join(", ")}` });
    const uk = ukCounts(since);
    if (uk.checked) r.done.push({ text: `UK: ${uk.checked} Companies House par check hue, ${leads.filter((l) => l.country === "UK" && recent(l.sentAt)).length} ko email bhej di gayi, ${uk.skipped} registered company nahi, woh UK Manual Review and Send mein aap ke liye` });
    const back = leads.filter((l) => l.hardBounce && recent(l.bouncedAt)).length;
    if (back) r.done.push({ text: `Bounce: ${back} email${back === 1 ? "" : "s"} wapas aayin (address dobara use nahi hoga)` });
    const d = lastDeliverability();
    if (d) {
      const bad = d.list.filter((c) => c.ok === false);
      r.done.push({ text: `Email delivery check (${d.domain}): ${bad.length ? `${bad.length} ${bad.length === 1 ? "problem hai" : "problems hain"} (${bad.map((c) => c.what).join(", ")})` : "SPF, DMARC aur blocklists theek"}` });
    }
  });

  part(r.trouble, "Agents ke masle", () => {
    count(r.trouble, "Agents ke steps fail hue", listRuns(undefined, 1000).filter((x) => x.status === "failed" && recent(x.endedAt)).length);
    const reasons = new Set(openJobs().map((j) => j.reason));
    if (reasons.has("budget") || (dailyLimit() > 0 && spentOn() >= dailyLimit())) r.trouble.push({ text: "Agents ka aaj ka budget khatam ho gaya" });
    if (reasons.has("usage")) r.trouble.push({ text: "Claude plan ki limit khatam hai. Agents har ghante dobara koshish karte hain" });
    if (paused()) r.trouble.push({ text: "Agents pause par hain", url: `${portalUrl}/company` });
  });
  part(r.trouble, "Posts ke masle", () => {
    const bad = db.listPosts().filter((p) => (p.status === "failed" && recent(p.updatedAt)) || (p.fbError && recent(p.postedAt)));
    count(r.trouble, "Posts publish nahi ho sakin", bad.length, names(bad.map((p) => p.title)));
  });
  part(r.trouble, "Emails aur outreach ke masle", () => {
    const failed = db.db.prepare("SELECT DISTINCT text FROM company_events WHERE kind = 'failed' AND task_id IS NULL AND actor != ? AND at > ? AND at <= ? ORDER BY id DESC").all(WHO, since, now.toISOString()) as { text: string }[];
    for (const e of failed.slice(0, 3)) r.trouble.push({ text: short(e.text, 160), url: `${portalUrl}/company` });
    if (failed.length > 3) r.trouble.push({ text: `Aur ${failed.length - 3} masle`, url: `${portalUrl}/company` });
  });
  part(r.done, "Studio ne khud kya theek kiya", () => {
    const list = issues(200).filter((i) => recent(i.updatedAt) || recent(i.at));
    for (const i of list.filter((x) => x.status === "fixed").slice(0, 5)) r.done.push({ text: `Khud theek kiya: ${short(i.title, 120)}`, note: i.summary ? short(i.summary, 160) : undefined });
    for (const i of list.filter((x) => x.status === "rolledBack").slice(0, 3)) r.trouble.push({ text: `Fix se kuch kharab ho gaya, isliye purana version wapis laga diya: ${short(i.title, 120)}` });
    for (const i of list.filter((x) => x.status === "cant").slice(0, 3)) r.trouble.push({ text: `Khud theek nahi kar saka: ${short(i.title, 120)}`, note: i.summary ? short(i.summary, 160) : undefined });
    for (const i of list.filter((x) => x.status === "notice").slice(0, 3)) r.trouble.push({ text: `Aap ka faisla chahiye: ${short(i.title, 120)}` });
  });
  const ask = tasks.filter((t) => t.status === "waiting" && t.ask);
  for (const t of ask.slice(0, 3)) r.trouble.push({ text: `Aapse sawal: ${short(t.title)}`, url: `${portalUrl}/company?task=${t.id}` });
  if (ask.length > 3) r.trouble.push({ text: `Aur ${ask.length - 3} sawal`, url: `${portalUrl}/company` });
  return r;
}

export function renderReport(r: Report): { subject: string; html: string; text: string } {
  const n = r.urgent.length + r.more;
  const more: Line[] = r.more ? [{ text: `aur ${r.more}`, url: `${portalUrl}/approvals` }] : [];
  const parts: [string, Line[], string][] = [
    ["Aapki approval chahiye", [...r.urgent, ...more], "Koi approval baqi nahi."],
    ["Aaj ka kaam", r.done, "Aaj koi naya kaam nahi hua."],
    ["Masle", r.trouble, "Koi masla nahi."],
  ];
  const text = parts.map(([h, list, none]) => `${h}\n${list.length ? list.map((l) => `- ${l.text}${l.note ? ` (${l.note})` : ""}${l.url ? `\n  ${l.url}` : ""}`).join("\n") : none}`).join("\n\n");
  const line = (l: Line) =>
    `<div style="padding:8px 0;border-top:1px solid #e4e4e7">${l.url ? `<a href="${esc(l.url)}" style="color:#5b21b6;font-weight:600">${esc(l.text)}</a>` : esc(l.text)}${l.note ? `<div style="color:#71717a;font-size:14px">${esc(l.note)}</div>` : ""}</div>`;
  const html = `<div style="font:16px/1.45 system-ui,sans-serif;max-width:560px;margin:auto;padding:8px;color:#18181b">${parts.map(([h, list, none]) => `<h2 style="font-size:18px;margin:20px 0 8px">${h}</h2>${list.map(line).join("") || `<p style="margin:0">${none}</p>`}`).join("")}</div>`;
  return { subject: `Studio, ${r.date}: ${n ? `${n} approval baqi` : "koi approval baqi nahi"}`, html, text };
}

let busy = false;
let retryAt = 0;
/** Runs every minute. */
export async function reportTick(now = new Date()) {
  const s = saved();
  if (busy || !s.enabled || workerMode() || !ownerEmail() || now.getTime() < retryAt) return;
  const today = localDate(now, tz());
  const at = (day: string) => atLocal(day, parseHm(s.time, "21:00"), tz()).getTime();
  const day = at(today) <= now.getTime() ? today : s.day ? addDays(today, -1) : undefined;
  if (!day || (s.day && s.day >= day) || now.getTime() - at(day) > LATE_MS) return;
  busy = true;
  try {
    const bad = emailProblem();
    if (bad) throw new Error(bad);
    const since = new Date(Math.max(Date.parse(s.sentAt ?? "") || now.getTime() - 24 * 3600_000, now.getTime() - 48 * 3600_000)).toISOString();
    const m = renderReport(await asOwner(() => gatherReport(since, now)));
    await sendMail([ownerEmail()], m.subject, m.html, m.text);
    save({ day, sentAt: now.toISOString() });
    db.setSetting("companyEmailError", "");
    if (s.failedDay === day) say(undefined, WHO, "The daily email went out after all", "done");
  } catch (e: any) {
    retryAt = now.getTime() + limit("brands.reportRetryMinutes") * 60_000;
    db.setSetting("companyEmailError", `${nowIso().slice(0, 16)}: ${String(e?.message ?? e).slice(0, 300)}`);
    if (s.failedDay !== day) say(undefined, WHO, `Couldn't send today's email, trying again every 15 minutes: ${String(e?.message ?? e).slice(0, 300)}`, "failed");
    save({ failedDay: day });
  } finally {
    busy = false;
  }
}
