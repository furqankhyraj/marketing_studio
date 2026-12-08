// Every business the Finder reads, lead or not: public business details and what its website showed, kept for later offers (owner, 8 Dec 2026).
// Nothing here is deleted on its own: the owner clears what they no longer need from the Market data page, and each clear is logged.
import type { MarketView, Signals } from "../../../shared/company.ts";
import { nowIso } from "../config.ts";
import * as db from "../db.ts";

db.db.exec(`CREATE TABLE IF NOT EXISTS company_businesses (
  key TEXT PRIMARY KEY, overture_id TEXT, domain TEXT NOT NULL, name TEXT NOT NULL, category TEXT, trade TEXT NOT NULL,
  address TEXT, city TEXT, region TEXT, country TEXT NOT NULL, phone TEXT, website TEXT NOT NULL, email TEXT,
  platform TEXT, signals TEXT, why TEXT, lead_id TEXT, first_at TEXT NOT NULL, last_at TEXT NOT NULL)`);
db.db.exec("CREATE INDEX IF NOT EXISTS company_businesses_domain ON company_businesses(domain)");
db.db.exec("CREATE INDEX IF NOT EXISTS company_businesses_filter ON company_businesses(country, trade)");

export interface Business {
  overtureId?: string; domain: string; name: string; category?: string; trade: string; address?: string; city?: string; region?: string; country: string;
  phone?: string; website: string; email?: string; signals?: Signals; why?: string; leadId?: string;
}
/** Saves what was read about a business; reading it again updates the row and keeps when it was first read. */
export function keepBusiness(b: Business) {
  const now = nowIso();
  db.db.prepare(`INSERT INTO company_businesses (key, overture_id, domain, name, category, trade, address, city, region, country, phone, website, email, platform, signals, why, lead_id, first_at, last_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET overture_id = excluded.overture_id, name = excluded.name, category = excluded.category, trade = excluded.trade, address = excluded.address, city = excluded.city,
      region = excluded.region, phone = excluded.phone, website = excluded.website, email = COALESCE(excluded.email, company_businesses.email), platform = COALESCE(excluded.platform, company_businesses.platform),
      signals = COALESCE(excluded.signals, company_businesses.signals), why = excluded.why, lead_id = COALESCE(excluded.lead_id, company_businesses.lead_id), last_at = excluded.last_at`)
    .run(b.overtureId ? `o:${b.overtureId}` : `d:${b.domain}`, b.overtureId ?? null, b.domain, b.name, b.category ?? null, b.trade, b.address ?? null, b.city ?? null, b.region ?? null, b.country,
      b.phone ?? null, b.website, b.email || null, b.signals?.platform ?? null, b.signals ? JSON.stringify(b.signals) : null, b.leadId ? null : b.why ?? null, b.leadId ?? null, now, now);
}
/** A website Studio read before this table existed, so nothing about it was kept: the Finder may read it again. */
export const kept = (domain: string) => !!db.db.prepare("SELECT 1 FROM company_businesses WHERE domain = ?").get(domain);
export const businessCount = () => (db.db.prepare("SELECT COUNT(*) AS n FROM company_businesses").get() as { n: number }).n;

// ---------- the Market data view ----------
/** Signals the owner can filter on: [key in Signals, label]. */
export const SIGNALS = [["hiring", "open roles"], ["booking", "online booking"], ["chat", "a chat tool"], ["pixel", "the Meta pixel"], ["analytics", "Google Analytics"], ["newsletter", "an email signup"], ["reviews", "a reviews widget"], ["blog", "a blog"], ["instagram", "an Instagram link"], ["facebook", "a Facebook link"], ["contactForm", "a contact form"], ["https", "https"], ["viewport", "a phone layout"]] as const;
const SIGNAL_KEYS = new Set<string>(SIGNALS.map(([k]) => k));
export interface MarketFilter { country?: string; trade?: string; platform?: string; has?: string; no?: string; lead?: "yes" | "no"; email?: "yes"; olderThan?: number }
/** The WHERE clause for a filter. Only known columns and signal names get in. */
function where(f: MarketFilter): [string, (string | number)[]] {
  const w: string[] = [];
  const v: (string | number)[] = [];
  if (f.country) (w.push("country = ?"), v.push(String(f.country)));
  if (f.trade) (w.push("trade = ?"), v.push(String(f.trade)));
  if (f.platform) f.platform === "none" ? w.push("platform IS NULL") : (w.push("platform = ?"), v.push(String(f.platform)));
  if (f.has && SIGNAL_KEYS.has(f.has)) w.push(`json_extract(signals, '$.${f.has}') IS NOT NULL AND json_extract(signals, '$.${f.has}') != 0`);
  if (f.no && SIGNAL_KEYS.has(f.no)) w.push(`signals IS NOT NULL AND (json_extract(signals, '$.${f.no}') IS NULL OR json_extract(signals, '$.${f.no}') = 0)`);
  if (f.lead === "yes") w.push("lead_id IS NOT NULL");
  if (f.lead === "no") w.push("lead_id IS NULL");
  if (f.email === "yes") w.push("email IS NOT NULL");
  if (f.olderThan) (w.push("last_at < ?"), v.push(new Date(Date.now() - Number(f.olderThan) * 86400_000).toISOString()));
  return [w.length ? `WHERE ${w.join(" AND ")}` : "", v];
}
export function filterOf(q: any): MarketFilter {
  const s = (x: unknown) => (typeof x === "string" && x ? x.slice(0, 100) : undefined);
  const days = Number(q?.olderThan);
  return { country: s(q?.country), trade: s(q?.trade), platform: s(q?.platform), has: s(q?.has), no: s(q?.no), lead: q?.lead === "yes" || q?.lead === "no" ? q.lead : undefined, email: q?.email === "yes" ? "yes" : undefined, olderThan: days > 0 ? Math.min(days, 3650) : undefined };
}
const count = (f: MarketFilter) => { const [w, v] = where(f); return (db.db.prepare(`SELECT COUNT(*) AS n FROM company_businesses ${w}`).get(...v) as { n: number }).n; };
const groups = (col: string, f: MarketFilter) => { const [w, v] = where(f); return (db.db.prepare(`SELECT COALESCE(${col}, 'none') AS k, COUNT(*) AS n FROM company_businesses ${w} GROUP BY k ORDER BY n DESC LIMIT 50`).all(...v) as { k: string; n: number }[]); };
export function market(f: MarketFilter, limit = 50): MarketView {
  const [w, v] = where(f);
  const rows = (db.db.prepare(`SELECT key, name, trade, city, region, country, website, email, platform, why, lead_id, last_at, json_extract(signals, '$.hiring.role') AS hiring, json_extract(signals, '$.hiring.url') AS hiring_url FROM company_businesses ${w} ORDER BY last_at DESC LIMIT ?`).all(...v, Math.min(limit, 500)) as any[])
    .map((r) => ({ key: r.key, name: r.name, trade: r.trade, place: [r.city, r.region ?? (r.country === "US" ? "" : r.country)].filter(Boolean).join(", "), country: r.country, website: r.website, email: !!r.email, platform: r.platform ?? undefined, why: r.why ?? undefined, leadId: r.lead_id ?? undefined, at: r.last_at, ...(r.hiring ? { hiring: { role: r.hiring, url: r.hiring_url } } : {}) }));
  const signals = SIGNALS.map(([k, label]) => ({ key: k, label, has: count({ ...f, no: undefined, has: k }), no: count({ ...f, has: undefined, no: k }) }));
  return { total: count(f), all: businessCount(), rows, countries: groups("country", {}), trades: groups("trade", { country: f.country }), platforms: groups("platform", { country: f.country, trade: f.trade }), signals, withEmail: count({ ...f, email: "yes", lead: "no" }) };
}
/** The owner's own clear-out: deletes the filtered rows, and only when the count they confirmed still matches. */
export function clearMarket(f: MarketFilter, confirm: number): number {
  const n = count(f);
  if (n !== confirm) throw Object.assign(new Error(`The count changed to ${n.toLocaleString("en-GB")}. Check the filter and confirm again`), { status: 409 });
  const [w, v] = where(f);
  db.db.prepare(`DELETE FROM company_businesses ${w}`).run(...v);
  return n;
}
/** Rows to turn into leads: those with an email on their own site that aren't leads yet. */
export function forLeads(f: MarketFilter, max: number) {
  const [w, v] = where({ ...f, email: "yes", lead: "no" });
  return db.db.prepare(`SELECT * FROM company_businesses ${w} ORDER BY last_at DESC LIMIT ?`).all(...v, max) as any[];
}
export const linkLead = (key: string, leadId: string) => void db.db.prepare("UPDATE company_businesses SET lead_id = ?, why = NULL WHERE key = ?").run(leadId, key);
