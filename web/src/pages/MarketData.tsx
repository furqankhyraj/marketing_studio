// Market data: every business the Finder read, lead or not, to look for the next offer (owner, 8 Dec 2026).
import { useState } from "react";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import { request } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import type { MarketView } from "../../../shared/company.ts";

const API = "/api/company/market";
const n = (x: number) => x.toLocaleString();
type Filter = { country?: string; trade?: string; platform?: string; has?: string; no?: string; lead?: string; olderThan?: string };

export function MarketData({ changed }: { changed: () => void }) {
  const { toast, fail } = useToast();
  const [f, setF] = useState<Filter>({});
  const q = new URLSearchParams(Object.entries(f).filter(([, x]) => x) as [string, string][]);
  const { data: v, reload } = useApi(() => request<MarketView>("GET", `${API}?${q}`), [String(q)]);
  const [leads, setLeads] = useState<string>();
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!v) return null;
  const set = (k: keyof Filter, x: string) => setF({ ...f, [k]: x || undefined, ...(k === "has" && x ? { no: undefined } : k === "no" && x ? { has: undefined } : {}) });
  const pick = (k: keyof Filter, label: string, options: [string, string][]) => (
    <Select className="sm:!w-auto" value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      {options.map(([x, t]) => <option key={x} value={x}>{t}</option>)}
    </Select>
  );
  const signal = f.has ? `has:${f.has}` : f.no ? `no:${f.no}` : "";
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast("success", await fn());
      await reload(true);
      changed();
    } catch (e) {
      fail(e, "That didn't work");
    }
    setBusy(false);
  };
  const shown = [f.country, f.trade, f.platform && (f.platform === "none" ? "no known platform" : `on ${f.platform}`), f.has && `with ${v.signals.find((s) => s.key === f.has)?.label}`, f.no && `without ${v.signals.find((s) => s.key === f.no)?.label}`, f.lead === "no" && "not leads yet", f.lead === "yes" && "already leads", f.olderThan && `last read over ${f.olderThan} days ago`].filter(Boolean).join(", ");
  return (
    <section>
      <h2 className="mt-8 font-serif text-lg font-semibold">Market data</h2>
      <p className="text-sm text-zinc-500">Studio keeps every business it reads, lead or not ({n(v.all)} so far). Use the list to find businesses for a new offer.</p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {pick("country", "Any country", v.countries.map((c) => [c.k, `${c.k} (${n(c.n)})`]))}
        {pick("trade", "Any kind of business", v.trades.map((t) => [t.k, `${t.k} (${n(t.n)})`]))}
        {pick("platform", "Any platform", v.platforms.map((p) => [p.k, `${p.k === "none" ? "None found" : p.k} (${n(p.n)})`]))}
        <Select className="sm:!w-auto" value={signal} onChange={(e) => { const [k, x] = e.target.value.split(":"); setF({ ...f, has: k === "has" ? x : undefined, no: k === "no" ? x : undefined }); }} aria-label="What their website has">
          <option value="">Anything on their website</option>
          <optgroup label="Doesn't have">{v.signals.map((s) => <option key={`no:${s.key}`} value={`no:${s.key}`}>No {s.label} ({n(s.no)})</option>)}</optgroup>
          <optgroup label="Has">{v.signals.map((s) => <option key={`has:${s.key}`} value={`has:${s.key}`}>{s.label[0].toUpperCase() + s.label.slice(1)} ({n(s.has)})</option>)}</optgroup>
        </Select>
        {pick("lead", "Any status", [["no", "Not leads yet"], ["yes", "Already leads"]])}
      </div>
      <Card className="mt-3 p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p><b className="text-xl tabular-nums">{n(v.total)}</b> {v.total === 1 ? "business" : "businesses"}{shown ? ` (${shown})` : ""}. {n(v.withEmail)} of them have an email on their own website and aren't leads yet.</p>
          <div className="flex gap-2">
            <Button variant="primary" disabled={!v.withEmail || busy} onClick={() => setLeads("")}>Add as leads</Button>
            <Button variant="ghost" disabled={!v.total || busy} onClick={() => setClear(true)}>Delete these</Button>
          </div>
        </div>
        {!!v.rows.length && (<>
          <div className="mt-3 flex justify-between text-xs text-zinc-500"><span>Business</span><span>Status</span></div>
          <ul className="mt-1 divide-y divide-zinc-100 dark:divide-zinc-800">
            {v.rows.map((r) => (
              <li key={r.key} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-1.5">
                <span className="min-w-0"><a href={r.website} target="_blank" rel="noreferrer" dir="auto" className="content-text font-medium underline decoration-zinc-300 underline-offset-2">{r.name}</a> <span className="text-zinc-500">{[r.trade, r.place, r.platform].filter(Boolean).join(" · ")}</span>{r.hiring && <> · <a href={r.hiring.url} target="_blank" rel="noreferrer" dir="auto" className="content-text text-teal-800 underline underline-offset-2 dark:text-teal-300">Hiring: {r.hiring.role}</a></>}</span>
                <span className="text-zinc-500">{r.leadId ? "Already a lead" : r.why ?? (r.email ? "Has an email: not added yet" : "")}</span>
              </li>
            ))}
          </ul>
        </>)}
        {v.total > v.rows.length && <p className="mt-2 text-zinc-500">The {n(v.rows.length)} read most recently are shown.</p>}
      </Card>
      {leads !== undefined && (
        <Modal open onClose={() => setLeads(undefined)} title="Add as leads" footer={<Button variant="primary" loading={busy} onClick={() => run(async () => { const r = await request<{ added: number }>("POST", `${API}/leads`, { filter: f, offer: leads }); setLeads(undefined); return `${n(r.added)} ${r.added === 1 ? "lead" : "leads"} added`; })}>Add {n(Math.min(v.withEmail, 500))} as {v.withEmail === 1 ? "a lead" : "leads"}</Button>}>
          <div className="space-y-4 text-sm">
            <p>{n(Math.min(v.withEmail, 500))} of these businesses go on your lead list{v.withEmail > 500 ? " (500 at a time)" : ""}. They get the same checks as any lead before anything is written. Nothing goes out unless writing and sending are on for their kind of business.</p>
            <Field label="The offer, in a few words" hint="Optional. If you leave this empty, Studio picks one from what each website shows when it writes"><Input value={leads} maxLength={200} onChange={(e) => setLeads(e.target.value)} aria-label="The offer" /></Field>
          </div>
        </Modal>
      )}
      {clear && <Clear f={f} total={v.total} shown={shown} close={() => setClear(false)} done={(msg) => run(async () => msg)} />}
    </section>
  );
}
/** The owner's own clear-out, with a count to confirm. Nothing about a business is deleted any other way. */
function Clear({ f, total, shown, close, done }: { f: Filter; total: number; shown: string; close: () => void; done: (msg: string) => void }) {
  const { fail } = useToast();
  const [older, setOlder] = useState(f.olderThan ?? "");
  const filter = { ...f, olderThan: older || undefined };
  const q = new URLSearchParams(Object.entries(filter).filter(([, x]) => x) as [string, string][]);
  const { data: v } = useApi(() => request<MarketView>("GET", `${API}?${q}`), [String(q)]);
  const [busy, setBusy] = useState(false);
  const count = v?.total ?? total;
  const go = async () => {
    setBusy(true);
    try {
      const r = await request<{ deleted: number }>("POST", `${API}/clear`, { filter, confirm: count });
      close();
      done(`${n(r.deleted)} ${r.deleted === 1 ? "business" : "businesses"} deleted`);
    } catch (e) {
      fail(e, "Couldn't delete them");
    }
    setBusy(false);
  };
  return (
    <Modal open onClose={close} title="Delete from Market data" footer={<Button variant="danger" loading={busy} disabled={!count} onClick={go}>Delete {n(count)}</Button>}>
      <div className="space-y-4 text-sm">
        <Field label="Only businesses last read more than this many days ago" hint="Leave it empty to delete every business in the filter"><Input type="number" min={1} value={older} onChange={(e) => setOlder(e.target.value)} aria-label="Days" /></Field>
        <p>This deletes {shown ? "" : "all "}{n(count)} {count === 1 ? "business" : "businesses"}{shown ? ` (${shown})` : " kept so far"}. It can't be undone. Leads already made from them stay on your lead list. The deletion is noted in the activity log.</p>
      </div>
    </Modal>
  );
}
