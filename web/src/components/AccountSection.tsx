import { useEffect, useState } from "react";
import { KeyRound, LogOut, UserPlus, Users } from "lucide-react";
import { request } from "../lib/api";
import { useToast } from "../state/toast";
import { Badge, Button, Card, Field, Input } from "./ui";

export type Me = { hosted: boolean; user?: { id: string; login: string; name: string; role: "owner" | "member" } };
type Token = { id: string; name: string; createdAt?: string; lastUsedAt?: string };
type TeamUser = { id: string; login: string; name: string; role: "owner" | "member"; disabled: boolean; lastLoginAt?: string; brands: number };

const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");

function Panel({ icon, title, desc, children }: { icon: React.ReactNode; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-4 flex items-start gap-3">
        <div className="text-zinc-500">{icon}</div>
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {desc && <p className="text-sm text-zinc-500">{desc}</p>}
        </div>
      </div>
      <div className="space-y-4">{children}</div>
    </Card>
  );
}

/** Hosted Studio only: my account (password, personal tokens, sign out) and, for the owner, the people who can sign in. */
export function AccountSection({ me }: { me: Me }) {
  const { toast, fail } = useToast();
  const user = me.user!;
  const [pw, setPw] = useState({ current: "", next: "", again: "" });
  const [tokens, setTokens] = useState<Token[]>([]);
  const [tokenName, setTokenName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [team, setTeam] = useState<TeamUser[]>([]);
  const [add, setAdd] = useState({ login: "", name: "", password: "" });
  const [busy, setBusy] = useState(false);

  const loadTokens = () => request<Token[]>("GET", "/api/me/tokens").then(setTokens).catch(() => setTokens([]));
  const loadTeam = () => (user.role === "owner" ? request<TeamUser[]>("GET", "/api/users").then(setTeam).catch(() => setTeam([])) : Promise.resolve());
  useEffect(() => {
    void loadTokens();
    void loadTeam();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const changePassword = () =>
    run(async () => {
      if (pw.next !== pw.again) throw new Error("The two new passwords do not match");
      await request("POST", "/api/me/password", { current: pw.current, password: pw.next });
      toast("success", "Password changed", "Sign in again with the new password.");
      location.href = "/login";
    });
  const createToken = () =>
    run(async () => {
      const r = await request<{ token: string }>("POST", "/api/me/tokens", { name: tokenName });
      setFresh(r.token);
      setTokenName("");
      await loadTokens();
    });
  const removeToken = (id: string) =>
    run(async () => {
      await request("DELETE", `/api/me/tokens/${encodeURIComponent(id)}`);
      await loadTokens();
    });
  const addUser = () =>
    run(async () => {
      await request("POST", "/api/users", add);
      toast("success", "Account created", `Give ${add.login} their sign-in name and password. They should change the password after signing in.`);
      setAdd({ login: "", name: "", password: "" });
      await loadTeam();
    });
  const setDisabled = (u: TeamUser, disabled: boolean) =>
    run(async () => {
      await request("PATCH", `/api/users/${encodeURIComponent(u.id)}`, { disabled });
      await loadTeam();
    });

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel icon={<KeyRound className="size-5" />} title="Your account" desc="Only you can see your brands, posts and connected accounts.">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{user.name}</div>
            <div className="truncate text-xs text-zinc-500">Signs in as {user.login}</div>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone="gray">{user.role === "owner" ? "Owner" : "Member"}</Badge>
            <Button variant="secondary" icon={<LogOut className="size-4" />} onClick={() => (location.href = "/logout")}>
              Sign out
            </Button>
          </div>
        </div>

        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div className="text-sm font-medium">Change password</div>
          <Field label="Current password">
            <Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <Field label="New password" hint="At least 10 characters. Changing it signs you out everywhere.">
            <Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </Field>
          <Field label="New password again">
            <Input type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} />
          </Field>
          <Button variant="secondary" disabled={busy || !pw.current || pw.next.length < 10 || !pw.again} onClick={changePassword}>
            Change password
          </Button>
        </div>

        <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div>
            <div className="text-sm font-medium">Personal tokens</div>
            <p className="text-xs text-zinc-500">
              A token lets Claude reach your workspace through the MCP endpoint at <code className="font-mono">/mcp</code>. It can do what you can do, in your workspace only.
            </p>
          </div>
          {fresh && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm dark:border-emerald-800 dark:bg-emerald-950/40" role="status">
              <p className="font-medium">Copy this token now. It is not shown again.</p>
              <code className="mt-2 block break-all rounded bg-white p-2 font-mono text-xs dark:bg-zinc-900">{fresh}</code>
              <div className="mt-2 flex gap-2">
                <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(fresh).then(() => toast("success", "Copied"))}>
                  Copy
                </Button>
                <Button variant="ghost" onClick={() => setFresh(null)}>
                  Done
                </Button>
              </div>
            </div>
          )}
          {tokens.length > 0 && (
            <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
              {tokens.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{t.name}</div>
                    <div className="text-xs text-zinc-500">
                      Created {day(t.createdAt)} · last used {day(t.lastUsedAt)}
                    </div>
                  </div>
                  <Button variant="ghost" disabled={busy} onClick={() => removeToken(t.id)}>
                    Delete
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder="What is it for? e.g. Claude on my laptop" aria-label="Token name" />
            <Button variant="secondary" disabled={busy || !tokenName.trim()} onClick={createToken}>
              Create
            </Button>
          </div>
        </div>
      </Panel>

      {user.role === "owner" && (
        <Panel icon={<Users className="size-5" />} title="People" desc="Each person gets a private workspace. Nobody sees another person's brands or posts, and neither do you.">
          <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
            {team.map((u) => (
              <li key={u.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {u.name} <span className="font-normal text-zinc-500">({u.login})</span>
                  </div>
                  <div className="text-xs text-zinc-500">
                    {u.brands} brand{u.brands === 1 ? "" : "s"} · last signed in {day(u.lastLoginAt)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {u.role === "owner" ? <Badge tone="gray">Owner</Badge> : u.disabled ? <Badge tone="gray">Disabled</Badge> : null}
                  {u.role !== "owner" && (
                    <Button variant="ghost" disabled={busy} onClick={() => setDisabled(u, !u.disabled)}>
                      {u.disabled ? "Enable" : "Disable"}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <div className="text-sm font-medium">Add a person</div>
            <Field label="Sign-in name" hint="An email address or a short name. This is what they type to sign in.">
              <Input value={add.login} autoCapitalize="none" spellCheck={false} onChange={(e) => setAdd({ ...add, login: e.target.value })} placeholder="sara@example.com" />
            </Field>
            <Field label="Name">
              <Input value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} placeholder="Sara" />
            </Field>
            <Field label="First password" hint="At least 10 characters. Ask them to change it after signing in.">
              <Input type="password" autoComplete="new-password" value={add.password} onChange={(e) => setAdd({ ...add, password: e.target.value })} />
            </Field>
            <Button variant="secondary" icon={<UserPlus className="size-4" />} disabled={busy || add.login.trim().length < 3 || add.password.length < 10} onClick={addUser}>
              Add person
            </Button>
            <p className="text-xs text-zinc-500">People you add use this Studio's AI key and render machines. They cannot see or change server settings.</p>
          </div>
        </Panel>
      )}
    </div>
  );
}
