// Reel scripts written without an AI model (no LLM key, or the model failed): one hook-first script per
// format in the owner's reel recipe. Every script opens on a hook of <= 7 words that names a pain, a result
// or an audience, then gives one concrete beat per cut from the brand brain (products, differentiators,
// audience), then sets up the CTA. No filler beats ("Step 1", "It starts with an idea").
import type { BrandBrain } from "../../shared/types.ts";
import type { ReelFormat } from "../../shared/reel-recipe.ts";
import { REEL_FORMATS } from "../../shared/reel-recipe.ts";
import { shortTopic, smartLower } from "./hashtags.ts";

export interface ScriptScene {
  headline: string;
  subtext?: string;
  bullets?: string[];
  voiceoverText?: string;
}
export interface Script {
  format: ReelFormat;
  title: string;
  hook: string;
  captionLead: string;
  scenes: ScriptScene[];
}

const pick = <T>(arr: T[], i: number): T => arr[((i % arr.length) + arr.length) % arr.length];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const words = (s: string, n: number) => s.split(/\s+/).filter(Boolean).slice(0, n).join(" ");
const clean = (s: string) => String(s ?? "").replace(/[.!]+$/, "").trim();
/** Short on-screen line from a longer brain sentence: first clause, at most n words. */
const beat = (s: string, n = 6) => cap(words(clean(s).split(/[,;:–—(]/)[0], n));

interface Facts {
  name: string;
  topic: string;          // short, lower-case product / niche ("handmade silver rings")
  product: string;        // the product as written
  audience: string;       // short audience ("busy parents")
  diffs: string[];        // 3 differentiators as short beats
}

function facts(b: BrandBrain, name: string, i: number): Facts {
  const products = (b.products ?? []).filter(Boolean);
  const product = pick(products.length ? products : [b.niche || name], i);
  const topic = smartLower(shortTopic(product) || b.niche || name);
  const aud = clean(b.audience || "people like you").split(/[,.;(]| who | that /)[0];
  const diffs = (b.differentiators ?? []).filter(Boolean).map((d) => beat(d));
  while (diffs.length < 3) diffs.push(pick(["Made to last", "Done in days, not weeks", "Real people, real support"], diffs.length));
  return { name, topic, product: shortTopic(product, 5) || topic, audience: smartLower(words(aud, 4)), diffs: diffs.slice(0, 3) };
}

type Maker = (f: Facts, i: number) => Omit<Script, "format">;

const MAKERS: Record<ReelFormat, Maker> = {
  "problem-fix": (f, i) => {
    const hook = pick([`Still struggling with ${f.topic}?`, `Tired of bad ${f.topic}?`, `${cap(f.topic)} shouldn't be this hard`], i);
    return {
      title: `Fix ${f.topic} fast`,
      hook,
      captionLead: `If ${f.topic} keeps letting you down, here's the fix we use every day.`,
      scenes: [
        { headline: hook, voiceoverText: hook },
        { headline: "Here's the fix", subtext: f.diffs[0], voiceoverText: `Here's the fix: ${f.diffs[0].toLowerCase()}.` },
        { headline: f.diffs[1], voiceoverText: `${f.diffs[1]}.` },
        { headline: f.diffs[2], voiceoverText: `${f.diffs[2]}.` },
        { headline: "Try it this week", subtext: f.product, voiceoverText: "Try it this week." },
      ],
    };
  },
  "result-first": (f) => ({
    title: `The result first: ${f.topic}`,
    hook: `This is what ${f.topic} should look like`,
    captionLead: `Here's the result first, then exactly how ${f.name} gets there.`,
    scenes: [
      { headline: `This is what ${f.topic} should look like`, voiceoverText: `This is what ${f.topic} should look like.` },
      { headline: "How we got here", subtext: f.diffs[0], voiceoverText: `How? ${f.diffs[0]}.` },
      { headline: f.diffs[1], voiceoverText: `${f.diffs[1]}.` },
      { headline: f.diffs[2], voiceoverText: `And ${f.diffs[2].toLowerCase()}.` },
      { headline: "Want the same?", subtext: f.product, voiceoverText: "Want the same?" },
    ],
  }),
  mistakes: (f) => ({
    title: `3 ${f.topic} mistakes`,
    hook: `3 ${f.topic} mistakes costing you`,
    captionLead: `Most people make the same three mistakes with ${f.topic}. Number three is the expensive one.`,
    scenes: [
      { headline: `3 ${f.topic} mistakes costing you`, voiceoverText: `Three ${f.topic} mistakes that are costing you.` },
      { headline: "1. Buying on price alone", voiceoverText: "One: buying on price alone." },
      { headline: "2. Skipping the details", voiceoverText: "Two: skipping the details that matter." },
      { headline: "3. Leaving it too late", voiceoverText: "Three: leaving it until it's too late." },
      { headline: `The ${f.name} way`, bullets: f.diffs, voiceoverText: `Here's how ${f.name} does it.` },
    ],
  }),
  "myth-fact": (f) => ({
    title: `The ${f.topic} myth`,
    hook: `The ${f.topic} myth you still believe`,
    captionLead: `One myth about ${f.topic} keeps costing people. Here's the truth.`,
    scenes: [
      { headline: `The ${f.topic} myth you still believe`, voiceoverText: `There's a ${f.topic} myth you probably still believe.` },
      { headline: "Myth: good costs a fortune", voiceoverText: "Myth: good costs a fortune." },
      { headline: "Fact:", subtext: f.diffs[0], voiceoverText: `Fact: ${f.diffs[0].toLowerCase()}.` },
      { headline: f.diffs[1], voiceoverText: `${f.diffs[1]}.` },
      { headline: "Now you know", subtext: f.product, voiceoverText: "Now you know." },
    ],
  }),
  pov: (f) => ({
    title: `POV: ${f.topic} done right`,
    hook: `POV: you finally got ${f.topic} right`,
    captionLead: `That feeling when ${f.topic} finally just works.`,
    scenes: [
      { headline: `POV: you finally got ${f.topic} right`, voiceoverText: "" },
      { headline: f.diffs[0], voiceoverText: "" },
      { headline: f.diffs[1], voiceoverText: "" },
      { headline: f.diffs[2], voiceoverText: "" },
      { headline: "Your turn", subtext: f.product, voiceoverText: "" },
    ],
  }),
  callout: (f) => ({
    title: `For ${f.audience}`,
    hook: `If you're ${f.audience.replace(/^(a|an|the) /, "")}, watch this`,
    captionLead: `Made for ${f.audience}. If that's you, this one is for you.`,
    scenes: [
      { headline: `${cap(f.audience)}, this is for you`, voiceoverText: `${cap(f.audience)}, this one is for you.` },
      { headline: f.diffs[0], voiceoverText: `${f.diffs[0]}.` },
      { headline: f.diffs[1], voiceoverText: `${f.diffs[1]}.` },
      { headline: f.diffs[2], voiceoverText: `${f.diffs[2]}.` },
      { headline: `Meet ${f.name}`, subtext: f.product, voiceoverText: `Meet ${f.name}.` },
    ],
  }),
  offer: (f) => ({
    title: `${cap(f.topic)}: what you get`,
    hook: `Here's everything you get with ${f.topic}`,
    captionLead: `Everything that comes with ${f.product}, in 15 seconds.`,
    scenes: [
      { headline: `Everything you get with ${f.topic}`, voiceoverText: `Here's everything you get.` },
      { headline: f.diffs[0], voiceoverText: `${f.diffs[0]}.` },
      { headline: f.diffs[1], voiceoverText: `${f.diffs[1]}.` },
      { headline: f.diffs[2], voiceoverText: `${f.diffs[2]}.` },
      { headline: "Don't wait on this", subtext: f.product, voiceoverText: "Don't wait on this one." },
    ],
  }),
  "behind-scenes": (f) => ({
    title: `How we make ${f.topic}`,
    hook: `What really goes into ${f.topic}`,
    captionLead: `A fast look at what really goes into ${f.topic} at ${f.name}.`,
    scenes: [
      { headline: `What really goes into ${f.topic}`, voiceoverText: `What really goes into ${f.topic}?` },
      { headline: f.diffs[0], voiceoverText: `${f.diffs[0]}.` },
      { headline: f.diffs[1], voiceoverText: `${f.diffs[1]}.` },
      { headline: f.diffs[2], voiceoverText: `${f.diffs[2]}.` },
      { headline: "Made for you", subtext: f.product, voiceoverText: "Made for you." },
    ],
  }),
};

/** Script number i for a brand, rotating through the allowed formats (empty = all). */
export function heuristicScript(brain: BrandBrain, brandName: string, i: number, formats: ReelFormat[] = []): Script {
  const list = formats.length ? formats : REEL_FORMATS.map((f) => f.id);
  const format = pick(list, i);
  const f = facts(brain, brandName, Math.floor(i / list.length) + i);
  return { format, ...MAKERS[format](f, i) };
}
