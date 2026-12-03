// LinkedIn posts for a brand's owner (a personal profile), drafted and published by the server so they work with every
// other machine switched off.
//  - Every day at the set time, one draft: topics alternate by day, facts come from public feeds and the owner's notes
//    (linkedin-core.ts checks every quote and figure), and the server draws the image (linkedin-image.ts).
//  - Approval: the owner gets an email with the full text and image and approves, edits or skips in the dashboard.
//    Approving covers exactly that text, alt text and image (contentHash); any edit clears it. API and MCP tokens can
//    draft and edit but never approve.
//  - A post whose outcome is unknown (connection lost while posting) is never sent again on its own.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import sharp from "sharp";
import * as cheerio from "cheerio";
import type { Express, Request } from "express";
import type { Brand, LinkedInCard, LinkedInDraft, LinkedInNote, LinkedInSettings, LinkedInTopic } from "../../shared/types.ts";
import { fileUrlFor, HOSTED, localPathForUrl, nowIso, SERVER_URL, UPLOADS_DIR, WEB_URL } from "./config.ts";
import * as db from "./db.ts";
import { workerMode } from "./cloud-config.ts";
import { htmlToText } from "./answer-core.ts";
import { lintCopy } from "./copy.ts";
import { atLocal, localDate, parseHm } from "./dailyjobs-core.ts";
import { dashboardOnly } from "./engage.ts";
import { dailyEmailOf, mailProvider, sendMail } from "./digest-email.ts";
import { fetchPublicText } from "./fetch-asset.ts";
import { askJson, llmAvailable } from "./llm.ts";
import { authorizeUrl, exchangeCode, LinkedInError, publishImagePost, redirectUri, SCOPES } from "./linkedin-api.ts";
import { buildPostPrompt, checkPost, cleanCard, cleanSettings, contentHash, defaultSettings, MAX_TEXT, parseFeed, pickItems, POST_SYSTEM, STARTER_TOPICS, topicFor, type SourceText, type WrittenPost } from "./linkedin-core.ts";
import { renderCard } from "./linkedin-image.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const DAY = 86400_000;

/** Swappable in tests. */
export const deps = {
  ask: (system: string, user: string) => askJson(system, user, 16_000),
  available: () => llmAvailable(),
  read: (url: string) => fetchPublicText(url),
  mail: (to: string[], subject: string, html: string, text: string) => sendMail(to, subject, html, text),
  mailReady: () => mailProvider().kind !== "none" && !mailProvider().missing.length,
};

db.db.exec(`
CREATE TABLE IF NOT EXISTS linkedin_settings (brand_id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS linkedin_accounts (brand_id TEXT PRIMARY KEY, token TEXT NOT NULL, expires_at TEXT NOT NULL, member_id TEXT NOT NULL, name TEXT, warned TEXT);
CREATE TABLE IF NOT EXISTS linkedin_states (state TEXT PRIMARY KEY, brand_id TEXT NOT NULL, user_id TEXT, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS linkedin_notes (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, data TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS linkedin_drafts (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS linkedin_runs (brand_id TEXT NOT NULL, date TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_at INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, error TEXT, PRIMARY KEY (brand_id, date));
`);

// ---------- store ----------
const brandOr404 = (id: string): Brand => {
  const b = db.getBrand(id);
  if (!b) throw httpErr(404, "Brand not found");
  return b;
};
export function settingsOf(brandId: string): LinkedInSettings {
  const r = db.db.prepare("SELECT data FROM linkedin_settings WHERE brand_id = ?").get(brandId) as { data: string } | undefined;
  return { ...defaultSettings(db.getSettings().timezone || "UTC"), ...(r ? JSON.parse(r.data) : {}) };
}
export function setSettings(brandId: string, body: any): LinkedInSettings {
  brandOr404(brandId);
  const s = cleanSettings(settingsOf(brandId), body);
  db.db.prepare("INSERT INTO linkedin_settings(brand_id, data) VALUES(?, ?) ON CONFLICT(brand_id) DO UPDATE SET data = excluded.data").run(brandId, JSON.stringify(s));
  db.logEvent({ brandId, action: "linkedin_settings", detail: { enabled: s.enabled, time: s.time, topics: s.topics.map((t) => t.name) } });
  return s;
}

interface Account { token: string; expiresAt: string; memberId: string; name: string; warned?: string }
function accountOf(brandId: string): Account | undefined {
  const r = db.db.prepare("SELECT * FROM linkedin_accounts WHERE brand_id = ?").get(brandId) as Record<string, string> | undefined;
  return r ? { token: r.token, expiresAt: r.expires_at, memberId: r.member_id, name: r.name ?? "", warned: r.warned ?? undefined } : undefined;
}
const app = () => ({
  clientId: db.getSetting("linkedinClientId") || process.env.LINKEDIN_CLIENT_ID || "",
  clientSecret: db.getSetting("linkedinClientSecret") || process.env.LINKEDIN_CLIENT_SECRET || "",
});

const parseRow = (r: any): LinkedInDraft => JSON.parse(r.data);
export function listDrafts(brandId: string, limit = 30): LinkedInDraft[] {
  return (db.db.prepare("SELECT data FROM linkedin_drafts WHERE brand_id = ? ORDER BY created_at DESC LIMIT ?").all(brandId, limit) as any[]).map(parseRow);
}
export function getDraft(brandId: string, id: string): LinkedInDraft {
  const r = db.db.prepare("SELECT data FROM linkedin_drafts WHERE id = ? AND brand_id = ?").get(id, brandId);
  if (!r) throw httpErr(404, "Draft not found");
  return parseRow(r);
}
function save(d: LinkedInDraft): LinkedInDraft {
  d.updatedAt = nowIso();
  d.contentHash = contentHash(d);
  db.db.prepare("INSERT INTO linkedin_drafts(id, brand_id, status, data, created_at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data").run(d.id, d.brandId, d.status, JSON.stringify(d), d.createdAt);
  return d;
}

export function listNotes(brandId: string): LinkedInNote[] {
  return (db.db.prepare("SELECT data FROM linkedin_notes WHERE brand_id = ? AND expires_at > ? ORDER BY expires_at DESC LIMIT 50").all(brandId, nowIso()) as any[]).map((r) => JSON.parse(r.data));
}
export function addNote(brandId: string, b: any): LinkedInNote {
  brandOr404(brandId);
  const text = typeof b?.text === "string" ? b.text.trim().slice(0, 4000) : "";
  if (text.length < 10) throw httpErr(400, "Write what happened, in a sentence or more");
  const days = Math.max(1, Math.min(365, Math.round(Number(b?.days) || 14)));
  const topicId = settingsOf(brandId).topics.find((t) => t.id === b?.topicId)?.id;
  const note: LinkedInNote = { id: nanoid(10), text, topicId, createdAt: nowIso(), expiresAt: new Date(Date.now() + days * DAY).toISOString() };
  db.db.prepare("INSERT INTO linkedin_notes(id, brand_id, data, expires_at) VALUES(?, ?, ?, ?)").run(note.id, brandId, JSON.stringify(note), note.expiresAt);
  return note;
}

// ---------- images ----------
async function storeImage(buf: Buffer): Promise<{ imageUrl: string; imageSha: string }> {
  const file = path.join(UPLOADS_DIR, `linkedin-${nanoid(16)}.png`);
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(file, buf);
  return { imageUrl: fileUrlFor(file), imageSha: crypto.createHash("sha256").update(buf).digest("hex") };
}
const drawCard = async (b: Brand, card: LinkedInCard) => storeImage(await renderCard(card, { signature: settingsOf(b.id).signature, colors: b.brain?.colors }));
function imageBytes(d: LinkedInDraft): Buffer {
  const file = localPathForUrl(d.imageUrl);
  if (!file || !fs.existsSync(file)) throw httpErr(409, "The image file is gone. Change the image text to draw it again");
  return fs.readFileSync(file);
}

// ---------- writing ----------
function pageText(html: string): string {
  const $ = cheerio.load(html);
  $("script,style,noscript,nav,header,footer,aside,form,svg").remove();
  // through HTML, not .text(): that glues neighbouring elements together and breaks word-for-word quotes
  const text = (sel: string) => htmlToText($(sel).first().html() ?? "").replace(/\s+/g, " ").trim();
  return text("article") || text("main") || text("body");
}
/** Today's material: recent articles from the topic's feeds, the owner's notes, and the promoted product's page. */
export async function gatherSources(brandId: string, topic: LinkedInTopic, now = new Date()): Promise<SourceText[]> {
  const used = new Set(listDrafts(brandId, 60).flatMap((d) => d.evidence.map((e) => d.sources.find((s) => s.id === e.sourceId)?.url ?? "")).filter(Boolean));
  const feeds = await Promise.all(topic.feeds.map((f) => deps.read(f).then(parseFeed).catch((e) => (console.warn(`[linkedin] feed ${f}: ${e?.message ?? e}`), []))));
  const items = pickItems(feeds, used, now);
  const news = await Promise.all(
    items.map(async (i, n): Promise<SourceText | undefined> => {
      const page = await deps.read(i.url).then(pageText).catch(() => "");
      const text = (page.length > i.summary.length ? page : i.summary).slice(0, 2800);
      return text.length >= 400 ? { id: `news${n + 1}`, kind: "news", title: i.title, url: i.url, text: `${i.title}. ${text}` } : undefined;
    }),
  );
  const notes = listNotes(brandId).filter((n) => !n.topicId || n.topicId === topic.id).slice(0, 8).map((n, i): SourceText => ({ id: `note${i + 1}`, kind: "note", title: `Owner's note, ${n.createdAt.slice(0, 10)}`, text: n.text }));
  const out = [...notes, ...news.filter((x): x is SourceText => !!x)];
  if (topic.promote) {
    const text = await deps.read(topic.promote.url).then(pageText).catch(() => "");
    if (text) out.push({ id: "product", kind: "product", title: topic.promote.name, url: topic.promote.url, text: text.slice(0, 4000) });
  }
  return out;
}

export async function writePost(brandId: string, topic: LinkedInTopic, date: string, now = new Date()): Promise<{ post: WrittenPost; sources: SourceText[] }> {
  if (!deps.available()) throw httpErr(409, "Connect Claude in Settings first");
  const s = settingsOf(brandId);
  const sources = await gatherSources(brandId, topic, now);
  if (!sources.some((x) => x.kind !== "product")) throw httpErr(409, `No fresh ${topic.name} material: none of its feeds had a readable article from the last 10 days, and there are no notes`);
  if (topic.promote && !sources.some((x) => x.kind === "product")) throw httpErr(409, `${topic.promote.url} couldn't be read, so ${topic.promote.name} can't be described from its own page`);
  const recent = listDrafts(brandId, 14).map((d) => d.text.split("\n")[0].slice(0, 160));
  let problems: string[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = await deps.ask(POST_SYSTEM, buildPostPrompt({ topic, audience: s.audience, date, sources, recent, problems }));
    const r = checkPost(raw, { sources, topic });
    if (r.post) return { post: r.post, sources };
    problems = r.problems;
  }
  throw httpErr(502, `The post failed its fact and style checks: ${problems.slice(0, 4).join("; ")}`);
}

export async function createDraft(brandId: string, o: { origin: LinkedInDraft["origin"]; topicId?: string; now?: Date }): Promise<LinkedInDraft> {
  const b = brandOr404(brandId);
  const s = settingsOf(brandId);
  const now = o.now ?? new Date();
  const date = localDate(now, s.timezone);
  const topic = o.topicId ? s.topics.find((t) => t.id === o.topicId) : topicFor(s.topics, date);
  if (!topic) throw httpErr(400, o.topicId ? "No such topic" : "Add at least one topic first");
  const { post, sources } = await writePost(brandId, topic, date, now);
  const at = nowIso();
  const cited = new Set(post.evidence.map((e) => e.sourceId));
  const d = save({
    id: nanoid(12), brandId, date, topicId: topic.id, topicName: topic.name, text: post.text, altText: post.altText, card: post.card, ...(await drawCard(b, post.card)), hooks: post.hooks,
    sources: sources.filter((x) => cited.has(x.id)).map(({ text: _t, ...x }) => x), evidence: post.evidence, warnings: lintCopy(post.text).issues.map((i) => `"${i.phrase}": ${i.why}`),
    origin: o.origin, status: "pending", contentHash: "", createdAt: at, updatedAt: at,
  });
  db.logEvent({ brandId, action: "linkedin_drafted", detail: { draftId: d.id, topic: topic.name, origin: o.origin } });
  return d;
}
/** A post written elsewhere (an agent, or the owner). It waits for approval like any other; nothing in it is checked here. */
export async function createOwnDraft(brandId: string, body: any, origin: "manual" | "agent"): Promise<LinkedInDraft> {
  const b = brandOr404(brandId);
  const text = cleanText(body?.text);
  const card = cleanCard(body?.card);
  const at = nowIso();
  const d = save({
    id: nanoid(12), brandId, date: localDate(new Date(), settingsOf(brandId).timezone), text, altText: String(body?.altText ?? "").trim().slice(0, 400) || card.headline, card, ...(await drawCard(b, card)), hooks: [], sources: (Array.isArray(body?.sourceUrls) ? body.sourceUrls : []).filter((u: unknown) => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 10).map((url: string, i: number) => ({ id: `link${i + 1}`, kind: "news" as const, title: url.slice(0, 200), url: url.slice(0, 600) })),
    evidence: [], warnings: ["Written outside Studio: its facts weren't checked"], origin, status: "pending", contentHash: "", createdAt: at, updatedAt: at,
  });
  db.logEvent({ brandId, action: "linkedin_drafted", detail: { draftId: d.id, origin } });
  return d;
}

// ---------- review ----------
const cleanText = (v: unknown) => {
  const t = typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "";
  if (!t) throw httpErr(400, "The post is empty");
  if (t.length > MAX_TEXT) throw httpErr(400, `LinkedIn allows ${MAX_TEXT} characters; this has ${t.length}`);
  return t;
};
const OPEN = ["pending", "failed"];
export async function editDraft(brandId: string, id: string, body: any): Promise<LinkedInDraft> {
  const b = brandOr404(brandId);
  if (!OPEN.includes(getDraft(brandId, id).status)) throw httpErr(409, "This post can't be edited any more");
  const patch: Partial<LinkedInDraft> = {};
  if (body?.text !== undefined) patch.text = cleanText(body.text);
  if (body?.altText !== undefined) patch.altText = String(body.altText).trim().slice(0, 400);
  if (body?.assetId) {
    const a = db.getAsset(String(body.assetId));
    if (!a || a.brandId !== brandId || a.kind !== "image") throw httpErr(404, "Image not found in this brand's library");
    Object.assign(patch, await storeImage(await sharp(a.path).rotate().resize(2000, 2000, { fit: "inside", withoutEnlargement: true }).png().toBuffer()), { card: undefined });
  } else if (body?.card) {
    const card = cleanCard(body.card);
    Object.assign(patch, await drawCard(b, card), { card });
  }
  // read again: drawing took a moment, and the post may have been approved meanwhile
  const d = getDraft(brandId, id);
  if (!OPEN.includes(d.status)) throw httpErr(409, "This post can't be edited any more");
  const before = d.contentHash;
  Object.assign(d, patch, { status: "pending", error: undefined });
  if (contentHash(d) !== before) d.approval = undefined;
  db.logEvent({ brandId, action: "linkedin_edited", detail: { draftId: id, fields: Object.keys(patch) } });
  return save(d);
}
export function skipDraft(brandId: string, id: string): LinkedInDraft {
  const d = getDraft(brandId, id);
  if (!["pending", "failed", "unknown"].includes(d.status)) throw httpErr(409, "This post can't be skipped any more");
  d.status = "skipped";
  d.approval = undefined;
  db.logEvent({ brandId, action: "linkedin_skipped", detail: { draftId: id } });
  return save(d);
}

/** Approve exactly the version the owner was looking at, and post it. */
export async function approveAndPost(brandId: string, id: string, seenHash: unknown, by: string): Promise<LinkedInDraft> {
  const d = getDraft(brandId, id);
  if (!OPEN.includes(d.status)) throw httpErr(409, d.status === "posted" ? "Already posted" : "This post can't be approved");
  if (typeof seenHash !== "string" || seenHash !== d.contentHash) throw httpErr(409, "This post changed since you opened it. Read the new version, then approve");
  const a = accountOf(brandId);
  if (!a) throw httpErr(409, "Connect LinkedIn first");
  if (Date.parse(a.expiresAt) <= Date.now()) throw httpErr(409, "The LinkedIn connection has expired. Reconnect, then approve");
  const image = imageBytes(d);
  if (crypto.createHash("sha256").update(image).digest("hex") !== d.imageSha || contentHash(d) !== seenHash) throw httpErr(409, "The image file doesn't match this post. Change the image text to draw it again");
  const approved: LinkedInDraft = { ...d, status: "publishing", error: undefined, approval: { by, at: nowIso(), contentHash: seenHash }, updatedAt: nowIso() };
  // one winner, even with two taps or two server processes
  const won = db.db.prepare("UPDATE linkedin_drafts SET status = 'publishing', data = ? WHERE id = ? AND status = ? AND json_extract(data, '$.contentHash') = ?").run(JSON.stringify(approved), id, d.status, seenHash);
  if (!won.changes) throw httpErr(409, "This post is already being handled");
  db.logEvent({ brandId, action: "linkedin_approved", detail: { draftId: id, by, contentHash: seenHash } });
  try {
    const urn = await publishImagePost(a, { text: approved.text, altText: approved.altText, image });
    Object.assign(approved, { status: "posted", postedAt: nowIso(), postUrn: urn || undefined, postUrl: urn ? `https://www.linkedin.com/feed/update/${urn}/` : undefined });
    db.logEvent({ brandId, action: "linkedin_posted", detail: { draftId: id, urn } });
  } catch (e: any) {
    const unsure = !(e instanceof LinkedInError) || e.unsure;
    Object.assign(approved, { status: unsure ? "unknown" : "failed", approval: unsure ? approved.approval : undefined, error: `${e?.message ?? e}${unsure ? " It may have been posted: check your LinkedIn profile before trying again." : ""}`.slice(0, 500) });
    db.logEvent({ brandId, action: "linkedin_post_failed", detail: { draftId: id, error: approved.error } });
  }
  return save(approved);
}
/** After checking LinkedIn, the owner says what happened to a post with an unknown outcome. */
export function resolveUnknown(brandId: string, id: string, posted: boolean): LinkedInDraft {
  const d = getDraft(brandId, id);
  if (d.status !== "unknown") throw httpErr(409, "Nothing to resolve");
  Object.assign(d, posted ? { status: "posted", postedAt: d.approval?.at, error: undefined } : { status: "pending", approval: undefined, error: undefined });
  return save(d);
}

// ---------- notifications ----------
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const pageUrl = (brandId: string, draftId?: string) => `${HOSTED ? SERVER_URL : WEB_URL}/linkedin?brand=${encodeURIComponent(brandId)}${draftId ? `&draft=${encodeURIComponent(draftId)}` : ""}`;
const recipients = (b: Brand) => {
  const own = settingsOf(b.id).notifyEmails;
  return own.length ? own : dailyEmailOf(b).to;
};
const button = (href: string, label: string) => `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#0a66c2;color:#fff;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block">${label}</a></p>`;
const mailBody = (inner: string) => `<div style="font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:#1b1f24;max-width:560px;margin:auto">${inner}</div>`;
async function mailOwner(b: Brand, subject: string, html: string, text: string): Promise<string | undefined> {
  const to = recipients(b);
  if (!to.length) return "No email address to notify: add one in the LinkedIn settings";
  if (!deps.mailReady()) return "Email isn't set up on the server";
  try {
    await deps.mail(to, subject, mailBody(html), text);
  } catch (e: any) {
    return String(e?.message ?? e).slice(0, 300);
  }
}
/** The whole post and its image, with a link to review it. The link only opens the page: an email can't approve. */
export async function notifyDraft(d: LinkedInDraft): Promise<LinkedInDraft> {
  const b = brandOr404(d.brandId);
  const url = pageUrl(b.id, d.id);
  const src = d.sources.filter((s) => s.url).map((s) => `<li><a href="${esc(s.url!)}">${esc(s.title)}</a></li>`).join("");
  const err = await mailOwner(
    b,
    `Approve today's LinkedIn post: ${d.text.split("\n")[0].slice(0, 90)}`,
    `<p>Your ${esc(d.topicName ?? "LinkedIn")} post is ready. It isn't posted until you approve it.</p>${button(url, "Approve, edit or skip")}<img src="${esc(d.imageUrl)}" alt="${esc(d.altText)}" width="560" style="width:100%;height:auto;border-radius:8px"><div style="white-space:pre-wrap;margin-top:20px">${esc(d.text)}</div>${src ? `<p style="margin-top:24px"><b>Sources</b></p><ul>${src}</ul>` : ""}${button(url, "Approve, edit or skip")}`,
    `Your LinkedIn post is ready. It isn't posted until you approve it.\n\nApprove, edit or skip: ${url}\n\nImage: ${d.imageUrl}\n\n${d.text}\n\nSources:\n${d.sources.map((s) => `- ${s.title} ${s.url ?? ""}`).join("\n")}`,
  );
  const cur = getDraft(d.brandId, d.id);
  Object.assign(cur, err ? { notifyError: err } : { notifiedAt: nowIso(), notifyError: undefined });
  return save(cur);
}

/** Days before expiry at which the owner is told to reconnect (0 = it has expired). */
export const WARN_DAYS = [10, 3, 0];
async function warnExpiry(b: Brand, now: Date) {
  const a = accountOf(b.id);
  if (!a) return;
  const left = (Date.parse(a.expiresAt) - now.getTime()) / DAY;
  const stage = [...WARN_DAYS].reverse().find((d) => left <= d);
  if (stage === undefined || (a.warned !== undefined && Number(a.warned) <= stage)) return;
  const url = pageUrl(b.id);
  const line = stage === 0 ? "Your LinkedIn connection has expired. Approved posts can't go out until you reconnect." : `Your LinkedIn connection ends on ${a.expiresAt.slice(0, 10)}. Reconnect before then: it takes one tap while the old connection still works.`;
  const err = await mailOwner(b, stage === 0 ? "LinkedIn has disconnected: reconnect to keep posting" : `Reconnect LinkedIn by ${a.expiresAt.slice(0, 10)}`, `<p>${line}</p>${button(url, "Reconnect LinkedIn")}`, `${line}\n\n${url}`);
  if (!err) db.db.prepare("UPDATE linkedin_accounts SET warned = ? WHERE brand_id = ?").run(String(stage), b.id);
}

// ---------- daily run ----------
const ATTEMPTS = 3;
const RETRY_MS = 30 * 60_000;
export async function linkedinTick(now = new Date()) {
  if (workerMode()) return;
  // a process that stopped mid-post leaves "publishing" behind: nobody knows whether LinkedIn got it
  for (const r of db.db.prepare("SELECT data FROM linkedin_drafts WHERE status = 'publishing'").all() as any[]) {
    const d = parseRow(r);
    if (now.getTime() - Date.parse(d.updatedAt) > 10 * 60_000) save({ ...d, status: "unknown", error: "Studio stopped while posting. It may have been posted: check your LinkedIn profile before trying again." });
  }
  for (const b of db.listBrands()) {
    await warnExpiry(b, now).catch((e) => console.warn(`[linkedin] ${b.id} expiry notice: ${e?.message ?? e}`));
    const s = settingsOf(b.id);
    if (!s.enabled) continue;
    const date = localDate(now, s.timezone);
    if (now < atLocal(date, parseHm(s.time, "08:00"), s.timezone)) continue;
    db.db.prepare("INSERT OR IGNORE INTO linkedin_runs(brand_id, date) VALUES(?, ?)").run(b.id, date);
    // claimed in the database, so two processes (a rolling deploy) never write two posts
    const t = now.getTime();
    if (!db.db.prepare("UPDATE linkedin_runs SET attempts = attempts + 1, last_at = ? WHERE brand_id = ? AND date = ? AND done = 0 AND attempts < ? AND last_at <= ?").run(t, b.id, date, ATTEMPTS, t - RETRY_MS).changes) continue;
    try {
      const d = await createDraft(b.id, { origin: "daily", now });
      db.db.prepare("UPDATE linkedin_runs SET done = 1, error = NULL WHERE brand_id = ? AND date = ?").run(b.id, date);
      await notifyDraft(d);
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 400);
      console.warn(`[linkedin] ${b.id}: ${msg}`);
      db.db.prepare("UPDATE linkedin_runs SET error = ? WHERE brand_id = ? AND date = ?").run(msg, b.id, date);
      const n = (db.db.prepare("SELECT attempts FROM linkedin_runs WHERE brand_id = ? AND date = ?").get(b.id, date) as { attempts: number }).attempts;
      if (n >= ATTEMPTS) await mailOwner(b, "No LinkedIn draft today", `<p>Studio couldn't write today's post after ${ATTEMPTS} tries: ${esc(msg)}</p>${button(pageUrl(b.id), "Open LinkedIn posts")}`, `Studio couldn't write today's post: ${msg}\n\n${pageUrl(b.id)}`);
    }
  }
}
let busy = false;
export function startLinkedIn() {
  const tick = () => {
    if (busy) return;
    busy = true;
    void db.outsideUser(() => linkedinTick()).catch((e) => console.warn("[linkedin]", e?.message ?? e)).finally(() => (busy = false));
  };
  setTimeout(tick, 60_000).unref?.();
  setInterval(tick, 5 * 60_000).unref?.();
}

// ---------- routes ----------
export function view(brandId: string) {
  const b = brandOr404(brandId);
  const a = accountOf(brandId);
  const s = settingsOf(brandId);
  const k = app();
  const run = db.db.prepare("SELECT attempts, done, error FROM linkedin_runs WHERE brand_id = ? AND date = ?").get(brandId, localDate(new Date(), s.timezone)) as Record<string, any> | undefined;
  return {
    settings: s,
    starterTopics: STARTER_TOPICS,
    appReady: !!k.clientId && !!k.clientSecret,
    redirectUri: redirectUri(),
    scopes: SCOPES,
    account: a ? { name: a.name, expiresAt: a.expiresAt, daysLeft: Math.max(0, Math.floor((Date.parse(a.expiresAt) - Date.now()) / DAY)), expired: Date.parse(a.expiresAt) <= Date.now() } : null,
    mailReady: deps.mailReady(),
    notifyTo: recipients(b),
    llm: deps.available(),
    today: run ? { attempts: run.attempts, done: !!run.done, error: run.error ?? undefined } : null,
    notes: listNotes(brandId),
    drafts: listDrafts(brandId),
  };
}

export function registerLinkedInRoutes(e: Express) {
  const bid = (r: Request) => brandOr404(String(r.params.id)).id;
  const did = (r: Request) => String(r.params.draftId);
  const userId = (r: Request) => String((r as any).user?.id ?? "");
  const base = "/api/brands/:id/linkedin";
  e.get(base, (r, res) => res.json(view(bid(r))));
  e.patch(base, (r, res) => {
    setSettings(bid(r), r.body ?? {});
    res.json(view(bid(r)));
  });
  // the Studio's LinkedIn app keys: dashboard only, Studio owner only (accounts.ts), never returned
  e.put("/api/linkedin/app", (r, res) => {
    dashboardOnly(r);
    const id = String(r.body?.clientId ?? "").trim();
    const secret = String(r.body?.clientSecret ?? "").trim();
    if (!id || !secret) throw httpErr(400, "Enter both the Client ID and the Client Secret");
    db.setSetting("linkedinClientId", id.slice(0, 200));
    db.setSetting("linkedinClientSecret", secret.slice(0, 400));
    res.json({ ok: true });
  });
  e.post(`${base}/connect`, (r, res) => {
    dashboardOnly(r);
    const k = app();
    if (!k.clientId || !k.clientSecret) throw httpErr(409, "Add the LinkedIn app's keys first");
    const state = crypto.randomBytes(24).toString("base64url");
    db.db.prepare("DELETE FROM linkedin_states WHERE expires_at < ?").run(Date.now());
    db.db.prepare("INSERT INTO linkedin_states(state, brand_id, user_id, expires_at) VALUES(?, ?, ?, ?)").run(state, bid(r), userId(r), Date.now() + 15 * 60_000);
    res.json({ url: authorizeUrl(k.clientId, state) });
  });
  // Needs the signed-in browser that started it: otherwise someone could be tricked into linking their profile to
  // another person's brand. One use, 15 minutes.
  e.get("/api/linkedin/callback", async (r, res) => {
    if (HOSTED && (r as any).principal !== "session") throw httpErr(403, "Open this from the dashboard");
    const q = (k: string) => (typeof r.query[k] === "string" ? String(r.query[k]) : "");
    const st = db.db.prepare("SELECT * FROM linkedin_states WHERE state = ?").get(q("state")) as { brand_id: string; user_id: string; expires_at: number } | undefined;
    db.db.prepare("DELETE FROM linkedin_states WHERE state = ?").run(q("state"));
    if (!st || st.expires_at < Date.now() || st.user_id !== userId(r) || !db.getBrand(st.brand_id)) return void res.status(400).type("text").send("This sign-in link has expired. Go back to Studio and press Connect again.");
    const back = (k: string, v: string) => res.redirect(`${pageUrl(st.brand_id)}&${k}=${encodeURIComponent(v)}`);
    if (!q("code")) return void back("error", q("error_description") || q("error") || "LinkedIn sent no sign-in code");
    try {
      const k = app();
      const a = await exchangeCode(q("code"), k.clientId, k.clientSecret);
      db.db.prepare("INSERT OR REPLACE INTO linkedin_accounts(brand_id, token, expires_at, member_id, name, warned) VALUES(?, ?, ?, ?, ?, NULL)").run(st.brand_id, a.token, a.expiresAt, a.memberId, a.name);
      db.logEvent({ brandId: st.brand_id, action: "linkedin_connected", detail: { name: a.name, expiresAt: a.expiresAt } });
      back("connected", "1");
    } catch (err: any) {
      back("error", String(err?.message ?? err).slice(0, 300));
    }
  });
  e.delete(`${base}/account`, (r, res) => {
    dashboardOnly(r);
    db.db.prepare("DELETE FROM linkedin_accounts WHERE brand_id = ?").run(bid(r));
    db.logEvent({ brandId: bid(r), action: "linkedin_disconnected" });
    res.json(view(bid(r)));
  });
  e.post(`${base}/notes`, (r, res) => res.json(addNote(bid(r), r.body)));
  e.delete(`${base}/notes/:noteId`, (r, res) => {
    db.db.prepare("DELETE FROM linkedin_notes WHERE id = ? AND brand_id = ?").run(String(r.params.noteId), bid(r));
    res.json({ ok: true });
  });
  e.get(`${base}/drafts/:draftId`, (r, res) => res.json(getDraft(bid(r), did(r))));
  e.post(`${base}/drafts`, async (r, res) => {
    const fromPage = r.get("x-actor") === "dashboard";
    const d = r.body?.text ? await createOwnDraft(bid(r), r.body, fromPage ? "manual" : "agent") : await createDraft(bid(r), { origin: fromPage ? "manual" : "agent", topicId: r.body?.topicId });
    res.json(r.body?.notify || !fromPage ? await notifyDraft(d) : d);
  });
  e.patch(`${base}/drafts/:draftId`, async (r, res) => res.json(await editDraft(bid(r), did(r), r.body ?? {})));
  e.post(`${base}/drafts/:draftId/skip`, (r, res) => res.json(skipDraft(bid(r), did(r))));
  e.post(`${base}/drafts/:draftId/approve`, async (r, res) => res.json(await approveAndPost(bid(r), did(r), r.body?.contentHash, dashboardOnly(r))));
  e.post(`${base}/drafts/:draftId/resolve`, (r, res) => {
    dashboardOnly(r);
    res.json(resolveUnknown(bid(r), did(r), r.body?.posted === true));
  });
}
