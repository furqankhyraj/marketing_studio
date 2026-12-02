import { useEffect, useState } from "react";
import { CheckCircle2, Gift, Plus, Trash2 } from "lucide-react";
import { request } from "../lib/api";
import { relTime } from "../lib/format";
import type { OfferLog, OfferSettings, OfferTemplate } from "../lib/types";
import { useToast } from "../state/toast";
import { Badge, Button, Card, Field, Input, Textarea, Toggle } from "./ui";

type View = {
  settings: Required<Pick<OfferSettings, "enabled" | "mode" | "templates" | "comments" | "dms" | "codes" | "maxPerHour" | "maxPerDay" | "cooldownDays">> & OfferSettings & { approved: boolean };
  stats: { channel: string; templateId: string; sent: number; drafted: number; orders: number; revenue: number }[];
  shopifyCodes: boolean;
  llm: boolean;
};
type Setup = { callbackUrl: string; verifyToken: string; appSecretSaved: boolean };
const blank = (): Partial<OfferTemplate> & { uniqueOn?: boolean } => ({ name: "", offerText: "", terms: "", link: "", staticCode: "", appliesTo: [], active: true });
const CHANNEL: Record<string, string> = { comment_dm: "Comment → DM", dm: "DM", story_reply: "Story reply", story_mention: "Story mention", ad: "Ad" };

/** Automations page: owner-approved offers sent to people who comment / DM, with tracking and the offer log. */
export function OffersCard({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const [v, setV] = useState<View | null>(null);
  const [log, setLog] = useState<OfferLog[]>([]);
  const [draft, setDraft] = useState<(Partial<OfferTemplate> & { uniqueOn?: boolean })[] | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/api/brands/${brandId}/offers`;
  const load = async () => {
    const [a, l] = await Promise.all([request<View>("GET", base), request<OfferLog[]>("GET", `${base}/log?limit=50`)]);
    setV(a); setLog(l);
  };
  useEffect(() => { load().catch(() => setV(null)); }, [brandId]);
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); await load(); if (ok) toast("success", ok); } catch (e) { fail(e); } finally { setBusy(null); }
  };
  const patch = (body: Record<string, unknown>, ok?: string) => act("p", () => request("PATCH", base, body), ok);
  if (!v) return null;
  const s = v.settings;
  const names = new Map(s.templates.map((t) => [t.id, t.name]));
  const editing = draft ?? null;
  const saveTemplates = () => {
    const templates = editing!.map((t) => ({ ...t, appliesTo: typeof (t as any).appliesToText === "string" ? (t as any).appliesToText.split(",").map((x: string) => x.trim()).filter(Boolean) : t.appliesTo, unique: t.uniqueOn ? t.unique : undefined, link: t.link || undefined, staticCode: t.staticCode || undefined, terms: t.terms || undefined }));
    return act("save", async () => { await request("PATCH", base, { templates }); setDraft(null); }, "Saved: approve the offers to use them");
  };
  const set = (i: number, patchT: Partial<OfferTemplate> & Record<string, unknown>) => setDraft(editing!.map((t, j) => (j === i ? { ...t, ...patchT } : t)));

  return (
    <Card className="mb-6 p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold"><Gift className="size-4" />Personalised offers {s.enabled && <Badge tone={s.mode === "live" ? "green" : "amber"}>{s.mode === "live" ? "Live" : "Shadow (drafts only)"}</Badge>}</div>
        <Toggle checked={s.enabled} disabled={busy !== null} label="Offers" onChange={(on) => patch({ enabled: on }, on ? "On in shadow mode: drafts only" : "Off")} />
      </div>
      <p className="text-xs text-zinc-500">People who comment get one private reply with an offer you approved, personalised to the post and what they wrote. People who DM, reply to a story or mention you in a story can get one too, inside Instagram's messaging window. Likers and savers can't be messaged (Instagram doesn't say who they are): reach them with a retargeting ad from the Meta Ads page. Every link is tracked, so orders can be traced to the offer.</p>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        {s.enabled && s.mode === "shadow" && <Button size="sm" variant="primary" disabled={busy !== null || !s.approved} onClick={() => {
          const early = !s.shadowSince || Date.now() - Date.parse(s.shadowSince) < 24 * 3600_000;
          if (confirm(`Go live? Studio will DM approved offers automatically (max ${s.maxPerHour}/hour, ${s.maxPerDay}/day).${early ? "\n\nShadow mode hasn't run for a day yet. Skip the rest of the shadow day?" : ""}`)) void patch({ mode: "live", skipShadowDay: early }, "Live");
        }}>Go live</Button>}
        {s.enabled && s.mode === "live" && <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => patch({ mode: "shadow" }, "Back to shadow")}>Back to shadow</Button>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-violet-600" checked={s.comments} onChange={(e) => patch({ comments: e.target.checked })} />Commenters</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-violet-600" checked={s.dms} onChange={(e) => patch({ dms: e.target.checked })} />DMs and stories</label>
        <label className={`flex items-center gap-2 text-sm ${v.shopifyCodes ? "" : "opacity-50"}`} title={v.shopifyCodes ? "" : "Connect Shopify with write_discounts first"}><input type="checkbox" className="size-4 accent-violet-600" disabled={!v.shopifyCodes} checked={s.codes} onChange={(e) => (!e.target.checked || confirm("Create real single-use Shopify discount codes when offers with a unique code are sent? (needs approval of the offers again)")) && patch({ codes: e.target.checked })} />Single-use Shopify codes</label>
        <Field label="Per hour"><Input type="number" className="w-20" defaultValue={s.maxPerHour} onBlur={(e) => Number(e.target.value) !== s.maxPerHour && patch({ maxPerHour: Number(e.target.value) })} /></Field>
        <Field label="Per day"><Input type="number" className="w-20" defaultValue={s.maxPerDay} onBlur={(e) => Number(e.target.value) !== s.maxPerDay && patch({ maxPerDay: Number(e.target.value) })} /></Field>
        <Field label="Same person again after (days)"><Input type="number" className="w-20" defaultValue={s.cooldownDays} onBlur={(e) => Number(e.target.value) !== s.cooldownDays && patch({ cooldownDays: Number(e.target.value) })} /></Field>
      </div>
      {!v.llm && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Claude isn't connected: add a Claude token or API key in Settings.</p>}

      <div className="mt-4 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Offers</span>
          {s.approved ? <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="size-3.5" />Approved {s.approval ? relTime(s.approval.at) : ""}</span> : s.templates.length > 0 && <Badge tone="amber">Needs your approval</Badge>}
          <div className="ml-auto flex gap-2">
            {!editing && <Button size="sm" variant="ghost" onClick={() => setDraft(s.templates.length ? s.templates.map((t) => ({ ...t, uniqueOn: !!t.unique, appliesToText: (t.appliesTo ?? []).join(", ") }) as any) : [blank()])}>Edit offers</Button>}
            {!editing && !s.approved && s.templates.length > 0 && <Button size="sm" variant="primary" icon={<CheckCircle2 className="size-4" />} disabled={busy !== null} onClick={() => confirm("Approve these offers? Claude may only offer exactly these, and Studio will send them automatically once you go live.") && act("ap", () => request("POST", `${base}/approve`, {}), "Offers approved")}>Approve</Button>}
          </div>
        </div>
        {!editing ? (
          s.templates.length ? (
            <ul className="space-y-2 text-xs">
              {s.templates.map((t) => (
                <li key={t.id} className="rounded-md border border-zinc-200 p-2 dark:border-zinc-800">
                  <div className="mb-1 flex items-center gap-2"><span className="font-medium">{t.name}</span>{!t.active && <Badge>off</Badge>}{t.unique && <Badge tone="violet">single-use code</Badge>}{t.staticCode && <Badge>code {t.staticCode}</Badge>}</div>
                  <div className="text-zinc-700 dark:text-zinc-300">{t.offerText}</div>
                  {t.terms && <div className="text-zinc-500">Terms: {t.terms}</div>}
                  {(t.appliesTo?.length ?? 0) > 0 && <div className="text-zinc-500">Only on posts about: {t.appliesTo!.join(", ")}</div>}
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-zinc-500">No offers yet. Add the deals you're running, exactly as customers may be told them.</p>
        ) : (
          <div className="space-y-3">
            {editing.map((t, i) => (
              <div key={i} className="space-y-2 rounded-md border border-violet-200 p-3 dark:border-violet-900">
                <div className="flex gap-2"><Input value={t.name ?? ""} onChange={(e) => set(i, { name: e.target.value })} placeholder="Name (e.g. 12.12 Buy 2 = 50% off)" /><button aria-label="Remove" onClick={() => setDraft(editing.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button></div>
                <Textarea value={t.offerText ?? ""} onChange={(e) => set(i, { offerText: e.target.value })} placeholder="The offer exactly as customers may be told it" />
                <Input value={t.terms ?? ""} onChange={(e) => set(i, { terms: e.target.value })} placeholder="Terms (optional): valid till, conditions" />
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input value={t.link ?? ""} onChange={(e) => set(i, { link: e.target.value })} placeholder="Link (optional, https)" />
                  <Input value={t.staticCode ?? ""} onChange={(e) => set(i, { staticCode: e.target.value })} placeholder="Existing Shopify code (optional)" />
                  <Input value={(t as any).appliesToText ?? (t.appliesTo ?? []).join(", ")} onChange={(e) => set(i, { appliesToText: e.target.value })} placeholder="Only posts about… (comma-separated)" />
                </div>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="size-3.5 accent-violet-600" checked={!!t.uniqueOn} onChange={(e) => set(i, { uniqueOn: e.target.checked, unique: t.unique ?? { expiresDays: 7 } })} />Give each person a single-use Shopify code</label>
                {t.uniqueOn && (
                  <div className="grid gap-2 sm:grid-cols-5">
                    <Input type="number" value={t.unique?.percentage ?? ""} onChange={(e) => set(i, { unique: { ...t.unique!, percentage: e.target.value ? Number(e.target.value) : undefined, amount: undefined } })} placeholder="% off" />
                    <Input type="number" value={t.unique?.amount ?? ""} onChange={(e) => set(i, { unique: { ...t.unique!, amount: e.target.value ? Number(e.target.value) : undefined, percentage: undefined } })} placeholder="or amount off" />
                    <Input type="number" value={t.unique?.minQuantity ?? ""} onChange={(e) => set(i, { unique: { ...t.unique!, minQuantity: e.target.value ? Number(e.target.value) : undefined } })} placeholder="Min items" />
                    <Input type="number" value={t.unique?.expiresDays ?? 7} onChange={(e) => set(i, { unique: { ...t.unique!, expiresDays: Number(e.target.value) || 7 } })} placeholder="Valid days" />
                    <Input value={t.unique?.prefix ?? ""} onChange={(e) => set(i, { unique: { ...t.unique!, prefix: e.target.value } })} placeholder="Prefix (HL)" />
                  </div>
                )}
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="size-3.5 accent-violet-600" checked={t.active !== false} onChange={(e) => set(i, { active: e.target.checked })} />Active</label>
              </div>
            ))}
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setDraft([...editing, blank()])}>Add an offer</Button>
              <Button size="sm" variant="primary" loading={busy === "save"} disabled={busy !== null} onClick={saveTemplates}>Save</Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </div>

      {s.dms && (
        <div className="mt-4 rounded-lg border border-zinc-200 p-3 text-xs dark:border-zinc-800">
          <div className="mb-1 text-sm font-medium">DM setup (one time)</div>
          {!setup ? <Button size="sm" variant="ghost" onClick={() => request<Setup>("GET", "/api/meta/webhook/setup").then(setSetup).catch(fail)}>Show the webhook details</Button> : (
            <ol className="list-decimal space-y-1 pl-4 text-zinc-600 dark:text-zinc-300">
              <li>Meta app dashboard → your app → Webhooks (Instagram) → Callback URL <code>{setup.callbackUrl}</code>, Verify token <code>{setup.verifyToken}</code> → Verify and save; subscribe the <b>messages</b> field.</li>
              <li>{setup.appSecretSaved ? "The app secret is saved in Studio Settings ✓" : "Save the app's secret in Studio Settings (it checks Meta's signature)."}</li>
              <li><Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => act("sub", () => request("POST", `/api/brands/${brandId}/meta/subscribe`, {}), "Instagram account subscribed")}>Subscribe this brand's Instagram account</Button></li>
              <li>The app must be Live, with Advanced Access to instagram_manage_messages.</li>
            </ol>
          )}
        </div>
      )}

      <div className="mt-4">
        <div className="mb-2 text-sm font-medium">Results</div>
        {!v.stats.length ? <p className="text-xs text-zinc-500">Nothing yet.</p> : (
          <table className="w-full text-xs"><thead><tr className="text-left text-zinc-500"><th>Channel</th><th>Offer</th><th>Sent</th><th>Drafts</th><th>Orders</th><th>Revenue</th></tr></thead>
            <tbody>{v.stats.map((r) => <tr key={`${r.channel}${r.templateId}`}><td>{CHANNEL[r.channel] ?? r.channel}</td><td>{names.get(r.templateId) ?? r.templateId}</td><td>{r.sent}</td><td>{r.drafted}</td><td>{r.orders}</td><td>{r.revenue ? r.revenue.toLocaleString() : ""}</td></tr>)}</tbody>
          </table>
        )}
        <div className="mb-2 mt-4 text-sm font-medium">Offer log</div>
        {!log.length ? <p className="text-xs text-zinc-500">Nothing yet.</p> : (
          <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {log.map((o) => (
              <li key={o.id} className="rounded-md border border-zinc-200 p-2 text-xs dark:border-zinc-800">
                <div className="mb-1 flex items-center gap-2 text-zinc-500">{CHANNEL[o.channel]} · {o.channel === "comment_dm" ? `@${o.recipient}` : "Instagram user"} · {relTime(o.at)}
                  <Badge tone={o.status === "sent" ? "green" : o.status === "drafted" ? "violet" : o.status === "failed" ? "red" : "gray"}>{o.status === "drafted" ? "draft" : o.status}</Badge>
                  {o.attributed && <Badge tone="green">order {o.attributed.orderName}</Badge>}
                </div>
                {o.inbound && <div className="text-zinc-800 dark:text-zinc-200">“{o.inbound}”</div>}
                {o.message && <div className="mt-1">→ {o.message}</div>}
                {o.code && <div className="text-zinc-500">Code: {o.code}</div>}
                {o.reason && <div className="text-zinc-500">{o.reason}</div>}
                {o.templateId && <div className="text-zinc-400">Offer: {names.get(o.templateId) ?? o.templateId}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
