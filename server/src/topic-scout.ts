// Topic scout: every autopilot post starts from something real, not from the writer's own guess.
// Owner, Dec 2026: Saqqa reels were "boring, nothing new": the writer invented topics from the brand brain (the course
// brochure) and an evergreen pillar, so portfolio / pricing / client came back under new titles. Now each post picks a
// lead from real sources (this week's posts of the watched creators that beat their account, YouTube outliers in the
// niche, and a daily web scan of what launched or changed for the audience), the web research then collects sourced
// facts for it, and a topic used in the last 30 days is never picked again.
import type { Brand, BrandBrain, Post, PostResearch } from "../../shared/types.ts";
import { askJson, researchJson } from "./llm.ts";
import { listPosts } from "./db.ts";
import { listReports, saveReport, type TrendReport } from "./trends.ts";
import { researchBrief, researchTopic } from "./research.ts";

export interface TopicLead {
  text: string; // what happened / what the post was about
  source: string; // "@account", "YouTube", "web"
  url?: string;
  score?: number; // how much better than usual it did (x times), when known
  at?: string; // ISO date
}
export interface PickedTopic {
  topic: string; // one line, specific ("Instagram hides unlabeled realistic AI images since 2 Dec")
  angle: string; // how this brand tells it (skit, test, news → what you can do today, fail → fix …)
  lead: TopicLead;
}

const DAY = 86_400_000;
/** Instagram's "2026-12-18T10:00:00+0000" (no colon in the offset) does not parse everywhere. */
const ms = (t: string) => Date.parse(t.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
const strip = (s: string) =>
  s
    .replace(/comment\s*[«"“„]?\w+[»"”]?\s*(and|&)?\s*i[’']?ll\s*(dm|send)\s*you[^.!\n\p{Extended_Pictographic}]{0,60}[.!\p{Extended_Pictographic}\uFE0F\s]*/giu, "")
    .replace(/#\w+/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Watched creators' posts from the last `days` that beat their own account's usual engagement, best first. */
export function accountLeads(report: Pick<TrendReport, "accounts"> | undefined, now = Date.now(), days = 10): TopicLead[] {
  const out: TopicLead[] = [];
  for (const a of report?.accounts ?? []) {
    const fresh = (a.posts ?? []).filter((p) => !p.timestamp || now - ms(p.timestamp) <= days * DAY);
    const eng = (p: { likes: number; comments: number }) => p.likes + p.comments;
    const sorted = [...(a.posts ?? [])].map(eng).sort((x, y) => x - y);
    const mid = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] || 1 : 1;
    for (const p of fresh) {
      const text = strip(p.captionStart ?? "");
      if (text.length < 25) continue;
      out.push({ text: text.slice(0, 220), source: a.username.startsWith("@") ? a.username : `@${a.username}`, url: p.permalink, score: Math.round((eng(p) / mid) * 10) / 10, at: p.timestamp });
    }
  }
  return out.filter((l) => (l.score ?? 0) >= 1.5).sort((x, y) => (y.score ?? 0) - (x.score ?? 0)).slice(0, 15);
}

/** YouTube Shorts in the niche that beat their channel's average (from the trend report). */
export function youtubeLeads(report: Pick<TrendReport, "youtube"> | undefined): TopicLead[] {
  return (report?.youtube?.top ?? [])
    .filter((v) => v.multiple >= 3 && v.title)
    .slice(0, 10)
    .map((v) => ({ text: v.title.slice(0, 200), source: "YouTube", url: v.url, score: v.multiple }));
}

/** Once a day per brand: a web scan for what launched or changed in the last 7 days that this audience can use. */
export async function webLeads(brand: Brand, brain: BrandBrain, now = new Date()): Promise<TopicLead[]> {
  const today = now.toISOString().slice(0, 10);
  const cached = listReports<{ day: string; leads: TopicLead[] }>(brand.id, "topic-leads", 1)[0];
  if (cached?.day === today) return cached.leads;
  const system = [
    `Find what happened in the last 7 days (today is ${today}) that this audience would stop scrolling for: new tools or features they can try, platform rule changes, big launches, things people are arguing about.`,
    "Only things you found in this search with a date in the last 7 days. Skip funding rounds, stock news and enterprise-only products.",
    'Return {"leads": [{"text": string (one line: what happened, exact product names, date), "url": string}]}. 6 to 10 leads.',
  ].join("\n");
  let leads: TopicLead[] = [];
  try {
    const r = await researchJson<any>(system, `Audience: ${brain.audience}\nNiche: ${brain.niche}\nBrand: ${brand.name}`);
    const raw: any[] = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.leads) ? r.data.leads : [];
    leads = raw
      .map((x) => ({ text: String(x?.text ?? x ?? "").trim().slice(0, 240), source: "web", ...(typeof x?.url === "string" && /^https?:\/\//.test(x.url) ? { url: x.url } : {}) }))
      .filter((x) => x.text.length > 15)
      .slice(0, 10);
  } catch (e: any) {
    console.warn(`[topic-scout] web scan failed for ${brand.name}: ${e?.message ?? e}`);
  }
  if (leads.length) saveReport(brand.id, "topic-leads", { createdAt: now.toISOString(), day: today, leads });
  return leads;
}

/** Topics the brand already covered in the last `days` (the scout's own picks, plus titles of every post). */
export function usedTopics(posts: Pick<Post, "title" | "createdAt" | "topic">[], now = Date.now(), days = 30): string[] {
  return posts
    .filter((p) => !p.createdAt || now - ms(p.createdAt) <= days * DAY)
    .map((p) => p.topic?.text ?? p.title)
    .filter(Boolean)
    .slice(-60);
}

/** All leads for a brand right now: watched creators, YouTube, the daily web scan. */
export async function topicLeads(brand: Brand, brain: BrandBrain, now = new Date()): Promise<TopicLead[]> {
  const report = listReports<TrendReport>(brand.id, "trends", 1)[0];
  const web = await webLeads(brand, brain, now);
  return [...web, ...accountLeads(report, now.getTime()), ...youtubeLeads(report)];
}

/** The writer picks one lead for this pillar that the brand has not covered (same subject in other words counts). */
export async function pickTopic(brand: Brand, brain: BrandBrain, pillar: string | undefined, leads: TopicLead[], used: string[], skip: string[] = []): Promise<PickedTopic | undefined> {
  const open = leads.filter((l) => !skip.includes(l.text));
  if (!open.length) return undefined;
  const system = [
    "You choose the topic of ONE short social video for this brand from real leads (what is new or working right now).",
    "Pick the lead that fits the pillar and this audience best and gives them something to see or try. Never pick a subject in usedTopics, even in other words (e.g. two portfolio tips are the same subject).",
    "Make it local and concrete for this audience (their language, city life, family, shops, phones), not a copy of the lead.",
    'Return {"index": number (the lead\'s index, or -1 if none fits), "topic": string (one specific line, name the tool/rule/thing), "angle": string (how to tell it: skit then tutorial, honest test with where it failed, news then what you can do today, prompt that failed then the fix, myth with proof, …)}.',
  ].join("\n");
  const input = { brand: brand.name, audience: brain.audience, niche: brain.niche, pillar: pillar ?? "any", usedTopics: used, leads: open.map((l, i) => ({ index: i, text: l.text, source: l.source, ...(l.score ? { timesUsual: l.score } : {}) })) };
  try {
    const r = await askJson<{ index?: number; topic?: string; angle?: string }>(system, JSON.stringify(input), 1500);
    const i = Number(r?.index);
    if (!Number.isInteger(i) || i < 0 || i >= open.length || !r?.topic) return undefined;
    return { topic: String(r.topic).trim().slice(0, 200), angle: String(r.angle ?? "").trim().slice(0, 200), lead: open[i] };
  } catch (e: any) {
    console.warn(`[topic-scout] pick failed for ${brand.name}: ${e?.message ?? e}`);
    return undefined;
  }
}

/** The pillar text the planner gets: the pillar, the picked topic and, when the research found them, sourced facts. */
export function topicBrief(pillar: string | undefined, t: PickedTopic, research?: PostResearch): string {
  return [
    pillar ?? "",
    `TOPIC (required, this post is about this and nothing else): ${t.topic}`,
    t.angle ? `Angle: ${t.angle}` : "",
    `Why now: ${t.lead.source}${t.lead.score ? ` (${t.lead.score}x their usual)` : ""}: ${t.lead.text}`,
    research ? researchBrief(research).replace(/\nTell it as a story[^\n]*$/, "") : "Use only facts in the lead; never invent features, prices or results.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Lead → topic → research, for one autopilot post. Undefined when no lead fits (the post is planned the old way). */
export async function scoutTopic(brand: Brand, brain: BrandBrain, pillar: string | undefined, leads: TopicLead[], used: string[], skip: string[] = []): Promise<{ picked: PickedTopic; research?: PostResearch } | undefined> {
  const picked = await pickTopic(brand, brain, pillar, leads, used, skip);
  if (!picked) return undefined;
  let research: PostResearch | undefined;
  try {
    research = await researchTopic(`${picked.topic}${picked.lead.url ? ` (lead: ${picked.lead.url})` : ""}`, brand, brain);
  } catch (e: any) {
    console.warn(`[topic-scout] research failed for "${picked.topic}": ${e?.message ?? e}`);
  }
  return { picked, research };
}
