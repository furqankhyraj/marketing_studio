// Reject & delete: the owner taps why (one or more reasons), then confirms. The post's media is deleted and the post
// removed; the reasons stay with the brand so the next posts avoid the same thing.
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { REJECT_REASONS } from "../../../shared/types.ts";
import { api } from "../lib/api";
import { cx } from "../lib/format";
import { Button, Modal, Textarea } from "./ui";

export function RejectDialog({ post, onClose, onDone }: { post: { id: string; title: string } | null; onClose: () => void; onDone: (id: string) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  useEffect(() => {
    setPicked([]);
    setNote("");
    setErr(undefined);
  }, [post?.id]);

  const other = picked.includes("other");
  const ready = picked.length > 0 && (!other || note.trim().length > 0);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const confirm = async () => {
    if (!post || !ready) return;
    setBusy(true);
    setErr(undefined);
    try {
      await api.rejectPost(post.id, { reasons: picked, ...(note.trim() ? { note: note.trim() } : {}) });
      onDone(post.id);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!post}
      onClose={() => (busy ? null : onClose())}
      title={<span className="flex items-center gap-2"><Trash2 className="size-5 text-rose-500" />Why are you rejecting it?</span>}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Keep it</Button>
          <Button variant="danger" loading={busy} disabled={!ready} onClick={confirm}>Reject &amp; delete</Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-zinc-500">“{post?.title}”</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Reasons">
        {REJECT_REASONS.map((r) => {
          const on = picked.includes(r.id);
          return (
            <button
              key={r.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(r.id)}
              className={cx(
                "rounded-full border px-3.5 py-2 text-sm transition",
                on ? "border-rose-500 bg-rose-50 font-medium text-rose-800 dark:bg-rose-950/50 dark:text-rose-200" : "border-zinc-200 text-zinc-700 hover:border-zinc-400 dark:border-zinc-700 dark:text-zinc-300",
              )}
            >
              {r.label}
            </button>
          );
        })}
      </div>
      <Textarea
        className="mt-3"
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={other ? "Kya theek nahi tha? (zaroori)" : "Kuch aur batana ho to (optional)"}
        dir="auto"
      />
      <p className="mt-3 text-xs text-zinc-500">The video or images are deleted for good. Studio keeps the title, the type of post, its music and your reasons, so it doesn't make the same kind of post again.</p>
      {err && <p className="mt-2 text-sm text-rose-700 dark:text-rose-300">{err}</p>}
    </Modal>
  );
}
