// Outreach: how leads move from found to sent, what each part is doing, and every lead behind every number (owner, 8 Dec 2026).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pagination } from "../components/Pagination";
import { Link, useSearchParams } from "react-router";
import { Settings2, Upload, Users, X } from "lucide-react";
import { Badge, Button, Card, Drawer, EmptyState, Field, Input, Modal, Select, Skeleton, Textarea, Toggle } from "../components/ui";
import { request } from "../lib/api";
import { cx, fmtDateTime, relTime, type Tone } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { MarketData } from "./MarketData";
import { COACHES, COUNTRY_NAMES, FIX_NOTE, type JobPost, type LinkedInPerson, SEND_COUNTRIES, type AgentHealth, type BoardColumn, type Correction, type Lead, type LeadDetail, type LeadVersion, type LeadState, type OutreachSettings, type OutreachView, type Signals, type Stage, type StageBy, type UkManual } from "../../../shared/company.ts";

const API = "/api/company/outreach";
const STATE: Record<LeadState, { label: string; tone: Tone }> = {
  new: { label: "New", tone: "gray" },
  drafted: { label: "Drafted", tone: "amber" },
  approved: { label: "Approved", tone: "violet" },
  sending: { label: "Sending", tone: "violet" },
  sent: { label: "Sent", tone: "blue" },
  replied: { label: "Replied", tone: "green" },
  out: { label: "Opted out", tone: "red" },
};
const STAGE: Record<Stage, string> = { found: "Found", checked: "Checked", written: "Written", fixing: "Rewriting", booked: "Booked", sent: "Sent", replied: "Replied", held: "Held", dropped: "Dropped" };
const STAGE_TONE: Record<Stage, Tone> = { found: "gray", checked: "sky", written: "violet", fixing: "sky", booked: "violet", sent: "blue", replied: "green", held: "amber", dropped: "red" };
const BY: Record<StageBy, string> = { Finder: "the Finder", Checker: "the Checker", Writer: "the Writer", Scheduler: "the Scheduler", Mailbox: "the mailbox", You: "you" };
const WHAT: Record<string, string> = { found: "were found as new leads", usable: "were found that day and are still fine to email", written: "had an email written that day", dropped: "were dropped by the Writer that day", booked: "had an email written and booked that day", sent: "were emailed", held: "were held for you", replies: "replied", sales: "became a sale" };
/** The page's tabs, kept in ?view= so a tab survives a reload and can be linked to. */
export const VIEWS = ["overview", "pipeline", "quality", "leads", "inbox", "insights", "jobs", "linkedin"] as const;
type View = (typeof VIEWS)[number];
const FILTERS = ["q", "state", "country", "trade", "email", "stage", "day", "what", "agent"] as const;
const Note = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">{children}</div>;
const H2 = ({ children }: { children: ReactNode }) => <h2 className="mt-8 font-serif text-lg font-semibold">{children}</h2>;
const n = (x: number) => x.toLocaleString();
/** "07:43" today, "Tue 8 Dec, 07:43" on other days, in your time. */
const when = (iso?: string, dated = false) => {
  if (!iso) return "";
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return !dated && d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
};
const dayName = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
/** A number that opens the leads behind it. */
const Num = ({ children, onClick, title, className }: { children: ReactNode; onClick: () => void; title: string; className?: string }) => (
  <button type="button" onClick={onClick} title={title} className={cx("tabular-nums underline decoration-zinc-300 decoration-dotted underline-offset-4 hover:decoration-solid dark:decoration-zinc-600", className)}>{children}</button>
);

export function Outreach({ onChange }: { onChange: () => void }) {
  const { toast, fail } = useToast();
  const [params, setParams] = useSearchParams();
  const pageSize = 50;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [busy, setBusy] = useState("");
  const [settings, setSettings] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const query = new URLSearchParams(FILTERS.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : [])));
  query.set("limit", String(pageSize));
  query.set("offset", String((page - 1) * pageSize));
  const { data, error, reload } = useApi(() => request<OutreachView>("GET", `${API}?${query}`), [String(query)], { poll: () => 10000 });
  const last = useRef<OutreachView>(undefined);
  last.current = data ?? last.current; // the list stays while a new filter loads
  const v = last.current;
  const set = (k: string, value: string) =>
    setParams((p) => {
      if (value) p.set(k, value);
      else p.delete(k);
      if (k !== "lead" && k !== "page") p.delete("page"); // a new filter starts at page 1
      return p;
    }, { replace: true });
  /** Shows the leads behind a number: one filter at a time, then scrolls to the list. */
  const show = (f: Record<string, string>) => {
    setParams((p) => {
      for (const k of ["stage", "day", "what", "agent", "state", "page"]) p.delete(k);
      for (const [k, x] of Object.entries(f)) p.set(k, x);
      p.set("view", "leads"); // a number opens the leads behind it
      return p;
    }, { replace: true });
    setTimeout(() => list.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const open = (id: string) => set("lead", id);
  const view = (VIEWS.find((x) => x === params.get("view")) ?? "overview") as View;
  const setView = (x: View) =>
    setParams((p) => {
      if (x === "overview") p.delete("view");
      else p.set("view", x);
      return p;
    }, { replace: true });
  const refresh = async () => {
    await reload(true);
    onChange();
  };
  const act = async (what: string, fn: () => Promise<string>) => {
    setBusy(what);
    try {
      toast("success", await fn());
    } catch (e) {
      fail(e, "That didn't work");
    }
    await refresh();
    setBusy("");
  };
  const upload = (f?: File) =>
    f && act("import", async () => {
      const r = await request<{ added: number; duplicates: number; noEmail: number; unreadable: number }>("POST", `${API}/import`, { csv: await f.text() });
      return [`${r.added} ${r.added === 1 ? "lead" : "leads"} added`, r.noEmail && `${r.noEmail} without an email`, r.duplicates && `${r.duplicates} duplicates skipped`, r.unreadable && `${r.unreadable} rows without a name skipped`].filter(Boolean).join(", ");
    });
  if (!v) return error ? <p>{(error as Error).message}</p> : <Skeleton className="h-64" />;
  const total = Object.values(v.counts).reduce((a, b) => a + b, 0);
  const next = v.leads.filter((l) => l.state === "new" && !l.blocked && !l.want).slice(0, 10);
  const picker = (k: (typeof FILTERS)[number], label: string, options: [string, string][]) => (
    <Select className="sm:!w-auto" value={params.get(k) ?? ""} onChange={(e) => set(k, e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </Select>
  );
  const filter = params.get("stage") ? (params.get("stage") === "sent" ? "Sent today" : STAGE[params.get("stage") as Stage])
    : params.get("day") ? `${dayName(params.get("day")!)}: ${{ found: "new leads", sent: "emailed", held: "held for you", replies: "replies", sales: "sales" }[params.get("what") ?? "found"]}`
    : params.get("agent") ? `Handled by ${BY[params.get("agent") as StageBy]} in the last 24 hours` : "";
  const inbox = v.replies.length + v.ukManual.length + (v.fintech?.length ?? 0) + (v.corrections?.length ?? 0);
  const tabs: { id: View; label: string; count?: number }[] = [
    { id: "overview", label: "Overview" },
    { id: "pipeline", label: "Pipeline" },
    { id: "quality", label: "Quality emails", count: v.quality?.length },
    { id: "leads", label: "Leads", count: total },
    { id: "inbox", label: "Inbox", count: inbox },
    { id: "insights", label: "Insights" },
    { id: "jobs", label: "Job posts" },
    { id: "linkedin", label: "LinkedIn people" },
  ];
  return (
    <div className="space-y-4">
      <input ref={file} type="file" accept=".csv,text/csv" className="hidden" aria-label="Leads file" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      <Switches v={v} saved={refresh} more={() => setSettings(true)} />
      {v.problem && !!total && <Note>{v.problem}. {/mailbox first|Connect/.test(v.problem) ? <Link to="/company/settings#mailbox" className="font-medium underline">Open settings</Link> : !v.settings.address && <button className="font-medium underline" onClick={() => setSettings(true)}>Add it</button>}</Note>}
      {v.settings.stopped && !v.settings.auto && <Note>Automatic sending stopped ({v.settings.stopped}).</Note>}
      <div role="tablist" aria-label="Outreach sections" className="-mx-4 flex gap-1 overflow-x-auto border-b border-zinc-200 px-4 sm:mx-0 sm:px-0 dark:border-zinc-800">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={view === t.id}
            onClick={() => setView(t.id)}
            className={cx("-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition", view === t.id ? "border-violet-600 text-violet-700 dark:text-violet-300" : "border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200")}
          >
            {t.label}
            {!!t.count && <span className={cx("rounded-full px-1.5 text-xs", t.id === "inbox" ? "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200" : "bg-zinc-100 dark:bg-zinc-800")}>{n(t.count)}</span>}
          </button>
        ))}
      </div>
      {view === "overview" && (
        <div className="space-y-4">
          {!!total && <Today v={v} show={show} />}
          {!!v.health.length && <Health list={v.health} open={open} show={show} busy={busy === "retry"} retry={() => act("retry", async () => ((r) => (r.leads ? `Retrying ${r.leads === 1 ? "1 lead" : `${r.leads} leads`} that failed today` : "Retrying now"))(await request<{ leads: number }>("POST", `${API}/retry`)))} />}
          {!!total && v.days.some((d) => d.found || d.sent || d.held || d.replies || d.sales) && <Days v={v} show={show} />}
          {!!v.redo && (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {v.redo} older {v.redo === 1 ? "draft waits" : "drafts wait"} for you. <button className="font-medium underline" disabled={!!busy} onClick={() => act("redo", async () => ((n) => `${n} ${n === 1 ? "draft" : "drafts"} will be written again`)((await request<{ count: number }>("POST", `${API}/redo`)).count))}>Write {v.redo === 1 ? "it" : "them"} again</button>
            </p>
          )}
          {!total && <EmptyState icon={<Users className="size-6" />} title="No leads yet" action={<Button onClick={() => setView("leads")}>Import leads</Button>}>Import a CSV file on the Leads tab. Nothing is sent until you approve each email or switch on automatic sending.</EmptyState>}
        </div>
      )}
      {view === "pipeline" && (
        <div className="space-y-4">
          {!!total && <Flow />}
          {!!total && <Board cols={v.board} open={open} show={show} />}
          {!total && <p className="text-sm text-zinc-500">The pipeline fills once you have leads.</p>}
        </div>
      )}
      {view === "quality" && <QualityEmails v={v} open={open} />}
      {view === "leads" && (
        <div className="space-y-4">
          <div ref={list} className="scroll-mt-4">
            <span className="sr-only">Leads</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button icon={<Upload className="size-4" />} loading={busy === "import"} disabled={!!busy} onClick={() => file.current?.click()}>Import leads</Button>
            {!!next.length && <Button loading={busy === "draft"} disabled={!!busy} onClick={() => act("draft", async () => ((n) => `Writing ${n === 1 ? "1 email" : `${n} emails`}`)((await request<{ drafting: number }>("POST", `${API}/draft`, { ids: next.map((l) => l.id) })).drafting))}>{next.length === 1 ? "Draft 1 email" : `Draft the next ${next.length} emails`}</Button>}
          </div>
          {!total ? (
            <EmptyState icon={<Users className="size-6" />} title="No leads yet">Import a CSV file with at least Name, Country and Email columns. Nothing is sent until you approve each email or switch on automatic sending.</EmptyState>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                <Input type="search" className="col-span-2 sm:!w-64" placeholder="Search leads" defaultValue={params.get("q") ?? ""} onChange={(e) => set("q", e.target.value)} aria-label="Search leads" />
                {picker("state", "Any status", (Object.keys(STATE) as LeadState[]).filter((s) => s !== "sending").map((s) => [s, `${STATE[s].label} (${(v.counts[s] ?? 0) + (s === "approved" ? v.counts.sending ?? 0 : 0)})`] as [string, string]).concat([["sale", `Sale (${v.sales})`]]))}
                {picker("country", "Any country", v.countries.map((c) => [c, c]))}
                {picker("trade", "Any trade", v.trades.map((t) => [t, t[0].toUpperCase() + t.slice(1)]))}
                {picker("email", "Any email address", [["can", "Can be emailed"], ["yes", "Has an email"], ["no", `No email (${v.noEmail})`]])}
              </div>
              {filter && (
                <div className="flex">
                  <button className="inline-flex items-center gap-1.5 rounded-full border border-teal-700/40 bg-teal-50 px-3 py-1 text-sm text-teal-900 hover:bg-teal-100 dark:bg-teal-950/50 dark:text-teal-200" onClick={() => show({})} title="Show all leads">
                    {filter} <X className="size-3.5" aria-label="Clear" />
                  </button>
                </div>
              )}
              <p className="text-sm text-zinc-500">{n(v.total)} {v.total === 1 ? "lead" : "leads"}</p>
              {!!v.leads.length && (
                <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {v.leads.map((l) => <Row key={l.id} l={l} open={() => open(l.id)} />)}
                </Card>
              )}
              <Pagination page={page} pageSize={pageSize} total={v.total} noun="leads" onPage={(p) => { set("page", p > 1 ? String(p) : ""); list.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }} />
            </>
          )}
        </div>
      )}
      {view === "inbox" && (
        <div className="space-y-4">
          {!!v.replies.length && (
            <section>
              <H2>Replies waiting for you</H2>
              <Card className="mt-2 divide-y divide-zinc-200 dark:divide-zinc-800">
                {v.replies.map((r) => (
                  <button key={r.id} className="block w-full px-4 py-3 text-start text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => open(r.id)}>
                    <b dir="auto" className="content-text">{r.name}</b> <span className="text-zinc-500">{relTime(r.at)}</span>
                    <span dir="auto" className="content-text block break-words">{r.text}</span>
                  </button>
                ))}
              </Card>
            </section>
          )}
          {!!v.fintech?.length && <UkManualSection list={v.fintech} changed={refresh} title="Fintech: review and send" why="Why" about="Emails to or about banks and fintech never go out on their own. Each one passed the fact check and the human-feel check. Read it, change it if you like, then send it or skip it." />}
          {!!v.ukManual.length && <UkManualSection list={v.ukManual} changed={refresh} />}
          {!!v.corrections?.length && <Corrections list={v.corrections} open={open} />}
          {!inbox && <EmptyState icon={<Users className="size-6" />} title="Nothing waiting for you">Replies, emails to check by hand and corrections show up here.</EmptyState>}
        </div>
      )}
      {view === "jobs" && <JobPosts />}
      {view === "linkedin" && <LinkedInPeople />}
      {view === "insights" && (
        <div className="space-y-4">
          {v.pitches.some((p) => p.sent) && (
            <details open className="text-sm">
              <summary className="cursor-pointer font-medium">Replies by offer, topic and kind of business</summary>
              {(["style", "offer", "email", "segment", "angle"] as const).map((by) => {
                const rows = v.pitches.filter((p) => p.by === by);
                return !!rows.length && (
                  <div key={by} className="mt-3">
                    <h4 className="text-zinc-500">{{ style: "First email A/B test", offer: "Offer", email: "Which email", segment: "Kind of business", angle: "Topic of the email" }[by]}</h4>
                    <ul className="mt-1 space-y-1">{rows.map((p) => <li key={p.key}>{by === "segment" ? SEGMENT[p.key] ?? p.key : p.label}: {p.sent} sent, {p.replied} replied{p.sent >= 50 ? ` (${Math.round((100 * p.replied) / p.sent)}%)` : ""}</li>)}</ul>
                  </div>
                );
              })}
              <p className="mt-2 text-zinc-500">A reply counts for the last email sent before it. Replies asking not to be emailed are left out. Percentages show once 50 have gone out, because fewer than that is too little to judge.</p>
            </details>
          )}
          <MarketData changed={refresh} />
        </div>
      )}
      {params.get("lead") && <LeadDrawer key={params.get("lead")} id={params.get("lead")!} sending={v.settings.auto} onClose={() => set("lead", "")} changed={refresh} />}
      {settings && <Sending s={v.settings} trades={v.trades} onClose={() => setSettings(false)} saved={refresh} />}
    </div>
  );
}
/** The two switches, on the page itself: writing and sending (owner, 8 Dec 2026). */
function Switches({ v, saved, more }: { v: OutreachView; saved: () => Promise<void>; more: () => void }) {
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState("");
  const s = v.settings;
  const write = s.autoWrite ?? true;
  const flip = async (k: "auto" | "autoWrite" | "quality", on: boolean) => {
    setBusy(k);
    try {
      await request("PUT", `${API}/settings`, { [k]: on });
      toast("success", k === "quality" ? (on ? "Quality emails are on" : "Quality emails are off") : k === "auto" ? (on ? "Sending is on" : "Sending is off") : on ? "Writing is on" : "Writing is off");
      await saved();
    } catch (e) {
      fail(e, "Couldn't switch it");
    }
    setBusy("");
  };
  const one = (k: "auto" | "autoWrite" | "quality", on: boolean, title: string, line: string) => (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div>
        <p className="font-medium">{title}: <span className={on ? "text-teal-700 dark:text-teal-400" : "text-zinc-500"}>{on ? "on" : "off"}</span></p>
        <p className="mt-0.5 text-sm text-zinc-500">{line}</p>
      </div>
      <Toggle checked={on} disabled={!!busy} onChange={(x) => void flip(k, x)} label={title} />
    </div>
  );
  return (
    <Card className="grid divide-y divide-zinc-200 sm:grid-cols-[1fr_1fr_1fr_auto] sm:divide-x sm:divide-y-0 dark:divide-zinc-800">
      {one("autoWrite", write, "Write automatically", write ? "Studio finds leads, reads their websites and writes each email, with the fact check and the human-feel check." : "Studio finds leads but writes nothing on its own.")}
      {one("auto", s.auto, "Send automatically", s.auto ? `Up to ${s.quality ? Math.min(s.autoLimit, v.goal.goal) : s.autoLimit} a day go out in each business's office hours. Anything Studio isn't sure about waits for you.` : write ? "Written emails wait for you to read them. Nothing goes out on its own." : "Nothing goes out on its own.")}
      {one("quality", !!s.quality, "Quality emails", s.quality ? `Only online stores, about ${v.goal.goal} a day. Each email is about a product of theirs that has photos and no video. Other booked emails and follow-ups wait.` : "Off: Studio writes to every type of business on your list. Switch on for a few emails a day to online stores, each about a real gap on that store.")}
      <div className="flex items-center px-4 py-3"><Button icon={<Settings2 className="size-4" />} onClick={more}>More settings</Button></div>
    </Card>
  );
}
/** Today in one strip: found against the target, sent against the daily number, replies. */
function Today({ v, show }: { v: OutreachView; show: (f: Record<string, string>) => void }) {
  const t = v.leadsToday;
  const today = [...v.days].sort((a, b) => b.day.localeCompare(a.day))[0];
  const sent = v.board.find((c) => c.stage === "sent")?.n ?? v.sentToday; // the same count as the board's "Sent today"
  const booked = v.board.find((c) => c.stage === "booked")?.n ?? 0;
  const written = v.board.find((c) => c.stage === "written")?.n ?? 0;
  const cap = v.settings.auto ? v.settings.autoLimit : v.settings.dailyLimit;
  const meter = (x: number, of: number) => <div className="my-2 h-1 w-56 max-w-full bg-zinc-200 dark:bg-zinc-800"><i className="block h-full bg-teal-700" style={{ width: `${Math.min(100, of ? (100 * x) / of : 0)}%` }} /></div>;
  const day = today?.day ?? "";
  return (
    <Card className="flex flex-wrap items-end gap-x-11 gap-y-4 px-5 py-4">
      <div>
        <div className="text-3xl font-semibold leading-none"><Num onClick={() => show({ day, what: "found" })} title="Show today's new leads">{n(t.found)}</Num>{t.target > 0 && <span className="text-base font-normal text-zinc-500"> / {n(t.target)}</span>}</div>
        {t.target > 0 && meter(t.found, t.target)}
        <p className="max-w-64 text-sm text-zinc-600 dark:text-zinc-400">new leads found today, from {n(t.visits)} websites read. A lead is a business with an email on its own website.</p>
      </div>
      <div>
        <div className="text-3xl font-semibold leading-none"><Num onClick={() => show({ stage: "sent" })} title="Show today's sent emails">{n(sent)}</Num><span className="text-base font-normal text-zinc-500"> / {n(cap)}</span></div>
        {meter(sent, cap)}
        <p className="max-w-64 text-sm text-zinc-600 dark:text-zinc-400">
          {sent === 1 ? "business" : "businesses"} emailed today.{" "}
          {booked > 0 && <><Num onClick={() => show({ stage: "booked" })} title="Show booked emails">{n(booked)}</Num> booked for their office hours. </>}
          {written > 0 && <><Num onClick={() => show({ stage: "written" })} title="Show written emails">{n(written)}</Num> written{v.settings.auto ? " and waiting for a send time" : ", waiting for you"}.</>}
        </p>
      </div>
      <Goal g={v.goal} meter={meter} />
      <div>
        <div className="text-3xl font-semibold leading-none"><Num onClick={() => show({ day, what: "replies" })} title="Show today's replies">{n(today?.replies ?? 0)}</Num></div>
        <p className="mt-3 max-w-64 text-sm text-zinc-600 dark:text-zinc-400">{today?.replies === 1 ? "reply" : "replies"} today.{v.replies.length ? ` ${v.replies.length} waiting for your answer.` : ""}</p>
      </div>
    </Card>
  );
}
const LOOK: Record<AgentHealth["state"], [string, string]> = { working: ["Working", "text-teal-700 dark:text-teal-400"], waiting: ["Waiting", "text-amber-700 dark:text-amber-400"], stopped: ["Stopped", "text-red-700 dark:text-red-400"] };
/** One row per part; opening a row shows what it did lately and what went wrong. */
function Health({ list, open, show, retry, busy }: { list: AgentHealth[]; open: (id: string) => void; show: (f: Record<string, string>) => void; retry: () => void; busy: boolean }) {
  const [shown, setShown] = useState<string>();
  return (
    <section>
      <H2>How each part is doing</H2>
      <Card className="mt-2 divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
        {list.map((a) => {
          const on = shown === a.agent;
          return (
            <div key={a.agent}>
              <div className="flex flex-col hover:bg-zinc-50 sm:flex-row sm:items-center sm:gap-3 dark:hover:bg-zinc-800/50">
                <button className="grid min-w-0 flex-1 grid-cols-[5.5rem_1fr] gap-x-3 gap-y-0.5 px-4 py-2.5 text-start sm:grid-cols-[6.5rem_6rem_1fr]" aria-expanded={on} onClick={() => setShown(on ? undefined : a.agent)}>
                  <b>{a.agent}</b>
                  <span className={LOOK[a.state][1]}>● {LOOK[a.state][0]}</span>
                  <span className="col-span-2 sm:col-span-1">{a.line}{!!a.errors.length && <span className="text-red-700 dark:text-red-400"> {a.errors.length} {a.errors.length === 1 ? "problem" : "problems"} today.</span>}</span>
                </button>
                {a.retry && <Button className="mx-4 mb-2.5 shrink-0 self-start sm:mb-0 sm:ms-0 sm:self-auto" loading={busy} disabled={busy} onClick={retry} title="Retry with Claude now, e.g. after adding a new token">Try again now</Button>}
              </div>
              {on && (
                <div className="space-y-3 border-t border-dashed border-zinc-200 px-4 py-3 dark:border-zinc-800">
                  {!!a.errors.length && (
                    <div>
                      <h3 className="text-xs font-medium uppercase tracking-wide text-red-700 dark:text-red-400">What went wrong</h3>
                      <ul className="mt-1 space-y-1">{a.errors.map((e, i) => <li key={i} className="flex gap-3"><span className="w-28 shrink-0 tabular-nums text-zinc-500">{when(e.at)}</span>{e.id ? <button className="text-start underline" onClick={() => open(e.id!)}>{e.name}: {e.text}</button> : <span>{e.text}</span>}</li>)}</ul>
                    </div>
                  )}
                  <div>
                    <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">Last done</h3>
                    {a.recent.length ? (
                      <ul className="mt-1 space-y-1">{a.recent.map((r, i) => <li key={i} className="flex gap-3"><span className="w-28 shrink-0 tabular-nums text-zinc-500">{when(r.at)}</span><button className="min-w-0 text-start" onClick={() => open(r.id)}><span dir="auto" className="content-text underline">{r.name}</span> <span className="text-zinc-500">{STAGE[r.stage].toLowerCase()}{r.why ? `: ${r.why}` : ""}</span></button></li>)}</ul>
                    ) : <p className="mt-1 text-zinc-500">Nothing in the last 24 hours.</p>}
                  </div>
                  {!!a.recent.length && <button className="font-medium underline" onClick={() => show({ agent: a.agent })}>Show every lead {a.agent === "Checker" ? "it checked" : a.agent === "Writer" ? "it wrote" : a.agent === "Scheduler" ? "it booked or sent" : "it found"} in the last 24 hours</button>}
                </div>
              )}
            </div>
          );
        })}
      </Card>
    </section>
  );
}
/** How a lead moves, drawn once; it doesn't change. */
function Flow() {
  const box = (x: number, title: string, lines: string[]) => (
    <g key={title}>
      <rect x={x} y="20" width="240" height="104" rx="5" fill="#fffdf9" stroke="#bfb6a6" />
      <text x={x + 16} y="46" fontWeight="600" fill="#22201c">{title}</text>
      {lines.map((t, i) => <text key={i} x={x + 16} y={68 + 18 * i} fill="#5e5850" fontSize="13">{t}</text>)}
    </g>
  );
  const end = (x: number, y: number, w: number, h: number, kind: "drop" | "uk" | "held", lines: string[]) => {
    const [bg, stroke, head, body] = kind === "drop" ? ["#f6e7e2", "#d9a99d", "#9a3b2e", "#6e2a20"] : kind === "uk" ? ["#e4efec", "#8fb8b2", "#0f5c56", "#0b3f3b"] : ["#f6ecd6", "#d8bd84", "#8a5a00", "#5a3d00"];
    return (
      <g key={`${x}-${y}`}>
        <rect x={x} y={y} width={w} height={h} rx="4" fill={bg} stroke={stroke} />
        {lines.map((t, i) => <text key={i} x={x + 12} y={y + 21 + 18 * i} fill={i ? body : head} fontWeight={i ? undefined : 600}>{t}</text>)}
      </g>
    );
  };
  return (
    <details className="mt-8">
      <summary className="cursor-pointer font-serif text-lg font-semibold">How a lead moves</summary>
      <div className="mt-2 overflow-x-auto rounded-xl border border-zinc-200 bg-[#fffdf9] p-3 dark:border-zinc-800">
        <svg viewBox="0 0 1100 400" className="block h-auto w-full min-w-[860px]" role="img" aria-label="Finder, then Checker, then Writer, then Scheduler. Dropped leads below each part. An email that fails a check is rewritten by Studio and booked, or dropped. Bank and fintech emails go to the Scheduler once you press Send.">
          <defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#8a8378" /></marker></defs>
          <g fontSize="14">
            {box(10, "Finder", ["Finds businesses in map data,", "keeps those with an email", "on their own website"])}
            {box(290, "Checker", ["Checks a lead before writing:", "mail server, opt-outs,", "Companies House for UK"])}
            {box(570, "Writer", ["Writes from their website,", "then runs the fact check", "and the human-feel check"])}
            {box(850, "Scheduler", ["Books it into their office", "hours and sends them", "30 seconds apart"])}
          </g>
          <g stroke="#8a8378" strokeWidth="1.5" fill="none" markerEnd="url(#ar)">
            <path d="M252,72 L286,72" /><path d="M532,72 L566,72" /><path d="M812,72 L846,72" />
            <path d="M130,126 L130,166" /><path d="M370,126 L370,166" /><path d="M600,126 L600,258" /><path d="M640,126 L640,166" /><path d="M790,126 L790,258" /><path d="M970,126 L970,166" />
            <path d="M495,356 L495,382 L1076,382 L1076,128" />
          </g>
          <path d="M755,356 L755,382" stroke="#8a8378" strokeWidth="1.5" fill="none" />
          <g fontSize="12.5">
            {end(50, 170, 160, 52, "drop", ["Dropped", "no email, closed, a chain"])}
            {end(296, 170, 160, 52, "drop", ["Dropped", "opted out, mail bounces"])}
            {end(592, 170, 180, 70, "drop", ["Dropped", "nothing on their site", "for your services"])}
            {end(890, 170, 160, 52, "drop", ["Dropped", "came back undelivered"])}
            {end(380, 262, 230, 94, "uk", ["Rewriting", "Failed a check: Studio writes", "it again from another angle,", "then books it or drops it."])}
            {end(640, 262, 230, 94, "held", ["Fintech: you send", "Banks and fintech wait for", "you in their own section", "in the Inbox."])}
          </g>
          <g fontSize="12" fill="#8a8378">
            <text x="608" y="196">failed</text><text x="608" y="212">a check</text>
            <text x="798" y="252">held</text>
            <text x="890" y="376">you press Send</text>
          </g>
        </svg>
      </div>
      <div className="mt-2 grid gap-x-7 gap-y-1 text-sm text-zinc-600 sm:grid-cols-3 dark:text-zinc-400">
        <p>Each part has one job and reports on its own, so one stuck lead can't stop the rest.</p>
        <p>A lead that stops anywhere keeps the reason, and you see it on the lead's timeline.</p>
        <p>Held and UK manual emails only go to the Scheduler after you press Send.</p>
      </div>
    </details>
  );
}
/** Every stage with its count and the latest few; the count opens all of them. */
function Board({ cols, open, show }: { cols: BoardColumn[]; open: (id: string) => void; show: (f: Record<string, string>) => void }) {
  return (
    <section>
      <H2>The board</H2>
      <p className="text-sm text-zinc-500">Times are your time.</p>
      <div className="mt-2 grid grid-cols-2 overflow-hidden rounded-xl border border-zinc-200 bg-white sm:grid-cols-4 lg:grid-cols-8 dark:border-zinc-800 dark:bg-zinc-900">
        {cols.map((c) => (
          <div key={c.stage} className="border-b border-s border-zinc-200 p-2.5 dark:border-zinc-800">
            <button className="block w-full text-start" onClick={() => show({ stage: c.stage })} title={`Show all ${c.n} leads`}>
              <b className={cx("block text-xl font-semibold tabular-nums underline decoration-zinc-300 decoration-dotted underline-offset-4 dark:decoration-zinc-600", c.stage === "held" && "text-amber-700 dark:text-amber-400", c.stage === "dropped" && "text-red-700 dark:text-red-400")}>{n(c.n)}</b>
              <span className="text-xs text-zinc-500">{c.stage === "sent" ? "Sent today" : STAGE[c.stage]}</span>
            </button>
            {c.top.map((l) => (
              <button key={l.id} className="block w-full border-t border-dashed border-zinc-200 py-1.5 text-start text-[12.5px] hover:bg-teal-50 dark:border-zinc-800 dark:hover:bg-teal-950/40" onClick={() => open(l.id)}>
                <b dir="auto" className="content-text block font-medium">{l.name}</b>
                <span className="block text-zinc-500">{[l.note ?? l.place, l.at && when(l.at)].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
            {c.n > c.top.length && <button className="block w-full border-t border-dashed border-zinc-200 pt-1.5 text-start text-xs text-zinc-500 underline dark:border-zinc-800" onClick={() => show({ stage: c.stage })}>and {n(c.n - c.top.length)} more</button>}
          </div>
        ))}
      </div>
    </section>
  );
}
/** The last 7 days; every number opens its leads. */
function Goal({ g, meter }: { g: OutreachView["goal"]; meter: (x: number, of: number) => ReactNode }) {
  const have = g.sent + g.booked;
  return (
    <div>
      <div className="text-3xl font-semibold leading-none">{n(have)}<span className="text-base font-normal text-zinc-500"> / {n(g.goal)}</span></div>
      {meter(have, g.goal)}
      <p className="max-w-64 text-sm text-zinc-600 dark:text-zinc-400">
        sent or booked today, out of the {n(g.goal)} goal. {n(g.leadsLeft)} leads left to write to.{g.leadsLeft < g.refillBelow && ` That's under ${n(g.refillBelow)}, so the Finder is looking for more.`}
      </p>
      {g.ahead.length > 1 && <p className="mt-1 max-w-64 text-sm text-zinc-600 dark:text-zinc-400">Booked ahead: {g.ahead.map((a, i) => `${i === 0 ? "today" : i === 1 ? "tomorrow" : i === 2 ? "day after" : dayName(a.day)} ${n(a.booked)}`).join(", ")}.</p>}
      {g.goal > g.sendCap && <p className="mt-1 max-w-64 text-sm text-amber-700 dark:text-amber-400">The goal is {n(g.goal)} but the send limit is {n(g.sendCap)}. Raise the limit in Sending.</p>}
      {g.budgetEmails !== undefined && <p className="mt-1 max-w-64 text-sm text-amber-700 dark:text-amber-400">Today's Claude budget will run out at about {n(g.budgetEmails)} emails.</p>}
    </div>
  );
}
function Days({ v, show }: { v: OutreachView; show: (f: Record<string, string>) => void }) {
  const shown = v.days.filter((d) => d.found || d.written || d.dropped || d.sent || d.held || d.replies || d.sales);
  const hidden = v.days.length - shown.length;
  const cols = [["found", "New leads"], ["usable", "Still usable"], ["written", "Written"], ["dropped", "Dropped"], ["booked", "Booked"], ["sent", "Sent"], ["held", "Held for you"], ["replies", "Replies"], ["sales", "Sales"]] as const;
  return (
    <section>
      <H2>Last 7 days</H2>
      <Card className="mt-2 overflow-x-auto px-4 py-2 text-sm">
        <table className="text-start tabular-nums">
          <thead className="text-zinc-500"><tr><th className="py-1 pe-6 text-start font-normal">Day</th>{cols.map(([, h]) => <th key={h} className="whitespace-nowrap py-1 pe-6 text-start font-normal">{h}</th>)}</tr></thead>
          <tbody>{shown.map((d) => <tr key={d.day} className="border-t border-zinc-100 dark:border-zinc-800"><td className="whitespace-nowrap py-1.5 pe-6">{dayName(d.day)}</td>{cols.map(([k]) => <td key={k} className="py-1.5 pe-6">{d[k] ? <Num onClick={() => show({ day: d.day, what: k })} title={`Show the leads that ${WHAT[k]} that day`}>{n(d[k])}</Num> : <span className="text-zinc-400">0</span>}</td>)}</tr>)}</tbody>
        </table>
      </Card>
      <p className="mt-2 text-sm text-zinc-500">{hidden > 0 && `No activity on the other ${hidden === 1 ? "day" : `${hidden} days`}. `}The first five columns: new leads found, how many are still usable, emails written, leads the Writer dropped with nothing to offer, and emails booked for a send time. The other columns are what happened to those emails. Leads come from <a className="underline" href="https://overturemaps.org" target="_blank" rel="noreferrer">Overture Maps Foundation</a> and the businesses' own websites.</p>
    </section>
  );
}
/** UK businesses the company register didn't confirm: Studio wrote and checked the email, the owner reads it and sends it (owner, 8 Dec 2026). */
function UkManualSection({ list, changed, title = "UK Manual Review and Send", why = "Register", about = "The UK company register didn't confirm these businesses, so Studio won't send to them on its own. Each email passed the fact check and the human-feel check. Read it, change it if you like, then send it or skip it." }: { list: UkManual[]; changed: () => Promise<void>; title?: string; why?: string; about?: string }) {
  return (
    <section>
      <H2>{title}</H2>
      <p className="mt-1 text-sm text-zinc-500">{about}</p>
      <div className="mt-2 space-y-3">{list.map((u) => <UkCard key={u.id} u={u} changed={changed} why={why} />)}</div>
    </section>
  );
}
function UkCard({ u, changed, why = "Register" }: { u: UkManual; changed: () => Promise<void>; why?: string }) {
  const { toast, fail } = useToast();
  const [edit, setEdit] = useState<{ subject: string; body: string }>();
  const [busy, setBusy] = useState("");
  const act = async (what: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(what);
    try {
      await fn();
      toast("success", ok);
      setEdit(undefined);
    } catch (e) {
      fail(e, "That didn't work");
    }
    await changed();
    setBusy("");
  };
  const decide = (what: "approve" | "reject", ok: string) => act(what, () => request("POST", `/api/company/approvals/outreach/${u.id}/${what}`, { contentHash: u.contentHash }), ok);
  const queued = u.state === "approved" || u.state === "sending";
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <b dir="auto" className="content-text">{u.name}</b>
          <span className="block break-all text-zinc-500">{u.email}</span>
          {u.website && <a href={u.website} target="_blank" rel="noreferrer" className="block break-all underline">{u.website}</a>}
        </div>
        {queued && <Badge tone="violet">{u.state === "sending" ? "Sending" : "Goes out in its turn"}</Badge>}
      </div>
      <p><span className="text-zinc-500">{why}: </span>{u.why}</p>
      {u.warning && <Note>{u.warning}</Note>}
      {edit ? (
        <div className="space-y-3">
          <Field label="Subject"><Input value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} aria-label="Subject" /></Field>
          <Field label="Email" hint="Your signature, postal address and opt-out line are added under it"><Textarea dir="auto" className="content-text min-h-56" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} aria-label="Email" /></Field>
          <div className="flex gap-2"><Button variant="primary" loading={busy === "save"} disabled={!edit.subject.trim() || !edit.body.trim() || !!busy} onClick={() => act("save", () => request("PATCH", `${API}/${u.id}`, edit), "Saved")}>Save changes</Button><Button variant="ghost" onClick={() => setEdit(undefined)}>Cancel</Button></div>
        </div>
      ) : (
        <Plain>{u.text}</Plain>
      )}
      {!edit && !queued && <RewriteBox id={u.id} versions={u.versions} rewriting={u.rewriting} error={u.rewriteError} refresh={changed} />}
      {!edit && (
        <div className="flex flex-wrap gap-2">
          {queued ? (
            u.state === "approved" && <Button loading={busy === "reject"} disabled={!!busy} onClick={() => decide("reject", "Taken back. It won't be sent")}>Take back</Button>
          ) : (
            <>
              <Button variant="success" loading={busy === "approve"} disabled={!!busy} onClick={() => decide("approve", "Queued. It goes out in a moment, after any email ahead of it")}>Send</Button>
              <Button disabled={!!busy} onClick={() => setEdit({ subject: u.subject, body: u.body })}>Edit</Button>
              <Button variant="ghost" loading={busy === "reject"} disabled={!!busy} onClick={() => decide("reject", "Skipped. It won't be sent")}>Skip</Button>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
/** Every quality email in full, so the owner can read them in one place. */
function QualityEmails({ v, open }: { v: OutreachView; open: (id: string) => void }) {
  const list = v.quality ?? [];
  const writer = v.health.find((h) => h.agent === "Writer");
  if (!list.length)
    return (
      <EmptyState icon={<Users className="size-6" />} title="No quality emails yet">
        {!v.settings.quality ? "Switch on Quality emails above, and the emails Studio writes to online stores show up here." : `Studio writes them on its own and they show up here.${writer ? ` The Writer now: ${writer.line}` : ""}`}
      </EmptyState>
    );
  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-500">{v.settings.auto ? "Emails without a send time get one soon." : "Sending is off, so these wait here. You can read them, and open one to change it."}</p>
      {list.map((q) => (
        <Card key={q.id} className="p-4 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <b dir="auto" className="content-text">{q.name}</b> <span className="text-zinc-500">{q.country}</span>
              <p className="break-words text-zinc-500">About: <a href={q.productUrl} target="_blank" rel="noreferrer" className="underline">{q.product}</a></p>
            </div>
            <span className={q.reply ? "text-teal-700 dark:text-teal-400" : "text-zinc-500"}>{q.reply ? "They replied" : q.sentAt ? `Sent ${when(q.sentAt, true)}` : q.sendAt ? `Goes out ${when(q.sendAt, true)}` : "Written, not sent"}</span>
          </div>
          <p dir="auto" className="content-text mt-3 font-medium">{q.subject}</p>
          <Plain>{q.body}</Plain>
          <button className="mt-3 font-medium underline" onClick={() => open(q.id)}>{q.sentAt ? "Open" : "Open or change"}</button>
        </Card>
      ))}
    </div>
  );
}
function Row({ l, open }: { l: OutreachView["leads"][number]; open: () => void }) {
  const note = l.warning ?? (l.state === "new" || l.state === "drafted" ? (l.blocked ?? (l.skip && `Never emailed automatically. ${l.skip}`)) : undefined);
  return (
    <button className="flex w-full items-start justify-between gap-3 px-4 py-3 text-start text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={open}>
      <span className="min-w-0">
        <b dir="auto" className="content-text">{l.name}</b>
        <span className="block break-words text-zinc-500">{[l.trade, l.city, l.country, l.email].filter(Boolean).join(" · ")}</span>
        {note && <span className="block text-amber-800 dark:text-amber-300">{note}</span>}
        {warming(l) && <span className="block text-sky-800 dark:text-sky-300">Warming up until {when(l.warmUntil!, true)}: like and comment on their posts first</span>}
        {l.stage === "booked" && <span className="block text-violet-800 dark:text-violet-300">{l.sendAt ? `Goes out ${when(l.sendAt, true)} (your time)` : "Approved, waiting its turn to send"}</span>}
        {l.stage === "sent" && l.sentAt && <span className="block text-zinc-500">Sent {when(l.sentAt, true)} (your time)</span>}
      </span>
      <span className="flex shrink-0 gap-1">{l.sale && <Badge tone="green">Sale</Badge>}<Badge tone={l.stage ? STAGE_TONE[l.stage] : STATE[l.state].tone}>{l.want ? "Drafting" : l.stage ? STAGE[l.stage] : STATE[l.state].label}</Badge></span>
    </button>
  );
}

const SEGMENT: Record<string, string> = { coach: "Coaches and consultants", salon: "Salons and beauty", dental: "Dentists", clinic: "Clinics and opticians", trades: "Trades", restaurant: "Restaurants and cafés", ecommerce: "Online stores", agency: "Marketing agencies", webagency: "Web and IT agencies", finance: "HR, payroll and accounting", charity: "Charities", startup: "Tech startups", other: "Other" };
/** What Studio saw in their website's code, in one line. */
function seen(s: Signals): string {
  const has = [s.platform && `runs on ${s.platform}`, s.instagram && "links to Instagram", s.facebook && "links to Facebook", s.tiktok && "links to TikTok", s.pixel && "has the Meta pixel", s.analytics && `runs ${s.analytics}`, s.chat && `has a chat tool (${s.chat})`, s.booking && `takes bookings through ${s.booking}`, s.reviews && `shows reviews (${s.reviews})`, s.newsletter && "has an email signup", s.blog && "has a blog", s.contactForm && "has a contact form", s.hiring && `lists a ${s.hiring.role} opening on its careers page`].filter(Boolean);
  const lacks = [s.https === false && "doesn't use a secure connection (https)", s.viewport === false && "isn't set up for phones", s.description === false && "has no search-result description"].filter(Boolean) as string[];
  const old = s.copyright && s.copyright <= new Date().getFullYear() - 2 ? ` The footer still says © ${s.copyright}.` : "";
  const and = (x: string[]) => (x.length > 1 ? `${x.slice(0, -1).join(", ")} and ${x.at(-1)}` : x[0]);
  const pages = s.pages === 1 ? "the one page" : `the ${s.pages} pages`;
  return `${has.length ? `On ${pages} Studio read, their website ${and(has as string[])}.` : `Studio found none of the usual tools on ${pages} it read: no social links, pixel, analytics, chat, booking, signup or blog.`}${lacks.length ? ` It ${and(lacks)}.` : ""}${old}`;
}
/** A lead in warm-up: no first email yet, while the owner comments on their posts (Settings → Limits → Warm up on social first). */
const warming = (l: Pick<Lead, "warmUntil" | "state">) => l.state === "new" && !!l.warmUntil && Date.parse(l.warmUntil) > Date.now();
function WarmUp({ l }: { l: Pick<Lead, "warmUntil" | "warm"> }) {
  const links = (["instagram", "facebook", "tiktok"] as const).map((k) => [k, l.warm?.[k]] as const).filter(([, u]) => !!u);
  return (
    <section>
      <h3 className="font-semibold">Warm up first</h3>
      <p className="text-zinc-500">No email goes out before {when(l.warmUntil!, true)}. Till then, like and leave a real comment on a few of their posts, so your name is known when the first email arrives.</p>
      <ul className="mt-1 flex flex-wrap gap-3">{links.map(([k, u]) => <li key={k}><a href={u} target="_blank" rel="noreferrer" className="underline">{k === "tiktok" ? "TikTok" : k[0].toUpperCase() + k.slice(1)}</a></li>)}</ul>
    </section>
  );
}
function LeadDrawer({ id, sending, onClose, changed }: { id: string; sending: boolean; onClose: () => void; changed: () => Promise<void> }) {
  const { toast, fail } = useToast();
  const { data: l, setData, error, reload } = useApi(() => request<LeadDetail>("GET", `${API}/${id}`), [id], { poll: (d) => (d?.want || d?.rewriting || d?.state === "approved" ? 4000 : false) });
  const [edit, setEdit] = useState<{ subject: string; body: string }>();
  const [paid, setPaid] = useState<string>();
  const [info, setInfo] = useState<{ name?: string; email?: string; company?: string }>({});
  const [busy, setBusy] = useState("");
  const act = async (what: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(what);
    try {
      await fn();
      toast("success", ok);
      setEdit(undefined);
      setInfo({});
      setPaid(undefined);
    } catch (e) {
      fail(e, "That didn't work");
    }
    await reload(true);
    await changed();
    setBusy("");
  };
  const patch = (what: string, body: object, ok: string) => act(what, async () => setData(await request<LeadDetail>("PATCH", `${API}/${id}`, body)), ok);
  const decide = (what: "approve" | "reject", ok: string) => act(what, () => request("POST", `/api/company/approvals/outreach/${id}/${what}`, { contentHash: l?.contentHash }), ok);
  if (!l) return <Drawer open onClose={onClose} title="Lead">{error ? <p>{(error as Error).message}</p> : <Skeleton className="h-64" />}</Drawer>;
  const open = l.state === "new" || l.state === "drafted";
  const ready = l.state === "new" && !!l.readyAt && !!l.text; // written and checked, waiting for its send time
  const facts: [string, ReactNode][] = [
    ["Trade", l.trade], ["Place", [l.city, l.country].filter(Boolean).join(", ")], ["Phone", l.phone], ["Email", !open && l.email], ["Company", !open && l.company],
    ["Found by an automatic check", l.found], ["We could offer", !l.pitch && l.offer],
    ["Website", l.website && <a href={l.website} target="_blank" rel="noreferrer" className="break-all underline">{l.website}</a>],
    ["Job opening", l.signals?.hiring && <><a href={l.signals.hiring.url} target="_blank" rel="noreferrer" className="break-words underline">{l.signals.hiring.role}</a> <span className="text-zinc-500">on their careers page, seen {when(l.signals.hiring.seen, true)}</span></>],
    ["Job page", l.jobs && <a href={l.jobs} target="_blank" rel="noreferrer" className="break-all underline">{l.jobs}</a>],
  ];
  return (
    <Drawer open onClose={onClose} title={<span className="flex flex-wrap items-center gap-2"><span dir="auto" className="content-text">{l.name}</span>{l.sale && <Badge tone="green">Sale</Badge>}<Badge tone={l.stage ? STAGE_TONE[l.stage] : STATE[l.state].tone}>{l.want ? "Drafting" : l.stage ? STAGE[l.stage] : STATE[l.state].label}</Badge></span>}>
      <div className="max-w-2xl space-y-6 text-sm">
        {l.warning && <Note>{l.warning}</Note>}
        {!!l.log?.length && <Timeline l={l} sending={sending} />}
        {warming(l) && <WarmUp l={l} />}
        {open && l.blocked && <Note>{l.blocked}</Note>}
        {open && l.skip && <Note>Never emailed automatically. {l.skip}</Note>}
        {l.reply && <section><h3 className="font-semibold">Their reply</h3><p className="text-zinc-500">{l.reply.from} · {relTime(l.reply.at)}</p><Plain>{l.reply.text}</Plain><Link to="/company/email" className="mt-2 inline-block underline">Answer it in Email</Link></section>}
        {edit ? (
          <section className="space-y-4">
            <Field label="Subject"><Input value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} aria-label="Subject" /></Field>
            <Field label="Email" hint="Your signature, postal address and opt-out line are added under it"><Textarea dir="auto" className="content-text min-h-56" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} aria-label="Email" /></Field>
            <div className="flex gap-2"><Button variant="primary" loading={busy === "save"} disabled={!edit.subject.trim() || !edit.body.trim() || !!busy} onClick={() => patch("save", edit, "Saved")}>Save changes</Button><Button variant="ghost" onClick={() => setEdit(undefined)}>Cancel</Button></div>
          </section>
        ) : l.text ? (
          <section>
            <h3 className="font-semibold">{ready ? (l.sendAt ? `Written and checked. It goes out ${fmtDateTime(l.sendAt)} your time` : sending ? "Written and checked. It waits for a send time in their office hours" : "Written and checked. Sending is off, so it waits for you") : l.state === "approved" ? "Approved: it goes out when its turn comes" : l.touch === 3 ? "Last follow-up, on day 7" : l.touch === 2 ? "Follow-up on day 3" : l.follow ? "Follow-up" : "First email"}</h3>
            <Plain>{l.text}</Plain>
            {l.proof && <p className="mt-3 text-zinc-500">Their website says: “{l.proof}”</p>}
            {l.state === "drafted" && !l.proof && !l.follow && l.found && <p className="mt-3 text-amber-800 dark:text-amber-300">The finding about their website comes from an automatic check. Look at the website before you approve.</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              {l.state === "drafted" && <Button variant="success" loading={busy === "approve"} disabled={!!busy || !!l.blocked} onClick={() => decide("approve", "Approved")}>Approve and send</Button>}
              {l.state === "drafted" && <Button disabled={!!busy} onClick={() => setEdit({ subject: l.subject ?? "", body: l.body ?? "" })}>Edit</Button>}
              {l.state === "drafted" && <Button variant="ghost" loading={busy === "reject"} disabled={!!busy} onClick={() => decide("reject", "Draft deleted")}>Delete draft</Button>}
              {l.state === "approved" && <Button loading={busy === "reject"} disabled={!!busy} onClick={() => decide("reject", "Taken back. It won't be sent")}>Take back</Button>}
              {ready && <Button variant="success" loading={busy === "now"} disabled={!!busy} onClick={() => act("now", async () => { const d = await request<LeadDetail>("PATCH", `${API}/${id}`, { hold: true }); await request("POST", `/api/company/approvals/outreach/${id}/approve`, { contentHash: d.contentHash }); }, "Queued. It goes out in a moment, after any email ahead of it")}>Send now</Button>}
              {ready && <Button disabled={!!busy} onClick={() => setEdit({ subject: l.subject ?? "", body: l.body ?? "" })}>Edit</Button>}
              {ready && <Button variant="ghost" loading={busy === "hold"} disabled={!!busy} onClick={() => patch("hold", { hold: true }, "Held. It waits for you in your approvals")}>Hold it</Button>}
            </div>
            {(l.state === "drafted" || ready) && !l.follow && <div className="mt-6"><RewriteBox id={id} versions={l.versions} rewriting={l.rewriting} error={l.rewriteError} refresh={async () => { await reload(true); await changed(); }} /></div>}
          </section>
        ) : l.state === "new" && !l.blocked ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" loading={busy === "draft" || l.want} disabled={!!busy || l.want} onClick={() => act("draft", () => request("POST", `${API}/draft`, { ids: [id] }), "Drafting the email")}>Draft email</Button>
            <Button disabled={!!busy || l.want} onClick={() => setEdit({ subject: "", body: "" })}>Write it yourself</Button>
          </div>
        ) : l.sentText && <section><h3 className="font-semibold">{l.touch === 3 ? "Last follow-up, on day 7, sent" : l.touch === 2 ? "Follow-up on day 3, sent" : "Sent"} {l.sentAt && fmtDateTime(l.sentAt)}</h3><Plain>{l.sentText}</Plain></section>}
        {l.pitch && (
          <section>
            <h3 className="font-semibold">{l.pitch.kind === "partner" ? "Partner offer" : "Offer chosen"}: {l.pitch.offer.replace(/\byour\b/, "their")}</h3>
            {l.signals && <p className="text-zinc-500">{seen(l.signals)}</p>}
            <p className="mt-1">Why: {l.pitch.why}.</p>
          </section>
        )}
        {l.earlier?.length ? l.earlier.map((e, i) => <section key={e.sentAt}><h3 className="font-semibold">{["First email", "Follow-up on day 3"][i] ?? "Earlier email"}, sent {fmtDateTime(e.sentAt)}</h3><Plain>{e.sentText}</Plain></section>).reverse()
          : l.first && <section><h3 className="font-semibold">First email, sent {fmtDateTime(l.first.sentAt)}</h3><Plain>{l.first.sentText}</Plain></section>}
        {open && !l.follow && (
          <section className="space-y-4">
            <Field label="Business name" hint={l.body ? "The email is already written, so fix the name in it too" : undefined}><Input dir="auto" value={info.name ?? l.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} aria-label="Business name" /></Field>
            <Field label="Email address"><Input type="email" value={info.email ?? l.email} onChange={(e) => setInfo({ ...info, email: e.target.value })} aria-label="Email address" /></Field>
            {l.country === "UK" && <Field label="Company number or registered name" hint="Leave it empty for sole traders and partnerships. They must agree before you email them"><Input value={info.company ?? l.company} onChange={(e) => setInfo({ ...info, company: e.target.value })} aria-label="Company number or registered name" /></Field>}
            {!!Object.keys(info).length && <Button loading={busy === "info"} disabled={!!busy} onClick={() => patch("info", info, "Saved")}>Save</Button>}
          </section>
        )}
        {paid !== undefined ? (
          <section className="space-y-4">
            <Field label="What did they pay?" hint="For example: $350, e-book. You can leave it empty"><Input autoFocus dir="auto" value={paid} maxLength={100} onChange={(e) => setPaid(e.target.value)} aria-label="What did they pay?" /></Field>
            <div className="flex gap-2"><Button variant="primary" loading={busy === "sale"} disabled={!!busy} onClick={() => patch("sale", { sale: { paid } }, "Saved as a sale")}>Save</Button><Button variant="ghost" onClick={() => setPaid(undefined)}>Cancel</Button></div>
          </section>
        ) : l.sale ? (
          <section>
            <h3 className="font-semibold">Sale on {fmtDateTime(l.sale.at)}</h3>
            {l.sale.paid && <p dir="auto" className="content-text">{l.sale.paid}</p>}
            <div className="mt-2 flex gap-2"><Button disabled={!!busy} onClick={() => setPaid(l.sale!.paid)}>{l.sale.paid ? "Edit" : "Add the amount"}</Button><Button variant="ghost" loading={busy === "nosale"} disabled={!!busy} onClick={() => patch("nosale", { sale: false }, "Not a sale any more")}>Not a sale</Button></div>
          </section>
        ) : <Button disabled={!!busy} onClick={() => setPaid("")}>Mark as a sale</Button>}
        <dl className="grid gap-3 sm:grid-cols-2">{facts.filter(([, x]) => x).map(([k, x]) => <div key={k}><dt className="text-zinc-500">{k}</dt><dd dir="auto" className="content-text break-words">{x}</dd></div>)}</dl>
        {l.email && l.state !== "out" && <Button variant="ghost" loading={busy === "out"} disabled={!!busy} onClick={() => patch("out", { optOut: true }, "They won't be emailed")}>Don't email this business</Button>}
      </div>
    </Drawer>
  );
}
/** The owner's note to the writer: it rewrites the email from their website, checks it again, and waits. Nothing is sent from here (owner, 8 Dec 2026). */
function RewriteBox({ id, versions = [], rewriting, error, refresh }: { id: string; versions?: LeadVersion[]; rewriting?: Lead["rewriting"]; error?: string; refresh: () => Promise<unknown> }) {
  const { toast, fail } = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!rewriting) return;
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [rewriting, refresh]);
  const go = async () => {
    setBusy(true);
    try {
      await request("POST", `${API}/${id}/rewrite`, { note });
      setNote("");
      toast("success", "Rewriting now");
    } catch (e) {
      fail(e, "That didn't work");
    }
    await refresh();
    setBusy(false);
  };
  const [before, after] = versions.length >= 2 ? versions.slice(-2) : [];
  return (
    <div className="space-y-3">
      {rewriting ? (
        <p className="rounded-xl border border-zinc-200 px-4 py-3 text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">Rewriting with your note. Nothing goes out until you send it.</p>
      ) : (
        <>
          <Field label="Tell the writer what to change" hint="In English or Roman Urdu. Studio reads their website again and writes a new email. It gets the same checks and isn't sent until you send it.">
            <Textarea dir="auto" className="content-text min-h-20" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="For example: offer local search, not a new website" aria-label="Tell the writer what to change" />
          </Field>
          <Button loading={busy} disabled={busy || !note.trim()} onClick={go}>Rewrite</Button>
        </>
      )}
      {error && !rewriting && <Note>{error}</Note>}
      {after && (
        <div>
          <h4 className="font-semibold">Before and after your note</h4>
          <p dir="auto" className="content-text mt-1 text-zinc-600 dark:text-zinc-400">{after.by}, {when(after.at, true)}: “{after.note}”</p>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <Version v={before} label={before.note ? "Earlier version" : "Studio's first version"} />
            <Version v={after} label="New version" />
          </div>
        </div>
      )}
      {versions.length > 2 && (
        <details>
          <summary className="cursor-pointer">All {versions.length} versions</summary>
          <ol className="mt-2 space-y-3">{versions.map((v, i) => <li key={v.at + i}><Version v={v} label={`${i + 1}. ${v.note ? `${v.by}, ${when(v.at, true)}: “${v.note}”` : `Studio, ${when(v.at, true)}`}`} /></li>).reverse()}</ol>
        </details>
      )}
    </div>
  );
}
function Version({ v, label }: { v: LeadVersion; label: string }) {
  return (
    <div className="min-w-0">
      <p dir="auto" className="content-text text-xs text-zinc-500">{label}</p>
      <div dir="auto" className="content-text mt-1 whitespace-pre-wrap break-words rounded-xl bg-zinc-50 p-3 dark:bg-zinc-800/50"><b>{v.subject}</b>{"\n\n"}{v.body}</div>
      {v.unverified?.map((u) => <p key={u} className="mt-1 text-amber-800 dark:text-amber-300">Owner-supplied, not verified on site: “{u}”</p>)}
      {v.why && <p className="mt-1 text-amber-800 dark:text-amber-300">{v.why}</p>}
    </div>
  );
}
/** What the owner keeps telling the writer to change, counted from the notes. Shown so the owner can decide on a rule; nothing changes on its own. */
function Corrections({ list, open }: { list: Correction[]; open: (id: string) => void }) {
  return (
    <section>
      <H2>What you keep correcting</H2>
      <p className="mt-1 text-sm text-zinc-500">From your rewrite notes. The writer's rules only change when you change them.</p>
      <Card className="mt-2 divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
        {list.map((c) => (
          <div key={c.kind} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
            <span><b>{c.kind}</b> <span className="text-zinc-500">{c.n === 1 ? "once" : `${c.n} times`}</span></span>
            <button className="min-w-0 text-left text-zinc-600 underline-offset-2 hover:underline dark:text-zinc-400" onClick={() => open(c.last.leadId)}><span dir="auto" className="content-text">Last: “{c.last.note.length > 90 ? `${c.last.note.slice(0, 90)}…` : c.last.note}”</span></button>
          </div>
        ))}
      </Card>
    </section>
  );
}
/** What happened to a lead, step by step, and what comes next. */
function Timeline({ l, sending }: { l: LeadDetail; sending: boolean }) {
  const next = l.stage === "found" ? "The Checker checks it next."
    : l.stage === "checked" ? "The Writer writes its email next."
    : l.stage === "written" && sending ? "The Scheduler books it into their office hours."
    : l.stage === "fixing" ? "Studio writes it again on its own, from another angle, with your rewrite instructions. If it still fails, Studio moves on to the next lead."
    : l.stage === "held" ? "Waits for you: send it, change it or skip it."
    : l.stage === "sent" ? "Studio watches your mailbox for their reply." : undefined;
  return (
    <section>
      <h3 className="font-semibold">Timeline</h3>
      <ol className="mt-2">
        {l.log!.map((s, i) => (
          <li key={i} className="grid grid-cols-[6.5rem_1fr] gap-3 border-t border-zinc-200 py-2 dark:border-zinc-800">
            <time className="pt-0.5 text-xs tabular-nums text-zinc-500">{when(s.at, true)}</time>
            <div><b>{STAGE[s.stage]}</b> by {BY[s.by]}{s.why && <div dir="auto" className="content-text text-zinc-600 dark:text-zinc-400">{s.why}</div>}</div>
          </li>
        ))}
        {next && <li className="grid grid-cols-[6.5rem_1fr] gap-3 border-t border-zinc-200 py-2 text-zinc-500 dark:border-zinc-800"><span className="text-xs">Next</span><span>{next}</span></li>}
      </ol>
    </section>
  );
}
const Plain = ({ children }: { children: string }) => <div dir="auto" className="content-text mt-2 whitespace-pre-wrap break-words rounded-xl bg-zinc-50 p-4 dark:bg-zinc-800/50">{children}</div>;

function Sending({ s, trades, onClose, saved }: { s: OutreachSettings; trades: string[]; onClose: () => void; saved: () => Promise<void> }) {
  const { toast, fail } = useToast();
  const [address, setAddress] = useState(s.address);
  const [limit, setLimit] = useState(String(s.dailyLimit));
  const [was] = useState(s.auto); // it may stop by itself while this window is open
  const [auto, setAuto] = useState(was);
  const [wroteWas] = useState(s.autoWrite ?? true);
  const [autoWrite, setAutoWrite] = useState(wroteWas);
  const [autoLimit, setAutoLimit] = useState(String(s.autoLimit));
  const [autoTrades, setAutoTrades] = useState(s.autoTrades);
  const [countries, setCountries] = useState<Record<string, string>>(Object.fromEntries(Object.entries(s.countries ?? {}).map(([k, v]) => [k, String(v)])));
  const [usStates, setUsStates] = useState((s.usStates ?? []).join(", "));
  const [sample, setSample] = useState(s.sample);
  const [prices, setPrices] = useState(s.prices);
  const [payment, setPayment] = useState(s.payment ?? "");
  const [fixNote, setFixNote] = useState(s.fixNote ?? FIX_NOTE);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await request("PUT", `${API}/settings`, { address, dailyLimit: limit, autoLimit, autoTrades, countries: Object.fromEntries(Object.entries(countries).filter(([, v]) => v.trim()).map(([k, v]) => [k, Number(v)])), usStates: usStates.split(/[\s,]+/).filter(Boolean), sample, prices, payment, fixNote: fixNote.trim() === FIX_NOTE ? "" : fixNote, ...(auto !== was ? { auto } : {}), ...(autoWrite !== wroteWas ? { autoWrite } : {}) });
      toast("success", "Saved");
      await saved();
      onClose();
    } catch (e) {
      fail(e, "Couldn't save");
    }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} title="Sending" footer={<Button variant="primary" loading={busy} disabled={!limit || !autoLimit} onClick={save}>Save</Button>}>
      <div className="space-y-5">
        <Field label="Your postal address" hint="Goes under every email, with a line on how to opt out"><Textarea dir="auto" value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Your postal address" /></Field>
        <Field label="Emails a day" hint="Approved emails go out one at a time, about 30 seconds apart. Going up fast from one mailbox can land emails in spam. Raise it in steps."><Input type="number" min={0} value={limit} onChange={(e) => setLimit(e.target.value)} aria-label="Emails a day" /></Field>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Write automatically: {autoWrite ? "on" : "off"}</p>
            <p className="mt-1 text-sm text-zinc-500">Studio finds leads, reads their websites and writes each first email, with the fact check and the human-feel check. With sending off, every email it writes waits for you.</p>
          </div>
          <Toggle checked={autoWrite} onChange={setAutoWrite} label="Write automatically" />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Send automatically: {auto ? "on" : "off"}</p>
            <p className="mt-1 text-sm text-zinc-500">Written emails go out in the business's office hours without asking you. An email that fails a check is rewritten by Studio itself (Rewriting). Only bank or fintech emails wait for you, in the Inbox.</p>
          </div>
          <Toggle checked={auto} onChange={setAuto} label="Send automatically" />
        </div>
        {(auto || autoWrite) && <Field label="Automatic emails a day" hint={`Up to ${limit || 0}. They go out Monday to Friday, 9:00 to 16:00 where the lead is`}><Input type="number" min={1} max={Number(limit) || 1} value={autoLimit} onChange={(e) => setAutoLimit(e.target.value)} aria-label="Automatic emails a day" /></Field>}
        {(auto || autoWrite) && (
          <Field label="Write and send automatically to" hint="Every email to the others waits for your approval">
            <div className="space-y-2">{[...new Set([COACHES, ...trades])].map((t) => <label key={t} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 shrink-0" checked={autoTrades.includes(t)} onChange={(e) => setAutoTrades(e.target.checked ? [...autoTrades, t] : autoTrades.filter((x) => x !== t))} />{t === COACHES ? `${t}: Studio finds them, suggests an e-book and follows up once` : t}</label>)}</div>
          </Field>
        )}
        {(
          <Field label="Emails written a day, per country" hint="Leave all empty for the US and UK with no split. With a number, Studio finds and writes only that many a day for that country; an empty country gets none. Settings → Limits still caps the total. In Europe Studio only writes to a general address like info@, and writes to France in French. Poland gets one email in Polish and English that only asks permission, with no follow-up; only a yes gets the pitch. Canada leaves out Quebec (French only). Germany, the Netherlands, Spain, Italy and other countries that need consent first aren't listed.">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{SEND_COUNTRIES.map((c) => <label key={c} className="flex items-center justify-between gap-2 text-sm">{COUNTRY_NAMES[c]}<Input type="number" min={0} className="w-20" value={countries[c] ?? ""} onChange={(e) => setCountries({ ...countries, [c]: e.target.value })} aria-label={`Emails a day for ${c}`} /></label>)}</div>
          </Field>
        )}
        {<Field label="US states only" hint="Two-letter codes, e.g. TX, CA, NY. Leave empty for every state."><Input value={usStates} onChange={(e) => setUsStates(e.target.value)} aria-label="US states only" /></Field>}
        <Field label="Rewrite instructions" hint="When an email fails the fact check or the wording check, Studio writes it again on its own with these instructions, from another angle (Settings → Limits → Automatic rewrites from another angle). They never loosen the checks."><Textarea dir="auto" value={fixNote} maxLength={1000} onChange={(e) => setFixNote(e.target.value)} aria-label="Rewrite instructions" /></Field>
        <Field label="Your sample e-book" hint="One sentence for emails that suggest an e-book. If you leave this empty, Studio uses the sample it made"><Input value={sample} maxLength={300} onChange={(e) => setSample(e.target.value)} aria-label="Your sample e-book" /></Field>
        <Field label="E-book prices" hint="For replies to people who ask. If you leave this empty, you'll fill the price in yourself"><Input value={prices} maxLength={300} onChange={(e) => setPrices(e.target.value)} aria-label="E-book prices" /></Field>
        <Field label="Your bank transfer details" hint="Studio puts these in its replies to clients who order, word for word. If you leave this empty, you'll add them yourself."><Textarea dir="auto" value={payment} maxLength={600} onChange={(e) => setPayment(e.target.value)} aria-label="Your bank transfer details" /></Field>
      </div>
    </Modal>
  );
}

/** Remote B2B openings in Poland: a cold business email there needs consent first, so the owner applies on the board instead (owner, 14 Dec 2026). */
function JobPosts() {
  const { data, reload } = useApi(() => request<{ settings: { on: boolean; keywords: string[]; perDay: number; lastRun?: string; error?: string }; posts: JobPost[] }>("GET", "/api/company/jobs"), []);
  const refresh = () => reload(true);
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState("");
  const [words, setWords] = useState<string>();
  const [show, setShow] = useState<JobPost["state"]>("new");
  if (!data) return <Skeleton className="h-40" />;
  const s = data.settings;
  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try {
      await fn();
      if (done) toast("success", done);
      await refresh();
    } catch (e) {
      fail(e, "Couldn't do that");
    }
    setBusy("");
  };
  const list = data.posts.filter((p) => p.state === show);
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Look for job posts in Poland every day: {s.on ? "on" : "off"}</p>
            <p className="mt-1 text-sm text-zinc-500">Poland needs consent before a business email, so Studio doesn't email there. Companies that post a remote B2B opening are asking people to apply, so Studio finds those posts on Pracuj.pl, JustJoin.it, No Fluff Jobs and RocketJobs.pl (through Apify, about $0.002 a post) and writes a short note for you to paste into the apply form.</p>
            {s.error && <p className="mt-1 text-sm text-red-600">Last try failed: {s.error}</p>}
            {s.lastRun && <p className="mt-1 text-xs text-zinc-500">Last looked {relTime(s.lastRun)}</p>}
          </div>
          <Toggle checked={s.on} onChange={(on) => void act("on", () => request("PUT", "/api/company/jobs/settings", { on }))} label="Look for job posts" />
        </div>
        <Field label="Search words" hint={`One run reads up to ${s.perDay} new posts. Separate words with commas.`}>
          <div className="flex gap-2">
            <Input value={words ?? s.keywords.join(", ")} onChange={(e) => setWords(e.target.value)} aria-label="Search words" />
            <Button disabled={words === undefined} loading={busy === "words"} onClick={() => void act("words", () => request("PUT", "/api/company/jobs/settings", { keywords: words!.split(",") }).then(() => setWords(undefined)), "Saved")}>Save</Button>
            <Button loading={busy === "find"} onClick={() => void act("find", () => request("POST", "/api/company/jobs/find"), "Looked for new posts")}>Look now</Button>
          </div>
        </Field>
      </Card>
      <div className="flex gap-2 text-sm">{(["new", "applied", "skipped"] as const).map((x) => <button key={x} className={cx("rounded-full px-3 py-1", show === x ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 dark:bg-zinc-800")} onClick={() => setShow(x)}>{{ new: "To apply", applied: "Applied", skipped: "Skipped" }[x]} ({data.posts.filter((p) => p.state === x).length})</button>)}</div>
      {!list.length && <EmptyState icon={<Users className="size-6" />} title="No job posts here">New remote B2B posts show up here once a day.</EmptyState>}
      {list.map((p) => (
        <Card key={p.id} className="space-y-2 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <a href={p.url} target="_blank" rel="noreferrer" className="font-medium underline">{p.title}</a>
            <span className="text-xs text-zinc-500">{p.board}{p.pay ? ` · ${p.pay}` : ""}</span>
          </div>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{p.company}{p.skills.length ? ` · ${p.skills.join(", ")}` : ""}</p>
          {p.note && <Textarea readOnly value={p.note} aria-label="Note to paste" className="min-h-28" />}
          <div className="flex flex-wrap gap-2">
            {p.note ? <Button onClick={() => void navigator.clipboard.writeText(p.note!).then(() => toast("success", "Copied"))}>Copy note</Button>
              : <Button loading={busy === `n${p.id}`} onClick={() => void act(`n${p.id}`, () => request("POST", `/api/company/jobs/${p.id}/note`))}>Write note</Button>}
            {p.state !== "applied" && <Button variant="primary" loading={busy === `a${p.id}`} onClick={() => void act(`a${p.id}`, () => request("POST", `/api/company/jobs/${p.id}/state`, { state: "applied" }))}>I applied</Button>}
            {p.state === "new" && <Button loading={busy === `s${p.id}`} onClick={() => void act(`s${p.id}`, () => request("POST", `/api/company/jobs/${p.id}/state`, { state: "skipped" }))}>Skip</Button>}
            {p.state !== "new" && <Button onClick={() => void act(`r${p.id}`, () => request("POST", `/api/company/jobs/${p.id}/state`, { state: "new" }))}>Back to apply</Button>}
          </div>
        </Card>
      ))}
    </div>
  );
}

type PeopleData = { settings: { on: boolean; perDay: number; countries: string[]; kinds: string[]; lastRun?: string; error?: string }; people: LinkedInPerson[]; stats: { week: number; invited: number; accepted: number; replied: number }; countries: Record<string, { name: string }> };
const PERSON_TABS: [LinkedInPerson["state"], string][] = [["new", "To connect"], ["invited", "Invited"], ["accepted", "Accepted"], ["replied", "Replied"], ["skipped", "Skipped"]];
function LinkedInPeople() {
  const { data, reload } = useApi(() => request<PeopleData>("GET", "/api/company/linkedin-people"), []);
  const refresh = () => reload(true);
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState("");
  const [kinds, setKinds] = useState<string>();
  const [show, setShow] = useState<LinkedInPerson["state"]>("new");
  if (!data) return <Skeleton className="h-40" />;
  const s = data.settings;
  const st = data.stats;
  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try {
      await fn();
      if (done) toast("success", done);
      await refresh();
    } catch (e) {
      fail(e, "Couldn't do that");
    }
    setBusy("");
  };
  const put = (b: object) => request("PUT", "/api/company/linkedin-people/settings", b);
  const mark = (p: LinkedInPerson, state: LinkedInPerson["state"]) => void act(`${state}${p.id}`, () => request("POST", `/api/company/linkedin-people/${p.id}/state`, { state }));
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "–");
  const list = data.people.filter((p) => p.state === show);
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Find agency founders on LinkedIn every day: {s.on ? "on" : "off"}</p>
            <p className="mt-1 text-sm text-zinc-500">Studio never logs in to LinkedIn, because bots get accounts restricted. Once a day it finds public profiles of agency and software-house founders through a Google search (Apify, about $0.005 a search) and writes a short first message for each. You open the profile and press Connect without a note. When they accept, paste the message. About 20 a day keeps you under LinkedIn's limit of about 100 invites a week.</p>
            {s.error && <p className="mt-1 text-sm text-red-600">Last try failed: {s.error}</p>}
            {s.lastRun && <p className="mt-1 text-xs text-zinc-500">Last looked {relTime(s.lastRun)}</p>}
          </div>
          <Toggle checked={s.on} onChange={(on) => void act("on", () => put({ on }))} label="Find agency founders" />
        </div>
        <p className={cx("text-sm", st.week >= 90 ? "text-red-600" : "text-zinc-600 dark:text-zinc-400")}>Invites this week: {st.week} of about 100 · accepted {st.accepted} ({pct(st.accepted, st.invited)}) · replied {st.replied} ({pct(st.replied, st.accepted)})</p>
        <div className="flex flex-wrap gap-3 text-sm">
          {Object.entries(data.countries).map(([c, x]) => (
            <label key={c} className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-violet-600" checked={s.countries.includes(c)} onChange={(e) => void act("c", () => put({ countries: e.target.checked ? [...s.countries, c] : s.countries.filter((y) => y !== c) }))} />{x.name}</label>
          ))}
        </div>
        <Field label="Kinds of firm" hint={`Up to ${s.perDay} new people a day. Separate with commas.`}>
          <div className="flex gap-2">
            <Input value={kinds ?? s.kinds.join(", ")} onChange={(e) => setKinds(e.target.value)} aria-label="Kinds of firm" />
            <Button disabled={kinds === undefined} loading={busy === "kinds"} onClick={() => void act("kinds", () => put({ kinds: kinds!.split(",") }).then(() => setKinds(undefined)), "Saved")}>Save</Button>
            <Button loading={busy === "find"} onClick={() => void act("find", () => request("POST", "/api/company/linkedin-people/find"), "Looked for new people")}>Find now</Button>
          </div>
        </Field>
      </Card>
      <div className="flex flex-wrap gap-2 text-sm">{PERSON_TABS.map(([x, label]) => <button key={x} className={cx("rounded-full px-3 py-1", show === x ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 dark:bg-zinc-800")} onClick={() => setShow(x)}>{label} ({data.people.filter((p) => p.state === x).length})</button>)}</div>
      {!list.length && <EmptyState icon={<Users className="size-6" />} title="Nobody here">New agency founders show up here once a day.</EmptyState>}
      {list.map((p) => (
        <Card key={p.id} className="space-y-2 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <a href={p.url} target="_blank" rel="noreferrer" className="font-medium underline">{p.name}</a>
            <span className="text-xs text-zinc-500">{data.countries[p.country]?.name ?? p.country} · {p.kind}</span>
          </div>
          {p.headline && <p className="text-sm text-zinc-600 dark:text-zinc-400">{p.headline}</p>}
          {p.message && <Textarea readOnly value={p.message} aria-label="Message to paste" className="min-h-20" />}
          <div className="flex flex-wrap gap-2">
            {p.message && p.state !== "new" && <Button onClick={() => void navigator.clipboard.writeText(p.message!).then(() => toast("success", "Copied"))}>Copy message</Button>}
            {p.state === "new" && <Button variant="primary" loading={busy === `invited${p.id}`} onClick={() => mark(p, "invited")}>I sent the invite</Button>}
            {p.state === "invited" && <Button variant="primary" loading={busy === `accepted${p.id}`} onClick={() => mark(p, "accepted")}>They accepted</Button>}
            {p.state === "accepted" && <Button variant="primary" loading={busy === `replied${p.id}`} onClick={() => mark(p, "replied")}>They replied</Button>}
            {p.state === "new" && <Button loading={busy === `skipped${p.id}`} onClick={() => mark(p, "skipped")}>Skip</Button>}
            {p.state === "skipped" && <Button onClick={() => mark(p, "new")}>Back to connect</Button>}
          </div>
        </Card>
      ))}
    </div>
  );
}
