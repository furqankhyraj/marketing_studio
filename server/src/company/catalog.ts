// Settings → Offers: what Studio sells and the problems its emails talk about. The owner edits the wording, switches offers
// off and on, and adds, edits or removes email angles here instead of in code. The shipped values live in outreach-defaults.ts.
// Which website gaps point to which offer stays in code (outreach-match.ts): that's matching logic, not wording.
// A change applies on the next email written (no restart) and is logged.
import type { Express, Request } from "express";
import * as db from "../db.ts";
import type { Industry, Service } from "../../../shared/company.ts";
import { DEFAULT_ANGLES, DEFAULT_SERVICES, type Angle, type OfferText } from "./outreach-defaults.ts";

export type Offer = OfferText & { service: Service; on: boolean; changed: boolean };
export const SERVICE_IDS = Object.keys(DEFAULT_SERVICES) as Service[];
export const INDUSTRIES: (Industry | "any")[] = ["any", "coach", "salon", "dental", "clinic", "trades", "restaurant", "ecommerce", "agency", "webagency", "finance", "charity", "startup", "other"];
/** Angles code relies on by id: they can be reworded but not deleted. */
export const FIXED_ANGLES = ["any-hiring"];

const OFFERS_KEY = "catalog:offers";
const ANGLES_KEY = "catalog:angles";
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
db.db.exec(`CREATE TABLE IF NOT EXISTS catalog_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL)`);

const read = <T>(key: string): T | undefined => {
  try {
    const raw = db.getSetting(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
};
type Stored = Partial<Record<Service, Partial<OfferText> & { on?: boolean }>>;

export function offers(): Offer[] {
  const saved = read<Stored>(OFFERS_KEY) ?? {};
  return SERVICE_IDS.map((service) => {
    const d = DEFAULT_SERVICES[service];
    const o = saved[service] ?? {};
    const text = { offer: o.offer?.trim() || d.offer, does: o.does?.trim() || d.does, about: o.about?.trim() || d.about, result: o.result?.trim() || "" };
    return { service, ...text, on: o.on !== false, changed: o.on === false || text.offer !== d.offer || text.does !== d.does || text.about !== d.about || !!text.result };
  });
}
/** The wording in use for one offer (the owner's, or the shipped one). */
export const offerOf = (s: Service): OfferText => {
  const o = offers().find((x) => x.service === s);
  return o ? { offer: o.offer, does: o.does, about: o.about, result: o.result } : DEFAULT_SERVICES[s] ?? { offer: s, does: s, about: s };
};
/** Switched-off offers are never pitched. */
export const offerOn = (s: Service) => offers().find((x) => x.service === s)?.on ?? true;
/** The owner's saved angles, plus the shipped ones for any offer added since they saved (none of theirs covers it). */
export const angles = (): Angle[] => {
  const saved = read<Angle[]>(ANGLES_KEY);
  if (!saved) return DEFAULT_ANGLES;
  const covered = new Set(saved.flatMap((a) => a.services));
  return [...saved, ...DEFAULT_ANGLES.filter((a) => a.services.length && a.services.every((x) => !covered.has(x)) && !saved.some((b) => b.id === a.id))];
};

const LIMITS = { offer: 80, does: 300, about: 120, result: 200, idea: 200 };
function check(text: unknown, label: string, max: number): string {
  const t = typeof text === "string" ? text.trim().replace(/\s+/g, " ") : "";
  if (!t) throw httpErr(400, `${label} can't be empty`);
  if (t.length > max) throw httpErr(400, `${label}: keep it under ${max} characters`);
  return t;
}
const log = (who: string, what: string) => {
  db.db.prepare("INSERT INTO catalog_changes(at, who, what) VALUES(?, ?, ?)").run(new Date().toISOString(), who, what);
  console.log(`[catalog] ${who}: ${what}`);
};

/** Saves every offer's wording and on/off at once. At least one offer must stay on. */
export function setOffers(list: unknown, who: string): Offer[] {
  if (!Array.isArray(list)) throw httpErr(400, "Send the list of offers");
  const out: Stored = {};
  for (const raw of list as Record<string, unknown>[]) {
    const s = raw?.service as Service;
    if (!SERVICE_IDS.includes(s)) throw httpErr(400, `Unknown offer: ${String(s)}`);
    const name = DEFAULT_SERVICES[s].offer;
    out[s] = { offer: check(raw.offer, `${name}: name`, LIMITS.offer), does: check(raw.does, `${name}: what it does`, LIMITS.does), about: check(raw.about, `${name}: in an email`, LIMITS.about), ...(typeof raw.result === "string" && raw.result.trim() ? { result: check(raw.result, `${name}: one real result`, LIMITS.result) } : {}), on: raw.on !== false };
  }
  if (SERVICE_IDS.every((s) => out[s]?.on === false)) throw httpErr(400, "Keep at least one offer switched on");
  db.setSetting(OFFERS_KEY, JSON.stringify(out));
  log(who, "changed the offers");
  return offers();
}

/** Saves the whole angle list. Ids are short slugs, unique; fixed ones can't be removed. */
export function setAngles(list: unknown, who: string): Angle[] {
  if (!Array.isArray(list)) throw httpErr(400, "Send the list of angles");
  const seen = new Set<string>();
  const out: Angle[] = (list as Record<string, unknown>[]).map((raw, i) => {
    const id = String(raw?.id ?? "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(id)) throw httpErr(400, `Angle ${i + 1}: the id uses letters, numbers and dashes, 2 to 41 characters`);
    if (seen.has(id)) throw httpErr(400, `Two angles have the id "${id}"`);
    seen.add(id);
    const industry = raw.industry as Industry | "any";
    if (!INDUSTRIES.includes(industry)) throw httpErr(400, `Angle "${id}": unknown kind of business`);
    const services = Array.isArray(raw.services) ? [...new Set(raw.services as Service[])] : [];
    if (services.some((s) => !SERVICE_IDS.includes(s))) throw httpErr(400, `Angle "${id}": unknown offer`);
    if (!services.length && !FIXED_ANGLES.includes(id)) throw httpErr(400, `Angle "${id}": pick at least one offer`);
    return { id, industry, services, idea: check(raw.idea, `Angle "${id}"`, LIMITS.idea) };
  });
  const missing = FIXED_ANGLES.filter((id) => !seen.has(id));
  if (missing.length) throw httpErr(400, `The angle "${missing[0]}" is used by Studio itself: reword it, but keep it`);
  db.setSetting(ANGLES_KEY, JSON.stringify(out));
  log(who, `saved ${out.length} angles`);
  return angles();
}

export function resetCatalog(what: "offers" | "angles", who: string) {
  db.setSetting(what === "offers" ? OFFERS_KEY : ANGLES_KEY, undefined);
  log(who, `reset the ${what} to defaults`);
}

export type CatalogView = { offers: Offer[]; angles: Angle[]; industries: (Industry | "any")[]; fixedAngles: string[]; defaults: { angles: number } };
const view = (): CatalogView => ({ offers: offers(), angles: angles(), industries: INDUSTRIES, fixedAngles: FIXED_ANGLES, defaults: { angles: DEFAULT_ANGLES.length } });

/** GET /api/catalog: anyone signed in may look. PUT and reset: the owner, from the dashboard. */
export function registerCatalogRoutes(app: Express, dashboardOnly: (req: Request) => void) {
  const owner = (req: Request) => {
    dashboardOnly(req);
    const u = (req as any).user as { id: string; role: string; login?: string; name?: string } | undefined;
    if (u && u.role !== "owner") throw httpErr(403, "Only the owner of this Studio can do that");
    return u ? u.login ?? u.name ?? u.id : "owner";
  };
  app.get("/api/catalog", (_req, res) => res.json(view()));
  app.put("/api/catalog/offers", (req, res) => {
    setOffers(req.body?.offers, owner(req));
    res.json(view());
  });
  app.put("/api/catalog/angles", (req, res) => {
    setAngles(req.body?.angles, owner(req));
    res.json(view());
  });
  app.post("/api/catalog/:what/reset", (req, res) => {
    const what = req.params.what;
    if (what !== "offers" && what !== "angles") throw httpErr(404, "Not found");
    resetCatalog(what, owner(req));
    res.json(view());
  });
}
