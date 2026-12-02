// Automatic answers to real questions in comments (Instagram, and the linked Facebook Page when switched on).
//
// The owner approves the knowledge base once (kb.ts: website facts + their own facts/FAQ + extra rules, content
// hash). After that, each new question comment goes:
//   1. risk pre-filter (answer-core.riskReason): complaints, refunds/returns, order status, personal data and abuse never
//      reach the model; they stay in the needs-a-reply queue;
//   2. Claude (llm.askJson) answers ONLY from the approved facts, in the brand voice and the commenter's language, or
//      says "skip";
//   3. every drafted reply is checked (answer-core.checkAnswer): cited facts must exist, every number and link must be
//      in those facts, nothing from claimsToAvoid;
//   4. shadow mode (the default) only records the draft on the comment, which stays in the queue; live mode posts it,
//      logs a `system` event with its source and the facts used, and removes the comment from the queue.
// Limits: one reply per comment, never the brand's own comments, never comments older than switching on, at most
// maxPerHour answers per brand per hour (drafts count too, so the model isn't called without limit).
import { nanoid } from "nanoid";
import type { Express, Request } from "express";
import type { AutoAnswerRecord, AutoAnswerSettings, Brand, CommentLog, Post } from "../../shared/types.ts";
import { nowIso } from "./config.ts";
import * as db from "./db.ts";
import { workerMode } from "./cloud-config.ts";
import { ANSWER_SYSTEM, buildAnswerPrompt, checkAnswer, riskReason, type ModelAnswer } from "./answer-core.ts";
import { looksLikeQuestion } from "./engage-core.ts";
import { deleteComment, privateReply, replyToComment } from "./instagram.ts";
import { deletePageComment, listPageComments, listPagePosts, pageToken, replyPageComment } from "./fbpage.ts";
import { acceptPending, approveKb, discardPending, getKb, kbHash, kbView, refreshKb, removeFact, upsertFact, usableFacts } from "./kb.ts";
import { askJson, llmAvailable } from "./llm.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

/** Swappable in tests. */
export const deps = { ask: (system: string, user: string) => askJson<ModelAnswer>(system, user, 800), available: () => llmAvailable() };

export const SHADOW_DAY_MS = 24 * 3600_000;

export function answersOf(b: Brand): Required<Pick<AutoAnswerSettings, "enabled" | "mode" | "maxPerHour" | "dmFollowUp" | "facebook" | "rescrapeHours">> & AutoAnswerSettings {
  const a = b.engage?.answers;
  return {
    ...a,
    enabled: !!a?.enabled,
    mode: a?.mode === "live" ? "live" : "shadow",
    maxPerHour: Math.max(1, Math.min(60, Number(a?.maxPerHour) || 10)),
    dmFollowUp: !!a?.dmFollowUp,
    facebook: !!a?.facebook,
    rescrapeHours: Math.max(6, Math.min(168, Number(a?.rescrapeHours) || 24)),
  };
}

/**
 * Change the settings. Going live needs the dashboard (`fromDashboard`), an approved knowledge base and, within the
 * first 24 hours of shadow mode, an explicit `skipShadowDay`.
 */
export function setAnswers(brandId: string, body: any, fromDashboard: boolean): Brand {
  const b0 = db.getBrand(brandId);
  if (!b0) throw httpErr(404, "Brand not found");
  const cur = answersOf(b0);
  if (body?.mode === "live" && cur.mode !== "live") {
    if (!fromDashboard) throw httpErr(403, "Only the owner can switch automatic answers to live, in the Studio dashboard");
    if (!usableFacts(getKb(brandId)).length) throw httpErr(409, "Approve the knowledge base first");
    const since = cur.shadowSince ? Date.parse(cur.shadowSince) : NaN;
    if (!(since <= Date.now() - SHADOW_DAY_MS) && body?.skipShadowDay !== true)
      throw httpErr(409, "Run shadow mode for a day and review the drafts first (or confirm skipping the shadow day)");
  }
  const changed: string[] = [];
  const b = db.updateBrand(brandId, (x) => {
    const a: AutoAnswerSettings = { ...answersOf(x) };
    if (typeof body?.enabled === "boolean" && body.enabled !== a.enabled) {
      if (body.enabled) {
        a.startedAt = nowIso(); // only comments from now on
        if (a.mode === "shadow") a.shadowSince = nowIso();
      }
      a.enabled = body.enabled;
      changed.push("enabled");
    }
    if (body?.mode === "shadow" || body?.mode === "live") {
      if (body.mode !== a.mode) {
        a.mode = body.mode;
        if (body.mode === "shadow") a.shadowSince = nowIso();
        else a.liveSince = nowIso();
        changed.push("mode");
      }
    }
    if (body?.maxPerHour !== undefined) a.maxPerHour = Math.max(1, Math.min(60, Math.round(Number(body.maxPerHour) || 10)));
    if (typeof body?.dmFollowUp === "boolean") a.dmFollowUp = body.dmFollowUp;
    if (typeof body?.facebook === "boolean") a.facebook = body.facebook;
    if (body?.rescrapeHours !== undefined) a.rescrapeHours = Math.max(6, Math.min(168, Math.round(Number(body.rescrapeHours) || 24)));
    if (typeof body?.guidance === "string") a.guidance = body.guidance.trim().slice(0, 1500) || undefined; // part of the approved content
    x.engage = { ...(x.engage ?? {}), answers: a };
  });
  if (changed.length) db.logEvent({ brandId, action: "auto_answers_settings", detail: { enabled: answersOf(b!).enabled, mode: answersOf(b!).mode, changed } });
  return b!;
}

function answersThisHour(brandId: string, mode: "shadow" | "live"): number {
  const since = Date.now() - 3600_000;
  return db.listComments(brandId).filter((c) => c.answer?.decision === "answer" && c.answer.mode === mode && Date.parse(c.answer.at) > since).length;
}
/** Claude calls in the last hour, answered or not: at most 3 × maxPerHour, so uncovered questions can't run up usage. */
function modelCallsThisHour(brandId: string): number {
  const since = Date.now() - 3600_000;
  return db.listComments(brandId).filter((c) => c.answer?.modelCalled && Date.parse(c.answer.at) > since).length;
}

export interface AnswerContext {
  platform: "instagram" | "facebook";
  caption?: string;
  /** Facebook: the Page token, fetched once per poll. */
  pageToken?: string;
}

/**
 * Try to answer a question comment. `log` is the comment's log entry (already kind "question", needsReply true);
 * this adds `answer` and, in live mode, posts the reply and takes it out of the queue. Never throws.
 */
export async function autoAnswer(brand0: Brand, log: CommentLog, ctx: AnswerContext): Promise<CommentLog> {
  const brand = db.getBrand(brand0.id) ?? brand0;
  const s = answersOf(brand);
  if (!s.enabled) return log;
  if (ctx.platform === "facebook" && !s.facebook) return log;
  const ts = Date.parse(log.commentedAt ?? log.createdAt);
  if (s.startedAt && ts < Date.parse(s.startedAt)) return log;
  const mode = s.mode;
  const rec = (r: Partial<AutoAnswerRecord>): CommentLog => Object.assign(log, { answer: { mode, decision: "skip", factIds: [], at: nowIso(), ...r } satisfies AutoAnswerRecord });
  const risk = riskReason(log.text);
  if (risk) return rec({ reason: `left for a person: ${risk}`, category: risk });
  const kb = getKb(brand.id);
  const facts = usableFacts(kb);
  if (!facts.length) return rec({ reason: "knowledge base not approved" });
  if (!deps.available()) return rec({ reason: "Claude isn't connected (Settings → Claude)" });
  if (answersThisHour(brand.id, mode) >= s.maxPerHour) return rec({ reason: "hourly answer limit reached" });
  if (modelCallsThisHour(brand.id) >= s.maxPerHour * 3) return rec({ reason: "hourly Claude call limit reached" });
  const allowDm = ctx.platform === "instagram" && s.dmFollowUp;
  let raw: ModelAnswer;
  try {
    raw = await deps.ask(ANSWER_SYSTEM, buildAnswerPrompt({ brandName: brand.name, brain: brand.brain, facts, guidance: s.guidance, allowDm, platform: ctx.platform, postCaption: ctx.caption, comment: log.text }));
  } catch (e: any) {
    return rec({ reason: `Claude error: ${String(e?.message ?? e).slice(0, 200)}`, modelCalled: true });
  }
  const c = checkAnswer(raw, { facts, comment: log.text, claimsToAvoid: brand.brain?.claimsToAvoid, allowDm });
  if (!c.ok) return rec({ reason: c.reason, category: c.category, modelCalled: true });
  const record: AutoAnswerRecord = { mode, decision: "answer", modelCalled: true, category: c.category, reply: c.reply, dm: c.dm, factIds: c.factIds, kbHash: kbHash(kb), at: nowIso() };
  log.answer = record;
  if (mode === "shadow") return log; // draft only: stays in the queue for a person

  try {
    const r: any = ctx.platform === "facebook" ? await replyPageComment(log.igCommentId, ctx.pageToken!, c.reply) : await replyToComment(brand.id, log.igCommentId, c.reply);
    record.replyId = r?.id ? String(r.id) : undefined;
  } catch (e: any) {
    log.error = `auto-answer: ${String(e?.message ?? e).slice(0, 300)}`;
    record.decision = "skip";
    record.reason = "posting failed";
    return log;
  }
  Object.assign(log, { kind: "auto-answer" as const, replied: true, replyText: c.reply, needsReply: false, answeredAt: nowIso() });
  if (c.dm) {
    try {
      await privateReply(brand.id, log.igCommentId, c.dm);
      record.dmSent = log.dmSent = true;
    } catch (e: any) {
      log.error = `auto-answer dm: ${String(e?.message ?? e).slice(0, 300)}`;
    }
  }
  db.logEvent({
    brandId: brand.id,
    postId: log.postId,
    actor: "system",
    action: "comment_auto_answered",
    detail: { source: "auto-answer", platform: ctx.platform, commentId: log.igCommentId, replyId: record.replyId, reply: c.reply, dmSent: !!record.dmSent, factIds: c.factIds, kbHash: record.kbHash },
  });
  return log;
}

// ---------- Facebook Page comments ----------
let fbBusy = false;
/** Poll the linked Facebook Page's recent posts for new comments (only brands with Facebook answers switched on). */
export async function facebookCommentTick() {
  if (fbBusy || workerMode()) return;
  fbBusy = true;
  try {
    for (const brand of db.listBrands()) {
      const s = answersOf(brand);
      const pageId = brand.facebookPage?.pageId;
      if (!s.enabled || !s.facebook || !pageId) continue;
      try {
        await pollPage(brand, pageId);
      } catch (e: any) {
        console.warn(`[fb-comments] brand ${brand.id}: ${e?.message}`);
        db.updateBrand(brand.id, (x) => void (x.engage = { ...(x.engage ?? {}), answers: { ...answersOf(x), facebookError: String(e?.message ?? e).slice(0, 300) } }));
      }
    }
  } finally {
    fbBusy = false;
  }
}

async function pollPage(brand: Brand, pageId: string) {
  const token = await pageToken(brand.id, pageId);
  const started = Date.parse(answersOf(brand).startedAt ?? nowIso());
  for (const p of await listPagePosts(pageId, token, 10)) {
    for (const c of await listPageComments(p.id, token)) {
      if (db.hasComment(c.id) || c.from?.id === pageId) continue;
      const log: CommentLog = {
        id: nanoid(12),
        brandId: brand.id,
        platform: "facebook",
        igCommentId: c.id,
        igMediaId: p.id,
        username: c.from?.name ?? "",
        text: c.message ?? "",
        replied: false,
        dmSent: false,
        createdAt: nowIso(),
        commentedAt: c.created_time,
      };
      if (Date.parse(c.created_time) < started) Object.assign(log, { kind: "skipped", skipReason: "older than automatic answers" });
      else if (looksLikeQuestion(log.text)) {
        Object.assign(log, { kind: "question", needsReply: true });
        await autoAnswer(brand, log, { platform: "facebook", caption: p.message, pageToken: token });
      }
      db.saveComment(log);
    }
  }
  db.updateBrand(brand.id, (x) => {
    const a: AutoAnswerSettings = { ...answersOf(x) };
    delete a.facebookError;
    x.engage = { ...(x.engage ?? {}), answers: a };
  });
}

/** Post a reply to any logged comment on its own platform (the owner's manual answers use this too). */
export async function replyOnPlatform(c: CommentLog, text: string): Promise<string | undefined> {
  if (c.platform === "facebook") {
    const b = db.getBrand(c.brandId);
    const pageId = b?.facebookPage?.pageId;
    if (!pageId) throw new Error("No Facebook Page linked");
    const r = await replyPageComment(c.igCommentId, await pageToken(c.brandId, pageId), text);
    return r?.id;
  }
  const r: any = await replyToComment(c.brandId, c.igCommentId, text);
  return r?.id ? String(r.id) : undefined;
}

// ---------- the reply log + delete ----------
export function answerLog(brandId: string, limit = 100): CommentLog[] {
  return db.listComments(brandId).filter((c) => c.answer).slice(0, limit);
}
function getLog(id: string): CommentLog | undefined {
  const r = db.db.prepare("SELECT data FROM comment_log WHERE id = ?").get(id) as { data: string } | undefined;
  const c = r ? (JSON.parse(r.data) as CommentLog) : undefined;
  return c && db.canSeeBrand(c.brandId) && db.getBrand(c.brandId) ? c : undefined;
}
/** Delete a posted automatic answer from Instagram / Facebook. The question goes back to the queue. */
export async function deleteAutoAnswer(id: string): Promise<CommentLog> {
  const c = getLog(id);
  if (!c?.answer) throw httpErr(404, "Automatic answer not found");
  if (c.answer.mode !== "live" || !c.answer.replyId) throw httpErr(409, "Nothing was posted for this comment");
  if (c.answer.deletedAt) throw httpErr(409, "Already deleted");
  try {
    if (c.platform === "facebook") {
      const pageId = db.getBrand(c.brandId)?.facebookPage?.pageId;
      if (!pageId) throw new Error("No Facebook Page linked");
      await deletePageComment(c.answer.replyId, await pageToken(c.brandId, pageId));
    } else await deleteComment(c.brandId, c.answer.replyId);
  } catch (e: any) {
    throw httpErr(502, `Couldn't delete the reply: ${e?.message ?? e}`);
  }
  const out: CommentLog = { ...c, replied: false, needsReply: true, answeredAt: undefined, answer: { ...c.answer, deletedAt: nowIso() } };
  db.saveComment(out);
  db.logEvent({ brandId: c.brandId, postId: c.postId, action: "comment_auto_answer_deleted", detail: { source: "auto-answer", commentId: c.igCommentId, replyId: c.answer.replyId } });
  return out;
}

// ---------- scheduled website re-read ----------
let kbBusy = false;
export async function kbRefreshTick() {
  if (kbBusy || workerMode()) return;
  kbBusy = true;
  try {
    for (const b of db.listBrands()) {
      const s = answersOf(b);
      if (!s.enabled) continue;
      const kb = getKb(b.id);
      if (!(kb.siteUrl || b.website)) continue;
      if (kb.scrapedAt && Date.parse(kb.scrapedAt) > Date.now() - s.rescrapeHours * 3600_000) continue;
      await refreshKb(b.id).catch((e) => console.warn(`[kb] brand ${b.id}: ${e?.message ?? e}`));
    }
  } finally {
    kbBusy = false;
  }
}

export function startAnswerWorkers() {
  const safe = (fn: () => Promise<void>, name: string) => () => fn().catch((e) => console.warn(`[${name}]`, e?.message ?? e));
  setTimeout(safe(facebookCommentTick, "fb-comments"), 45_000);
  setInterval(safe(facebookCommentTick, "fb-comments"), 180_000);
  setTimeout(safe(kbRefreshTick, "kb"), 90_000);
  setInterval(safe(kbRefreshTick, "kb"), 3600_000);
}

// ---------- routes ----------
export function registerAnswerRoutes(app: Express, dashboardOnly: (req: Request) => string) {
  const id = (req: Request) => String(req.params.id);
  const brandOr404 = (bid: string) => {
    const b = db.getBrand(bid);
    if (!b) throw httpErr(404, "Brand not found");
    return b;
  };
  const isDashboard = (req: Request) => {
    try {
      dashboardOnly(req);
      return true;
    } catch {
      return false;
    }
  };
  const view = (b: Brand) => {
    const kb = kbView(b.id);
    return { settings: answersOf(b), kb: { approved: kb.approved, usable: kb.usable, facts: kb.facts.length, scrapedAt: kb.scrapedAt, scrapeError: kb.scrapeError, pending: kb.pending ? { added: kb.pending.added, changed: kb.pending.changed, removed: kb.pending.removed, scrapedAt: kb.pending.scrapedAt } : undefined }, llm: deps.available(), facebookLinked: !!b.facebookPage?.pageId };
  };
  app.get("/api/brands/:id/answers", (req, res) => res.json(view(brandOr404(id(req)))));
  app.patch("/api/brands/:id/answers", (req, res) => res.json(view(setAnswers(brandOr404(id(req)).id, req.body ?? {}, isDashboard(req)))));
  app.get("/api/brands/:id/answers/log", (req, res) => res.json(answerLog(brandOr404(id(req)).id, Math.min(500, Number(req.query.limit) || 100))));
  app.post("/api/comments/:id/auto-answer/delete", async (req, res) => res.json(await deleteAutoAnswer(id(req))));

  app.get("/api/brands/:id/kb", (req, res) => res.json(kbView(brandOr404(id(req)).id)));
  app.post("/api/brands/:id/kb/scrape", async (req, res) => {
    await refreshKb(brandOr404(id(req)).id, typeof req.body?.url === "string" ? req.body.url : undefined);
    res.json(kbView(id(req)));
  });
  app.post("/api/brands/:id/kb/facts", (req, res) => {
    upsertFact(brandOr404(id(req)).id, req.body ?? {});
    res.json(kbView(id(req)));
  });
  app.delete("/api/brands/:id/kb/facts/:factId", (req, res) => {
    removeFact(brandOr404(id(req)).id, String(req.params.factId));
    res.json(kbView(id(req)));
  });
  app.post("/api/brands/:id/kb/pending/accept", (req, res) => {
    acceptPending(brandOr404(id(req)).id);
    res.json(kbView(id(req)));
  });
  app.post("/api/brands/:id/kb/pending/discard", (req, res) => {
    discardPending(brandOr404(id(req)).id);
    res.json(kbView(id(req)));
  });
  app.post("/api/brands/:id/kb/approve", (req, res) => {
    approveKb(brandOr404(id(req)).id, dashboardOnly(req));
    res.json(kbView(id(req)));
  });
}
