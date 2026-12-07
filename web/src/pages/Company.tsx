// Company portal: what the agents are doing, what needs the owner, what it costs, and the GitHub clone history.
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useNavigate, useParams, useSearchParams } from "react-router";
import { Building2, Check, Inbox, Pause, Play, Plus, RotateCcw, Upload } from "lucide-react";
import { Badge, Button, Card, Drawer, EmptyState, Field, FilterChip, Input, Modal, PageHeader, SectionTitle, Select, Skeleton, Spinner, Textarea, Toggle } from "../components/ui";
import { request } from "../lib/api";
import { cx, fmtDateTime, mediaUrl, relTime, type Tone } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useBrands } from "../state/brand";
import { useToast } from "../state/toast";
import { Ebooks } from "./Ebooks";
import { Health } from "./Health";
import { Ideas } from "./Ideas";
import { Outreach } from "./Outreach";
import type { ApprovalItem, ClaudeUsage, CloneHistory, CompanyDoc, CompanyEvent, CompanyRun, CompanySettings, CompanyState, CompanyTask, Department, ImportPreview, Mail, MailSettings, MailState, MailView, TaskStatus } from "../../../shared/company.ts";

const TABS = [["", "Board"], ["approvals", "Approvals"], ["ideas", "Ideas"], ["email", "Email"], ["outreach", "Outreach"], ["ebooks", "E-books"], ["team", "Team"], ["github", "GitHub"], ["health", "Health"], ["settings", "Settings"]] as const;
const STATUS: Record<TaskStatus, { label: string; tone: Tone }> = {
  waiting: { label: "Needs you", tone: "amber" },
  failed: { label: "Failed", tone: "red" },
  working: { label: "With the team", tone: "violet" },
  todo: { label: "To do", tone: "gray" },
  done: { label: "Done", tone: "green" },
  cancelled: { label: "Cancelled", tone: "gray" },
};
const DEPT: Record<Department, string> = { social: "Social", support: "Support", sales: "Sales", qa: "QA", development: "Development", finance: "Finance", hr: "HR", operations: "Operations", general: "General" };
const usd = (n: number) => `$${n.toFixed(n > 0 && n < 0.1 ? 3 : 2)}`;
const agentName = (a?: string) => (a ? a[0].toUpperCase() + a.slice(1) : "");
const Text = ({ children, className }: { children: ReactNode; className?: string }) => <div dir="auto" className={cx("content-text whitespace-pre-wrap break-words text-sm", className)}>{children}</div>;

/** The agents write Markdown: show headings, bullets and bold, and every other character as it is. */
function Doc({ children }: { children: string }) {
  const bold = (s: string) => s.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
  return (
    <div className="content-text mt-3 space-y-1.5 break-words text-sm">
      {children.split("\n").map((l, i) => {
        const h = l.match(/^#{1,6}\s+(.*)/);
        const li = l.match(/^\s*[-*]\s+(.*)/);
        if (h) return <div key={i} dir="auto" className="pt-2 text-base font-semibold">{h[1]}</div>;
        if (li) return <div key={i} dir="auto" className="flex gap-2"><span>•</span><span className="min-w-0">{bold(li[1])}</span></div>;
        return l.trim() ? <div key={i} dir="auto" className={/^\s/.test(l) ? "ps-4" : ""}>{bold(l)}</div> : null;
      })}
    </div>
  );
}

export default function CompanyPage() {
  const { tab = "" } = useParams();
  const { fail } = useToast();
  const state = useApi(() => request<CompanyState>("GET", "/api/company"), [], { poll: () => 4000 });
  const s = state.data;
  const setPaused = async (paused: boolean) => {
    try {
      await request("PATCH", "/api/company/settings", { paused });
      await state.reload(true);
    } catch (e) {
      fail(e, "Couldn't change that");
    }
  };
  return (
    <div>
      <PageHeader
        icon={<Building2 className="size-5" />}
        title="Company"
        subtitle={s ? `${usd(s.spentToday)} of ${usd(s.dailyLimit)} used by the agents today, including runs in progress${s.runsOn === "subscription" ? ". Runs on your Claude subscription: counted at API prices, not billed" : ""}` : "Your agents' work in one place"}
        actions={s && <Button icon={s.paused ? <Play className="size-4" /> : <Pause className="size-4" />} variant={s.paused ? "primary" : "secondary"} onClick={() => setPaused(!s.paused)}>{s.paused ? "Resume agents" : "Pause agents"}</Button>}
      />
      <nav className="-mx-4 mb-5 flex overflow-x-auto border-b border-zinc-200 px-2 [scrollbar-width:none] sm:gap-1 sm:px-4 dark:border-zinc-800" aria-label="Company">
        {TABS.map(([to, label]) => (
          <NavLink key={to} end to={`/company${to && `/${to}`}`} className={({ isActive }) => cx("flex shrink-0 items-center gap-1.5 border-b-2 px-2 py-2.5 text-sm font-medium sm:px-3", isActive ? "border-violet-600 text-violet-700 dark:text-violet-300" : "border-transparent text-zinc-600 dark:text-zinc-400")}>
            {label}
            {to === "approvals" && !!s?.approvals && <Badge tone="amber">{s.approvals}</Badge>}
          </NavLink>
        ))}
      </nav>
      {!!state.error && !s && <EmptyState icon={<Building2 className="size-6" />} title="The portal couldn't load">{(state.error as Error).message}</EmptyState>}
      {s?.blocked && tab !== "settings" && <Notice>{s.blocked}. <Link to="/settings" className="font-medium underline">Open Settings</Link></Notice>}
      {s?.paused && <Notice>Agents are paused. Nothing runs until you resume them.</Notice>}
      {tab === "" && (s ? <Board s={s} reload={() => state.reload(true)} /> : !state.error && <Skeleton className="h-64" />)}
      {tab === "approvals" && <Approvals onChange={() => state.reload(true)} />}
      {tab === "ideas" && <Ideas onChange={() => state.reload(true)} />}
      {tab === "email" && <Email onChange={() => state.reload(true)} />}
      {tab === "ebooks" && <Ebooks />}
      {tab === "outreach" && <Outreach onChange={() => state.reload(true)} />}
      {tab === "team" && s && <Team s={s} />}
      {tab === "github" && <GitHub />}
      {tab === "health" && <Health />}
      {tab === "settings" && <div className="space-y-8"><Settings onChange={() => state.reload(true)} /><Mailbox /></div>}
    </div>
  );
}
const Notice = ({ children }: { children: ReactNode }) => <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">{children}</div>;

// ---------- board ----------
function Board({ s, reload }: { s: CompanyState; reload: () => void }) {
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dept, setDept] = useState("");
  const { brands } = useBrands();
  const open = params.get("task");
  const tasks = s.tasks.filter((t) => !dept || t.department === dept);
  const used = [...new Set(s.tasks.map((t) => t.department))];
  const titles = new Map(s.tasks.map((t) => [t.id, t.title]));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add a task</Button>
        <Button icon={<Upload className="size-4" />} onClick={() => setImporting(true)}>Import list</Button>
        {used.length > 1 && (
          <Select className="!w-auto" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {used.map((d) => <option key={d} value={d}>{DEPT[d]}</option>)}
          </Select>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          {!tasks.length && <EmptyState icon={<Inbox className="size-6" />} title="No tasks yet">Add one, or give the social team a brand to plan for.</EmptyState>}
          {(["waiting", "failed", "working", "todo", "done"] as TaskStatus[]).map((st) => {
            const list = tasks.filter((t) => t.status === st).slice(0, st === "done" ? 10 : undefined);
            if (!list.length) return null;
            return (
              <section key={st}>
                <SectionTitle right={<span className="text-sm text-zinc-500">{list.length}</span>}>{STATUS[st].label}</SectionTitle>
                <div className="grid gap-3 sm:grid-cols-2">
                  {list.map((t) => t.ask && st === "waiting" ? (
                    <Card key={t.id} className="p-4 sm:col-span-2">
                      <div className="mb-1.5"><Badge>{brands.find((b) => b.id === t.brandId)?.name ?? DEPT[t.department]}</Badge></div>
                      <div dir="auto" className="content-text text-lg font-semibold">{t.ask.question}</div>
                      <Question t={t} done={reload} />
                    </Card>
                  ) : (
                    <button key={t.id} onClick={() => setParams({ task: t.id })} className="text-left">
                      <Card className="h-full p-4 transition hover:border-violet-400">
                        <div className="mb-1.5 flex flex-wrap gap-1.5">
                          <Badge>{brands.find((b) => b.id === t.brandId)?.name ?? DEPT[t.department]}</Badge>
                          {t.agent && <Badge tone="violet">{agentName(t.agent)}</Badge>}
                        </div>
                        <div dir="auto" className="content-text font-medium">{t.title}</div>
                        {t.nextStep && <div className={cx("mt-1 text-sm", st === "failed" ? "text-rose-700 dark:text-rose-300" : "text-zinc-600 dark:text-zinc-400")}>{t.nextStep}</div>}
                      </Card>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        <aside className="space-y-6">
          <div>
            <SectionTitle>Claude usage</SectionTitle>
            <Usage u={s.usage} subscription={s.runsOn === "subscription"} />
          </div>
          <div>
          <SectionTitle>Live updates</SectionTitle>
          <Card className="max-h-[70vh] overflow-y-auto p-4"><Events list={s.events.slice(0, 40)} titles={titles} /></Card>
          </div>
        </aside>
      </div>
      {open && <TaskDrawer id={open} onClose={() => setParams({})} reload={reload} />}
      {adding && <AddTask onClose={() => setAdding(false)} reload={reload} />}
      {importing && <ImportList onClose={() => setImporting(false)} reload={reload} />}
    </>
  );
}

/** What the agents used on Claude today and this week, and when the subscription's limit was last hit. */
function Usage({ u, subscription }: { u?: ClaudeUsage; subscription: boolean }) {
  if (!u) return null;
  const runs = u.today.reduce((n, x) => n + x.runs, 0);
  const cost = u.today.reduce((n, x) => n + x.usd, 0);
  const top = Math.max(...u.days.map((d) => d.runs), 1);
  const at = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return (
    <Card className="space-y-3 p-4 text-sm">
      {u.limit?.waiting ? (
        <div className="rounded-md bg-amber-50 p-2 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          The limit was reached at {at(u.limit.hitAt)}. Studio starts again at {at(u.limit.until!)} your time.
        </div>
      ) : u.limit ? (
        <div className="text-zinc-600 dark:text-zinc-400">
          The limit was last reached {relTime(u.limit.hitAt)}{u.sinceLimit ? `. Since ${u.limit.until ? "it reset" : "then"}: ${u.sinceLimit.runs} runs, ${usd(u.sinceLimit.usd)}` : ""}.
        </div>
      ) : null}
      <div>
        <div className="font-medium">Today: {runs} runs, {usd(cost)}</div>
        {subscription && <div className="text-xs text-zinc-500">On your subscription, so this is counted at API prices, not billed.</div>}
      </div>
      {!!u.today.length && (
        <ul className="space-y-1">
          {u.today.map((x) => (
            <li key={x.what} className="flex justify-between gap-2">
              <span className="text-zinc-600 dark:text-zinc-400">{x.what}</span>
              <span className="shrink-0 tabular-nums">{x.runs} runs · {usd(x.usd)}</span>
            </li>
          ))}
        </ul>
      )}
      {u.days.length > 1 && (
        <div>
          <div className="mb-1 text-xs text-zinc-500">Runs, last {u.days.length} days</div>
          <div className="flex h-12 items-end gap-1" role="img" aria-label={u.days.map((d) => `${d.day}: ${d.runs} runs`).join(", ")}>
            {u.days.map((d) => (
              <div key={d.day} title={`${d.day}: ${d.runs} runs, ${usd(d.usd)}`} className="flex-1 rounded-t bg-violet-500/70" style={{ height: `${Math.max(4, (d.runs / top) * 100)}%` }} />
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** What the question is about, and the buttons that answer it. */
function Question({ t, done }: { t: CompanyTask; done: () => void }) {
  const { toast, fail } = useToast();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState("");
  const q = t.ask!;
  const send = async (what: string, method: "POST" | "PATCH", path: string, body: object, ok: string) => {
    setBusy(what);
    try {
      await request(method, `/api/company/tasks/${t.id}${path}`, body);
      toast("success", ok);
    } catch (e) {
      fail(e, "That didn't work");
    }
    setBusy("");
    done();
  };
  const answer = (yes: boolean, text = "") => send(yes ? "yes" : "no", "POST", "/answer", { yes, note: text }, "Answer saved");
  return (
    <div className="mt-3">
      {q.about && <Text className="max-h-60 overflow-y-auto border-s-2 border-violet-400 ps-3">{q.about}</Text>}
      {q.link && <a href={q.link} target="_blank" rel="noreferrer" className="mt-2 inline-block break-all text-sm font-medium text-violet-700 underline dark:text-violet-300">{q.link}</a>}
      {note !== undefined && <Textarea autoFocus dir="auto" className="content-text mt-3" placeholder="What should it be?" value={note} onChange={(e) => setNote(e.target.value)} aria-label="What should it be?" />}
      <div className="mt-4 flex flex-wrap gap-2">
        {note === undefined ? (
          <>
            <Button variant="success" loading={busy === "yes"} disabled={!!busy} onClick={() => answer(true)}>{q.yes}</Button>
            <Button loading={busy === "no"} disabled={!!busy} onClick={() => (q.retry ? answer(false) : setNote(""))}>{q.no}</Button>
            {!q.retry && <Button variant="ghost" loading={busy === "skip"} disabled={!!busy} onClick={() => send("skip", "PATCH", "", { status: "cancelled" }, "Question removed")}>Not needed</Button>}
          </>
        ) : (
          <>
            <Button variant="primary" loading={busy === "no"} disabled={!!busy || !note.trim()} onClick={() => answer(false, note)}>Send correction</Button>
            <Button variant="ghost" disabled={!!busy} onClick={() => setNote(undefined)}>Back</Button>
          </>
        )}
      </div>
    </div>
  );
}

const DOT: Record<CompanyEvent["kind"], string> = { info: "bg-zinc-400", done: "bg-emerald-500", handoff: "bg-violet-500", approval: "bg-amber-500", failed: "bg-rose-500" };
function Events({ list, titles }: { list: CompanyEvent[]; titles?: Map<string, string> }) {
  if (!list.length) return <p className="text-sm text-zinc-500">Nothing has happened yet.</p>;
  return (
    <ol className="space-y-3.5">
      {list.map((e) => (
        <li key={e.id} className="flex gap-2.5 text-sm">
          <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", DOT[e.kind])} />
          <div className="min-w-0">
            <div dir="auto" className="content-text break-words"><b>{e.actor}:</b> {e.text}{e.link && <> <Link to={e.link} className="whitespace-nowrap font-medium underline">See it</Link></>}</div>
            <div className="truncate text-xs text-zinc-500">{[e.taskId && titles?.get(e.taskId), relTime(e.at)].filter(Boolean).join(" · ")}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function AddTask({ onClose, reload }: { onClose: () => void; reload: () => void }) {
  const { brands, brand } = useBrands();
  const { fail } = useToast();
  const nav = useNavigate();
  const [f, setF] = useState({ title: "", detail: "", brandId: brand?.id ?? "", department: "general", team: false, postCount: 3, repeat: false });
  const [busy, setBusy] = useState(false);
  const set = (x: Partial<typeof f>) => setF({ ...f, ...x });
  const save = async () => {
    setBusy(true);
    try {
      const t = await request<CompanyTask>("POST", "/api/company/tasks", { ...f, brandId: f.brandId || undefined });
      reload();
      onClose();
      nav(`/company?task=${t.id}`);
    } catch (e) {
      fail(e, "Couldn't add the task");
    }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} title="Add a task" footer={<Button variant="primary" loading={busy} disabled={!f.title.trim() || (f.team && !f.brandId)} onClick={save}>{f.team ? "Start the team" : "Add"}</Button>}>
      <div className="space-y-4">
        <Field label="What needs doing"><Input autoFocus value={f.title} onChange={(e) => set({ title: e.target.value })} aria-label="What needs doing" /></Field>
        <Field label="Details"><Textarea value={f.detail} onChange={(e) => set({ detail: e.target.value })} aria-label="Details" /></Field>
        <Field label="Brand">
          <Select value={f.brandId} onChange={(e) => set({ brandId: e.target.value })} aria-label="Brand">
            <option value="">No brand</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
        <div className="flex items-center justify-between gap-4"><span className="text-sm font-medium">Give it to the social team</span><Toggle checked={f.team} onChange={(team) => set({ team })} label="Give it to the social team" /></div>
        {f.team ? (
          <>
            <Field label="Number of posts"><Input type="number" min={1} max={10} value={f.postCount} onChange={(e) => set({ postCount: Number(e.target.value) })} aria-label="Number of posts" /></Field>
            <div className="flex items-center justify-between gap-4"><span className="text-sm font-medium">Plan the next set when this one is finished</span><Toggle checked={f.repeat} onChange={(repeat) => set({ repeat })} label="Plan the next set when this one is finished" /></div>
          </>
        ) : (
          <Field label="Department">
            <Select value={f.department} onChange={(e) => set({ department: e.target.value })} aria-label="Department">{Object.entries(DEPT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </Field>
        )}
      </div>
    </Modal>
  );
}

function ImportList({ onClose, reload }: { onClose: () => void; reload: () => void }) {
  const { toast, fail } = useToast();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<ImportPreview>();
  const [busy, setBusy] = useState(false);
  const fresh = preview?.tasks.filter((t) => !t.exists) ?? [];
  const go = async (confirm: boolean) => {
    setBusy(true);
    try {
      const r = await request<any>("POST", "/api/company/import", { text, confirm });
      if (confirm) {
        toast("success", `${r.imported} tasks imported`);
        reload();
        onClose();
      } else setPreview(r);
    } catch (e) {
      fail(e, "Couldn't read the list");
    }
    setBusy(false);
  };
  return (
    <Modal open wide onClose={onClose} title="Import your task list" footer={preview ? <Button variant="primary" loading={busy} disabled={!fresh.length} onClick={() => go(true)}>Import {fresh.length}</Button> : <Button variant="primary" loading={busy} disabled={!text.trim()} onClick={() => go(false)}>Check the list</Button>}>
      {preview ? (
        <div className="space-y-3 text-sm">
          {preview.skipped.map((x) => <p key={x.reason}>Left out: {x.count} ({x.reason.toLowerCase()})</p>)}
          <p>Check the list before you import it. Cancel and edit the text to leave out anything else.</p>
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {preview.tasks.map((t, i) => <li key={i} className="py-2"><b>{t.title}</b> <span className="text-zinc-500">{t.section}{t.exists && " · already here"}</span></li>)}
          </ul>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Choose your Markdown task list or paste it. It stays on your server, and personal finance is left out.</p>
          <input type="file" accept=".md,.txt" aria-label="Task list file" onChange={async (e) => setText((await e.target.files?.[0]?.text()) ?? "")} />
          <Textarea className="min-h-48 font-mono" value={text} onChange={(e) => setText(e.target.value)} aria-label="Task list" />
        </div>
      )}
    </Modal>
  );
}

type Detail = { task: CompanyTask; events: CompanyEvent[]; runs: CompanyRun[]; docs: CompanyDoc[] };
const POST_STATE: Record<string, string> = { copy: "With the Copywriter", design: "With the Designer", review: "With the Reviewer", approval: "Needs your approval", scheduled: "Scheduled", held: "Held back by the Reviewer", dropped: "Not publishing" };
function TaskDrawer({ id, onClose, reload }: { id: string; onClose: () => void; reload: () => void }) {
  const { brands } = useBrands();
  const { fail } = useToast();
  const { data: d, reload: again, error } = useApi(() => request<Detail>("GET", `/api/company/tasks/${id}`), [id], { poll: () => 4000 });
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(e, "That didn't work");
    }
    await again(true);
    reload();
    setBusy(false);
  };
  const t = d?.task;
  const patch = (b: object) => act(() => request("PATCH", `/api/company/tasks/${id}`, b));
  const start = () => act(() => request("POST", `/api/company/tasks/${id}/start`));
  const closed = t && ["done", "cancelled"].includes(t.status);
  const asking = !!t?.ask;
  const needsBrief = t?.kind === "social" && t.status === "waiting" && /brief/i.test(t.nextStep);
  return (
    <Drawer
      open
      onClose={onClose}
      title={<span dir="auto" className="content-text">{t?.title ?? "Task"}</span>}
      footer={t && !asking && (
        <>
          {t.status === "waiting" && /^Approve/.test(t.nextStep) && <Link to="/company/approvals"><Button variant="primary">Open approvals</Button></Link>}
          {t.status === "failed" && <Button variant="primary" icon={<RotateCcw className="size-4" />} loading={busy} onClick={start}>Try again</Button>}
          {t.kind === "task" && !closed && t.brandId && t.nextStep !== "Only you can do this" && <Button loading={busy} onClick={start}>Give to the social team</Button>}
          {!closed && t.kind === "task" && <Button variant="success" icon={<Check className="size-4" />} loading={busy} onClick={() => patch({ status: "done" })}>Mark as done</Button>}
          {!closed && <Button variant="ghost" loading={busy} onClick={() => patch({ status: "cancelled" })}>Cancel task</Button>}
        </>
      )}
    >
      {!t ? error ? <p>{(error as Error).message}</p> : <Spinner /> : (
        <div className="space-y-7">
          <div>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
              <Badge>{DEPT[t.department]}</Badge>
              {t.agent && <Badge tone="violet">{agentName(t.agent)}</Badge>}
              {!!d.runs.length && <Badge>{usd(d.runs.reduce((a, r) => a + r.costUsd, 0))} used</Badge>}
            </div>
            {t.nextStep && !asking && <p className="mt-3 font-medium">{t.nextStep}</p>}
            {asking && t.status === "waiting" && <Question t={t} done={() => { void again(true); reload(); }} />}
            {t.answer && <p dir="auto" className="content-text mt-3 font-medium">Your answer: {t.answer}</p>}
            {t.detail && <Text className="mt-3">{t.detail}</Text>}
          </div>
          {t.kind === "task" && !closed && !asking && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Brand"><Select value={t.brandId ?? ""} onChange={(e) => patch({ brandId: e.target.value || null })} aria-label="Brand"><option value="">No brand</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
              <Field label="Department"><Select value={t.department} onChange={(e) => patch({ department: e.target.value })} aria-label="Department">{Object.entries(DEPT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            </div>
          )}
          {needsBrief && <Brief brandId={t.brandId!} onSaved={() => void again(true)} />}
          {t.posts && (
            <section>
              <SectionTitle>Posts</SectionTitle>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {t.posts.map((p) => (
                  <Card key={p.key} className="overflow-hidden">
                    {p.design && <img src={mediaUrl(p.design.imageUrl)} alt={p.design.altText} className="w-full" />}
                    <div className="p-3 text-sm">
                      <div dir="auto" className="content-text font-medium">{p.copy?.hook ?? p.plan.idea}</div>
                      <div className="text-zinc-500">{p.plan.date} {p.plan.time}</div>
                      <div className="mt-1">{POST_STATE[p.state]}</div>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}
          <section><SectionTitle>History</SectionTitle><Events list={d.events} /></section>
          {!!d.docs.length && (
            <section>
              <SectionTitle>Documents</SectionTitle>
              {d.docs.map((x) => (
                <details key={x.id} className="border-t border-zinc-200 py-2.5 dark:border-zinc-800">
                  <summary className="cursor-pointer text-sm font-medium">{agentName(x.kind.replace("-", " "))} <span className="font-normal text-zinc-500">version {x.version} · {x.by}</span></summary>
                  <Doc>{x.text}</Doc>
                </details>
              ))}
            </section>
          )}
          {!!d.runs.length && <section><SectionTitle>Runs</SectionTitle><Runs list={d.runs} /></section>}
        </div>
      )}
    </Drawer>
  );
}

function Brief({ brandId, onSaved }: { brandId: string; onSaved?: () => void }) {
  const { toast, fail } = useToast();
  const { data } = useApi(() => request<CompanyDoc | null>("GET", `/api/company/briefs/${brandId}`), [brandId]);
  const [text, setText] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(undefined), [brandId]);
  const value = text ?? data?.text ?? "";
  const save = async () => {
    setBusy(true);
    try {
      await request("PUT", `/api/company/briefs/${brandId}`, { text: value });
      toast("success", "Brief saved");
      onSaved?.();
    } catch (e) {
      fail(e, "Couldn't save the brief");
    }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      <Field label="Brand brief" hint="The business, its audience and goal, the language, offers, and what to avoid. Every agent reads this first.">
        <Textarea dir="auto" className="content-text min-h-56" value={value} onChange={(e) => setText(e.target.value)} aria-label="Brand brief" />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" loading={busy} disabled={text === undefined} onClick={save}>Save brief</Button>
        <input type="file" accept=".md,.txt" className="max-w-full text-sm" aria-label="Brief file" onChange={async (e) => setText((await e.target.files?.[0]?.text()) ?? value)} />
      </div>
    </div>
  );
}

// ---------- approvals ----------
const YES: Record<ApprovalItem["kind"], string> = { publish: "Approve and schedule", plan: "Approve plan", spend: "Approve spending", message: "Approve and send", delete: "Approve deletion", deploy: "Make it live" };
/** People who wait for an answer come first. */
const GROUPS: [string, string][] = [["mail", "Email replies"], ["ebook", "E-books to deliver"], ["post", "Posts"], ["plan", "Plans"], ["idea", "Changes to Studio"], ["outreach", "Outreach emails"], ["", "Other"]];
const groupOf = (i: ApprovalItem) => (GROUPS.some(([g]) => g === i.source) ? i.source : "");
const A_FEW = 3; // of each group, when all are shown
function Approvals({ onChange, only }: { onChange: () => void; only?: string }) {
  const [params] = useSearchParams();
  const [picked, setPicked] = useState<string>();
  const { data, setData, error, reload } = useApi(() => request<ApprovalItem[]>("GET", "/api/company/approvals"), [], { poll: () => 15000 });
  const first = params.get("item");
  const items = (data ?? []).filter((i) => !only || i.source === only);
  const linked = items.find((i) => `${i.source}:${i.id}` === first);
  const groups = GROUPS.map(([id, label]) => ({ id, label, list: items.filter((i) => groupOf(i) === id) })).filter((g) => g.list.length);
  const one = groups.find((g) => g.id === picked) ?? (groups.length === 1 ? groups[0] : undefined); // its last item may just have been decided
  const card = (i: ApprovalItem) => <Approval key={`${i.source}:${i.id}`} i={i} done={(list) => { setData(list); onChange(); }} stale={() => void reload(true)} />;
  if (error && !data) return <p>{(error as Error).message}</p>;
  if (!data) return <Skeleton className="h-64" />;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {first && !data.some((i) => `${i.source}:${i.id}` === first) && <Notice>The item in that link isn't waiting any more. It was decided, or it changed.</Notice>}
      {!items.length && <EmptyState icon={<Check className="size-6" />} title={only ? "No email needs a reply" : "Nothing needs your approval"} />}
      {linked && card(linked)}
      {groups.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <FilterChip active={!one} onClick={() => setPicked(undefined)} count={items.length}>All</FilterChip>
          {groups.map((g) => <FilterChip key={g.id} active={g === one} onClick={() => setPicked(g.id)} count={g.list.length}>{g.label}</FilterChip>)}
        </div>
      )}
      {(one ? [one] : groups).map((g) => {
        const list = g.list.filter((i) => i !== linked);
        return !!list.length && (
          <section key={g.id} className="space-y-4">
            {groups.length > 1 && <h2 className="pt-2 font-semibold">{g.label} <span className="font-normal text-zinc-500">{g.list.length}</span></h2>}
            {(one ? list : list.slice(0, A_FEW)).map(card)}
            {!one && list.length > A_FEW && <Button onClick={() => { setPicked(g.id); window.scrollTo({ top: 0 }); }}>Show all {g.list.length}</Button>}
          </section>
        );
      })}
    </div>
  );
}
function Approval({ i, done, stale }: { i: ApprovalItem; done: (l: ApprovalItem[]) => void; stale: () => void }) {
  const { toast, fail } = useToast();
  const [note, setNote] = useState<string>();
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState("");
  const saveDraft = async () => {
    setBusy("draft");
    try {
      done(await request("PATCH", `/api/company/mail/${i.id}`, { draft }));
      setDraft(undefined);
    } catch (e) {
      fail(e, "Couldn't save the reply");
    }
    setBusy("");
  };
  const send = async (what: "approve" | "reject", body: object, ok: string) => {
    setBusy(what);
    try {
      done(await request("POST", `/api/company/approvals/${i.source}/${i.id}/${what}`, body));
      toast("success", ok);
    } catch (e) {
      fail(e, what === "approve" ? "Not approved" : "That didn't work");
      stale();
    }
    setBusy("");
  };
  return (
    <Card className="overflow-hidden">
      {i.imageUrls.map((u) => (/\.(mp4|mov)(\?|$)/i.test(u) ? <video key={u} src={mediaUrl(u)} controls playsInline className="max-h-[32rem] w-full bg-black" /> : <img key={u} src={mediaUrl(u)} alt="" className="max-h-[32rem] w-full bg-zinc-100 object-contain dark:bg-zinc-950" />))}
      <div className="p-5">
        <div className="text-sm text-zinc-500">{[i.brandName, i.when && fmtDateTime(i.when)].filter(Boolean).join(" · ")}</div>
        <h2 dir="auto" className="content-text mt-1 text-lg font-semibold">{i.title}</h2>
        {i.about && <Text className="mt-3 max-h-72 overflow-y-auto border-s-2 border-zinc-300 ps-3 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">{i.about}</Text>}
        {i.about && <div className="mt-5 text-sm font-semibold">Your reply</div>}
        {i.kind === "plan" ? <Doc>{i.text}</Doc> : draft === undefined ? <Text className="mt-3">{i.text}</Text> : <Textarea autoFocus dir="auto" className="content-text mt-3 min-h-48" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Your reply, without the signature" />}
        {i.warning && <p className="mt-3 text-sm text-amber-800 dark:text-amber-300">{i.warning}</p>}
        {note !== undefined && <Textarea autoFocus className="mt-4" placeholder="What should change?" value={note} onChange={(e) => setNote(e.target.value)} aria-label="What should change?" />}
        <div className="mt-4 flex flex-wrap gap-2">
          {draft !== undefined ? (
            <>
              <Button variant="primary" size="lg" loading={busy === "draft"} disabled={!draft.trim()} onClick={saveDraft}>Save changes</Button>
              <Button size="lg" variant="ghost" onClick={() => setDraft(undefined)}>Cancel</Button>
            </>
          ) : note === undefined ? (
            <>
              <Button variant="success" size="lg" className="basis-full sm:flex-1 sm:basis-auto" loading={busy === "approve"} disabled={!!busy} onClick={() => send("approve", { contentHash: i.contentHash }, i.source === "idea" ? "Your decision is saved. Nothing was deployed" : "Approved")}>{YES[i.kind]}</Button>
              {i.draft !== undefined && <Button size="lg" disabled={!!busy} onClick={() => setDraft(i.draft)}>Edit</Button>}
              {i.fileUrl && <a href={i.fileUrl} target="_blank" rel="noreferrer"><Button size="lg">Open the PDF</Button></a>}
              {(i.source === "outreach" || i.source === "ebook") && <Link to={i.detailUrl}><Button size="lg">Open and edit</Button></Link>}
              {i.canSendBack && <Button size="lg" disabled={!!busy} onClick={() => setNote("")}>Ask for changes</Button>}
              {i.kind !== "plan" && i.source !== "idea" && <Button size="lg" variant="ghost" loading={busy === "reject"} disabled={!!busy} onClick={() => send("reject", {}, i.kind === "publish" ? "Won't be published. It's kept as a draft" : i.draft !== undefined ? "Skipped. No reply is sent" : "Declined")}>{i.kind === "publish" ? "Don't publish" : i.draft !== undefined ? "Skip" : "Decline"}</Button>}
            </>
          ) : (
            <>
              <Button variant="primary" size="lg" loading={busy === "reject"} disabled={!note.trim()} onClick={() => send("reject", { note }, i.source === "idea" ? "Sent back to the developer" : "Sent back to the team")}>Send back</Button>
              <Button size="lg" variant="ghost" onClick={() => setNote(undefined)}>Cancel</Button>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

// ---------- email ----------
const MAIL_STATE: Partial<Record<MailState, string>> = { failed: "Couldn't be sorted", new: "Being sorted", info: "For information", junk: "Junk", sent: "Answered", skipped: "Skipped", stop: "Asked not to be emailed" };
function Email({ onChange }: { onChange: () => void }) {
  const { toast, fail } = useToast();
  const { data: v, error, reload } = useApi(() => request<MailView>("GET", "/api/company/mail"), [], { poll: () => 15000 });
  const [busy, setBusy] = useState("");
  const linked = useSearchParams()[0].get("mail") ?? undefined; // a warning or activity line points at this email
  useEffect(() => void (v && linked && document.getElementById(`mail-${linked}`)?.scrollIntoView({ block: "center" })), [!v, linked]);
  const act = async (key: string, method: "POST" | "PATCH" | "DELETE", path: string, body?: object, ok?: string) => {
    setBusy(key);
    try {
      await request(method, `/api/company/mail/${path}`, body);
      if (ok) toast("success", ok);
    } catch (e) {
      fail(e, "That didn't work");
    }
    await reload(true);
    onChange();
    setBusy("");
  };
  if (!v) return error ? <p>{(error as Error).message}</p> : <Skeleton className="h-64" />;
  const s = v.settings;
  if (!s.passwordSet) return <EmptyState icon={<Inbox className="size-6" />} title="Connect your mailbox" action={<Link to="/company/settings#mailbox"><Button variant="primary">Open settings</Button></Link>}>Studio sorts new email and drafts replies. Nothing is sent until you approve it.</EmptyState>;
  return (
    <div className="space-y-8">
      {s.error && <Notice>{s.error}. <Link to="/company/settings#mailbox" className="font-medium underline">Open settings</Link></Notice>}
      {!!s.older && <Notice>{s.older} unread {s.older === 1 ? "email was" : "emails were"} there before you connected. <button className="font-medium underline" disabled={!!busy} onClick={() => act("older", "POST", "older", {}, "They'll appear here as they are sorted")}>Sort {s.older === 1 ? "it" : "them"} too</button></Notice>}
      <div>
        <p className="mb-3 text-sm text-zinc-500">{s.checkedAt ? `Last checked ${relTime(s.checkedAt)}` : "Not checked yet"}. Studio looks every 5 minutes.</p>
        <Approvals only="mail" onChange={onChange} />
      </div>
      {(Object.keys(MAIL_STATE) as MailState[]).map((st) => {
        const list = v.mail.filter((m) => m.state === st);
        return !!list.length && (
          <section key={st}>
            <SectionTitle right={<span className="text-sm text-zinc-500">{list.length}</span>}>{MAIL_STATE[st]}</SectionTitle>
            <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">{list.map((m) => <MailRow key={m.id} m={m} open={m.id === linked} busy={busy === m.id} again={() => act(m.id, "PATCH", m.id, { retry: true })} />)}</Card>
          </section>
        );
      })}
      {!!v.noEmail.length && (
        <section>
          <SectionTitle>Do not email</SectionTitle>
          <Card className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
            {v.noEmail.map((n) => (
              <div key={n.address} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0"><b className="break-all">{n.address}</b><div className="text-zinc-500">{n.reason} · {relTime(n.at)}</div></div>
                <Button variant="ghost" loading={busy === n.address} onClick={() => act(n.address, "DELETE", `no-email/${encodeURIComponent(n.address)}`)}>Remove</Button>
              </div>
            ))}
          </Card>
        </section>
      )}
    </div>
  );
}
function MailRow({ m, open, busy, again }: { m: Mail; open: boolean; busy: boolean; again: () => void }) {
  return (
    <details id={`mail-${m.id}`} open={open || undefined} className={cx("scroll-mt-24 px-4 py-3 text-sm", open && "bg-amber-50 dark:bg-amber-950/30")}>
      <summary className="cursor-pointer"><b dir="auto" className="content-text">{m.name}</b>{m.lead && <> · <Link to={`/company/outreach?q=${encodeURIComponent(m.lead.email)}`} className="underline">Lead: {m.lead.name}</Link></>} · <span dir="auto" className="content-text">{m.subject}</span><span className="block text-zinc-500">{[m.auto && "Sent on its own", m.why, relTime(m.date)].filter(Boolean).join(" · ")}</span></summary>
      <Text className="mt-3">{m.state === "sent" ? m.draft : m.text}</Text>
      {["info", "junk", "skipped", "failed"].includes(m.state) && m.from && <Button className="mt-3" loading={busy} onClick={again}>{m.state === "failed" ? "Try again" : "Reply to this"}</Button>}
    </details>
  );
}
function Mailbox() {
  const { toast, fail } = useToast();
  const { brands } = useBrands();
  const { data: v, reload } = useApi(() => request<MailView>("GET", "/api/company/mail"), []);
  const [f, setF] = useState<Partial<Record<keyof MailSettings | "password", string>>>({});
  const [busy, setBusy] = useState("");
  const s = v?.settings;
  useEffect(() => void (s && location.hash === "#mailbox" && document.getElementById("mailbox")?.scrollIntoView()), [!s]);
  if (!s) return <Skeleton className="h-64" />;
  const act = async (what: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(what);
    try {
      await fn();
      setF({});
      toast("success", ok);
    } catch (e) {
      fail(e, "Couldn't save");
    }
    await reload(true);
    setBusy("");
  };
  const box = (k: keyof typeof f, label: string, hint?: string, type = "text") => (
    <Field label={label} hint={hint}><Input type={type} autoComplete="off" value={f[k] ?? (k === "password" ? "" : String(s[k] ?? ""))} placeholder={k === "password" && s.passwordSet ? "Saved. Type a new one to replace it" : ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} aria-label={label} /></Field>
  );
  return (
    <section id="mailbox" className="scroll-mt-24">
      <SectionTitle>Mailbox</SectionTitle>
      <Card className="max-w-2xl space-y-5 p-5">
        <p className="text-sm">Studio checks this mailbox every 5 minutes, sorts new email and drafts replies. Nothing is sent until you approve it. The text of each email goes to Anthropic (Claude) to write the draft. Links and attachments are never opened.</p>
        {s.error && <p className="text-sm text-rose-700 dark:text-rose-300">{s.error}</p>}
        <div className="grid gap-5 sm:grid-cols-2">
          {box("address", "Email address", undefined, "email")}
          {box("password", "Mailbox password", "Stored encrypted. It is never shown again.", "password")}
          {box("name", "Your name", "Shown as the sender")}
          <div className="hidden sm:block" />
          {box("imapHost", "Incoming server (IMAP)", "SiteGround: Site Tools → Email → Accounts → Mail Configuration → Manual Settings")}
          {box("imapPort", "Incoming port", undefined, "number")}
          {box("smtpHost", "Outgoing server (SMTP)")}
          {box("smtpPort", "Outgoing port", undefined, "number")}
        </div>
        <Field label="Signature" hint="Goes under every reply, exactly as written here"><Textarea dir="auto" className="content-text min-h-28" value={f.signature ?? s.signature} onChange={(e) => setF({ ...f, signature: e.target.value })} aria-label="Signature" /></Field>
        <Field label="Websites with your facts" hint="Drafts take facts only from these and the brand below. One per line, starting with https://"><Textarea value={f.sites ?? s.sites.join("\n")} onChange={(e) => setF({ ...f, sites: e.target.value })} aria-label="Websites with your facts" /></Field>
        <Field label="Brand whose approved answers may be used"><Select value={f.brandId ?? s.brandId ?? ""} onChange={(e) => setF({ ...f, brandId: e.target.value })} aria-label="Brand whose approved answers may be used"><option value="">None</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" loading={busy === "save"} disabled={!Object.keys(f).length || !!busy} onClick={() => act("save", () => request("PUT", "/api/company/mail/settings", f), "Mailbox saved")}>{s.passwordSet ? "Save" : "Connect mailbox"}</Button>
          {s.passwordSet && <Button variant="ghost" loading={busy === "off"} disabled={!!busy} onClick={() => act("off", () => request("DELETE", "/api/company/mail/settings"), "Disconnected. The password is deleted")}>Disconnect</Button>}
        </div>
      </Card>
    </section>
  );
}

// ---------- team ----------
function Team({ s }: { s: CompanyState }) {
  const { data: runs } = useApi(() => request<(CompanyRun & { taskTitle: string })[]>("GET", "/api/company/runs"), [], { poll: () => 8000 });
  const { brands, brand } = useBrands();
  const [briefFor, setBriefFor] = useState("");
  const b = briefFor || brand?.id || brands[0]?.id;
  return (
    <div className="space-y-8">
      <section>
        <SectionTitle>Social team</SectionTitle>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {s.roles.map((r) => (
            <Card key={r.id} className="p-4">
              <div className="flex items-center justify-between gap-2">
                <b>{r.name}</b>
                <Badge tone={r.status === "working" ? "violet" : "gray"}>{r.status === "working" && <Spinner className="!size-3" />}{r.status === "working" ? "Working" : r.status === "queued" ? "Next in line" : "Free"}</Badge>
              </div>
              <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{r.taskTitle ?? r.does}</p>
            </Card>
          ))}
        </div>
      </section>
      {b && (
        <section>
          <SectionTitle right={<Select className="!w-auto" value={b} onChange={(e) => setBriefFor(e.target.value)} aria-label="Brand">{brands.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}>Briefs</SectionTitle>
          <Card className="p-4"><Brief brandId={b} /></Card>
        </section>
      )}
      <section><SectionTitle>Recent runs</SectionTitle>{runs ? <Runs list={runs} /> : <Skeleton className="h-32" />}</section>
    </div>
  );
}
function Runs({ list }: { list: (CompanyRun & { taskTitle?: string })[] }) {
  if (!list.length) return <p className="text-sm text-zinc-500">No runs yet.</p>;
  const tone: Record<CompanyRun["status"], Tone> = { done: "green", failed: "red", running: "violet", stopped: "amber" };
  return (
    <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
      {list.map((r) => (
        <li key={r.id} className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><b>{agentName(r.role)}</b><Badge tone={tone[r.status]}>{agentName(r.status)}</Badge><span className="text-zinc-500">{relTime(r.startedAt)}</span></div>
            <div dir="auto" className="content-text mt-0.5 break-words text-zinc-600 dark:text-zinc-400">{r.error ?? r.summary ?? r.taskTitle}</div>
          </div>
          <div className="shrink-0 text-right tabular-nums">{usd(r.costUsd)}<div className="text-xs text-zinc-500">{(r.inputTokens + r.outputTokens).toLocaleString()} tokens</div></div>
        </li>
      ))}
    </ul>
  );
}

// ---------- GitHub clones ----------
function GitHub() {
  const { toast, fail } = useToast();
  const { data: h, setData, error } = useApi(() => request<CloneHistory>("GET", "/api/company/clones"), []);
  const [busy, setBusy] = useState(false);
  const [hover, setHover] = useState<string>();
  if (!h) return error ? <p>{(error as Error).message}</p> : <Skeleton className="h-64" />;
  if (!h.repo || !h.tokenSet) return <EmptyState icon={<Building2 className="size-6" />} title="Connect a GitHub repository" action={<Link to="/company/settings"><Button variant="primary">Open settings</Button></Link>}>GitHub keeps clone counts for 14 days. Once connected, Studio saves every day.</EmptyState>;
  const sync = async () => {
    setBusy(true);
    try {
      setData(await request<CloneHistory>("POST", "/api/company/clones/sync"));
      toast("success", "Up to date");
    } catch (e) {
      fail(e, "GitHub didn't answer");
    }
    setBusy(false);
  };
  // the last 60 days, including days with nothing saved
  const by = new Map(h.days.map((d) => [d.day, d]));
  const last = h.days.at(-1)?.day;
  const span = last ? Math.min(60, Math.max(14, Math.round((Date.parse(last) - Date.parse(h.days[0].day)) / 86400_000) + 1)) : 0;
  const days = Array.from({ length: span }, (_, i) => new Date(Date.parse(last!) - (span - 1 - i) * 86400_000).toISOString().slice(0, 10));
  const max = Math.max(1, ...days.map((d) => by.get(d)?.count ?? 0));
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const shown = hover ? by.get(hover) : undefined;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><b>{h.repo}</b><div className="text-sm text-zinc-500">{h.lastSyncAt ? `Updated ${relTime(h.lastSyncAt)}` : "Not read yet"}</div></div>
        <Button loading={busy} icon={<RotateCcw className="size-4" />} onClick={sync}>Update now</Button>
      </div>
      {h.lastError && <Notice>{h.lastError}</Notice>}
      {!h.days.length ? <EmptyState icon={<Inbox className="size-6" />} title="No clones saved yet" /> : (
        <Card className="p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><b>Clones per day</b><span className="text-sm text-zinc-600 dark:text-zinc-400" aria-live="polite">{hover ? `${day(hover)}: ${shown ? `${shown.count} clones by ${shown.uniques} different cloners` : "nothing recorded"}` : `Highest day: ${max}`}</span></div>
          <div className="mt-4 flex h-44 items-end gap-0.5 border-b border-zinc-300 dark:border-zinc-700" onMouseLeave={() => setHover(undefined)}>
            {days.map((d) => (
              <div key={d} className="flex h-full min-w-0 flex-1 items-end" onMouseEnter={() => setHover(d)} onClick={() => setHover(d)}>
                <div className={cx("mx-auto w-full max-w-6 rounded-t bg-violet-600 dark:bg-violet-400", hover && hover !== d && "opacity-50")} style={{ height: `${((by.get(d)?.count ?? 0) / max) * 100}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-xs text-zinc-500"><span>{day(days[0])}</span><span>{day(last!)}</span></div>
          <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">GitHub gives counts, not who cloned. Cloners are counted per day, so the same person can appear on several days: don't add those numbers up.</p>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-medium">Show every day</summary>
            <table className="mt-2 w-full max-w-md text-left tabular-nums">
              <thead><tr className="text-zinc-500"><th className="py-1 font-medium">Day (UTC)</th><th className="font-medium">Clones</th><th className="font-medium">Cloners that day</th></tr></thead>
              <tbody>{[...h.days].reverse().map((d) => <tr key={d.day} className="border-t border-zinc-200 dark:border-zinc-800"><td className="py-1">{d.day}</td><td>{d.count}</td><td>{d.uniques}</td></tr>)}</tbody>
            </table>
          </details>
        </Card>
      )}
    </div>
  );
}

// ---------- settings ----------
function Settings({ onChange }: { onChange: () => void }) {
  const { toast, fail } = useToast();
  const { data: s, setData, error } = useApi(() => request<CompanySettings>("GET", "/api/company/settings"), []);
  const [f, setF] = useState<{ dailyLimit?: string; email?: string; githubRepo?: string; githubToken?: string; reportOn?: boolean; reportTime?: string }>({});
  const [busy, setBusy] = useState(false);
  if (!s) return error ? <p>{(error as Error).message}</p> : <Skeleton className="h-64" />;
  const save = async () => {
    setBusy(true);
    try {
      setData(await request<CompanySettings>("PATCH", "/api/company/settings", f));
      setF({});
      onChange();
      toast("success", "Saved");
    } catch (e) {
      fail(e, "Couldn't save");
    }
    setBusy(false);
  };
  return (
    <Card className="max-w-2xl space-y-5 p-5">
      <Field label="Daily limit for agents (US dollars)" hint={`${s.runsOn === "subscription" ? "On your subscription nothing is billed per run. The limit, counted at API prices, stops the agents from using up your plan. " : ""}The day starts at midnight, ${s.timezone}. Other Studio text (captions, plans, answers) isn't counted here. Agents use ${s.model}.`}>
        <Input type="number" min={0} max={200} step="0.5" value={f.dailyLimit ?? s.dailyLimit} onChange={(e) => setF({ ...f, dailyLimit: e.target.value })} aria-label="Daily spending limit" />
      </Field>
      <div className="text-sm"><b>Agents run on:</b> {s.runsOn === "subscription" ? "your Claude subscription, in Claude Code" : s.runsOn === "api" ? "your Anthropic API key" : <>nothing yet. <Link to="/settings" className="font-medium underline">Add a Claude subscription token or an API key</Link></>}</div>
      <Field label="Email approvals to" hint={s.emailReady ? "Email is ready." : s.emailMissing.length ? `The server can't send email yet. It needs: ${s.emailMissing.join("; ")}` : undefined}>
        <Input type="email" value={f.email ?? s.email} onChange={(e) => setF({ ...f, email: e.target.value })} aria-label="Email approvals to" />
      </Field>
      <div className="flex items-start justify-between gap-4">
        <div className="text-sm">
          <p className="font-medium">Daily progress email</p>
          <p className="mt-1 text-zinc-500">What needs your approval, what got done and what went wrong, in Roman Urdu. Goes to the address above.</p>
        </div>
        <Toggle checked={f.reportOn ?? s.reportOn} onChange={(reportOn) => setF({ ...f, reportOn })} label="Daily progress email" />
      </div>
      {(f.reportOn ?? s.reportOn) && <Field label={`Send it at (${s.timezone})`}><Input type="time" className="sm:!w-40" value={f.reportTime ?? s.reportTime} onChange={(e) => setF({ ...f, reportTime: e.target.value })} aria-label="Daily email time" /></Field>}
      {s.emailError && <p className="text-sm text-rose-700 dark:text-rose-300">Last email failed: {s.emailError}</p>}
      <Field label="GitHub repository"><Input placeholder="owner/name" value={f.githubRepo ?? s.githubRepo} onChange={(e) => setF({ ...f, githubRepo: e.target.value })} aria-label="GitHub repository" /></Field>
      <Field label="GitHub token" hint="A fine-grained token for this repository only, with Administration: read. Nothing else.">
        <Input type="password" autoComplete="off" placeholder={s.githubTokenSet ? "Saved. Type a new one to replace it" : ""} value={f.githubToken ?? ""} onChange={(e) => setF({ ...f, githubToken: e.target.value })} aria-label="GitHub token" />
      </Field>
      <Button variant="primary" loading={busy} disabled={!Object.keys(f).length} onClick={save}>Save</Button>
    </Card>
  );
}
