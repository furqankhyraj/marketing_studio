// Comment engagement beyond keyword automations (workers.ts runs the poller):
//  - Thank-you replies: comments that match no keyword get one of the owner's approved short replies, rotated so the
//    same text doesn't come back within the last N replies. Off until the owner approves the list.
//  - Needs-a-reply queue: questions (a "?" / "؟" or a question word in English, Urdu or Roman Urdu) are never answered
//    automatically; they wait for the owner, who can answer from the dashboard or through an agent with their OK.
//  - Quiz posts: every top-level comment on the post gets ONE private reply (Instagram's private reply to a comment, a
//    DM) saying "correct" or "not quite" (rotated owner-approved openings) followed by the owner's answer text (the
//    answer, the full saying and its reference). Nothing about the answer is said in public; an optional short public
//    reply ("Sent you a DM 📩") can confirm. Meta's private-reply rules: one private reply per comment, within 7 days of
//    the comment, 750 calls per hour per account (https://developers.facebook.com/docs/instagram-platform/private-replies).
// Rules for every automatic reply: one reply per comment, never the brand's own comments, never the same person twice
// on one post, never comments older than when the feature was switched on, and at most maxPerHour replies per brand
// (Meta publishes no per-hour number for comment replies; the Business Use Case limit is 4800 × impressions / 24 h).
import { nanoid } from "nanoid";
import type { Express, Request } from "express";
import type { Brand, CommentLog, Post, QuizSettings, ThanksSettings } from "../../shared/types.ts";
import { HOSTED, nowIso } from "./config.ts";
import * as db from "./db.ts";
import { privateReply, replyToComment } from "./instagram.ts";
import { autoAnswer, answersOf, registerAnswerRoutes, replyOnPlatform } from "./answers.ts";
import { riskReason } from "./answer-core.ts";
import { addLearned } from "./kb.ts";
import { registerOfferRoutes } from "./offers.ts";
import { registerMetaWebhookRoutes } from "./meta-webhook.ts";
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
export const PRIVATE_REPLY_WINDOW_MS = 7 * 86400_000; // Meta: send a private reply within 7 days of the comment
export const PRIVATE_REPLY_HOURLY = 700; // Meta: 750 private-reply calls per hour per account; stay a little under
export const DEFAULT_ACK = ["Sent you a DM 📩", "Check your DMs 📩", "DM sent 🤍"];

export function quizOf(p: Post): QuizSettings | undefined {
  return p.quiz;
}
export const quizHash = (q: QuizSettings) =>
  textsHash({ answers: q.answers, dmCorrect: q.dmCorrect, dmWrong: q.dmWrong, answerText: q.answerText, publicAck: q.publicAck === false ? false : (q.publicAckTexts ?? DEFAULT_ACK) });
export const quizApproved = (q: QuizSettings) => !!q.approval && q.approval.contentHash === quizHash(q);
export const ackTexts = (q: QuizSettings) => (q.publicAck === false ? [] : q.publicAckTexts?.length ? q.publicAckTexts : DEFAULT_ACK);

export function setQuiz(postId: string, body: any): Post {
  const p = db.getPost(postId);
  if (!p) throw httpErr(404, "Post not found");
  const q: QuizSettings = { enabled: false, answers: [], dmCorrect: [], dmWrong: [], answerText: "", ...(p.quiz ?? {}) };
  const answers = clean(body?.answers, 100);
  if (answers) q.answers = answers;
  const dc = clean(body?.dmCorrect, 200);
  if (dc) q.dmCorrect = dc;
  const dw = clean(body?.dmWrong, 200);
  if (dw) q.dmWrong = dw;
  if (typeof body?.answerText === "string") q.answerText = body.answerText.trim().slice(0, 900);
  if (typeof body?.publicAck === "boolean") q.publicAck = body.publicAck;
  const ack = clean(body?.publicAckTexts, 100);
  if (ack) q.publicAckTexts = ack;
  if (!q.answers.length) throw httpErr(400, "answers: give at least one accepted answer (add every spelling: Urdu, Roman Urdu, English)");
  if (!q.dmCorrect.length || !q.dmWrong.length) throw httpErr(400, "dmCorrect and dmWrong need at least one opening each (e.g. \"Correct! 🎉\" / \"Not quite 🤍\")");
  if (!q.answerText) throw httpErr(400, "answerText is required: the correct answer, the full saying and its reference, sent in every DM");
  const bad = spoilers(ackTexts(q), q.answers);
  if (bad.length) throw httpErr(400, `These public replies give the answer away: ${bad.map((x) => `"${x}"`).join(", ")}`);
  const verdicts = ackTexts(q).filter((x) => /\b(correct|wrong|right|not quite|sahi|ghalat|galat)\b|درست|غلط|صحیح/i.test(x));
  if (verdicts.length) throw httpErr(400, `Public replies must not say whether the answer was right: ${verdicts.map((x) => `"${x}"`).join(", ")}`);
  if (typeof body?.enabled === "boolean") q.enabled = body.enabled;
  return db.updatePost(postId, (x) => void (x.quiz = q))!;
}
export function approveQuiz(postId: string, by: string): Post {
  const p = db.getPost(postId);
  if (!p?.quiz) throw httpErr(404, "This post has no quiz");
  if (!p.quiz.dmCorrect.length || !p.quiz.dmWrong.length || !p.quiz.answerText) throw httpErr(400, "Fill in the DM texts first");
  db.logEvent({ postId, brandId: p.brandId, action: "quiz_approved", detail: { by } });
  return db.updatePost(postId, (x) => void (x.quiz = { ...x.quiz!, approval: { by, at: nowIso(), contentHash: quizHash(x.quiz!) } }))!;
}

function privateRepliesThisHour(brandId: string): number {
  const since = Date.now() - 3600_000;
  return db.listComments(brandId).filter((c) => c.dmSent && Date.parse(c.createdAt) > since).length;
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
function alreadyMessagedOnPost(brandId: string, mediaId: string, username: string): boolean {
  if (!username) return false;
  const u = username.toLowerCase();
  return db.listComments(brandId).some((c) => c.igMediaId === mediaId && c.dmSent && c.username.toLowerCase() === u);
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

  // quiz post: every comment gets one private reply with the verdict and the answer; nothing about it in public
  const q = post?.quiz;
  if (q?.enabled) {
    if (!quizApproved(q)) return skip("quiz not approved");
    if (now.getTime() - ts > PRIVATE_REPLY_WINDOW_MS) return skip("older than Instagram's 7-day private-reply window");
    if (alreadyMessagedOnPost(brand.id, mediaId, c.username)) return skip("already sent this person the answer for this post");
    if (privateRepliesThisHour(brand.id) >= PRIVATE_REPLY_HOURLY) return skip("hourly private-reply limit reached");
    const correct = matchesAnswer(c.text, q.answers);
    const pool = correct ? q.dmCorrect : q.dmWrong;
    const key = correct ? "recent" : "recentWrong";
    const i = nextReplyIndex(pool.length, q[key], 3);
    const dm = `${fillUsername(pool[i], c.username)}\n\n${q.answerText}`;
    log.kind = correct ? "quiz-correct" : "quiz-other";
    try {
      await privateReply(brand.id, c.id, dm);
      log.dmSent = true;
      log.replyText = dm;
    } catch (e: any) {
      log.error = `dm: ${e?.message ?? e}`;
      return log;
    }
    let ackIndex: number | undefined;
    const acks = ackTexts(q);
    if (acks.length && repliesThisHour(brand.id) < thanksOf(brand).maxPerHour!) {
      ackIndex = nextReplyIndex(acks.length, q.recentAck, 2);
      try {
        await replyToComment(brand.id, c.id, fillUsername(acks[ackIndex], c.username));
        log.replied = true;
      } catch (e: any) {
        log.error = `public reply: ${e?.message ?? e}`;
      }
    }
    db.updatePost(post!.id, (x) => {
      const cur = x.quiz!;
      x.quiz = { ...cur, [key]: pushRecent(cur[key], i), ...(ackIndex !== undefined && log.replied ? { recentAck: pushRecent(cur.recentAck, ackIndex) } : {}) };
    });
    if (!correct && looksLikeQuestion(c.text)) log.needsReply = true; // they may have asked something else too
    return log;
  }

  if (looksLikeQuestion(c.text)) {
    // a real question: Claude may answer it from the approved knowledge base (answers.ts); otherwise it waits
    Object.assign(log, { kind: "question" as const, needsReply: true });
    return autoAnswer(brand, log, { platform: "instagram", caption: post?.caption });
  }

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
  if (thanksOf(brand).enabled || answersOf(brand).enabled) return true;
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
export async function answerQueued(id: string, body: { text?: string; dismiss?: boolean; saveFaq?: boolean }, by?: string): Promise<CommentLog> {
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
    await replyOnPlatform(c, text.slice(0, 2000));
  } catch (e: any) {
    throw httpErr(502, `${c.platform === "facebook" ? "Facebook" : "Instagram"} didn't take the reply: ${e?.message ?? e}`);
  }
  const out = { ...c, replied: true, replyText: text, answeredAt: nowIso() };
  db.saveComment(out);
  db.logEvent({ brandId: c.brandId, postId: c.postId, action: "comment_answered", detail: { commentId: c.igCommentId, text } });
  // learning loop: the owner's answer becomes a FAQ entry, so the same question (any wording) is answered next time.
  // Approved right away when answered in the dashboard; otherwise (an agent) it waits for approval there.
  if (body.saveFaq !== false && looksLikeQuestion(c.text) && !riskReason(c.text)) {
    const f = addLearned(c.brandId, { question: c.text, answer: text, from: "owner", by });
    out.faqId = f.id;
    db.saveComment(out);
  }
  return out;
}

// ---------- routes ----------
export function dashboardOnly(req: Request) {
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
  app.post("/api/comments/:id/answer", async (req, res) => {
    let by: string | undefined;
    try {
      by = dashboardOnly(req);
    } catch {
      by = undefined; // an agent's answer is saved as a FAQ entry waiting for approval
    }
    res.json(await answerQueued(id(req), req.body ?? {}, by));
  });
  registerAnswerRoutes(app, dashboardOnly); // automatic answers + knowledge base
  registerOfferRoutes(app, dashboardOnly); // personalised offers
  registerMetaWebhookRoutes(app, dashboardOnly); // webhook setup info + subscribe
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
