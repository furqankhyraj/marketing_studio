// Settings → Limits: speeds, retries and time limits for Studio's agents. The owner changes them here instead of in code;
// everyone else can read them. Safety checks (fact check, auditor, opt-out, approvals) are not limits and aren't here.
import { useEffect, useMemo, useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { request } from "../lib/api";
import { relTime } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { Button, Card, Input, Skeleton } from "./ui";

type Limit = { key: string; group: string; label: string; hint: string; unit: string; def: number; min: number; max?: number; whole?: boolean; value: number };
type Change = { at: string; who: string; key: string; label: string; oldValue: number; newValue: number };
type View = { limits: Limit[]; changes: Change[] };

export function LimitsSettings({ canEdit }: { canEdit: boolean }) {
  const { toast, fail } = useToast();
  const q = useApi(() => request<View>("GET", "/api/limits"), []);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => void (q.data && setDraft(Object.fromEntries(q.data.limits.map((l) => [l.key, String(l.value)])))), [q.data]);
  const groups = useMemo(() => {
    const m = new Map<string, Limit[]>();
    for (const l of q.data?.limits ?? []) m.set(l.group, [...(m.get(l.group) ?? []), l]);
    return [...m];
  }, [q.data]);
  if (!q.data) return q.error ? <p className="text-sm text-zinc-500">Couldn't load the limits: {(q.error as Error).message}</p> : <Skeleton className="h-64" />;

  const changed = q.data.limits.filter((l) => draft[l.key] !== undefined && draft[l.key] !== String(l.value));
  const save = async (patch: Record<string, string | null>, ok: string) => {
    setSaving(true);
    try {
      q.setData(await request<View>("PATCH", "/api/limits", patch));
      toast("success", ok);
    } catch (err) {
      fail(err, "Couldn't save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        How fast Studio works, how often it retries and how long one step may take. Changes take effect within a few seconds; no restart needed. {canEdit ? "" : "Only the owner can change these."}
      </p>
      {groups.map(([group, items]) => (
        <Card key={group} className="p-5 sm:p-6">
          <h2 className="mb-4 font-semibold">{group}</h2>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {items.map((l) => (
              <div key={l.key} className="grid gap-2 py-3 sm:grid-cols-[1fr_16rem] sm:items-center">
                <div>
                  <div className="text-sm font-medium">{l.label}</div>
                  {l.hint && <div className="text-xs text-zinc-500">{l.hint}</div>}
                  <div className="text-xs text-zinc-400">Default: {l.def}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Input type="number" inputMode="decimal" className="w-28" aria-label={l.label} min={l.min} max={l.max} step={l.whole ? 1 : "any"} disabled={!canEdit} value={draft[l.key] ?? ""} onChange={(e) => setDraft({ ...draft, [l.key]: e.target.value })} />
                  <span className="w-20 text-xs text-zinc-500">{l.unit}</span>
                  {canEdit && l.value !== l.def && (
                    <Button size="sm" variant="ghost" icon={<RotateCcw className="size-4" />} aria-label={`Reset ${l.label} to ${l.def}`} disabled={saving} onClick={() => void save({ [l.key]: null }, `${l.label} reset to ${l.def}`)} />
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      ))}
      {canEdit && (
        <div className="flex justify-end">
          <Button variant="primary" loading={saving} disabled={!changed.length} icon={<Save className="size-4" />} onClick={() => void save(Object.fromEntries(changed.map((l) => [l.key, draft[l.key].trim()])), changed.length === 1 ? "1 limit saved" : `${changed.length} limits saved`)}>
            {changed.length ? `Save ${changed.length} ${changed.length === 1 ? "change" : "changes"}` : "Save"}
          </Button>
        </div>
      )}
      {!!q.data.changes.length && (
        <Card className="p-5 sm:p-6">
          <h2 className="mb-3 font-semibold">Recent changes</h2>
          <ul className="space-y-1.5 text-sm">
            {q.data.changes.map((c, i) => (
              <li key={i}>
                <span className="font-medium">{c.label}</span>: {c.oldValue} → {c.newValue} <span className="text-xs text-zinc-500">by {c.who}, {relTime(c.at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
