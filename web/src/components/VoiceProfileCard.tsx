// Brand Brain → "Your voice": make a voice profile from 3 of the owner's own reels (whisper on this PC), check and
// edit the draft, then approve it. Nothing uses the profile until it is approved here (server/src/voice-profile.ts).
import { useEffect, useState } from "react";
import { Check, Loader2, Mic, Trash2 } from "lucide-react";
import { request } from "../lib/api";
import type { Asset, VoiceProfile } from "../lib/types";
import { useToast } from "../state/toast";
import { Badge, Button, Card, ChipInput, Field, SectionTitle, Textarea } from "./ui";

type Job = { state: "running" | "done" | "failed"; step: string; error?: string };
type View = { approved: VoiceProfile | null; draft: VoiceProfile | null; job: Job | null; hosted?: boolean; hostedNote?: string };

const path = (brandId: string) => `/api/brands/${encodeURIComponent(brandId)}/voice-profile`;
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function VoiceProfileCard({ brandId, videos }: { brandId: string; videos: Asset[] }) {
  const { toast, fail } = useToast();
  const [view, setView] = useState<View | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [pasted, setPasted] = useState("");
  const [edit, setEdit] = useState<VoiceProfile | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    try {
      const v = await request<View>("GET", path(brandId));
      setView(v);
      setEdit(v.draft ?? v.approved);
    } catch (e) {
      fail(e, "Couldn't load the voice profile");
    }
  };
  useEffect(() => void load(), [brandId]); // eslint-disable-line react-hooks/exhaustive-deps
  // follow a running transcription
  useEffect(() => {
    if (view?.job?.state !== "running") return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [view?.job?.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const draft = () =>
    run("draft", async () => {
      const transcripts = pasted.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).slice(0, 3);
      const v = await request<View>("POST", `${path(brandId)}/draft`, picked.length ? { assetIds: picked } : { transcripts });
      setView(v);
      setEdit(v.draft ?? v.approved);
      toast("info", v.job?.state === "running" ? "Transcribing your reels" : "Draft ready", "Check it, edit anything that isn't you, then approve it.");
    });
  const save = (approve: boolean) =>
    run(approve ? "approve" : "save", async () => {
      const v = await request<View>("PUT", path(brandId), { profile: edit, approve });
      setView(v);
      setEdit(v.draft ?? v.approved);
      toast("success", approve ? "Voice approved" : "Draft saved", approve ? "New posts, hooks and captions will be written in this voice." : undefined);
    });
  const remove = (which: "draft" | "approved") =>
    confirm(which === "draft" ? "Throw this draft away?" : "Remove your approved voice? Posts go back to the tone of voice above.") &&
    run("remove", async () => {
      const v = await request<View>("DELETE", `${path(brandId)}?which=${which}`);
      setView(v);
      setEdit(v.draft ?? v.approved);
    });

  const isDraft = !!view?.draft;
  const running = view?.job?.state === "running";
  const set = <K extends keyof VoiceProfile>(k: K, v: VoiceProfile[K]) => edit && setEdit({ ...edit, [k]: v });
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : picked.length < 3 ? [...picked, id] : picked);

  return (
    <Card className="mt-6 p-5">
      <SectionTitle right={view?.approved ? <Badge tone="green">Approved</Badge> : isDraft ? <Badge tone="amber">Draft: not used yet</Badge> : undefined}>
        <span className="inline-flex items-center gap-1.5"><Mic className="size-4" />Your voice</span>
      </SectionTitle>
      <p className="mb-3 text-sm text-zinc-500">
        Pick 3 of your own reels where you talk. Studio transcribes them on this computer, measures how fast you speak and drafts how you talk. Nothing uses it until you
        approve it. It never takes numbers or results from what you said: add proof you can use yourself.
      </p>

      {/* make a draft */}
      <div className="space-y-2">
        {view?.hosted ? (
          <p className="text-xs text-amber-700 dark:text-amber-400">{view.hostedNote}</p>
        ) : videos.length ? (
          <div className="flex flex-wrap gap-2">
            {videos.map((a) => (
              <label key={a.id} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-200 px-2 py-1 text-xs dark:border-zinc-700">
                <input type="checkbox" checked={picked.includes(a.id)} disabled={!picked.includes(a.id) && picked.length >= 3} onChange={() => toggle(a.id)} />
                <span className="max-w-48 truncate">{a.originalName}</span>
              </label>
            ))}
          </div>
        ) : (
          <p className="text-xs text-zinc-500">Upload a few of your own reels to the brand assets below first, or paste what you said in them.</p>
        )}
        {(view?.hosted || !videos.length || !picked.length) && (
          <Field label="Or paste what you said in up to 3 reels" hint="One reel per paragraph (blank line between them). The speaking rate can't be measured from text.">
            <Textarea value={pasted} onChange={(e) => setPasted(e.target.value)} className="min-h-20 text-xs" />
          </Field>
        )}
        <div className="flex items-center gap-2">
          <Button size="sm" variant="primary" icon={<Mic className="size-4" />} loading={busy === "draft"} disabled={running || (!picked.length && !pasted.trim())} onClick={draft}>
            {view?.approved || isDraft ? "Make a new draft" : "Learn my voice"}
          </Button>
          {picked.length > 0 && picked.length < 3 && <span className="text-xs text-zinc-500">{picked.length}/3 picked: 3 works best</span>}
          {running && <span className="inline-flex items-center gap-1.5 text-xs text-violet-600"><Loader2 className="size-3.5 animate-spin" />{view?.job?.step}</span>}
          {view?.job?.state === "failed" && <span className="text-xs text-rose-600">{view.job.error}</span>}
        </div>
      </div>

      {/* check, edit, approve */}
      {edit && (
        <div className="mt-4 space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div className="text-xs text-zinc-500">
            {isDraft ? "Draft: edit anything that isn't you, then approve." : "Approved: used for new posts, hooks and captions."}
            {edit.wordsPerSec ? ` You speak about ${edit.wordsPerSec} words a second; the beat sheet uses this for its estimates.` : ""}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Words you use"><ChipInput value={edit.wordsUsed} onChange={(v) => set("wordsUsed", v)} /></Field>
            <Field label="Words you never say"><ChipInput value={edit.wordsNeverSaid} onChange={(v) => set("wordsNeverSaid", v)} /></Field>
            <Field label="Emoji you use in captions"><ChipInput value={edit.emoji} onChange={(v) => set("emoji", v)} /></Field>
            <Field label="Pace"><Textarea value={edit.pace ?? ""} onChange={(e) => set("pace", e.target.value)} className="min-h-10" /></Field>
            <Field label="Swearing"><Textarea value={edit.swearing ?? ""} onChange={(e) => set("swearing", e.target.value)} className="min-h-10" placeholder="never / mild / often" /></Field>
            <Field label="Proof you can use" hint="Only what you can stand behind. Studio never fills this in."><Textarea value={edit.proof.join("\n")} onChange={(e) => set("proof", lines(e.target.value))} className="min-h-10" /></Field>
          </div>
          <Field label="Sample lines in your voice" hint="One per line"><Textarea value={edit.sampleLines.join("\n")} onChange={(e) => set("sampleLines", lines(e.target.value))} /></Field>
          {edit.excerpts.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-medium text-zinc-500">From your reels (what this was based on)</div>
              <ul className="space-y-1 text-xs text-zinc-600 dark:text-zinc-400">{edit.excerpts.map((x, i) => <li key={i}>“{x}”</li>)}</ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" icon={<Check className="size-4" />} loading={busy === "approve"} onClick={() => save(true)}>
              {isDraft ? "Approve this voice" : "Save"}
            </Button>
            {isDraft && <Button size="sm" loading={busy === "save"} onClick={() => save(false)}>Save draft</Button>}
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} loading={busy === "remove"} onClick={() => remove(isDraft ? "draft" : "approved")}>
              {isDraft ? "Discard draft" : "Remove"}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
