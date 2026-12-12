// Research before writing: the owner gives a storyline ("the birth of Imam Ali (AS) in the Kaaba"), the AI writer
// searches the web, keeps only facts it found with a source, and the planner writes the post from those facts alone.
// The sources go on the caption and on the post (post.research) so the owner can check them before approving.
// Islamic / devotional brands: Shia sources first, then Sunni; a fact found in both is marked as such (owner's rule).
import type { Brand, BrandBrain, PostResearch } from "../../shared/types.ts";
import { researchJson } from "./llm.ts";
import { isDevotional } from "./reel-craft.ts";

export async function researchTopic(topic: string, brand: Brand, brain: BrandBrain): Promise<PostResearch> {
  const devotional = isDevotional(brand, brain);
  const system = [
    "You research a topic for a short social video and return only facts you found in your web search results.",
    "Every fact needs at least one source: a book with volume/page or a reliable web page you actually saw. Never invent a source, a hadith, a quote or a number.",
    "If sources disagree, say so in the fact. Leave out anything you could not find a source for.",
    devotional
      ? "This is Islamic devotional content for a Shia brand. Look for Shia sources first (e.g. al-Kafi, al-Irshad, Shaykh Saduq, Bihar al-Anwar, Mafatih al-Jinan, Nahj al-Balagha), then Sunni sources. For each fact set \"in\" to \"shia\", \"sunni\" or \"both\". Never describe the appearance of the Prophet, the Imams or Lady Fatima."
      : "",
    'Return {"summary": string (2 sentences), "facts": [{"text": string (one short fact, in English), "sources": string[] (book + volume/page, or site name), "urls": string[], "in"?: "shia"|"sunni"|"both"}], "caution"?: string (what a scholar should double-check)}. 4 to 10 facts.',
  ].filter(Boolean).join("\n");
  const r = await researchJson<any>(system, `Topic: ${topic}`);
  const raw: any[] = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.facts) ? r.data.facts : [];
  const list = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map((x: any) => (typeof x === "string" ? x : x?.title ?? x?.name ?? x?.url ?? "")).map((x) => String(x).trim()).filter(Boolean);
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const facts = raw
    .map((f) => {
      const o = typeof f === "string" ? { text: f } : f ?? {};
      const urls = [...list(o.urls), ...list(o.url)].filter((u) => /^https?:\/\//.test(u)).slice(0, 4);
      const sources = [...list(o.sources), ...list(o.source), ...list(o.reference)].filter((x) => !/^https?:/.test(x));
      return {
        text: String(o.text ?? o.fact ?? "").trim().slice(0, 400),
        sources: (sources.length ? sources : urls.map(host).filter(Boolean)).slice(0, 4),
        urls,
        ...(o.in === "shia" || o.in === "sunni" || o.in === "both" ? { in: o.in as "shia" | "sunni" | "both" } : {}),
      };
    })
    .filter((f) => f.text && f.sources.length)
    .slice(0, 12);
  if (!facts.length) console.warn(`[research] no sourced facts for "${topic}" (searched=${r.searched}, ${r.urls.length} pages, ${raw.length} raw facts)`);
  if (!facts.length) throw Object.assign(new Error("The research found no sourced facts for this topic; try wording it differently"), { status: 422 });
  return { topic, summary: String(r.data?.summary ?? "").slice(0, 600), facts, ...(r.data?.caution ? { caution: String(r.data.caution).slice(0, 400) } : {}), searched: r.searched, at: new Date().toISOString() };
}

/** The writer's brief: only these facts, in this order of trust. */
export function researchBrief(r: PostResearch): string {
  return [
    `Write about: ${r.topic}. Use ONLY these researched facts; do not add any other fact, date, name, hadith or source:`,
    ...r.facts.map((f, i) => `${i + 1}. ${f.text} [${f.sources.join("; ")}${f.in ? `; in ${f.in === "both" ? "Shia and Sunni books" : f.in === "shia" ? "Shia books" : "Sunni books"}` : ""}]`),
    "Tell it as a story with a hook. Never depict or describe the face of a holy personality; show places and objects.",
  ].join("\n");
}

/** Caption lines with the sources, so viewers (and the owner) see where each fact comes from. */
export function referenceLines(r: PostResearch): string {
  const books = [...new Set(r.facts.flatMap((f) => f.sources))].slice(0, 5);
  return books.length ? `حوالہ جات / References:\n${books.map((b) => `• ${b}`).join("\n")}` : "";
}
