// Virality ranking: which reels in the niche beat their OWN account's normal performance, and what hook they used.
// A reel with 40K views on an account that usually gets 2K (20x) teaches more than a 200K reel on an account that
// always gets 200K (1x). The reels are read by Claude in the browser (or any scraper) and sent here as plain data;
// nothing in a caption is ever treated as an instruction.
import type { Express, Request } from "express";
import type { ReelOutlier } from "../../../shared/types.ts";
import * as db from "../db.ts";
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
import { formulaOf } from "../copy.ts";

export interface ReelSample {
  account: string;
  url?: string;
  caption?: string;
  hook?: string;        // the first line on screen / spoken, when the reader noted it
  opener?: string;      // what happens in the first 2 seconds, in words ("sauce spills out of the frame")
  views?: number;
  likes?: number;
  comments?: number;
  followers?: number;
  postedAt?: string;
  /** the account's usual result when the source knows it (YouTube: channel views / videos); beats the median of our few samples */
  baseline?: number;
}

const num = (v: unknown): number | undefined => {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : undefined;
  const m = String(v ?? "").replace(/,/g, "").trim().match(/^([\d.]+)\s*([kmb])?$/i);
  if (!m) return undefined;
  const mul = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? "").toLowerCase() as "k" | "m" | "b"] ?? 1;
  return Math.round(parseFloat(m[1]) * mul);
};
const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clean = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const acct = (s: unknown) => clean(s, 60).replace(/^@/, "").toLowerCase();

export function normalizeSamples(raw: unknown): ReelSample[] {
  return (Array.isArray(raw) ? raw : [])
    .map((r: any) => ({
      account: acct(r?.account ?? r?.username ?? r?.ownerUsername),
      url: r?.url ? clean(r.url, 300).split("?")[0] : undefined,
      caption: r?.caption ? clean(r.caption, 600) : undefined,
      hook: r?.hook ? clean(r.hook, 160) : undefined,
      opener: r?.opener ? clean(r.opener, 200) : undefined,
      views: num(r?.views ?? r?.videoViewCount ?? r?.videoPlayCount ?? r?.plays),
      likes: num(r?.likes ?? r?.likesCount),
      comments: num(r?.comments ?? r?.commentsCount),
      followers: num(r?.followers ?? r?.followersCount),
      postedAt: r?.postedAt ? clean(r.postedAt, 30) : undefined,
      baseline: num(r?.baseline),
    }))
    .filter((r) => r.account && (r.views !== undefined || r.likes !== undefined));
}

/** Rank reels by how far each beats its account's median. */
export function rankReels(samples: ReelSample[]): ReelOutlier[] {
  const by = new Map<string, ReelSample[]>();
  for (const s of samples) by.set(s.account, [...(by.get(s.account) ?? []), s]);
  const out: ReelOutlier[] = [];
  for (const [account, list] of by) {
    // one metric per account: views when most reels have them, else likes + comments
    const useViews = list.filter((r) => r.views !== undefined).length >= Math.ceil(list.length / 2);
    const metric = (r: ReelSample) => (useViews ? r.views : (r.likes ?? 0) + (r.comments ?? 0));
    const vals = list.map(metric).filter((v): v is number => v !== undefined);
    const followers = list.find((r) => r.followers)?.followers;
    // baseline: the account's median reel. With fewer than 3 reels the median means little, so fall back to
    // followers (a typical reel reaches roughly a quarter of them; engagement about 3%).
    const enough = vals.length >= 3;
    const baseline = enough ? median(vals) : followers ? followers * (useViews ? 0.25 : 0.03) : 0;
    for (const r of list) {
      const v = metric(r);
      if (v === undefined) continue;
      const known = useViews && r.baseline ? r.baseline : undefined;
      const base = known ?? baseline;
      const hook = r.hook || clean((r.caption ?? "").split(/[\n.!?]/)[0], 160);
      out.push({
        account,
        url: r.url,
        hook,
        opener: r.opener,
        formula: hook ? formulaOf(hook)?.name : undefined,
        metric: useViews ? "views" : "engagement",
        value: v,
        baseline: Math.round(base),
        multiple: base > 0 ? Math.round((v / base) * 10) / 10 : 0,
        confidence: known ? "medium" : enough ? (vals.length >= 6 ? "high" : "medium") : "low",
        commentRate: r.comments !== undefined && r.likes ? Math.round((r.comments / r.likes) * 100) / 100 : undefined,
        postedAt: r.postedAt,
      });
    }
  }
  return out.sort((a, b) => b.multiple - a.multiple || b.value - a.value);
}

/** Add samples to the brand's set (deduped by url), re-rank everything, keep the raw samples for later re-ranking. */
export function addReels(brandId: string, raw: unknown): { added: number; ranked: ReelOutlier[] } {
  const brand = db.getBrand(brandId);
  if (!brand) throw httpErr(404, "Brand not found");
  const incoming = normalizeSamples(raw);
  if (!incoming.length) throw httpErr(400, "reels[] is required: each needs account and views (or likes)");
  const key = (r: ReelSample) => r.url || `${r.account}:${r.hook ?? r.caption ?? ""}:${r.views ?? r.likes}`;
  const prev = ((brand.research as any)?.reelSamples ?? []) as ReelSample[];
  const merged = new Map(prev.map((r) => [key(r), r]));
  for (const r of incoming) merged.set(key(r), { ...(merged.get(key(r)) ?? {}), ...r });
  const samples = [...merged.values()].slice(-400);
  const ranked = rankReels(samples);
  db.updateBrand(brandId, (b) => {
    b.research = { ...(b.research ?? {}), reelSamples: samples, outliers: ranked.slice(0, 40), outliersAt: new Date().toISOString() } as typeof b.research;
  });
  return { added: incoming.length, ranked };
}

/** Hooks proven in this niche, for the planner: shapes to reuse, never wording to copy. */
export function provenHooks(brandId: string, n = 5): { hook: string; formula?: string; opener?: string; multiple: number }[] {
  const list = (db.getBrand(brandId)?.research?.outliers ?? []) as ReelOutlier[];
  return list
    .filter((o) => o.multiple >= 2 && o.hook && o.confidence !== "low")
    .slice(0, n)
    .map((o) => ({ hook: o.hook, formula: o.formula, opener: o.opener, multiple: o.multiple }));
}

export function registerOutlierRoutes(app: Express) {
  const id = (req: Request) => String(req.params.id);
  app.get("/api/brands/:id/research/reels", (req, res) => {
    const b = db.getBrand(id(req));
    if (!b) throw httpErr(404, "Brand not found");
    res.json({ at: b.research?.outliersAt, ranked: b.research?.outliers ?? [] });
  });
  app.post("/api/brands/:id/research/reels", (req, res) => {
    const r = addReels(id(req), req.body?.reels);
    db.logEvent({ brandId: id(req), action: "research_reels_added", detail: { added: r.added } });
    res.json({ added: r.added, ranked: r.ranked.slice(0, 40) });
  });
  app.delete("/api/brands/:id/research/reels", (req, res) => {
    db.updateBrand(id(req), (b) => {
      if (b.research) {
        delete (b.research as any).reelSamples;
        delete b.research.outliers;
        delete b.research.outliersAt;
      }
    });
    res.json({ ok: true });
  });
}
