import { useEffect, useState } from "react";
import { CheckCircle2, HelpCircle, Heart, Puzzle, Send, X } from "lucide-react";
import { api, request } from "../lib/api";
import { relTime } from "../lib/format";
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
  const [noFaq, setNoFaq] = useState<Record<string, boolean>>({});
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
                <div className="mb-1 text-xs text-zinc-500">{c.platform === "facebook" ? "Facebook · " : ""}@{c.username} · {relTime(c.commentedAt ?? c.createdAt)}</div>
                <div className="mb-2 whitespace-pre-wrap">{c.text}</div>
                {c.answer?.decision === "answer" && c.answer.reply && (
                  <div className="mb-2 rounded-md bg-violet-50 p-2 text-xs dark:bg-violet-950/40">
                    <span className="font-medium">Draft answer{c.answer.mode === "shadow" ? " (shadow)" : ""}:</span> {c.answer.reply}
                    <button className="ml-2 underline" onClick={() => setAnswers({ ...answers, [c.id]: c.answer!.reply! })}>Use draft</button>
                  </div>
                )}
                {c.answer?.decision === "skip" && c.answer.reason && <div className="mb-2 text-xs text-zinc-500">Not auto-answered: {c.answer.reason}</div>}
                {c.answer?.askOwner && <label className="mb-2 flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400"><input type="checkbox" className="size-3.5 accent-violet-600" checked={!noFaq[c.id]} onChange={(e) => setNoFaq({ ...noFaq, [c.id]: !e.target.checked })} />Save my answer to the FAQ so this is answered automatically next time</label>}
                <div className="flex gap-2">
                  <Input value={answers[c.id] ?? ""} onChange={(x) => setAnswers({ ...answers, [c.id]: x.target.value })} placeholder="Your reply" />
                  <Button size="sm" variant="primary" icon={<Send className="size-4" />} disabled={!answers[c.id]?.trim() || busy !== null} loading={busy === c.id} onClick={() => act(c.id, () => request("POST", `/api/comments/${c.id}/answer`, { text: answers[c.id], saveFaq: !noFaq[c.id] }), noFaq[c.id] ? "Replied" : "Replied and saved to the FAQ")}>Reply</Button>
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
const empty = { answers: "", dmCorrect: "", dmWrong: "", answerText: "", publicAck: true, publicAckTexts: "" };

/** Automations page: a quiz / fill-in-the-blank post. Every comment gets one DM with the verdict and the answer. */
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
    setF(x ? { answers: x.answers.join("\n"), dmCorrect: x.dmCorrect.join("\n"), dmWrong: x.dmWrong.join("\n"), answerText: x.answerText, publicAck: x.publicAck !== false, publicAckTexts: (x.publicAckTexts ?? []).join("\n") } : empty);
  };
  useEffect(() => { if (postId) request<Quiz | null>("GET", `/api/posts/${postId}/quiz`).then(fill).catch(() => fill(null)); else fill(null); }, [postId]);
  const save = async (extra: Record<string, unknown> = {}) => {
    setBusy("save");
    try {
      fill(await request<Quiz>("PUT", `/api/posts/${postId}/quiz`, {
        answers: lines(f.answers), dmCorrect: lines(f.dmCorrect), dmWrong: lines(f.dmWrong), answerText: f.answerText,
        publicAck: f.publicAck, ...(lines(f.publicAckTexts).length ? { publicAckTexts: lines(f.publicAckTexts) } : {}), ...extra,
      }));
      toast("success", "Saved");
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  return (
    <Card className="mb-6 p-5">
      <div className="mb-2 flex items-center gap-2 font-semibold"><Puzzle className="size-4" />Quiz post</div>
      <p className="mb-3 text-xs text-zinc-500">Every comment on the post gets one DM: "correct" or "not quite", then the answer with the full saying and its reference. Nothing about the answer is posted publicly, so nobody's guess is spoiled. Instagram allows the DM within 7 days of the comment. Nothing runs until you approve it.</p>
      <Field label="Post">
        <Select value={postId} onChange={(e) => setPostId(e.target.value)}>
          <option value="">Choose a post…</option>
          {posts.map((p) => <option key={p.id} value={p.id}>{p.title}{p.quiz ? " · quiz" : ""}</option>)}
        </Select>
      </Field>
      {postId && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Accepted answers (one per line, every spelling)"><Textarea value={f.answers} onChange={(e) => setF({ ...f, answers: e.target.value })} placeholder={"صبر\nsabr\npatience"} /></Field>
          <Field label="Answer, full saying and reference (sent in every DM)"><Textarea value={f.answerText} onChange={(e) => setF({ ...f, answerText: e.target.value })} className="min-h-24" /></Field>
          <Field label="DM opening when correct (one per line, rotated)"><Textarea value={f.dmCorrect} onChange={(e) => setF({ ...f, dmCorrect: e.target.value })} placeholder={"Correct! 🎉\nYou got it! 🤍"} /></Field>
          <Field label="DM opening otherwise (one per line, rotated)"><Textarea value={f.dmWrong} onChange={(e) => setF({ ...f, dmWrong: e.target.value })} placeholder={"Not quite 🤍\nClose! 🤍"} /></Field>
          <div className="sm:col-span-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-violet-600" checked={f.publicAck} onChange={(e) => setF({ ...f, publicAck: e.target.checked })} />Also reply publicly that a DM was sent</label>
            {f.publicAck && <Textarea className="mt-2" value={f.publicAckTexts} onChange={(e) => setF({ ...f, publicAckTexts: e.target.value })} placeholder={"Sent you a DM 📩\nCheck your DMs 📩"} />}
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button size="sm" variant="secondary" loading={busy === "save"} onClick={() => save()}>Save</Button>
            {q && <Toggle checked={q.enabled} label="Quiz on" disabled={busy !== null} onChange={(v) => save({ enabled: v })} />}
            {q && !q.approved && (
              <Button size="sm" variant="primary" icon={<CheckCircle2 className="size-4" />} loading={busy === "approve"} onClick={async () => {
                if (!confirm("Approve this quiz? Studio will DM every commenter on this post automatically.")) return;
                setBusy("approve");
                try { fill(await request<Quiz>("POST", `/api/posts/${postId}/quiz/approve`, {})); toast("success", "Quiz approved"); } catch (e) { fail(e); } finally { setBusy(null); }
              }}>Approve quiz</Button>
            )}
            {q?.approved && <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3.5" />Approved</span>}
          </div>
        </div>
      )}
    </Card>
  );
}
