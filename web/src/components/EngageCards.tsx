import { useEffect, useState } from "react";
import { CheckCircle2, HelpCircle, Heart, Puzzle, Send, X } from "lucide-react";
import { api, request } from "../lib/api";
import { relTime, toLocalInput, fromLocalInput } from "../lib/format";
import type { CommentLog, Post, QuizSettings, ThanksSettings } from "../lib/types";
import { useToast } from "../state/toast";
import { Badge, Button, Card, Field, Input, Select, Textarea, Toggle } from "./ui";

type Engage = { thanks: ThanksSettings & { approved: boolean }; queue: CommentLog[] };
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

/** Automations page: thank-you replies (owner-approved list) and the comments that need a real answer. */
export function ThanksAndQueue({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const [e, setE] = useState<Engage | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const base = `/api/brands/${brandId}/engage`;
  const load = () => request<Engage>("GET", base).then((x) => { setE(x); setText(x.thanks.replies.join("\n")); }).catch(() => setE(null));
  useEffect(() => { void load(); }, [brandId]);
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); await load(); if (ok) toast("success", ok); } catch (err) { fail(err); } finally { setBusy(null); }
  };
  if (!e) return null;
  const t = e.thanks;
  const changed = text.trim() !== t.replies.join("\n");

  return (
    <div className="mb-6 grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold"><Heart className="size-4" />Thank-you replies</div>
          <Toggle checked={t.enabled} disabled={busy !== null} label="Thank-you replies" onChange={(v) => act("on", () => request("PATCH", `${base}/thanks`, { enabled: v }), v ? "On (new comments only)" : "Off")} />
        </div>
        <p className="text-xs text-zinc-500">For comments that match no keyword. One short reply per comment, rotated (none repeats within the last {t.avoidLast}), never twice to the same person on a post, at most {t.maxPerHour} per hour. Questions are never thanked; they wait below.</p>
        <Field label="Replies (one per line, at least 3)" className="mt-3">
          <Textarea value={text} onChange={(x) => setText(x.target.value)} className="min-h-28" placeholder={"JazakAllah khair 🤍\nThank you for being here 🤍\nAmeen 🤍"} />
        </Field>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" disabled={!changed || busy !== null} onClick={() => act("save", () => request("PATCH", `${base}/thanks`, { replies: lines(text) }), "Saved: approve them to use them")}>Save</Button>
          {t.replies.length > 0 && !t.approved && !changed && (
            <Button size="sm" variant="primary" icon={<CheckCircle2 className="size-4" />} loading={busy === "approve"} onClick={() => confirm("Approve these replies? Studio will post them under comments automatically.") && act("approve", () => request("POST", `${base}/thanks/approve`, {}), "Approved")}>Approve replies</Button>
          )}
          {t.approved && <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3.5" />Approved {t.approval ? relTime(t.approval.at) : ""}</span>}
          {!t.approved && t.replies.length > 0 && <Badge tone="amber">Needs your approval</Badge>}
        </div>
      </Card>

      <Card className="p-5">
        <div className="mb-2 flex items-center gap-2 font-semibold"><HelpCircle className="size-4" />Needs a reply <Badge>{e.queue.length}</Badge></div>
        {!e.queue.length ? <p className="text-sm text-zinc-500">No questions waiting.</p> : (
          <ul className="space-y-3">
            {e.queue.slice(0, 20).map((c) => (
              <li key={c.id} className="rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-800">
                <div className="mb-1 text-xs text-zinc-500">@{c.username} · {relTime(c.commentedAt ?? c.createdAt)}</div>
                <div className="mb-2 whitespace-pre-wrap">{c.text}</div>
                <div className="flex gap-2">
                  <Input value={answers[c.id] ?? ""} onChange={(x) => setAnswers({ ...answers, [c.id]: x.target.value })} placeholder="Your reply" />
                  <Button size="sm" variant="primary" icon={<Send className="size-4" />} disabled={!answers[c.id]?.trim() || busy !== null} loading={busy === c.id} onClick={() => act(c.id, () => request("POST", `/api/comments/${c.id}/answer`, { text: answers[c.id] }), "Replied")}>Reply</Button>
                  <Button size="sm" variant="ghost" icon={<X className="size-4" />} aria-label="Dismiss" disabled={busy !== null} onClick={() => act(c.id, () => request("POST", `/api/comments/${c.id}/answer`, { dismiss: true }))} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

type Quiz = QuizSettings & { approved: boolean };
const empty = { answers: "", correctBefore: "", correctAfter: "", otherBefore: "", otherAfter: "", dmText: "", revealAt: "", revealComment: "" };

/** Automations page: a quiz / fill-in-the-blank automation for one post. */
export function QuizCard({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const [posts, setPosts] = useState<Post[]>([]);
  const [postId, setPostId] = useState("");
  const [q, setQ] = useState<Quiz | null>(null);
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { api.posts({ brandId }).then((ps) => setPosts(ps.filter((p) => ["posted", "approved", "ready"].includes(p.status)))).catch(() => setPosts([])); }, [brandId]);
  const fill = (x: Quiz | null) => {
    setQ(x);
    setF(x ? { answers: x.answers.join("\n"), correctBefore: x.correctBefore.join("\n"), correctAfter: (x.correctAfter ?? []).join("\n"), otherBefore: x.otherBefore ?? "", otherAfter: x.otherAfter ?? "", dmText: x.dmText ?? "", revealAt: toLocalInput(x.revealAt), revealComment: x.revealComment ?? "" } : empty);
  };
  useEffect(() => { if (postId) request<Quiz | null>("GET", `/api/posts/${postId}/quiz`).then(fill).catch(() => fill(null)); else fill(null); }, [postId]);
  const save = async (extra: Record<string, unknown> = {}) => {
    setBusy("save");
    try {
      fill(await request<Quiz>("PUT", `/api/posts/${postId}/quiz`, {
        answers: lines(f.answers), correctBefore: lines(f.correctBefore), correctAfter: lines(f.correctAfter),
        otherBefore: f.otherBefore, otherAfter: f.otherAfter, dmText: f.dmText, revealAt: f.revealAt ? fromLocalInput(f.revealAt) : null, revealComment: f.revealComment, ...extra,
      }));
      toast("success", "Saved");
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  return (
    <Card className="mb-6 p-5">
      <div className="mb-2 flex items-center gap-2 font-semibold"><Puzzle className="size-4" />Quiz post</div>
      <p className="mb-3 text-xs text-zinc-500">Correct answers get a reply that doesn't give the answer away until the reveal. At the reveal time Studio comments the answer on the post. Nothing runs until you approve it.</p>
      <Field label="Post">
        <Select value={postId} onChange={(e) => setPostId(e.target.value)}>
          <option value="">Choose a post…</option>
          {posts.map((p) => <option key={p.id} value={p.id}>{p.title}{p.quiz ? " · quiz" : ""}</option>)}
        </Select>
      </Field>
      {postId && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Accepted answers (one per line, every spelling)"><Textarea value={f.answers} onChange={(e) => setF({ ...f, answers: e.target.value })} placeholder={"صبر\nsabr\npatience"} /></Field>
          <Field label="Reply to correct answers before the reveal (no answer in it)"><Textarea value={f.correctBefore} onChange={(e) => setF({ ...f, correctBefore: e.target.value })} placeholder="Correct! 🎉 The answer is revealed tomorrow 🤍" /></Field>
          <Field label="Reply to correct answers after the reveal"><Textarea value={f.correctAfter} onChange={(e) => setF({ ...f, correctAfter: e.target.value })} /></Field>
          <Field label="Reply to other comments before the reveal (optional)"><Input value={f.otherBefore} onChange={(e) => setF({ ...f, otherBefore: e.target.value })} placeholder="Nice try! The answer is revealed tomorrow 🤍" /></Field>
          <Field label="Reveal time (optional)"><Input type="datetime-local" value={f.revealAt} onChange={(e) => setF({ ...f, revealAt: e.target.value })} /></Field>
          <Field label="Reveal comment (answer + reference)"><Textarea value={f.revealComment} onChange={(e) => setF({ ...f, revealComment: e.target.value })} /></Field>
          <Field label="Reply to other comments after the reveal (optional)"><Input value={f.otherAfter} onChange={(e) => setF({ ...f, otherAfter: e.target.value })} /></Field>
          <Field label="DM to correct answers (optional)"><Input value={f.dmText} onChange={(e) => setF({ ...f, dmText: e.target.value })} /></Field>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button size="sm" variant="secondary" loading={busy === "save"} onClick={() => save()}>Save</Button>
            {q && <Toggle checked={q.enabled} label="Quiz on" disabled={busy !== null} onChange={(v) => save({ enabled: v })} />}
            {q && !q.approved && (
              <Button size="sm" variant="primary" icon={<CheckCircle2 className="size-4" />} loading={busy === "approve"} onClick={async () => {
                if (!confirm("Approve this quiz? Studio will reply to answers and post the reveal comment automatically.")) return;
                setBusy("approve");
                try { fill(await request<Quiz>("POST", `/api/posts/${postId}/quiz/approve`, {})); toast("success", "Quiz approved"); } catch (e) { fail(e); } finally { setBusy(null); }
              }}>Approve quiz</Button>
            )}
            {q?.approved && <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3.5" />Approved</span>}
            {q?.revealedAt && <Badge tone="green">Revealed {relTime(q.revealedAt)}</Badge>}
            {q?.revealError && <span className="text-xs text-rose-600">Reveal failed: {q.revealError}</span>}
          </div>
        </div>
      )}
    </Card>
  );
}
