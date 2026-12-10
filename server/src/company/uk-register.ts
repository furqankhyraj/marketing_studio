// The UK company register (Companies House), checked automatically for every UK lead before any email (owner, 7 Dec 2026).
// In the UK, sole traders and partnerships need to have said yes before a sales email (PECR); companies don't. So a UK lead is
// only emailed automatically once the official register shows an active ltd, plc or llp that is this business. No match, a sole
// trader or a partnership, or a lookup that failed 3 times: the email is still written and checked, then waits in "UK Manual
// Review and Send" for the owner to read and send it (owner, 8 Dec 2026).
// Two official sources: the Companies House API when there is a key (COMPANIES_HOUSE_KEY, free from Companies House), else
// Companies House's own free bulk file of live companies, downloaded from them when a new one is out. Nothing else is read.
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import type { Lead } from "../../../shared/company.ts";
import { DATA_DIR, nowIso } from "../config.ts";
import { all, change, put } from "./outreach.ts";
import * as db from "../db.ts";
import { say } from "./store.ts";
import { limit as lim } from "../core/limits.ts";
import { readSite } from "./lead-site.ts";
import { DatabaseSync } from "node:sqlite";

export interface Reg { no: string; name: string; status: string; type: string; town: string; postcode?: string }
const WHO = "Outreach";
export const NOT_COMPANY = "The UK company register doesn't show it as an active company, so it may be a sole trader or a partnership";
export const NOT_CHECKED = "Studio couldn't check the UK company register after 3 tries";
/** The reasons UK leads were skipped with before 8 Dec 2026. */
const OLD = new Map([
  ["Not on the UK company register as an active company. UK sole traders and partnerships aren't emailed without their yes", NOT_COMPANY],
  ["Couldn't check the UK company register after 3 tries", NOT_CHECKED],
]);
const TRIES = 3;
const RETRY_MS = 3 * 3600_000;

// ---------- matching ----------
/** A name for comparing: small letters, "&" as "and", no punctuation, without Ltd, Limited, LLP, PLC or "the". */
export const nameKey = (s: string) =>
  s.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((w) => w && !["ltd", "limited", "llp", "plc", "the"].includes(w)).join(" ");
/** Active, and a company that may get a sales email: ltd, plc or llp. From the API's codes or the bulk file's words. */
export function isCompany(r: Reg): boolean {
  if (!/^active$/i.test(r.status.trim())) return false;
  const t = r.type.trim().toLowerCase();
  if (["ltd", "plc", "llp"].includes(t)) return true;
  if (/unlimited|overseas|limited partnership|charitable|community interest|royal charter|industrial|registered society/.test(t) && !/limited liability partnership/.test(t)) return false;
  return /^private limited company$|^public limited company$|^plc$|^limited liability partnership$|^llp$/.test(t);
}
const sameTown = (a: string, b: string) => !!a.trim() && nameKey(a) === nameKey(b);
/** The company number their website shows, if any (see companyOnSite). */
export const numberOnSite = (company: string) => numbersOnSite(company)[0];
/** Every register number the one on their website could be: many sites leave out the leading zeros ("5000696" is 05000696), and a
 * Scottish or Northern Irish one may leave out its SC or NI (9 Dec 2026: 0 of 25 UK leads were confirmed because of this). */
export function numbersOnSite(company: string): string[] {
  const m = /Company no\. ((?:SC|NI|OC|SO|NC)\d{6}|\d{5,8})\b/i.exec(company);
  if (!m) return [];
  const n = m[1].toUpperCase();
  if (/^[A-Z]/.test(n)) return [n];
  const six = n.length <= 6 ? n.padStart(6, "0") : /^00\d{6}$/.test(n) ? n.slice(2) : ""; // "00738707" may be what Studio made of a Scottish "738707"
  return [n.padStart(8, "0"), ...(six ? ["SC", "NI"].map((p) => p + six) : [])];
}
/** The registered name their website shows, like "Sample Optics Ltd", if any. */
const nameOnSite = (company: string) => (/\b(?:Ltd|Limited|LLP|PLC)\b/i.test(company) && !numberOnSite(company) ? company.replace(/\s*\(on their website\)\s*$/, "") : undefined);
/** Which register entry is this business, from the entries found for it. Strict: when unsure, there's no match. */
export function decide(l: Pick<Lead, "name" | "city" | "company">, found: Reg[], site?: string): Reg | undefined {
  const nos = numbersOnSite(l.company ?? "");
  if (nos.length) return found.find((r) => nos.includes(r.no) && isCompany(r));
  const own = nameOnSite(l.company ?? "");
  const same = (key: string) => found.filter((r) => isCompany(r) && nameKey(r.name) === key && key);
  if (own) {
    const m = same(nameKey(own));
    if (m.length === 1) return m[0]; // the website names its own company, and only one active company has that name
  }
  const m = same(nameKey(l.name));
  const local = m.filter((r) => sameTown(r.town, l.city));
  if (local.length === 1) return local[0]; // the same name in the same town
  if (local.length || !site) return;
  const page = site.toUpperCase().replace(/\s+/g, "");
  const there = m.filter((r) => r.postcode && page.includes(r.postcode.replace(/\s+/g, "")));
  return there.length === 1 ? there[0] : undefined; // the same name, and their own website shows its registered postcode
}

// ---------- the leads to check ----------
export const waiting = () => all("new").filter((l) => l.country === "UK" && l.ukCheck?.ok === undefined && !l.skip && !!l.email && (!l.ukCheck?.at || Date.now() - Date.parse(l.ukCheck.at) > RETRY_MS || !l.ukCheck.tries));
function result(l: Lead, found: Reg[] | Error, site?: string) {
  const tries = (l.ukCheck?.tries ?? 0) + 1;
  if (found instanceof Error) return void change(l.id, tries >= TRIES ? { ukCheck: { at: nowIso(), tries, ok: false, why: NOT_CHECKED } } : { ukCheck: { at: nowIso(), tries } });
  const r = decide(l, found, site);
  change(l.id, r ? { company: `${r.name} (Companies House no. ${r.no})`, ukCheck: { at: nowIso(), ok: true, no: r.no } } : { ukCheck: { at: nowIso(), ok: false, why: NOT_COMPANY } });
}

// ---------- source 1: the Companies House API ----------
const API = "https://api.company-information.service.gov.uk";
export const register = {
  key: () => process.env.COMPANIES_HOUSE_KEY?.trim() || "",
  get: async (url: string, key: string): Promise<{ status: number; json: any }> => {
    const r = await fetch(url, { headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}` }, signal: AbortSignal.timeout(20_000) });
    return { status: r.status, json: r.status === 200 ? await r.json() : undefined };
  },
  /** The bulk file: where to find it, and how to fetch it (stand-ins in tests). */
  page: "https://download.companieshouse.gov.uk/en_output.html",
  fetch: (url: string) => fetch(url, { signal: AbortSignal.timeout(30 * 60_000) }),
  dir: path.join(DATA_DIR, "companies-house"),
};
async function viaApi(l: Lead, key: string): Promise<Reg[]> {
  const nos = numbersOnSite(l.company ?? "");
  for (const no of nos) {
    const r = await register.get(`${API}/company/${no}`, key);
    if (r.status === 404) continue;
    if (r.status !== 200) throw new Error(`Companies House answered ${r.status}`);
    return [{ no: r.json.company_number, name: r.json.company_name ?? "", status: r.json.company_status ?? "", type: r.json.type ?? "", town: r.json.registered_office_address?.locality ?? "" }];
  }
  if (nos.length) return [];
  const out: Reg[] = [];
  for (const q of [...new Set([nameOnSite(l.company ?? ""), l.name].filter(Boolean) as string[])]) {
    const r = await register.get(`${API}/search/companies?q=${encodeURIComponent(q)}&items_per_page=20&restrictions=active-companies`, key);
    if (r.status !== 200) throw new Error(`Companies House answered ${r.status}`);
    for (const i of r.json?.items ?? []) out.push({ no: i.company_number ?? "", name: i.title ?? "", status: i.company_status ?? "", type: i.company_type ?? "", town: i.address?.locality ?? "" });
  }
  return out;
}

/** The CSV inside the zip, as a stream of text: the zip holds one file, read from its local header. */
function csvStream(file: string): NodeJS.ReadableStream {
  const head = Buffer.alloc(30);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, head, 0, 30, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (head.readUInt32LE(0) !== 0x04034b50) throw new Error("The bulk file isn't a zip file");
  const method = head.readUInt16LE(8);
  const start = 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const raw = fs.createReadStream(file, { start });
  if (method === 0) return raw;
  if (method !== 8) throw new Error("The bulk file is packed in a way Studio can't read");
  return raw.pipe(zlib.createInflateRaw());
}
/** Splits CSV text into rows. Quoted fields may hold commas, quotes ("") and line breaks. */
export async function* csvRows(stream: AsyncIterable<Buffer | string>): AsyncGenerator<string[]> {
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let wasQuote = false;
  for await (const chunk of stream) {
    const s = chunk.toString();
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"') {
          if (s[i + 1] === '"') (field += '"'), i++;
          else quoted = false;
        } else field += c;
        continue;
      }
      if (c === '"' && !field) (quoted = true), (wasQuote = true);
      else if (c === ",") row.push(field), (field = ""), (wasQuote = false);
      else if (c === "\n") {
        row.push(field.replace(/\r$/, ""));
        yield row;
        (row = []), (field = ""), (wasQuote = false);
      } else field += c;
    }
  }
  if (field || row.length || wasQuote) yield [...row, field];
}
// ---------- source 2: Companies House's free bulk file, kept in a database of its own ----------
// The file (about 0.5 GB zipped, several GB of CSV) is read as a stream into register.sqlite next to it, keeping only active
// ltd, plc and llp companies and the columns needed. A new month's file is read into a new database, which then replaces the old
// one in a single rename, so checks never see half a file. Studio's own database stays small (it is backed up before each deploy).
let refreshing = false;
let nextLook = 0; // when to look for a newer file
const DB_FILE = () => path.join(register.dir, "register.sqlite");
let regDb: DatabaseSync | undefined;
let regAt = 0;
/** The stored register, or undefined before the first file is in. Opened again when a new month's file replaced it. */
export function registerDb(): DatabaseSync | undefined {
  if (!fs.existsSync(DB_FILE())) return;
  const at = fs.statSync(DB_FILE()).mtimeMs;
  if (!regDb || at !== regAt) {
    regDb?.close();
    regDb = new DatabaseSync(DB_FILE(), { readOnly: true });
    regAt = at;
  }
  return regDb;
}
const storedFile = () => (registerDb()?.prepare("SELECT value FROM meta WHERE key = 'file'").get() as any)?.value as string | undefined;
/** The bulk file's own words, as ltd, plc or llp; anything else isn't kept. */
export function typeOf(category: string): "ltd" | "plc" | "llp" | undefined {
  const t = category.trim().toLowerCase();
  return t === "private limited company" ? "ltd" : t === "public limited company" || t === "plc" ? "plc" : t === "limited liability partnership" || t === "llp" ? "llp" : undefined;
}
/** Reads the CSV rows into a new database file. Returns how many companies it kept, and every category it saw (for the log). */
export async function importRows(rows: AsyncIterable<string[]>, file: string, source: string): Promise<{ kept: number; categories: Record<string, number> }> {
  fs.rmSync(file, { force: true });
  const d = new DatabaseSync(file);
  d.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; CREATE TABLE companies (no TEXT PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL, status TEXT NOT NULL, type TEXT NOT NULL, postcode TEXT NOT NULL, town TEXT NOT NULL, incorporated TEXT NOT NULL, sic TEXT NOT NULL); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const put = d.prepare("INSERT OR REPLACE INTO companies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const categories: Record<string, number> = {};
  let col: Record<string, number> | undefined;
  let sics: number[] = [];
  let kept = 0;
  let open = false;
  try {
    for await (const r of rows) {
      if (!col) {
        const h = r.map((x) => x.trim());
        const at = (end: string) => h.findIndex((x) => x === end || x.endsWith(`.${end}`));
        col = { name: at("CompanyName"), no: at("CompanyNumber"), town: at("PostTown"), postcode: at("PostCode"), type: at("CompanyCategory"), status: at("CompanyStatus"), inc: at("IncorporationDate") };
        if (Object.values(col).some((i) => i < 0)) throw new Error("The bulk file's columns aren't the ones Studio knows");
        sics = h.map((x, i) => (/SicText_\d$|SICCode\d$/i.test(x) ? i : -1)).filter((i) => i >= 0);
        continue;
      }
      const cat = (r[col.type] ?? "").trim();
      categories[cat] = (categories[cat] ?? 0) + 1;
      const type = typeOf(cat);
      if (!type || !/^active$/i.test((r[col.status] ?? "").trim())) continue;
      if (!open) d.exec("BEGIN"), (open = true);
      const name = (r[col.name] ?? "").trim();
      put.run((r[col.no] ?? "").trim(), name, nameKey(name), "active", type, (r[col.postcode] ?? "").trim().toUpperCase(), (r[col.town] ?? "").trim(), (r[col.inc] ?? "").trim(), sics.map((i) => (r[i] ?? "").trim()).filter(Boolean).join("|"));
      if (++kept % 20_000 === 0) d.exec("COMMIT"), (open = false);
    }
    if (open) d.exec("COMMIT");
    d.exec("CREATE INDEX companies_key ON companies (key, postcode)");
    d.prepare("INSERT INTO meta VALUES ('file', ?), ('kept', ?)").run(source, String(kept));
  } finally {
    d.close();
  }
  return { kept, categories };
}
/** A whole register has millions of companies: far fewer means the file wasn't read right, and the old one stays. */
export const ENOUGH = { companies: 1_000_000 };
/** Looks for a newer bulk file once a day; downloads it, reads it into a new database and swaps that in. */
export async function refresh(now = Date.now()): Promise<void> {
  if (refreshing || now < nextLook) return;
  nextLook = now + 86400_000;
  // Companies House now puts out a file most days, and each import takes the server about 11 minutes at half its CPU (10 Dec 2026).
  // The stored one is kept until it is 'UK register: get a newer file after' days old; the API check covers companies newer than that
  const day = /(\d{4}-\d{2}-\d{2})\.zip$/.exec(storedFile() ?? "")?.[1];
  if (day && now - Date.parse(`${day}T12:00:00Z`) < lim("outreach.ukRegisterDays") * 86400_000) return;
  refreshing = true;
  const zip = path.join(register.dir, "download.zip");
  const next = path.join(register.dir, "register.next.sqlite");
  try {
    fs.mkdirSync(register.dir, { recursive: true });
    const page = await (await register.fetch(register.page)).text();
    const name = [...page.matchAll(/BasicCompanyDataAsOneFile-\d{4}-\d{2}-\d{2}\.zip/g)].map((m) => m[0]).sort().at(-1);
    if (!name) throw new Error("The Companies House download page has no bulk file");
    if (name === storedFile()) return;
    const res = await register.fetch(new URL(name, register.page).href);
    if (!res.ok || !res.body) throw new Error(`The bulk file download answered ${res.status}`);
    await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(zip));
    const { kept, categories } = await importRows(csvRows(csvStream(zip) as any), next, name);
    const top = Object.entries(categories).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k || "(none)"}: ${n}`).join("; ");
    console.log(`[uk register] ${name}: kept ${kept} active ltd, plc and llp companies. Categories: ${top}`);
    if (kept < ENOUGH.companies) throw new Error(`Only ${kept} companies were read from ${name}, so the old register stays`);
    fs.renameSync(next, DB_FILE()); // the swap: checks see the old register or the new one, never half of one
    const asOf = new Date(`${name.replace(/^BasicCompanyDataAsOneFile-|\.zip$/g, "")}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    say(undefined, WHO, `Studio now has the UK company register as of ${asOf}: ${kept.toLocaleString("en-GB")} active companies.`, "info");
  } catch (e: any) {
    console.warn("[uk register]", e?.message ?? e);
    nextLook = now + 3 * 3600_000; // try again in 3 hours
  } finally {
    fs.rmSync(zip, { force: true });
    fs.rmSync(next, { force: true });
    refreshing = false;
  }
}
/** The register entries this lead could be: by the number on their website, or by name. */
function stored(l: Lead): Reg[] {
  const d = registerDb()!;
  const row = (r: any): Reg => ({ no: r.no, name: r.name, status: r.status, type: r.type, town: r.town, postcode: r.postcode });
  const nos = numbersOnSite(l.company ?? "");
  if (nos.length) return (d.prepare(`SELECT * FROM companies WHERE no IN (${nos.map(() => "?").join(",")})`).all(...nos) as any[]).map(row);
  const keys = [...new Set([nameKey(l.name), nameKey(nameOnSite(l.company ?? "") ?? "")].filter(Boolean))];
  return keys.flatMap((k) => (d.prepare("SELECT * FROM companies WHERE key = ? LIMIT 50").all(k) as any[]).map(row));
}

// ---------- the check, every minute ----------
const API_BATCH = 20; // leads a minute: at most 40 requests, well inside Companies House's 600 in 5 minutes
const DB_BATCH = 30; // leads a minute from the stored register (a website is read only when the name matches but the town doesn't)
let run = { checked: 0, ok: 0 };
export async function ukTick(now = Date.now()) {
  if (!register.key()) void refresh(now);
  const list = waiting();
  if (!list.length) return;
  const key = register.key();
  if (key) {
    for (const l of list.slice(0, API_BATCH)) result(l, await viaApi(l, key).catch((e) => (e instanceof Error ? e : new Error(String(e)))));
    return;
  }
  if (!registerDb()) return; // the first file is still coming in
  for (const l of list.slice(0, DB_BATCH)) {
    const found = stored(l);
    let site: string | undefined;
    if (found.length && !decide(l, found)) site = await readSite(l.website).then((s) => s.text, () => undefined);
    const ok = !!decide(l, found, site);
    result(l, found.length && !ok && site === undefined && !numberOnSite(l.company ?? "") ? new Error("Their website couldn't be read") : found, site);
    run = { checked: run.checked + 1, ok: run.ok + Number(ok) };
  }
  if (waiting().length || !run.checked) return;
  const { checked, ok } = run;
  run = { checked: 0, ok: 0 };
  say(undefined, WHO, `Checked ${checked} UK ${checked === 1 ? "business" : "businesses"} on the Companies House register: ${ok} ${ok === 1 ? "is a registered company" : "are registered companies"}${checked - ok ? `, ${checked - ok} left for you in UK Manual Review and Send` : ""}.`, "info");
}

/** The day's numbers for the daily email: checked, confirmed, skipped. */
export function ukCounts(since: string) {
  const checked = all().filter((l) => l.country === "UK" && l.ukCheck?.at && l.ukCheck.at > since && l.ukCheck.ok !== undefined);
  return { checked: checked.length, ok: checked.filter((l) => l.ukCheck!.ok).length, skipped: checked.filter((l) => !l.ukCheck!.ok).length };
}
/** UK emails written before this check and held for the owner to look at their website: they go back through the check
 * instead, and leave the owner's approvals (owner, 7 Dec 2026). Their email is written again once the register confirms them. */
export function resetHeld(): number {
  const list = all("drafted").filter((l) => l.country === "UK" && l.heldAt && l.ukCheck?.ok === undefined && !l.follow);
  for (const l of list) put({ ...l, state: "new", heldAt: undefined, heldWhy: undefined, warning: undefined, subject: undefined, body: undefined, hook: undefined, proof: undefined, autoAt: undefined, forDay: undefined, readyAt: undefined, sendAt: undefined, approved: undefined });
  return list.length;
}
resetHeld();
/** Once (9 Dec 2026): UK leads refused because the number on their website was read without its leading zeros or SC/NI are checked again. */
export function recheckNumbers(): number {
  if (db.getSetting("ukRecheckedNumbers")) return 0;
  const list = all("new").filter((l) => l.country === "UK" && l.ukCheck?.ok === false && l.ukCheck.why === NOT_COMPANY && /Company no\. (?:\d{5,7}|00\d{6})\b/i.test(l.company ?? ""));
  for (const l of list) change(l.id, { ukCheck: undefined });
  db.setSetting("ukRecheckedNumbers", nowIso());
  return list.length;
}
recheckNumbers();
/** Once: UK leads skipped before 8 Dec 2026 because the register didn't confirm them get written for the owner instead. */
export function unskip(): number {
  const list = all("new").filter((l) => l.country === "UK" && OLD.has(l.skip ?? ""));
  for (const l of list) put({ ...l, skip: undefined, ukCheck: { ...l.ukCheck, at: l.ukCheck?.at ?? nowIso(), ok: false, why: OLD.get(l.skip!) } });
  return list.length;
}
unskip();
