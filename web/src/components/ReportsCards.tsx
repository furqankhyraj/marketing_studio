import { useEffect, useState } from "react";
import { BarChart3, ExternalLink, Mail, Play } from "lucide-react";
import { request } from "../lib/api";
import { relTime } from "../lib/format";
import { useToast } from "../state/toast";
import { Badge, Button, Card, Field, Input, Textarea, Toggle } from "./ui";

type TrendPost = { source: string; permalink?: string; likes: number; comments: number; format: string; captionStart: string };
type TrendReport = {
  id: string; createdAt: string; top10: TrendPost[]; next: string[]; notes: string[];
  hashtags: { tag: string; error?: string }[]; accounts: { username: string; error?: string }[];
  own: { instagram: { totals: Record<string, number>; followers?: number; error?: string }; facebook?: { totals: Record<string, number>; followers?: number; error?: string } };
};
type Trends = { settings: { enabled: boolean; hashtags: string[]; accounts: string[]; weekday: string; time: string; timezone?: string; lastRunAt?: string }; latest: TrendReport | null };
const list = (s: string) => s.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);

/** Autopilot page: the weekly trend report (settings + latest report). */
export function TrendsCard({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const [t, setT] = useState<Trends | null>(null);
  const [tags, setTags] = useState("");
  const [accounts, setAccounts] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/api/brands/${brandId}/trends`;
  const load = () => request<Trends>("GET", base).then((x) => { setT(x); setTags(x.settings.hashtags.join(", ")); setAccounts(x.settings.accounts.join(", ")); }).catch(() => setT(null));
  useEffect(() => { void load(); }, [brandId]);
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); await load(); if (ok) toast("success", ok); } catch (e) { fail(e); } finally { setBusy(null); }
  };
  if (!t) return null;
  const r = t.latest;
  const ig = r?.own.instagram;
  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold"><BarChart3 className="size-4" />Weekly trend report</div>
        <Toggle checked={t.settings.enabled} disabled={busy !== null} label="Weekly trend report" onChange={(v) => act("on", () => request("PATCH", base, { enabled: v }))} />
      </div>
      <p className="text-xs text-zinc-500">Every {t.settings.weekday} at {t.settings.time} ({t.settings.timezone}): top hashtag posts, the accounts you list, and your own week on Instagram and the Facebook Page. "What to make next" comes only from these numbers.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Hashtags (max 30)"><Textarea value={tags} onChange={(e) => setTags(e.target.value)} className="min-h-16" placeholder="hadith, rajab" /></Field>
        <Field label="Public accounts to compare"><Textarea value={accounts} onChange={(e) => setAccounts(e.target.value)} className="min-h-16" placeholder="only accounts you choose" /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => act("save", () => request("PATCH", base, { hashtags: list(tags), accounts: list(accounts) }), "Saved")}>Save</Button>
        <Button size="sm" variant="ghost" icon={<Play className="size-4" />} loading={busy === "run"} onClick={() => act("run", () => request("POST", `${base}/run`, {}), "Report ready")}>Run now</Button>
      </div>
      {r && (
        <div className="space-y-3 border-t border-zinc-200 pt-4 text-sm dark:border-zinc-800">
          <div className="text-xs text-zinc-500">Latest: {relTime(r.createdAt)}</div>
          {ig && <div>Instagram: {ig.followers ?? "?"} followers · {Object.entries(ig.totals).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(" · ") || ig.error}</div>}
          {r.own.facebook && <div>Facebook Page: {r.own.facebook.followers ?? "?"} followers · {Object.entries(r.own.facebook.totals).map(([k, v]) => `${k.replace(/^page_/, "").replace(/_/g, " ")} ${v}`).join(" · ") || r.own.facebook.error}</div>}
          {r.next.length > 0 && <ul className="list-disc pl-5">{r.next.map((x) => <li key={x}>{x}</li>)}</ul>}
          {r.top10.length > 0 && (
            <ol className="space-y-1">
              {r.top10.map((p, i) => (
                <li key={`${p.permalink}-${i}`} className="flex items-center gap-2">
                  <span className="w-5 text-zinc-400">{i + 1}.</span>
                  <span className="tabular-nums">{p.likes}♥ {p.comments}💬</span>
                  <Badge>{p.format}</Badge>
                  <span className="flex-1 truncate text-zinc-600 dark:text-zinc-400">{p.captionStart || p.source}</span>
                  {p.permalink && <a href={p.permalink} target="_blank" rel="noreferrer" aria-label="Open on Instagram"><ExternalLink className="size-3.5" /></a>}
                </li>
              ))}
            </ol>
          )}
          {[...r.hashtags.filter((h) => h.error).map((h) => `#${h.tag}: ${h.error}`), ...r.accounts.filter((a) => a.error).map((a) => `@${a.username}: ${a.error}`), ...r.notes].map((n) => <p key={n} className="text-xs text-amber-700 dark:text-amber-300">{n}</p>)}
        </div>
      )}
    </Card>
  );
}

type Email = { settings: { enabled: boolean; to: string[]; time: string; timezone?: string; occasionsUrl?: string; lastSentAt?: string; lastError?: string }; provider: { kind: string; from?: string; missing: string[] } };

/** Autopilot page: the daily growth & plan email. */
export function DailyEmailCard({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const [e, setE] = useState<Email | null>(null);
  const [to, setTo] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/api/brands/${brandId}/daily-email`;
  const load = () => request<Email>("GET", base).then((x) => { setE(x); setTo(x.settings.to.join(", ")); setTime(x.settings.time); }).catch(() => setE(null));
  useEffect(() => { void load(); }, [brandId]);
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); await load(); if (ok) toast("success", ok); } catch (err) { fail(err); } finally { setBusy(null); }
  };
  if (!e) return null;
  const ready = e.provider.kind !== "none" && !e.provider.missing.length;
  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold"><Mail className="size-4" />Daily growth &amp; plan email</div>
        <Toggle checked={e.settings.enabled} disabled={busy !== null || !e.settings.to.length} label="Daily email" onChange={(v) => act("on", () => request("PATCH", base, { enabled: v }))} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Send to"><Input value={to} onChange={(x) => setTo(x.target.value)} placeholder="you@example.com" /></Field>
        <Field label="Time each day"><Input value={time} onChange={(x) => setTime(x.target.value)} className="max-w-24" /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => act("save", () => request("PATCH", base, { to: list(to), time }), "Saved")}>Save</Button>
        <a href={`${base}/preview`} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost">Preview</Button></a>
        <Button size="sm" variant="ghost" disabled={!ready || !e.settings.to.length || busy !== null} loading={busy === "test"} onClick={() => confirm(`Send today's email now to ${e.settings.to.join(", ")}?`) && act("test", () => request("POST", `${base}/test`, {}), "Sent")}>Send test now</Button>
      </div>
      <p className="text-xs text-zinc-500">
        {ready ? `Sends through ${e.provider.kind === "resend" ? "Resend" : "SMTP"} from ${e.provider.from}.` : `Not set up on the server yet: add ${e.provider.missing.join(", ")} to its environment.`}
        {e.settings.lastSentAt ? ` Last sent ${relTime(e.settings.lastSentAt)}.` : ""}
      </p>
      {e.settings.lastError && <p className="text-xs text-rose-600">Last attempt: {e.settings.lastError}</p>}
    </Card>
  );
}
