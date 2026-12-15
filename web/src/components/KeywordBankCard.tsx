// "What people search": the brand's weekly keyword bank (YouTube search suggestions + today's trending searches in its
// country). The post writer picks phrases from it for captions, YouTube titles and hashtags. No AI run.
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, type KeywordBankState } from "../lib/api";
import { fmtDate } from "../lib/format";
import { useToast } from "../state/toast";
import { Button, Card, ChipInput, Field, Input, SectionTitle, Toggle } from "./ui";

export function KeywordBankCard({ brandId }: { brandId: string }) {
  const { fail } = useToast();
  const [s, setS] = useState<KeywordBankState>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.keywordBank(brandId).then((r) => alive && setS(r), () => {});
    return () => {
      alive = false;
    };
  }, [brandId]);
  if (!s) return null;

  const save = async (body: { enabled?: boolean; country?: string; seeds?: string[] }) => {
    try {
      const r = await api.setKeywordBank(brandId, body);
      setS({ ...s, settings: r.settings });
    } catch (e: any) {
      fail(e);
    }
  };
  const run = async () => {
    setBusy(true);
    try {
      const latest = await api.runKeywordBank(brandId);
      setS({ ...s, latest });
    } catch (e: any) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const b = s.latest;
  return (
    <Card className="mt-6 p-5">
      <SectionTitle right={<Button size="sm" icon={<RefreshCw className="size-4" />} loading={busy} onClick={run}>Refresh now</Button>}>What people search</SectionTitle>
      <p className="mt-1 text-sm text-zinc-500">
        Once a week Studio looks up what people type into YouTube search for this brand's topics, and today's trending searches in its country. The post writer uses these words in captions, YouTube titles and hashtags, only when they fit the post.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field label="Weekly update">
          <Toggle checked={s.settings.enabled} onChange={(v) => save({ enabled: v })} label={s.settings.enabled ? "On" : "Off"} />
        </Field>
        <Field label="Country" hint="2-letter code, e.g. PK">
          <Input defaultValue={s.settings.country} maxLength={2} onBlur={(e) => e.target.value.toUpperCase() !== s.settings.country && save({ country: e.target.value })} />
        </Field>
        <Field label="Also look up" hint="Extra topics, e.g. nazar ki dua">
          <ChipInput value={s.settings.seeds} onChange={(v) => save({ seeds: v })} placeholder="nazar ki dua" />
        </Field>
      </div>
      {b ? (
        <div className="mt-4 space-y-3 text-sm">
          <div className="text-xs text-zinc-500">Updated {fmtDate(b.createdAt)} · {b.country}</div>
          {b.searches.map((x) => (
            <div key={x.seed}>
              <div dir="auto" className="content-text font-medium">{x.seed}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {x.phrases.length ? x.phrases.map((p) => (
                  <span key={p} dir="auto" className="content-text rounded-full bg-zinc-100 px-2.5 py-0.5 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">{p}</span>
                )) : <span className="text-zinc-500">{x.error ?? "No suggestions"}</span>}
              </div>
            </div>
          ))}
          {b.trending.length > 0 && (
            <div>
              <div className="font-medium">Trending now in {b.country}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {b.trending.map((t) => (
                  <span key={t.title} dir="auto" className="content-text rounded-full bg-violet-50 px-2.5 py-0.5 text-violet-700 dark:bg-violet-950 dark:text-violet-300">{t.title}{t.traffic ? ` · ${t.traffic}` : ""}</span>
                ))}
              </div>
            </div>
          )}
          {b.notes.map((n) => <p key={n} className="text-amber-700 dark:text-amber-400">{n}</p>)}
        </div>
      ) : (
        <p className="mt-4 text-sm text-zinc-500">Nothing yet. It fills in on its own soon, or press Refresh now.</p>
      )}
    </Card>
  );
}
