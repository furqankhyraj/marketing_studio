import { Badge, Card, Field, Input } from "./ui";

/** A key or token field. What's saved is never shown again: only whether it's set and, for personal keys, its last 4 characters. */
export function SecretField({ label, isSet, last4, value, onChange, placeholder, hint }: { label: string; isSet?: boolean; last4?: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: React.ReactNode }) {
  return (
    <Field label={label} hint={hint} right={isSet === undefined ? null : <Badge tone={isSet ? "green" : "gray"}>{isSet ? (last4 ? `Ends in ${last4}` : "Set") : "Not set"}</Badge>}>
      <Input type="password" autoComplete="new-password" value={value} onChange={(e) => onChange(e.target.value)} placeholder={isSet ? "•••••••• (leave empty to keep)" : placeholder} />
    </Field>
  );
}

export function Section({ icon, title, desc, children, id }: { icon: React.ReactNode; title: string; desc?: string; children: React.ReactNode; id?: string }) {
  return (
    <Card className="p-5 sm:p-6" id={id}>
      <div className="mb-5 flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-300">{icon}</div>
        <div>
          <h2 className="font-semibold">{title}</h2>
          {desc && <p className="text-sm text-zinc-500">{desc}</p>}
        </div>
      </div>
      <div className="space-y-4">{children}</div>
    </Card>
  );
}
