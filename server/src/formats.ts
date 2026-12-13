// Format lab: a running list of trending short-video formats per brand, so nobody has to research templates by hand.
// On a schedule (every 6/12/24 hours or weekly, default daily) Claude searches the web for formats that are trending now on
// Instagram Reels, TikTok and YouTube Shorts, and each new one is stored with its hook, structure, sources and how Studio
// can make it: "ready" when an existing style + opener fits, "needs-build" when Studio has nothing close yet.
// Formats already in the list (any status) are sent along so the research only adds new ones; a format used in a reel is
// marked "used" and the planner's no-repeat guard (reel-craft.ts usedLooks) keeps its look from coming back.
import { nanoid } from "nanoid";
import type { Brand } from "../../shared/types.ts";
import { nowIso } from "./config.ts";
import * as db from "./db.ts";
import { getStyles } from "./engines.ts";
import { researchJson } from "./llm.ts";
import { usedLooks } from "./reel-craft.ts";
import { asBrandOwner } from "./core/user-settings.ts";
import { readPage } from "./web/read.ts";

export const OPENER_KINDS = ["fakeout", "beads", "loading", "light", "ink", "message", "prompt", "beforeafter", "realai", "comment", "countdown", "spill", "quiz", "search"] as const;
export const FORMAT_STATUSES = ["new", "saved", "used", "rejected"] as const;
export type FormatStatus = (typeof FORMAT_STATUSES)[number];
export const EVERY_HOURS = [6, 12, 24, 168] as const;
/** Trend round-up pages read fresh on every run (through the browser service when a page needs JavaScript). */
export const DEFAULT_SOURCES = [
  "https://www.socialpilot.co/blog/tiktok-trends",
  "https://newengen.com/insights/tiktok-trends/",
];

export interface TrendFormat {
  id: string;
  brandId: string;
  name: string;
  summary: string; // what the viewer sees, one or two sentences
  hook: string; // the first 1-2 seconds
  structure: string[]; // beat by beat
  whyTrending: string;
  platforms: string[]; // instagram | tiktok | youtube
  sources: { title: string; url: string }[];
  fit: "ready" | "needs-build";
  studioStyle?: string; // style id when fit = ready
  studioOpener?: string; // opener kind when it fits
  buildNote?: string; // what Studio would need, when fit = needs-build
  example?: string; // how this brand could use it
  status: FormatStatus;
  usedIn?: string[]; // post ids
  createdAt: string;
  updatedAt: string;
}

export interface FormatLabSettings {
  enabled: boolean;
  everyHours: (typeof EVERY_HOURS)[number];
  sources: string[]; // trend pages read on every run, besides Claude's own web search
  lastRunAt?: string;
  lastError?: string;
}

db.db.exec("CREATE TABLE IF NOT EXISTS trend_formats (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL); CREATE INDEX IF NOT EXISTS idx_trend_formats_brand ON trend_formats(brand_id, created_at);");

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function labOf(b: Brand): FormatLabSettings {
  const s = (b as Brand & { formatLab?: Partial<FormatLabSettings> }).formatLab ?? {};
  const sources = Array.isArray(s.sources) ? s.sources.filter((u) => typeof u === "string" && /^https?:\/\//.test(u)).slice(0, 12) : DEFAULT_SOURCES;
  return { enabled: s.enabled ?? false, sources, everyHours: (EVERY_HOURS as readonly number[]).includes(Number(s.everyHours)) ? (Number(s.everyHours) as FormatLabSettings["everyHours"]) : 24, lastRunAt: s.lastRunAt, lastError: s.lastError };
}

export function setLab(brandId: string, body: Partial<FormatLabSettings>): FormatLabSettings {
  const b = db.updateBrand(brandId, (x) => {
    const cur = labOf(x);
    const next: FormatLabSettings = { ...cur };
    if (typeof body.enabled === "boolean") next.enabled = body.enabled;
    if (Array.isArray(body.sources)) {
      const bad = body.sources.find((u) => typeof u !== "string" || !/^https?:\/\/[^\s]+$/.test(u.trim()));
      if (bad !== undefined) throw httpErr(400, `Not a web address: ${String(bad)}`);
      next.sources = [...new Set(body.sources.map((u) => u.trim()))].slice(0, 12);
    }
    if (body.everyHours !== undefined) {
      if (!(EVERY_HOURS as readonly number[]).includes(Number(body.everyHours))) throw httpErr(400, `everyHours must be one of ${EVERY_HOURS.join(", ")}`);
      next.everyHours = Number(body.everyHours) as FormatLabSettings["everyHours"];
    }
    (x as Brand & { formatLab?: FormatLabSettings }).formatLab = next;
  });
  if (!b) throw httpErr(404, "Brand not found");
  return labOf(b);
}

export function listFormats(brandId: string, status?: string): TrendFormat[] {
  const rows = db.db.prepare("SELECT data FROM trend_formats WHERE brand_id = ? ORDER BY created_at DESC").all(brandId) as { data: string }[];
  const all = rows.map((r) => JSON.parse(r.data) as TrendFormat);
  return status ? all.filter((f) => f.status === status) : all;
}

export function getFormat(id: string): TrendFormat | undefined {
  const r = db.db.prepare("SELECT data FROM trend_formats WHERE id = ?").get(id) as { data: string } | undefined;
  return r ? (JSON.parse(r.data) as TrendFormat) : undefined;
}

function save(f: TrendFormat) {
  db.db.prepare("INSERT INTO trend_formats (id, brand_id, data, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").run(f.id, f.brandId, JSON.stringify(f), f.createdAt);
}

export function updateFormat(id: string, body: { status?: string; usedIn?: string }): TrendFormat {
  const f = getFormat(id);
  if (!f) throw httpErr(404, "Format not found");
  if (body.status !== undefined) {
    if (!(FORMAT_STATUSES as readonly string[]).includes(body.status)) throw httpErr(400, `status must be one of ${FORMAT_STATUSES.join(", ")}`);
    f.status = body.status as FormatStatus;
  }
  if (body.usedIn) {
    f.usedIn = [...new Set([...(f.usedIn ?? []), body.usedIn])];
    f.status = "used";
  }
  f.updatedAt = nowIso();
  save(f);
  return f;
}

export function deleteFormat(id: string) {
  db.db.prepare("DELETE FROM trend_formats WHERE id = ?").run(id);
}

/** Turns Claude's raw answer into clean formats: drops duplicates (by name) and anything without a name or hook. */
export function cleanFormats(raw: unknown, brandId: string, known: string[], styleIds: string[], now = nowIso()): TrendFormat[] {
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as any)?.formats) ? (raw as any).formats : [];
  const seen = new Set(known.map(normName));
  const out: TrendFormat[] = [];
  const str = (v: unknown, max = 600) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  for (const r of list) {
    const name = str(r?.name, 80);
    const hook = str(r?.hook, 300);
    if (!name || !hook || seen.has(normName(name))) continue;
    seen.add(normName(name));
    const style = styleIds.includes(str(r?.studioStyle)) ? str(r?.studioStyle) : undefined;
    const opener = (OPENER_KINDS as readonly string[]).includes(str(r?.studioOpener)) ? str(r?.studioOpener) : undefined;
    const fit = r?.fit === "ready" && (style || opener) ? "ready" : "needs-build";
    out.push({
      id: nanoid(12),
      brandId,
      name,
      summary: str(r?.summary),
      hook,
      structure: (Array.isArray(r?.structure) ? r.structure : []).map((s: unknown) => str(s, 200)).filter(Boolean).slice(0, 8),
      whyTrending: str(r?.whyTrending),
      platforms: (Array.isArray(r?.platforms) ? r.platforms : []).map((s: unknown) => str(s, 20).toLowerCase()).filter((p: string) => ["instagram", "tiktok", "youtube"].includes(p)),
      sources: (Array.isArray(r?.sources) ? r.sources : []).filter((s: any) => typeof s?.url === "string" && /^https?:\/\//.test(s.url)).slice(0, 5).map((s: any) => ({ title: str(s.title, 160) || s.url, url: s.url })),
      fit,
      studioStyle: style,
      studioOpener: opener,
      buildNote: fit === "needs-build" ? str(r?.buildNote) || undefined : undefined,
      example: str(r?.example) || undefined,
      status: "new",
      createdAt: now,
      updatedAt: now,
    });
  }
  return out;
}

/** Research trending formats for one brand now and store the new ones. */
export async function runFormatResearch(brandId: string): Promise<{ added: TrendFormat[]; searched: boolean }> {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const { styles } = await getStyles();
  const styleIds = styles.map((s) => s.id);
  const known = listFormats(brandId).map((f) => f.name);
  const used = usedLooks(db.listPosts({ brandId }));
  // fresh pages first: what the round-ups say today (a page that can't be read is just skipped)
  const pages: string[] = [];
  for (const url of labOf(b).sources) {
    try {
      const pg = await readPage(url, { patient: true });
      if (pg.text.length > 200) pages.push(`[${pg.title || url}](${pg.url})\n${pg.text.slice(0, 3500)}`);
    } catch (e: any) {
      console.warn(`[formats] ${url}: ${e?.message ?? e}`);
    }
  }
  const about = [b.name, b.description, b.brain?.summary].filter(Boolean).join(". ").slice(0, 800);
  const system = [
    "You research short-video formats (templates) that are trending right now on Instagram Reels, TikTok and YouTube Shorts.",
    "A format is a repeatable visual/structural pattern (e.g. a fake search bar being typed, a quiz with a tap on the answer), not a topic or a sound.",
    "Only include formats you found evidence for in the last 30 days, with the source URLs. Never invent sources.",
    "Prefer formats that keep viewers watching (strong first 2 seconds, a reveal, a loop) and that work without showing faces.",
    `Studio can render these styles: ${styles.map((s) => `${s.id} (${s.name})`).join(", ")}.`,
    `And these hook openers: ${OPENER_KINDS.join(", ")}.`,
    "Set fit to \"ready\" only when one of those styles and/or openers clearly makes the format; otherwise \"needs-build\" with a one-line buildNote.",
  ].join("\n");
  const user = [
    `Brand: ${about || b.name}`,
    pages.length ? `Trend pages read today (use them as evidence and cite their URLs; still search for more):\n\n${pages.join("\n\n---\n\n")}` : "",
    known.length ? `Already in our list, do NOT repeat: ${known.join("; ")}` : "",
    Object.keys(used.styles).length ? `Looks this brand already used: ${Object.keys(used.styles).join(", ")} (prefer formats that need something else).` : "",
    "Return JSON: {\"formats\": [{\"name\", \"summary\", \"hook\", \"structure\": [beats], \"whyTrending\", \"platforms\": [\"instagram\"|\"tiktok\"|\"youtube\"], \"sources\": [{\"title\",\"url\"}], \"fit\": \"ready\"|\"needs-build\", \"studioStyle\", \"studioOpener\", \"buildNote\", \"example\": how this brand could use it}]} with 4 to 8 new formats.",
  ].filter(Boolean).join("\n");
  try {
    const { data, urls, searched } = await researchJson<unknown>(system, user, 8);
    const added = cleanFormats(data, brandId, known, styleIds);
    const urlSet = new Set(urls.map((u) => u.url));
    if (urlSet.size) for (const f of added) f.sources = f.sources.filter((s) => urlSet.has(s.url)).concat(f.sources.filter((s) => !urlSet.has(s.url))).slice(0, 5);
    added.forEach(save);
    db.updateBrand(brandId, (x) => void ((x as Brand & { formatLab?: FormatLabSettings }).formatLab = { ...labOf(x), lastRunAt: nowIso(), lastError: undefined }));
    return { added, searched };
  } catch (e: any) {
    db.updateBrand(brandId, (x) => void ((x as Brand & { formatLab?: FormatLabSettings }).formatLab = { ...labOf(x), lastRunAt: nowIso(), lastError: String(e?.message ?? e).slice(0, 300) }));
    throw e;
  }
}

export function labDue(s: FormatLabSettings, now = Date.now()): boolean {
  if (!s.enabled) return false;
  return !s.lastRunAt || now - Date.parse(s.lastRunAt) >= s.everyHours * 3600_000;
}

let busy = false;
export async function formatsTick(now = Date.now()) {
  if (busy) return;
  busy = true;
  try {
    for (const b of db.listBrands()) {
      if (!labDue(labOf(b), now)) continue;
      await asBrandOwner(b.id, () => runFormatResearch(b.id)).catch((e) => console.warn(`[formats] ${b.id}: ${e?.message ?? e}`));
    }
  } finally {
    busy = false;
  }
}
