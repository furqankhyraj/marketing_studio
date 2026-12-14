// Settings → Offers & angles: what Studio sells in outreach emails and the problems those emails talk about.
// The owner edits them here instead of in code. Which website gap points to which offer stays in code.
import { useEffect, useState } from "react";
import { Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { request } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { Button, Card, Field, Input, Select, Skeleton, Textarea, Toggle } from "./ui";

type Offer = { service: string; offer: string; does: string; about: string; result?: string; on: boolean; changed: boolean };
type Angle = { id: string; industry: string; services: string[]; idea: string };
type View = { offers: Offer[]; angles: Angle[]; industries: string[]; fixedAngles: string[] };

const KIND: Record<string, string> = { any: "Any business", webagency: "Web or IT agency", ecommerce: "Online store" };
const kind = (k: string) => KIND[k] ?? k[0].toUpperCase() + k.slice(1);

export function OffersSettings() {
  const { toast, fail } = useToast();
  const q = useApi(() => request<View>("GET", "/api/catalog"), []);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [angles, setAngles] = useState<Angle[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    if (!q.data) return;
    setOffers(q.data.offers);
    setAngles(q.data.angles);
  }, [q.data]);
  if (!q.data) return q.error ? <p className="text-sm text-zinc-500">Couldn't load offers: {(q.error as Error).message}</p> : <Skeleton className="h-64" />;
  const v = q.data;
  const name = (s: string) => offers.find((o) => o.service === s)?.offer ?? s;

  const run = async (what: string, method: "PUT" | "POST", path: string, body: unknown, ok: string) => {
    setBusy(what);
    try {
      q.setData(await request<View>(method, path, body));
      toast("success", ok);
    } catch (e) {
      fail(e, "Couldn't save");
    } finally {
      setBusy("");
    }
  };
  const editOffer = (i: number, patch: Partial<Offer>) => setOffers((l) => l.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const editAngle = (i: number, patch: Partial<Angle>) => setAngles((l) => l.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const shown = angles.map((a, i) => [a, i] as const).filter(([a]) => !filter || a.services.includes(filter));

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Offers</h2>
            <p className="text-sm text-zinc-500">What outreach emails offer. Switch one off and Studio never pitches it; leads that only fit it wait for you.</p>
          </div>
          <div className="flex gap-2">
            <Button icon={<RotateCcw className="size-4" />} disabled={!!busy} loading={busy === "ro"} onClick={() => run("ro", "POST", "/api/catalog/offers/reset", {}, "Offers reset to defaults")}>Reset to defaults</Button>
            <Button variant="primary" icon={<Save className="size-4" />} disabled={!!busy} loading={busy === "o"} onClick={() => run("o", "PUT", "/api/catalog/offers", { offers }, "Offers saved")}>Save offers</Button>
          </div>
        </div>
        <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {offers.map((o, i) => (
            <div key={o.service} className="grid gap-3 p-4 sm:grid-cols-[1fr_2fr_auto]">
              <Field label="Name"><Input value={o.offer} onChange={(e) => editOffer(i, { offer: e.target.value })} /></Field>
              <Field label="What it does" hint={`In an email: "${o.about}"`}><Textarea rows={2} value={o.does} onChange={(e) => editOffer(i, { does: e.target.value })} /></Field>
              <div className="flex items-center gap-2 pt-7 text-sm"><Toggle checked={o.on} onChange={(on) => editOffer(i, { on })} label={`Offer ${o.offer}`} />{o.on ? "On" : "Off"}</div>
              <Field label="How an email names it" className="sm:col-span-2"><Input value={o.about} onChange={(e) => editOffer(i, { about: e.target.value })} /></Field>
              <Field label="One real result (optional)" hint="Said only after a lead replies, e.g. a client's outcome you can stand behind. Studio never makes one up: empty means no result is mentioned." className="sm:col-span-2"><Input value={o.result ?? ""} maxLength={200} onChange={(e) => editOffer(i, { result: e.target.value })} /></Field>
            </div>
          ))}
        </Card>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Email angles</h2>
            <p className="text-sm text-zinc-500">The problem an email talks about, per kind of business and offer. Keep them general: never a claim about the business itself.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Select className="!w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show angles for">
              <option value="">All offers ({angles.length})</option>
              {offers.map((o) => <option key={o.service} value={o.service}>{o.offer}</option>)}
            </Select>
            <Button icon={<Plus className="size-4" />} onClick={() => setAngles((l) => [{ id: `angle-${l.length + 1}`, industry: "any", services: filter ? [filter] : [], idea: "" }, ...l])}>Add angle</Button>
            <Button icon={<RotateCcw className="size-4" />} disabled={!!busy} loading={busy === "ra"} onClick={() => run("ra", "POST", "/api/catalog/angles/reset", {}, "Angles reset to defaults")}>Reset</Button>
            <Button variant="primary" icon={<Save className="size-4" />} disabled={!!busy} loading={busy === "a"} onClick={() => run("a", "PUT", "/api/catalog/angles", { angles }, "Angles saved")}>Save angles</Button>
          </div>
        </div>
        <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {shown.map(([a, i]) => (
            <div key={i} className="grid gap-3 p-4 sm:grid-cols-[10rem_12rem_1fr_auto]">
              <Field label="Id"><Input value={a.id} disabled={v.fixedAngles.includes(a.id)} onChange={(e) => editAngle(i, { id: e.target.value })} /></Field>
              <Field label="Kind of business">
                <Select value={a.industry} onChange={(e) => editAngle(i, { industry: e.target.value })}>{v.industries.map((k) => <option key={k} value={k}>{kind(k)}</option>)}</Select>
              </Field>
              <Field label="The problem"><Input value={a.idea} onChange={(e) => editAngle(i, { idea: e.target.value })} /></Field>
              <div className="pt-7">
                <Button variant="ghost" aria-label="Remove angle" disabled={v.fixedAngles.includes(a.id)} onClick={() => setAngles((l) => l.filter((_, j) => j !== i))} icon={<Trash2 className="size-4" />} />
              </div>
              <div className="flex flex-wrap gap-1.5 sm:col-span-4">
                {offers.map((o) => {
                  const on = a.services.includes(o.service);
                  return (
                    <button key={o.service} type="button" onClick={() => editAngle(i, { services: on ? a.services.filter((s) => s !== o.service) : [...a.services, o.service] })} className={`rounded-full border px-2.5 py-0.5 text-xs ${on ? "border-violet-600 bg-violet-600 text-white" : "border-zinc-200 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"}`}>
                      {name(o.service)}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {!shown.length && <p className="p-4 text-sm text-zinc-500">No angles for this offer yet.</p>}
        </Card>
      </section>
    </div>
  );
}
