// Daily "growth & plan" email per brand (no AI): followers today vs yesterday vs 7 days ago, today's posts with their
// numbers, engagement handled, approvals waiting, the next 7 days of scheduled posts, upcoming Islamic occasions (from a
// daily-card API, Hijri dates via the app's own tabular method), the daily feed's remaining pool, and failures or
// warnings. Plain HTML, no images, no tracking pixels.
//
// Sending (server environment variables; nothing is stored in the database):
//   SMTP_HOST, SMTP_PORT (default 465), SMTP_USER, SMTP_PASS, MAIL_FROM   → SMTP (e.g. a Gmail app password)
//   RESEND_API_KEY, MAIL_FROM                                           → Resend (MAIL_FROM must be on a domain verified there)
// If neither is set, the email can still be previewed but not sent.
import nodemailer from "nodemailer";
import type { Brand, Post } from "../../shared/types.ts";
import { HOSTED, SERVER_URL, nowIso } from "./config.ts";
import * as db from "./db.ts";
import { brandGraph } from "./instagram.ts";
import { facebookPageOf } from "./fbpage.ts";
import { addDays, atLocal, localDate, parseHm } from "./dailyjobs-core.ts";
import { dailyStatus, feedOf, seriesNeedsApproval, seriesOf } from "./dailyjobs.ts";
import { commentQueue, quizApproved, thanksApproved, thanksOf } from "./engage.ts";
import { HIJRI_MONTHS_EN, hijriOf, upcomingOccasions, type Occasion } from "./hijri.ts";
import { listReports, pageTotals, saveReport } from "./trends.ts";
import { asBrandOwner } from "./core/user-settings.ts";
import { missingChecks } from "./digest-missing.ts";
import { isConnected } from "./video-channels.ts";
import { labOf } from "./formats.ts";
import { autopilotOf } from "./autopilot.ts";
import { workerOnline } from "./render.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

export interface DailyEmailSettings {
  enabled: boolean;
  to: string[];
  time: string; // HH:MM local
  timezone?: string;
  occasionsUrl?: string; // https URL with {date}, returning { hijriOffsetDays, occasions[] }
  lastSentAt?: string;
  lastAttemptAt?: string;
  lastError?: string;
}

export function dailyEmailOf(b: Brand): DailyEmailSettings {
  const e = (b as Brand & { dailyEmail?: Partial<DailyEmailSettings> }).dailyEmail;
  return {
    enabled: !!e?.enabled,
    to: e?.to ?? [],
    time: e?.time && /^\d{1,2}:\d{2}$/.test(e.time) ? e.time : "21:00",
    timezone: e?.timezone || db.timezone(),
    occasionsUrl: e?.occasionsUrl,
    lastSentAt: e?.lastSentAt,
    lastAttemptAt: e?.lastAttemptAt,
    lastError: e?.lastError,
  };
}
const EMAIL = /^[^\s@<>,"]+@[^\s@<>,"]+\.[^\s@<>,"]+$/;
export function setDailyEmail(brandId: string, body: any): Brand {
  if (Array.isArray(body?.to) && body.to.some((x: unknown) => !EMAIL.test(String(x).trim()))) throw httpErr(400, "to: give valid email addresses");
  if (body?.time !== undefined && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(body.time))) throw httpErr(400, "time must be HH:MM");
  if (body?.occasionsUrl && !(/^https:\/\//.test(body.occasionsUrl) && String(body.occasionsUrl).includes("{date}"))) throw httpErr(400, "occasionsUrl must be https and contain {date}");
  const b = db.updateBrand(brandId, (x) => {
    const e = dailyEmailOf(x);
    if (typeof body?.enabled === "boolean") e.enabled = body.enabled;
    if (Array.isArray(body?.to)) e.to = body.to.map((s: unknown) => String(s).trim()).slice(0, 5);
    if (body?.time) e.time = String(body.time);
    if (typeof body?.timezone === "string" && body.timezone) e.timezone = body.timezone;
    if (body?.occasionsUrl !== undefined) e.occasionsUrl = body.occasionsUrl || undefined;
    (x as Brand & { dailyEmail?: DailyEmailSettings }).dailyEmail = e;
  });
  if (!b) throw httpErr(404, "Brand not found");
  return b;
}

/** Which provider the server's environment configures (never the secrets themselves). */
export function mailProvider(): { kind: "smtp" | "resend" | "none"; from?: string; missing: string[] } {
  const from = process.env.MAIL_FROM;
  if (process.env.RESEND_API_KEY) return { kind: "resend", from, missing: from ? [] : ["MAIL_FROM"] };
  if (process.env.SMTP_HOST) return { kind: "smtp", from, missing: ["SMTP_USER", "SMTP_PASS", "MAIL_FROM"].filter((k) => !process.env[k]) };
  return { kind: "none", missing: ["SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM (or RESEND_API_KEY + MAIL_FROM)"] };
}

export async function sendMail(to: string[], subject: string, html: string, text: string): Promise<string> {
  const p = mailProvider();
  if (p.kind === "none" || p.missing.length) throw httpErr(400, `Email isn't set up on the server: add ${p.missing.join(", ")} to its environment`);
  if (p.kind === "resend") {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: p.from, to, subject, html, text }),
      signal: AbortSignal.timeout(30_000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) throw httpErr(502, `Resend: ${j?.message ?? `HTTP ${res.status}`}`);
    return String(j?.id ?? "sent");
  }
  const port = Number(process.env.SMTP_PORT) || 465;
  const t = nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
  const info = await t.sendMail({ from: p.from, to: to.join(", "), subject, html, text });
  return String(info.messageId ?? "sent");
}

// ---------- gathering ----------
interface Snapshot { id?: string; createdAt?: string; date: string; igFollowers?: number; fbFollowers?: number }
const snapshotOn = (brandId: string, date: string) => listReports<Snapshot>(brandId, "snapshot", 60).find((s) => s.date === date);

async function gjson(url: string): Promise<any> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || j?.error) throw new Error(j?.error?.message ?? `HTTP ${res.status}`);
  return j;
}
const q = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();

export interface DigestData {
  brand: string;
  date: string;
  followers: { ig?: number; igYesterday?: number; ig7d?: number; fb?: number; fbYesterday?: number; fb7d?: number };
  postedToday: { title: string; type: string; permalink?: string; fb: boolean; reach?: number; likes?: number; comments?: number; saved?: number; shares?: number }[];
  engagement: { comments: number; thanks: number; quizDms: number; queue: number; autoAnswers?: number; autoDrafts?: number };
  approvals: { label: string; count: number }[];
  plan: { date: string; items: string[] }[];
  occasions: { date: string; hijri: string; title: string; running: boolean }[];
  pool?: { total: number; used: number; left: number };
  missing: string[];
  warnings: string[];
}

export async function gatherDigest(brandId: string, now = new Date()): Promise<DigestData> {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const s = dailyEmailOf(b);
  const tz = s.timezone!;
  const today = localDate(now, tz);
  const dayStart = atLocal(today, { h: 0, mi: 0 }, tz).getTime();
  const warnings: string[] = [];
  const d: DigestData = { brand: b.name, date: today, followers: {}, postedToday: [], engagement: { comments: 0, thanks: 0, quizDms: 0, queue: 0 }, approvals: [], plan: [], occasions: [], missing: [], warnings };

  // followers (+ today's snapshot for future comparisons)
  const g = brandGraph(brandId);
  if (g) {
    try {
      d.followers.ig = (await gjson(`${g.base}/${g.igUserId}?${q({ fields: "followers_count", ...g.query })}`)).followers_count;
    } catch (e: any) {
      warnings.push(`Instagram followers unavailable: ${e?.message ?? e}`);
    }
  } else warnings.push("Instagram is not connected");
  const page = facebookPageOf(b);
  if (page.pageId) {
    try {
      d.followers.fb = (await pageTotals(brandId, page.pageId, Math.floor(dayStart / 1000), Math.floor(now.getTime() / 1000))).followers;
    } catch (e: any) {
      warnings.push(`Facebook Page numbers unavailable: ${e?.message ?? e}`);
    }
  }
  const snap = snapshotOn(brandId, today);
  saveReport(brandId, "snapshot", { ...(snap ?? {}), date: today, igFollowers: d.followers.ig ?? snap?.igFollowers, fbFollowers: d.followers.fb ?? snap?.fbFollowers, createdAt: snap?.createdAt ?? nowIso() });
  const y = snapshotOn(brandId, addDays(today, -1));
  const w = snapshotOn(brandId, addDays(today, -7));
  Object.assign(d.followers, { igYesterday: y?.igFollowers, ig7d: w?.igFollowers, fbYesterday: y?.fbFollowers, fb7d: w?.fbFollowers });

  // today's posts
  const posts = db.listPosts({ brandId });
  for (const p of posts.filter((x) => x.status === "posted" && x.postedAt && Date.parse(x.postedAt) >= dayStart)) {
    const row: DigestData["postedToday"][number] = { title: p.title, type: p.type, permalink: p.igPermalink, fb: !!p.fbPostId };
    if (g && p.igMediaId) {
      try {
        const r = await gjson(`${g.base}/${p.igMediaId}/insights?${q({ metric: "reach,likes,comments,saved,shares", ...g.query })}`);
        for (const m of r?.data ?? []) (row as any)[m.name] = Number(m.values?.[0]?.value ?? 0);
      } catch {
        /* insights can lag; keep the row */
      }
    }
    d.postedToday.push(row);
  }

  // engagement today
  const logs = db.listComments(brandId).filter((c) => Date.parse(c.createdAt) >= dayStart);
  d.engagement = { comments: logs.length, thanks: logs.filter((c) => c.kind === "thanks" && c.replied).length, quizDms: logs.filter((c) => c.kind?.startsWith("quiz") && c.dmSent).length, queue: commentQueue(brandId).length, autoAnswers: logs.filter((c) => c.answer?.decision === "answer" && c.answer.mode === "live" && !c.answer.deletedAt).length, autoDrafts: logs.filter((c) => c.answer?.decision === "answer" && c.answer.mode === "shadow").length };

  // approvals waiting
  const ready = posts.filter((p) => p.status === "ready");
  const appr: DigestData["approvals"] = [
    { label: "Daily feed drafts", count: ready.filter((p) => p.daily?.kind === "feed").length },
    { label: "Reels", count: ready.filter((p) => p.type === "reel" && !p.daily).length },
    { label: "Other posts", count: ready.filter((p) => p.type !== "reel" && !p.daily).length },
    { label: "Quizzes", count: posts.filter((p) => p.quiz && !quizApproved(p.quiz)).length },
  ];
  if (seriesOf(b).series.length && seriesNeedsApproval(seriesOf(b))) appr.push({ label: "Weekday series (changed or new)", count: 1 });
  const th = thanksOf(b);
  if (th.replies.length && !thanksApproved(th)) appr.push({ label: "Thank-you replies", count: 1 });
  d.approvals = appr.filter((a) => a.count > 0);

  // plan: next 7 days
  const st = dailyStatus(brandId, now);
  for (let i = 0; i < 7; i++) {
    const date = addDays(today, i);
    const items = posts
      .filter((p) => p.scheduledAt && ["approved", "ready", "rendering"].includes(p.status) && localDate(new Date(p.scheduledAt), tz) === date)
      .sort((a, c) => a.scheduledAt!.localeCompare(c.scheduledAt!))
      .map((p) => `${new Date(p.scheduledAt!).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" })} ${p.title}${p.status === "approved" ? "" : " (needs approval)"}`);
    const up = st.series.upcoming.find((u) => u.date === date);
    if (up?.hasItem && !up.postId) items.push(`Weekday series ${up.seriesId}: made the day before, posted after Fajr`);
    if (feedOf(b).enabled && !posts.some((p) => p.daily?.kind === "feed" && p.daily.date === date)) items.push(`Daily feed slot ${feedOf(b).slot}: no draft yet`);
    d.plan.push({ date, items });
  }

  // occasions (the app's calendar + offset)
  if (s.occasionsUrl) {
    try {
      const card = await gjson(s.occasionsUrl.replace("{date}", today));
      const off = Number(card?.hijriOffsetDays) || 0;
      const occ = (Array.isArray(card?.occasions) ? card.occasions : []) as Occasion[];
      d.occasions = upcomingOccasions(today, 14, occ, off).map((o) => ({ date: o.date, hijri: `${o.hijri.day} ${HIJRI_MONTHS_EN[o.hijri.month - 1]} ${o.hijri.year}`, title: o.occasion.titleEn ?? o.occasion.titleUr ?? "", running: o.dayOf > 1 }));
      const h = hijriOf(today, off);
      warnings.push(`(Today is ${h.day} ${HIJRI_MONTHS_EN[h.month - 1]} ${h.year}, tabular calendar${off ? `, offset ${off}` : ""}.)`);
    } catch (e: any) {
      warnings.push(`Occasions unavailable: ${e?.message ?? e}`);
    }
  }

  // daily feed pool
  const f = feedOf(b);
  if (f.enabled && f.sourceUrl) {
    try {
      const src = await gjson(f.sourceUrl);
      const list = Array.isArray(src) ? src : (f.listKey ? src[f.listKey] : Object.values(src).find(Array.isArray)) ?? [];
      d.pool = { total: list.length, used: f.usedIds!.length, left: Math.max(0, list.length - f.usedIds!.length) };
    } catch (e: any) {
      warnings.push(`Daily feed source unavailable: ${e?.message ?? e}`);
    }
  }

  // failures and warnings
  const c = db.getIgCreds(brandId);
  if (c?.expires && Date.parse(c.expires) - now.getTime() < 10 * 86400_000) warnings.push(`The Instagram token expires ${c.expires.slice(0, 10)}`);
  for (const p of posts.filter((x) => x.status === "failed" && Date.parse(x.updatedAt) > now.getTime() - 86400_000)) warnings.push(`Failed: ${p.title}: ${p.error ?? ""}`);
  for (const p of posts.filter((x) => x.fbError && Date.parse(x.updatedAt) > now.getTime() - 86400_000)) warnings.push(`Facebook copy: ${p.title}: ${p.fbError}`);
  if (f.lastError) warnings.push(`Daily feed: ${f.lastError}`);
  if (seriesOf(b).lastError) warnings.push(`Weekday series: ${seriesOf(b).lastError}`);
  if (f.exhaustedAt) warnings.push("Daily feed: every item has been used");

  // what stops the brand from running on its own
  const ap = autopilotOf(b);
  const lab = labOf(b);
  d.missing = missingChecks({
    now,
    posts,
    automations: db.listAutomations(brandId),
    channels: { instagram: !!g, facebook: !!page.pageId, youtube: isConnected(brandId, "youtube"), tiktok: isConnected(brandId, "tiktok") },
    autopilot: { enabled: ap.enabled, reelsPerWeek: ap.enabled ? ap.postsPerWeek.reel : 0 },
    formatLab: { enabled: lab.enabled, lastRunAt: lab.lastRunAt },
    ...(HOSTED ? { workerOnline: workerOnline() } : {}),
  });
  return d;
}

// ---------- rendering ----------
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const delta = (now?: number, then?: number) => (now === undefined || then === undefined ? "n/a" : `${now - then >= 0 ? "+" : ""}${now - then}`);

export function renderDigest(d: DigestData, baseUrl = SERVER_URL): { subject: string; html: string; text: string } {
  const subject = `${d.brand} growth & plan: ${d.date}`;
  const row = (cells: unknown[]) => `<tr>${cells.map((c) => `<td style="padding:4px 8px;border-bottom:1px solid #eee">${c}</td>`).join("")}</tr>`;
  const sec = (title: string, body: string) => `<h2 style="font-size:16px;margin:24px 0 8px">${esc(title)}</h2>${body}`;
  const f = d.followers;
  const html = [
    `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#111;max-width:640px;margin:0 auto;line-height:1.45">`,
    `<h1 style="font-size:20px;margin:0 0 4px">${esc(d.brand)}: growth &amp; plan</h1><div style="color:#666">${esc(d.date)}</div>`,
    d.missing.length ? sec("What's missing", `<ul>${d.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>`) : sec("What's missing", "<p>Nothing: the brand is running on its own.</p>"),
    sec("Growth", `<table style="border-collapse:collapse">${row(["", "Today", "vs yesterday", "vs 7 days"])}${row(["Instagram followers", f.ig ?? "n/a", delta(f.ig, f.igYesterday), delta(f.ig, f.ig7d)])}${f.fb !== undefined || f.fbYesterday !== undefined ? row(["Facebook Page followers", f.fb ?? "n/a", delta(f.fb, f.fbYesterday), delta(f.fb, f.fb7d)]) : ""}</table>`),
    sec(
      "Posted today",
      d.postedToday.length
        ? `<table style="border-collapse:collapse">${row(["Post", "Reach", "Likes", "Comments", "Saves", "Shares", "Facebook"])}${d.postedToday.map((p) => row([p.permalink ? `<a href="${esc(p.permalink)}">${esc(p.title)}</a>` : esc(p.title), p.reach ?? "–", p.likes ?? "–", p.comments ?? "–", p.saved ?? "–", p.shares ?? "–", p.fb ? "yes" : "no"])).join("")}</table>`
        : "<p>Nothing published today.</p>",
    ),
    sec("Engagement today", `<p>${d.engagement.comments} comments · ${d.engagement.thanks} thank-you replies · ${d.engagement.quizDms} quiz DMs · ${d.engagement.autoAnswers ?? 0} automatic answers${d.engagement.autoDrafts ? ` (+${d.engagement.autoDrafts} shadow drafts)` : ""} · <b>${d.engagement.queue}</b> waiting for your reply</p>`),
    sec("Waiting for your approval", d.approvals.length ? `<ul>${d.approvals.map((a) => `<li>${esc(a.label)}: ${a.count}</li>`).join("")}</ul><p><a href="${esc(baseUrl)}/approve">Open Approve</a></p>` : "<p>Nothing waiting.</p>"),
    sec("Next 7 days", d.plan.map((p) => `<p style="margin:4px 0"><b>${esc(p.date)}</b>: ${p.items.length ? p.items.map(esc).join(" · ") : "nothing scheduled"}</p>`).join("")),
    d.occasions.length ? sec("Occasions (next 14 days)", `<ul>${d.occasions.map((o) => `<li>${esc(o.date)} (${esc(o.hijri)}): ${esc(o.title)}${o.running ? " (running)" : ""}</li>`).join("")}</ul>`) : "",
    d.pool ? sec("Daily feed pool", `<p>${d.pool.left} of ${d.pool.total} left (${d.pool.used} used)</p>`) : "",
    d.warnings.length ? sec("Warnings", `<ul>${d.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>`) : "",
    `<p style="color:#999;font-size:12px;margin-top:32px">Sent by Social MCP Studio. Turn it off in Studio → Autopilot.</p></div>`,
  ].join("");
  const text = [
    `${d.brand}: growth & plan, ${d.date}`,
    `What's missing: ${d.missing.length ? "" : "nothing"}`,
    ...d.missing.map((m) => `- ${m}`),
    `Instagram followers: ${f.ig ?? "n/a"} (${delta(f.ig, f.igYesterday)} vs yesterday, ${delta(f.ig, f.ig7d)} vs 7 days)`,
    f.fb !== undefined ? `Facebook Page followers: ${f.fb} (${delta(f.fb, f.fbYesterday)} / ${delta(f.fb, f.fb7d)})` : "",
    `Posted today: ${d.postedToday.length ? d.postedToday.map((p) => `${p.title} (reach ${p.reach ?? "–"}, likes ${p.likes ?? "–"}, comments ${p.comments ?? "–"})${p.permalink ? ` ${p.permalink}` : ""}`).join("; ") : "nothing"}`,
    `Engagement: ${d.engagement.comments} comments, ${d.engagement.thanks} thank-you replies, ${d.engagement.quizDms} quiz DMs, ${d.engagement.autoAnswers ?? 0} automatic answers${d.engagement.autoDrafts ? ` (+${d.engagement.autoDrafts} shadow drafts)` : ""}, ${d.engagement.queue} waiting`,
    `Approvals: ${d.approvals.map((a) => `${a.label} ${a.count}`).join(", ") || "none"} ${baseUrl}/approve`,
    ...d.plan.map((p) => `${p.date}: ${p.items.join(" · ") || "nothing scheduled"}`),
    ...d.occasions.map((o) => `${o.date} (${o.hijri}): ${o.title}`),
    d.pool ? `Daily feed pool: ${d.pool.left}/${d.pool.total} left` : "",
    ...d.warnings.map((w) => `! ${w}`),
  ].filter(Boolean).join("\n");
  return { subject, html, text };
}

export async function sendDigest(brandId: string, now = new Date()): Promise<{ id: string; to: string[] }> {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const s = dailyEmailOf(b);
  if (!s.to.length) throw httpErr(400, "Add the recipient address first");
  try {
    const m = renderDigest(await gatherDigest(brandId, now));
    const id = await sendMail(s.to, m.subject, m.html, m.text);
    db.updateBrand(brandId, (x) => void ((x as Brand & { dailyEmail?: DailyEmailSettings }).dailyEmail = { ...dailyEmailOf(x), lastSentAt: nowIso(), lastError: undefined }));
    return { id, to: s.to };
  } catch (e: any) {
    db.updateBrand(brandId, (x) => void ((x as Brand & { dailyEmail?: DailyEmailSettings }).dailyEmail = { ...dailyEmailOf(x), lastAttemptAt: nowIso(), lastError: String(e?.message ?? e) }));
    throw e;
  }
}

export function digestDue(s: DailyEmailSettings, now: Date): boolean {
  if (!s.enabled || !s.to.length) return false;
  const tz = s.timezone!;
  const today = localDate(now, tz);
  const at = atLocal(today, parseHm(s.time, "21:00"), tz).getTime();
  const retryOk = !s.lastAttemptAt || now.getTime() - Date.parse(s.lastAttemptAt) > 3600_000; // a failed send retries hourly, not every tick
  return now.getTime() >= at && (!s.lastSentAt || Date.parse(s.lastSentAt) < at) && retryOk;
}

let busy = false;
export async function digestTick(now = new Date()) {
  if (busy) return;
  busy = true;
  try {
    for (const b of db.listBrands()) {
      if (!digestDue(dailyEmailOf(b), now)) continue;
      await asBrandOwner(b.id, () => sendDigest(b.id, now)).catch((e) => console.warn(`[daily-email] ${b.id}: ${e?.message ?? e}`));
    }
  } finally {
    busy = false;
  }
}

void ({} as Post);
