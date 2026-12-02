import { useEffect, useState } from "react";
import { Bot, BookOpen, CheckCircle2, RefreshCw, Trash2, Plus, Pencil } from "lucide-react";
import { request } from "../lib/api";
import { relTime } from "../lib/format";
import type { AutoAnswerSettings, CommentLog, KbFact, KnowledgeBase } from "../lib/types";
import { useToast } from "../state/toast";
import { Badge, Button, Card, Field, Input, Textarea, Toggle } from "./ui";

type View = {
  settings: Required<Pick<AutoAnswerSettings, "enabled" | "mode" | "maxPerHour" | "dmFollowUp" | "facebook" | "rescrapeHours" | "liveLookup">> & AutoAnswerSettings;
  kb: { approved: boolean; usable: number; facts: number; scrapedAt?: string; scrapeError?: string; pending?: { added: string[]; changed: string[]; removed: string[]; scrapedAt: string } };
  llm: boolean;
  facebookLinked: boolean;
};
type Kb = Omit<KnowledgeBase, "facts"> & { facts: (KbFact & { approved?: boolean })[]; approved: boolean; usable: number };
const KIND_ORDER = ["store", "faq", "contact", "policy", "page", "product"];

/** Automations page: Claude answers real questions from the owner-approved knowledge base. */
export function AutoAnswersCard({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const [v, setV] = useState<View | null>(null);
  const [kb, setKb] = useState<Kb | null>(null);
  const [log, setLog] = useState<CommentLog[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [showKb, setShowKb] = useState(false);
  const [edit, setEdit] = useState<{ id?: string; title: string; text: string; url: string } | null>(null);
  const [guidance, setGuidance] = useState("");
  const [emails, setEmails] = useState("");
  const base = `/api/brands/${brandId}`;
  const load = async () => {
    const [a, k, l] = await Promise.all([request<View>("GET", `${base}/answers`), request<Kb>("GET", `${base}/kb`), request<CommentLog[]>("GET", `${base}/answers/log?limit=50`)]);
    setV(a); setKb(k); setLog(l); setGuidance(a.settings.guidance ?? ""); setEmails((a.settings.notifyEmails ?? []).join(", "));
  };
  useEffect(() => { load().catch(() => setV(null)); }, [brandId]);
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); await load(); if (ok) toast("success", ok); } catch (e) { fail(e); } finally { setBusy(null); }
  };
  const patch = (body: Record<string, unknown>, ok?: string) => act("settings", () => request("PATCH", `${base}/answers`, body), ok);
  if (!v || !kb) return null;
  const s = v.settings;
  const shadowHours = s.shadowSince ? (Date.now() - Date.parse(s.shadowSince)) / 3600_000 : 0;
  const goLive = () => {
    if (!v.kb.approved) return toast("error", "Approve the knowledge base first");
    const early = shadowHours < 24;
    if (!confirm(`Go live? Studio will post Claude's answers under comments automatically (max ${s.maxPerHour}/hour), only from the approved facts.${early ? `\n\nShadow mode has only run ${Math.floor(shadowHours)} hours. Skip the rest of the shadow day?` : ""}`)) return;
    void patch({ mode: "live", skipShadowDay: early }, "Live");
  };
  const faqs = kb.facts.filter((f) => f.learned).sort((a, b) => Date.parse(b.learned!.at) - Date.parse(a.learned!.at));
  const facts = kb.facts.filter((f) => !f.learned).sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const blocked = new Set([...(kb.pending?.changed ?? []), ...(kb.pending?.removed ?? [])]);

  return (
    <Card className="mb-6 p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold"><Bot className="size-4" />Automatic answers {s.enabled && <Badge tone={s.mode === "live" ? "green" : "amber"}>{s.mode === "live" ? "Live" : "Shadow (drafts only)"}</Badge>}</div>
        <Toggle checked={s.enabled} disabled={busy !== null} label="Automatic answers" onChange={(on) => patch({ enabled: on }, on ? "On in shadow mode: drafts only" : "Off")} />
      </div>
      <p className="text-xs text-zinc-500">Claude answers real questions (price, sizes, how to order, COD…) using only the facts you approve below, in your brand voice and the commenter's language. Complaints, refunds, order status, personal data, abuse and anything not covered stay in "Needs a reply". Shadow mode drafts without posting, so you can check them first.</p>
      {!v.llm && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Claude isn't connected: add a Claude token or API key in Settings.</p>}

      <div className="mt-3 flex flex-wrap items-end gap-3">
        {s.enabled && s.mode === "shadow" && <Button size="sm" variant="primary" disabled={busy !== null} onClick={goLive}>Go live</Button>}
        {s.enabled && s.mode === "live" && <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => patch({ mode: "shadow" }, "Back to shadow mode")}>Back to shadow</Button>}
        <Field label="Max answers per hour"><Input type="number" min={1} max={60} className="w-24" defaultValue={s.maxPerHour} onBlur={(e) => Number(e.target.value) !== s.maxPerHour && patch({ maxPerHour: Number(e.target.value) }, "Saved")} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-violet-600" checked={s.dmFollowUp} onChange={(e) => patch({ dmFollowUp: e.target.checked })} />Also DM the product link (Instagram)</label>
        <label className="flex items-center gap-2 text-sm" title="When the knowledge base doesn't cover a question, read the website now and answer only if it clearly says"><input type="checkbox" className="size-4 accent-violet-600" checked={s.liveLookup} onChange={(e) => patch({ liveLookup: e.target.checked })} />Check the website live when facts don't cover it</label>
        <label className={`flex items-center gap-2 text-sm ${v.facebookLinked ? "" : "opacity-50"}`} title={v.facebookLinked ? "" : "Link a Facebook Page first"}><input type="checkbox" className="size-4 accent-violet-600" disabled={!v.facebookLinked} checked={s.facebook} onChange={(e) => patch({ facebook: e.target.checked })} />Facebook Page comments too</label>
      </div>
      {s.facebookError && <p className="mt-2 text-xs text-red-600">Facebook: {s.facebookError}</p>}
      <Field label="Email these people when Claude can't find an answer (empty = the daily email's recipients)" className="mt-3">
        <div className="flex gap-2">
          <Input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="owner@example.com, zain@example.com" />
          {emails !== (s.notifyEmails ?? []).join(", ") && <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => patch({ notifyEmails: emails.split(/[,\s]+/).filter(Boolean) }, "Saved")}>Save</Button>}
        </div>
      </Field>
      {s.notifyError && <p className="mt-1 text-xs text-red-600">Notification: {s.notifyError}</p>}

      <div className="mt-4 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <div className="mb-1 text-sm font-medium">Learned FAQ <Badge>{faqs.length}</Badge></div>
        <p className="mb-2 text-xs text-zinc-500">Your answers to questions Claude couldn't answer, and answers it found on the website when someone asked. The same question in any wording is answered automatically next time. Editing an entry needs approval again.</p>
        {!faqs.length ? <p className="text-xs text-zinc-500">Nothing learned yet.</p> : (
          <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {faqs.map((f) => (
              <li key={f.id} className="rounded-md border border-zinc-200 p-2 text-xs dark:border-zinc-800">
                <div className="mb-1 flex items-center gap-2">
                  <Badge tone={f.learned!.from === "owner" ? "violet" : "blue"}>{f.learned!.from === "owner" ? "your answer" : "from the website"}</Badge>
                  {f.approved ? <span className="text-emerald-700 dark:text-emerald-300">in use</span> : <Badge tone="amber">needs approval</Badge>}
                  <span className="text-zinc-400">{relTime(f.learned!.at)}</span>
                  <span className="ml-auto flex items-center gap-1">
                    {!f.approved && <Button size="sm" variant="primary" disabled={busy !== null} onClick={() => act("fa", () => request("POST", `${base}/kb/facts/${encodeURIComponent(f.id)}/approve`, {}), "Approved")}>Approve</Button>}
                    <button aria-label="Edit" onClick={() => { setShowKb(true); setEdit({ id: f.id, title: f.title, text: f.text, url: f.url ?? "" }); }}><Pencil className="size-3.5" /></button>
                    <button aria-label="Remove" onClick={() => confirm(`Remove this FAQ entry?`) && act("rm", () => request("DELETE", `${base}/kb/facts/${encodeURIComponent(f.id)}`), "Removed")}><Trash2 className="size-3.5" /></button>
                  </span>
                </div>
                <div className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{f.text}</div>
                {(f.learned!.urls ?? []).map((u) => <a key={u} className="mr-2 text-violet-600 underline" href={u} target="_blank" rel="noreferrer">{u}</a>)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-4 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <BookOpen className="size-4" /><span className="font-medium">Knowledge base</span>
          <span className="text-zinc-500">{facts.length} facts{kb.scrapedAt ? ` · website read ${relTime(kb.scrapedAt)}` : ""}</span>
          {v.kb.approved ? <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3.5" />Approved {kb.approval ? relTime(kb.approval.at) : ""}</span> : facts.length > 0 && <Badge tone="amber">Needs your approval</Badge>}
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setShowKb(!showKb)}>{showKb ? "Hide" : "Review facts"}</Button>
            <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" />} loading={busy === "scrape"} disabled={busy !== null} onClick={() => act("scrape", () => request("POST", `${base}/kb/scrape`, {}), "Website read")}>Read website</Button>
            {!v.kb.approved && facts.length > 0 && (
              <Button size="sm" variant="primary" icon={<CheckCircle2 className="size-4" />} disabled={busy !== null} onClick={() => confirm(`Approve all ${facts.length} facts and the extra rules? Claude will answer only from these.`) && act("approve", () => request("POST", `${base}/kb/approve`, {}), "Knowledge base approved")}>Approve</Button>
            )}
          </div>
        </div>
        {kb.scrapeError && <p className="mt-2 text-xs text-red-600">Website: {kb.scrapeError}</p>}
        {kb.pending && (
          <div className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            The website changed ({relTime(kb.pending.scrapedAt)}): {kb.pending.added.length} new, {kb.pending.changed.length} changed, {kb.pending.removed.length} removed. Changed and removed facts aren't used until you review them.
            {[...kb.pending.changed, ...kb.pending.removed].length > 0 && <div className="mt-1">Affected: {[...kb.pending.changed, ...kb.pending.removed].join(", ")}</div>}
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="primary" disabled={busy !== null} onClick={() => act("accept", () => request("POST", `${base}/kb/pending/accept`, {}), "Taken: approve the knowledge base again")}>Take the new website facts</Button>
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => act("discard", () => request("POST", `${base}/kb/pending/discard`, {}))}>Keep the old ones</Button>
            </div>
          </div>
        )}
        {showKb && (
          <div className="mt-3 space-y-3">
            <Field label="Extra rules for the answerer (part of what you approve)">
              <Textarea value={guidance} onChange={(e) => setGuidance(e.target.value)} placeholder="e.g. Always suggest the WhatsApp number on the contact page for custom orders." />
            </Field>
            {guidance !== (s.guidance ?? "") && <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => patch({ guidance }, "Saved: approve the knowledge base again")}>Save rules</Button>}
            <div className="flex items-center justify-between"><span className="text-sm font-medium">Facts</span><Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setEdit({ title: "", text: "", url: "" })}>Add a fact / FAQ</Button></div>
            {edit && (
              <div className="space-y-2 rounded-md border border-violet-200 p-3 dark:border-violet-900">
                <Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="Title (e.g. 12.12 sale)" />
                <Textarea value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} placeholder="The fact, exactly as Claude may use it" />
                <Input value={edit.url} onChange={(e) => setEdit({ ...edit, url: e.target.value })} placeholder="Link (optional)" />
                <div className="flex gap-2">
                  <Button size="sm" variant="primary" disabled={!edit.title.trim() || !edit.text.trim() || busy !== null} onClick={() => act("fact", async () => { await request("POST", `${base}/kb/facts`, { id: edit.id, title: edit.title, text: edit.text, url: edit.url || undefined }); setEdit(null); }, "Saved: approve the knowledge base again")}>Save</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
                </div>
              </div>
            )}
            <ul className="max-h-[28rem] space-y-2 overflow-y-auto pr-1">
              {facts.map((f: KbFact) => (
                <li key={f.id} className={`rounded-md border p-2 text-xs dark:border-zinc-800 ${blocked.has(f.id) ? "border-amber-300 bg-amber-50/60 dark:bg-amber-950/30" : "border-zinc-200"}`}>
                  <div className="mb-1 flex items-center gap-2">
                    <span className="font-medium">{f.title}</span><Badge>{f.source === "owner" ? "yours" : f.kind}</Badge>
                    {blocked.has(f.id) && <Badge tone="amber">changed on website</Badge>}
                    <span className="ml-auto flex gap-1">
                      <button aria-label="Edit" onClick={() => setEdit({ id: f.id, title: f.title, text: f.text, url: f.url ?? "" })}><Pencil className="size-3.5" /></button>
                      <button aria-label="Remove" onClick={() => confirm(`Remove "${f.title}"?`) && act("rm", () => request("DELETE", `${base}/kb/facts/${encodeURIComponent(f.id)}`), "Removed: approve the knowledge base again")}><Trash2 className="size-3.5" /></button>
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">{f.text}</div>
                  {f.url && <a className="text-violet-600 underline" href={f.url} target="_blank" rel="noreferrer">{f.url}</a>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="mt-4">
        <div className="mb-2 text-sm font-medium">Answer log</div>
        {!log.length ? <p className="text-xs text-zinc-500">Nothing yet. Questions made after switching on appear here.</p> : (
          <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {log.map((c) => {
              const a = c.answer!;
              return (
                <li key={c.id} className="rounded-md border border-zinc-200 p-2 text-xs dark:border-zinc-800">
                  <div className="mb-1 flex items-center gap-2 text-zinc-500">
                    {c.platform === "facebook" ? "Facebook" : "Instagram"} · @{c.username} · {relTime(a.at)}
                    {a.decision === "answer" ? <Badge tone={a.mode === "live" ? (a.deletedAt ? "gray" : "green") : "violet"}>{a.mode === "live" ? (a.deletedAt ? "posted, deleted" : "posted") : "draft"}</Badge> : <Badge tone="amber">left for you</Badge>}
                    {a.mode === "live" && a.replyId && !a.deletedAt && (
                      <Button size="sm" variant="ghost" className="ml-auto" icon={<Trash2 className="size-3.5" />} disabled={busy !== null} onClick={() => confirm("Delete this reply from the comments? The question goes back to Needs a reply.") && act(c.id, () => request("POST", `/api/comments/${c.id}/auto-answer/delete`, {}), "Deleted")}>Delete reply</Button>
                    )}
                  </div>
                  <div className="text-zinc-800 dark:text-zinc-200">“{c.text}”</div>
                  {a.reply && <div className="mt-1">→ {a.reply}</div>}
                  {a.dm && <div className="mt-1 text-zinc-500">DM: {a.dm}</div>}
                  {a.reason && <div className="mt-1 text-zinc-500">{a.reason}</div>}
                  {a.factIds.length > 0 && <div className="mt-1 text-zinc-400">{a.source === "website" ? "Read live from the website: " : "Facts: "}{a.factIds.join(", ")}</div>}
                  {(a.sourceUrls ?? []).map((u) => <a key={u} className="mr-2 text-violet-600 underline" href={u} target="_blank" rel="noreferrer">{u}</a>)}
                  {a.askOwner && <div className="mt-1 text-amber-700 dark:text-amber-300">Asked you for the answer{a.notifiedAt ? ` (emailed ${relTime(a.notifiedAt)})` : ""}. Your reply in Needs a reply is saved for next time.</div>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}
