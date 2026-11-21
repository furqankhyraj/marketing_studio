// Copy craft shared by the planner, the hook scorer and the MCP tools:
//  - HOOK_FORMULAS: 26 proven hook shapes (used as templates and to name the shape of a given hook)
//  - weak openers: "Hey guys, in this video…" gives the viewer no reason to stay and scores at the floor
//  - lintCopy(): phrases that make a post read as machine-written ("it's not X, it's Y", "game-changer"…)
//  - REEL_STRUCTURE / COPY_RULES: appended to the LLM prompts so the first draft already follows them

export interface HookFormula {
  id: string;
  name: string;
  pattern: string;                              // the shape, with <placeholders>
  make: (topic: string, brand: string) => string;
  detect?: RegExp;
}

export const HOOK_FORMULAS: HookFormula[] = [
  { id: "dont-until", name: "Don't … until", pattern: "Don't <do the usual thing> until you <see this>", make: (t) => `Don't start ${t} until you see this`, detect: /^(don'?t|do not|never)\b.*\b(until|before|unless)\b/i },
  { id: "nobody-tells", name: "Nobody tells you", pattern: "Nobody tells you this about <topic>", make: (t) => `Nobody tells you this about ${t}`, detect: /\b(nobody|no one)\b.*\b(tells?|talks?|told)\b/i },
  { id: "mistakes", name: "Costly mistakes", pattern: "<N> <topic> mistakes costing you <something>", make: (t) => `3 ${t} mistakes costing you money`, detect: /\b\d+\b.*\bmistakes?\b/i },
  { id: "still-struggling", name: "Pain question", pattern: "Still struggling with <topic>?", make: (t) => `Still struggling with ${t}? Watch this`, detect: /^(still|tired of|struggling|sick of)\b/i },
  { id: "pov", name: "POV", pattern: "POV: you finally <result>", make: (t) => `POV: you finally got ${t} right`, detect: /^pov\b/i },
  { id: "callout", name: "Audience callout", pattern: "If you <are this person>, stop scrolling", make: (t) => `If ${t} matters to you, stop scrolling`, detect: /^(if you|if your|for anyone|to every)\b|\bstop scrolling\b/i },
  { id: "wish-i-knew", name: "Wish I knew", pattern: "The <topic> trick I wish I knew sooner", make: (t) => `The ${t} trick I wish I knew sooner`, detect: /\bwish (i|we)('d| had)? (knew|known)\b/i },
  { id: "before-you", name: "Before you", pattern: "Before you <do it>, watch this", make: (t) => `Before you try ${t}, watch this`, detect: /^before you\b/i },
  { id: "stop-doing", name: "Stop doing", pattern: "Stop <doing it this way>", make: (t) => `Stop doing ${t} like this`, detect: /^stop\b/i },
  { id: "myth", name: "Myth", pattern: "The <topic> myth everyone still believes", make: (t) => `The ${t} myth everyone still believes`, detect: /\b(myth|lie|lied)\b/i },
  { id: "what-changed", name: "Result first", pattern: "What changed when I fixed <topic>", make: (t) => `What changed when I fixed my ${t}`, detect: /^(what (changed|happened)|how (i|we))\b/i },
  { id: "list-today", name: "Usable list", pattern: "<N> <topic> ideas you can use today", make: (t) => `5 ${t} ideas you can use today`, detect: /^\d+\b.*\b(ideas?|ways|tips|steps|things|tools|skills)\b/i },
  { id: "seconds", name: "Time bound", pattern: "<topic> in <N> seconds", make: (t) => `${cap(t)} explained in 30 seconds`, detect: /\bin \d+ (seconds?|minutes?|days?)\b/i },
  { id: "works-vs-flops", name: "Comparison", pattern: "<topic>: what works vs what flops", make: (t) => `${cap(t)}: what works vs what flops`, detect: /\bvs\.?\b|\bversus\b/i },
  { id: "pros-secret", name: "Insider secret", pattern: "The <topic> secret pros don't share", make: (t) => `The ${t} secret pros don't share`, detect: /\bsecrets?\b/i },
  { id: "why-not-working", name: "Why it fails", pattern: "Why your <topic> isn't working", make: (t) => `Why your ${t} isn't working`, detect: /^why (your|you|my|most)\b/i },
  { id: "gets-ignored", name: "This is why", pattern: "This is why your <topic> gets ignored", make: (t) => `This is why your ${t} gets ignored`, detect: /^this is (why|how)\b/i },
  { id: "last-one", name: "Open loop", pattern: "The last <topic> tip matters most", make: (t) => `The last ${t} tip matters most`, detect: /\b(the last one|number \d+ (is|will)|wait for|until the end)\b/i },
  { id: "warning", name: "Warning", pattern: "Warning: this <topic> habit is hurting you", make: (t) => `Warning: this ${t} habit is hurting you`, detect: /^warning\b/i },
  { id: "a-or-b", name: "A or B", pattern: "<topic>: A or B? Most pick wrong", make: (t) => `${cap(t)}: A or B? Most people pick wrong`, detect: /\b(a or b|this or that|which one)\b/i },
  { id: "you-vs", name: "You vs them", pattern: "You vs the person who mastered <topic>", make: (t) => `You vs the person who mastered ${t}`, detect: /^you vs\b/i },
  { id: "one-change", name: "One simple change", pattern: "One simple change that fixes <topic>", make: (t) => `One simple change that fixes ${t}`, detect: /\b(one|1) (simple |small |tiny )?(change|trick|trigger|thing|rule)\b/i },
  { id: "real-cost", name: "Real cost", pattern: "What bad <topic> really costs you", make: (t) => `What bad ${t} really costs you`, detect: /\bcosts? you\b/i },
  { id: "nobody-talking", name: "Why is nobody", pattern: "Why is nobody talking about <topic>?", make: (t) => `Why is nobody talking about ${t}?`, detect: /^why is (nobody|no one)\b/i },
  { id: "steal-this", name: "Steal this", pattern: "Steal this <topic> checklist", make: (t) => `Steal this ${t} checklist`, detect: /^(steal|copy|save) (this|my)\b/i },
  { id: "switching", name: "Everyone's switching", pattern: "Why everyone's switching to <brand> for <topic>", make: (t, b) => `Why everyone's switching to ${b} for ${t}`, detect: /\bswitch(ing|ed)? to\b/i },
];

function cap(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export const formulaOf = (text: string): HookFormula | undefined => HOOK_FORMULAS.find((f) => f.detect?.test(text.trim()));

/** Openers that spend the first second on the creator instead of the viewer. */
const WEAK_OPENER =
  /^(hey|hi|hello|yo|what'?s up|welcome( back)?|good (morning|evening|afternoon)|assalam|salam)\b|^(so|okay|ok|alright)[, ]+(today|guys|in this)|\bin (this|today'?s) (video|reel|post)\b|\btoday (i|we)('m| am|'re| are|'ll| will)? ?(going to|gonna|want to|will)?\b.*\b(talk|show|share|tell|discuss)\b|^my name is\b|^(let me|i want to|i'm going to|i am going to) (tell|show|talk|share)\b/i;

export const isWeakOpener = (text: string) => WEAK_OPENER.test(text.trim());

// ---------------------------------------------------------------- AI tells
export interface CopyIssue {
  phrase: string;   // what was found
  why: string;      // what to do instead
}

const TELLS: { re: RegExp; why: string }[] = [
  { re: /\b(it'?s|this is|that'?s|they'?re|we'?re) not (just |only |about )*[^.,;:!?\n]{1,45}[,;:—-]+\s*(it'?s|this is|that'?s|they'?re|we'?re)\b[^.!?\n]{0,40}/gi, why: `the "it's not X, it's Y" frame: say what it is, directly` },
  { re: /\bnot (just|only)\b[^.!?\n]{1,50}\bbut( also)?\b/gi, why: `"not just X but Y": state Y` },
  { re: /—/g, why: "em dash: use a full stop or a comma" },
  { re: /\bgame[- ]?chang(er|ing)\b/gi, why: "say what actually changes" },
  { re: /\b(unlock|unleash|elevate|supercharge|revolutioni[sz]e|skyrocket|turbocharge)(s|d|ing|es)?\b/gi, why: "hype verb: name the concrete result" },
  { re: /\b(delve|tapestry|testament|realm|embark|seamless(ly)?|cutting[- ]edge|robust|leverage|harness|holistic|synergy|paradigm)\b/gi, why: "word people only read in machine-written copy" },
  { re: /\bin today'?s (fast[- ]paced|digital|modern|competitive)\b[^.!?\n]{0,20}/gi, why: "throat-clearing opener: start with the point" },
  { re: /\b(look no further|say goodbye to|take [^.!?\n]{1,30} to the next level|the best part\?|here'?s the thing|let'?s (dive|delve)( in| into)?|dive (deep )?into|picture this|imagine a world|ever wondered|buckle up|without further ado)\b/gi, why: "stock phrase: cut it" },
  { re: /\bwhether you'?re\b[^.!?\n]{1,60}\bor\b/gi, why: `"whether you're X or Y": pick the one reader you mean` },
  { re: /\b(navigat(e|ing) the (world|landscape|complexit))|\b(ever[- ]evolving|ever[- ]changing)\b/gi, why: "filler: cut it" },
];

export function lintCopy(text: string): { clean: boolean; issues: CopyIssue[] } {
  const issues: CopyIssue[] = [];
  const seen = new Set<string>();
  const src = String(text ?? "");
  for (const t of TELLS) {
    for (const m of src.matchAll(t.re)) {
      const phrase = m[0].trim().slice(0, 80);
      const key = phrase.toLowerCase();
      if (!phrase || seen.has(key)) continue;
      seen.add(key);
      issues.push({ phrase, why: t.why });
    }
  }
  return { clean: issues.length === 0, issues };
}

// ---------------------------------------------------------------- prompt rules
export const COPY_RULES = `Copy rules (strict):
- The hook never opens with a greeting or an announcement ("Hey guys", "Welcome back", "In this video", "Today I'm going to"). Open on the viewer's problem, a number, a claim or a question.
- Sound like a person. Never write: "it's not X, it's Y", "not just X but Y", em dashes, "game-changer", "unlock", "unleash", "elevate", "supercharge", "delve", "seamless", "leverage", "in today's fast-paced world", "look no further", "here's the thing", "take it to the next level", "whether you're X or Y".
- Short sentences. Concrete nouns and real numbers from the brand brain only (never invented).`;

export const REEL_STRUCTURE = `Reel structure: hook (stops the scroll) → promise (what they get by the end) → value → open loop ("the last one matters most") → value → open loop → value → CTA.
Keep at least one open loop before the middle so viewers have a reason to stay; pay every loop off before the CTA. A numbered reel says the count in the hook ("5 tools…") so viewers track progress.`;
