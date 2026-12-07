// Every business the Finder reads, lead or not: public business details and what its website showed, kept for later offers (owner, 8 Dec 2026).
// Nothing here is deleted on its own: the owner clears what they no longer need from the Market data page, and each clear is logged.
import type { Signals } from "../../../shared/company.ts";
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
