// Watched profiles: how a public account posts (no AI). From its recent posts: posts per week, the format mix, the
// weekdays and hours it posts at (in the brand's time zone), engagement per format, and the posts that beat the
// account's own median (the ones worth learning from). Meta's business_discovery gives likes and comments, not views,
// so engagement = likes + comments.

export interface PatternPost {
  permalink?: string;
  likes: number;
  comments: number;
  format: string; // REELS | IMAGE | CAROUSEL_ALBUM | VIDEO
  captionStart: string;
  timestamp?: string;
}

export interface ProfilePattern {
  posts: number;
  postsPerWeek?: number;
  mix: { format: string; share: number; avgEngagement: number }[]; // share in %
  days: { day: string; posts: number }[]; // busiest first
  hours: { hour: string; posts: number }[]; // "19:00", busiest first
  medianEngagement: number;
  winners: { permalink?: string; format: string; hook: string; engagement: number; multiple: number }[];
}

const eng = (p: PatternPost) => p.likes + p.comments;
const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const hookOf = (caption: string) => caption.split(/[\n.!?|]/)[0].replace(/\s+/g, " ").trim().slice(0, 140);

export function patternOf(posts: PatternPost[], tz: string, winnerMultiple = 2): ProfilePattern {
  const dated = posts.filter((p) => p.timestamp && Number.isFinite(Date.parse(p.timestamp)));
  const times = dated.map((p) => Date.parse(p.timestamp!)).sort((a, b) => a - b);
  const spanDays = times.length >= 2 ? (times[times.length - 1] - times[0]) / 86_400_000 : 0;
  // n posts over a span cover n-1 gaps; a span under a day says nothing about a week
  const postsPerWeek = spanDays >= 1 ? Math.round(((times.length - 1) / spanDays) * 7 * 10) / 10 : undefined;

  const byFormat = new Map<string, PatternPost[]>();
  for (const p of posts) byFormat.set(p.format, [...(byFormat.get(p.format) ?? []), p]);
  const mix = [...byFormat].map(([format, list]) => ({
    format,
    share: Math.round((list.length / posts.length) * 100),
    avgEngagement: Math.round(list.reduce((n, p) => n + eng(p), 0) / list.length),
  })).sort((a, b) => b.share - a.share);

  const dayCount = new Map<string, number>();
  const hourCount = new Map<string, number>();
  for (const p of dated) {
    const d = new Date(p.timestamp!);
    const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(d);
    const hour = `${new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hour12: false }).format(d).padStart(2, "0")}:00`;
    dayCount.set(day, (dayCount.get(day) ?? 0) + 1);
    hourCount.set(hour, (hourCount.get(hour) ?? 0) + 1);
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const med = median(posts.map(eng));
  const winners = posts
    .map((p) => ({ permalink: p.permalink, format: p.format, hook: hookOf(p.captionStart), engagement: eng(p), multiple: med > 0 ? Math.round((eng(p) / med) * 10) / 10 : 0 }))
    .filter((w) => posts.length >= 3 && w.multiple >= winnerMultiple)
    .sort((a, b) => b.multiple - a.multiple)
    .slice(0, 5);

  return {
    posts: posts.length,
    ...(postsPerWeek !== undefined ? { postsPerWeek } : {}),
    mix,
    days: top(dayCount).map(([day, n]) => ({ day, posts: n })),
    hours: top(hourCount).slice(0, 4).map(([hour, n]) => ({ hour, posts: n })),
    medianEngagement: med,
    winners,
  };
}
