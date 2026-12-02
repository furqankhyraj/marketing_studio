import { useEffect, useState } from "react";
import { CheckCircle2, RefreshCw, ShoppingBag, Unplug } from "lucide-react";
import { request } from "../lib/api";
import { relTime } from "../lib/format";
import { useToast } from "../state/toast";
import { Badge, Button, Card, Field, Input } from "./ui";

type View = {
  connected: boolean;
  shopDomain?: string;
  clientId?: string;
  secretSaved: boolean;
  shopName?: string;
  primaryDomain?: string;
  currency?: string;
  scopes: string[];
  missingRequired: string[];
  missingOptional: string[];
  lastSyncAt?: string;
  lastError?: string;
  webhooks: string[];
  webhookUrl: string;
  warning?: string;
};
const SCOPES = "read_products, read_inventory, read_locations, read_legal_policies, read_content, read_orders, read_discounts, write_discounts";

/** Automations page: connect the brand's Shopify store (Dev Dashboard app, client credentials). The secret is write-only. */
export function ShopifyCard({ brandId }: { brandId: string }) {
  const { toast, fail } = useToast();
  const [v, setV] = useState<View | null>(null);
  const [f, setF] = useState({ shopDomain: "", clientId: "", clientSecret: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const base = `/api/brands/${brandId}/shopify`;
  const load = () => request<View>("GET", base).then((x) => { setV(x); setF({ shopDomain: x.shopDomain ?? "", clientId: x.clientId ?? "", clientSecret: "" }); }).catch(() => setV(null));
  useEffect(() => { void load(); }, [brandId]);
  const act = async (key: string, fn: () => Promise<View>, ok: string) => {
    setBusy(key);
    try { const x = await fn(); setV(x); setF((p) => ({ ...p, clientSecret: "" })); toast(x.warning ? "error" : "success", x.warning ?? ok); } catch (e) { fail(e); } finally { setBusy(null); }
  };
  if (!v) return null;

  return (
    <Card className="mb-6 p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold"><ShoppingBag className="size-4" />Shopify store {v.connected ? <Badge tone="green">Connected</Badge> : <Badge>Not connected</Badge>}</div>
        {v.connected && (
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" />} loading={busy === "sync"} disabled={busy !== null} onClick={() => act("sync", () => request<View>("POST", `${base}/sync`, {}), "Synced from Shopify")}>Sync now</Button>
            <Button size="sm" variant="ghost" icon={<Unplug className="size-4" />} disabled={busy !== null} onClick={() => confirm("Disconnect Shopify? Studio deletes the saved secret; answers fall back to reading the website.") && act("off", () => request<View>("DELETE", base), "Disconnected")}>Disconnect</Button>
          </div>
        )}
      </div>
      <p className="text-xs text-zinc-500">Products, prices, sizes, stock, policies and pages come straight from Shopify into the knowledge base for automatic answers, and stay current through Shopify's webhooks plus a full sync every 6 hours. Price and stock changes apply automatically; your own facts and FAQ entries still need your approval.</p>

      {v.connected && (
        <div className="mt-3 space-y-1 text-sm">
          <div><span className="text-zinc-500">Store:</span> {v.shopName} · {v.primaryDomain ?? v.shopDomain}{v.currency ? ` · ${v.currency}` : ""}</div>
          <div className="text-zinc-500">{v.lastSyncAt ? `Last synced ${relTime(v.lastSyncAt)}` : "Not synced yet"} · Webhooks: {v.webhooks.length ? v.webhooks.join(", ") : "none"}</div>
          {v.missingRequired.length > 0 && <p className="text-xs text-red-600">Missing access scopes: {v.missingRequired.join(", ")}. Dev Dashboard → your app → Versions → new version with these ticked → Release, then reconnect.</p>}
          {v.missingOptional.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">Not granted (needed later for offers and order lookups): {v.missingOptional.join(", ")}.</p>}
        </div>
      )}
      {v.lastError && <p className="mt-2 text-xs text-red-600">{v.lastError}</p>}

      {(!v.connected || open) ? (
        <div className="mt-3 space-y-3">
          <details className="rounded-md bg-zinc-50 p-3 text-xs text-zinc-600 dark:bg-zinc-800/50 dark:text-zinc-300" open={!v.connected}>
            <summary className="cursor-pointer font-medium">How to connect (5 minutes)</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              <li>In your Shopify admin: <b>Settings → Apps → Develop apps → Build apps in Dev Dashboard</b> → Create app (e.g. "Social MCP Studio").</li>
              <li>Create a version. Access scopes: <code>{SCOPES}</code>. Webhooks API version 2026-10. Release it.</li>
              <li>Back in Shopify admin: Apps → Develop apps → your app → <b>Installs → Install app</b> on this store.</li>
              <li>From the Dev Dashboard (your app → Settings) copy the <b>Client ID</b> and <b>Client secret</b> into the fields below. Your store's <b>myshopify.com</b> address is under Settings → Domains.</li>
            </ol>
            <p className="mt-2">Studio keeps the secret on the server and never shows it again. Never paste it into a chat.</p>
          </details>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Store address"><Input value={f.shopDomain} onChange={(e) => setF({ ...f, shopDomain: e.target.value })} placeholder="your-store.myshopify.com" /></Field>
            <Field label="Client ID"><Input value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} autoComplete="off" /></Field>
            <Field label={v.secretSaved ? "Client secret (saved; leave empty to keep)" : "Client secret"}><Input type="password" value={f.clientSecret} onChange={(e) => setF({ ...f, clientSecret: e.target.value })} autoComplete="new-password" /></Field>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="primary" icon={<CheckCircle2 className="size-4" />} loading={busy === "connect"} disabled={busy !== null || !f.shopDomain.trim() || !f.clientId.trim() || (!f.clientSecret.trim() && !v.secretSaved)} onClick={() => act("connect", () => request<View>("POST", `${base}/connect`, f), "Connected to Shopify")}>{v.connected ? "Reconnect" : "Connect"}</Button>
            {v.connected && <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>}
          </div>
        </div>
      ) : (
        <button className="mt-2 text-xs text-violet-600 underline" onClick={() => setOpen(true)}>Change connection details</button>
      )}
    </Card>
  );
}
