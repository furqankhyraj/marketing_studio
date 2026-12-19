// LinkedIn posts for a brand's owner (a personal profile) and for its company page, drafted and published by the server so they work with every
// other machine switched off.
//  - Every day at the set time, one short draft: topics alternate by day. A team of agents (linkedin-team.ts) searches the
//    web, chooses the story, writes and reviews; linkedin-core.ts checks every quote and figure against the articles, and
//    the server draws the image (linkedin-image.ts).
//  - Approval: the owner gets an email with the full text and image and approves, edits or skips in the dashboard.
//    Approving covers exactly that text, alt text, image and, when scheduled, time (contentHash); any edit clears it. API
//    and MCP tokens can draft and edit but never approve or schedule, and can't change a scheduled post.
//  - A post whose outcome is unknown (connection lost while posting) is never sent again on its own.
//  - The company page has its own settings, topics, drafts and connection, all stored under "<brand id>:page". Functions
//    here take either id. Until LinkedIn lets Studio post to the page, the owner posts approved page posts by hand.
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
import { addDays, atLocal, localDate, parseHm } from "./dailyjobs-core.ts";
import { dashboardOnly } from "./engage.ts";
import { dailyEmailOf, mailProvider, sendMail } from "./digest-email.ts";
import { fetchPublicText } from "./fetch-asset.ts";
import { moreSources, readStory, search } from "./web/news.ts";
import { pageText, politeGet } from "./web/read.ts";
import { askJson, llmAvailable } from "./llm.ts";
import { authorizeUrl, exchangeCode, exchangePageCode, LinkedInError, PAGE_SCOPES, publishImagePost, publishPagePost, redirectUri, SCOPES } from "./linkedin-api.ts";
import { buildPostPrompt, CASE_POST, PROFILE_PICTURE, PROFILE_POST, readerOf, VIEW_TITLE, CASE_RULES, checkPost, recentLooks, nextCase, cleanCard, cleanSettings, companyPath, contentHash, defaultSettings, MAX_TEXT, pageRules, parseFeed, POST_SYSTEM, STARTER_TOPICS, topicFor, weekday, type SourceText, type WrittenPost } from "./linkedin-core.ts";
import { nextTheme, OBJECTS, renderCard } from "./linkedin-image.ts";
import { checkPlan, researchJob, reviewJob, runRole, STRATEGY_SYSTEM, strategyPrompt, type Findings, type Plan, type Verdict } from "./linkedin-team.ts";
import { discussed, heat, hnUrl, parseHn, rankStories, RESEARCH_SYSTEM, researchPrompt, sameStory, type Story } from "./linkedin-trends.ts";
import { startJob } from "./core/jobs.ts";
import { registerApprovalSource } from "./approvals.ts";
import { asBrandOwner, claudeReady } from "./core/user-settings.ts";
import { limit } from "./core/limits.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const DAY = 86400_000;

/** Swappable in tests. */
export const deps = {
  ask: (system: string, user: string) => askJson(system, user, 16_000),
  agent: runRole,
  available: () => llmAvailable(),
  read: (url: string) => (url.startsWith("https://hn.algolia.com/api/") ? fetchPublicText(url) : politeGet(url).then((r) => r.body)), // feeds, and Hacker News' public API
  page: (url: string) => readStory(url).then((p) => p.text),
  site: (url: string) => politeGet(url).then((r) => pageText(r.body, undefined, true)), // a company's own page, all of it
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
const PAGE = ":page";
export const pageOf = (brandId: string) => brandId + PAGE;
const isPage = (id: string) => id.endsWith(PAGE);
const brandOf = (id: string) => (isPage(id) ? id.slice(0, -PAGE.length) : id);
const log = (id: string, action: string, detail: Record<string, unknown> = {}) => db.logEvent({ brandId: brandOf(id), action, detail: isPage(id) ? { ...detail, page: true } : detail });
const brandOr404 = (id: string): Brand => {
  const b = db.getBrand(brandOf(id));
  if (!b) throw httpErr(404, "Brand not found");
  return b;
};
export function settingsOf(brandId: string): LinkedInSettings {
  const r = db.db.prepare("SELECT data FROM linkedin_settings WHERE brand_id = ?").get(brandId) as { data: string } | undefined;
  return { ...defaultSettings(db.timezone() || "UTC", isPage(brandId)), ...(r ? JSON.parse(r.data) : {}) };
}
export function setSettings(brandId: string, body: any): LinkedInSettings {
  brandOr404(brandId);
  const s = cleanSettings(settingsOf(brandId), body, isPage(brandId));
  db.db.prepare("INSERT INTO linkedin_settings(brand_id, data) VALUES(?, ?) ON CONFLICT(brand_id) DO UPDATE SET data = excluded.data").run(brandId, JSON.stringify(s));
  log(brandId, "linkedin_settings", { enabled: s.enabled, time: s.time, topics: s.topics.map((t) => t.name) });
  return s;
}

interface Account { token: string; expiresAt: string; memberId: string; name: string; warned?: string }
function accountOf(brandId: string): Account | undefined {
  const r = db.db.prepare("SELECT * FROM linkedin_accounts WHERE brand_id = ?").get(brandId) as Record<string, string> | undefined;
  return r ? { token: r.token, expiresAt: r.expires_at, memberId: r.member_id, name: r.name ?? "", warned: r.warned ?? undefined } : undefined;
}
const usable = (a: Account | undefined, now = Date.now()) => !!a && Date.parse(a.expiresAt) > now;
/** LinkedIn wants a separate app for company pages. */
const app = (page: boolean) => ({
  clientId: db.getSetting(page ? "linkedinPageClientId" : "linkedinClientId") || process.env[page ? "LINKEDIN_PAGE_CLIENT_ID" : "LINKEDIN_CLIENT_ID"] || "",
  clientSecret: db.getSetting(page ? "linkedinPageClientSecret" : "linkedinClientSecret") || process.env[page ? "LINKEDIN_PAGE_CLIENT_SECRET" : "LINKEDIN_CLIENT_SECRET"] || "",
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
/** An image from the brand's library, as LinkedIn takes it. */
async function libraryImage(brandId: string, assetId: unknown) {
  const a = db.getAsset(String(assetId));
  if (!a || a.brandId !== brandId || a.kind !== "image") throw httpErr(404, "Image not found in this brand's library");
  return storeImage(await sharp(a.path).rotate().resize(2000, 2000, { fit: "inside", withoutEnlargement: true }).png().toBuffer());
}
const drawCard = async (id: string, card: LinkedInCard) => storeImage(await renderCard(card, { signature: settingsOf(id).signature, colors: brandOr404(id).brain?.colors }));
function imageBytes(d: LinkedInDraft): Buffer {
  const file = localPathForUrl(d.imageUrl);
  if (!file || !fs.existsSync(file)) throw httpErr(409, "The image file is gone. Change the image text to draw it again");
  return fs.readFileSync(file);
}

// ---------- writing ----------
/** Posts on the profile and on the company page, so neither repeats the other. */
const bothDrafts = (id: string, limit: number) => [...listDrafts(id, limit), ...listDrafts(isPage(id) ? brandOf(id) : pageOf(id), limit)];
const extraRules = (id: string) => (isPage(id) ? pageRules(settingsOf(id).page?.name || brandOr404(id).name, settingsOf(id).rules) : "");
const recentLines = (brandId: string) => bothDrafts(brandId, 14).map((d) => `${d.text.split("\n")[0].slice(0, 160)}${d.card ? ` (picture: ${d.card.layout}${d.card.object ? `, ${d.card.object}` : ""})` : ""}`);
const quiet = (what: string) => (e: any) => (console.warn(`[linkedin] ${what}: ${e?.message ?? e}`), []);
const readPage = (url: string) => deps.page(url).catch(() => "");
export interface Research { stories: Story[]; findings?: Findings; missed?: string } // missed: why the web wasn't searched
/** Current stories that fit the topic, strongest first. The researcher searches the web; if that can't run, the feeds are used alone. */
export async function research(brandId: string, topic: LinkedInTopic, now = new Date(), productPage = ""): Promise<Research> {
  const s = settingsOf(brandId);
  const before = bothDrafts(brandId, 60);
  const told = (title: string) => before.some((d) => d.trend && sameStory(d.trend.title, title));
  const used = new Set(before.flatMap((d) => [d.trend?.url ?? "", ...d.evidence.map((e) => d.sources.find((x) => x.id === e.sourceId)?.url ?? "")]).filter(Boolean));
  const lists = await Promise.all([...topic.feeds.map((f) => deps.read(f).then(parseFeed).catch(quiet(`feed ${f}`))), deps.read(hnUrl(now)).then(parseHn).catch(quiet("Hacker News"))]);
  // Studio's own news index adds stories from outside this topic's feeds
  lists.push(deps.news(`${topic.name} ${topic.brief}`, { days: 10, limit: 25, cover: 0.2 }).map((h) => ({ title: h.title, url: h.url, summary: h.snippet, at: h.at })));
  const stories = rankStories(lists.flat().filter((i) => !told(i.title)), used, now);
  const recent = recentLines(brandId);
  let missed: string;
  let searched = false;
  try {
    const findings = await deps.agent("researcher", { onSearch: () => (searched = true), ...researchJob({ topic, audience: readerOf(topic, s.audience), date: localDate(now, s.timezone), recent, stories, used, told, readable: async (u) => (await readPage(u)).length >= 400, extra: extraRules(brandId) }) });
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
  const ask = researchPrompt({ topic: topic.name, brief: topic.brief, audience: readerOf(topic, s.audience), product: topic.promote && { name: topic.promote.name, about: topic.promote.about || productPage.slice(0, 400) }, recent, stories });
  const r = await deps.ask(RESEARCH_SYSTEM + extraRules(brandId), ask).catch(quiet("research")) as any;
  const picks = (Array.isArray(r?.picks) ? r.picks : []).map((p: any) => stories.find((x) => x.id === p?.id)).filter((x: Story | undefined): x is Story => !!x).slice(0, 4).sort((a: Story, b: Story) => Number(discussed(b)) - Number(discussed(a)));
  // the topic's own feeds are the fallback: they're on subject even when nothing popular is
  return { missed, stories: picks.length > 1 ? picks : [...new Set<Story>([...picks, ...stories.filter((x) => x.summary).slice(0, 4)])] };
}
/** The company's own pages on this topic, those not used for longest first. */
async function ownPages(id: string, topic: LinkedInTopic): Promise<SourceText[]> {
  const past = listDrafts(id, 60);
  const ago = (url: string) => past.findIndex((d) => d.sources.some((s) => s.url === url)) + 1 || 999;
  const texts = await Promise.all([...(topic.pages ?? [])].sort((a, b) => ago(b) - ago(a)).slice(0, 3).map(async (url) => ({ url, text: (await deps.site(url).catch(() => "")).slice(0, 6000) })));
  const found = texts.filter((p) => p.text.length >= 200).map((p, i): SourceText => ({ id: `site${i + 1}`, kind: "site", title: p.url.replace(/^https:\/\//, ""), url: p.url, text: p.text }));
  if (!found.length) throw httpErr(409, `None of the company's pages for ${topic.name} could be read`);
  return found;
}
export interface Material { sources: SourceText[]; stories: Map<string, Story>; findings?: Findings; missed?: string } // stories: by source id
/** Today's material: the chosen stories' articles, the owner's notes, and the promoted product's page. */
const CASE_TITLE = "Owner's past project: ";
const caseTitle = (c: string) => CASE_TITLE + crypto.createHash("sha1").update(c).digest("hex").slice(0, 10);
export async function gatherSources(brandId: string, topic: LinkedInTopic, now = new Date()): Promise<Material> {
  if (topic.cases?.length) { // "Our work": one past project, no news
    const used = bothDrafts(brandId, 60).flatMap((d) => d.sources.filter((x) => x.title.startsWith(CASE_TITLE)).map((x) => topic.cases!.find((c) => x.title === caseTitle(c)) ?? ""));
    const c = topic.cases[nextCase(topic.cases, used)];
    return { sources: [{ id: "note1", kind: "note", title: caseTitle(c), text: `${c}\n\n${CASE_RULES}` }], stories: new Map() };
  }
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
  const views = (topic.views ?? []).map((v, i): SourceText => ({ id: `view${i + 1}`, kind: "note", title: `${VIEW_TITLE}${topic.name}`, text: v })); // the owner's standing takes: where the post's opinion comes from
  const sources = [...news, ...notes, ...(isPage(brandId) ? await ownPages(brandId, topic) : []), ...(news.length || notes.length ? views : [])];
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
  step(topic.cases?.length ? "Choosing a past project" : "Searching the web for what people are talking about");
  const m = await gatherSources(brandId, topic, now);
  const { sources } = m;
  if (!sources.some((x) => x.kind !== "product")) throw httpErr(409, `No fresh ${topic.name} material: no readable article from the last days was found, and there are no notes`);
  if (topic.promote && !sources.some((x) => x.kind === "product")) throw httpErr(409, `${topic.promote.url} couldn't be read, so ${topic.promote.name} can't be described from its own page`);
  const recent = recentLines(brandId);
  const extra = extraRules(brandId);
  const looks = recentLooks(listDrafts(brandId, 10).flatMap((d) => d.card ?? []).slice(0, 4)); // the last 4 designs: with stock icons out, 4 of 8 layouts stay free
  const theme = nextTheme(listDrafts(brandId, 10).find((d) => d.card?.theme)?.card?.theme); // nor the same colours

  step("Choosing the story and the angle");
  let plan: Plan | undefined;
  let problem: string | undefined;
  for (let i = 0; i < 3 && !plan; i++) ({ plan, problem } = checkPlan(await deps.ask(STRATEGY_SYSTEM + extra, strategyPrompt({ topic, audience: readerOf(topic, s.audience), date, sources, recent, findings: m.findings, problem })), sources, !!topic.promote && !i));
  if (!plan) throw httpErr(502, `Couldn't plan the post: ${problem}`);

  let problems: string[] = [];
  let last: unknown;
  let best: Finished | undefined; // true to its sources: used if a rewrite goes wrong
  let rewrites = 0;
  let others: Picture[] = []; // the pictures that weren't chosen, for the owner to swap in
  for (let attempt = 0, reviews = 0; attempt < 6 && reviews < REVIEWS && !(attempt >= 3 && !reviews); attempt++) {
    step(attempt ? "Improving the post" : "Writing the post and drawing the picture");
    last = await deps.ask(POST_SYSTEM + (topic.cases?.length ? CASE_POST : extra ? "" : PROFILE_POST) + (extra ? "" : PROFILE_PICTURE) + extra, buildPostPrompt({ topic, audience: readerOf(topic, s.audience), date, sources, recent, plan, last, problems, looks }));
    const r = checkPost(last, { sources, topic, mention: plan.mention, company: !!extra, recent: attempt < 2 ? looks : undefined }); // a look-alike picture gets one more try, then a post beats no post
    if (!r.post) {
      problems = r.problems;
      continue;
    }
    for (const p of r.post.pictures) p.card.theme ??= theme;
    const images = await Promise.all(r.post.pictures.map((p) => renderCard(p.card, { signature: s.signature, colors: b.brain?.colors })));
    const done: Finished = { ...m, others, post: r.post, plan, image: images[0], rewrites };
    step("Reviewing the post and the picture");
    reviews++;
    let v: Verdict;
    try {
      v = await deps.agent("reviewer", reviewJob({ post: r.post, tags: r.post.tags ?? plan.tags, topic, audience: readerOf(topic, s.audience), sources, extra, images: await Promise.all(images.map((i) => sharp(i).resize(720).jpeg({ quality: 85 }).toBuffer())) }));
    } catch (e: any) {
      const why = String(e?.message ?? e).slice(0, 200);
      console.warn(`[linkedin] review: ${why}`);
      if (best) return best;
      if (problems.length && rewrites) throw httpErr(502, `The reviewer found mistakes and couldn't check the correction: ${why}`);
      return { ...done, unreviewed: why };
    }
    // a picture that doesn't show the post's subject is never used; if none does, the pictures are drawn again
    const fits = (i: number) => !v.misleading.includes(i) && !(v.offTopic ?? []).includes(i);
    if (!fits(v.best)) v = { ...v, best: images.findIndex((_, i) => fits(i)) };
    if (v.best < 0) {
      problems = [...v.wrong, "None of the pictures shows this post's subject: a reader who sees only the picture must know what the post is about. Draw new pictures of the post's own subject.", ...v.weak];
      last = { ...(last as object), cards: [] };
      rewrites++;
      continue;
    }
    done.review = v;
    if (images.length > 1) others = r.post.pictures.map((p, i) => ({ ...p, image: images[i] })).filter((_, i) => i !== v.best && fits(i));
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
  brandOr404(brandId);
  const s = settingsOf(brandId);
  const now = o.now ?? new Date();
  const date = localDate(now, s.timezone);
  const topic = o.topicId ? s.topics.find((t) => t.id === o.topicId) : topicFor(s.topics, date, s.days);
  if (!topic) throw httpErr(400, o.topicId ? "No such topic" : "Add at least one topic first");
  if (progress.has(brandId)) throw httpErr(409, "A post is already being written");
  const since = nowIso();
  progress.set(brandId, { step: "Starting", since });
  lastError.delete(brandId);
  try {
    return await draftFrom(brandId, topic, date, o.origin, await writePost(brandId, topic, date, now, (step) => progress.set(brandId, { step, since })));
  } finally {
    progress.delete(brandId);
  }
}
async function draftFrom(brandId: string, topic: LinkedInTopic, date: string, origin: LinkedInDraft["origin"], f: Finished): Promise<LinkedInDraft> {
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
    id: nanoid(12), brandId, date, topicId: topic.id, topicName: topic.name, text: `${post.text}\n\n${(post.tags ?? plan.tags).map((t) => `#${t}`).join(" ")}`, altText: post.altText, card: post.card, ...(await storeImage(f.image)), pictures: await Promise.all((f.others.length ? [{ card: post.card, altText: post.altText, image: f.image }, ...f.others] : []).map(async (p) => ({ card: p.card, altText: p.altText, imageUrl: (await storeImage(await sharp(p.image).resize(432).png().toBuffer())).imageUrl }))), hooks: post.hooks,
    sources: sources.filter((x) => cited.has(x.id)).map(({ text: _t, ...x }) => x), evidence: post.evidence, warnings,
    ...(story ? { trend: { title: story.title, url: story.url, why: heat(story), discussion: story.discussion } } : {}), origin,
    team: { research: f.findings?.summary, considered: [...new Map([...stories.values()].map((x) => [x.url, { title: x.title, url: x.url }])).values()], angle: plan.angle, why: plan.why, review: f.review?.checked, rewrites: f.rewrites }, status: "pending", contentHash: "", createdAt: at, updatedAt: at,
  });
  log(brandId, "linkedin_drafted", { draftId: d.id, topic: topic.name, origin });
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
  // the owner's own picture (a blog's cover, say) from the brand library, or a card the server draws
  const card = body?.assetId ? undefined : cleanCard(body?.card);
  const altText = String(body?.altText ?? "").trim().slice(0, 400) || card?.headline || "";
  if (!card && !altText) throw httpErr(400, "Describe the picture in altText");
  const suggestedAt = cleanSuggested(body?.suggestedAt);
  const at = nowIso();
  const d = save({
    id: nanoid(12), brandId, date: localDate(new Date(), settingsOf(brandId).timezone), text, altText, card, ...(card ? await drawCard(brandId, card) : await libraryImage(b.id, body.assetId)), hooks: [], sources: (Array.isArray(body?.sourceUrls) ? body.sourceUrls : []).filter((u: unknown) => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 10).map((url: string, i: number) => ({ id: `link${i + 1}`, kind: "news" as const, title: url.slice(0, 200), url: url.slice(0, 600) })),
    evidence: [], warnings: ["Written outside Studio: its facts weren't checked"], origin, status: "pending", ...(suggestedAt ? { suggestedAt } : {}), contentHash: "", createdAt: at, updatedAt: at,
  });
  log(brandId, "linkedin_drafted", { draftId: d.id, origin });
  return d;
}

// ---------- review ----------
/** A time Studio suggests for the post. The owner approves it with one tap or picks another; it isn't part of what they approve
 *  until they do (approveAndPost checks the time it is given). null or "" clears it. */
const cleanSuggested = (v: unknown): string | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  if (!Number.isFinite(t) || t < Date.now() + 60_000) throw httpErr(400, "The suggested time must be in the future");
  if (t > Date.now() + MAX_AHEAD_DAYS * DAY) throw httpErr(400, `The suggested time must be within ${MAX_AHEAD_DAYS} days`);
  return new Date(t).toISOString();
};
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
  if (body && "suggestedAt" in body) patch.suggestedAt = cleanSuggested(body.suggestedAt);
  if (body?.assetId) {
    Object.assign(patch, await libraryImage(b.id, body.assetId), { card: undefined });
  } else if (body?.card) {
    const card = cleanCard(body.card);
    Object.assign(patch, await drawCard(brandId, card), { card });
  }
  // read again: drawing took a moment, and the post may have been approved meanwhile
  const d = getDraft(brandId, id);
  if (!OPEN.includes(d.status)) throw httpErr(409, "This post can't be edited any more");
  const before = d.contentHash;
  Object.assign(d, patch, { status: "pending", error: undefined });
  if (contentHash(d) !== before) d.approval = undefined;
  log(brandId, "linkedin_edited", { draftId: id, fields: Object.keys(patch) });
  return save(d);
}
export function skipDraft(brandId: string, id: string): LinkedInDraft {
  const d = getDraft(brandId, id);
  if (!["pending", "failed", "unknown"].includes(d.status)) throw httpErr(409, "This post can't be skipped any more");
  d.status = "skipped";
  d.approval = undefined;
  log(brandId, "linkedin_skipped", { draftId: id });
  return save(d);
}

const MAX_AHEAD_DAYS = 60;
const LATE_MS = 2 * 3600_000;
const sameImage = (d: LinkedInDraft, image: Buffer) => crypto.createHash("sha256").update(image).digest("hex") === d.imageSha;
/** Moves a post on only if nobody else did: one winner, even with two taps or two server processes. */
const claim = (next: LinkedInDraft, from: LinkedInDraft) =>
  !!db.db.prepare("UPDATE linkedin_drafts SET status = ?, data = ? WHERE id = ? AND status = ? AND json_extract(data, '$.contentHash') = ? AND coalesce(json_extract(data, '$.remindedAt'), '') = ?").run(next.status, JSON.stringify(next), from.id, from.status, from.contentHash, from.remindedAt ?? '').changes;

/** Approve exactly the version the owner was looking at: post it now, or at the time they chose. A company page that isn't
 *  connected gets its post from the owner's own hands: it waits as "ready", with a reminder at the chosen time. */
export async function approveAndPost(brandId: string, id: string, seenHash: unknown, by: string, at?: unknown): Promise<LinkedInDraft> {
  const d = getDraft(brandId, id);
  if (!OPEN.includes(d.status)) throw httpErr(409, d.status === "posted" ? "Already posted" : d.status === "scheduled" ? "Already scheduled" : "This post can't be approved");
  if (typeof seenHash !== "string" || seenHash !== d.contentHash) throw httpErr(409, "This post changed since you opened it. Read the new version, then approve");
  const a = accountOf(brandId);
  const byHand = isPage(brandId) && !usable(a);
  if (!a && !byHand) throw httpErr(409, "Connect LinkedIn first");
  if (!byHand && !usable(a)) throw httpErr(409, "The LinkedIn connection has expired. Reconnect, then approve");
  const image = imageBytes(d);
  if (!sameImage(d, image) || contentHash(d) !== seenHash) throw httpErr(409, "The image file doesn't match this post. Change the image text to draw it again");
  let scheduledAt: string | undefined;
  if (at !== undefined && at !== null && at !== "") {
    const t = typeof at === "string" ? Date.parse(at) : NaN;
    if (!Number.isFinite(t) || t < Date.now() + 60_000) throw httpErr(400, "Choose a time in the future");
    if (t > Date.now() + MAX_AHEAD_DAYS * DAY) throw httpErr(400, `Choose a time within ${MAX_AHEAD_DAYS} days`);
    if (!byHand && t >= Date.parse(a!.expiresAt)) throw httpErr(409, `The LinkedIn connection ends on ${a!.expiresAt.slice(0, 10)}, before that time. Reconnect first, then schedule`);
    scheduledAt = new Date(t).toISOString();
  }
  const next: LinkedInDraft = { ...d, scheduledAt, error: undefined, updatedAt: nowIso() };
  next.contentHash = contentHash(next); // with the time, when there is one
  next.approval = { by, at: nowIso(), contentHash: next.contentHash };
  next.status = byHand ? "ready" : scheduledAt ? "scheduled" : "publishing";
  if (!claim(next, d)) throw httpErr(409, "This post is already being handled");
  log(brandId, scheduledAt ? "linkedin_scheduled" : "linkedin_approved", { draftId: id, by, contentHash: next.contentHash, scheduledAt });
  return next.status === "publishing" ? publish(a!, next, image) : next;
}
const WORKDAYS = [1, 2, 3, 4, 5]; // a post a day: any working day, plus the drafting days (a page drafted on Tue/Thu still posts daily from its queue)
/** Where an approved post goes when the owner doesn't pick a time (owner, 18 Dec 2026: "I approve, Studio picks the slot, one post a day"):
 *  the suggested time if it is still free, else 2 hours after the drafting time on the next working or drafting day that has no other post. */
export function nextSlot(brandId: string, d: Pick<LinkedInDraft, "id" | "suggestedAt">, now = new Date()): string {
  const s = settingsOf(brandId);
  const taken = new Set(listDrafts(brandId, 60).filter((x) => x.id !== d.id && ["scheduled", "publishing", "posted", "ready"].includes(x.status)).map((x) => localDate(new Date(x.scheduledAt ?? x.postedAt ?? x.approval?.at ?? x.updatedAt), s.timezone)));
  const soon = now.getTime() + 10 * 60_000;
  if (d.suggestedAt && Date.parse(d.suggestedAt) > soon && !taken.has(localDate(new Date(d.suggestedAt), s.timezone))) return d.suggestedAt;
  const hm = parseHm(s.time, "08:00");
  const at = { h: Math.min(hm.h + 2, 21), mi: hm.mi };
  const today = localDate(now, s.timezone);
  for (let i = 0; i < 21; i++) {
    const date = addDays(today, i);
    const t = atLocal(date, at, s.timezone);
    if (t.getTime() > soon && (s.days.includes(weekday(date)) || WORKDAYS.includes(weekday(date))) && !taken.has(date)) return t.toISOString();
  }
  return atLocal(addDays(today, 1), at, s.timezone).toISOString();
}

// ---------- the one approvals inbox ----------
/** A draft by id alone, for the inbox; hidden when it belongs to someone else's brand. */
function draftById(id: string): LinkedInDraft {
  const r = db.db.prepare("SELECT data FROM linkedin_drafts WHERE id = ?").get(id);
  const d = r ? parseRow(r) : undefined;
  if (!d || !db.canSeeBrand(brandOf(d.brandId))) throw httpErr(404, "Draft not found");
  return d;
}
registerApprovalSource({
  id: "linkedin",
  brand: true,
  ownEmail: true, // LinkedIn already emails each draft to the owner
  pending: () =>
    db.listBrands().flatMap((b) =>
      [b.id, pageOf(b.id)].flatMap((bid) =>
        (db.db.prepare("SELECT data FROM linkedin_drafts WHERE brand_id = ? AND status = 'pending' ORDER BY created_at").all(bid) as any[]).map(parseRow).map((d) => {
          const page = isPage(d.brandId);
          const a = accountOf(d.brandId);
          const notConnected = !usable(a);
          return {
            source: "linkedin", id: d.id, brandId: b.id, kind: "publish" as const,
            title: `${page ? "LinkedIn company page" : "LinkedIn"}: ${d.topicName ?? d.text.split("\n")[0].slice(0, 80)}`,
            text: `${d.text}${d.altText ? `\n\nImage description: ${d.altText}` : ""}`,
            imageUrls: d.imageUrl ? [d.imageUrl] : [],
            warning: notConnected
              ? page ? "The company page isn't connected. Approving saves it for you to post yourself" : "LinkedIn isn't connected for this brand. Connect it on the LinkedIn page"
              : `Approving schedules it for ${new Date(nextSlot(d.brandId, d)).toLocaleString("en-GB", { timeZone: settingsOf(d.brandId).timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (${settingsOf(d.brandId).timezone}), the next free day. To choose another time, use the LinkedIn page`,
            contentHash: d.contentHash, createdAt: d.createdAt, detailUrl: "/linkedin", canSendBack: false,
          };
        }),
      ),
    ),
  approve: async (id, seen, by) => {
    const d = draftById(id);
    return approveAndPost(d.brandId, d.id, seen, by, usable(accountOf(d.brandId)) ? nextSlot(d.brandId, d) : undefined); // one post a day, in the next free slot
  },
  reject: (id) => {
    const d = draftById(id);
    return skipDraft(d.brandId, d.id);
  },
});

/** The owner posted an approved page post by hand. */
export function markPosted(brandId: string, id: string): LinkedInDraft {
  const d = getDraft(brandId, id);
  const next: LinkedInDraft = { ...d, status: "posted", postedAt: nowIso(), updatedAt: nowIso() };
  if (d.status !== "ready" || !claim(next, d)) throw httpErr(409, "This post isn't waiting to be posted");
  log(brandId, "linkedin_posted", { draftId: id, byHand: true });
  return next;
}
/** Sends a post that this process has claimed ("publishing"). */
async function publish(a: Account, d: LinkedInDraft, image: Buffer): Promise<LinkedInDraft> {
  try {
    const urn = await (isPage(d.brandId) ? publishPagePost : publishImagePost)(a, { text: d.text, altText: d.altText, image });
    Object.assign(d, { status: "posted", postedAt: nowIso(), postUrn: urn || undefined, postUrl: urn ? `https://www.linkedin.com/feed/update/${urn}/` : undefined });
    log(d.brandId, "linkedin_posted", { draftId: d.id, urn });
  } catch (e: any) {
    const unsure = !(e instanceof LinkedInError) || e.unsure;
    Object.assign(d, { status: unsure ? "unknown" : "failed", ...(unsure ? {} : { approval: undefined, scheduledAt: undefined }), error: `${e?.message ?? e}${unsure ? " It may have been posted: check LinkedIn before trying again." : ""}`.slice(0, 500) });
    log(d.brandId, "linkedin_post_failed", { draftId: d.id, error: d.error });
  }
  return save(d);
}
/** Back to waiting; it needs a new approval to go out. */
export function unschedule(brandId: string, id: string): LinkedInDraft {
  const d = getDraft(brandId, id);
  const next: LinkedInDraft = { ...d, status: "pending", scheduledAt: undefined, remindedAt: undefined, approval: undefined, updatedAt: nowIso() };
  next.contentHash = contentHash(next);
  if (!["scheduled", "ready"].includes(d.status) || !claim(next, d)) throw httpErr(409, "This post isn't scheduled any more");
  log(brandId, "linkedin_unscheduled", { draftId: id });
  return next;
}
/** Posts whose approved time has come. Anything that no longer matches its approval goes back to the owner instead. */
export async function publishDue(now = new Date()) {
  if (workerMode()) return;
  for (const r of db.db.prepare("SELECT data FROM linkedin_drafts WHERE status IN ('scheduled', 'ready')").all() as any[]) {
    const d = parseRow(r);
    const late = now.getTime() - Date.parse(d.scheduledAt ?? "");
    if (late < 0) continue;
    if (!db.getBrand(brandOf(d.brandId))) continue;
    if (d.status === "ready") {
      if (d.scheduledAt && !d.remindedAt) await remind(d);
      continue;
    }
    const a = accountOf(d.brandId);
    let image: Buffer | undefined;
    try { image = imageBytes(d); } catch { /* reported below */ }
    const why = !(late <= LATE_MS) ? "Studio was off at the scheduled time, so it wasn't posted late."
      : !usable(a, now.getTime()) ? "LinkedIn wasn't connected at the scheduled time."
      : !image || !sameImage(d, image) || contentHash(d) !== d.approval?.contentHash ? "It no longer matched the version you approved."
      : "";
    const next: LinkedInDraft = why ? { ...d, status: "failed", error: `${why} Approve it again to post it.`, scheduledAt: undefined, approval: undefined, updatedAt: nowIso() } : { ...d, status: "publishing", updatedAt: nowIso() };
    if (!claim(next, d)) continue;
    const done = why ? save(next) : await publish(a!, next, image!);
    if (done.status !== "posted") await mailOwner(d.brandId, "A scheduled LinkedIn post needs you", `<p>${esc(done.error ?? "")}</p>${button(pageUrl(d.brandId, d.id), "Open the post")}`, `${done.error}\n\n${pageUrl(d.brandId, d.id)}`);
  }
}
async function remind(d: LinkedInDraft) {
  const next = { ...d, remindedAt: nowIso() };
  if (!claim(next, d)) return;
  const url = pageUrl(d.brandId, d.id);
  const err = await mailOwner(
    d.brandId,
    `Time to post on the company page: ${d.text.split("\n")[0].slice(0, 80)}`,
    `<p>You approved this post for now. Open it to copy the text, download the image and go to the page.</p>${button(url, "Open the post")}<img src="${esc(d.imageUrl)}" alt="${esc(d.altText)}" width="560" style="width:100%;height:auto;border-radius:8px"><div style="white-space:pre-wrap;margin-top:20px">${esc(d.text)}</div>`,
    `You approved this post for now. Open it to copy the text and download the image: ${url}\n\n${d.text}`,
  );
  const cur = getDraft(d.brandId, d.id);
  if (err && cur.status === "ready") save({ ...cur, notifyError: err });
}
/** Scheduled and posted LinkedIn posts between two moments, the company page's included. */
export function calendar(brandId: string, from: string, to: string): LinkedInCalendarItem[] {
  return (db.db.prepare("SELECT data FROM linkedin_drafts WHERE brand_id IN (?, ?) AND status IN ('ready', 'scheduled', 'publishing', 'posted') ORDER BY created_at DESC LIMIT 500").all(brandId, pageOf(brandId)) as any[])
    .map(parseRow)
    .map((d) => ({ id: d.id, status: d.status, at: d.postedAt ?? d.scheduledAt ?? d.updatedAt, title: d.text.split("\n")[0].slice(0, 120), page: isPage(d.brandId) }))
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
const pageUrl = (brandId: string, draftId?: string) => `${HOSTED ? SERVER_URL : WEB_URL}/linkedin?brand=${encodeURIComponent(brandOf(brandId))}${isPage(brandId) ? "&on=page" : ""}${draftId ? `&draft=${encodeURIComponent(draftId)}` : ""}`;
const recipients = (id: string): string[] => {
  const own = settingsOf(id).notifyEmails;
  return own.length ? own : isPage(id) ? recipients(brandOf(id)) : dailyEmailOf(brandOr404(id)).to;
};
const button = (href: string, label: string) => `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#0a66c2;color:#fff;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block">${label}</a></p>`;
const mailBody = (inner: string) => `<div style="font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:#1b1f24;max-width:560px;margin:auto">${inner}</div>`;
async function mailOwner(id: string, subject: string, html: string, text: string): Promise<string | undefined> {
  const to = recipients(id);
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
  const url = pageUrl(d.brandId, d.id);
  const what = isPage(d.brandId) ? "company page" : "LinkedIn";
  const tz = settingsOf(d.brandId).timezone;
  const sug = d.suggestedAt ? `Suggested time: ${new Date(d.suggestedAt).toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} (${tz}). Approving schedules it then, unless you pick another time.` : "";
  const about = d.trend ? `<p style="color:#5b6470;font-size:14px">Why this story: ${esc(d.trend.why)}.</p>` : "";
  const src = d.sources.filter((s) => s.url).map((s) => `<li><a href="${esc(s.url!)}">${esc(s.title)}</a></li>`).join("");
  const err = await mailOwner(
    d.brandId,
    `Approve ${isPage(d.brandId) ? "the company page" : "today's LinkedIn"} post: ${d.text.split("\n")[0].slice(0, 90)}`,
    `<p>Your ${esc(d.topicName ?? "")} ${what} post is ready. It isn't posted until you approve it.</p>${sug ? `<p><b>${esc(sug)}</b></p>` : ""}${button(url, "Approve, edit or skip")}<img src="${esc(d.imageUrl)}" alt="${esc(d.altText)}" width="560" style="width:100%;height:auto;border-radius:8px"><div style="white-space:pre-wrap;margin-top:20px">${esc(d.text)}</div>${about}${src ? `<p style="margin-top:24px"><b>Sources</b></p><ul>${src}</ul>` : ""}${button(url, "Approve, edit or skip")}`,
    `Your ${what} post is ready. It isn't posted until you approve it.${sug ? `\n\n${sug}` : ""}\n\nApprove, edit or skip: ${url}\n\nImage: ${d.imageUrl}\n\n${d.text}\n\nSources:\n${d.sources.map((s) => `- ${s.title} ${s.url ?? ""}`).join("\n")}`,
  );
  const cur = getDraft(d.brandId, d.id);
  Object.assign(cur, err ? { notifyError: err } : { notifiedAt: nowIso(), notifyError: undefined });
  return save(cur);
}

/** Days before expiry at which the owner is told to reconnect (0 = it has expired). */
export const WARN_DAYS = [10, 3, 0];
async function warnExpiry(id: string, now: Date) {
  const a = accountOf(id);
  if (!a) return;
  const left = (Date.parse(a.expiresAt) - now.getTime()) / DAY;
  const stage = [...WARN_DAYS].reverse().find((d) => left <= d);
  if (stage === undefined || (a.warned !== undefined && Number(a.warned) <= stage)) return;
  const url = pageUrl(id);
  const line = stage === 0 ? "Your LinkedIn connection has expired. Approved posts can't go out until you reconnect." : `Your LinkedIn connection ends on ${a.expiresAt.slice(0, 10)}. Reconnect before then: it takes one tap while the old connection still works.`;
  const err = await mailOwner(id, stage === 0 ? "LinkedIn has disconnected: reconnect to keep posting" : `Reconnect LinkedIn by ${a.expiresAt.slice(0, 10)}`, `<p>${line}</p>${button(url, "Reconnect LinkedIn")}`, `${line}\n\n${url}`);
  if (!err) db.db.prepare("UPDATE linkedin_accounts SET warned = ? WHERE brand_id = ?").run(String(stage), id);
}

// ---------- daily run ----------
export async function linkedinTick(now = new Date()) {
  if (workerMode()) return;
  // a process that stopped mid-post leaves "publishing" behind: nobody knows whether LinkedIn got it
  for (const r of db.db.prepare("SELECT data FROM linkedin_drafts WHERE status = 'publishing'").all() as any[]) {
    const d = parseRow(r);
    if (now.getTime() - Date.parse(d.updatedAt) > 10 * 60_000) save({ ...d, status: "unknown", error: "Studio stopped while posting. It may have been posted: check LinkedIn before trying again." });
  }
  for (const id of db.listBrands().flatMap((b) => [b.id, pageOf(b.id)])) {
    await warnExpiry(id, now).catch((e) => console.warn(`[linkedin] ${id} expiry notice: ${e?.message ?? e}`));
    const s = settingsOf(id);
    if (!s.enabled) continue;
    const date = localDate(now, s.timezone);
    if (!s.days.includes(weekday(date))) continue;
    if (now < atLocal(date, parseHm(s.time, "08:00"), s.timezone)) continue;
    if (!claudeReady(isPage(id) ? id.slice(0, -PAGE.length) : id, deps.available)) continue; // waits, without using up today's tries, until someone adds a token
    db.db.prepare("INSERT OR IGNORE INTO linkedin_runs(brand_id, date) VALUES(?, ?)").run(id, date);
    // claimed in the database, so two processes (a rolling deploy) never write two posts
    const t = now.getTime();
    if (!db.db.prepare("UPDATE linkedin_runs SET attempts = attempts + 1, last_at = ? WHERE brand_id = ? AND date = ? AND done = 0 AND attempts < ? AND last_at <= ?").run(t, id, date, limit("brands.linkedinTries"), t - limit("brands.linkedinRetryMinutes") * 60_000).changes) continue;
    try {
      const d = await asBrandOwner(isPage(id) ? id.slice(0, -PAGE.length) : id, () => createDraft(id, { origin: "daily", now }));
      db.db.prepare("UPDATE linkedin_runs SET done = 1, error = NULL WHERE brand_id = ? AND date = ?").run(id, date);
      await notifyDraft(d);
    } catch (e: any) {
      const msg = String(e?.message ?? e).slice(0, 400);
      console.warn(`[linkedin] ${id}: ${msg}`);
      db.db.prepare("UPDATE linkedin_runs SET error = ? WHERE brand_id = ? AND date = ?").run(msg, id, date);
      const n = (db.db.prepare("SELECT attempts FROM linkedin_runs WHERE brand_id = ? AND date = ?").get(id, date) as { attempts: number }).attempts;
      if (n >= limit("brands.linkedinTries")) await mailOwner(id, isPage(id) ? "No company page draft today" : "No LinkedIn draft today", `<p>Studio couldn't write today's post after ${n} tries: ${esc(msg)}</p>${button(pageUrl(id), "Open LinkedIn posts")}`, `Studio couldn't write today's post: ${msg}\n\n${pageUrl(id)}`);
    }
  }
}
let busy = false;
export function startLinkedIn() {
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await db.outsideUser(() => linkedinTick());
    } finally {
      busy = false;
    }
  };
  let posting = false;
  const due = async () => {
    if (posting) return;
    posting = true;
    try {
      await db.outsideUser(() => publishDue());
    } finally {
      posting = false;
    }
  };
  startJob({ name: "linkedin-publish", label: "LinkedIn: publish due posts", everyMs: 30_000, skipsOnRenderPc: true, logTag: "linkedin" }, due);
  startJob({ name: "linkedin-draft", label: "LinkedIn: daily drafts and expiry notices", everyMs: 5 * 60_000, firstMs: 60_000, skipsOnRenderPc: true, logTag: "linkedin" }, tick);
}

// ---------- routes ----------
export function view(brandId: string) {
  const b = brandOr404(brandId);
  const a = accountOf(brandId);
  const s = settingsOf(brandId);
  const page = isPage(brandId);
  const k = app(page);
  const path = companyPath(s.page?.url ?? "");
  const run = db.db.prepare("SELECT attempts, done, error FROM linkedin_runs WHERE brand_id = ? AND date = ?").get(brandId, localDate(new Date(), s.timezone)) as Record<string, any> | undefined;
  return {
    settings: s,
    starterTopics: page ? [] : STARTER_TOPICS,
    page: page ? { name: s.page?.name || b.name, adminUrl: path ? `https://www.linkedin.com/company/${path}/admin/` : undefined } : null,
    byHand: page && !usable(a), // approved posts wait for the owner to post them
    appReady: !!k.clientId && !!k.clientSecret,
    redirectUri: redirectUri(),
    scopes: page ? PAGE_SCOPES : SCOPES,
    account: a ? { name: a.name, expiresAt: a.expiresAt, daysLeft: Math.max(0, Math.floor((Date.parse(a.expiresAt) - Date.now()) / DAY)), expired: Date.parse(a.expiresAt) <= Date.now() } : null,
    mailReady: deps.mailReady(),
    notifyTo: recipients(brandId),
    llm: deps.available(),
    today: run ? { attempts: run.attempts, done: !!run.done, error: run.error ?? undefined } : null,
    writing: progress.get(brandId) ?? null,
    writeError: lastError.get(brandId) ?? null,
    notes: listNotes(brandId),
    objects: OBJECTS,
    drafts: [...new Map([...listDrafts(brandId), ...(db.db.prepare("SELECT data FROM linkedin_drafts WHERE brand_id = ? AND status IN ('scheduled', 'ready')").all(brandId) as any[]).map(parseRow)].map((d) => [d.id, d])).values()],
  };
}

export function registerLinkedInRoutes(e: Express) {
  registerAccountRoutes(e);
  registerPostRoutes(e, "/api/brands/:id/linkedin", (id) => id);
  registerPostRoutes(e, "/api/brands/:id/linkedin-page", pageOf);
}
const userId = (r: Request) => String((r as any).user?.id ?? "");
/** The page's number, which the API needs. Kept with the connection, so a later settings change can't redirect approved posts. */
function pageNumber(id: string): string {
  const n = companyPath(settingsOf(id).page?.url ?? "") ?? "";
  if (!/^\d+$/.test(n)) throw httpErr(409, "Save the page's address from its admin screen first: it has the page's number, like linkedin.com/company/1234567/admin");
  return n;
}
function registerAccountRoutes(e: Express) {
  // the Studio's LinkedIn app keys: dashboard only, Studio owner only (accounts.ts), never returned
  e.put("/api/linkedin/app", (r, res) => {
    dashboardOnly(r);
    const id = String(r.body?.clientId ?? "").trim();
    const secret = String(r.body?.clientSecret ?? "").trim();
    if (!id || !secret) throw httpErr(400, "Enter both the Client ID and the Client Secret");
    const page = r.body?.page === true;
    db.setSetting(page ? "linkedinPageClientId" : "linkedinClientId", id.slice(0, 200));
    db.setSetting(page ? "linkedinPageClientSecret" : "linkedinClientSecret", secret.slice(0, 400));
    res.json({ ok: true });
  });
  // Needs the signed-in browser that started it: otherwise someone could be tricked into linking their profile to
  // another person's brand. One use, 15 minutes.
  e.get("/api/linkedin/callback", async (r, res) => {
    if (HOSTED && (r as any).principal !== "session") throw httpErr(403, "Open this from the dashboard");
    const q = (k: string) => (typeof r.query[k] === "string" ? String(r.query[k]) : "");
    const st = db.db.prepare("SELECT * FROM linkedin_states WHERE state = ?").get(q("state")) as { brand_id: string; user_id: string; expires_at: number } | undefined;
    db.db.prepare("DELETE FROM linkedin_states WHERE state = ?").run(q("state"));
    if (!st || st.expires_at < Date.now() || st.user_id !== userId(r) || !db.getBrand(brandOf(st.brand_id))) return void res.status(400).type("text").send("This sign-in link has expired. Go back to Studio and press Connect again.");
    const back = (k: string, v: string) => res.redirect(`${pageUrl(st.brand_id)}&${k}=${encodeURIComponent(v)}`);
    if (!q("code")) return void back("error", q("error_description") || q("error") || "LinkedIn sent no sign-in code");
    try {
      const page = isPage(st.brand_id);
      const k = app(page);
      const a = page ? { ...(await exchangePageCode(q("code"), k.clientId, k.clientSecret)), memberId: pageNumber(st.brand_id), name: settingsOf(st.brand_id).page!.name } : await exchangeCode(q("code"), k.clientId, k.clientSecret);
      db.db.prepare("INSERT OR REPLACE INTO linkedin_accounts(brand_id, token, expires_at, member_id, name, warned) VALUES(?, ?, ?, ?, ?, NULL)").run(st.brand_id, a.token, a.expiresAt, a.memberId, a.name);
      log(st.brand_id, "linkedin_connected", { name: a.name, expiresAt: a.expiresAt });
      back("connected", "1");
    } catch (err: any) {
      back("error", String(err?.message ?? err).slice(0, 300));
    }
  });
}
function registerPostRoutes(e: Express, base: string, key: (brandId: string) => string) {
  const bid = (r: Request) => {
    if (isPage(String(r.params.id))) throw httpErr(404, "Brand not found");
    return key(brandOr404(String(r.params.id)).id);
  };
  const did = (r: Request) => String(r.params.draftId);
  e.get(base, (r, res) => res.json(view(bid(r))));
  e.patch(base, (r, res) => {
    setSettings(bid(r), r.body ?? {});
    res.json(view(bid(r)));
  });
  e.post(`${base}/connect`, (r, res) => {
    dashboardOnly(r);
    const page = isPage(bid(r));
    const k = app(page);
    if (!k.clientId || !k.clientSecret) throw httpErr(409, "Add the LinkedIn app's keys first");
    if (page) pageNumber(bid(r));
    const state = crypto.randomBytes(24).toString("base64url");
    db.db.prepare("DELETE FROM linkedin_states WHERE expires_at < ?").run(Date.now());
    db.db.prepare("INSERT INTO linkedin_states(state, brand_id, user_id, expires_at) VALUES(?, ?, ?, ?)").run(state, bid(r), userId(r), Date.now() + 15 * 60_000);
    res.json({ url: authorizeUrl(k.clientId, state, page ? PAGE_SCOPES : SCOPES) });
  });
  e.delete(`${base}/account`, (r, res) => {
    dashboardOnly(r);
    db.db.prepare("DELETE FROM linkedin_accounts WHERE brand_id = ?").run(bid(r));
    log(bid(r), "linkedin_disconnected");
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
  e.post(`${base}/drafts/:draftId/posted`, (r, res) => {
    dashboardOnly(r);
    res.json(markPosted(bid(r), did(r)));
  });
  e.get(`${base}/calendar`, (r, res) => res.json(calendar(brandOf(bid(r)), String(r.query.from ?? ""), String(r.query.to ?? ""))));
  e.post(`${base}/drafts/:draftId/resolve`, (r, res) => {
    dashboardOnly(r);
    res.json(resolveUnknown(bid(r), did(r), r.body?.posted === true));
  });
}
