// Reel recipe: the owner's own rules for how generated reels look and move, set per brand in the app
// (Weekly plan → Reel recipe) so nobody has to edit code to change them. Read by the planner (scripts,
// pacing, style, opener, CTA) and carried onto each ReelSpec as render flags (hook punch, progress bar,
// punch zooms). Pure data + helpers: no server or React imports.

export type ReelPacing = "fast" | "standard" | "calm";
export type ReelOpenerMode = "auto" | "off" | "fakeout" | "loading" | "light" | "ink" | "message" | "prompt" | "beforeafter" | "realai" | "comment";
export type ReelFormat =
  | "problem-fix"     // name the pain, show the fix
  | "result-first"    // show the result, then how
  | "mistakes"        // N mistakes, one per scene
  | "myth-fact"       // myth → proof
  | "pov"             // POV: the moment it works
  | "callout"         // "If you are X, this is for you"
  | "offer"           // the offer, the proof, the deadline
  | "behind-scenes";  // how it is made

export interface ReelRecipe {
  pacing: ReelPacing;           // scene length: fast ≈ 1.5–2.2 s, standard ≈ 2.5–3.5 s, calm ≈ 3.5–4.5 s
  maxSeconds: number;           // longest reel the planner writes (opener and end card included), 10–60
  opener: ReelOpenerMode;       // pattern-break intro before scene 1: auto = every other reel
  hookPunch: boolean;           // scene 1: headline on screen in the first frames, zoom punch + flash
  progressBar: boolean;         // thin bar across the top that fills as the reel plays (keeps people watching)
  punchZooms: boolean;          // a quick zoom punch on every cut, like an editor's jump cut
  formats: ReelFormat[];        // shapes the planner rotates through; empty = all
  styles: string[];             // visual style ids allowed; empty = pick ones that fit the brand
  captionStyle: string;         // caption style id, or "auto" (bold word-by-word styles)
  cta?: { text: string; keyword?: string }; // the end-card ask; empty = from the brand brain
  realMusic?: boolean;
  stockPictures?: boolean;      // false = only the brand's own pictures (no internet stock); default on
  toolScreens?: boolean;        // reels about a tool get its own site's pictures and demo clips (scene 1 first); default on
  pictureGate?: number;         // 0.3-1: a reel waits outside Approvals until scene 1 and at least this share of its scenes show a real picture or clip (Studio fills the empty scenes itself first); empty = off
  drawnStories?: boolean;       // devotional brands: every reel is a drawn story in a world made for it, with running text, the source on screen and a share card (server/src/drawn-story.ts)
  musicVolume?: number;         // 0.05-1: music level under the voice for this brand's reels; empty = the level in Settings
  musicQuery?: string;          // with realMusic: what the music should sound like, as search words (e.g. "epic energetic trailer"); empty = from the reel's mood          // auto-music uses real recorded tracks (CC BY / CC0 from Openverse, credited in the caption) instead of Studio-made beds
}

export const REEL_FORMATS: { id: ReelFormat; name: string; description: string }[] = [
  { id: "problem-fix", name: "Problem → fix", description: "Name the pain in 1 second, then show the fix working." },
  { id: "result-first", name: "Result first", description: "Open on the result or the after, then show how it happened." },
  { id: "mistakes", name: "Mistakes", description: "3 mistakes, one per cut, the brand's way last." },
  { id: "myth-fact", name: "Myth vs fact", description: "A belief people hold, broken with proof on screen." },
  { id: "pov", name: "POV", description: "The viewer's moment when it finally works." },
  { id: "callout", name: "Audience callout", description: "Name exactly who it is for, then give them the reason." },
  { id: "offer", name: "Offer", description: "What they get, the proof, why now." },
  { id: "behind-scenes", name: "Behind the scenes", description: "How it is made, in fast cuts." },
];

export const DEFAULT_REEL_RECIPE: ReelRecipe = {
  pacing: "fast",
  maxSeconds: 22,
  opener: "auto",
  hookPunch: true,
  progressBar: true,
  punchZooms: true,
  formats: [],
  styles: [],
  captionStyle: "auto",
};

/** High-energy caption styles (big word-by-word captions) used when captionStyle is "auto". */
export const AUTO_CAPTION_STYLES = ["hustle-bold", "white-pill", "violet-pop", "brand-karaoke", "lime-round"];

/** Seconds for scene k (0 = the hook) at a pacing. */
export function sceneSeconds(pacing: ReelPacing, k: number): number {
  if (pacing === "calm") return k === 0 ? 2.6 : 4;
  if (pacing === "standard") return k === 0 ? 2.2 : 3;
  return k === 0 ? 1.6 : 2;
}

const PACINGS: ReelPacing[] = ["fast", "standard", "calm"];
const OPENERS: ReelOpenerMode[] = ["auto", "off", "fakeout", "loading", "light", "ink", "message", "prompt", "beforeafter", "realai", "comment"];
const FORMATS = new Set<string>(REEL_FORMATS.map((f) => f.id));

/** Fill in defaults and drop anything invalid (used for the stored value and for request bodies). */
export function normalizeReelRecipe(v: unknown): ReelRecipe {
  const x = (v && typeof v === "object" ? v : {}) as Record<string, any>;
  const d = DEFAULT_REEL_RECIPE;
  const bool = (b: unknown, def: boolean) => (typeof b === "boolean" ? b : def);
  const strs = (a: unknown) => (Array.isArray(a) ? [...new Set(a.map((s) => String(s).trim()).filter(Boolean))].slice(0, 20) : []);
  const ctaText = typeof x.cta?.text === "string" ? x.cta.text.trim().slice(0, 120) : "";
  const kw = typeof x.cta?.keyword === "string" ? x.cta.keyword.trim().toUpperCase().replace(/[^\p{L}\p{N}]/gu, "").slice(0, 16) : "";
  return {
    pacing: PACINGS.includes(x.pacing) ? x.pacing : d.pacing,
    maxSeconds: Math.max(10, Math.min(60, Math.round(Number(x.maxSeconds) || d.maxSeconds))),
    opener: OPENERS.includes(x.opener) ? x.opener : d.opener,
    hookPunch: bool(x.hookPunch, d.hookPunch),
    progressBar: bool(x.progressBar, d.progressBar),
    punchZooms: bool(x.punchZooms, d.punchZooms),
    formats: strs(x.formats).filter((f) => FORMATS.has(f)) as ReelFormat[],
    styles: strs(x.styles),
    captionStyle: typeof x.captionStyle === "string" && x.captionStyle.trim() ? x.captionStyle.trim() : "auto",
    ...(x.realMusic === true ? { realMusic: true } : {}),
    ...(x.stockPictures === false ? { stockPictures: false } : {}),
    ...(x.toolScreens === false ? { toolScreens: false } : {}),
    ...(Number(x.pictureGate) > 0 ? { pictureGate: Math.max(0.3, Math.min(1, Math.round(Number(x.pictureGate) * 100) / 100)) } : {}),
    ...(x.drawnStories === true ? { drawnStories: true } : {}),
    ...(Number(x.musicVolume) > 0 ? { musicVolume: Math.max(0.05, Math.min(1, Math.round(Number(x.musicVolume) * 100) / 100)) } : {}),
    ...(typeof x.musicQuery === "string" && x.musicQuery.trim() ? { musicQuery: x.musicQuery.replace(/\s+/g, " ").trim().slice(0, 60) } : {}),
    ...(ctaText ? { cta: { text: ctaText, ...(kw ? { keyword: kw } : {}) } } : {}),
  };
}

/** The recipe as instructions for the LLM that writes reel scripts. */
export function recipePrompt(r: ReelRecipe): string {
  const sec = sceneSeconds(r.pacing, 1);
  const formats = (r.formats.length ? REEL_FORMATS.filter((f) => r.formats.includes(f.id)) : REEL_FORMATS).map((f) => `${f.id} (${f.description})`);
  return `Owner's reel recipe (follow it):
- Pacing ${r.pacing}: scene 1 (the hook) ${sceneSeconds(r.pacing, 0)} s; other scenes about ${sec} s; the whole reel under ${r.maxSeconds} s including a 3 s end card. A new visual every cut.
- Hook (scene 1): readable in the first second with the sound off, <= 7 words, names a specific pain, result or audience. A pattern break or a bold claim the next scene proves. Never a greeting, the brand name, or "in this video".
- Every later scene: one beat, 2-6 words on screen, a concrete detail (a number, a product, a result), never filler like "Step 1" or "It starts with an idea".
- Narration (voiceoverText) is punchy: <= 10 words a scene and about ${Math.round((r.maxSeconds - 3) * 2.2)} words in total so the voice fits the length, spoken like a person, and scene 1's line hits the hook in the first 3 words.
- Last scene before the end card sets up the CTA (why act now).
- Rotate these formats across the plan: ${formats.join("; ")}.${r.cta ? `\n- End-card CTA: "${r.cta.text}".` : ""}`;
}
