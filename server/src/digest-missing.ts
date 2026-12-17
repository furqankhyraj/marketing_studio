// "What's missing" for a brand's daily email: everything that stops the brand from running on its own, counted from
// Studio's own records (no AI). Pure: the caller passes what it has read, so this is easy to test.
import type { Automation, Post } from "../../shared/types.ts";

export interface MissingInput {
  now: Date;
  posts: Post[];
  automations: Automation[];
  channels: { instagram: boolean; facebook: boolean; youtube: boolean; tiktok: boolean };
  autopilot: { enabled: boolean; reelsPerWeek: number };
  formatLab: { enabled: boolean; lastRunAt?: string };
  workerOnline?: boolean; // undefined = this server renders itself
}

const DAY = 86_400_000;
const LIVE = ["approved", "ready", "rendering", "draft"];

export function missingChecks(i: MissingInput): string[] {
  const out: string[] = [];
  const now = i.now.getTime();
  const c = i.channels;
  const off = (Object.keys(c) as (keyof typeof c)[]).filter((k) => !c[k]);
  if (off.length) out.push(`Not connected: ${off.map((k) => k[0].toUpperCase() + k.slice(1)).join(", ")}`);
  if (!i.autopilot.enabled) out.push("Autopilot is off: nothing new gets planned on its own");
  if (!i.formatLab.enabled) out.push("Format lab is off: no fresh reel formats are researched");
  else if (i.formatLab.lastRunAt && now - Date.parse(i.formatLab.lastRunAt) > 3 * DAY) out.push(`Format lab hasn't run since ${i.formatLab.lastRunAt.slice(0, 10)}`);
  if (i.workerOnline === false) out.push("The render PC is offline: reels can't be made until it's back");

  // reels on the calendar vs the target
  const upcoming = i.posts.filter((p) => p.scheduledAt && LIVE.includes(p.status) && Date.parse(p.scheduledAt) > now && Date.parse(p.scheduledAt) <= now + 7 * DAY);
  const reels = upcoming.filter((p) => p.type === "reel");
  const target = i.autopilot.reelsPerWeek;
  if (target > 0 && reels.length < target) out.push(`Only ${reels.length} reel${reels.length === 1 ? "" : "s"} in the next 7 days (target ${target})`);
  const approvedReels = reels.filter((p) => p.status === "approved").length;
  if (reels.length > approvedReels) out.push(`${reels.length - approvedReels} of the next 7 days' reels still need your approval`);
  const empty: string[] = [];
  for (let d = 0; d < 3; d++) {
    const from = now + d * DAY;
    if (!upcoming.some((p) => Date.parse(p.scheduledAt!) > from && Date.parse(p.scheduledAt!) <= from + DAY)) empty.push(new Date(from + DAY / 2).toISOString().slice(0, 10));
  }
  if (empty.length) out.push(`Nothing scheduled for: ${empty.join(", ")}`);

  const waitingVoice = i.posts.filter((p) => p.status === "failed" && /Voice-over failed:.*(daily limit|quota|429|rate limit)/i.test(p.error ?? ""));
  if (waitingVoice.length) out.push(`${waitingVoice.length} reel${waitingVoice.length === 1 ? " is" : "s are"} waiting for the free voice-over quota (retried every hour)`);

  // approvals sitting for more than a day
  const stale = i.posts.filter((p) => p.status === "ready" && now - Date.parse(p.updatedAt) > DAY);
  if (stale.length) out.push(`${stale.length} post${stale.length === 1 ? "" : "s"} waiting for your approval for more than a day`);

  // a CTA that asks for a comment keyword nobody answers
  const live = i.automations.filter((a) => a.enabled);
  const answered = (p: Post, kw: string) => live.some((a) => a.keyword.trim().toUpperCase() === kw && (!a.postId || a.postId === p.id));
  const dead = upcoming.filter((p) => {
    const kw = (p.spec as { cta?: { keyword?: string } })?.cta?.keyword?.trim().toUpperCase();
    return kw && !answered(p, kw);
  });
  if (dead.length) out.push(`${dead.length} upcoming post${dead.length === 1 ? " asks" : "s ask"} for a comment keyword with no automatic reply: ${[...new Set(dead.map((p) => (p.spec as any).cta.keyword.toUpperCase()))].join(", ")}`);
  if (!live.some((a) => !a.postId)) out.push("No comment keyword works on every post (add one, e.g. the course/app link)");
  return out;
}
