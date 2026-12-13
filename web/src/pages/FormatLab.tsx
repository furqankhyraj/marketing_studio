import { useMemo, useState } from "react";
import { Check, ExternalLink, FlaskConical, Hammer, RefreshCw, Sparkles, Trash2, X } from "lucide-react";
import { request } from "../lib/api";
import { fmtDateTime, relTime } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { NeedBrand } from "../components/media";
import { Badge, Button, Card, EmptyState, Field, FilterChip, PageHeader, Select, Skeleton, Textarea, Toggle } from "../components/ui";

type FormatStatus = "new" | "saved" | "used" | "rejected";
type TrendFormat = {
  id: string; name: string; summary: string; hook: string; structure: string[]; whyTrending: string; platforms: string[];
  sources: { title: string; url: string }[]; fit: "ready" | "needs-build"; studioStyle?: string; studioOpener?: string;
  buildNote?: string; example?: string; status: FormatStatus; usedIn?: string[]; createdAt: string;
};
type LabSettings = { enabled: boolean; everyHours: 6 | 12 | 24 | 168; sources: string[]; lastRunAt?: string; lastError?: string };
type LabData = { settings: LabSettings; formats: TrendFormat[] };

const EVERY: { v: LabSettings["everyHours"]; label: string }[] = [
  { v: 6, label: "Every 6 hours" },
  { v: 12, label: "Every 12 hours" },
  { v: 24, label: "Daily" },
  { v: 168, label: "Weekly" },
];
const STATUS_LABEL: Record<FormatStatus | "all", string> = { all: "All", new: "New", saved: "Saved", used: "Used", rejected: "Rejected" };
const PAGE = 12;

function FormatCard({ f, onStatus, onDelete }: { f: TrendFormat; onStatus: (s: FormatStatus) => void; onDelete: () => void }) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold">{f.name}</div>
          <div className="text-xs text-zinc-500">{relTime(f.createdAt)} · {f.platforms.join(", ") || "short video"}</div>
        </div>
        <div className="flex flex-wrap gap-1">
          {f.fit === "ready" ? <Badge tone="green">Studio can make it</Badge> : <Badge tone="amber">Needs a new template</Badge>}
          {f.status !== "new" && <Badge>{STATUS_LABEL[f.status]}</Badge>}
        </div>
      </div>
      {f.summary && <p className="text-sm text-zinc-700 dark:text-zinc-300">{f.summary}</p>}
      <div className="rounded-lg bg-violet-50 p-2 text-sm dark:bg-violet-950/40"><span className="font-medium">Hook: </span>{f.hook}</div>
      {f.structure.length > 0 && (
        <ol className="list-decimal space-y-0.5 pl-5 text-sm text-zinc-600 dark:text-zinc-400">{f.structure.map((s, i) => <li key={i}>{s}</li>)}</ol>
      )}
      {f.whyTrending && <p className="text-xs text-zinc-500"><span className="font-medium">Why it works: </span>{f.whyTrending}</p>}
      {f.example && <p className="text-xs text-zinc-500"><span className="font-medium">For this brand: </span>{f.example}</p>}
      <div className="text-xs text-zinc-500">
        {f.fit === "ready"
          ? <>Make it with {f.studioStyle && <>style <code className="font-mono">{f.studioStyle}</code></>}{f.studioStyle && f.studioOpener && " + "}{f.studioOpener && <>opener <code className="font-mono">{f.studioOpener}</code></>}</>
          : <><Hammer className="mr-1 inline size-3" />{f.buildNote || "Studio has no template like this yet."}</>}
      </div>
      {f.sources.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {f.sources.map((s) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate text-violet-600 hover:underline dark:text-violet-300"><ExternalLink className="size-3 shrink-0" /><span className="truncate">{s.title}</span></a>
          ))}
        </div>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        {f.status !== "saved" && f.status !== "used" && <Button size="sm" onClick={() => onStatus("saved")}><Check className="size-4" />Save</Button>}
        {f.status !== "used" && <Button size="sm" onClick={() => onStatus("used")}>Mark used</Button>}
        {f.status !== "rejected" && <Button size="sm" variant="ghost" onClick={() => onStatus("rejected")}><X className="size-4" />Reject</Button>}
        {f.status !== "new" && <Button size="sm" variant="ghost" onClick={() => onStatus("new")}>Back to new</Button>}
        <Button size="sm" variant="ghost" onClick={onDelete} aria-label="Delete"><Trash2 className="size-4" /></Button>
      </div>
    </Card>
  );
}

function Lab({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const { data, loading, reload } = useApi<LabData>(() => request("GET", `/api/brands/${brandId}/formats`), [brandId]);
  const [status, setStatus] = useState<FormatStatus | "all">("new");
  const [fit, setFit] = useState<"all" | "ready" | "needs-build">("all");
  const [page, setPage] = useState(1);
  const [running, setRunning] = useState(false);
  const [sources, setSources] = useState<string | null>(null); // the box's text while it is being edited

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0, new: 0, saved: 0, used: 0, rejected: 0 };
    for (const f of data?.formats ?? []) { c.all++; c[f.status]++; }
    return c;
  }, [data]);
  const shown = useMemo(() => (data?.formats ?? []).filter((f) => (status === "all" || f.status === status) && (fit === "all" || f.fit === fit)), [data, status, fit]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const list = shown.slice((page - 1) * PAGE, page * PAGE);

  const saveSettings = async (body: Partial<LabSettings>) => {
    try { await request("PATCH", `/api/brands/${brandId}/formats/settings`, body); reload(); } catch (e) { fail(e, "Couldn't save the schedule"); }
  };
  const run = async () => {
    setRunning(true);
    try {
      const r = await request<{ added: TrendFormat[] }>("POST", `/api/brands/${brandId}/formats/run`, {});
      toast("success", r.added.length ? `${r.added.length} new formats added` : "No new formats this time");
      setStatus("new"); setPage(1); reload();
    } catch (e) { fail(e, "Research failed"); } finally { setRunning(false); }
  };
  const setFormatStatus = async (id: string, s: FormatStatus) => {
    try { await request("PATCH", `/api/formats/${id}`, { status: s }); reload(); } catch (e) { fail(e, "Couldn't update"); }
  };
  const remove = async (id: string) => {
    try { await request("DELETE", `/api/formats/${id}`); reload(); } catch (e) { fail(e, "Couldn't delete"); }
  };

  const s = data?.settings;
  return (
    <>
      <PageHeader
        icon={<FlaskConical className="size-5" />}
        title="Format lab"
        subtitle="Trending reel formats, researched on a schedule, so every new reel can start from a fresh template."
        actions={<Button variant="primary" onClick={run} disabled={running}><RefreshCw className={running ? "size-4 animate-spin" : "size-4"} />{running ? "Researching… (a few minutes)" : "Research now"}</Button>}
      />
      <Card className="mb-6 flex flex-wrap items-end gap-4 p-4">
        {s ? (
          <>
            <Toggle checked={s.enabled} onChange={(v) => saveSettings({ enabled: v })} label="Research automatically" />
            <Field label="How often">
              <Select value={s.everyHours} onChange={(e) => saveSettings({ everyHours: Number(e.target.value) as LabSettings["everyHours"] })}>
                {EVERY.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
              </Select>
            </Field>
            <div className="text-xs text-zinc-500">
              {s.lastRunAt ? <>Last run {fmtDateTime(s.lastRunAt)}</> : "Not run yet"}
              {s.lastError && <div className="text-red-600">Last run failed: {s.lastError}</div>}
              <div>Each run uses your Claude plan for a few minutes. Daily is enough for most brands.</div>
            </div>
            <Field label="Trend pages read on every run (one per line)" hint="Read fresh each time, through the browser service when a page needs it, on top of Claude's own web search.">
              <Textarea
                rows={3}
                className="w-full min-w-[20rem] font-mono text-xs"
                value={sources ?? s.sources.join("\n")}
                onChange={(e) => setSources(e.target.value)}
                onBlur={() => {
                  if (sources === null) return;
                  void saveSettings({ sources: sources.split("\n").map((x) => x.trim()).filter(Boolean) }).then(() => setSources(null));
                }}
              />
            </Field>
          </>
        ) : <Skeleton className="h-10 w-full" />}
      </Card>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {(["new", "saved", "used", "rejected", "all"] as const).map((k) => (
          <FilterChip key={k} active={status === k} count={counts[k]} onClick={() => { setStatus(k); setPage(1); }}>{STATUS_LABEL[k]}</FilterChip>
        ))}
        <span className="mx-2 h-5 w-px bg-zinc-200 dark:bg-zinc-800" />
        <FilterChip active={fit === "all"} onClick={() => { setFit("all"); setPage(1); }}>Any</FilterChip>
        <FilterChip active={fit === "ready"} onClick={() => { setFit("ready"); setPage(1); }}>Studio can make it</FilterChip>
        <FilterChip active={fit === "needs-build"} onClick={() => { setFit("needs-build"); setPage(1); }}>Needs a new template</FilterChip>
      </div>
      {loading && !data ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-64" />)}</div>
      ) : list.length === 0 ? (
        <EmptyState icon={<Sparkles className="size-6" />} title={counts.all ? "Nothing here" : "No formats yet"} action={!counts.all ? <Button variant="primary" onClick={run} disabled={running}>Research now</Button> : undefined}>
          {counts.all ? "Try another filter." : "Run the research once, or turn on automatic research above."}
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((f) => <FormatCard key={f.id} f={f} onStatus={(x) => setFormatStatus(f.id, x)} onDelete={() => remove(f.id)} />)}
        </div>
      )}
      {pages > 1 && (
        <div className="mt-6 flex items-center justify-center gap-2 text-sm">
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </>
  );
}

export default function FormatLabPage() {
  return <NeedBrand>{(id) => <Lab brandId={id} />}</NeedBrand>;
}
