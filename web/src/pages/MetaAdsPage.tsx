// Meta Ads for the selected brand: setup checklist with direct Meta links, brand linking, performance,
// campaigns (pause / resume with a preview first) and an audience-size check before spending.
import { useState } from "react";
import { CheckCircle2, Circle, ExternalLink, HelpCircle, Megaphone, Pause, Play, RefreshCw, Search, Users, XCircle } from "lucide-react";
import { metaAdsApi, type AudienceEstimate, type InterestHit, type LocationHit } from "../lib/metaAdsApi";
import type { MetaAdsSetupStep, MetaCampaign, MetaWriteResult } from "../lib/types";
import { useApi } from "../lib/useApi";
import { useBrands } from "../state/brand";
import { useToast } from "../state/toast";
import { NeedBrand } from "../components/media";
import { Badge, Button, Card, Field, Input, Modal, PageHeader, SectionTitle, Select, Skeleton, Toggle } from "../components/ui";

const money = (n: number | undefined, cur: string) => (n === undefined ? "—" : `${cur} ${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`);
const people = (r: { lower: number | null; upper: number | null; available: boolean }) =>
  r.available ? `${(r.lower ?? 0).toLocaleString()} – ${(r.upper ?? 0).toLocaleString()}` : "No estimate";

function StepIcon({ s }: { s: MetaAdsSetupStep["status"] }) {
  if (s === "done") return <CheckCircle2 className="size-5 text-emerald-500" />;
  if (s === "blocked") return <XCircle className="size-5 text-rose-500" />;
  if (s === "unknown") return <HelpCircle className="size-5 text-zinc-400" />;
  return <Circle className="size-5 text-zinc-400" />;
}

// ---------------------------------------------------------------- setup + linking
function Setup({ brandId, onChanged }: { brandId: string; onChanged: () => void }) {
  const { fail, toast } = useToast();
  const guide = useApi(() => metaAdsApi.setup(brandId), [brandId]);
  const status = useApi(() => metaAdsApi.status(brandId), [brandId]);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const g = guide.data;
  const val = (k: string, fallback?: string) => form[k] ?? fallback ?? "";
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (form.businessId !== undefined || form.appId !== undefined) await metaAdsApi.saveAgency({ businessId: form.businessId, appId: form.appId });
      const body: Record<string, string | undefined> = {};
      for (const k of ["adAccountId", "pageId", "pixelId", "clientBusinessId", "token"]) if (form[k] !== undefined) body[k] = form[k].trim();
      if (Object.keys(body).length) {
        const r = await metaAdsApi.connect(brandId, body);
        if (r.error) toast("error", r.error);
        else toast("success", r.account ? `Linked to ${r.account.name}` : "Saved");
      } else toast("success", "Saved");
      setForm({});
      await Promise.all([guide.reload(true), status.reload(true)]);
      onChanged();
    } catch (err) {
      fail(err, "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card className="p-5 lg:col-span-3">
        <SectionTitle right={<Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} onClick={() => guide.reload()}>Check again</Button>}>Setup checklist</SectionTitle>
        {guide.loading ? <Skeleton className="h-64" /> : !g ? <p className="text-sm text-zinc-500">Couldn't load the checklist.</p> : (
          <ol className="mt-2 space-y-3">
            {g.steps.map((s, i) => (
              <li key={s.id} className={`flex gap-3 rounded-xl p-3 ${s.id === g.next ? "bg-violet-50 ring-1 ring-violet-200 dark:bg-violet-950/40 dark:ring-violet-900" : ""}`}>
                <StepIcon s={s.status} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    {i + 1}. {s.title}
                    {s.id === g.next && <Badge tone="violet">Next</Badge>}
                  </div>
                  <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">{s.detail}</p>
                  {s.link && (
                    <a href={s.link} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900">
                      {s.linkLabel ?? "Open in Meta"} <ExternalLink className="size-3.5" />
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <Card className="p-5 lg:col-span-2">
        <SectionTitle>Connection</SectionTitle>
        <form onSubmit={save} className="space-y-3">
          <p className="text-xs text-zinc-500">Your agency (saved once for all brands)</p>
          <Field label="Your business portfolio id"><Input value={val("businessId", g?.businessId)} onChange={set("businessId")} placeholder="business_id=… in Business Settings" /></Field>
          <Field label="Your Meta app id"><Input value={val("appId", g?.appId)} onChange={set("appId")} placeholder="developers.facebook.com/apps/<id>" /></Field>
          <p className="pt-2 text-xs text-zinc-500">This brand</p>
          <Field label="Client business portfolio id" hint="Only if this brand belongs to a client"><Input value={val("clientBusinessId", g?.clientBusinessId)} onChange={set("clientBusinessId")} /></Field>
          <Field label="Ad account id"><Input value={val("adAccountId", status.data?.adAccountId)} onChange={set("adAccountId")} placeholder="act_…" /></Field>
          <Field label="Facebook Page id"><Input value={val("pageId", status.data?.pageId)} onChange={set("pageId")} /></Field>
          <Field label="Pixel / dataset id" hint="Needed for sales campaigns"><Input value={val("pixelId")} onChange={set("pixelId")} /></Field>
          <Field label="Access token for this brand" hint={status.data?.tokenSource === "env" ? "Using the shared token from .env" : status.data?.tokenSource === "brand" ? "A brand token is saved (hidden)" : "Optional if .env has META_ACCESS_TOKEN"}>
            <Input type="password" autoComplete="off" value={val("token")} onChange={set("token")} placeholder="Stored on this computer only, never shown again" />
          </Field>
          <Button type="submit" variant="primary" loading={busy} disabled={!Object.keys(form).length}>Save and check</Button>
        </form>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- performance + campaigns
function Performance({ brandId }: { brandId: string }) {
  const [datePreset, setPreset] = useState("last_7d");
  const [level, setLevel] = useState("campaign");
  const perf = useApi(() => metaAdsApi.performance(brandId, { datePreset, level }), [brandId, datePreset, level]);
  const p = perf.data;
  const cur = p?.currency ?? "";
  const stats = p ? [
    ["Spend", money(p.totals.spend, cur)], ["Impressions", p.totals.impressions.toLocaleString()], ["CTR", `${p.totals.ctr}%`],
    ["CPC", money(p.totals.cpc, cur)], ["Add to cart", p.totals.addToCart], ["Purchases", p.totals.purchases], ["Value", money(p.totals.purchaseValue, cur)], ["ROAS", p.totals.roas],
  ] : [];
  return (
    <Card className="p-5">
      <SectionTitle right={
        <div className="flex gap-2">
          <Select value={datePreset} onChange={(e) => setPreset(e.target.value)}>
            {[["today", "Today"], ["yesterday", "Yesterday"], ["last_7d", "Last 7 days"], ["last_30d", "Last 30 days"], ["this_month", "This month"], ["last_month", "Last month"], ["maximum", "All time"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <Select value={level} onChange={(e) => setLevel(e.target.value)}>
            {[["account", "Account"], ["campaign", "Campaigns"], ["adset", "Ad sets"], ["ad", "Ads"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </div>
      }>Performance</SectionTitle>
      {perf.loading ? <Skeleton className="h-40" /> : perf.error ? <p className="text-sm text-rose-600">{(perf.error as Error).message}</p> : p && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {stats.map(([l, v]) => (
              <div key={l as string} className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-900">
                <div className="text-xs text-zinc-500">{l}</div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums">{v}</div>
              </div>
            ))}
          </div>
          {level !== "account" && (
            p.rows.length ? (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-zinc-500"><tr><th className="py-2">Name</th><th>Spend</th><th>CTR</th><th>CPC</th><th>ATC</th><th>Purch.</th><th>ROAS</th></tr></thead>
                  <tbody className="divide-y divide-zinc-100 tabular-nums dark:divide-zinc-800">
                    {p.rows.map((r) => (
                      <tr key={r.id}><td className="max-w-64 truncate py-2">{r.name}</td><td>{money(r.spend, cur)}</td><td>{r.ctr}%</td><td>{money(r.cpc, cur)}</td><td>{r.addToCart}</td><td>{r.purchases}</td><td>{r.roas}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="mt-4 text-sm text-zinc-500">No delivery in this period.</p>
          )}
        </>
      )}
    </Card>
  );
}

function Campaigns({ brandId }: { brandId: string }) {
  const { fail, toast } = useToast();
  const camps = useApi(() => metaAdsApi.campaigns(brandId), [brandId]);
  const [pending, setPending] = useState<{ c: MetaCampaign; preview: MetaWriteResult } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const body = (c: MetaCampaign) => ({ objectType: "campaign", id: c.id, status: c.status === "ACTIVE" ? "PAUSED" : "ACTIVE" });

  const ask = async (c: MetaCampaign) => {
    setBusy(c.id);
    try { setPending({ c, preview: await metaAdsApi.write(brandId, "set_status", body(c)) }); } catch (e) { fail(e, "Couldn't preview"); } finally { setBusy(null); }
  };
  const apply = async () => {
    if (!pending) return;
    setBusy("apply");
    try {
      await metaAdsApi.write(brandId, "set_status", { ...body(pending.c), confirm: true, changeId: pending.preview.changeId });
      toast("success", pending.preview.summary);
      setPending(null);
      camps.reload(true);
    } catch (e) { fail(e, "Not applied"); } finally { setBusy(null); }
  };

  return (
    <Card className="p-5">
      <SectionTitle>Campaigns</SectionTitle>
      {camps.loading ? <Skeleton className="h-24" /> : camps.error ? <p className="text-sm text-rose-600">{(camps.error as Error).message}</p> : !camps.data?.length ? (
        <p className="text-sm text-zinc-500">No campaigns yet. Ask Claude to plan one: every campaign is created paused and previewed first.</p>
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {camps.data.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{c.name}</div>
                <div className="text-xs text-zinc-500">{c.objective ?? "—"} · {c.id}</div>
              </div>
              <Badge tone={c.effectiveStatus === "ACTIVE" ? "green" : "gray"}>{c.effectiveStatus}</Badge>
              <Button size="sm" variant="secondary" loading={busy === c.id} icon={c.status === "ACTIVE" ? <Pause className="size-4" /> : <Play className="size-4" />} onClick={() => ask(c)}>
                {c.status === "ACTIVE" ? "Pause" : "Resume"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Modal open={!!pending} onClose={() => setPending(null)} title="Check this change"
        footer={<><Button onClick={() => setPending(null)}>Cancel</Button><Button variant="primary" loading={busy === "apply"} onClick={apply}>Yes, apply</Button></>}>
        {pending && (
          <div className="space-y-3 text-sm">
            <p className="font-medium">{pending.preview.summary}</p>
            {pending.preview.warnings.map((w) => <p key={w} className="rounded-lg bg-amber-50 p-2 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">{w}</p>)}
            <p className="text-xs text-zinc-500">Nothing has been sent to Meta yet.</p>
          </div>
        )}
      </Modal>
    </Card>
  );
}

// ---------------------------------------------------------------- audience size check
function AudienceCheck({ brandId }: { brandId: string }) {
  const { fail } = useToast();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<LocationHit[]>([]);
  const [cities, setCities] = useState<{ key: string; name: string; radiusKm: number }[]>([]);
  const [iq, setIq] = useState("");
  const [ihits, setIhits] = useState<InterestHit[]>([]);
  const [interests, setInterests] = useState<{ id: string; name: string }[]>([]);
  const [ageMin, setAgeMin] = useState(18);
  const [ageMax, setAgeMax] = useState(65);
  const [gender, setGender] = useState("all");
  const [adv, setAdv] = useState(false);
  const [breakdown, setBreakdown] = useState("age");
  const [res, setRes] = useState<AudienceEstimate | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const search = async (kind: "locations" | "interests") => {
    setBusy(kind);
    try {
      if (kind === "locations") setHits(await metaAdsApi.lookup<LocationHit>(brandId, "locations", q));
      else setIhits(await metaAdsApi.lookup<InterestHit>(brandId, "interests", iq));
    } catch (e) { fail(e, "Search failed"); } finally { setBusy(null); }
  };
  const run = async () => {
    setBusy("run");
    try {
      setRes(await metaAdsApi.estimate(brandId, {
        cities: cities.map((c) => ({ key: c.key, name: c.name, radiusKm: c.radiusKm })), ageMin, ageMax,
        genders: gender === "all" ? undefined : [gender], interests: interests.length ? interests : undefined, advantageAudience: adv, breakdown,
      }));
    } catch (e) { fail(e, "Estimate failed"); } finally { setBusy(null); }
  };

  return (
    <Card className="p-5">
      <SectionTitle>Audience size check</SectionTitle>
      <p className="-mt-1 mb-4 text-sm text-zinc-500">Meta's estimate of how many people match, before any money is spent. Nothing is created.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <Field label="Cities">
            <div className="flex gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Karachi" /><Button icon={<Search className="size-4" />} loading={busy === "locations"} disabled={q.trim().length < 2} onClick={() => search("locations")}>Find</Button></div>
          </Field>
          {hits.length > 0 && <div className="flex flex-wrap gap-2">{hits.filter((h) => h.type === "city").map((h) => (
            <button key={h.key} className="rounded-full border px-3 py-1 text-xs hover:border-violet-400" onClick={() => { setCities((c) => c.some((x) => x.key === h.key) ? c : [...c, { key: h.key, name: h.name, radiusKm: 25 }]); setHits([]); }}>+ {h.name}{h.region ? `, ${h.region}` : ""}</button>
          ))}</div>}
          {cities.map((c) => (
            <div key={c.key} className="flex items-center gap-2 text-sm">
              <span className="flex-1 font-medium">{c.name}</span>
              <span className="text-zinc-500">radius km</span>
              <Input className="w-20" type="number" min={1} max={80} value={c.radiusKm} onChange={(e) => setCities((all) => all.map((x) => x.key === c.key ? { ...x, radiusKm: Number(e.target.value) } : x))} />
              <Button size="sm" variant="ghost" onClick={() => setCities((all) => all.filter((x) => x.key !== c.key))}>Remove</Button>
            </div>
          ))}
          <Field label="Interests (optional)">
            <div className="flex gap-2"><Input value={iq} onChange={(e) => setIq(e.target.value)} placeholder="streetwear, anime…" /><Button icon={<Search className="size-4" />} loading={busy === "interests"} disabled={iq.trim().length < 2} onClick={() => search("interests")}>Find</Button></div>
          </Field>
          {ihits.length > 0 && <div className="flex flex-wrap gap-2">{ihits.map((h) => (
            <button key={h.id} className="rounded-full border px-3 py-1 text-xs hover:border-violet-400" onClick={() => { setInterests((i) => i.some((x) => x.id === h.id) ? i : [...i, { id: h.id, name: h.name }]); setIhits([]); }}>+ {h.name}{h.audienceLow ? ` · ${(h.audienceLow / 1e6).toFixed(1)}M+` : ""}</button>
          ))}</div>}
          {interests.length > 0 && <div className="flex flex-wrap gap-2">{interests.map((i) => <Badge key={i.id} tone="violet">{i.name} <button className="ml-1" onClick={() => setInterests((all) => all.filter((x) => x.id !== i.id))}>×</button></Badge>)}</div>}
        </div>
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <Field label="Age from"><Input type="number" min={13} max={65} value={ageMin} onChange={(e) => setAgeMin(Number(e.target.value))} /></Field>
            <Field label="to"><Input type="number" min={13} max={65} value={ageMax} onChange={(e) => setAgeMax(Number(e.target.value))} /></Field>
            <Field label="Gender"><Select value={gender} onChange={(e) => setGender(e.target.value)}><option value="all">All</option><option value="men">Men</option><option value="women">Women</option></Select></Field>
          </div>
          <Toggle checked={adv} onChange={setAdv} label="Advantage+ audience (Meta may go beyond these limits)" />
          <Field label="Split the estimate by"><Select value={breakdown} onChange={(e) => setBreakdown(e.target.value)}><option value="none">Nothing</option><option value="age">Age</option><option value="gender">Gender</option><option value="city">City</option></Select></Field>
          <Button variant="primary" icon={<Users className="size-4" />} loading={busy === "run"} disabled={!cities.length} onClick={run}>Estimate audience</Button>
          {res && (
            <div className="rounded-xl bg-zinc-50 p-4 dark:bg-zinc-900">
              <div className="text-xs text-zinc-500">People who match (active in the past month)</div>
              <div className="text-2xl font-bold tabular-nums">{people(res.total)}</div>
              {res.breakdown && (
                <ul className="mt-3 space-y-2">
                  {res.breakdown.slices.map((s) => (
                    <li key={s.label} className="text-sm">
                      <div className="flex justify-between"><span>{s.label}</span><span className="tabular-nums text-zinc-500">{people(s)}{s.sharePct !== null ? ` · ~${s.sharePct}%` : ""}</span></div>
                      {s.sharePct !== null && <div className="mt-1 h-2 rounded-full bg-zinc-200 dark:bg-zinc-800"><div className="h-2 rounded-full bg-violet-500" style={{ width: `${s.sharePct}%` }} /></div>}
                    </li>
                  ))}
                </ul>
              )}
              {res.notes.map((n) => <p key={n} className="mt-2 text-xs text-zinc-500">{n}</p>)}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

function MetaAdsInner({ brandId }: { brandId: string }) {
  const { brand } = useBrands();
  const setup = useApi(() => metaAdsApi.setup(brandId), [brandId]);
  const ready = !!setup.data?.readyToRead;
  return (
    <div className="space-y-6">
      <PageHeader icon={<Megaphone className="size-5" />} title="Meta Ads"
        subtitle={`${brand?.name ?? "This brand"}'s Facebook and Instagram ads. Every change is previewed first, and everything new is created paused.`}
        actions={setup.data && <Badge tone={ready ? "green" : "amber"}>{ready ? (setup.data.readyToLaunch ? "Ready to launch" : "Connected (read-only)") : "Setup needed"}</Badge>} />
      <Setup brandId={brandId} onChanged={() => setup.reload(true)} />
      {ready ? (
        <>
          <Performance brandId={brandId} />
          <Campaigns brandId={brandId} />
          <AudienceCheck brandId={brandId} />
        </>
      ) : (
        <Card className="p-5 text-sm text-zinc-500">Performance, campaigns and the audience check appear here once the checklist's token and ad account steps are done.</Card>
      )}
    </div>
  );
}

export default function MetaAdsPage() {
  return <NeedBrand>{(id) => <MetaAdsInner key={id} brandId={id} />}</NeedBrand>;
}
