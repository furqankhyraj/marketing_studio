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
  // Notes for whoever writes the hook (owner, planner, LLM). Advice only: nothing scores or checks against them.
  bestFor: string;                              // the kind of post this shape suits
  trap: string;                                 // how this hook gets ruined
  example: string;                              // a filled-in example, in Studio's own words
}

export const HOOK_FORMULAS: HookFormula[] = [
  { id: "dont-until", name: "Don't … until", pattern: "Don't <do the usual thing> until you <see this>", make: (t) => `Don't start ${t} until you see this`, detect: /^(don'?t|do not|never)\b.*\b(until|before|unless)\b/i,
    bestFor: "a step people rush into: buying gear, signing up, starting a course", trap: `"until you see this" points at nothing: the next scene has to show the thing straight away, or the line reads as bait`, example: "Don't buy a ring light until you see this setup" },
  { id: "nobody-tells", name: "Nobody tells you", pattern: "Nobody tells you this about <topic>", make: (t) => `Nobody tells you this about ${t}`, detect: /\b(nobody|no one)\b.*\b(tells?|talks?|told)\b/i,
    bestFor: "something the owner learned doing the work that outsiders rarely hear", trap: "what follows is a tip everyone already knows; promising a secret makes an ordinary tip land worse", example: "Nobody tells you how long sourdough really needs to rest" },
  { id: "mistakes", name: "Costly mistakes", pattern: "<N> <topic> mistakes costing you <something>", make: (t) => `3 ${t} mistakes costing you money`, detect: /\b\d+\b.*\bmistakes?\b/i,
    bestFor: "beginners checking their own work; list reels with one mistake per scene", trap: "the cost stays vague, or the count in the hook doesn't match the number of scenes", example: "3 pricing mistakes costing Etsy sellers their margin" },
  { id: "still-struggling", name: "Pain question", pattern: "Still struggling with <topic>?", make: (t) => `Still struggling with ${t}? Watch this`, detect: /^(still|tired of|struggling|sick of)\b/i,
    bestFor: "a problem the audience runs into every week", trap: "the reel names the pain and then lectures: the fix has to start in scene 2, or the viewer feels told off and leaves", example: "Still struggling to get your toddler to sleep?" },
  { id: "pov", name: "POV", pattern: "POV: you finally <result>", make: (t) => `POV: you finally got ${t} right`, detect: /^pov\b/i,
    bestFor: "the moment after it works, a product in use, a scene the viewer recognises", trap: `the picture doesn't match the label: "POV" over a talking head shows nothing from the viewer's side`, example: "POV: your first batch of candles actually sold out" },
  { id: "callout", name: "Audience callout", pattern: "If you <are this person>, this one is for you", make: (t) => `If you care about ${t}, this one is for you`, detect: /^(if you|if your|for anyone|to every)\b|\bstop scrolling\b/i,
    bestFor: "a narrow audience you can name in a few words (new teachers, first-time founders)", trap: `calling out everyone ("if you want to grow") so nobody feels named, or tacking on a stock line like "stop scrolling"`, example: "If you teach Year 6 maths, this one is for you" },
  { id: "wish-i-knew", name: "Wish I knew", pattern: "The <topic> trick I wish I knew sooner", make: (t) => `The ${t} trick I wish I knew sooner`, detect: /\bwish (i|we)('d| had)? (knew|known)\b/i,
    bestFor: "the owner's own lessons and behind-the-scenes stories", trap: `the "trick" is generic: it has to be something the owner really learned, ideally with when it happened`, example: "The glazing trick I wish I knew in my first year" },
  { id: "before-you", name: "Before you", pattern: "Before you <do it>, watch this", make: (t) => `Before you try ${t}, watch this`, detect: /^before you\b/i,
    bestFor: "a decision just before someone pays or commits", trap: `"watch this" with no stake: say what goes wrong if they skip it`, example: "Before you hire a wedding photographer, ask this one question" },
  { id: "stop-doing", name: "Stop doing", pattern: "Stop <doing it this way>", make: (t) => `Stop doing ${t} like this`, detect: /^stop\b/i,
    bestFor: "a common habit with a better way you can show right after", trap: "scolding without showing the replacement, or calling out a habit that isn't actually common", example: "Stop posting your prices in the comments" },
  { id: "myth", name: "Myth", pattern: "The <topic> myth everyone still believes", make: (t) => `The ${t} myth everyone still believes`, detect: /\b(myth|lie|lied)\b/i,
    bestFor: "correcting a belief with proof the brand can put on screen", trap: "the myth is one nobody really holds, or the correction comes with no proof", example: "The protein myth most gym beginners still believe" },
  { id: "what-changed", name: "Result first", pattern: "What changed when I fixed <topic>", make: (t) => `What changed when I fixed my ${t}`, detect: /^(what (changed|happened)|how (i|we))\b/i,
    bestFor: "a real before and after the brand can show", trap: "showing the result without the change that caused it, or a result that isn't in the brand brain", example: "What changed when we stopped discounting every Friday" },
  { id: "list-today", name: "Usable list", pattern: "<N> <topic> ideas you can use today", make: (t) => `5 ${t} ideas you can use today`, detect: /^\d+\b.*\b(ideas?|ways|tips|steps|things|tools|skills)\b/i,
    bestFor: "practical tips people save for later", trap: "padding the list to reach the number: fewer strong items beat a long weak list", example: "5 lunchbox ideas you can make in ten minutes" },
  { id: "seconds", name: "Time bound", pattern: "<topic> in <N> seconds", make: (t) => `${cap(t)} explained in 30 seconds`, detect: /\bin \d+ (seconds?|minutes?|days?)\b/i,
    bestFor: "one idea explained quickly", trap: "the reel runs well past the time it promised: keep the promise or drop the number", example: "Compound interest explained in 30 seconds" },
  { id: "works-vs-flops", name: "Comparison", pattern: "<topic>: what works vs what flops", make: (t) => `${cap(t)}: what works vs what flops`, detect: /\bvs\.?\b|\bversus\b/i,
    bestFor: "side-by-side demos where the difference is visible", trap: "both sides look the same on screen: the difference has to show with the sound off", example: "Product photos: what works vs what flops" },
  { id: "pros-secret", name: "Insider secret", pattern: "The <topic> secret pros don't share", make: (t) => `The ${t} secret pros don't share`, detect: /\bsecrets?\b/i,
    bestFor: "trade knowledge that outsiders genuinely don't see", trap: "calling public information a secret: people in the trade will say so in the comments", example: "The plating secret restaurant chefs rarely mention" },
  { id: "why-not-working", name: "Why it fails", pattern: "Why your <topic> isn't working", make: (t) => `Why your ${t} isn't working`, detect: /^why (your|you|my|most)\b/i,
    bestFor: "diagnosing a common failure the viewer has right now", trap: "listing causes without helping the viewer work out which one is theirs", example: "Why your sourdough isn't rising" },
  { id: "gets-ignored", name: "This is why", pattern: "This is why your <topic> gets ignored", make: (t) => `This is why your ${t} gets ignored`, detect: /^this is (why|how)\b/i,
    bestFor: "explaining a result the viewer can see (no replies, no views, no sales)", trap: "blaming the viewer: frame it as a cause they can fix today", example: "This is why your cover letter gets ignored" },
  { id: "last-one", name: "Open loop", pattern: "The last <topic> tip matters most", make: (t) => `The last ${t} tip matters most`, detect: /\b(the last one|number \d+ (is|will)|wait for|until the end)\b/i,
    bestFor: "list reels where the final item really is the strongest", trap: "the last item is the weakest: people who waited feel cheated and skip the next reel", example: "The last tip matters most, wait for it" },
  { id: "warning", name: "Warning", pattern: "Warning: this <topic> habit is hurting you", make: (t) => `Warning: this ${t} habit is hurting you`, detect: /^warning\b/i,
    bestFor: "money, safety or health risks the brand can back with a fact", trap: "alarm over something minor, or a warning the brand can't support (check claimsToAvoid)", example: "Warning: this charging habit wears out your battery" },
  { id: "a-or-b", name: "A or B", pattern: "<topic>: A or B? Most pick wrong", make: (t) => `${cap(t)}: A or B? Most people pick wrong`, detect: /\b(a or b|this or that|which one)\b/i,
    bestFor: "two options the audience really argues about; good for comments", trap: "the answer is obvious, or the reel never gives one", example: "Matte or glossy prints: which one sells better?" },
  { id: "you-vs", name: "You vs them", pattern: "You vs the person who mastered <topic>", make: (t) => `You vs the person who mastered ${t}`, detect: /^you vs\b/i,
    bestFor: "the gap between a beginner habit and an expert one, told with humour", trap: `mocking the viewer: the "you" side should feel familiar, not stupid`, example: "You vs the baker who has done this for twenty years" },
  { id: "one-change", name: "One simple change", pattern: "One simple change that fixes <topic>", make: (t) => `One simple change that fixes ${t}`, detect: /\b(one|1) (simple |small |tiny )?(change|trick|trigger|thing|rule)\b/i,
    bestFor: "a single fix with an effect you can show", trap: "the one change turns into five, or it's called simple when it isn't", example: "One small change that got our emails real replies" },
  { id: "real-cost", name: "Real cost", pattern: "What bad <topic> really costs you", make: (t) => `What bad ${t} really costs you`, detect: /\bcosts? you\b/i,
    bestFor: "hidden costs, in money or time, the brand can state honestly", trap: "made-up figures: use numbers from the brand brain, or talk about time and effort instead", example: "What a cheap roof really costs you in five years" },
  { id: "nobody-talking", name: "Why is nobody", pattern: "Why is nobody talking about <topic>?", make: (t) => `Why is nobody talking about ${t}?`, detect: /^why is (nobody|no one)\b/i,
    bestFor: "something genuinely overlooked in the niche", trap: "the topic is discussed everywhere, so the line sounds like a stock phrase: use it only when it's true, and name the thing plainly", example: "Why is nobody talking about rice water for houseplants?" },
  { id: "steal-this", name: "Steal this", pattern: "Steal this <topic> checklist", make: (t) => `Steal this ${t} checklist`, detect: /^(steal|copy|save) (this|my)\b/i,
    bestFor: "templates, checklists and scripts worth saving", trap: "nothing to take away: the checklist has to stay on screen long enough to screenshot", example: "Steal this packing checklist for your first market stall" },
  { id: "switching", name: "Everyone's switching", pattern: "Why everyone's switching to <brand> for <topic>", make: (t, b) => `Why everyone's switching to ${b} for ${t}`, detect: /\bswitch(ing|ed)? to\b/i,
    bestFor: "a change of tool or method the brand has real evidence for", trap: `"everyone" usually isn't true and it reads as an ad: give the real reason people move`, example: "Why our students are switching to evening classes" },
];

function cap(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export const formulaOf = (text: string): HookFormula | undefined => HOOK_FORMULAS.find((f) => f.detect?.test(text.trim()));

/** Openers that spend the first second on the creator instead of the viewer. */
const WEAK_OPENER =
  /^(hey|hi|hello|yo|what'?s up|welcome( back)?|good (morning|evening|afternoon)|assalam|salam)\b|^(so|okay|ok|alright)[, ]+(today|guys|in this)|\bin (this|today'?s) (video|reel|post)\b|\btoday (i|we)('m| am|'re| are|'ll| will)? ?(going to|gonna|want to|will)?\b.*\b(talk|show|share|tell|discuss)\b|^my name is\b|^(let me|i want to|i'm going to|i am going to) (tell|show|talk|share)\b/i;

export const isWeakOpener = (text: string) => WEAK_OPENER.test(text.trim());

/** Spoken numbers and money/size words ("twenty grand", "half", "a million dollars", "ten percent"). English only:
 *  Roman Urdu numbers ("do", "teen", "char") are everyday words too, so they are left out, and so is "one"
 *  ("no one", "the one"). */
const SPOKEN_NUMBER =
  /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|dozens?|half|quarter|double|triple|twice|grand|dollars?|bucks|pounds|euros?|rupees?|percent|per cent)\b/i;

/** True when the text says a number: digits (Western, Arabic or Persian), a currency or % sign, or a spoken number. */
export const hasNumber = (text: string) => /[0-9\u0660-\u0669\u06F0-\u06F9$£€₹%]/.test(text) || SPOKEN_NUMBER.test(text);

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

export const REEL_STRUCTURE = `Reel structure (default): show, don't explain.
- Scene 1 sells: a hook that names the result or the problem, with the proof already visible (the product in use, the finished work, a before → after, a real screen). The viewer should see why it matters with the sound off.
- Then more proof, not a lecture: each scene shows one thing happening. On-screen text is short (a few words per scene); narration is optional and brief, and a music-led reel with no narration is fine when the pictures carry it.
- One clear CTA at the end (one ask, not three).
Other shapes, used only when they suit the post better: a numbered list ("3 ways…", say the count in the hook and keep it), an open loop (only if the last item really is the strongest; pay it off), a story (problem → turning point → result), myth vs fact, or a talking-head tip. Vary the shape across a plan; never make every reel a numbered "stay till the end" list.`;
