// YouTube Shorts outliers in the brand's niche, from the official YouTube Data API with the brand's own YouTube login
// (youtube.readonly; no scraping, no extra key). A Short with 80K views on a channel whose videos average 4K (20x) is a
// shape worth learning from; the samples go to the same niche ranking as the watched Instagram accounts
// (research/outliers.ts), so their hooks reach the planner as proven hooks.
//
// Quota (default 10,000 units a day per Google project): search.list 100 units per call, videos.list and channels.list
// 1 unit per call of up to 50 ids. One run = at most 4 searches + 2 lookups ≈ 402 units.
// https://developers.google.com/youtube/v3/determine_quota_cost
import { accessToken } from "../video-channels.ts";
import { addReels, type ReelSample } from "./outliers.ts";

export interface YtOutlierRun {
  queries: string[];
  found: number;
  added: number;
  top: { title: string; channel: string; url: string; views: number; multiple: number }[];
  error?: string;
}

const API = "https://www.googleapis.com/youtube/v3";

/** One sample per Short: views against its channel's average views per video (total views / videos). */
export function toSamples(videos: any[], channels: Map<string, { views: number; videos: number; subs?: number }>): (ReelSample & { title: string })[] {
  const out: (ReelSample & { title: string })[] = [];
  for (const v of videos) {
    const ch = channels.get(v?.snippet?.channelId);
    const views = Number(v?.statistics?.viewCount);
    if (!ch || !Number.isFinite(views) || ch.videos < 10) continue; // a channel with a handful of videos has no "usual"
    const title = String(v?.snippet?.title ?? "").replace(/\s*#\w+/g, "").trim();
    if (!title) continue;
    out.push({
      account: `yt:${String(v.snippet.channelTitle ?? v.snippet.channelId).toLowerCase().slice(0, 50)}`,
      url: `https://www.youtube.com/shorts/${v.id}`,
      title,
      hook: title.slice(0, 160),
      views,
      likes: Number(v?.statistics?.likeCount) || undefined,
      comments: Number(v?.statistics?.commentCount) || undefined,
      followers: ch.subs,
      postedAt: v?.snippet?.publishedAt,
      baseline: Math.round(ch.views / ch.videos),
    });
  }
  return out;
}

export async function youtubeOutliers(brandId: string, queries: string[], o: { country?: string; days?: number; now?: number; get?: (url: string) => Promise<any> } = {}): Promise<YtOutlierRun> {
  const qs = [...new Set(queries.map((q) => q.trim()).filter(Boolean))].slice(0, 4);
  const run: YtOutlierRun = { queries: qs, found: 0, added: 0, top: [] };
  if (!qs.length) return run;
  const get =
    o.get ??
    (async (url: string) => {
      const token = await accessToken(brandId, "youtube");
      const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`YouTube ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return r.json();
    });
  const after = new Date((o.now ?? Date.now()) - (o.days ?? 30) * 86400_000).toISOString();
  const ids = new Set<string>();
  for (const q of qs) {
    const p = new URLSearchParams({ part: "snippet", type: "video", videoDuration: "short", order: "viewCount", maxResults: "15", publishedAfter: after, q });
    if (o.country) p.set("regionCode", o.country);
    for (const it of (await get(`${API}/search?${p}`))?.items ?? []) if (it?.id?.videoId) ids.add(it.id.videoId);
  }
  if (!ids.size) return run;
  const videos = ((await get(`${API}/videos?part=snippet,statistics&id=${[...ids].slice(0, 50).join(",")}`))?.items ?? []) as any[];
  const chIds = [...new Set(videos.map((v) => v?.snippet?.channelId).filter(Boolean))].slice(0, 50);
  const channels = new Map<string, { views: number; videos: number; subs?: number }>();
  if (chIds.length) {
    for (const c of (await get(`${API}/channels?part=statistics&id=${chIds.join(",")}`))?.items ?? []) {
      const s = c?.statistics ?? {};
      channels.set(c.id, { views: Number(s.viewCount) || 0, videos: Number(s.videoCount) || 0, subs: s.hiddenSubscriberCount ? undefined : Number(s.subscriberCount) || undefined });
    }
  }
  const samples = toSamples(videos, channels);
  run.found = samples.length;
  if (samples.length) run.added = addReels(brandId, samples).added;
  run.top = samples
    .map((s) => ({ title: s.title, channel: s.account.slice(3), url: s.url!, views: s.views!, multiple: s.baseline ? Math.round((s.views! / s.baseline) * 10) / 10 : 0 }))
    .sort((a, b) => b.multiple - a.multiple)
    .slice(0, 10);
  return run;
}
