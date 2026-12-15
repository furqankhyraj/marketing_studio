import type { Post } from "./types";

export type ChannelState = "posted" | "draft" | "processing" | "scheduled" | "publishing" | "failed" | "skipped" | "waiting";
export interface ChannelRow { key: "instagram" | "youtube" | "tiktok"; name: string; state: ChannelState; url?: string; error?: string }

const NAME = { instagram: "Instagram", youtube: "YouTube", tiktok: "TikTok" } as const;

/** Where a post went and where it failed, one row per platform it was meant for (Instagram included). */
export function channelRows(p: Post): ChannelRow[] {
  const rows: ChannelRow[] = [];
  const started = ["publishing", "posted", "failed"].includes(p.status) || !!p.igMediaId || !!p.channels;
  // a post sent only to YouTube / TikTok fails with "YouTube: … ; TikTok: …": that error isn't Instagram's
  const videoOnlyError = !!p.error && /^(YouTube|TikTok):/.test(p.error);
  if (p.igMediaId) rows.push({ key: "instagram", name: NAME.instagram, state: "posted", url: p.igPermalink });
  else if (p.platforms?.instagram !== false && started && !videoOnlyError) {
    rows.push({
      key: "instagram",
      name: NAME.instagram,
      state: p.status === "failed" ? "failed" : p.status === "publishing" ? "publishing" : "waiting",
      error: p.status === "failed" ? p.error : undefined,
    });
  }
  for (const k of ["youtube", "tiktok"] as const) {
    const c = p.channels?.[k];
    if (c) rows.push({ key: k, name: NAME[k], state: c.status, url: c.url, error: c.error });
    else if (p.platforms?.[k] && started) rows.push({ key: k, name: NAME[k], state: p.status === "publishing" ? "publishing" : "waiting" });
  }
  return rows;
}

export const isDone = (s: ChannelState) => s === "posted" || s === "draft" || s === "processing" || s === "scheduled";
export const isBad = (s: ChannelState) => s === "failed" || s === "skipped";

export const STATE_LABEL: Record<ChannelState, string> = {
  posted: "live",
  draft: "TikTok inbox draft",
  processing: "processing",
  scheduled: "uploaded, public at the scheduled time",
  publishing: "publishing…",
  failed: "failed",
  skipped: "skipped",
  waiting: "not sent yet",
};
