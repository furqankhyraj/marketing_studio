// Outreach: the businesses we may write to, one drafted first email each, and what came of it.
import { useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { Settings2, Upload, Users } from "lucide-react";
import { Badge, Button, Card, Drawer, EmptyState, Field, Input, Modal, Select, Skeleton, Textarea, Toggle } from "../components/ui";
import { request } from "../lib/api";
import { fmtDateTime, fmtTime, relTime, type Tone } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { COACHES, type Hook, type LeadDetail, type LeadState, type OutreachQueue, type OutreachSettings, type OutreachView, type Signals, type UkManual } from "../../../shared/company.ts";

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
const HOOK: Record<Hook, string> = { question: "Question", idea: "Idea", local: "Local", customer: "Customer's view" };
const FILTERS = ["q", "state", "country", "trade", "email"] as const;
const Note = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">{children}</div>;

export function Outreach({ onChange }: { onChange: () => void }) {
  const { toast, fail } = useToast();
  const [params, setParams] = useSearchParams();
  const [limit, setLimit] = useState(100);
  const [busy, setBusy] = useState("");
  const [settings, setSettings] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const query = new URLSearchParams(FILTERS.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : [])));
  query.set("limit", String(limit));
  const { data, error, reload } = useApi(() => request<OutreachView>("GET", `${API}?${query}`), [String(query)], { poll: () => 10000 });
  const last = useRef<OutreachView>(undefined);
  last.current = data ?? last.current; // the list stays while a new filter loads
  const v = last.current;
  const set = (k: string, value: string) =>
    setParams((p) => {
      if (value) p.set(k, value);
      else p.delete(k);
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
      return [`${r.added} leads added`, r.noEmail && `${r.noEmail} without an email`, r.duplicates && `${r.duplicates} duplicates skipped`, r.unreadable && `${r.unreadable} rows without a name skipped`].filter(Boolean).join(", ");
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
  return (
    <div className="space-y-4">
      <input ref={file} type="file" accept=".csv,text/csv" className="hidden" aria-label="Leads file" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<Upload className="size-4" />} loading={busy === "import"} disabled={!!busy} onClick={() => file.current?.click()}>Import leads</Button>
        <Button icon={<Settings2 className="size-4" />} onClick={() => setSettings(true)}>Sending</Button>
        {!!next.length && <Button variant="primary" loading={busy === "draft"} disabled={!!busy} onClick={() => act("draft", async () => `Drafting ${(await request<{ drafting: number }>("POST", `${API}/draft`, { ids: next.map((l) => l.id) })).drafting} emails`)}>{next.length === 1 ? "Draft 1 email" : `Draft the next ${next.length} emails`}</Button>}
        {!!total && <span className="text-sm text-zinc-500">{v.sentToday} of {v.settings.dailyLimit} sent today</span>}
      </div>
      {v.problem && !!total && <Note>{v.problem}. {/mailbox first|Connect/.test(v.problem) ? <Link to="/company/settings#mailbox" className="font-medium underline">Open settings</Link> : !v.settings.address && <button className="font-medium underline" onClick={() => setSettings(true)}>Add it</button>}</Note>}
      {!!total && (v.settings.auto || v.settings.autoWrite) && <Queue sending={v.settings.auto} open={(id) => set("lead", id)} />}
      {!!total && <Auto v={v} busy={busy} open={() => setSettings(true)} redo={() => act("redo", async () => `${(await request<{ count: number }>("POST", `${API}/redo`)).count} drafts will be written again`)} off={() => act("auto", async () => (await request("PUT", `${API}/settings`, { auto: false }), "Automatic sending is off"))} />}
      {!!v.replies.length && (
        <section>
          <h2 className="font-semibold">Replies waiting for you</h2>
          <Card className="mt-2 divide-y divide-zinc-200 dark:divide-zinc-800">
            {v.replies.map((r) => (
              <button key={r.id} className="block w-full px-4 py-3 text-start text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => set("lead", r.id)}>
                <b dir="auto" className="content-text">{r.name}</b> <span className="text-zinc-500">{relTime(r.at)}</span>
                <span dir="auto" className="content-text block break-words">{r.text}</span>
              </button>
            ))}
          </Card>
        </section>
      )}
      {!!v.ukManual.length && <UkManualSection list={v.ukManual} changed={refresh} />}
      {!total ? (
        <EmptyState icon={<Users className="size-6" />} title="No leads yet">Import a CSV file with at least Name, Country and Email columns. Nothing is sent until you approve each email or switch on automatic sending.</EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Input type="search" className="col-span-2 sm:!w-64" placeholder="Search leads" defaultValue={params.get("q") ?? ""} onChange={(e) => set("q", e.target.value)} aria-label="Search leads" />
            {picker("state", "Any status", (Object.keys(STATE) as LeadState[]).filter((s) => s !== "sending").map((s) => [s, `${STATE[s].label} (${(v.counts[s] ?? 0) + (s === "approved" ? v.counts.sending ?? 0 : 0)})`] as [string, string]).concat([["sale", `Sale (${v.sales})`]]))}
            {picker("country", "Any country", v.countries.map((c) => [c, c]))}
            {picker("trade", "Any trade", v.trades.map((t) => [t, t[0].toUpperCase() + t.slice(1)]))}
            {picker("email", "Any email", [["can", "Can be emailed"], ["yes", "Has an email"], ["no", `No email (${v.noEmail})`]])}
          </div>
          {v.days.some((d) => d.found || d.sent || d.held || d.replies || d.sales) && (
            <details className="text-sm" open={v.settings.auto}>
              <summary className="cursor-pointer font-medium">Last 7 days</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="text-start tabular-nums">
                  <thead className="text-zinc-500"><tr>{["Day", "Found", "Sent", "Held for you", "Replies", "Sales"].map((h) => <th key={h} className="whitespace-nowrap py-1 pe-5 text-start font-normal">{h}</th>)}</tr></thead>
                  <tbody>{v.days.map((d) => <tr key={d.day}><td className="whitespace-nowrap py-1 pe-5">{new Date(`${d.day}T12:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</td>{[d.found, d.sent, d.held, d.replies, d.sales].map((n, i) => <td key={i} className="py-1 pe-5">{n}</td>)}</tr>)}</tbody>
                </table>
              </div>
              {v.leadsToday.target > 0 && <p className="mt-2 tabular-nums">New leads today: {v.leadsToday.found.toLocaleString()} of {v.leadsToday.target.toLocaleString()}, from {v.leadsToday.visits.toLocaleString()} websites read{v.leadsToday.filled ? `. ${v.leadsToday.filled.toLocaleString()} older leads are now ready to email as well.` : "."}</p>}
              {v.days.some((d) => d.found) && <p className="mt-2 text-zinc-500">New leads come from <a className="underline" href="https://overturemaps.org" target="_blank" rel="noreferrer">Overture Maps Foundation</a> and the businesses' own websites.</p>}
            </details>
          )}
          {v.pitches.some((p) => p.sent) && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Replies by offer, topic and kind of business</summary>
              {(["offer", "email", "segment", "angle"] as const).map((by) => {
                const rows = v.pitches.filter((p) => p.by === by);
                return !!rows.length && (
                  <div key={by} className="mt-3">
                    <h4 className="text-zinc-500">{{ offer: "Offer", email: "Which email", segment: "Kind of business", angle: "Topic of the email" }[by]}</h4>
                    <ul className="mt-1 space-y-1">{rows.map((p) => <li key={p.key}>{by === "segment" ? SEGMENT[p.key] ?? p.key : p.label}: {p.sent} sent, {p.replied} replied{p.sent >= 50 ? ` (${Math.round((100 * p.replied) / p.sent)}%)` : ""}</li>)}</ul>
                  </div>
                );
              })}
              <p className="mt-2 text-zinc-500">A reply counts for the last email sent before it. Replies asking not to be emailed are left out. Percentages show once 50 have gone out, because fewer than that is too little to judge.</p>
            </details>
          )}
          {v.hooks.some((h) => h.sent) && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Replies by subject style</summary>
              <ul className="mt-2 space-y-1">{v.hooks.map((h) => <li key={h.hook}>{HOOK[h.hook]}: {h.sent} sent, {h.replied} replied</li>)}</ul>
              <p className="mt-2 text-zinc-500">Leaves out replies that asked not to be emailed, and emails whose subject you rewrote.</p>
            </details>
          )}
          <p className="text-sm text-zinc-500">{v.total} {v.total === 1 ? "lead" : "leads"}</p>
          {!!v.leads.length && (
            <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {v.leads.map((l) => <Row key={l.id} l={l} open={() => set("lead", l.id)} />)}
            </Card>
          )}
          {v.total > v.leads.length && <Button onClick={() => setLimit(limit + 200)}>Show more</Button>}
        </>
      )}
      {params.get("lead") && <LeadDrawer key={params.get("lead")} id={params.get("lead")!} onClose={() => set("lead", "")} changed={refresh} />}
      {settings && <Sending s={v.settings} trades={v.trades} onClose={() => setSettings(false)} saved={refresh} />}
    </div>
  );
}
/** Automatic sending: on or off, and one click to stop it. */
function Auto({ v, busy, open, redo, off }: { v: OutreachView; busy: string; open: () => void; redo: () => void; off: () => void }) {
  const s = v.settings;
  if (!s.auto)
    return s.stopped ? (
      <Note>Automatic sending stopped: {s.stopped}. <button className="font-medium underline" onClick={open}>Open sending</button></Note>
    ) : (
      <p className="text-sm text-zinc-500">{s.autoWrite ? "Sending is off. Studio still finds leads and writes and checks their emails, and each one waits for you." : "Writing and sending are both off. Studio won't write or send anything on its own."}</p>
    );
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-200">
      <span><b>Automatic sending is on.</b> Up to {s.autoLimit} first emails a day, {v.usable} {v.usable === 1 ? "lead" : "leads"} ready.</span>
      <Button loading={busy === "auto"} disabled={!!busy} onClick={off}>Turn off</Button>
      {!!v.redo && (
        <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-emerald-200 pt-3 dark:border-emerald-900/60">
          <span>{v.redo} {v.redo === 1 ? "draft waits" : "drafts wait"} for you. Studio can write them again, check them and send the ones that pass.</span>
          <Button loading={busy === "redo"} disabled={!!busy} onClick={redo}>Write again and send</Button>
        </div>
      )}
    </div>
  );
}
/** Studio's fixed reasons for holding an email (heldType), said to the owner. */
const HELD_SAY: Record<string, [string, string]> = {
  "a claim failed the fact check": ["failed the fact check", "failed the fact check"],
  "bank or fintech, the owner checks it": ["is for a bank or fintech", "are for a bank or fintech"],
  "reads as machine-written": ["didn't read like a person wrote it", "didn't read like a person wrote them"],
  "their website couldn't be read": ["has a website Studio couldn't read", "have a website Studio couldn't read"],
  "their website says no sales emails": ["has a website that says no sales emails", "have a website that says no sales emails"],
  "sending stopped before it went": ["was stopped before it went", "were stopped before they went"],
  "changed after approval": ["changed after you approved it", "changed after you approved them"],
  "a UK sole trader, the owner decides": ["is a UK sole trader", "are UK sole traders"],
  "outside the UK and US": ["is outside the UK and US", "are outside the UK and US"],
  "UK register didn't confirm it, the owner sends it": ["is a UK business for you to review and send", "are UK businesses for you to review and send"],
  "trade not on the automatic list": ["is in a trade not on your automatic list", "are in trades not on your automatic list"],
};
/** UK businesses the company register didn't confirm: Studio wrote and checked the email, the owner reads it and sends it (owner, 8 Dec 2026). */
function UkManualSection({ list, changed }: { list: UkManual[]; changed: () => Promise<void> }) {
  return (
    <section>
      <h2 className="font-semibold">UK Manual Review and Send</h2>
      <p className="mt-1 text-sm text-zinc-500">The UK company register didn't confirm these businesses, so Studio won't send to them on its own. Each email passed the fact check and the human-feel check. Read it, change it if you like, then send it or skip it.</p>
      <div className="mt-2 space-y-3">{list.map((u) => <UkCard key={u.id} u={u} changed={changed} />)}</div>
    </section>
  );
}
function UkCard({ u, changed }: { u: UkManual; changed: () => Promise<void> }) {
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
      <p><span className="text-zinc-500">Register: </span>{u.why}</p>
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
/** The day's automatic emails: written ahead of time, each with its send time. */
function Queue({ open, sending }: { open: (id: string) => void; sending: boolean }) {
  const { data: q } = useApi(() => request<OutreachQueue>("GET", `${API}/queue`), [], { poll: () => 30000 });
  if (!q) return null;
  const have = q.scheduledToday + q.sentToday;
  const box = (n: number, label: string) => (
    <div className="min-w-24">
      <div className="text-lg font-semibold tabular-nums">{n}</div>
      <div className="text-xs text-zinc-500">{label}</div>
    </div>
  );
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Today's emails</h2>
        <span className={have < q.target ? "text-amber-700 dark:text-amber-300" : "text-zinc-500"}>{have} of {q.target} ready or sent for today</span>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        {box(q.sentToday, "Sent today")}
        {box(q.scheduled, "Waiting for their office hours")}
        {box(q.ready, sending ? "Checked, send time not set" : "Written, waiting")}
        {box(q.drafting, "Being written")}
        {box(q.held, "Held for you")}
        {!!q.failed && box(q.failed, "Couldn't write")}
        {!!q.bounced && box(q.bounced, "Came back today")}
      </div>
      {!!q.heldWhy.length && <p className="text-zinc-600 dark:text-zinc-400">Held for you: {q.heldWhy.map((h) => `${h.n} ${HELD_SAY[h.why]?.[h.n === 1 ? 0 : 1] ?? `because ${h.why}`}`).join(", ")}.</p>}
      {q.stopped && (
        <p className="text-zinc-600 dark:text-zinc-400">
          {q.stopped}.{q.waiting && ` Studio can write more again at ${fmtTime(q.waiting.until)} (${q.waiting.why}).`}
        </p>
      )}
      {!sending && !!q.written.length && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">Written, waiting</h3>
          <p className="mt-1 text-zinc-500">Sending is off, so these wait. Open one to read it, change it, send it or hold it back. When sending goes back on, the rest are booked for each business's office hours.</p>
          <ul className="mt-1 divide-y divide-zinc-100 dark:divide-zinc-800">
            {q.written.map((n) => (
              <li key={n.id}>
                <button className="flex w-full gap-3 py-1.5 text-start hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => open(n.id)} title="Read the email">
                  <span className="w-24 shrink-0 tabular-nums text-zinc-500">{fmtDateTime(n.at)}</span>
                  <span dir="auto" className="content-text truncate underline decoration-zinc-300 underline-offset-2">{n.name}</span>
                  <span className="ms-auto shrink-0 text-zinc-500">{n.trade}, {n.country}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!q.next.length && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-zinc-500">Next to go out</h3>
          <ul className="mt-1 divide-y divide-zinc-100 dark:divide-zinc-800">
            {q.next.map((n) => (
              <li key={n.id}>
                <button className="flex w-full gap-3 py-1.5 text-start hover:bg-zinc-50 dark:hover:bg-zinc-800/50" onClick={() => open(n.id)} title="Read the email">
                  <span className="w-24 shrink-0 tabular-nums text-zinc-500">{fmtDateTime(n.at)}</span>
                  <span dir="auto" className="content-text truncate underline decoration-zinc-300 underline-offset-2">{n.name}</span>
                  <span className="ms-auto shrink-0 text-zinc-500">{n.trade}, {n.country}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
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
      </span>
      <span className="flex shrink-0 gap-1">{l.sale && <Badge tone="green">Sale</Badge>}<Badge tone={STATE[l.state].tone}>{l.want ? "Drafting" : STATE[l.state].label}</Badge></span>
    </button>
  );
}

const SEGMENT: Record<string, string> = { coach: "Coaches and consultants", salon: "Salons and beauty", dental: "Dentists", clinic: "Clinics and opticians", trades: "Trades", restaurant: "Restaurants and cafés", ecommerce: "Online stores", agency: "Marketing agencies", webagency: "Web and IT agencies", finance: "HR, payroll and accounting", charity: "Charities", startup: "Tech startups", other: "Other" };
/** What Studio saw in their website's code, in one line. */
function seen(s: Signals): string {
  const has = [s.platform && `runs on ${s.platform}`, s.instagram && "links to Instagram", s.facebook && "links to Facebook", s.tiktok && "links to TikTok", s.pixel && "has the Meta pixel", s.analytics && `runs ${s.analytics}`, s.chat && `has a chat tool (${s.chat})`, s.booking && `takes bookings through ${s.booking}`, s.reviews && `shows reviews (${s.reviews})`, s.newsletter && "has an email signup", s.blog && "has a blog", s.contactForm && "has a contact form"].filter(Boolean);
  const lacks = [s.https === false && "doesn't use a secure connection (https)", s.viewport === false && "isn't set up for phones", s.description === false && "has no search-result description"].filter(Boolean) as string[];
  const old = s.copyright && s.copyright <= new Date().getFullYear() - 2 ? ` The footer still says © ${s.copyright}.` : "";
  const and = (x: string[]) => (x.length > 1 ? `${x.slice(0, -1).join(", ")} and ${x.at(-1)}` : x[0]);
  const pages = s.pages === 1 ? "the one page" : `the ${s.pages} pages`;
  return `${has.length ? `On ${pages} Studio read, their website ${and(has as string[])}.` : `Studio found none of the usual tools on ${pages} it read: no social links, pixel, analytics, chat, booking, signup or blog.`}${lacks.length ? ` It ${and(lacks)}.` : ""}${old}`;
}
function LeadDrawer({ id, onClose, changed }: { id: string; onClose: () => void; changed: () => Promise<void> }) {
  const { toast, fail } = useToast();
  const { data: l, setData, error, reload } = useApi(() => request<LeadDetail>("GET", `${API}/${id}`), [id], { poll: (d) => (d?.want || d?.state === "approved" ? 5000 : false) });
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
    ["Job page", l.jobs && <a href={l.jobs} target="_blank" rel="noreferrer" className="break-all underline">{l.jobs}</a>],
  ];
  return (
    <Drawer open onClose={onClose} title={<span className="flex flex-wrap items-center gap-2"><span dir="auto" className="content-text">{l.name}</span>{l.sale && <Badge tone="green">Sale</Badge>}<Badge tone={STATE[l.state].tone}>{l.want ? "Drafting" : STATE[l.state].label}</Badge></span>}>
      <div className="max-w-2xl space-y-6 text-sm">
        {l.warning && <Note>{l.warning}</Note>}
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
            <h3 className="font-semibold">{ready ? (l.sendAt ? `Written and checked. It goes out ${fmtDateTime(l.sendAt)} your time` : "Written and checked. It waits for a send time in their office hours") : l.state === "approved" ? "Approved: it goes out when its turn comes" : l.touch === 3 ? "Last follow-up, on day 7" : l.touch === 2 ? "Follow-up on day 3" : l.follow ? "Follow-up" : "First email"}</h3>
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
            <Field label="Business name" hint={l.body ? "The email is already written: correct the name there too" : undefined}><Input dir="auto" value={info.name ?? l.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} aria-label="Business name" /></Field>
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
  const [sample, setSample] = useState(s.sample);
  const [prices, setPrices] = useState(s.prices);
  const [payment, setPayment] = useState(s.payment ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await request("PUT", `${API}/settings`, { address, dailyLimit: limit, autoLimit, autoTrades, sample, prices, payment, ...(auto !== was ? { auto } : {}), ...(autoWrite !== wroteWas ? { autoWrite } : {}) });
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
        <Field label="Emails a day" hint="Approved emails go out one at a time, at least 5 minutes apart. More than 20 a day can get your mailbox marked as spam"><Input type="number" min={0} max={100} value={limit} onChange={(e) => setLimit(e.target.value)} aria-label="Emails a day" /></Field>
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
            <p className="mt-1 text-sm text-zinc-500">Written emails go out in the business's office hours without asking you. Anything Studio isn't sure about, and every bank or fintech email, still waits for your approval.</p>
          </div>
          <Toggle checked={auto} onChange={setAuto} label="Send automatically" />
        </div>
        {(auto || autoWrite) && <Field label="Automatic emails a day" hint={`Up to ${limit || 0}. They go out Monday to Friday, 9:00 to 16:00 where the lead is`}><Input type="number" min={1} max={Number(limit) || 1} value={autoLimit} onChange={(e) => setAutoLimit(e.target.value)} aria-label="Automatic emails a day" /></Field>}
        {(auto || autoWrite) && (
          <Field label="Write and send automatically to" hint="Every email to the others waits for your approval">
            <div className="space-y-2">{[...new Set([COACHES, ...trades])].map((t) => <label key={t} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 shrink-0" checked={autoTrades.includes(t)} onChange={(e) => setAutoTrades(e.target.checked ? [...autoTrades, t] : autoTrades.filter((x) => x !== t))} />{t === COACHES ? `${t}: Studio finds them, suggests an e-book and follows up once` : t}</label>)}</div>
          </Field>
        )}
        <Field label="Your sample e-book" hint="One sentence for emails that suggest an e-book. Left empty, Studio uses the sample it made"><Input value={sample} maxLength={300} onChange={(e) => setSample(e.target.value)} aria-label="Your sample e-book" /></Field>
        <Field label="E-book prices" hint="For replies to people who ask. Left empty, you fill the price in yourself"><Input value={prices} maxLength={300} onChange={(e) => setPrices(e.target.value)} aria-label="E-book prices" /></Field>
        <Field label="Your bank transfer details" hint="Studio puts these in its replies to clients who order, word for word. If you leave this empty, you'll add them yourself."><Textarea dir="auto" value={payment} maxLength={600} onChange={(e) => setPayment(e.target.value)} aria-label="Your bank transfer details" /></Field>
      </div>
    </Modal>
  );
}
