// LinkedIn posts for a brand's owner (a personal profile), drafted and published by the server so they work with every
// other machine switched off.
//  - Every day at the set time, one short draft: topics alternate by day. A team of agents (linkedin-team.ts) searches the
//    web, chooses the story, writes and reviews; linkedin-core.ts checks every quote and figure against the articles, and
//    the server draws the image (linkedin-image.ts).
//  - Approval: the owner gets an email with the full text and image and approves, edits or skips in the dashboard.
//    Approving covers exactly that text, alt text, image and, when scheduled, time (contentHash); any edit clears it. API
//    and MCP tokens can draft and edit but never approve or schedule, and can't change a scheduled post.
//  - A post whose outcome is unknown (connection lost while posting) is never sent again on its own.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import sharp from "sharp";
import type { Express, Request } from "express";
import type { Brand, LinkedInCalendarItem, LinkedInCard, LinkedInDraft, LinkedInNote, LinkedInSettings, LinkedInTopic } from "../../shared/types.ts";
import { fileUrlFor, HOSTED, localPathForUrl, nowIso, SERVER_URL, UPLOADS_DIR, WEB_URL } from "./config.ts";
import * as db from "./db.ts";
import { workerMode } from "./cloud-config.ts";
import { lintCopy } from "./copy.ts";
import { atLocal, localDate, parseHm } from "./dailyjobs-core.ts";
import { dashboardOnly } from "./engage.ts";
import { dailyEmailOf, mailProvider, sendMail } from "./digest-email.ts";
import { fetchPublicText } from "./fetch-asset.ts";
import { moreSources, search } from "./web/news.ts";
import { politeGet, readPage as openPage } from "./web/read.ts";
import { askJson, llmAvailable } from "./llm.ts";
import { authorizeUrl, exchangeCode, LinkedInError, publishImagePost, redirectUri, SCOPES } from "./linkedin-api.ts";
import { buildPostPrompt, checkPost, cleanCard, cleanSettings, contentHash, defaultSettings, MAX_TEXT, parseFeed, POST_SYSTEM, STARTER_TOPICS, topicFor, type SourceText, type WrittenPost } from "./linkedin-core.ts";
import { OBJECTS, renderCard } from "./linkedin-image.ts";
import { checkPlan, researchJob, reviewJob, runRole, STRATEGY_SYSTEM, strategyPrompt, type Findings, type Plan, type Verdict } from "./linkedin-team.ts";
import { discussed, heat, hnUrl, parseHn, rankStories, RESEARCH_SYSTEM, researchPrompt, sameStory, type Story } from "./linkedin-trends.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const DAY = 86400_000;

/** Swappable in tests. */
export const deps = {
  ask: (system: string, user: string) => askJson(system, user, 16_000),
  agent: runRole,
  available: () => llmAvailable(),
  read: (url: string) => (url.startsWith("https://hn.algolia.com/api/") ? fetchPublicText(url) : politeGet(url).then((r) => r.body)), // feeds, and Hacker News' public API
  page: (url: string) => openPage(url).then((p) => p.text),
  news: search,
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

moreSources.push(() => (db.db.prepare("SELECT data FROM linkedin_settings").all() as any[]).flatMap((r) => (JSON.parse(r.data).topics ?? []).flatMap((t: LinkedInTopic) => t.feeds ?? [])));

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
const recentLines = (brandId: string) => listDrafts(brandId, 14).map((d) => `${d.text.split("\n")[0].slice(0, 160)}${d.card ? ` (picture: ${d.card.layout}${d.card.object ? `, ${d.card.object}` : ""})` : ""}`);
const quiet = (what: string) => (e: any) => (console.warn(`[linkedin] ${what}: ${e?.message ?? e}`), []);
const readPage = (url: string) => deps.page(url).catch(() => "");
export interface Research { stories: Story[]; findings?: Findings; missed?: string } // missed: why the web wasn't searched
/** Current stories that fit the topic, strongest first. The researcher searches the web; if that can't run, the feeds are used alone. */
export async function research(brandId: string, topic: LinkedInTopic, now = new Date(), productPage = ""): Promise<Research> {
  const s = settingsOf(brandId);
  const used = new Set(listDrafts(brandId, 60).flatMap((d) => [d.trend?.url ?? "", ...d.evidence.map((e) => d.sources.find((x) => x.id === e.sourceId)?.url ?? "")]).filter(Boolean));
  const lists = await Promise.all([...topic.feeds.map((f) => deps.read(f).then(parseFeed).catch(quiet(`feed ${f}`))), deps.read(hnUrl(now)).then(parseHn).catch(quiet("Hacker News"))]);
  // Studio's own news index adds stories from outside this topic's feeds
  lists.push(deps.news(`${topic.name} ${topic.brief}`, { days: 10, limit: 25, cover: 0.2 }).map((h) => ({ title: h.title, url: h.url, summary: h.snippet, at: h.at })));
  const stories = rankStories(lists.flat(), used, now);
  const recent = recentLines(brandId);
  let missed: string;
  let searched = false;
  try {
    const findings = await deps.agent("researcher", { onSearch: () => (searched = true), ...researchJob({ topic, audience: s.audience, date: localDate(now, s.timezone), recent, stories, used, readable: async (u) => (await readPage(u)).length >= 400 }) });
    return {
      findings,
      missed: searched ? undefined : "no web search worked",
      stories: findings.leads.map((l) => {
        const known = stories.find((x) => x.url === l.url || sameStory(x.title, l.title));
        return { id: "", title: l.title, summary: "", at: new Date(l.published).toISOString(), points: known?.points ?? 0, comments: known?.comments ?? 0, discussion: known?.discussion, score: 0, found: !known, url: l.url, also: l.second ? [l.second] : [], outlets: known?.outlets ?? [new URL(l.url).hostname.replace(/^www\./, "")] };
      }),
    };
  } catch (e: any) {
    missed = String(e?.message ?? e).slice(0, 200);
    console.warn(`[linkedin] web research: ${missed}`);
  }
  if (!stories.length) return { stories, missed };
  const ask = researchPrompt({ topic: topic.name, brief: topic.brief, audience: s.audience, product: topic.promote && { name: topic.promote.name, about: topic.promote.about || productPage.slice(0, 400) }, recent, stories });
  const r = await deps.ask(RESEARCH_SYSTEM, ask).catch(quiet("research")) as any;
  const picks = (Array.isArray(r?.picks) ? r.picks : []).map((p: any) => stories.find((x) => x.id === p?.id)).filter((x: Story | undefined): x is Story => !!x).slice(0, 4).sort((a: Story, b: Story) => Number(discussed(b)) - Number(discussed(a)));
  // the topic's own feeds are the fallback: they're on subject even when nothing popular is
  return { missed, stories: picks.length > 1 ? picks : [...new Set<Story>([...picks, ...stories.filter((x) => x.summary).slice(0, 4)])] };
}
export interface Material { sources: SourceText[]; stories: Map<string, Story>; findings?: Findings; missed?: string } // stories: by source id
/** Today's material: the chosen stories' articles, the owner's notes, and the promoted product's page. */
export async function gatherSources(brandId: string, topic: LinkedInTopic, now = new Date()): Promise<Material> {
  const stories = new Map<string, Story>();
  const news: SourceText[] = [];
  const product = topic.promote ? (await readPage(topic.promote.url)).slice(0, 4000) : "";
  const found = await research(brandId, topic, now, product);
  for (const s of found.stories.slice(0, 5)) {
    const pages = await Promise.all([s.url, ...s.also.slice(0, 1)].map(async (url, i) => {
      const page = await readPage(url);
      const text = (page.length > s.summary.length || i ? page : s.summary).slice(0, 5000);
      return text.length >= 400 ? { url, text } : undefined;
    }));
    for (const [i, p] of pages.entries()) {
      if (!p) continue;
      const title = i ? new URL(p.url).hostname.replace(/^www\./, "") : s.title; // a second article has its own headline
      const id = `news${news.length + 1}`;
      news.push({ id, kind: "news", title, url: p.url, text: i ? p.text : `${title}. Published ${s.at.slice(0, 10)}. ${p.text}` });
      stories.set(id, s);
    }
  }
  const notes = listNotes(brandId).filter((n) => !n.topicId || n.topicId === topic.id).slice(0, 8).map((n, i): SourceText => ({ id: `note${i + 1}`, kind: "note", title: `Owner's note, ${n.createdAt.slice(0, 10)}`, text: n.text }));
  const sources = [...news, ...notes];
  if (topic.promote && product) sources.push({ id: "product", kind: "product", title: topic.promote.name, url: topic.promote.url, text: product });
  return { sources, stories, findings: found.findings, missed: found.missed };
}

type Picture = { card: LinkedInCard; altText: string; image: Buffer };
export interface Finished extends Material { others: Picture[]; post: WrittenPost; plan: Plan; image: Buffer; review?: Verdict; unreviewed?: string; rewrites: number }
const REVIEWS = 3;
export async function writePost(brandId: string, topic: LinkedInTopic, date: string, now = new Date(), step: (s: string) => void = () => {}): Promise<Finished> {
  if (!deps.available()) throw httpErr(409, "Connect Claude in Settings first");
  const b = brandOr404(brandId);
  const s = settingsOf(brandId);
  step("Searching the web for what people are talking about");
  const m = await gatherSources(brandId, topic, now);
  const { sources } = m;
  if (!sources.some((x) => x.kind !== "product")) throw httpErr(409, `No fresh ${topic.name} material: no readable article from the last days was found, and there are no notes`);
  if (topic.promote && !sources.some((x) => x.kind === "product")) throw httpErr(409, `${topic.promote.url} couldn't be read, so ${topic.promote.name} can't be described from its own page`);
  const recent = recentLines(brandId);

  step("Choosing the story and the angle");
  let plan: Plan | undefined;
  let problem: string | undefined;
  for (let i = 0; i < 3 && !plan; i++) ({ plan, problem } = checkPlan(await deps.ask(STRATEGY_SYSTEM, strategyPrompt({ topic, audience: s.audience, date, sources, recent, findings: m.findings, problem })), sources, !!topic.promote && !i));
  if (!plan) throw httpErr(502, `Couldn't plan the post: ${problem}`);

  let problems: string[] = [];
  let last: unknown;
  let best: Finished | undefined; // true to its sources: used if a rewrite goes wrong
  let rewrites = 0;
  let others: Picture[] = []; // the pictures that weren't chosen, for the owner to swap in
  for (let attempt = 0, reviews = 0; attempt < 6 && reviews < REVIEWS && !(attempt >= 3 && !reviews); attempt++) {
    step(attempt ? "Improving the post" : "Writing the post and drawing the picture");
    last = await deps.ask(POST_SYSTEM, buildPostPrompt({ topic, audience: s.audience, date, sources, recent, plan, last, problems }));
    const r = checkPost(last, { sources, topic, mention: plan.mention });
    if (!r.post) {
      problems = r.problems;
      continue;
    }
    const images = await Promise.all(r.post.pictures.map((p) => renderCard(p.card, { signature: s.signature, colors: b.brain?.colors })));
    const done: Finished = { ...m, others, post: r.post, plan, image: images[0], rewrites };
    step("Reviewing the post and the picture");
    reviews++;
    let v: Verdict;
    try {
      v = await deps.agent("reviewer", reviewJob({ post: r.post, tags: plan.tags, topic, audience: s.audience, sources, images: await Promise.all(images.map((i) => sharp(i).resize(720).jpeg({ quality: 85 }).toBuffer())) }));
    } catch (e: any) {
      const why = String(e?.message ?? e).slice(0, 200);
      console.warn(`[linkedin] review: ${why}`);
      if (best) return best;
      if (problems.length && rewrites) throw httpErr(502, `The reviewer found mistakes and couldn't check the correction: ${why}`);
      return { ...done, unreviewed: why };
    }
    done.review = v;
    if (images.length > 1) others = r.post.pictures.map((p, i) => ({ ...p, image: images[i] })).filter((_, i) => i !== v.best && !v.misleading.includes(i));
    done.others = others;
    done.image = images[v.best];
    done.post = { ...r.post, ...r.post.pictures[v.best] };
    last = { ...(last as object), cards: [{ ...r.post.pictures[v.best].card, altText: done.post.altText }] }; // a rewrite keeps the picture that worked
    if (!v.wrong.length) best = done;
    // mistakes must be fixed; matters of style get one rewrite, because more of them make a post worse
    problems = v.wrong.length || !rewrites ? [...v.wrong, ...v.weak] : [];
    if (!problems.length) return done;
    rewrites++;
  }
  if (best) return best;
  throw httpErr(502, `The post failed its fact and style checks: ${problems.slice(0, 4).join("; ")}`);
}

/** What the agents are doing now, per brand, for the page. */
const progress = new Map<string, { step: string; since: string }>();
const lastError = new Map<string, string>();
export async function createDraft(brandId: string, o: { origin: LinkedInDraft["origin"]; topicId?: string; now?: Date }): Promise<LinkedInDraft> {
  const b = brandOr404(brandId);
  const s = settingsOf(brandId);
  const now = o.now ?? new Date();
  const date = localDate(now, s.timezone);
  const topic = o.topicId ? s.topics.find((t) => t.id === o.topicId) : topicFor(s.topics, date);
  if (!topic) throw httpErr(400, o.topicId ? "No such topic" : "Add at least one topic first");
  if (progress.has(brandId)) throw httpErr(409, "A post is already being written");
  const since = nowIso();
  progress.set(brandId, { step: "Starting", since });
  lastError.delete(brandId);
  try {
    return await draftFrom(b, topic, date, o.origin, await writePost(brandId, topic, date, now, (step) => progress.set(brandId, { step, since })));
  } finally {
    progress.delete(brandId);
  }
}
async function draftFrom(b: Brand, topic: LinkedInTopic, date: string, origin: LinkedInDraft["origin"], f: Finished): Promise<LinkedInDraft> {
  const { post, sources, stories, plan } = f;
  const product = topic.promote?.name;
  const at = nowIso();
  const cited = new Set(post.evidence.map((e) => e.sourceId));
  const story = post.evidence.map((e) => stories.get(e.sourceId)).find(Boolean);
  const warnings = [
    ...lintCopy(post.text).issues.map((i) => `"${i.phrase}": ${i.why}`),
    ...(product && !post.text.toLowerCase().includes(product.toLowerCase()) ? [`${product} isn't mentioned: none of today's stories had an honest link to it`] : []),
    ...(f.missed ? [`The web wasn't searched, so the story comes from this topic's feeds only (${f.missed})`] : []),
    ...(f.unreviewed ? [`The reviewer couldn't check this post (${f.unreviewed})`] : []),
  ];
  const d = save({
    id: nanoid(12), brandId: b.id, date, topicId: topic.id, topicName: topic.name, text: `${post.text}\n\n${plan.tags.map((t) => `#${t}`).join(" ")}`, altText: post.altText, card: post.card, ...(await storeImage(f.image)), pictures: await Promise.all((f.others.length ? [{ card: post.card, altText: post.altText, image: f.image }, ...f.others] : []).map(async (p) => ({ card: p.card, altText: p.altText, imageUrl: (await storeImage(await sharp(p.image).resize(432).png().toBuffer())).imageUrl }))), hooks: post.hooks,
    sources: sources.filter((x) => cited.has(x.id)).map(({ text: _t, ...x }) => x), evidence: post.evidence, warnings,
    ...(story ? { trend: { title: story.title, url: story.url, why: heat(story), discussion: story.discussion } } : {}), origin,
    team: { research: f.findings?.summary, considered: [...new Map([...stories.values()].map((x) => [x.url, { title: x.title, url: x.url }])).values()], angle: plan.angle, why: plan.why, review: f.review?.checked, rewrites: f.rewrites }, status: "pending", contentHash: "", createdAt: at, updatedAt: at,
  });
  db.logEvent({ brandId: b.id, action: "linkedin_drafted", detail: { draftId: d.id, topic: topic.name, origin } });
  return d;
}
/** Research and review take minutes, longer than a browser waits: this starts them and the page follows along. */
export function startDraft(brandId: string, o: { origin: LinkedInDraft["origin"]; topicId?: string; notify?: boolean }): void {
  const s = settingsOf(brandId);
  if (!deps.available()) throw httpErr(409, "Connect Claude in Settings first");
  if (o.topicId ? !s.topics.some((t) => t.id === o.topicId) : !s.topics.length) throw httpErr(400, o.topicId ? "No such topic" : "Add at least one topic first");
  if (progress.has(brandId)) throw httpErr(409, "A post is already being written");
  void createDraft(brandId, o).then((d) => (o.notify ? notifyDraft(d) : d)).catch((e) => {
    console.warn(`[linkedin] ${brandId}: ${e?.message ?? e}`);
    lastError.set(brandId, String(e?.message ?? e).slice(0, 400));
  });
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

const MAX_AHEAD_DAYS = 60;
const LATE_MS = 2 * 3600_000;
const sameImage = (d: LinkedInDraft, image: Buffer) => crypto.createHash("sha256").update(image).digest("hex") === d.imageSha;
/** Moves a post on only if nobody else did: one winner, even with two taps or two server processes. */
const claim = (next: LinkedInDraft, from: LinkedInDraft) =>
  !!db.db.prepare("UPDATE linkedin_drafts SET status = ?, data = ? WHERE id = ? AND status = ? AND json_extract(data, '$.contentHash') = ?").run(next.status, JSON.stringify(next), from.id, from.status, from.contentHash).changes;

/** Approve exactly the version the owner was looking at: post it now, or at the time they chose. */
export async function approveAndPost(brandId: string, id: string, seenHash: unknown, by: string, at?: unknown): Promise<LinkedInDraft> {
  const d = getDraft(brandId, id);
  if (!OPEN.includes(d.status)) throw httpErr(409, d.status === "posted" ? "Already posted" : d.status === "scheduled" ? "Already scheduled" : "This post can't be approved");
  if (typeof seenHash !== "string" || seenHash !== d.contentHash) throw httpErr(409, "This post changed since you opened it. Read the new version, then approve");
  const a = accountOf(brandId);
  if (!a) throw httpErr(409, "Connect LinkedIn first");
  if (Date.parse(a.expiresAt) <= Date.now()) throw httpErr(409, "The LinkedIn connection has expired. Reconnect, then approve");
  const image = imageBytes(d);
  if (!sameImage(d, image) || contentHash(d) !== seenHash) throw httpErr(409, "The image file doesn't match this post. Change the image text to draw it again");
  let scheduledAt: string | undefined;
  if (at !== undefined && at !== null && at !== "") {
    const t = typeof at === "string" ? Date.parse(at) : NaN;
    if (!Number.isFinite(t) || t < Date.now() + 60_000) throw httpErr(400, "Choose a time in the future");
    if (t > Date.now() + MAX_AHEAD_DAYS * DAY) throw httpErr(400, `Choose a time within ${MAX_AHEAD_DAYS} days`);
    if (t >= Date.parse(a.expiresAt)) throw httpErr(409, `The LinkedIn connection ends on ${a.expiresAt.slice(0, 10)}, before that time. Reconnect first, then schedule`);
    scheduledAt = new Date(t).toISOString();
  }
  const next: LinkedInDraft = { ...d, scheduledAt, error: undefined, updatedAt: nowIso() };
  next.contentHash = contentHash(next); // with the time, when there is one
  next.approval = { by, at: nowIso(), contentHash: next.contentHash };
  next.status = scheduledAt ? "scheduled" : "publishing";
  if (!claim(next, d)) throw httpErr(409, "This post is already being handled");
  db.logEvent({ brandId, action: scheduledAt ? "linkedin_scheduled" : "linkedin_approved", detail: { draftId: id, by, contentHash: next.contentHash, scheduledAt } });
  return scheduledAt ? next : publish(a, next, image);
}
/** Sends a post that this process has claimed ("publishing"). */
async function publish(a: Account, d: LinkedInDraft, image: Buffer): Promise<LinkedInDraft> {
  try {
    const urn = await publishImagePost(a, { text: d.text, altText: d.altText, image });
    Object.assign(d, { status: "posted", postedAt: nowIso(), postUrn: urn || undefined, postUrl: urn ? `https://www.linkedin.com/feed/update/${urn}/` : undefined });
    db.logEvent({ brandId: d.brandId, action: "linkedin_posted", detail: { draftId: d.id, urn } });
  } catch (e: any) {
    const unsure = !(e instanceof LinkedInError) || e.unsure;
    Object.assign(d, { status: unsure ? "unknown" : "failed", ...(unsure ? {} : { approval: undefined, scheduledAt: undefined }), error: `${e?.message ?? e}${unsure ? " It may have been posted: check your LinkedIn profile before trying again." : ""}`.slice(0, 500) });
    db.logEvent({ brandId: d.brandId, action: "linkedin_post_failed", detail: { draftId: d.id, error: d.error } });
  }
  return save(d);
}
/** Back to waiting; it needs a new approval to go out. */
export function unschedule(brandId: string, id: string): LinkedInDraft {
  const d = getDraft(brandId, id);
  const next: LinkedInDraft = { ...d, status: "pending", scheduledAt: undefined, approval: undefined, updatedAt: nowIso() };
  next.contentHash = contentHash(next);
  if (d.status !== "scheduled" || !claim(next, d)) throw httpErr(409, "This post isn't scheduled any more");
  db.logEvent({ brandId, action: "linkedin_unscheduled", detail: { draftId: id } });
  return next;
}
/** Posts whose approved time has come. Anything that no longer matches its approval goes back to the owner instead. */
export async function publishDue(now = new Date()) {
  if (workerMode()) return;
  for (const r of db.db.prepare("SELECT data FROM linkedin_drafts WHERE status = 'scheduled'").all() as any[]) {
    const d = parseRow(r);
    const late = now.getTime() - Date.parse(d.scheduledAt ?? "");
    if (late < 0) continue;
    const b = db.getBrand(d.brandId);
    if (!b) continue;
    const a = accountOf(d.brandId);
    let image: Buffer | undefined;
    try { image = imageBytes(d); } catch { /* reported below */ }
    const why = !(late <= LATE_MS) ? "Studio was off at the scheduled time, so it wasn't posted late."
      : !a || Date.parse(a.expiresAt) <= now.getTime() ? "LinkedIn wasn't connected at the scheduled time."
      : !image || !sameImage(d, image) || contentHash(d) !== d.approval?.contentHash ? "It no longer matched the version you approved."
      : "";
    const next: LinkedInDraft = why ? { ...d, status: "failed", error: `${why} Approve it again to post it.`, scheduledAt: undefined, approval: undefined, updatedAt: nowIso() } : { ...d, status: "publishing", updatedAt: nowIso() };
    if (!claim(next, d)) continue;
    const done = why ? save(next) : await publish(a!, next, image!);
    if (done.status !== "posted") await mailOwner(b, "A scheduled LinkedIn post needs you", `<p>${esc(done.error ?? "")}</p>${button(pageUrl(b.id, d.id), "Open the post")}`, `${done.error}\n\n${pageUrl(b.id, d.id)}`);
  }
}
/** Scheduled and posted LinkedIn posts between two moments. */
export function calendar(brandId: string, from: string, to: string): LinkedInCalendarItem[] {
  return (db.db.prepare("SELECT data FROM linkedin_drafts WHERE brand_id = ? AND status IN ('scheduled', 'publishing', 'posted') ORDER BY created_at DESC LIMIT 500").all(brandId) as any[])
    .map(parseRow)
    .map((d) => ({ id: d.id, status: d.status, at: d.postedAt ?? d.scheduledAt ?? d.updatedAt, title: d.text.split("\n")[0].slice(0, 120) }))
    .filter((i) => (!Date.parse(from) || Date.parse(i.at) >= Date.parse(from)) && (!Date.parse(to) || Date.parse(i.at) <= Date.parse(to)));
}
/** After checking LinkedIn, the owner says what happened to a post with an unknown outcome. */
export function resolveUnknown(brandId: string, id: string, posted: boolean): LinkedInDraft {
  const d = getDraft(brandId, id);
  if (d.status !== "unknown") throw httpErr(409, "Nothing to resolve");
  Object.assign(d, posted ? { status: "posted", postedAt: d.approval?.at, error: undefined } : { status: "pending", approval: undefined, scheduledAt: undefined, error: undefined });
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
  const about = d.trend ? `<p style="color:#5b6470;font-size:14px">Why this story: ${esc(d.trend.why)}.</p>` : "";
  const src = d.sources.filter((s) => s.url).map((s) => `<li><a href="${esc(s.url!)}">${esc(s.title)}</a></li>`).join("");
  const err = await mailOwner(
    b,
    `Approve today's LinkedIn post: ${d.text.split("\n")[0].slice(0, 90)}`,
    `<p>Your ${esc(d.topicName ?? "LinkedIn")} post is ready. It isn't posted until you approve it.</p>${button(url, "Approve, edit or skip")}<img src="${esc(d.imageUrl)}" alt="${esc(d.altText)}" width="560" style="width:100%;height:auto;border-radius:8px"><div style="white-space:pre-wrap;margin-top:20px">${esc(d.text)}</div>${about}${src ? `<p style="margin-top:24px"><b>Sources</b></p><ul>${src}</ul>` : ""}${button(url, "Approve, edit or skip")}`,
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
  let posting = false;
  const due = () => {
    if (posting) return;
    posting = true;
    void db.outsideUser(() => publishDue()).catch((e) => console.warn("[linkedin]", e?.message ?? e)).finally(() => (posting = false));
  };
  setInterval(due, 30_000).unref?.();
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
    writing: progress.get(brandId) ?? null,
    writeError: lastError.get(brandId) ?? null,
    notes: listNotes(brandId),
    objects: OBJECTS,
    drafts: [...new Map([...listDrafts(brandId), ...(db.db.prepare("SELECT data FROM linkedin_drafts WHERE brand_id = ? AND status = 'scheduled'").all(brandId) as any[]).map(parseRow)].map((d) => [d.id, d])).values()],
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
    const origin = fromPage ? "manual" : "agent";
    if (!r.body?.text) {
      startDraft(bid(r), { origin, topicId: r.body?.topicId, notify: !!r.body?.notify || !fromPage });
      return void res.status(202).json({ started: true });
    }
    const d = await createOwnDraft(bid(r), r.body, origin);
    res.json(r.body?.notify || !fromPage ? await notifyDraft(d) : d);
  });
  e.patch(`${base}/drafts/:draftId`, async (r, res) => res.json(await editDraft(bid(r), did(r), r.body ?? {})));
  e.post(`${base}/drafts/:draftId/skip`, (r, res) => res.json(skipDraft(bid(r), did(r))));
  e.post(`${base}/drafts/:draftId/approve`, async (r, res) => res.json(await approveAndPost(bid(r), did(r), r.body?.contentHash, dashboardOnly(r), r.body?.scheduledAt)));
  e.post(`${base}/drafts/:draftId/unschedule`, (r, res) => {
    dashboardOnly(r);
    res.json(unschedule(bid(r), did(r)));
  });
  e.get(`${base}/calendar`, (r, res) => res.json(calendar(bid(r), String(r.query.from ?? ""), String(r.query.to ?? ""))));
  e.post(`${base}/drafts/:draftId/resolve`, (r, res) => {
    dashboardOnly(r);
    res.json(resolveUnknown(bid(r), did(r), r.body?.posted === true));
  });
}
