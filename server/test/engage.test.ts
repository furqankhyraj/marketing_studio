// Comment engagement: question detection (English / Urdu / Roman Urdu), answer matching (case, diacritics, letter
// variants), reply rotation, the thank-you rules (approval, own comments, one per person per post, older comments,
// hourly cap), the needs-a-reply queue, and quiz posts (no spoilers before the reveal, reveal comment once).
// Instagram is stubbed; nothing real is called.
// Run: cd server && npm test   (uses a throwaway DATA_DIR in the OS temp folder)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "engage-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";

const E = await import("../src/engage-core.ts");
const G = await import("../src/engage.ts");
const db = await import("../src/db.ts");
const { commentPollTick } = await import("../src/workers.ts");
import type { Post } from "../../shared/types.ts";

// ---------- Instagram stub ----------
type C = { id: string; text: string; username: string; timestamp: string };
const comments = new Map<string, C[]>(); // media id → comments
let calls: { url: string; method: string; body: any }[] = [];
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    let body: any = init.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        /* form */
      }
    }
    calls.push({ url, method, body });
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean); // [version, id, edge]
    if (method === "GET" && parts[2] === "media") return json({ data: [{ id: `m-${parts[1]}`, timestamp: new Date().toISOString() }] }); // one media per brand
    if (method === "GET" && parts[2] === "comments") return json({ data: comments.get(parts[1]) ?? [] });
    if (method === "POST" && parts[2] === "replies") return json({ id: `r-${parts[1]}` });
    if (method === "POST" && parts[2] === "comments") return json({ id: `top-${parts[1]}` });
    if (method === "POST" && parts[2] === "messages") return json({ recipient_id: "x", message_id: "y" });
    return json({ error: { message: `unhandled stub ${method} ${url}` } }, 500);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  try {
    db.db.close();
  } catch {
    /* ignore */
  }
  fs.rmSync(DATA, { recursive: true, force: true });
});
beforeEach(() => {
  calls = [];
});
const replies = () => calls.filter((c) => c.method === "POST" && c.url.endsWith("/replies"));
const repliedTo = (commentId: string) => replies().find((c) => c.url.includes(`/${commentId}/replies`));

const now = new Date().toISOString();
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
function brand(id: string) {
  db.saveBrand({ id, name: id, analysisStatus: "done", igConnected: true, igUserId: `ig${id}`, createdAt: now, updatedAt: now });
  db.setIgCreds(id, { token: "IGAA_test_token_not_real_123456", username: "azkaar_org" });
}
const THANKS = ["JazakAllah khair 🤍", "Thank you for being here 🤍", "Ameen 🤍", "Shukriya! 🤍"];

// ---------- core ----------
test("question detection: '?' in any script, question words in English, Urdu and Roman Urdu", () => {
  for (const q of ["Is this app free?", "kya ye free hai", "Where can I download it", "یہ کہاں ملے گا", "کیا یہ مفت ہے", "kaise download karun", "price", "Can I get it on iPhone", "is it available in Urdu", "ye kab aaye ga؟", "konsa app hai"])
    assert.equal(E.looksLikeQuestion(q), true, q);
  for (const s of ["SubhanAllah", "Ameen 🤍", "This is beautiful", "MashaAllah bohat acha", "سبحان اللہ", "Allahu Akbar", "love it"])
    assert.equal(E.looksLikeQuestion(s), false, s);
});

test("answer matching ignores case, diacritics and Arabic/Urdu letter variants; whole words only", () => {
  const answers = ["صبر", "sabr", "patience", "عليٌّ"];
  assert.ok(E.matchesAnswer("SABR!", answers));
  assert.ok(E.matchesAnswer("The answer is Patience 🤍", answers));
  assert.ok(E.matchesAnswer("صَبْر", answers), "harakat ignored");
  assert.ok(E.matchesAnswer("علی", answers), "Arabic ي / Urdu ی and tanween ignored");
  assert.ok(E.matchesAnswer("sábr", answers), "Latin accents ignored");
  assert.ok(!E.matchesAnswer("sabrina", answers), "not inside another word");
  assert.ok(!E.matchesAnswer("shukr", answers));
});

test("rotation: never the same reply within the last N, least recently used first", () => {
  let recent: number[] = [];
  const used: number[] = [];
  for (let i = 0; i < 12; i++) {
    const n = E.nextReplyIndex(4, recent, 3);
    used.push(n);
    recent = E.pushRecent(recent, n);
  }
  for (let i = 1; i < used.length; i++) {
    const window = used.slice(Math.max(0, i - 3), i);
    assert.ok(!window.includes(used[i]), `reply ${i} (${used[i]}) repeats within the last 3: ${window}`);
  }
  assert.notEqual(E.nextReplyIndex(2, [0], 5), 0, "with two replies, never the previous one");
  assert.equal(E.nextReplyIndex(1, [0, 0], 5), 0);
  assert.deepEqual(E.spoilers(["Correct! Revealed tomorrow", "Yes, it's Sabr!"], ["sabr"]), ["Yes, it's Sabr!"]);
});

// ---------- thank-you replies + queue ----------
test("thank-you replies stay off until the owner approves the list; any edit needs approval again", async () => {
  brand("t0");
  G.setThanks("t0", { replies: THANKS, enabled: true });
  comments.set("m-igt0", [{ id: "c0", text: "SubhanAllah", username: "ali", timestamp: new Date(Date.now() + 1000).toISOString() }]);
  await commentPollTick();
  assert.equal(replies().length, 0, "not approved → no replies");
  const log = db.listComments("t0").find((c) => c.igCommentId === "c0")!;
  assert.equal(log.skipReason, "thank-you replies not approved");
  G.approveThanks("t0", "owner");
  assert.ok(G.thanksApproved(G.thanksOf(db.getBrand("t0")!)));
  G.setThanks("t0", { replies: [...THANKS, "New one"] });
  assert.equal(G.thanksApproved(G.thanksOf(db.getBrand("t0")!)), false, "edited → needs approval again");
  assert.throws(() => G.approveThanks("t0x", "owner"), /Brand not found/);
});

test("the poller thanks plain comments (rotated), queues questions, and skips own, repeat and older comments", async () => {
  brand("t1");
  G.setThanks("t1", { replies: THANKS, enabled: true, avoidLast: 3 });
  G.approveThanks("t1", "owner");
  const later = (s: number) => new Date(Date.now() + s * 1000).toISOString();
  comments.set("m-igt1", [
    { id: "a1", text: "SubhanAllah 🤍", username: "ali", timestamp: later(1) },
    { id: "a2", text: "MashaAllah", username: "sara", timestamp: later(2) },
    { id: "a3", text: "Ameen", username: "zain", timestamp: later(3) },
    { id: "a4", text: "Allahu Akbar", username: "omar", timestamp: later(4) },
    { id: "q1", text: "kya ye app free hai?", username: "hina", timestamp: later(5) },
    { id: "own", text: "Thanks everyone", username: "azkaar_org", timestamp: later(6) },
    { id: "dup", text: "Beautiful again", username: "ali", timestamp: later(7) },
    { id: "old", text: "Old comment", username: "noor", timestamp: ago(60) },
  ]);
  await commentPollTick();
  const texts = ["a1", "a2", "a3", "a4"].map((id) => repliedTo(id)?.body.message);
  assert.ok(texts.every(Boolean), "all four plain comments thanked");
  for (let i = 1; i < texts.length; i++) assert.ok(!texts.slice(Math.max(0, i - 3), i).includes(texts[i]), `rotation broke at ${i}: ${texts}`);
  assert.equal(repliedTo("q1"), undefined, "questions are never auto-answered");
  assert.equal(repliedTo("own"), undefined, "never the brand's own comment");
  assert.equal(repliedTo("dup"), undefined, "never the same person twice on one post");
  assert.equal(repliedTo("old"), undefined, "never comments from before it was switched on");
  const logs = db.listComments("t1");
  assert.equal(logs.find((c) => c.igCommentId === "dup")!.skipReason, "already replied to this person on this post");
  assert.equal(logs.find((c) => c.igCommentId === "old")!.skipReason, "older than the thank-you replies");
  const queue = G.commentQueue("t1");
  assert.deepEqual(queue.map((c) => c.igCommentId), ["q1"]);
  // second poll: nothing is replied to twice
  calls = [];
  await commentPollTick();
  assert.equal(replies().length, 0, "one reply per comment, ever");
});

test("the owner answers or dismisses a queued question; it leaves the queue", async () => {
  const q = G.commentQueue("t1")[0];
  const out = await G.answerQueued(q.id, { text: "Yes, Azkaar is free on iPhone and Android 🤍" });
  assert.ok(out.answeredAt && out.replied);
  assert.equal(repliedTo("q1")!.body.message, "Yes, Azkaar is free on iPhone and Android 🤍");
  assert.equal(G.commentQueue("t1").length, 0);
  await assert.rejects(G.answerQueued(q.id, { text: "again" }), /isn't waiting/);
});

test("hourly cap: replies stop at maxPerHour", async () => {
  brand("t2");
  G.setThanks("t2", { replies: THANKS, enabled: true, maxPerHour: 2 });
  G.approveThanks("t2", "owner");
  const later = (s: number) => new Date(Date.now() + s * 1000).toISOString();
  comments.set("m-igt2", ["u1", "u2", "u3"].map((u, i) => ({ id: `h${i}`, text: "SubhanAllah", username: u, timestamp: later(i + 1) })));
  await commentPollTick();
  assert.equal(replies().length, 2);
  assert.equal(db.listComments("t2").find((c) => c.igCommentId === "h2")!.skipReason, "hourly reply limit reached");
});

// ---------- quiz ----------
function quizPost(brandId: string, mediaId: string): Post {
  return db.savePost({
    id: `quiz-${brandId}`,
    brandId,
    type: "image",
    status: "posted",
    title: "Fill in the blank",
    hook: "",
    caption: "Fill in the blank",
    hashtags: [],
    spec: { kind: "photo", sources: [] } as any,
    mediaUrls: [],
    revision: 1,
    changeRequests: [],
    igMediaId: mediaId,
    createdAt: now,
    updatedAt: now,
  } as Post);
}

test("quiz setup refuses before-reveal replies that give the answer away", () => {
  brand("z0");
  const p = quizPost("z0", "mz0");
  assert.throws(() => G.setQuiz(p.id, { answers: ["sabr"], correctBefore: ["Correct, it's sabr!"] }), /give the answer away/);
  assert.throws(() => G.setQuiz(p.id, { answers: ["sabr"], correctBefore: ["Correct!"], revealAt: new Date().toISOString() }), /revealComment is required/);
  assert.throws(() => G.setQuiz(p.id, { answers: [], correctBefore: ["Correct!"] }), /at least one accepted answer/);
});

test("quiz: correct answers get the no-spoiler reply before the reveal; others the gentle reply; questions queue", async () => {
  brand("z1");
  const p = quizPost("z1", "mq");
  G.setQuiz(p.id, {
    answers: ["صبر", "sabr", "patience"],
    correctBefore: ["Correct! 🎉 The answer is revealed tomorrow 🤍", "You got it! 🤍 Answer revealed tomorrow"],
    correctAfter: ["Yes! The answer is Sabr (patience) 🤍"],
    otherBefore: "Nice try! The answer is revealed tomorrow 🤍",
    revealAt: new Date(Date.now() + 3600_000).toISOString(),
    revealComment: "The answer: صبر (Sabr, patience). Reference: …",
    enabled: true,
  });
  G.approveQuiz(p.id, "owner");
  const later = (s: number) => new Date(Date.now() + s * 1000).toISOString();
  comments.set("mq", [
    { id: "k1", text: "Sabr!", username: "ali", timestamp: later(1) },
    { id: "k2", text: "صَبْر", username: "sara", timestamp: later(2) },
    { id: "k3", text: "shukr", username: "zain", timestamp: later(3) },
    { id: "k4", text: "what is the answer?", username: "hina", timestamp: later(4) },
  ]);
  await commentPollTick();
  const r1 = repliedTo("k1")!.body.message;
  const r2 = repliedTo("k2")!.body.message;
  assert.ok(!E.matchesAnswer(r1, ["sabr", "صبر", "patience"]) && !E.matchesAnswer(r2, ["sabr", "صبر", "patience"]), "no spoiler before the reveal");
  assert.notEqual(r1, r2, "variants rotate");
  assert.equal(repliedTo("k3")!.body.message, "Nice try! The answer is revealed tomorrow 🤍");
  assert.equal(repliedTo("k4"), undefined);
  assert.ok(G.commentQueue("z1").some((c) => c.igCommentId === "k4"));
  assert.ok(!calls.some((c) => c.url.endsWith("/messages")), "no DM unless configured");
  assert.ok(!calls.some((c) => c.method === "POST" && c.url.endsWith("/mq/comments")), "not revealed yet");
});

test("quiz reveal: one top-level comment on the post at revealAt, then replies use the after-reveal text", async () => {
  db.updatePost("quiz-z1", (x) => void (x.quiz = { ...x.quiz!, revealAt: new Date(Date.now() - 1000).toISOString() }));
  // revealAt changed → the owner must approve again before anything happens
  await commentPollTick();
  assert.ok(!calls.some((c) => c.url.endsWith("/mq/comments") && c.method === "POST"), "edited quiz waits for approval");
  G.approveQuiz("quiz-z1", "owner");
  calls = [];
  comments.set("mq", [...(comments.get("mq") ?? []), { id: "k5", text: "patience", username: "omar", timestamp: new Date(Date.now() + 9000).toISOString() }]);
  await commentPollTick();
  const reveal = calls.filter((c) => c.method === "POST" && c.url.endsWith("/mq/comments"));
  assert.equal(reveal.length, 1);
  assert.match(reveal[0].body.message, /^The answer: صبر/);
  assert.ok(db.getPost("quiz-z1")!.quiz!.revealedAt);
  assert.equal(repliedTo("k5")!.body.message, "Yes! The answer is Sabr (patience) 🤍");
  calls = [];
  await commentPollTick();
  assert.equal(calls.filter((c) => c.method === "POST" && c.url.endsWith("/mq/comments")).length, 0, "revealed only once");
});
