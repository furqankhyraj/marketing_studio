// Comment engagement beyond keyword automations (workers.ts runs the poller):
//  - Thank-you replies: comments that match no keyword get one of the owner's approved short replies, rotated so the
//    same text doesn't come back within the last N replies. Off until the owner approves the list.
//  - Needs-a-reply queue: questions (a "?" / "؟" or a question word in English, Urdu or Roman Urdu) are never answered
//    automatically; they wait for the owner, who can answer from the dashboard or through an agent with their OK.
//  - Quiz posts: accepted answers on one post get an approved reply (no spoilers before the reveal); at the reveal time
//    Studio comments the answer on its own post (POST /{ig-media-id}/comments, which needs the comments permission the
//    app already has; not supported on live video).
// Rules for every automatic reply: one reply per comment, never the brand's own comments, never the same person twice
// on one post, never comments older than when the feature was switched on, and at most maxPerHour replies per brand
// (Meta publishes no per-hour number for comment replies; the Business Use Case limit is 4800 × impressions / 24 h).
import { nanoid } from "nanoid";
import type { Express, Request } from "express";
import type { Brand, CommentLog, Post, QuizSettings, ThanksSettings } from "../../shared/types.ts";
import { HOSTED, nowIso } from "./config.ts";
import * as db from "./db.ts";
import { commentOnMedia, privateReply, replyToComment } from "./instagram.ts";
import { fillUsername, looksLikeQuestion, matchesAnswer, nextReplyIndex, pushRecent, spoilers, textsHash } from "./engage-core.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const clean = (list: unknown, max = 300) =>
  Array.isArray(list) ? list.map((s) => String(s ?? "").trim().slice(0, max)).filter(Boolean).slice(0, 30) : undefined;
const optText = (v: unknown, max = 1000) => (typeof v === "string" ? v.trim().slice(0, max) || undefined : undefined);

// ---------- thank-you replies ----------
export function thanksOf(b: Brand): ThanksSettings {
  const t = b.engage?.thanks;
  return {
    enabled: !!t?.enabled,
    replies: t?.replies ?? [],
    avoidLast: Math.max(1, Math.min(20, Number(t?.avoidLast) || 5)),
    maxPerHour: Math.max(1, Math.min(200, Number(t?.maxPerHour) || 30)),
    startedAt: t?.startedAt,
    approval: t?.approval,
    recent: t?.recent ?? [],
  };
}
export const thanksHash = (t: Pick<ThanksSettings, "replies">) => textsHash({ replies: t.replies });
export const thanksApproved = (t: ThanksSettings) => !!t.approval && t.approval.contentHash === thanksHash(t) && t.replies.length > 0;

export function setThanks(brandId: string, body: any): Brand {
  const b = db.updateBrand(brandId, (x) => {
    const t = { ...thanksOf(x) };
    const replies = clean(body?.replies, 150);
    if (replies) t.replies = replies;
    if (body?.avoidLast !== undefined) t.avoidLast = Math.max(1, Math.min(20, Math.round(Number(body.avoidLast) || 5)));
    if (body?.maxPerHour !== undefined) t.maxPerHour = Math.max(1, Math.min(200, Math.round(Number(body.maxPerHour) || 30)));
    if (typeof body?.enabled === "boolean") {
      if (body.enabled && !t.enabled) t.startedAt = nowIso(); // only comments from now on
      t.enabled = body.enabled;
    }
    x.engage = { ...(x.engage ?? {}), thanks: t };
  });
  if (!b) throw httpErr(404, "Brand not found");
  return b;
}
export function approveThanks(brandId: string, by: string): Brand {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const t = thanksOf(b);
  if (!t.replies.length) throw httpErr(400, "Add the replies first");
  if (t.replies.length < 3) throw httpErr(400, "Add at least 3 replies so they can be rotated");
  db.logEvent({ brandId, action: "thanks_approved", detail: { by, count: t.replies.length } });
  return db.updateBrand(brandId, (x) => void (x.engage!.thanks = { ...thanksOf(x), approval: { by, at: nowIso(), contentHash: thanksHash(t) } }))!;
}

// ---------- quiz ----------
export function quizOf(p: Post): QuizSettings | undefined {
  return p.quiz;
}
export const quizHash = (q: QuizSettings) =>
  textsHash({ answers: q.answers, correctBefore: q.correctBefore, correctAfter: q.correctAfter ?? [], otherBefore: q.otherBefore ?? "", otherAfter: q.otherAfter ?? "", dmText: q.dmText ?? "", revealAt: q.revealAt ?? "", revealComment: q.revealComment ?? "" });
export const quizApproved = (q: QuizSettings) => !!q.approval && q.approval.contentHash === quizHash(q);

export function setQuiz(postId: string, body: any): Post {
  const p = db.getPost(postId);
  if (!p) throw httpErr(404, "Post not found");
  const cur: QuizSettings = p.quiz ?? { enabled: false, answers: [], correctBefore: [] };
  const q: QuizSettings = { ...cur };
  const answers = clean(body?.answers, 100);
  if (answers) q.answers = answers;
  const cb = clean(body?.correctBefore);
  if (cb) q.correctBefore = cb;
  const ca = clean(body?.correctAfter);
  if (ca) q.correctAfter = ca;
  for (const k of ["otherBefore", "otherAfter", "dmText", "revealComment"] as const) if (body?.[k] !== undefined) q[k] = optText(body[k], k === "revealComment" ? 2000 : 1000);
  if (body?.revealAt !== undefined) {
    if (body.revealAt === null || body.revealAt === "") delete q.revealAt;
    else {
      const t = Date.parse(String(body.revealAt));
      if (isNaN(t)) throw httpErr(400, "revealAt must be an ISO date-time");
      q.revealAt = new Date(t).toISOString();
    }
  }
  if (!q.answers.length) throw httpErr(400, "answers: give at least one accepted answer (add every spelling: Urdu, Roman Urdu, English)");
  const bad = spoilers([...q.correctBefore, q.otherBefore], q.answers);
  if (bad.length) throw httpErr(400, `These before-reveal replies give the answer away: ${bad.map((x) => `"${x}"`).join(", ")}. Put the answer only in correctAfter / otherAfter / revealComment.`);
  if (q.revealAt && !q.revealComment) throw httpErr(400, "revealComment is required with revealAt (the answer and its reference)");
  if (typeof body?.enabled === "boolean") {
    if (body.enabled && !q.enabled) q.startedAt = nowIso();
    q.enabled = body.enabled;
  }
  return db.updatePost(postId, (x) => void (x.quiz = q))!;
}
export function approveQuiz(postId: string, by: string): Post {
  const p = db.getPost(postId);
  if (!p?.quiz) throw httpErr(404, "This post has no quiz");
  if (!p.quiz.correctBefore.length) throw httpErr(400, "Add at least one reply for correct answers");
  db.logEvent({ postId, brandId: p.brandId, action: "quiz_approved", detail: { by } });
  return db.updatePost(postId, (x) => void (x.quiz = { ...x.quiz!, approval: { by, at: nowIso(), contentHash: quizHash(x.quiz!) } }))!;
}

// ---------- the decision for one comment ----------
export interface IncomingComment {
  id: string;
  text: string;
  username: string;
  timestamp: string;
}

function repliesThisHour(brandId: string): number {
  const since = Date.now() - 3600_000;
  return db.listComments(brandId).filter((c) => c.replied && Date.parse(c.createdAt) > since).length;
}
function alreadyRepliedToUser(brandId: string, mediaId: string, username: string): boolean {
  if (!username) return false;
  const u = username.toLowerCase();
  return db.listComments(brandId).some((c) => c.igMediaId === mediaId && c.replied && c.username.toLowerCase() === u);
}

/**
 * What to do with a comment no keyword automation took: quiz answer, question for the owner, thank-you reply or
 * nothing. Sends the reply (if any) and returns the log entry to save. Never throws.
 */
export async function engageComment(brand0: Brand, mediaId: string, post0: Post | undefined, c: IncomingComment, now = new Date()): Promise<CommentLog> {
  // fresh copies: an earlier comment in the same poll may have moved the rotation on
  const brand = db.getBrand(brand0.id) ?? brand0;
  const post = post0 ? (db.getPost(post0.id) ?? post0) : undefined;
  const log: CommentLog = {
    id: nanoid(12),
    brandId: brand.id,
    igCommentId: c.id,
    igMediaId: mediaId,
    username: c.username,
    text: c.text,
    replied: false,
    dmSent: false,
    createdAt: nowIso(),
    commentedAt: c.timestamp,
    ...(post ? { postId: post.id } : {}),
  };
  const ts = Date.parse(c.timestamp);
  const skip = (reason: string) => Object.assign(log, { kind: "skipped" as const, skipReason: reason });
  const send = async (text: string) => {
    if (repliesThisHour(brand.id) >= thanksOf(brand).maxPerHour!) return void skip("hourly reply limit reached");
    try {
      await replyToComment(brand.id, c.id, fillUsername(text, c.username));
      log.replied = true;
      log.replyText = fillUsername(text, c.username);
    } catch (e: any) {
      log.error = `reply: ${e?.message ?? e}`;
    }
  };

  // quiz post
  const q = post?.quiz;
  if (q?.enabled && quizApproved(q) && (!q.startedAt || ts >= Date.parse(q.startedAt))) {
    const revealed = !!q.revealAt && Date.parse(q.revealAt) <= now.getTime();
    const correct = matchesAnswer(c.text, q.answers);
    if (!correct && looksLikeQuestion(c.text)) return Object.assign(log, { kind: "question" as const, needsReply: true });
    if (alreadyRepliedToUser(brand.id, mediaId, c.username)) return skip("already replied to this person on this post");
    if (correct) {
      log.kind = "quiz-correct";
      const pool = revealed && q.correctAfter?.length ? q.correctAfter : q.correctBefore;
      const i = nextReplyIndex(pool.length, q.recent, 3);
      await send(pool[i]);
      if (log.replied) db.updatePost(post!.id, (x) => void (x.quiz = { ...x.quiz!, recent: pushRecent(x.quiz!.recent, i) }));
      if (log.replied && q.dmText) {
        try {
          await privateReply(brand.id, c.id, fillUsername(q.dmText, c.username));
          log.dmSent = true;
        } catch (e: any) {
          log.error = [log.error, `dm: ${e?.message ?? e}`].filter(Boolean).join("; ");
        }
      }
      return log;
    }
    const other = revealed ? (q.otherAfter ?? q.otherBefore) : q.otherBefore;
    if (other) {
      log.kind = "quiz-other";
      await send(other);
      return log;
    }
    // no reply for other answers on a quiz post: fall through to thank-you handling
  }

  if (looksLikeQuestion(c.text)) return Object.assign(log, { kind: "question" as const, needsReply: true });

  const t = thanksOf(brand);
  if (!t.enabled) return log; // nothing to do: just logged
  if (!thanksApproved(t)) return skip("thank-you replies not approved");
  if (t.startedAt && ts < Date.parse(t.startedAt)) return skip("older than the thank-you replies");
  if (alreadyRepliedToUser(brand.id, mediaId, c.username)) return skip("already replied to this person on this post");
  const i = nextReplyIndex(t.replies.length, t.recent, t.avoidLast);
  log.kind = "thanks";
  await send(t.replies[i]);
  if (log.replied) db.updateBrand(brand.id, (x) => void (x.engage!.thanks = { ...thanksOf(x), recent: pushRecent(thanksOf(x).recent, i) }));
  return log;
}

/** Does this brand need the poller even without keyword automations? */
export function engageActive(brand: Brand): boolean {
  if (thanksOf(brand).enabled) return true;
  return db.listPosts({ brandId: brand.id }).some((p) => p.quiz?.enabled && p.igMediaId);
}

// ---------- needs-a-reply queue ----------
export function commentQueue(brandId: string): CommentLog[] {
  return db.listComments(brandId).filter((c) => c.needsReply && !c.answeredAt);
}
function getLog(id: string): CommentLog | undefined {
  const r = db.db.prepare("SELECT data FROM comment_log WHERE id = ?").get(id) as { data: string } | undefined;
  const c = r ? (JSON.parse(r.data) as CommentLog) : undefined;
  return c && db.getBrand(c.brandId) ? c : undefined; // only within brands the caller can see
}
/** The owner's answer to a queued question (or dismissing it). */
export async function answerQueued(id: string, body: { text?: string; dismiss?: boolean }): Promise<CommentLog> {
  const c = getLog(id);
  if (!c) throw httpErr(404, "Comment not found");
  if (!c.needsReply || c.answeredAt) throw httpErr(409, "This comment isn't waiting for a reply");
  if (body.dismiss) {
    const out = { ...c, answeredAt: nowIso(), dismissed: true };
    db.saveComment(out);
    return out;
  }
  const text = String(body.text ?? "").trim();
  if (!text) throw httpErr(400, "text is required");
  try {
    await replyToComment(c.brandId, c.igCommentId, text.slice(0, 2000));
  } catch (e: any) {
    throw httpErr(502, `Instagram didn't take the reply: ${e?.message ?? e}`);
  }
  const out = { ...c, replied: true, replyText: text, answeredAt: nowIso() };
  db.saveComment(out);
  db.logEvent({ brandId: c.brandId, postId: c.postId, action: "comment_answered", detail: { commentId: c.igCommentId, text } });
  return out;
}

// ---------- quiz reveal ----------
/** Post the reveal comment on quiz posts whose reveal time has come. Runs with the comment poller. */
export async function revealDueQuizzes(now = new Date()): Promise<string[]> {
  const done: string[] = [];
  for (const p of db.listPosts().filter((x) => x.quiz?.enabled && x.quiz.revealAt && !x.quiz.revealedAt && x.igMediaId && Date.parse(x.quiz.revealAt) <= now.getTime())) {
    const q = p.quiz!;
    if (!quizApproved(q) || !q.revealComment) continue;
    try {
      const r = await commentOnMedia(p.brandId, p.igMediaId!, q.revealComment);
      db.updatePost(p.id, (x) => void (x.quiz = { ...x.quiz!, revealedAt: nowIso(), revealCommentId: r?.id, revealError: undefined }));
      db.logEvent({ postId: p.id, brandId: p.brandId, action: "quiz_revealed", detail: { commentId: r?.id }, actor: "system" });
      done.push(p.id);
    } catch (e: any) {
      db.updatePost(p.id, (x) => void (x.quiz = { ...x.quiz!, revealError: String(e?.message ?? e) }));
      console.warn(`[quiz] reveal on ${p.id} failed: ${e?.message ?? e}`);
    }
  }
  return done;
}

// ---------- routes ----------
function dashboardOnly(req: Request) {
  const principal = (req as any).principal as string | undefined;
  if ((HOSTED && principal !== "session") || req.get("x-actor") !== "dashboard") throw httpErr(403, "Approve this yourself in the Studio dashboard");
  return HOSTED ? String((req as any).user?.id ?? "owner") : "owner (local Studio)";
}
export function registerEngageRoutes(app: Express) {
  const id = (req: Request) => String(req.params.id);
  const brandOr404 = (bid: string) => {
    const b = db.getBrand(bid);
    if (!b) throw httpErr(404, "Brand not found");
    return b;
  };
  const view = (b: Brand) => ({ thanks: { ...thanksOf(b), approved: thanksApproved(thanksOf(b)) }, queue: commentQueue(b.id) });
  app.get("/api/brands/:id/engage", (req, res) => res.json(view(brandOr404(id(req)))));
  app.patch("/api/brands/:id/engage/thanks", (req, res) => res.json(view(setThanks(brandOr404(id(req)).id, req.body ?? {}))));
  app.post("/api/brands/:id/engage/thanks/approve", (req, res) => res.json(view(approveThanks(brandOr404(id(req)).id, dashboardOnly(req)))));
  app.get("/api/brands/:id/comments/queue", (req, res) => res.json(commentQueue(brandOr404(id(req)).id)));
  app.post("/api/comments/:id/answer", async (req, res) => res.json(await answerQueued(id(req), req.body ?? {})));
  app.get("/api/posts/:id/quiz", (req, res) => {
    const p = db.getPost(id(req));
    if (!p) throw httpErr(404, "Post not found");
    res.json(p.quiz ? { ...p.quiz, approved: quizApproved(p.quiz) } : null);
  });
  app.put("/api/posts/:id/quiz", (req, res) => {
    const p = setQuiz(id(req), req.body ?? {});
    res.json({ ...p.quiz!, approved: quizApproved(p.quiz!) });
  });
  app.post("/api/posts/:id/quiz/approve", (req, res) => {
    const p = approveQuiz(id(req), dashboardOnly(req));
    res.json({ ...p.quiz!, approved: true });
  });
}
