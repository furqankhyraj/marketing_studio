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
import { isConnected, youtubeStats } from "./video-channels.ts";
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
interface Snapshot { id?: string; createdAt?: string; date: string; igFollowers?: number; fbFollowers?: number; ytSubscribers?: number }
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
  followers: { ig?: number; igYesterday?: number; ig7d?: number; fb?: number; fbYesterday?: number; fb7d?: number; yt?: number; ytYesterday?: number; yt7d?: number; ytViews?: number };
  postedToday: { title: string; type: string; permalink?: string; fb: boolean; reach?: number; likes?: number; comments?: number; saved?: number; shares?: number; yt?: { url?: string; views: number; likes: number; comments: number } }[];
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
  // YouTube: subscribers and channel views, plus views on the videos posted today
  const posts = db.listPosts({ brandId });
  const postedToday = posts.filter((x) => x.status === "posted" && x.postedAt && Date.parse(x.postedAt) >= dayStart);
  let yt: Awaited<ReturnType<typeof youtubeStats>> | undefined;
  if (isConnected(brandId, "youtube")) {
    try {
      yt = await youtubeStats(brandId, postedToday.map((p) => p.channels?.youtube?.id ?? "").filter(Boolean));
      d.followers.yt = yt.subscribers;
      d.followers.ytViews = yt.views;
    } catch (e: any) {
      warnings.push(`YouTube numbers unavailable: ${e?.message ?? e}`);
    }
  }
  const snap = snapshotOn(brandId, today);
  saveReport(brandId, "snapshot", { ...(snap ?? {}), date: today, igFollowers: d.followers.ig ?? snap?.igFollowers, fbFollowers: d.followers.fb ?? snap?.fbFollowers, ytSubscribers: d.followers.yt ?? snap?.ytSubscribers, createdAt: snap?.createdAt ?? nowIso() });
  const y = snapshotOn(brandId, addDays(today, -1));
  const w = snapshotOn(brandId, addDays(today, -7));
  Object.assign(d.followers, { igYesterday: y?.igFollowers, ig7d: w?.igFollowers, fbYesterday: y?.fbFollowers, fb7d: w?.fbFollowers, ytYesterday: y?.ytSubscribers, yt7d: w?.ytSubscribers });

  // today's posts
  for (const p of postedToday) {
    const row: DigestData["postedToday"][number] = { title: p.title, type: p.type, permalink: p.igPermalink, fb: !!p.fbPostId };
    const ytId = p.channels?.youtube?.id;
    if (ytId && yt?.videos[ytId]) row.yt = { url: p.channels?.youtube?.url, ...yt.videos[ytId] };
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

// Email-safe visual layout: tables and inline styles only (Gmail, Outlook and phone mail all render them), no images or
// scripts, small enough that Gmail never clips it (over ~100 KB).
const C = { ink: "#111827", muted: "#6b7280", line: "#e5e7eb", soft: "#f9fafb", good: "#15803d", goodBg: "#dcfce7", warn: "#b45309", warnBg: "#fef3c7", bad: "#b91c1c", badBg: "#fee2e2", brand: "#4f46e5" };
const FONT = "-apple-system,Segoe UI,Roboto,Arial,sans-serif";
function trend(now?: number, then?: number): string {
  if (now === undefined || then === undefined) return `<span style="color:${C.muted}">n/a</span>`;
  const d = now - then;
  if (d === 0) return `<span style="color:${C.muted}">0</span>`;
  return `<span style="color:${d > 0 ? C.good : C.bad};font-weight:600">${d > 0 ? "&#9650; +" : "&#9660; "}${d}</span>`;
}
const fmt = (n?: number) => (n === undefined ? "n/a" : n.toLocaleString("en-US"));
function pill(ok: boolean, label: string): string {
  return `<span style="display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600;background:${ok ? C.goodBg : C.warnBg};color:${ok ? C.good : C.warn}">${esc(label)}</span>`;
}
function tile(label: string, value: string, sub: string): string {
  return `<td style="padding:6px" width="25%" valign="top"><div style="border:1px solid ${C.line};border-radius:10px;padding:10px 12px;background:#fff"><div style="font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:${C.muted}">${label}</div><div style="font-size:22px;font-weight:700;color:${C.ink};margin:2px 0">${value}</div><div style="font-size:12px">${sub}</div></div></td>`;
}

/** One brand's block: status, number tiles, what's missing, today's posts, the next 7 days. */
export function brandBlockHtml(d: DigestData, baseUrl = SERVER_URL): string {
  const f = d.followers;
  const waiting = d.approvals.reduce((n, a) => n + a.count, 0);
  const th = (x: string) => `<th align="left" style="padding:6px 8px;font-size:12px;color:${C.muted};border-bottom:1px solid ${C.line}">${x}</th>`;
  const td = (x: unknown, al = "left") => `<td align="${al}" style="padding:6px 8px;font-size:13px;border-bottom:1px solid ${C.line}">${x}</td>`;
  const h2 = (x: string) => `<div style="font-size:13px;font-weight:700;color:${C.ink};margin:18px 0 6px">${x}</div>`;
  const tiles = [
    tile("Instagram followers", fmt(f.ig), `${trend(f.ig, f.igYesterday)} today &middot; ${trend(f.ig, f.ig7d)} 7 days`),
    f.fb !== undefined || f.fbYesterday !== undefined ? tile("Facebook followers", fmt(f.fb), `${trend(f.fb, f.fbYesterday)} today &middot; ${trend(f.fb, f.fb7d)} 7 days`) : "",
    f.yt !== undefined || f.ytYesterday !== undefined ? tile("YouTube subscribers", fmt(f.yt), `${trend(f.yt, f.ytYesterday)} today &middot; ${fmt(f.ytViews)} views total`) : "",
    tile("Today", `${d.postedToday.length} posted`, waiting ? `<a href="${esc(baseUrl)}/approve" style="color:${C.warn};font-weight:600">${waiting} waiting for your yes</a>` : `<span style="color:${C.good}">nothing waiting</span>`),
  ].filter(Boolean);
  const missing = d.missing.length
    ? `<div style="background:${C.badBg};border-radius:10px;padding:10px 14px;margin-top:10px"><div style="font-weight:700;color:${C.bad};font-size:13px;margin-bottom:4px">What's missing (${d.missing.length})</div><ul style="margin:0;padding-left:18px;font-size:13px;color:${C.ink}">${d.missing.map((m) => `<li style="margin:2px 0">${esc(m)}</li>`).join("")}</ul></div>`
    : `<div style="background:${C.goodBg};border-radius:10px;padding:10px 14px;margin-top:10px;font-size:13px;color:${C.good};font-weight:600">Nothing missing: running on its own.</div>`;
  const posted = d.postedToday.length
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>${th("Post")}${th("IG reach")}${th("Likes")}${th("Comments")}${th("Saves")}${th("YouTube views")}${th("FB")}</tr>${d.postedToday
        .map((p) => `<tr>${td(`${p.permalink ? `<a href="${esc(p.permalink)}" style="color:${C.brand}">${esc(p.title)}</a>` : esc(p.title)} <span style="color:${C.muted};font-size:11px">${esc(p.type)}</span>`)}${td(fmt(p.reach), "right")}${td(fmt(p.likes), "right")}${td(fmt(p.comments), "right")}${td(fmt(p.saved), "right")}${td(p.yt ? (p.yt.url ? `<a href="${esc(p.yt.url)}" style="color:${C.brand}">${fmt(p.yt.views)}</a>` : fmt(p.yt.views)) : "&ndash;", "right")}${td(p.fb ? "yes" : "&ndash;", "center")}</tr>`)
        .join("")}</table>`
    : `<div style="font-size:13px;color:${C.muted}">Nothing published today.</div>`;
  const day = (p: DigestData["plan"][number]) => {
    const need = p.items.filter((i) => /needs approval|no draft yet/.test(i)).length;
    const ok = p.items.length - need;
    const [bg, fg] = !p.items.length ? [C.badBg, C.bad] : need ? [C.warnBg, C.warn] : [C.goodBg, C.good];
    const wd = new Date(`${p.date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
    return `<td align="center" style="padding:3px" width="14%"><div style="background:${bg};color:${fg};border-radius:8px;padding:6px 2px"><div style="font-size:11px">${wd} ${p.date.slice(8)}</div><div style="font-size:16px;font-weight:700">${p.items.length}</div><div style="font-size:10px">${p.items.length ? `${ok} ready${need ? `, ${need} to do` : ""}` : "empty"}</div></div></td>`;
  };
  const planList = d.plan.filter((p) => p.items.length).map((p) => `<div style="font-size:12px;color:${C.muted};margin:2px 0"><b style="color:${C.ink}">${esc(p.date.slice(5))}</b> ${p.items.map(esc).join(" &middot; ")}</div>`).join("");
  return [
    `<div style="border:1px solid ${C.line};border-radius:14px;padding:16px;margin:16px 0;background:${C.soft}">`,
    `<table width="100%" cellpadding="0" cellspacing="0"><tr><td style="font-size:18px;font-weight:700;color:${C.ink}">${esc(d.brand)}</td><td align="right">${pill(!d.missing.length, d.missing.length ? `${d.missing.length} to fix` : "On track")}</td></tr></table>`,
    `<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px"><tr>${tiles.join("")}</tr></table>`,
    missing,
    h2("Posted today"),
    posted,
    `<div style="font-size:12px;color:${C.muted};margin-top:6px">Engagement today: ${d.engagement.comments} comments &middot; ${d.engagement.thanks} thank-you replies &middot; ${d.engagement.autoAnswers ?? 0} automatic answers &middot; <b style="color:${d.engagement.queue ? C.warn : C.muted}">${d.engagement.queue} waiting for your reply</b></div>`,
    h2("Next 7 days"),
    `<table width="100%" cellpadding="0" cellspacing="0"><tr>${d.plan.map(day).join("")}</tr></table>`,
    planList,
    d.approvals.length ? h2("Waiting for your approval") + `<div style="font-size:13px">${d.approvals.map((a) => `${esc(a.label)}: <b>${a.count}</b>`).join(" &middot; ")} &nbsp;<a href="${esc(baseUrl)}/approve" style="color:${C.brand};font-weight:600">Open Approve &rarr;</a></div>` : "",
    d.occasions.length ? h2("Occasions (next 14 days)") + `<div style="font-size:12px">${d.occasions.map((o) => `${esc(o.date)} (${esc(o.hijri)}): ${esc(o.title)}${o.running ? " (running)" : ""}`).join("<br>")}</div>` : "",
    d.pool ? `<div style="font-size:12px;color:${C.muted};margin-top:8px">Daily feed pool: ${d.pool.left} of ${d.pool.total} left</div>` : "",
    d.warnings.length ? `<div style="font-size:11px;color:${C.muted};margin-top:10px">${d.warnings.map(esc).join("<br>")}</div>` : "",
    `</div>`,
  ].join("");
}

const shell = (title: string, sub: string, body: string) =>
  `<div style="font-family:${FONT};color:${C.ink};max-width:720px;margin:0 auto;line-height:1.45;padding:8px"><div style="font-size:20px;font-weight:700">${title}</div><div style="color:${C.muted};font-size:13px">${sub}</div>${body}<p style="color:#9ca3af;font-size:11px;margin-top:24px">Sent by Studio. Change the time or turn it off in Studio &rarr; Autopilot &rarr; Daily email.</p></div>`;

function digestText(d: DigestData, baseUrl = SERVER_URL): string {
  const f = d.followers;
  return [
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
}

export function renderDigest(d: DigestData, baseUrl = SERVER_URL): { subject: string; html: string; text: string } {
  const f = d.followers;
  return {
    subject: `${d.brand} growth & plan: ${d.date}`,
    html: shell(`${esc(d.brand)}: growth &amp; plan`, esc(d.date), brandBlockHtml(d, baseUrl)),
    text: [digestText(d, baseUrl), f.yt !== undefined ? `YouTube subscribers: ${f.yt} (${delta(f.yt, f.ytYesterday)} vs yesterday)` : ""].filter(Boolean).join("\n"),
  };
}

/** All brands that send to the same inbox at the same time, in one email: a summary table first, then each brand. */
export function renderCombined(list: DigestData[], baseUrl = SERVER_URL): { subject: string; html: string; text: string } {
  const date = list[0]?.date ?? "";
  const toFix = list.reduce((n, d) => n + d.missing.length, 0);
  const th = (x: string, al = "left") => `<th align="${al}" style="padding:6px 8px;font-size:11px;text-transform:uppercase;color:${C.muted};border-bottom:1px solid ${C.line}">${x}</th>`;
  const td = (x: unknown, al = "left") => `<td align="${al}" style="padding:8px;font-size:13px;border-bottom:1px solid ${C.line}">${x}</td>`;
  const summary = `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:14px;border:1px solid ${C.line};border-radius:10px"><tr>${th("Brand")}${th("Status")}${th("Instagram", "right")}${th("Facebook", "right")}${th("YouTube", "right")}${th("Posted", "right")}${th("Waiting", "right")}</tr>${list
    .map((d) => {
      const f = d.followers;
      const cell = (now?: number, then?: number) => (now === undefined ? "&ndash;" : `${fmt(now)} <span style="font-size:11px">${trend(now, then)}</span>`);
      const waiting = d.approvals.reduce((n, a) => n + a.count, 0);
      return `<tr>${td(`<b>${esc(d.brand)}</b>`)}${td(pill(!d.missing.length, d.missing.length ? `${d.missing.length} to fix` : "On track"))}${td(cell(f.ig, f.igYesterday), "right")}${td(cell(f.fb, f.fbYesterday), "right")}${td(cell(f.yt, f.ytYesterday), "right")}${td(d.postedToday.length, "right")}${td(waiting ? `<b style="color:${C.warn}">${waiting}</b>` : "0", "right")}</tr>`;
    })
    .join("")}</table>`;
  return {
    subject: `Studio daily report: ${list.length} brands, ${toFix ? `${toFix} things to fix` : "all on track"} (${date})`,
    html: shell("Studio daily report", `${esc(date)} &middot; ${list.map((d) => esc(d.brand)).join(", ")}`, summary + list.map((d) => brandBlockHtml(d, baseUrl)).join("")),
    text: list.map((d) => digestText(d, baseUrl)).join("\n\n----------\n\n"),
  };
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

/** Gather every brand (each as its owner) and render them as one email. */
export async function gatherCombined(brandIds: string[], now = new Date()): Promise<DigestData[]> {
  const out: DigestData[] = [];
  for (const id of brandIds) out.push(await asBrandOwner(id, () => gatherDigest(id, now)));
  return out;
}

/** One email for several brands that share an inbox; each brand's lastSentAt / lastError is updated. */
export async function sendCombined(brandIds: string[], now = new Date()): Promise<{ id: string; to: string[] }> {
  const brands = brandIds.map((id) => db.getBrand(id)).filter((b): b is Brand => !!b);
  const to = [...new Set(brands.flatMap((b) => dailyEmailOf(b).to))];
  if (!to.length) throw httpErr(400, "Add the recipient address first");
  const mark = (patch: Partial<DailyEmailSettings>) => {
    for (const b of brands) db.updateBrand(b.id, (x) => void ((x as Brand & { dailyEmail?: DailyEmailSettings }).dailyEmail = { ...dailyEmailOf(x), ...patch }));
  };
  try {
    const m = renderCombined(await gatherCombined(brands.map((b) => b.id), now));
    const id = await sendMail(to, m.subject, m.html, m.text);
    mark({ lastSentAt: nowIso(), lastError: undefined });
    return { id, to };
  } catch (e: any) {
    mark({ lastAttemptAt: nowIso(), lastError: String(e?.message ?? e) });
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
    // brands due now that send to the same inbox go out as one email
    const groups = new Map<string, Brand[]>();
    for (const b of db.listBrands()) {
      const s = dailyEmailOf(b);
      if (!digestDue(s, now)) continue;
      const key = [...s.to].map((x) => x.toLowerCase()).sort().join(",");
      groups.set(key, [...(groups.get(key) ?? []), b]);
    }
    for (const list of groups.values()) {
      if (list.length === 1) {
        const b = list[0];
        await asBrandOwner(b.id, () => sendDigest(b.id, now)).catch((e) => console.warn(`[daily-email] ${b.id}: ${e?.message ?? e}`));
      } else await sendCombined(list.map((b) => b.id), now).catch((e) => console.warn(`[daily-email] combined: ${e?.message ?? e}`));
    }
  } finally {
    busy = false;
  }
}

void ({} as Post);
