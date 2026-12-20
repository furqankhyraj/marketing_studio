import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { AlertTriangle, CalendarClock, Check, Copy, Download, ExternalLink, ImagePlus, Pencil, Plus, Send, Trash2, X } from "lucide-react";
import { NeedBrand } from "../components/media";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea, Toggle } from "../components/ui";
import { api, request } from "../lib/api";
import { relTime } from "../lib/format";
import type { LinkedInCard, LinkedInDraft, LinkedInNote, LinkedInSettings, LinkedInTopic } from "../lib/types";
import { useBrands } from "../state/brand";
import { useToast } from "../state/toast";
import { DESIRES, DESIRE_MEANING, type Desire } from "../../../shared/desire.ts";

type View = {
  settings: LinkedInSettings; starterTopics: LinkedInTopic[]; page: { name: string; adminUrl?: string } | null; byHand: boolean; appReady: boolean; redirectUri: string; scopes: string[];
  account: { name: string; expiresAt: string; daysLeft: number; expired: boolean } | null;
  mailReady: boolean; notifyTo: string[]; llm: boolean; today: { attempts: number; done: boolean; error?: string } | null; writing: { step: string; since: string } | null; writeError: string | null; notes: LinkedInNote[]; objects: string[]; drafts: LinkedInDraft[];
};
const STATUS: Record<LinkedInDraft["status"], { label: string; tone: "amber" | "green" | "gray" | "red" | "blue" }> = {
  pending: { label: "Waiting for you", tone: "amber" }, ready: { label: "Ready to post", tone: "blue" }, scheduled: { label: "Scheduled", tone: "blue" }, publishing: { label: "Posting", tone: "blue" }, posted: { label: "Posted", tone: "green" },
  skipped: { label: "Skipped", tone: "gray" }, failed: { label: "Not posted", tone: "red" }, unknown: { label: "Check LinkedIn", tone: "red" },
};
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const tomorrowAt9 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return localInput(d); };
const Notice = ({ children }: { children: ReactNode }) => (
  <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"><AlertTriangle className="mt-0.5 size-4 shrink-0" /><div className="min-w-0 space-y-2">{children}</div></div>
);

const LAYOUTS: [LinkedInCard["layout"], string][] = [["number", "Giant number"], ["object", "Large object"], ["paper", "Document"], ["versus", "Before and after"], ["chart", "Chart"], ["quote", "Quote on paper"], ["steps", "Steps"]];
type Pair = { label: string; value: string };
const pairs = (v: Pair[] = []) => v.map((b) => `${b.label} = ${b.value}`).join("\n");
const unpair = (t: string): Pair[] => t.split("\n").filter((l) => l.trim()).map((l) => { const [label, value] = l.split("="); return { label: label.trim(), value: (value ?? "").trim() }; });
/** The words and objects on the picture; the server checks them and draws it again. */
function CardEditor({ c, objects, onChange }: { c: LinkedInCard; objects: string[]; onChange: (c: LinkedInCard) => void }) {
  const set = (p: Partial<LinkedInCard>) => onChange({ ...c, ...p });
  const pick = (label: string, key: "object" | "object2") => (
    <Field label={label}><Select value={c[key] ?? ""} onChange={(e) => set({ [key]: e.target.value || undefined })}><option value="">None</option>{objects.map((o) => <option key={o} value={o}>{o[0].toUpperCase() + o.slice(1)}</option>)}</Select></Field>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Picture"><Select value={c.layout} onChange={(e) => set({ layout: e.target.value as LinkedInCard["layout"] })}>{LAYOUTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      {c.layout === "number" && <Field label="Number"><Input value={c.number ?? ""} onChange={(e) => set({ number: e.target.value })} /></Field>}
      {c.layout !== "versus" && <Field label="Headline"><Input value={c.headline} onChange={(e) => set({ headline: e.target.value })} /></Field>}
      {c.layout !== "versus" && <Field label="Words to colour" hint="Copied exactly from the headline"><Input value={c.highlight ?? ""} onChange={(e) => set({ highlight: e.target.value })} /></Field>}
      {c.layout === "versus" && ["Before", "After"].map((l, i) => <Field key={l} label={l}><Input value={c.points?.[i] ?? ""} onChange={(e) => set({ points: [0, 1].map((j) => (j === i ? e.target.value : c.points?.[j] ?? "")) })} /></Field>)}
      {c.layout === "paper" && (["title", "stamp", "blank", "note"] as const).map((k) => <Field key={k} label={{ title: "Document name", stamp: "Stamp", blank: "Empty line", note: "Red note" }[k]}><Input value={c[k] ?? ""} onChange={(e) => set({ [k]: e.target.value })} /></Field>)}
      {c.layout === "paper" && <Field label="Lines" hint="2 or 3, one per line: label = value"><Textarea className="min-h-20" defaultValue={pairs(c.rows)} onChange={(e) => set({ rows: unpair(e.target.value) })} /></Field>}
      {c.layout === "quote" && <Field label="Exact quote"><Input value={c.quote ?? ""} onChange={(e) => set({ quote: e.target.value })} /></Field>}
      {c.layout === "quote" && <Field label="Where it's from"><Input value={c.source ?? ""} onChange={(e) => set({ source: e.target.value })} /></Field>}
      {c.layout === "chart" && <Field label="Bars" hint="One per line: label = value"><Textarea className="min-h-20" defaultValue={pairs(c.bars)} onChange={(e) => set({ bars: unpair(e.target.value) })} /></Field>}
      {c.layout === "steps" && <Field label="Steps" hint="3 or 4, in order, one per line: label = value (value may be empty)"><Textarea className="min-h-24" defaultValue={pairs(c.steps)} onChange={(e) => set({ steps: unpair(e.target.value) })} /></Field>}
      {c.layout === "steps" && <Field label="Step that goes wrong" hint="Its number; empty for none"><Input value={c.mark ?? ""} onChange={(e) => set({ mark: Number(e.target.value) || undefined })} /></Field>}
      {c.layout === "steps" && <Field label="Red note"><Input value={c.note ?? ""} onChange={(e) => set({ note: e.target.value })} /></Field>}
      {!["paper", "steps"].includes(c.layout) && pick(c.layout === "versus" ? "Object before" : "Object", "object")}
      {c.layout === "versus" && pick("Object after", "object2")}
    </div>
  );
}

function Draft({ d, v, base, brandId, onChange }: { d: LinkedInDraft; v: View; base: string; brandId: string; onChange: () => Promise<void> }) {
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ text: string; altText: string; card?: LinkedInCard } | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const url = `${base}/drafts/${d.id}`;
  const open = d.status === "pending" || d.status === "failed";
  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try { await fn(); if (done) toast("success", done); } catch (e) { fail(e); } finally { await onChange(); setBusy(null); }
  };
  const offline = !v.byHand && (!v.account || v.account.expired);
  const approve = () => {
    if (v.byHand) return void run("approve", () => request("POST", `${url}/approve`, { contentHash: d.contentHash }), "Approved. Now post it on the page");
    if (!confirm(`Post this to LinkedIn now as ${v.account?.name || "you"}?`)) return;
    void run("approve", async () => {
      const r = await request<LinkedInDraft>("POST", `${url}/approve`, { contentHash: d.contentHash });
      if (r.status !== "posted") throw new Error(r.error ?? "LinkedIn didn't take the post");
    }, "Posted to LinkedIn");
  };
  const schedule = (at = new Date(time!).toISOString()) => run("schedule", async () => {
    await request("POST", `${url}/approve`, { contentHash: d.contentHash, scheduledAt: at });
    setTime(null);
  }, v.byHand ? "Approved. You'll get an email at that time" : "Scheduled");
  // Studio's suggested time, while it's still ahead: approving it is one tap
  const suggested = d.suggestedAt && Date.parse(d.suggestedAt) > Date.now() + 60_000 ? d.suggestedAt : undefined;
  const saveEdit = () => run("save", async () => {
    const card = edit!.card && JSON.stringify(edit!.card) !== JSON.stringify(d.card) ? edit!.card : undefined;
    await request("PATCH", url, { text: edit!.text, altText: edit!.altText, card });
    setEdit(null);
  }, "Saved. Approve it when it's right");
  const replaceImage = (f?: File) => f && run("image", async () => {
    const [a] = await api.uploadAssets(brandId, [f]);
    await request("PATCH", url, { assetId: a.id });
  }, "Image replaced");
  const c = edit?.card;
  const others = (d.pictures ?? []).filter((p) => JSON.stringify(p.card) !== JSON.stringify(d.card));

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 p-4 pb-3 text-sm">
        <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
        {d.topicName && <span className="font-medium">{d.topicName}</span>}
        <span className="text-zinc-500">{(d.status === "scheduled" || d.status === "ready") && d.scheduledAt ? when(d.scheduledAt) : open && suggested ? `Suggested for ${when(suggested)}` : relTime(d.postedAt ?? d.createdAt)}</span>
        {d.postUrl && <a className="ml-auto inline-flex items-center gap-1 text-violet-600 underline" href={d.postUrl} target="_blank" rel="noreferrer">View post <ExternalLink className="size-3.5" /></a>}
      </div>
      <div className="grid gap-5 p-4 pt-0 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <div>
          <img src={d.imageUrl} alt={d.altText} className="w-full rounded-lg" />
          {open && (
            <>
              {others.length > 0 && !edit && (
                <div className="mt-3">
                  <p className="text-xs text-zinc-500">Or use one of these</p>
                  <div className="mt-1.5 grid grid-cols-3 gap-2">{others.map((p) => <button key={p.imageUrl} type="button" disabled={!!busy} aria-label={`Use this picture: ${p.altText}`} className="overflow-hidden rounded-md border border-zinc-200 hover:border-violet-500 disabled:opacity-50 dark:border-zinc-800" onClick={() => run("swap", () => request("PATCH", url, { card: p.card, altText: p.altText }), "Picture changed")}><img src={p.imageUrl} alt="" className="block w-full" /></button>)}</div>
                </div>
              )}
              <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void replaceImage(e.target.files?.[0]); e.target.value = ""; }} />
              <Button size="sm" variant="ghost" className="mt-2" icon={<ImagePlus className="size-4" />} loading={busy === "image"} disabled={!!busy} onClick={() => file.current?.click()}>Use my own image</Button>
            </>
          )}
        </div>
        <div className="min-w-0">
          {d.error && <p className="mb-3 text-sm text-red-600 dark:text-red-400">{d.error}</p>}
          {!edit ? (
            <>
              <div className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{d.text}</div>
              {d.trend && <p className="mt-4 text-sm text-zinc-500">Story: {d.trend.why}.{d.trend.discussion && <> <a className="text-violet-600 underline" href={d.trend.discussion} target="_blank" rel="noreferrer">See the discussion</a></>}</p>}
              {d.team && (
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer font-medium">How this post was made</summary>
                  <div className="mt-2 space-y-2 text-zinc-600 dark:text-zinc-400">
                    {d.team.research && <p>Research: {d.team.research}</p>}
                    <p>Why this story: {d.team.why}</p>
                    <p>Angle: {d.team.angle}</p>
                    {d.team.review && <p>Review: {d.team.review}{d.team.rewrites > 0 && ` Sent back ${d.team.rewrites === 1 ? "once" : `${d.team.rewrites} times`}.`}</p>}
                    {d.team.considered.length > 0 && <div>Stories read:<ul className="mt-1 space-y-1">{d.team.considered.map((x) => <li key={x.url}><a className="text-violet-600 underline" href={x.url} target="_blank" rel="noreferrer">{x.title}</a></li>)}</ul></div>}
                  </div>
                </details>
              )}
              {d.evidence.length > 0 && (
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer font-medium">Facts and sources ({d.evidence.length})</summary>
                  <ul className="mt-2 space-y-2">{d.evidence.map((e, i) => { const s = d.sources.find((x) => x.id === e.sourceId); return <li key={i} className="text-zinc-600 dark:text-zinc-400">“{e.quote}” {s?.url ? <a className="text-violet-600 underline" href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : s?.title}</li>; })}</ul>
                </details>
              )}
              {!d.evidence.length && d.sources.length > 0 && <ul className="mt-3 space-y-1 text-sm">{d.sources.map((s) => <li key={s.id}><a className="break-all text-violet-600 underline" href={s.url} target="_blank" rel="noreferrer">{s.title}</a></li>)}</ul>}
              {open && d.warnings.length > 0 && <p className="mt-3 text-xs text-zinc-500">Worth a look: {d.warnings.join("; ")}</p>}
              {(open || d.status === "ready") && d.notifyError && <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">You weren't emailed about this post: {d.notifyError}</p>}
            </>
          ) : (
            <div className="space-y-3">
              <Field label="Post" right={<span className={`text-xs ${edit.text.length > 3000 ? "text-red-600" : "text-zinc-500"}`}>{edit.text.length} / 3000</span>}><Textarea value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} className="min-h-52" /></Field>
              {c && <CardEditor c={c} objects={v.objects} onChange={(card) => setEdit({ ...edit, card })} />}
              <Field label="Image description for screen readers"><Input value={edit.altText} onChange={(e) => setEdit({ ...edit, altText: e.target.value })} /></Field>
            </div>
          )}
        </div>
      </div>
      {open && (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-200 p-4 dark:border-zinc-800">
          {time !== null ? (
            <>
              <Input type="datetime-local" aria-label="When to post" className="w-full sm:w-auto" value={time} min={localInput(new Date())} onChange={(e) => setTime(e.target.value)} />
              <Button variant="primary" icon={<CalendarClock className="size-4" />} loading={busy === "schedule"} disabled={!!busy || !time} onClick={() => schedule()}>Approve for this time</Button>
              <Button variant="ghost" disabled={!!busy} onClick={() => setTime(null)}>Cancel</Button>
              <p className="w-full text-xs text-zinc-500">{Intl.DateTimeFormat().resolvedOptions().timeZone} time</p>
            </>
          ) : !edit ? (
            <>
              {suggested && <Button variant="primary" className="w-full sm:w-auto" icon={<CalendarClock className="size-4" />} loading={busy === "schedule"} disabled={!!busy || offline} onClick={() => schedule(suggested)}>Approve for {when(suggested)}</Button>}
              <Button variant={suggested ? "secondary" : "primary"} className="w-full sm:w-auto" icon={<Send className="size-4" />} loading={busy === "approve"} disabled={!!busy || offline} onClick={approve}>{v.byHand ? (suggested ? "Approve without a time" : "Approve") : suggested ? "Post now" : "Approve and post"}</Button>
              <Button icon={<CalendarClock className="size-4" />} disabled={!!busy || offline} onClick={() => setTime(suggested ? localInput(new Date(suggested)) : tomorrowAt9())}>{suggested ? "Another time" : v.byHand ? "Approve with a reminder" : "Schedule"}</Button>
              <Button icon={<Pencil className="size-4" />} disabled={!!busy} onClick={() => setEdit({ text: d.text, altText: d.altText, card: d.card })}>Edit</Button>
              <Button variant="ghost" icon={<X className="size-4" />} loading={busy === "skip"} disabled={!!busy} onClick={() => run("skip", () => request("POST", `${url}/skip`), "Skipped")}>Skip</Button>
              {offline && <p className="w-full text-sm text-zinc-500">{v.account ? "Reconnect" : "Connect"} LinkedIn below to post this.</p>}
            </>
          ) : (
            <>
              <Button variant="primary" icon={<Check className="size-4" />} loading={busy === "save"} disabled={!!busy || !edit.text.trim() || edit.text.length > 3000} onClick={saveEdit}>Save changes</Button>
              <Button variant="ghost" disabled={!!busy} onClick={() => setEdit(null)}>Cancel</Button>
            </>
          )}
        </div>
      )}
      {d.status === "ready" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-200 p-4 dark:border-zinc-800">
          <Button icon={<Copy className="size-4" />} onClick={() => void navigator.clipboard.writeText(d.text).then(() => toast("success", "Text copied"), fail)}>Copy text</Button>
          <a href={d.imageUrl} download="company-page-post.png"><Button tabIndex={-1} icon={<Download className="size-4" />}>Download image</Button></a>
          {v.page?.adminUrl && <a href={v.page.adminUrl} target="_blank" rel="noreferrer"><Button tabIndex={-1} icon={<ExternalLink className="size-4" />}>Open the page</Button></a>}
          <Button variant="primary" icon={<Check className="size-4" />} loading={busy === "posted"} disabled={!!busy} onClick={() => run("posted", () => request("POST", `${url}/posted`), "Marked as posted")}>Posted</Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => run("unschedule", () => request("POST", `${url}/unschedule`), "Waiting for approval again")}>Change it</Button>
          <p className="w-full text-xs text-zinc-500">{d.scheduledAt && !d.remindedAt ? `You'll get an email on ${when(d.scheduledAt)}. ` : ""}Image description: {d.altText}</p>
        </div>
      )}
      {d.status === "scheduled" && (
        <div className="border-t border-zinc-200 p-4 dark:border-zinc-800">
          <Button icon={<X className="size-4" />} loading={busy === "unschedule"} disabled={!!busy} onClick={() => run("unschedule", () => request("POST", `${url}/unschedule`), "Not scheduled any more")}>Cancel schedule</Button>
          <p className="mt-2 text-xs text-zinc-500">Cancel it to edit the post or change the time.</p>
        </div>
      )}
      {d.status === "unknown" && (
        <div className="flex flex-wrap gap-2 border-t border-zinc-200 p-4 dark:border-zinc-800">
          <Button disabled={!!busy} onClick={() => run("yes", () => request("POST", `${url}/resolve`, { posted: true }))}>It's on LinkedIn</Button>
          <Button disabled={!!busy} onClick={() => run("no", () => request("POST", `${url}/resolve`, { posted: false }))}>It isn't there</Button>
        </div>
      )}
    </Card>
  );
}

function Connection({ v, base, onChange }: { v: View; base: string; onChange: () => Promise<void> }) {
  const { toast, fail } = useToast();
  const [keys, setKeys] = useState({ clientId: "", clientSecret: "" });
  const [showKeys, setShowKeys] = useState(!v.appReady && !v.page);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); } catch (e) { fail(e); } finally { setBusy(false); } };
  const connect = () => act(async () => { location.href = (await request<{ url: string }>("POST", `${base}/connect`)).url; });
  return (
    <Card className="space-y-3 p-5">
      <h2 className="font-semibold">{v.page ? "Posting to the page" : "LinkedIn profile"}</h2>
      {v.account ? (
        <p className="text-sm">{v.account.name}. {v.account.expired ? "The connection has expired." : `Connected until ${day(v.account.expiresAt)}.`}</p>
      ) : <p className="text-sm text-zinc-500">{v.page ? "Until LinkedIn approves Studio for company pages, you post each approved post yourself." : v.appReady ? "Connect the profile that posts should come from." : "Create a LinkedIn app first, then connect your profile."}</p>}
      <div className="flex flex-wrap gap-2">
        {v.appReady && <Button variant={v.account && !v.account.expired ? "secondary" : "primary"} disabled={busy} onClick={connect}>{v.account ? "Reconnect" : "Connect LinkedIn"}</Button>}
        {v.account && <Button variant="ghost" disabled={busy} onClick={() => confirm("Disconnect LinkedIn?") && act(async () => { await request("DELETE", `${base}/account`); await onChange(); })}>Disconnect</Button>}
        {(v.appReady || v.page) && <Button variant="ghost" onClick={() => setShowKeys(!showKeys)}>App keys</Button>}
      </div>
      {showKeys && (
        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-zinc-600 dark:text-zinc-300">
            <li>Open <a className="text-violet-600 underline" href="https://www.linkedin.com/developers/apps" target="_blank" rel="noreferrer">LinkedIn's developer site</a> and create {v.page ? "a second app, used for nothing else, with the company page chosen" : "an app"}. LinkedIn asks for a company Page, a privacy policy link and a logo.</li>
            <li>{v.page ? "Under Products, request \"Community Management API\" and wait for LinkedIn's approval." : "Under Products, add \"Sign in with LinkedIn using OpenID Connect\" and \"Share on LinkedIn\"."}</li>
            <li>Under Auth, add this redirect URL: <code className="break-all">{v.redirectUri}</code></li>
            <li>Copy the Client ID and Client Secret from Auth into these fields.</li>
          </ol>
          <Field label="Client ID"><Input value={keys.clientId} autoComplete="off" onChange={(e) => setKeys({ ...keys, clientId: e.target.value })} /></Field>
          <Field label="Client Secret"><Input type="password" value={keys.clientSecret} autoComplete="new-password" onChange={(e) => setKeys({ ...keys, clientSecret: e.target.value })} /></Field>
          <Button variant="primary" disabled={busy || !keys.clientId.trim() || !keys.clientSecret.trim()} onClick={() => act(async () => { await request("PUT", "/api/linkedin/app", { ...keys, page: !!v.page }); setKeys({ clientId: "", clientSecret: "" }); setShowKeys(false); toast("success", "Keys saved"); await onChange(); })}>Save keys</Button>
        </div>
      )}
    </Card>
  );
}

function Daily({ v, base, onChange }: { v: View; base: string; onChange: () => Promise<void> }) {
  const { toast, fail } = useToast();
  const [s, setS] = useState(v.settings);
  const [emails, setEmails] = useState(v.settings.notifyEmails.join(", "));
  const [busy, setBusy] = useState(false);
  const save = async (patch: Partial<LinkedInSettings> = {}) => {
    setBusy(true);
    try {
      const r = await request<View>("PATCH", base, { ...s, notifyEmails: emails.split(/[,\s]+/).filter(Boolean), ...patch });
      setS(r.settings); toast("success", "Saved"); await onChange();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const topic = (i: number, p: Partial<LinkedInTopic>) => setS({ ...s, topics: s.topics.map((t, j) => (j === i ? { ...t, ...p } : t)) });
  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">{v.page ? "Page drafts" : "Daily draft"}</h2><Toggle checked={s.enabled} disabled={busy || !s.topics.length} label={v.page ? "Page drafts" : "Daily draft"} onChange={(enabled) => save({ enabled })} /></div>
      {v.page && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Company name"><Input value={s.page?.name ?? ""} placeholder={v.page.name} onChange={(e) => setS({ ...s, page: { url: "", ...s.page, name: e.target.value } })} /></Field>
          <Field label="Page address" hint="Copied from its admin screen"><Input value={s.page?.url ?? ""} inputMode="url" placeholder="https://www.linkedin.com/company/…" onChange={(e) => setS({ ...s, page: { name: "", ...s.page, url: e.target.value } })} /></Field>
        </div>
      )}
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Days</legend>
        <div className="flex flex-wrap gap-1.5">{[1, 2, 3, 4, 5, 6, 0].map((d) => <Button key={d} size="sm" variant={s.days.includes(d) ? "primary" : "secondary"} aria-pressed={s.days.includes(d)} onClick={() => setS({ ...s, days: s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d] })}>{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]}</Button>)}</div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Time"><Input type="time" value={s.time} onChange={(e) => setS({ ...s, time: e.target.value })} /></Field>
        <Field label="Timezone"><Input value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} placeholder="Asia/Karachi" /></Field>
        <Field label="Written for"><Input value={s.audience} onChange={(e) => setS({ ...s, audience: e.target.value })} placeholder="Founders, CTOs and finance leaders" /></Field>
        <Field label="Name on the image"><Input value={s.signature} onChange={(e) => setS({ ...s, signature: e.target.value })} /></Field>
      </div>
      <Field label="Email for approvals"><Input value={emails} inputMode="email" onChange={(e) => setEmails(e.target.value)} placeholder="you@example.com" /></Field>
      {v.page && <Field label="Rules for every post"><Textarea value={s.rules ?? ""} onChange={(e) => setS({ ...s, rules: e.target.value })} className="min-h-24" /></Field>}
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">Topics (pillars)</span>
          <div className="flex gap-2">
            {!s.topics.length && !v.page && <Button size="sm" onClick={() => setS({ ...s, topics: v.starterTopics })}>Start with AI and Fintech</Button>}
            <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setS({ ...s, topics: [...s.topics, { id: "", name: "", brief: "", feeds: [] }] })}>Add topic</Button>
          </div>
        </div>
        <div className="space-y-3">
          {s.topics.map((t, i) => (
            <div key={i} className="space-y-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <div className="flex gap-2"><Input value={t.name} aria-label="Topic name" placeholder="Topic" onChange={(e) => topic(i, { name: e.target.value })} /><Button variant="ghost" aria-label={`Remove ${t.name || "topic"}`} icon={<Trash2 className="size-4" />} onClick={() => setS({ ...s, topics: s.topics.filter((_, j) => j !== i) })} /></div>
              <fieldset>
                <legend className="mb-1.5 text-xs text-zinc-500">Its own days (a pillar). Leave empty to take turns on the other days.</legend>
                <div className="flex flex-wrap gap-1.5">{[1, 2, 3, 4, 5, 6, 0].map((d) => { const on = !!t.days?.includes(d); return <Button key={d} size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} aria-label={`${t.name || "Topic"} on ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d]}`} onClick={() => { const days = on ? (t.days ?? []).filter((x) => x !== d) : [...(t.days ?? []), d]; topic(i, { days: days.length ? days : undefined }); }}>{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]}</Button>; })}</div>
              </fieldset>
              <Field label="What makes a good post"><Textarea value={t.brief} onChange={(e) => topic(i, { brief: e.target.value })} className="min-h-16" /></Field>
              <Field label="Written for (this topic)" hint="One reader in one job. Empty = the account's audience."><Input value={t.reader ?? ""} onChange={(e) => topic(i, { reader: e.target.value || undefined })} placeholder="Head of Payments Ops at a mid-size bank" /></Field>
              <Field label="What the reader wants (the WHY)" hint="The first line names what they gain or avoid; the takeaway helps them get it.">
                <select className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900" value={t.desire ?? ""} onChange={(e) => topic(i, { desire: (e.target.value || undefined) as Desire | undefined })} aria-label={`${t.name || "Topic"}: what the reader wants`}>
                  <option value="">Not set</option>
                  {DESIRES.map((d) => <option key={d} value={d} title={DESIRE_MEANING[d]}>{d[0].toUpperCase() + d.slice(1)}</option>)}
                </select>
              </Field>
              {!v.page && <Field label="Your own views and experience (separate each with a line of ---)" hint="Your take on this topic, in your own words. Each post's opinion comes from one of these, so posts sound like you instead of a news summary. Never anything you haven't really seen or done.">
                <Textarea value={(t.views ?? []).join("\n---\n")} onChange={(e) => topic(i, { views: e.target.value ? e.target.value.split(/\n-{3,}\n/) : undefined })} className="min-h-20 text-xs" placeholder={"On bank projects I've seen four-eyes approval skipped when a release deadline gets close. …\n---\n…"} />
              </Field>}
              <Field label="News feeds (one per line)"><Textarea value={t.feeds.join("\n")} onChange={(e) => topic(i, { feeds: e.target.value.split("\n") })} className="min-h-20 text-xs" /></Field>
              {!v.page && <Field label="Past projects for case-study posts (separate each with a line of ---)" hint="When this has projects, each post on this topic tells one of them (the least recently used) instead of the news. Write the problem, what you built, what changed and the client's words. Never the client's name.">
                <Textarea value={(t.cases ?? []).join("\n---\n")} onChange={(e) => topic(i, { cases: e.target.value ? e.target.value.split(/\n-{3,}\n/) : undefined })} className="min-h-20 text-xs" placeholder={"Dental clinic, US. New website and online booking. More bookings online within 2 months. Their words: \"…\"\n---\nAccounting firm, US. …"} />
              </Field>}
              {v.page ? <Field label="Pages of your website (one per line)"><Textarea value={(t.pages ?? []).join("\n")} onChange={(e) => topic(i, { pages: e.target.value.split("\n") })} className="min-h-20 text-xs" /></Field> : <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Product to mention"><Input value={t.promote?.name ?? ""} onChange={(e) => topic(i, { promote: e.target.value || t.promote?.url ? { ...t.promote, name: e.target.value, url: t.promote?.url ?? "" } : undefined })} /></Field>
                <Field label="Its page"><Input value={t.promote?.url ?? ""} inputMode="url" placeholder="https://…" onChange={(e) => topic(i, { promote: e.target.value || t.promote?.name ? { ...t.promote, name: t.promote?.name ?? "", url: e.target.value } : undefined })} /></Field>
              </div>}
            </div>
          ))}
        </div>
      </div>
      <Button variant="primary" loading={busy} onClick={() => save()}>Save</Button>
    </Card>
  );
}

function Notes({ v, base, onChange }: { v: View; base: string; onChange: () => Promise<void> }) {
  const { fail } = useToast();
  const [text, setText] = useState("");
  const [topicId, setTopicId] = useState("");
  const act = (fn: () => Promise<unknown>) => fn().then(onChange).catch(fail);
  return (
    <Card className="space-y-3 p-5">
      <h2 className="font-semibold">Your own material</h2>
      <p className="text-sm text-zinc-500">Recent work, results or dates that posts may use for the next two weeks. Posts treat these as true.</p>
      <Textarea value={text} aria-label="New note" onChange={(e) => setText(e.target.value)} placeholder="What you shipped or learned this week" />
      <div className="flex flex-wrap gap-2">
        <Select value={topicId} aria-label="Topic for this note" onChange={(e) => setTopicId(e.target.value)}><option value="">Any topic</option>{v.settings.topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        <Button disabled={text.trim().length < 10} onClick={() => act(async () => { await request("POST", `${base}/notes`, { text, topicId }); setText(""); })}>Add note</Button>
      </div>
      <ul className="space-y-2">{v.notes.map((n) => <li key={n.id} className="flex gap-2 text-sm"><span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{n.text}</span><Button size="sm" variant="ghost" aria-label="Remove note" icon={<Trash2 className="size-4" />} onClick={() => act(() => request("DELETE", `${base}/notes/${n.id}`))} /></li>)}</ul>
    </Card>
  );
}

function Inner({ brandId, page }: { brandId: string; page: boolean }) {
  const { toast, fail } = useToast();
  const [params, setParams] = useSearchParams();
  const [v, setV] = useState<View | null>(null);
  const [starting, setStarting] = useState(false);
  const base = `/api/brands/${brandId}/linkedin${page ? "-page" : ""}`;
  const load = () => request<View>("GET", base).then(setV).catch(fail) as Promise<void>;
  useEffect(() => { void load(); }, [brandId]);
  // agents work for several minutes: follow along until the post is there
  const writing = !!v?.writing;
  useEffect(() => {
    if (!writing) return;
    const t = setInterval(() => void request<View>("GET", base).then(setV).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [writing, base]);
  useEffect(() => {
    const error = params.get("error");
    if (error) toast("error", error);
    else if (params.get("connected")) toast("success", "LinkedIn connected");
    if (error || params.get("connected")) { params.delete("error"); params.delete("connected"); setParams(params, { replace: true }); }
  }, []);
  if (!v) return <Skeleton className="h-96" />;
  const wanted = params.get("draft");
  const order = (d: LinkedInDraft) => (d.id === wanted ? 0 : d.status === "pending" || d.status === "failed" || d.status === "unknown" || d.status === "ready" ? 1 : d.status === "scheduled" ? 2 : 3);
  const drafts = [...v.drafts].sort((a, b) => order(a) - order(b));
  const write = async () => { setStarting(true); try { await request("POST", `${base}/drafts`, {}); } catch (e) { fail(e); } finally { await load(); setStarting(false); } };
  return (
    <>
      <PageHeader title="LinkedIn" subtitle={v.byHand ? "Posts are written for the company page. You approve them and post them." : "Posts are written for you. You approve them, then they go out."} actions={v.settings.topics.length > 0 && v.llm ? <Button loading={starting || writing} disabled={starting || writing} onClick={write}>Write one now</Button> : undefined} />
      <div className="space-y-4">
        <div className="flex gap-2">{[false, true].map((p) => <Button key={String(p)} size="sm" variant={p === page ? "primary" : "secondary"} aria-pressed={p === page} onClick={() => setParams(p ? { on: "page" } : {})}>{p ? "Company page" : "My profile"}</Button>)}</div>
        {v.account && (v.account.expired || v.account.daysLeft <= 10) && <Notice><p>{v.account.expired ? "The LinkedIn connection has expired, so posts can't go out." : `The LinkedIn connection ends on ${day(v.account.expiresAt)}.`} Use Reconnect below.</p></Notice>}
        {v.settings.enabled && (!v.mailReady || !v.notifyTo.length) && <Notice><p>{v.mailReady ? "Add an email address below to be asked for approvals." : "Email isn't set up on the server, so you won't be asked for approvals. New posts still appear on this page."}</p></Notice>}
        {v.writing && <Card className="p-4 text-sm" role="status"><p className="font-medium">{v.writing.step}…</p><p className="mt-1 text-zinc-500">This takes several minutes. You can leave this page; the post will be here when it's ready.</p></Card>}
        {v.writeError && !v.writing && <Notice><p>The post couldn't be written: {v.writeError}</p></Notice>}
        {v.today?.error && !v.today.done && <Notice><p>Today's post isn't written yet: {v.today.error}</p></Notice>}
        {drafts.length ? drafts.slice(0, 12).map((d) => <Draft key={d.id} d={d} v={v} base={base} brandId={brandId} onChange={load} />) : <EmptyState icon={<Send className="size-6" />} title="No posts yet">Add your topics below, then write the first one.</EmptyState>}
        <div className="grid items-start gap-4 pt-4 lg:grid-cols-2"><div className="space-y-4"><Connection v={v} base={base} onChange={load} /><Notes v={v} base={base} onChange={load} /></div><Daily v={v} base={base} onChange={load} /></div>
      </div>
    </>
  );
}

export default function LinkedInPage() {
  const { brandId, setBrandId, brands } = useBrands();
  const [params] = useSearchParams();
  const asked = params.get("brand");
  const page = params.get("on") === "page";
  // the link in an email opens the right brand
  useEffect(() => { if (asked && asked !== brandId && brands.some((b) => b.id === asked)) setBrandId(asked); }, [asked, brands.length]);
  return <NeedBrand>{(id) => <Inner key={`${id}${page}`} brandId={id} page={page} />}</NeedBrand>;
}
