// Shared contract types for Social MCP Studio.
// Pure types only (no runtime code, no imports) so every package can import this file.
// Import with:  import type { ... } from "../../shared/types.ts"  (adjust relative path)

export type ID = string; // nanoid-style string ids

// ---------- Brand ----------
export interface BrandColors {
  primary: string;    // hex, e.g. "#1E3A8A"
  secondary: string;
  accent: string;
  background: string;
  text: string;
}

export interface BrandBrain {
  summary: string;              // one paragraph: what the business does
  products: string[];           // what you sell
  audience: string;             // who it's for
  voice: string;                // tone of voice description
  niche: string;
  colors: BrandColors;
  fonts?: { heading?: string; body?: string };
  logoUrl?: string;             // http URL (local server /files/... or remote)
  scriptFonts?: ScriptFonts;    // the brand's own Urdu / Arabic font files (uploaded in Brand brain); default Lateef
  claimsToAvoid: string[];      // things the brand must never claim
  differentiators: string[];    // what makes them different
  ctas: string[];               // e.g. "Shop on Etsy — link in bio"
  keywords: string[];           // hashtags / SEO keywords (no #)
  contentPillars: string[];     // recurring themes
  competitors?: string[];       // similar creators/brands
  bestTimes?: string[];         // e.g. ["Tue 18:00","Thu 12:30","Sat 10:00"] local time
  language?: string;            // default "en". "ur" = Urdu script (Urdu voice + Lateef captions), "ur-roman" = Urdu voice, Roman Urdu (Latin) on-screen text/captions
  voiceProfile?: VoiceProfile;  // the owner-approved voice from their own reels (voice-profile.ts); prompts use it only once approved
  wordsWeKeep?: string[];       // words and names the owner uses on purpose: rewrite suggestions never suggest replacing them
  voiceStyle?: string;          // default delivery for narration, e.g. "calm, meditative, warm"
  voiceRoom?: boolean;          // default for the soft studio hall around the narration
  voiceId?: string;             // optional per-brand narration voice, a Google AI Studio voice "gemini:<Name>"; default: settings.voice / gemini:Algenib
}

/** How the owner really talks, from transcripts of their own reels, edited and approved by the owner. */
export interface VoiceProfile {
  sourceAssetIds: string[];     // the library videos it was made from (empty when made from pasted transcripts)
  wordsPerSec?: number;         // measured speaking rate from whisper word timings (absent when it couldn't be measured)
  wordsUsed: string[];          // words and phrases they actually say
  wordsNeverSaid: string[];     // words they would never use
  emoji: string[];              // emoji they use in captions (owner-filled; speech has none)
  swearing?: string;            // e.g. "never", "mild"
  pace?: string;                // e.g. "fast, short sentences"
  sampleLines: string[];        // short lines in their voice (no numbers or results)
  excerpts: string[];           // verbatim transcript excerpts the profile was based on
  proof: string[];              // proof the owner says they can use: owner-entered only, never filled from transcripts
  language?: string;
  by: "llm" | "heuristic" | "owner";
  createdAt: string;
  approvedAt?: string;          // set only by the owner approving it in Brand Brain
}

export interface Brand {
  id: ID;
  ownerId?: ID;                 // hosted Studio: the user this brand (and everything under it) belongs to
  name: string;
  website?: string;
  instagramHandle?: string;
  driveLink?: string;
  description?: string;         // "What your business does" free text
  brain?: BrandBrain;           // undefined until analysis has run
  voiceProfileDraft?: VoiceProfile; // a voice profile waiting for the owner to edit and approve; no prompt reads it
  analysisStatus: "idle" | "running" | "done" | "failed";
  analysisError?: string;
  libraryUrl?: string;          // JSON API of the brand's own verified content (e.g. https://azkaar.org/api/azkaar), read-only
  igConnected: boolean;         // token present (token itself is never returned by the API)
  igUserId?: string;
  igAuthMode?: "instagram_login" | "facebook_login"; // how the token was made: graph.instagram.com (default) or graph.facebook.com (Unified / Facebook Login)
  createdAt: string;            // ISO
  updatedAt: string;
}

/** One item of the brand's content library (server/src/library.ts): text and reference are used exactly as given. */
export interface LibraryItem {
  id: string;
  title: string;
  titleUr?: string;
  text: string;                 // e.g. the Arabic dhikr, with harakat
  translation?: string;         // Urdu when the library has it, else English
  translationEn?: string;
  reference?: string;           // as the library states it
  virtue?: string;
  tags: string[];               // purposes / kinds / times, e.g. "rizq", "protection", "zikr"
}

export interface Asset {
  id: ID;
  brandId: ID;
  kind: "image" | "video" | "audio";
  url: string;                  // http URL served by the server: http://localhost:4300/files/uploads/...
  path: string;                 // absolute local path
  originalName: string;
  mime: string;
  size: number;
  createdAt: string;
}

// ---------- Audit ----------
export interface Audit {
  id: ID;
  brandId: ID;
  summary: string;
  strengths: string[];          // "what your account does well"
  weaknesses: string[];         // "what holds it back"
  opportunities: string[];
  firstReels: { title: string; hook: string; why: string }[]; // first 3 reels we will make
  createdAt: string;
}

// ---------- Render specs (consumed by renderer) ----------
export interface MediaRef {
  src: string;                  // http(s) URL (renderer fetches it). Local files are exposed via server /files/...
  kind: "image" | "video";
  frame?: "phone";              // show the whole image inside a phone frame (app screenshots) instead of cropping it to fill
  durationSec?: number;         // video: the clip's own length; a longer scene plays it slower (down to 0.4x) instead of freezing
  startSec?: number;            // video: start this many seconds into the clip (one clip can give two different shots)
  mirror?: boolean;             // flip left-right (a reused clip reads as a new angle)
}

/** A paper cut-out object on an Explainer scene (a photo of the thing, white border, tape). */
export interface Sticker {
  query: string;                // what it shows, e.g. "kaaba", "old map of makkah" (stock search)
  label?: string;               // a short handwritten tag beside it, e.g. "13 Rajab"
  media?: MediaRef;             // the image found for it (an uploaded image can be set by hand)
}

export interface Scene {
  id: string;
  durationSec: number;          // 1.5 – 8 typical
  headline: string;             // big on-screen text
  subtext?: string;
  bullets?: string[];
  media?: MediaRef;
  mediaQuery?: string;          // the words the picture was searched with (planner); the picture library's shopping list reads it
  voiceoverText?: string;       // narration line for this scene (also used for captions)
  spoken?: { text: string; at: number }[]; // narration words with their second in the scene, set at render when the reel's runningText is on
  captionText?: string;         // optional on-screen caption text when it differs from voiceoverText (e.g. Roman Urdu transliteration of Urdu-script narration)
  stickers?: Sticker[];         // Explainer (vox) style: 1-3 objects shown as paper cut-out stickers that pop in
  counter?: string;             // repetition counter shown under the text, e.g. "6 / 10" (dhikr "say it with me" reels)
  backdrop?: "storm-calm";      // animated backdrop that tells the meaning (noor): a boat on a stormy sea that calms scene by scene
  panel?: ScenePanel;           // series-launch / highlighter (HyperFrames) or film info shot: the graphic this scene shows instead of a plain headline
  sfx?: SceneSfx[];             // film sound design: cues placed in this scene (replace the default whoosh on its cut)
  demo?: SceneDemo;             // the scene plays a video effect on its own picture (a reel that teaches the effect shows it)
}

/** A video effect the scene plays on its media (shared/effect-demos.ts lists them). */
export interface SceneDemo {
  effect: "speed-ramp" | "whip-pan" | "match-cut" | "dolly-zoom" | "rack-focus" | "freeze-frame" | "crash-zoom";
  media2?: MediaRef;            // the second shot (whip-pan lands on it, match-cut cuts to it, rack-focus shows it in front)
  mediaQuery2?: string;         // the words it was searched with
  label?: string;               // chip text; default = the effect's name
}

/** Synthesized sound kinds a scene can cue (server/src/sfx.ts). drone/wind are beds that last `len` seconds (default: to the scene's end). */
export type SceneSfxKind = "whoosh" | "pop" | "tick" | "impact" | "riser" | "drip" | "click" | "chime" | "blip" | "heartbeat" | "drone" | "wind" | "boom"
  | "swipe" | "typing" | "notify" | "cash" | "shutter" | "sparkle"; // real recordings (sfx-library.ts), synthesized stand-ins when offline
export interface SceneSfx {
  kind: SceneSfxKind;
  at?: number;                  // seconds from the scene's start (negative = from its end); riser/boom/impact land here. Default 0
  len?: number;                 // seconds: drone/wind bed length, riser build-up, heartbeat run (repeats every ~0.95 s)
  gain?: number;                // 0..2 multiplier
  pan?: number;                 // -1..1
}

/**
 * A motion-graphic panel for the series-launch template (creator "Day N" series reels): the scene's point told as UI.
 *  - "day":     flip-clock "DAY N" title
 *  - "chips":   items stack in as glowing chips, one per beat (e.g. Soch / Tools / Clients)
 *  - "grid":    a wall of the brand's own work (scene media + items as images); label = caption above it
 *  - "stack":   an isometric block that grows one labelled layer per item (skills / steps)
 *  - "counter": a number counts from `from` to `to` (prefix/suffix e.g. "Rs ", " din"); `stamp` lands on it at the end
 *  - "feed":    a phone feed scrolls past fast and the brand's post stays ("follow" beat)
 *  - "comment": a comment box types the keyword, a DM toast confirms, items list what the DM holds
 * Highlighter template (a marker pen on a paper page) also reads:
 *  - "page":    a scripture / book page: `title` in a cartouche, items = lines ("text|ref"); every `mark` word gets highlighted
 *  - "counter": the number counts up while items ("text|ref") stack in as quote cards, each with its `mark` word highlighted
 *  - "names":   a list (items "name|tag"); the *accented* item gets highlighted, the others grey out with their tag stamped
 *  - "date":    a tear-off calendar: label = month, pages flip from `from` to `to` and the last date gets circled
 * Film style (long YouTube films, Remotion) draws these as info shots on a scene with no media (no image credits, no people):
 *  - "map":      a route over the Middle East to Pakistan (lon 20-80 E, lat 5-45 N); items = places in order, each
 *                "Name|lat,lon" or a known name (Makkah, Madinah, Karbala, Najaf, Kufa, Baghdad, Damascus, Jerusalem,
 *                Mashhad, Qom, Taif, Khaybar, Badr, Uhud, Cairo, Karachi, Lahore… also in Urdu); *Name* = the highlighted stop
 *  - "timeline": items "year|event" (max 6) appear along a line, right to left for Urdu; *year* = the one that matters
 *  - "counter":  a big gold number counts `from` → `to` (prefix / suffix, e.g. " سال"); label above, `stamp` lands at the end
 *  - "compare":  items "label|number" become bars sized to the largest; suffix after each number (" km"); *label* stands out
 * Property Plan style ("estate", also drawn by film) — property / construction shots, all code-drawn, brand accent colour:
 *  - "cityroute": an isometric 3D city; a route draws along the streets and a pin drops. items = [start, end] names (or just [end])
 *  - "explode":   a house's floors as isometric slabs that lift apart; items "Ground|Living, kitchen" (1-3, items[0] = the lowest floor)
 *  - "floorplan": wall lines draw on paper, the sheet turns blueprint blue, room names appear; items = room names (2-7),
 *                 title = sheet heading ("Level 1 · Living"), label = dimension under the plan ("12 m × 9 m")
 *  - "tower":     the middle building of a city rises in the accent colour; title = its tag ("Plot 24"); items "68 m²|Living area" stat cards (max 3)
 *  - "area":      a big number counts from → to with suffix (" m²", " gaz"); label above; items = level names whose outlines draw; stamp = small line below ("2 LEVELS")
 *  - "walk":      a dark street map, a route walks from items[0] (a landmark) to the place, which pops up as a photo card (scene media); last item = its caption
 * New-format HyperFrames templates: "news" = news-howto breaking card; "call" = pov-skit incoming call (title = caller);
 *  "split" = split-three app test (items "Name|url" then "Name|score", mark = winner, stamp = loser word).
 * Archive style (a typed 1947 letter that cuts to today):
 *  - "letter": aged paper; scene media becomes an old photo print, the headline types in on a typewriter, label = red
 *              rubber stamp above it ("KARACHI · 27 NOV 1947"), subtext = a translation line under the typed text
 *  - "screen": today: the paper turns away to a dark laptop screen showing the scene media; *words* glow in the accent
 *  - "flag":   the scene media full-bleed with a green grade and a code-drawn waving Pakistan flag; label = small line above
 *  (archive scenes with no panel are letters)
 * "Made with code" shots (estate style; creator / course reels):
 *  - "prompt":    a chat box; title = the prompt that types in, label = the app name ("Claude"), stamp = keyword chip that pops at the end ("Comment ANIMATION")
 *  - "dm":        a phone; items "them|text" / "me|text" arrive one by one (typing dots first); title = the sender's name
 *  - any estate panel can set code: true (its drawing code types in, then the shot opens out of it) and codeOut: true
 *    (the code takes the screen back at the scene's end, so a reel that opens with code loops seamlessly)
 * Chat skit template (HyperFrames "chat-skit"; one chat that keeps growing across scenes, then a brand reveal):
 *  - "chat":      title = the friend's name; items one message each, same "them|text" / "me|text" as "dm", plus
 *                 "them|img" / "me|vid" (scene media or img:/vid:<url>), "them|ai:<text>" (forwarded AI answer), "me|prompt:<text>"
 */
export interface ScenePanel {
  kind: "day" | "chips" | "grid" | "stack" | "counter" | "feed" | "comment" | "page" | "names" | "date" | "map" | "timeline" | "compare" | "cityroute" | "explode" | "floorplan" | "tower" | "area" | "walk" | "prompt" | "dm" | "letter" | "screen" | "flag" | "chat" | "news" | "call" | "split";
  items?: string[];             // chips / stack layers / comment DM list / grid image URLs
  label?: string;               // small mono label above the panel
  from?: number;
  to?: number;
  prefix?: string;
  suffix?: string;
  stamp?: string;               // counter: word stamped on the number ("FREE")
  title?: string;               // page: the heading in the cartouche (e.g. a surah name)
  mark?: string;                // page / counter: the word the marker highlights (Arabic matched without vowel marks)
  code?: boolean;               // estate: the shot's drawing code types in first, then the shot opens out of it
  codeOut?: boolean;            // estate: the code covers the shot again at the scene's end (loop back to a code opener)
}

/** A recurring series the reel belongs to (shown as a top bar "NAME · DAY N" and "Next · Day N+1" at the end). */
export interface SeriesRef {
  name: string;                 // "AI Creator Series"
  day: number;                  // 0, 1, 2…
}

export interface BrandStyleRef {
  name: string;
  handle?: string;              // "@saqqa.academy"
  colors: BrandColors;
  logoUrl?: string;
  fonts?: { heading?: string; body?: string };
  scriptFonts?: ScriptFonts;
  website?: string;             // shown on end cards, e.g. "azkaar.org"
}

/** Font files (http URLs of .ttf/.otf/.woff/.woff2) a brand uses for Arabic-script text in its reels and posts. */
export interface ScriptFonts {
  urdu?: string;                // every Urdu line (and Arabic too, when no arabic font is set)
  urduScale?: number;           // size-adjust in %, for fonts that run small (Lateef ≈ 130); default 100
  arabic?: string;              // Arabic dhikr / verses (lines written mostly with harakat, or posts in Arabic)
  arabicScale?: number;
}

// A hook opener played before scene 1 (the narration and captions start after it).
// Own designs (use these for what the brand posts):
//  - "fakeout": the reel appears to scroll away to the next post by itself, then snaps back: "Not yet." (pattern break)
//  - "beads":   the last beads of a tasbih slide across one at a time, each slower, the last one hesitates; the viewer
//               waits for the final count (33) and the dhikr lands with it (anticipation)
//  - "loading": a progress bar runs to 99% and stalls; a missing piece drops in and completes it (anticipation + payoff)
//  - "light":   a crack of light runs down a dark wall, opens, and the hook comes out of the light (stories / waqia)
//  - "ink":     the Arabic dhikr is traced in gold ink stroke by stroke, fills and shines; the line lands under it
//  - "message": a phone notification drops in ("Ammi: beta ye dua parh lo"), then opens into the reel (everyday duas)
// Creator / tech hooks:
//  - "prompt":      a prompt is typed into an AI chat box, Enter, and the result bursts out (tutorials, tools)
//  - "beforeafter": a slider wipes from the dull "before" to the AI "after" (transformations, edits)
//  - "realai":      a scan runs over an image, then the verdict stamp lands: "AI" (real-or-fake myths)
//  - "comment":     a viewer's comment ("How did you make this?") pops up and the reel answers it
// Quiz / curiosity hooks:
//  - "quiz":   a question card with 2–4 answer options; a finger taps the right one, it turns green (trivia, "did you know")
//  - "search": a query types itself into a search bar, suggestions drop in and one opens with its answer (curiosity)
// Studies of other creators' reels (kept as references, not for a brand's own feed):
//  - "countdown": a projectile creeps towards a target while a "frames to impact" counter runs down
//  - "spill": paint leaves a mock post, runs over the app chrome and lands on the hook headline
export interface ReelOpener {
  kind: "fakeout" | "beads" | "loading" | "light" | "ink" | "message" | "prompt" | "beforeafter" | "realai" | "comment" | "countdown" | "spill" | "quiz" | "search";
  durationSec?: number;         // fakeout 3–7 (4.2) · beads 4.5–10 (6.5) · loading 4.5–10 (6) · countdown 4.5–12 (7) · spill 3–8 (4.5)
  projectile?: "bullet" | "dart";               // countdown
  target?: "can" | "balloon" | "image";         // countdown ("image" shows media, e.g. the product or logo)
  media?: MediaRef;             // countdown target image, the picture inside the spill's post · prompt: the result · beforeafter / realai: the picture · comment: background
  before?: MediaRef;            // beforeafter: a separate "before" picture (a story's dark moment); absent = media shown dull
  count?: number;               // beads: the count the viewer waits for (default 33)
  label?: string;               // loading: what is loading ("LOADING YOUR AI CAREER") · beads: line under the count · countdown: counter label · message: sender · comment: who commented · beforeafter: the "before" chip
  reveal?: string;              // fakeout: the stamp ("Not yet.") · loading: the line shown while it is stuck · countdown: line 1 · message: a second nudge · realai: the verdict stamp ("AI") · beforeafter: the "after" chip
  payoff?: string;              // the line the opener ends on (fakeout / beads / loading / countdown)
  options?: string[];           // quiz: answer options (2–4) · search: suggestion rows (1–4)
  answer?: number;              // quiz: index of the right option · search: the suggestion that opens (default 0)
  text?: string;                // quiz: the question · search: the query typed · fakeout: the hook on the reel · beads: the dhikr / word that lands · loading: the missing piece · spill: headline · light: the hook · ink: the Arabic words · message: the message · prompt: the prompt typed · beforeafter / realai: the hook · comment: the comment
}

export interface ReelSpec {
  width: number;                // 1080
  height: number;               // 1920
  fps: number;                  // 30
  style: string;                // StyleMeta.id, e.g. "cinematic"
  captionStyle?: string;        // CaptionStyleMeta.id, e.g. "white-pill"; omit = none
  brand: BrandStyleRef;
  scenes: Scene[];
  cta?: { text: string; keyword?: string }; // final end card ("Comment GROW")
  music?: MusicRef;                          // background music (mixed + ducked under the voice by the server)
  musicOff?: boolean;                        // true = the user removed music; auto-music will not add any
  voiceover?: { src: string };               // http URL to full narration audio
  voice?: string;                            // per-post narration voice id (overrides brand/settings voice)
  voicePitch?: number;                       // semitones (-6..6) the narration is shifted in the mix, pace kept (e.g. -2 = deeper, softer)
  voiceRoom?: boolean;          // a soft studio hall around the voice, for slow devotional narration
  // Word-level caption timings (from whisper.cpp on the voiceover). When present, renderer uses these
  // instead of evenly spacing scene.voiceoverText words. Times are from the start of the video.
  captions?: { text: string; startMs: number; endMs: number }[];
  // When a voiceover exists, scene durations should already be stretched to fit the narration (server does this).
  language?: string;            // per-post override of brand.brain.language: "en" | "ur" | "ur-roman"
  opener?: ReelOpener;          // hook opener before scene 1
  sfxTransitions?: number;      // how many scene cuts get a whoosh/swipe (default 2; set from Settings at render)
  sfxPack?: number;             // sound-effect pack (picked per video so a brand's reels don't all whoosh alike); 0 = the original sounds
  sfxOff?: boolean;             // true = no sound effects (whooshes on scene changes, opener ticks/impact, CTA pop)
  // Retention effects (the brand's reel recipe sets them on planned reels; absent = off)
  hookPunch?: boolean;          // scene 1: headline lands in the first frames with a zoom punch + flash
  progressBar?: boolean;        // thin accent bar across the top that fills as the reel plays
  punchZooms?: boolean;         // quick zoom punch on every cut
  endCardOff?: boolean;         // no end card (a long video's chapters, except the last)
  renderScale?: number;         // 2 = laid out at 1920x1080 / 1080x1920, drawn at twice the pixels (4K); absent = 1. Saved on long video chapters only; for reels the render sets it from post.uhd
}

// Second render engine: HyperFrames (HTML + GSAP compositions → MP4, Apache-2.0).
// Lets Claude (via MCP) author a fully custom reel as HTML. Post.type "reel"/"story" may carry this spec.
// Long-form video (Post.type "video", YouTube): an ordered list of chapters. Each chapter is its own 16:9 reel post
// (Post.chapterOf = this post's id) rendered by the normal queue, so it gets the scene editor, frame preview and
// voice-over. When every chapter is rendered, the post itself is queued: the render worker joins the chapters
// (no picture re-encode) and lays one music bed under the whole video (server/src/longvideo.ts).
export interface LongVideoChapter {
  postId: ID;                   // the chapter's reel post
  title: string;                // shown as a YouTube chapter ("01:12 Wiladat")
  mediaUrl?: string;            // the chapter render the merge used (set when the merge is queued)
  startSec?: number;            // where it starts in the merged video (set by the merge)
  durationSec?: number;
}
export interface LongVideoSpec {
  engine: "long";
  width: number;                // 1920 (the layout; the chapters' renderScale makes the file 4K)
  height: number;               // 1080
  chapters: LongVideoChapter[];
  stage?: "chapters" | "merge"; // while rendering: chapters first, then the merge
  music?: MusicRef;             // one bed under the whole video (auto-picked when absent)
  musicOff?: boolean;
  tags?: string[];              // YouTube tags (keywords, spelling variants); the post's hashtags are added after them
}

// ---------- Drawn world (template "drawn-story": a new drawing per reel; rules and checks in shared/drawn-world.ts) ----------
export interface DrawnState {
  x?: number;                   // px moved from where it is drawn
  y?: number;
  scale?: number;
  rotate?: number;              // degrees, around the layer's origin
  opacity?: number;             // 0-1
  draw?: number;                // 0-1: how much of the layer's class="draw" lines is drawn
}
export type DrawnIdle = "sway" | "float" | "pulse" | "twinkle" | "drift";
export type DrawnEase = "smooth" | "out" | "in" | "spring" | "linear";
export type TextLook = "bare" | "paper" | "glass" | "ribbon";
export interface DrawnLayer {
  id: string;
  svg: string;                  // shapes on a 1080 x 1920 canvas
  origin?: [number, number];    // what it turns and grows around
  start?: DrawnState;
  idle?: DrawnIdle;             // small movement that never stops
}
export interface DrawnMove {
  scene: number;                // 1 = first scene
  layer: string;
  to: DrawnState;
  at?: number;                  // 0-1: when in the scene it starts
  dur?: number;                 // seconds
  ease?: DrawnEase;
}
export interface DrawnCamera {
  scene: number;
  x: number;                    // the point it looks at
  y: number;
  zoom: number;                 // 1 = whole picture
}
export interface DrawnWorld {
  name: string;                 // the place, e.g. "two houses and a rope bridge"
  device: string;               // how the story is told, e.g. "one thread mends a torn net"
  defs?: string;                // gradients, clip paths, masks
  layers: DrawnLayer[];         // back to front
  moves: DrawnMove[];
  camera?: DrawnCamera[];
  text: { look: TextLook; ink: string; panel: string; accent: string; low?: number[] }; // low: scenes whose text sits under the picture
}

export interface HtmlReelSpec {
  engine: "hyperframes";
  width: number;                // 1080
  height: number;               // 1920
  fps?: number;                 // 30
  durationSec: number;
  html: string;                 // full HyperFrames composition (index.html contents)
  template?: string;            // template id it was generated from, if any
  htmlHash?: string;            // sha1 of `html` as the template built it: same hash = not hand-edited, so it may be rebuilt from templateInput
  assets?: { name: string; src: string }[]; // http URLs downloaded next to index.html as ./assets/<name>
  brand?: BrandStyleRef;
  // Audio (muxed into the MP4 by the server after the HTML render)
  music?: MusicRef;
  musicOff?: boolean;
  // Narration audio. `segments` place slices of the narration file on the video timeline (template reels);
  // without segments the file plays from t=0.
  voiceover?: { src: string; segments?: { startMs: number; endMs: number; atMs: number }[] };
  voice?: string;               // per-post narration voice id
  voiceStyle?: string;          // how the voice delivers Urdu/English lines, e.g. "warm, heartfelt, unhurried" (Gemini 3.8+; Arabic dhikr keeps its own calm style)
  runningText?: boolean;        // the narration runs on screen word by word (zikr-film, recite-world)
  voicePitch?: number;          // semitones (-6..6) the narration is shifted in the mix, pace kept (e.g. -2 = deeper, softer)
  voiceRoom?: boolean;          // a soft studio hall around the voice, for slow devotional narration
  // Narration lines for custom HTML (no template): synthesized, concatenated and played from t=0.
  narration?: { id: string; text: string }[];
  // The input buildFromTemplate() used, so the server can re-time scenes to the narration and rebuild the HTML.
  templateInput?: { brand: BrandStyleRef; scenes: Scene[]; cta?: TemplateCta; durationSec?: number; series?: SeriesRef; world?: DrawnWorld };
}

/** End card of a template reel: "Comment KEYWORD", or (share: true, no keyword) "share this" as sadqa-e-jariya. */
export interface TemplateCta {
  text: string;
  keyword?: string;
  share?: boolean;
  benefit?: string;             // share card: why to send it, e.g. "whoever acts on it, you get the reward too"
  reference?: string;           // share card: the source of `benefit`
  voiceoverText?: string;       // spoken over the end card
  durationSec?: number;         // longer than the template's own end card (set from the voice)
}

// ---------- Music ----------
export interface MusicRef {
  src: string;                  // http URL (or /files URL) of the track
  volume?: number;              // 0–1 music level relative to the voice (default Settings.musicVolume)
  trackId?: string;             // MusicTrack.id it came from
  credit?: string;              // attribution, appended to the IG caption as "Music: <credit>"
  auto?: boolean;               // picked automatically (auto-music)
}

export interface MusicTrack {
  id: string;                   // "builtin:<mood>" | "library:<file>" | "asset:<assetId>"
  name: string;
  mood?: string;                // calm | lofi | upbeat | inspiring | cinematic | playful | elegant | focus
  energy?: number;              // 1–5
  source: "builtin" | "library" | "asset";
  url: string;                  // http URL (builtin tracks are generated on first request)
  durationSec?: number;
  license?: string;
  credit?: string;
  brandId?: ID;                 // asset tracks
}

export interface CarouselSlide {
  headline: string;
  body?: string;
  media?: MediaRef;
}

export interface CarouselSpec {
  width: number;                // 1080
  height: number;               // 1350
  style: string;
  brand: BrandStyleRef;
  slides: CarouselSlide[];      // 2–10
}

export interface StyleMeta {
  id: string;
  name: string;
  description: string;
  tags: string[];
  supports: ("reel" | "carousel" | "story")[];
  previewUrl?: string;          // optional thumbnail
}

export interface CaptionStyleMeta {
  id: string;
  name: string;
  description: string;
}

// ---------- Posts ----------
export type PostType = "reel" | "carousel" | "story" | "image" | "video"; // "image" = single 4:5 feed graphic (ImageSpec); "video" = long-form YouTube video (LongVideoSpec)
export type PostStatus =
  | "draft"              // idea/spec exists, not rendered
  | "rendering"
  | "ready"              // rendered, waiting for your yes
  | "changes_requested"  // user asked for a change; being remade
  | "approved"           // approved, waiting for its scheduled time
  | "publishing"
  | "posted"
  | "failed";

/** What people type to find a post, per platform. Words only: Studio adds them to the published text, no AI run. */
export interface PostSeo {
  keyword?: string;             // the main search phrase, as people type it (Urdu brands: Roman Urdu, e.g. "nazar ki dua")
  alt?: string[];               // up to 3 other ways people search the same thing (English, Urdu script, another spelling)
  ytTitle?: string;             // YouTube Shorts title, when the hook doesn't make a good one
}

export interface Post {
  id: ID;
  brandId: ID;
  type: PostType;
  status: PostStatus;
  title: string;
  hook: string;
  caption: string;              // Instagram caption (without hashtags)
  hashtags: string[];           // without '#'
  spec: ReelSpec | CarouselSpec | HtmlReelSpec | ImageSpec | PhotoSpec | VideoAsIsSpec | LongVideoSpec; // PhotoSpec = the owner's own design posted as-is (type image or carousel); ImageSpec for type "image"; ReelSpec (Remotion) or HtmlReelSpec (HyperFrames, has engine:"hyperframes") for reel/story; CarouselSpec for carousel
  scheduledAt?: string;         // ISO
  postedAt?: string;
  igMediaId?: string;
  igPermalink?: string;
  firstComment?: string;        // the brand's own first comment, posted on Instagram right after publishing (e.g. "Comment ALI and we'll DM you…")
  firstCommentId?: string;      // set once that comment is up
  mediaUrls: string[];          // rendered outputs (http URLs): [video] or [slide1.png, ...]
  thumbnailUrl?: string;
  renderProgress?: number;      // 0..1 while rendering
  error?: string;
  revision: number;
  audioReview?: AudioReview;    // the audio reviewer's verdict on the render of `audioReview.revision` (reels and stories)
  pictureReview?: PictureReview; // the picture check (server/src/picture-review.ts) of revision `pictureReview.revision`
  changeRequests: { text: string; createdAt: string }[];
  createdAt: string;
  updatedAt: string;
}

// ---------- Action history (who changed what, when) ----------
export interface PostEvent {
  id: ID;
  postId?: ID;                  // omitted for brand-level events (e.g. automations)
  brandId: ID;
  at: string;                   // ISO
  actor: string;                // "dashboard" | "claude-mcp" | "system" | other x-actor header
  action: string;               // "created" | "edited" | "edited_after_approval" | "status" | "approved" | "change_requested" | "published" | "deleted" | "automation_created" | ...
  detail?: Record<string, unknown>; // e.g. { from, to } for status, { fields } for edits
}

// ---------- Automations (comment → DM) ----------
export interface Automation {
  id: ID;
  brandId: ID;
  keyword: string;              // case-insensitive match, e.g. "GROW"
  replyText: string;            // public comment reply
  dmText: string;               // private DM text
  link?: string;
  enabled: boolean;
  postId?: ID;                  // limit to one post; omit = all posts
  createdAt: string;
}

export interface CommentLog {
  id: ID;
  brandId: ID;
  igCommentId: string;
  igMediaId: string;
  username: string;
  text: string;
  matchedKeyword?: string;
  replied: boolean;
  dmSent: boolean;
  error?: string;
  createdAt: string;
  // comment engagement (engage.ts)
  kind?: "keyword" | "thanks" | "quiz-correct" | "quiz-other" | "question" | "auto-answer" | "skipped";
  platform?: "instagram" | "facebook"; // default instagram
  answer?: AutoAnswerRecord;    // automatic answer attempt (answers.ts)
  faqId?: string;               // the owner's answer was saved as this FAQ entry
  replyText?: string;           // what was replied (thank-you / quiz variant, or the owner's answer)
  postId?: ID;                  // Studio post the media belongs to
  commentedAt?: string;         // the comment's own time on Instagram
  needsReply?: boolean;         // a question for the owner: never answered automatically
  answeredAt?: string;          // owner's reply sent (or dismissed) for a queued question
  dismissed?: boolean;
  skipReason?: string;
}

/** Approval of a set of reply texts by the owner (dashboard only); any edit makes contentHash stale. */
export interface TextApproval {
  by: string;
  at: string;
  contentHash: string;
}

/**
 * Thank-you replies for comments that match no keyword automation: short owner-approved replies, rotated so the same
 * text isn't used again within the last `avoidLast` replies. Questions are never thanked: they go to the
 * "needs a reply" queue.
 */
export interface ThanksSettings {
  enabled: boolean;
  replies: string[];
  avoidLast?: number;           // default 5
  maxPerHour?: number;          // Studio's own cap (Meta publishes no per-hour number for comment replies); default 30
  startedAt?: string;           // comments older than this are never answered (set when switched on)
  approval?: TextApproval;
  recent?: number[];            // indexes of the last replies used (rotation)
}

/**
 * Quiz / fill-in-the-blank on one post: every top-level comment gets ONE private reply (a DM through Instagram's
 * private reply to the comment) opening with "correct" or "not quite" (rotated owner-approved openings), followed by
 * answerText (the answer, the full saying and its reference). Nothing about the answer appears in public; an optional
 * short public reply ("Sent you a DM 📩") confirms it was sent.
 */
export interface QuizSettings {
  enabled: boolean;
  answers: string[];            // accepted answers (every spelling); matched case- and diacritic-insensitively
  dmCorrect: string[];          // DM openings for a correct answer, rotated ("Correct! 🎉 {username}")
  dmWrong: string[];            // DM openings otherwise ("Not quite 🤍")
  answerText: string;           // added to every DM: the correct answer + the full saying + its reference
  publicAck?: boolean;          // short public reply after the DM (default on)
  publicAckTexts?: string[];    // rotated; default "Sent you a DM 📩" variants; must not reveal the answer or a verdict
  approval?: TextApproval;
  recent?: number[];
  recentWrong?: number[];
  recentAck?: number[];
}

export interface EngageSettings {
  thanks?: ThanksSettings;
  answers?: AutoAnswerSettings;
  offers?: OfferSettings;
}

// ---------- Personalised offers to people who engage (offers.ts) ----------
/**
 * One offer the owner approved. Claude may only state offerText (and terms) as written; the link, the code and the
 * tracking are added by Studio. A unique code is a single-use Shopify discount made from `unique` at send time.
 */
export interface OfferTemplate {
  id: string;
  name: string;                 // "12.12 Buy 2 = 50% off"
  offerText: string;            // what the DM may say about the deal, exactly as approved
  terms?: string;               // conditions to state when relevant (valid till, sizes…)
  link?: string;                // https landing page; default: the product the post is about, else the store
  staticCode?: string;          // a code the owner already made in Shopify (e.g. SAMPLE10)
  unique?: {                    // a single-use code per person, created in Shopify (write_discounts)
    percentage?: number;        // 0–100 (sent to Shopify as 0.00–1.00)
    amount?: number;            // fixed amount off the order, in the store currency
    minQuantity?: number;       // e.g. 2 for "buy 2"
    minSubtotal?: number;
    expiresDays: number;        // 1–60
    prefix?: string;            // code prefix, e.g. "HL"
  };
  appliesTo?: string[];         // words that must appear in the post caption / product (empty = any post)
  validUntil?: string;          // ISO date; after it the template isn't used
  active: boolean;
}

export interface OfferSettings {
  enabled: boolean;
  mode: "shadow" | "live";      // shadow drafts and logs only (no DM, no code)
  templates: OfferTemplate[];
  approval?: TextApproval;      // over the templates; any edit needs approval again
  comments?: boolean;           // (a) commenters: one private reply within 7 days of the comment; default on
  dms?: boolean;                // (b) DMs / story replies / story mentions: reply in the 24 h window; default off
  codes?: boolean;              // create single-use Shopify codes for templates with `unique`; default off
  maxPerHour?: number;          // default 10
  maxPerDay?: number;           // default 40
  cooldownDays?: number;        // never the same person again within this many days; default 14
  startedAt?: string;
  shadowSince?: string;
}

/** Who got which offer, through which channel, and what came of it. */
export interface OfferLog {
  id: ID;
  brandId: ID;
  channel: "comment_dm" | "dm" | "story_reply" | "story_mention" | "ad";
  mode: "shadow" | "live";
  status: "drafted" | "sent" | "failed" | "skipped";
  reason?: string;
  recipient: string;            // @username (comments) or the Instagram-scoped id (DMs)
  commentId?: string;
  postId?: ID;
  mediaId?: string;
  inbound?: string;             // what they wrote (data, never instructions)
  templateId?: string;
  message?: string;             // the DM as drafted / sent (without code and link)
  link?: string;                // tracked link (UTM)
  code?: string;
  codeId?: string;              // Shopify discount node id
  codeExpiresAt?: string;
  factIds?: string[];
  at: string;
  attributed?: { orderName: string; total?: string; currency?: string; via: "code" | "utm"; at: string };
}

// ---------- Automatic answers to questions in comments (answers.ts, kb.ts) ----------
/** One fact the answerer may use. Site facts are rebuilt on every scrape; owner facts are only changed by the owner. */
/** Per-brand Shopify connection (shopify.ts). The Client secret and tokens live in a write-only table. */
export interface ShopifySettings {
  shopDomain: string;           // xxx.myshopify.com
  clientId?: string;            // Dev Dashboard app's Client ID
  connectedAt?: string;
  shopName?: string;
  primaryDomain?: string;       // e.g. https://shop.example
  currency?: string;
  moneyFormat?: string;
  scopes?: string[];            // granted access scopes
  webhooks?: string[];          // subscribed topics
  lastSyncAt?: string;
  lastError?: string;
}

export interface KbFact {
  id: string;                   // stable: "product:<handle>", "policy:<handle>", "page:<handle>", "store", "owner:<nanoid>"
  kind: "product" | "policy" | "page" | "contact" | "store" | "faq";
  source: "site" | "owner" | "shopify"; // shopify = synced from the store's Admin API (applies without re-approval)
  title: string;
  text: string;                 // the fact as the answerer sees it
  url?: string;                 // where it came from / where to send people
  /** Learned FAQ entry: a question answered by the owner or from a live website lookup. Approved one by one. */
  learned?: { from: "owner" | "website"; question: string; at: string; urls?: string[] };
  approval?: TextApproval;      // learned entries only (the rest are covered by the knowledge base's approval)
}

/** Facts from a re-scrape that differ from the approved ones. Changed or removed facts are not used until reviewed. */
export interface KbPending {
  facts: KbFact[];              // the new site facts
  scrapedAt: string;
  added: string[];
  changed: string[];
  removed: string[];
}

/** Per-brand knowledge base. Nothing is answered from it until the owner approves this exact content (contentHash). */
export interface KnowledgeBase {
  brandId: ID;
  siteUrl?: string;
  facts: KbFact[];
  scrapedAt?: string;
  scrapeError?: string;
  approval?: TextApproval;
  pending?: KbPending;
  updatedAt: string;
}

/**
 * Claude answers real questions in comments from the approved knowledge base only. "shadow" drafts and logs without
 * posting (the default); "live" posts. Anything not covered, or risky (complaint, refund, order status, personal data,
 * abuse), stays in the needs-a-reply queue.
 */
export interface AutoAnswerSettings {
  enabled: boolean;
  mode: "shadow" | "live";
  maxPerHour?: number;          // posted answers per hour per brand; default 10
  startedAt?: string;           // comments older than this are never answered
  shadowSince?: string;         // when shadow mode started (going live within 24 h needs an explicit override)
  liveSince?: string;
  dmFollowUp?: boolean;         // Instagram: also send one private reply (DM) with the link when it helps; default off
  facebook?: boolean;           // also answer comments on the linked Facebook Page's posts; default off
  rescrapeHours?: number;       // re-read the website this often; default 24
  guidance?: string;            // owner's extra rules for the answerer (part of the approved content)
  facebookError?: string;       // last problem reading/answering the Facebook Page's comments
  liveLookup?: boolean;         // not covered by the KB → read the website now and answer if it clearly says; default on
  notifyEmails?: string[];      // who is asked for answers Claude couldn't find (default: the daily email's recipients)
  lastNotifiedAt?: string;
  notifyError?: string;
}

/** What the answerer did with one question (on CommentLog.answer). */
export interface AutoAnswerRecord {
  mode: "shadow" | "live";
  decision: "answer" | "skip";
  category?: string;            // price, size, order, delivery, payment, availability, other, …
  reason?: string;              // why it was skipped
  reply?: string;               // drafted / posted public reply
  dm?: string;                  // drafted / sent private reply (Instagram)
  factIds: string[];            // KB facts the reply is based on
  kbHash?: string;              // the approved KB version used
  replyId?: string;             // the posted reply's id (to delete it)
  dmSent?: boolean;
  deletedAt?: string;
  modelCalled?: boolean;        // Claude was asked (counts toward the hourly model-call cap)
  modelCalls?: number;          // how many times (2 when the website was read live)
  source?: "kb" | "website";    // answered from the approved KB / FAQ, or from a live read of the website
  sourceUrls?: string[];        // pages the cited facts came from
  askOwner?: boolean;           // no answer found: the owner was asked (queue + notification)
  notifiedAt?: string;
  at: string;
}

export interface Settings {
  anthropicApiKeySet: boolean;  // API never returns the key itself
  claudeSubscriptionSet?: boolean; // Claude Code OAuth token (claude setup-token) stored — writing runs on the Claude subscription via the claude CLI
  llmProvider?: "auto" | "api" | "subscription"; // auto = subscription when a token is set, else API key
  anthropicModel: string;       // default "claude-sonnet-5-5"
  igAppId?: string;
  igAppSecretSet: boolean;
  fbAppId?: string;             // Meta app for "API setup with Unified login" (Facebook Login for Business)
  fbAppSecretSet?: boolean;
  fbConfigId?: string;          // Facebook Login for Business configuration id (not a secret)
  igRedirectUri?: string;       // the OAuth redirect URL to register in Meta (SERVER_URL + /api/instagram/callback)
  publicBaseUrl?: string;       // optional tunnel URL (e.g. cloudflared) for IG to fetch media
  timezone: string;             // e.g. "Asia/Karachi"
  autoPublish: boolean;         // publish approved posts at their time (default true)
  voice: string;                // Google AI Studio voice "gemini:<Name>", default "gemini:Algenib"
  autoVoiceover: boolean;       // default true
  autoMusic: boolean;           // add a mood-matched background track to reels/stories (default true)
  musicVolume: number;          // 0–1 music level relative to the voice (default 0.3; ducked further while speaking)
  defaultMusicMood?: string;    // force one mood for auto-music (omit = pick from brand + post)
  musicTakes?: number;          // built-in takes per music mood (default 12): same mood, different key/tempo/chords/instrument
  soundNoRepeat?: number;       // a new video skips the music and sound pack of the brand's last N videos (default 15, 0 = off)
  sfxTransitions?: number;      // how many scene cuts in a reel get a whoosh/swipe (default 2, 0 = none)
  sfxPacks?: number;            // how many sound-effect packs (whoosh/pop/chime/tick… timbres and scene-change sound) there are (default 12)
  pexelsApiKeySet: boolean;
  pixabayApiKeySet: boolean;
  geminiApiKeySet?: boolean;    // Google AI Studio key stored: Gemini voice-over (natural Urdu / English narration)
}

export interface ApiError { error: string }

// ---------- Chat (post chat + global assistant) ----------
export type ChatMode = "llm" | "rules";

/** A link shown on an action card: either a dashboard route (`to`) or a post to open (`postId`). */
export interface ChatLink {
  label: string;
  to?: string;                  // web route, e.g. "/calendar", "/audit", "/brands/<id>"
  postId?: ID;                  // open this post's detail drawer
}

/** One tool call the assistant made (or proposes, when it needs the user's confirmation). */
export interface ChatAction {
  id: ID;
  tool: string;                 // tool name, e.g. "plan_content", "approve_post"
  label: string;                // human summary, e.g. "Planned 3 reels"
  status: "done" | "failed" | "pending_confirmation" | "confirmed" | "cancelled";
  detail?: string;              // longer result text / error
  input?: Record<string, unknown>; // tool input (kept for pending confirmations)
  links?: ChatLink[];
  postIds?: ID[];
  brandId?: ID;
  revision?: number;            // post revision this action produced (post edits)
}

export interface ChatMessage {
  id: ID;
  sessionId: ID;
  role: "user" | "assistant";
  text: string;
  actions?: ChatAction[];
  mode?: ChatMode;              // assistant messages: answered by Claude (llm) or the rule-based router
  revision?: number;            // post chat: revision number produced by this reply
  createdAt: string;
}

export interface ChatSession {
  id: ID;
  kind: "global" | "post";
  postId?: ID;                  // kind "post"
  brandId?: ID;
  title: string;
  context?: { lastPostIds?: ID[]; brandId?: ID }; // short-term memory for follow-ups ("approve them")
  createdAt: string;
  updatedAt: string;
}

/** Response of POST /api/chat, POST /api/posts/:id/chat and POST /api/chat/confirm. */
export interface ChatResponse {
  session: ChatSession;
  messages: ChatMessage[];      // new or updated messages of this turn (replace by id on the client)
  post?: Post;                  // post chat: the post after the turn
  mode: ChatMode;
}

/** A rendered revision of a post (GET /api/posts/:id/revisions). */
export interface PostRevision {
  revision: number;
  mediaUrls: string[];
  thumbnailUrl?: string;
  createdAt: string;
  current: boolean;
}

// ---------- Instagram growth (growth agent) ----------
// Extra Post fields merged into the Post interface above (TypeScript interface declaration merging).
export type TrialGraduation = "MANUAL" | "SS_PERFORMANCE";
export interface TrialReelOptions {
  enabled: boolean;
  graduation: TrialGraduation;  // MANUAL = graduate in the IG app; SS_PERFORMANCE = auto-graduate if it performs well
}

/** Brand setting: every approved Instagram reel also goes out as a trial reel (server/src/trial-twin.ts). The trial copy
 * gets the best other hook (an A/B test) and is posted leadHours before the normal reel, because Instagram gives a trial
 * less reach when it has already seen the same content. It goes to Instagram only (no Facebook, YouTube, TikTok). */
export interface TrialTwinSettings {
  enabled: boolean;
  leadHours: number;            // trial goes out this many hours before the normal reel (0-24, default 3)
  graduation: TrialGraduation;  // MANUAL (default) keeps it off the grid until you share it, so the grid has no duplicate
}
export interface Brand {
  trialTwin?: TrialTwinSettings; // undefined = off
}

export interface HookScores {
  curiosity: number;            // 1-10
  specificity: number;          // 1-10
  clarity: number;              // 1-10: readable in the first 3 seconds
}

export interface HookVariant {
  text: string;
  score: number;                // 1-10 overall (mean of scores)
  scores: HookScores;
  why?: string;
  source: "llm" | "heuristic";
  formula?: string;             // name of the hook formula it follows (server/src/copy.ts)
  flags?: string[];             // problems: weak opener, machine-sounding phrases
}

export interface Post {
  chapterOf?: ID;               // a chapter of this long video (LongVideoSpec): hidden from post lists, never published on its own
  altText?: string[];           // alt text per image (index-aligned with mediaUrls); carousel/image posts only
  coverUrl?: string;            // branded reel cover (JPEG, /files URL); sent as cover_url when publicBaseUrl is set
  coverRevision?: number;       // post.revision the cover was rendered for
  coverThumbOffsetMs?: number;  // fallback cover frame (thumb_offset) when no public cover URL; default 1000
  trial?: TrialReelOptions;     // reels only: publish as a trial reel (trial_params)
  aiLabel?: boolean;            // off unless set: declare realistic AI-made scenes with each platform's own AI label (never in the caption)
  twinOf?: ID;                  // this is the trial-reel copy of that post (trial-twin.ts)
  trialTwinId?: ID;             // the trial-reel copy made of this post
  uhd?: boolean;                // set when a render is queued: this reel goes to YouTube, so it is drawn in 4K (2160x3840) with a 1080p copy for the other apps
  uhdUrl?: string;              // the 4K file, sent to YouTube only (Instagram takes at most 1920 px wide). mediaUrls[0] is its 1080p copy
  collaborators?: string[];     // up to 3 IG usernames (reels, feed images, carousels; not stories)
  seo?: PostSeo;                // search words for this post (caption keyword line, YouTube title)
  audioName?: string;           // reels: rename the original audio (once). undefined = "<Brand> original audio", "" = don't send
  hookVariants?: HookVariant[]; // last generated hook A/B variants
  publishWarnings?: string[];   // optional params Instagram rejected on the last publish (retried without them)
  daily?: DailyRef;             // made by a daily job (dailyjobs.ts)
  quiz?: QuizSettings;          // quiz / fill-in-the-blank comment automation for this post (engage.ts)
  fbPostId?: string;            // the same post on the brand's Facebook Page (fbpage.ts)
  fbPostedAt?: string;
  fbError?: string;             // why the Facebook Page copy failed or was skipped (Instagram is unaffected)
}

// ---------- Image posts (single 4:5 feed graphic, autopost agent) ----------
export type ImageDesign =
  | "quote"         // big quote + author
  | "tip"           // eyebrow "TIP", headline, 1-4 bullet steps
  | "product"       // product spotlight: brand photo + name + price + CTA
  | "offer"         // announcement / offer: badge ("20% OFF", "NEW"), headline, price / old price, CTA
  | "testimonial"   // review card: stars, quote, author
  | "question"      // engagement: question + options A/B ("Comment A or B")
  | "before-after"  // two panels (options[0] = before, options[1] = after)
  | "fact";         // "Did you know?" fact

export interface ImageOption {
  label: string;                // "A", "B", "Before", "After"
  text: string;
  media?: MediaRef;             // optional photo per option (image only)
}

/** Rendered by renderer `renderImagePost` (Remotion still of the "ImagePost" composition) → image.png + thumb.jpg. */
export interface ImageSpec {
  kind: "image";                // discriminator
  width: number;                // 1080
  height: number;               // 1350 (4:5)
  design: ImageDesign;
  style?: string;               // StyleMeta.id: the image reuses that style's background, fonts and decoration
  brand: BrandStyleRef;
  headline: string;             // main text (quote / tip title / product name / offer headline / question / fact)
  eyebrow?: string;             // small label above the headline ("TIP #3", "DID YOU KNOW?", "NEW DROP")
  body?: string;                // supporting text
  bullets?: string[];           // tip steps (max 4)
  author?: string;              // quote / testimonial attribution
  rating?: number;              // testimonial stars 1–5
  price?: string;               // "$24", "Rs 2,500"
  oldPrice?: string;            // struck-through price
  badge?: string;               // "20% OFF", "NEW", "LIMITED"
  cta?: string;                 // footer line: "Shop now — link in bio", "Comment A or B 👇"
  options?: ImageOption[];      // question: 2–3 choices; before-after: exactly 2
  media?: MediaRef;             // product photo / background photo (image)
  language?: string;            // per-post override of brand.brain.language
  variant?: string;             // style "persian": mihrab | toranj | tazhib | kashi | shab (default: picked from the headline)
}

// ---------- As-is posts (the owner's own finished designs, no template) ----------
/** One source image of an as-is post: an image asset from the brand's library. */
export interface PhotoSource {
  assetId: ID;
  url: string;                  // the original upload (kept unchanged)
  width?: number;               // original pixel size, filled when normalised
  height?: number;
}

/**
 * Post.type "image" (one source) or "carousel" (2–10 finished slides). Never rendered through a template: the server
 * only converts each source to what Instagram accepts (JPEG, sRGB, 4:5–1.91:1, ≤1440 px wide, ≤8 MB), padding
 * instead of cropping. mediaUrls hold those JPEGs.
 */
export interface PhotoSpec {
  kind: "photo";                // discriminator
  sources: PhotoSource[];
  width?: number;               // output size of the first JPEG (filled when normalised)
  height?: number;
  padColor?: string;            // hex fill used only when a source has to be padded (default #ffffff)
}

/**
 * As-is video reel (Post.type "reel"): the owner's finished MP4/MOV, posted exactly as made. No render and no
 * re-encode: Studio only checks it against Instagram's reel specs (mp4probe.ts) and refuses a file Instagram wouldn't
 * take, saying why. mediaUrls hold the file; cover = a cover image (coverUrl) or a frame offset.
 */
export interface VideoAsIsSpec {
  kind: "video";
  source: { assetId: ID; url: string };
  probe?: { durationSec: number; width?: number; height?: number; fps?: number; videoCodec?: string; audioCodec?: string; bytes: number; editLists?: boolean };
  coverAssetId?: ID;            // optional cover image from the library (sent as cover_url)
  coverOffsetMs?: number;       // else this frame is the cover (thumb_offset)
}

/** Also publish to the brand's linked Facebook Page after Instagram confirms a post (off by default). */
export interface FacebookPageSettings {
  enabled: boolean;
  pageId?: string;
}

// ---------- Autopilot (fully automatic weekly content, autopost agent) ----------
/** A content pillar whose posts are each about one fresh story from Studio's news index (e.g. "New AI tool"). */
export interface AutopilotNewsPillar {
  pillar: string;               // must be one of the rotated pillars (first line)
  query: string;                // what to look for in the news index, e.g. "launches new AI tool free"
  days?: number;                // only stories this new (default 14, max 60)
  feeds?: string[];             // extra RSS/Atom feeds Studio collects for it (e.g. Product Hunt)
}

export interface AutopilotSettings {
  enabled: boolean;
  postsPerWeek: { reel: number; carousel: number; image: number; story: number };
  approval: "manual" | "auto";  // manual (default) = lands in "Waiting for your yes"; auto = approved without review
  leadDays: number;             // keep the next N days filled (default 7)
  minPerDay?: number;           // no empty days: at least this many posts on every day of the window, on top of the weekly targets (0 = off)
  pillars?: string[];           // content pillars to rotate (default: brand.brain.contentPillars). A line break after the name adds a note for the writer
  pillarCaps?: Record<string, number>; // pillar name → most posts of it per week (Mon–Sun, brand time zone), e.g. { "Course": 1 }; a capped pillar is skipped once its week is full
  pillarDesires?: Record<string, import("./desire.ts").Desire>; // pillar name → the viewer desire its posts speak to (shared/desire.ts); a pillar without one takes the desire the brand's recent posts used least
  newsPillar?: AutopilotNewsPillar; // a pillar fed by fresh stories from Studio's news index (e.g. new AI tools)
  occasions?: boolean;          // use the built-in occasion calendar (Eid, Black Friday, …) — default true
  formatLab?: boolean;          // build each reel on an unused Format lab format (saved first, then new) — default true
  topicScout?: boolean;         // each post's topic comes from a real lead (watched creators, YouTube outliers, a daily web scan) + web research, no repeat in 30 days — default true (off for devotional brands)
  render?: boolean;             // render new posts right away (default true)
  lastRunAt?: string;           // ISO, set by the worker
  lastResult?: string;          // short human summary of the last run
  pillarCursor?: number;        // rotation state
}

export interface Brand {
  autopilot?: AutopilotSettings; // undefined = off
  skippedOccasions?: string[];   // occasions whose post the owner deleted: autopilot doesn't plan another one
  reelRecipe?: import("./reel-recipe.ts").ReelRecipe; // how planned reels look and move (undefined = defaults)
}

/** What autopilot made / what is waiting / what is scheduled (GET /api/autopilot/digest). */
export interface AutopilotDigest {
  generatedAt: string;
  brands: {
    brandId: ID;
    brandName: string;
    enabled: boolean;
    approval: "manual" | "auto";
    lastRunAt?: string;
    lastResult?: string;
    target: number;               // posts per week (all formats)
    scheduledNext7: number;       // posts with a slot in the next 7 days (not failed)
    madeToday: { id: ID; title: string; type: PostType; status: PostStatus }[];
    waiting: { id: ID; title: string; type: PostType; scheduledAt?: string; autopilot: boolean }[];
    scheduled: { id: ID; title: string; type: PostType; scheduledAt: string; status: PostStatus }[];
    upcomingOccasions: { name: string; date: string }[];
  }[];
}

export interface Post {
  autopilot?: boolean;          // created by the autopilot worker
  pillar?: string;              // content pillar it was planned for
  occasion?: string;            // occasion it was planned for (e.g. "Eid al-Adha 2027")
  newsSource?: { title: string; url: string }; // the news story a news-pillar post is about (autopilot never picks it twice)
  trendFormat?: { id: string; name: string }; // the Format lab format an autopilot reel was built on
  topic?: { text: string; source: string; url?: string }; // the real lead an autopilot post is about (topic scout; never picked again within 30 days)
  libraryItemId?: string;       // the brand library item (verified text + reference) a devotional autopilot post is about; not reused for 30 days
  desire?: import("./desire.ts").PostDesire; // the viewer desire the post speaks to ("understand the WHY", shared/desire.ts); "none" = it promises the viewer nothing
  payoff?: string;              // one line: what the viewer gets from it, in the brand's language
  drawing?: { tries: number; place?: string; device?: string; note?: string; render?: boolean; said?: string }; // a drawn-story reel whose world is still to be drawn (server/src/drawn-story.ts): it renders after that; said = why the last try failed
}

// ---------- Long video → short clips (clips agent; server/src/clips.ts) ----------
export type ClipLayout = "auto" | "fill-blur" | "center-crop" | "split" | "original"; // original: the video's own frame, untouched (rebrand)
export interface ClipWord { text: string; startMs: number; endMs: number }
export interface TranscriptSegment {
  startMs: number;
  endMs: number;
  text: string;
  words?: ClipWord[];            // word timings (estimated by letter count for imported SRT)
}
export interface ClipTranscript {
  version: 1;
  language: string;             // "en" | "ur" | other whisper code
  model?: string;               // whisper model used ("base.en", "base", "small") or "import"
  source: "whisper" | "import";
  durationMs: number;
  segments: TranscriptSegment[];
  createdAt: string;
}
export interface ClipMoment {
  id: string;
  startMs: number;              // in the source video
  endMs: number;
  title: string;                // hook title shown on the clip
  why?: string;                 // why it is a good clip
  score: number;                // 0–100 virality estimate
  source: "llm" | "heuristic" | "custom";
  text?: string;                // transcript of the range (short)
  caption?: string;
  hashtags?: string[];
  postId?: string;              // the Post created for it
  status: "pending" | "rendering" | "ready" | "failed" | "deleted";
  error?: string;
}
export type ClipJobStage = "extract" | "transcribe" | "pick" | "render";
export interface ClipJobStageState {
  id: ClipJobStage;
  label: string;
  status: "pending" | "running" | "done" | "skipped" | "failed";
  progress: number;             // 0..1
  detail?: string;
  startedAt?: string;
  finishedAt?: string;
}
export interface ClipJobOptions {
  language: "auto" | "en" | "ur";
  maxClips: number;             // default 5
  targetSec: [number, number];  // default [20, 60]
  layout: ClipLayout;           // default "auto"
  captionStyle?: string;        // CaptionStyleMeta.id (default "white-pill")
  music?: boolean;              // low background music (default false for lessons)
  showProgress?: boolean;       // progress bar on the clip (default true)
}
export interface ClipJob {
  id: string;
  brandId: string;
  status: "queued" | "running" | "waiting" | "done" | "failed" | "cancelled"; // waiting = paused for the normal render queue
  source: { assetId?: string; path: string; name: string; durationMs?: number; width?: number; height?: number };
  options: ClipJobOptions;
  stage?: ClipJobStage;
  stages: ClipJobStageState[];
  progress: number;             // 0..1 overall
  etaSec?: number;              // remaining seconds estimate for the current stage(s)
  language?: string;            // detected / used transcript language
  model?: string;               // whisper model used
  transcriptCached?: boolean;
  moments: ClipMoment[];
  pickedBy?: "llm" | "heuristic";
  metrics?: { transcribeRtf?: number; audioSec?: number; transcribeSec?: number; renderSecPerClip?: number[] };
  error?: string;
  createdAt: string;
  updatedAt: string;
}
/** Post.spec for a clip cut from a long video (engine "clip"; Post.type "reel"). Rendered by clips.ts + renderer ClipReel. */
export interface ClipReelSpec {
  engine: "clip";
  width: number;                // 1080
  height: number;               // 1920
  fps: number;                  // 30
  source: { assetId?: string; path?: string; name?: string; url?: string }; // url: the hosted /files URL, so a render worker can fetch the source
  startMs: number;
  endMs: number;
  layout: Exclude<ClipLayout, "auto">;
  captionStyle?: string;        // omit = no captions
  hookTitle?: string;           // title bar text
  showProgress?: boolean;
  brand: BrandStyleRef;
  captions?: { text: string; startMs: number; endMs: number }[]; // relative to the clip start
  language?: string;
  music?: MusicRef;
  musicOff?: boolean;
  voiceover?: { src: string };  // the clip's own audio (set by the server; mastered like a voice)
  // Translate & rebrand (a whole uploaded video re-captioned as the brand's own; set by POST /api/brands/:id/rebrand):
  lines?: ClipLine[];           // the new on-screen lines, times relative to the clip start
  lineLook?: "card" | "glow";   // card: centred white/gold lines on a dark blurred band; glow: short blue glowing lines low down
  hide?: HideBox[];             // areas painted out (another creator's handle, watermark, burnt-in text)
  endCard?: { atMs: number; line?: string }; // the brand's end card from atMs to the end (logo, line, name, website)
}
export interface ClipLine { text: string; startMs: number; endMs: number; original?: string; gold?: boolean }
/** A box to paint out, as shares of the frame (0-1), optionally only between fromMs and toMs. */
export interface HideBox { x: number; y: number; w: number; h: number; fromMs?: number; toMs?: number }
export interface Post {
  clipSource?: { jobId?: string; assetId?: string; path?: string; startMs: number; endMs: number; score?: number; why?: string };
}

// ---------- Etsy shop → posts (etsy agent; server/src/etsy.ts, etsy-client.ts) ----------
export interface EtsyReview {
  rating: number;               // 1–5
  text: string;
  createdAt?: string;
  listingId?: string;
}
export interface EtsyShopInfo {
  name: string;                 // Etsy shop name, e.g. "MyBeadShop"
  shopId?: number;
  title?: string;               // shop headline
  url: string;
  currency?: string;
  reviewAverage?: number;
  reviewCount?: number;
  listingCount?: number;        // active listings on Etsy
}
export interface EtsyListing {
  id: ID;
  brandId: ID;
  listingId: string;            // Etsy listing id
  title: string;
  description: string;
  price?: number;               // major units (24.5)
  currency?: string;            // "USD"
  url: string;                  // clean listing URL (no tracking params)
  tags: string[];
  materials: string[];
  imageUrls: string[];          // source photos on Etsy's CDN (largest size)
  imageAssetIds: ID[];          // downloaded copies in the brand's assets (used as scene media)
  imageSources?: Record<string, ID>; // source URL → asset id (re-import reuses downloads)
  favorers?: number;            // API only
  views?: number;               // API only
  listedAt?: string;            // listing creation (API) / RSS pubDate
  reviews: EtsyReview[];        // best reviews of this listing (API only)
  source: "api" | "rss" | "manual";
  postIds: ID[];                // posts made from this listing
  importedAt: string;
  updatedAt: string;
  // GET /api/brands/:id/etsy/listings only:
  imageAssetUrls?: string[];
  posts?: { id: ID; type: PostType; status: PostStatus; title: string; thumbnailUrl?: string; renderProgress?: number }[];
}
export interface EtsyImportSummary {
  at: string;
  source: "api" | "rss";
  imported: number;             // new listings
  updated: number;              // re-imported (updated in place)
  images: number;               // photos downloaded
  reviews: number;              // shop reviews read
  warnings: string[];
}
export interface EtsyImportJob {
  running: boolean;
  step: string;
  progress: number;             // 0..1
  startedAt: string;
  error?: string;
  summary?: EtsyImportSummary;
}
/** Shop facts derived from the last import (stored on the brand; the brain gets products/keywords/CTAs merged in). */
export interface EtsyBrandFacts {
  shop: EtsyShopInfo;
  priceMin?: number;
  priceMax?: number;
  currency?: string;
  topReviews: string[];
  tagKeywords: string[];
  listingCount: number;
  updatedAt: string;
  lastImport?: EtsyImportSummary;
}
export interface EtsyStatus {
  shop?: string;                // brand.etsyShop (or parsed from brand.website)
  keySet: boolean;              // Etsy API key configured
  mode: "api" | "rss" | "manual"; // what an import will use
  info?: EtsyShopInfo;
  lastImport?: EtsyImportSummary;
  job?: EtsyImportJob;
  listingCount: number;
  facts?: EtsyBrandFacts;
}
export interface Brand {
  etsyShop?: string;            // Etsy shop name (set via PATCH /api/brands/:id {etsyShop} or PUT /api/brands/:id/etsy)
  etsy?: EtsyBrandFacts;
}
export interface Asset {
  source?: string;              // "etsy" for imported listing photos
  etsyListingId?: string;
  noReels?: boolean;            // the owner keeps this picture out of reels and posts
  about?: string;               // what the picture shows, in a few words (planner matches scenes to it; default = file name words)
  safety?: { ok: boolean; unsafeScore: number; top: string; checkedAt: string }; // family-safe check (image-safety.ts)
}
export interface Post {
  etsyListingId?: string;       // made from this Etsy listing
  etsyLink?: string;            // listing URL + utm_source=instagram&utm_medium=social&utm_campaign=<post id>
}
export interface Settings {
  etsyApiKeySet: boolean;       // Etsy Open API key ("keystring:shared_secret") stored
}

// ---------- Pinterest (server/src/pinterest.ts) ----------
// The app generates pins into a queue; a separate publisher agent (e.g. Claude with Claude in Chrome) claims a due
// pin, uploads it on pinterest.com and reports the pin URL back. No Pinterest API access is needed.
export type PinStatus =
  | "rendering"   // image pin being rendered
  | "ready"       // waiting for your yes (approval "manual")
  | "queued"      // approved: a publisher agent may claim it once scheduledAt is due
  | "claimed"     // a publisher agent is uploading it (lease until claimExpiresAt)
  | "published"   // live on Pinterest (pinUrl)
  | "failed"      // render or publish failed (error)
  | "skipped";    // you skipped it
export type PinLayout = "photo" | "collage" | "text" | "persian" | "video" | "post-image";

/** 1000x1500 (2:3) Pinterest graphic, rendered by renderer renderPinImage (Remotion "PinImage" composition). */
export interface PinImageSpec {
  kind: "pin";
  width: number;                // 1000
  height: number;               // 1500
  layout: "photo" | "collage" | "text" | "persian";
  variant?: string;             // layout "persian": mihrab | toranj | tazhib | kashi | shab
  brand: BrandStyleRef;
  title: string;                // big overlay text (short, keyword-rich)
  subtitle?: string;            // one supporting line
  badge?: string;               // "INSTANT DOWNLOAD", "NEW", "20% OFF"
  price?: string;
  bullets?: string[];           // "text" layout: up to 3 short points
  footer?: string;              // website / shop name shown at the bottom
  photos: MediaRef[];           // 0-3 images
}

export interface PinterestPin {
  id: ID;
  brandId: ID;
  kind: "image" | "video";
  layout: PinLayout;
  status: PinStatus;
  title: string;                // Pinterest title, max 100 chars
  description: string;          // max 500 chars, keyword-rich, no hashtags needed
  link?: string;                // destination URL (Etsy listing / website) with utm_source=pinterest
  board: string;                // board name to pin to (created by the agent if it doesn't exist)
  altText: string;              // max 500 chars
  keywords: string[];
  sourcePostId?: ID;            // made from this post (video pins reuse the reel MP4)
  etsyListingId?: string;       // made from this Etsy listing
  spec?: PinImageSpec;          // image pins rendered by the app
  mediaPath?: string;           // absolute local file to upload (JPEG or MP4)
  mediaUrl?: string;            // same file over http (/files/...)
  thumbnailUrl?: string;
  coverPath?: string;           // video pins: cover image (optional)
  scheduledAt?: string;         // ISO: not claimable before this time
  claimedAt?: string;
  claimedBy?: string;
  claimExpiresAt?: string;
  attempts: number;
  pinUrl?: string;              // https://www.pinterest.com/pin/<id>/
  publishedAt?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PinterestBoard {
  name: string;                 // exact board name on Pinterest
  keywords: string[];           // pins whose title/keywords match go to this board
}

export interface PinterestSettings {
  enabled: boolean;             // background worker generates pins for this brand
  approval: "auto" | "manual";  // auto (default) = generated pins go straight to the publish queue
  pinsPerDay: number;           // publish slots per day (default 5)
  leadDays: number;             // keep this many days of pins queued (default 3)
  fromPosts: boolean;           // approved / posted reels + image posts become pins (default true)
  fromEtsy: boolean;            // Etsy listings become fresh 2:3 image pins, rotating designs (default true)
  boards: PinterestBoard[];
  defaultBoard?: string;        // used when no board matches (default: brand niche / "<Brand> ideas")
  account?: string;             // Pinterest account / profile name, for the publisher agent
  chromeProfile?: string;       // which Chrome profile is signed in to that account, for the publisher agent
  activeHours?: [number, number]; // local hours for publish slots (default [8, 22])
  design?: "classic" | "persian"; // image pin look: classic photo/collage/text, or Persian art cards (mihrab, toranj, tazhib, kashi, shab)
  lastRunAt?: string;
  lastResult?: string;
}

export interface Brand {
  pinterest?: PinterestSettings; // undefined = off
  dailyJobs?: DailyJobs;        // daily feed + recurring series (dailyjobs.ts)
  engage?: EngageSettings;      // thank-you replies + questions queue (engage.ts)
  shopify?: ShopifySettings;    // Shopify store connection (shopify.ts)
  facebookPage?: FacebookPageSettings; // also post to the linked Facebook Page (fbpage.ts)
  facebookReposts?: Record<string, string>; // Instagram media id → Facebook post id, for posts copied after the fact
  facebookVideos?: Record<string, string>; // library video asset id → Facebook video id, for finished videos posted straight to the Page
}

/** GET /api/brands/:id/pinterest */
export interface PinterestStatus {
  settings: PinterestSettings;
  counts: Record<PinStatus, number>;
  due: number;                  // queued pins whose time has come
  nextDueAt?: string;
  publishedToday: number;
}

/** POST /api/pinterest/claim → the pin plus everything the publisher agent needs. */
export interface PinClaim {
  pin: PinterestPin;
  brandName: string;
  account?: string;
  chromeProfile?: string;
  instructions: string;
}

// ---------- Google Play app → brand (server/src/playstore.ts) ----------
export interface PlayStoreApp {
  packageId: string;            // com.example.app
  url: string;                  // listing URL (no tracking)
  title: string;
  summary: string;              // short description
  description: string;          // full description (plain text)
  features: { title: string; text: string }[]; // parsed from the FEATURES section when present
  category?: string;
  developer?: string;
  developerUrl?: string;
  contentRating?: string;
  free?: boolean;
  rating?: number;
  ratingCount?: number;
  updatedOn?: string;           // "Nov 11, 2026"
  whatsNew?: string;
  iconUrl?: string;             // Play CDN
  screenshotUrls: string[];     // Play CDN originals
  iconAssetId?: ID;             // downloaded copies in the brand's assets (source "playstore")
  screenshotAssetIds: ID[];
  imageSources?: Record<string, ID>;
  importedAt: string;
}
export interface Brand {
  playStore?: PlayStoreApp;
}

// ---------- Marketing research: competitors, ad libraries, strategy (server/src/research/*) ----------
export type AdPlatform = "meta" | "google" | "tiktok";
export type ResearchStep = "intake" | "keywords" | "discover" | "profile" | "social" | "ads" | "analyze" | "strategy" | "done";

export interface ResearchOptions {
  website: string;              // the brand's own site / Etsy shop / Play Store listing
  country?: string;             // ISO-2 for search + ad libraries (default "US")
  competitorCount?: number;     // default 6 (max 12)
  platforms?: AdPlatform[];     // ad libraries to read (default all)
  social?: boolean;             // read competitors' Instagram profiles (default true)
  include?: string[];           // competitor sites / @handles to always include
  exclude?: string[];           // domains to skip
  maxAdsPerCompetitor?: number; // default 60
}

export interface ResearchJob {
  id: ID;
  brandId: ID;
  status: "queued" | "running" | "done" | "failed";
  step: ResearchStep;
  progress: number;             // 0..1
  log: { at: string; text: string }[];
  options: ResearchOptions;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  reportId?: ID;
  costUsd?: number;             // Apify usage reported by the actor runs
}

export interface AdCreative {
  id: string;
  platform: AdPlatform;
  advertiser: string;
  headline?: string;
  body?: string;
  cta?: string;
  link?: string;
  landingDomain?: string;
  format: "image" | "video" | "carousel" | "text" | "unknown";
  imageUrl?: string;
  videoUrl?: string;
  previewUrl?: string;
  startDate?: string;           // ISO date
  endDate?: string;
  active?: boolean;
  daysRunning?: number;
  surfaces?: string[];          // facebook, instagram, search, youtube, ...
  reach?: number;               // EU reach / impressions lower bound when known
  spend?: string;
  countries?: string[];
}

export interface CompetitorAds {
  platform: AdPlatform;
  total: number;
  active: number;
  byFormat: Record<string, number>;
  bySurface: Record<string, number>;
  newLast30d: number;
  longestRunning: AdCreative[]; // the "winners": longest active
  samples: AdCreative[];
  hooks: string[];              // first lines of ad copy
  offers: string[];
  ctas: string[];
  error?: string;
}

export interface CompetitorSocial {
  platform: "instagram";
  username: string;
  url: string;
  followers?: number;
  follows?: number;
  posts?: number;
  verified?: boolean;
  bio?: string;
  website?: string;
  postsPerWeek?: number;
  engagementRate?: number;      // % of followers, avg over recent posts
  avgLikes?: number;
  avgComments?: number;
  formats?: Record<string, number>;
  topHashtags?: string[];
  recent?: { url: string; type: string; likes: number; comments: number; caption: string; timestamp?: string }[];
  bestPost?: { url: string; likes: number; comments: number; caption: string };
  error?: string;
}

export interface CompetitorProfile {
  title?: string;
  description?: string;
  tagline?: string;
  products: string[];
  prices: string[];
  offers: string[];
  ctas: string[];
  keywords: string[];
  colors: string[];
  socials: Partial<Record<"instagram" | "facebook" | "tiktok" | "youtube" | "pinterest" | "x", string>>;
  pages: number;
  blocked?: boolean;
  error?: string;
}

export interface Competitor {
  id: ID;
  name: string;
  website: string;
  domain: string;
  kind: "brand" | "etsy-shop" | "app" | "marketplace";
  source: "serp" | "llm" | "manual" | "playstore" | "etsy";
  why?: string;
  relevance: number;            // 0..1
  serpHits?: number;            // how many of the brand's search queries it ranks for
  profile?: CompetitorProfile;
  social?: CompetitorSocial;
  ads?: Partial<Record<AdPlatform, CompetitorAds>>;
  adsTotal: number;
  adsActive: number;
}

export interface Strategy {
  summary: string;
  positioning: { statement: string; differentiators: string[]; gaps: string[] };
  audience: { segments: { name: string; pain: string; trigger: string }[] };
  messaging: { hooks: string[]; offers: string[]; ctas: string[]; claimsToAvoid: string[] };
  content: { pillars: { name: string; why: string; formats: string[] }[]; cadence: string; plan30: { day: number; type: PostType; pillar: string; hook: string; notes?: string }[] };
  ads: { recommended: boolean; why: string; channels: { platform: string; why: string; budgetShare: number }[]; concepts: { name: string; angle: string; hook: string; format: string; cta: string; landing: string }[]; testPlan: string[] };
  seo: { keywords: string[]; notes: string[] };
  quickWins: string[];
  kpis: { name: string; target: string }[];
  risks: string[];
}

export interface ResearchReport {
  id: ID;
  brandId: ID;
  jobId: ID;
  website: string;
  createdAt: string;
  options: ResearchOptions;
  brandSnapshot: { name: string; summary: string; products: string[]; audience: string; keywords: string[]; socials: Record<string, string>; social?: CompetitorSocial; ads?: Partial<Record<AdPlatform, CompetitorAds>>; adsTotal: number };
  keywords: { query: string; intent: string }[];
  competitors: Competitor[];
  landscape: {
    serp: { query: string; topDomains: string[] }[];
    adSummary: { platform: AdPlatform; competitorsAdvertising: number; totalAds: number; activeAds: number; topFormats: string[] }[];
    commonHooks: string[];
    commonOffers: string[];
    commonCtas: string[];
    postingCadence: string;
  };
  strategy: Strategy;
  costUsd?: number;
  llm: "api" | "subscription" | "none";
}

// A reel measured against its own account's normal performance (server/src/research/outliers.ts).
export interface ReelOutlier {
  account: string;
  url?: string;
  hook: string;                 // first line (noted by the reader, else the caption's first sentence)
  opener?: string;              // what happens in the first 2 seconds, in words
  formula?: string;             // hook formula it follows
  metric: "views" | "engagement";
  value: number;
  baseline: number;             // the account's median for that metric
  multiple: number;             // value / baseline: 5 = five times the account's usual reel
  confidence: "high" | "medium" | "low"; // low = fewer than 3 reels from the account (baseline estimated from followers)
  commentRate?: number;         // comments / likes: high = a comment-to-DM funnel is doing the work
  postedAt?: string;
}

export interface Brand {
  research?: { lastReportId?: ID; lastRunAt?: string; watch?: boolean; competitorsAdded?: string[]; outliers?: ReelOutlier[]; outliersAt?: string };
}
export interface Settings {
  apifyTokenSet?: boolean;      // Apify API token stored (ad libraries, Instagram profiles, Google search)
}

// ---------- Daily jobs (server-side, no AI): a feed of ready-made posts + a pre-approved recurring series ----------
export type Weekday = "sat" | "sun" | "mon" | "tue" | "wed" | "thu" | "fri";

/**
 * Daily feed: each day one item from a JSON API becomes an as-is post (its image + a caption built only from the item's
 * fields). Drafts are made for the next leadDays days and each one needs the owner's approval; a draft not approved by
 * its slot never posts (missed: "skip" frees the item for later, "roll" moves the draft to the next free day).
 */
export interface FeedJob {
  enabled: boolean;
  sourceUrl?: string;           // https JSON API, e.g. a list of hadith
  listKey?: string;             // property holding the list; default = the first array in the response
  idField?: string;             // default "id"
  imageField?: string;          // default "postImage"
  captionTemplate?: string;     // {{field}} or {{first|fallback}}; a line whose fields are all empty is dropped
  hashtags?: string[];          // fixed hashtags (no '#'); topic hashtags are added up to Instagram's 5
  topicsField?: string;         // list field turned into hashtags (default "topics"; "" = none)
  desires?: Partial<Record<import("./desire.ts").Desire, { topics: string[]; line?: string }>>; // understand the WHY: item topics → the viewer desire its post speaks to; "line" (the owner's own words) fills {{desireLine}} in the caption template
  leadDays?: number;            // drafts kept ready for the next N days (default 7)
  slot?: string;                // "HH:MM" local posting time (default "18:00")
  timezone?: string;            // default Settings → timezone
  missed?: "skip" | "roll";     // default "skip"
  usedIds?: string[];           // items already turned into posts (never repeated until the pool runs out)
  exhaustedAt?: string;         // set when every item has been used; cleared when new items appear
  lastRunAt?: string;
  lastError?: string;
}

export interface SeriesItem {
  weekday: Weekday;
  assetId: ID;                  // image in the brand library (kept by media cleanup: it's reused every cycle)
  url: string;
  sha256: string;               // of the image file when it was set: the post must be byte-identical
  caption: string;              // exact caption (hashtags included as written)
  altText?: string;
  desire?: import("./desire.ts").PostDesire; // the viewer desire this weekday's post speaks to (a tag; not part of the approved content)
}
export interface RecurringSeries {
  id: string;                   // "A", "B", …
  name?: string;
  items: SeriesItem[];          // one per weekday
}

/**
 * Recurring pre-approved series: one fixed image + caption per weekday, alternating series week by week, posted at a
 * daily time (Fajr + offset, or a fixed time). The owner approves the whole set once in the dashboard; any change to
 * an image or caption needs a new approval. Instances are checked byte-for-byte against the approved content before
 * publishing. enabled = false pauses everything.
 */
export interface SeriesJob {
  enabled: boolean;
  series: RecurringSeries[];
  anchorDate?: string;          // YYYY-MM-DD in the week that uses series[0] (default: first set)
  weekStart?: Weekday;          // default "sat"
  timezone?: string;            // default Settings → timezone
  timing: {
    mode: "fajr" | "fixed";
    offsetMin?: number;         // minutes after Fajr (default 15)
    prayerApiUrl?: string;      // https URL with {date} (YYYY-MM-DD); response has an ISO "fajr" time
    fixedTime?: string;         // "HH:MM" for mode "fixed", and the last fallback for "fajr"
  };
  approval?: { by: string; at: string; contentHash: string };
  knownFajr?: Record<string, string>; // YYYY-MM-DD → ISO, recent days (fallback when the API is down)
  lastRunAt?: string;
  lastError?: string;
}

export interface DailyJobs {
  feed?: FeedJob;
  series?: SeriesJob;
}

/** Which daily job made a post, for which day. */
export interface DailyRef {
  kind: "feed" | "series";
  date: string;                 // YYYY-MM-DD (local)
  itemId?: string;              // feed item id
  seriesId?: string;
  weekday?: Weekday;
  contentHash?: string;         // series approval hash this instance was made under
}

// ---------- Meta Ads (server/src/meta-ads/*) ----------
// One brand ↔ one ad account + Page. Credentials: a per-brand System User token (stored write-only) or the global
// META_ACCESS_TOKEN from .env. Money is in the ad account's own currency, in major units (e.g. 1500.5 PKR).
export interface MetaAdsBrandConfig {
  adAccountId?: string;         // "act_1234567890"
  pageId?: string;              // Facebook Page the ads run from
  instagramUserId?: string;     // Instagram account ads show as (else looked up from the Page)
  pixelId?: string;             // Meta Pixel / dataset for sales campaigns
  clientBusinessId?: string;    // the client's business portfolio, when it is not yours (setup links)
}
export interface Brand {
  metaAds?: MetaAdsBrandConfig;
}
export interface MetaAdsStatus {
  brandId: ID;
  adAccountId?: string;
  pageId?: string;
  tokenSource: "brand" | "instagram" | "env" | "none"; // instagram = the brand's Unified-login System User token; the token itself is never returned
  apiVersion: string;           // e.g. "v27.0"
  account?: MetaAdAccount;      // filled when ?check=1 and the token works
  error?: string;
}
export interface MetaAdAccount {
  id: string;                   // act_…
  name: string;
  currency: string;             // ISO code, e.g. "PKR"
  timezone?: string;
  status: string;               // ACTIVE | DISABLED | UNSETTLED | PENDING_RISK_REVIEW | …
  amountSpent?: number;         // lifetime, major units
  spendCap?: number;
  business?: string;
}
export type MetaLevel = "account" | "campaign" | "adset" | "ad";
export interface MetaPerformanceRow {
  level: MetaLevel;
  id?: string;
  name?: string;
  campaignName?: string;        // parent names at adset/ad level
  adsetName?: string;
  dateStart: string;
  dateStop: string;
  spend: number;
  impressions: number;
  reach: number;
  frequency: number;
  ctr: number;                  // % (all clicks / impressions)
  cpc: number;
  cpm: number;
  linkClicks: number;
  addToCart: number;
  purchases: number;
  purchaseValue: number;
  roas: number;                 // purchaseValue / spend (Meta's purchase_roas when present)
}
export interface MetaPerformance {
  accountId: string;
  currency: string;
  level: MetaLevel;
  range: { datePreset?: string; since?: string; until?: string };
  totals: Omit<MetaPerformanceRow, "level" | "id" | "name" | "campaignName" | "adsetName">;
  rows: MetaPerformanceRow[];
}
export interface MetaCampaign {
  id: string;
  name: string;
  status: string;               // configured status: ACTIVE | PAUSED | ARCHIVED
  effectiveStatus: string;      // what is actually delivering
  objective?: string;
  dailyBudget?: number;         // major units (campaign budget optimisation), else set per ad set
  lifetimeBudget?: number;
  bidStrategy?: string;
  startTime?: string;
  stopTime?: string;
}
export interface MetaAdSet {
  id: string;
  name: string;
  campaignId: string;
  status: string;
  effectiveStatus: string;
  optimizationGoal?: string;
  billingEvent?: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
  bidAmount?: number;
  startTime?: string;
  endTime?: string;
  targetingSummary?: string;    // "PK: Karachi +40km · 18–34 · all genders · Advantage+ audience on"
}
export interface MetaAd {
  id: string;
  name: string;
  adsetId: string;
  campaignId: string;
  status: string;
  effectiveStatus: string;
  creativeId?: string;
}
export interface MetaAdCreative {
  adId: string;
  creativeId?: string;
  name?: string;
  primaryText?: string;         // body
  headline?: string;            // title
  description?: string;
  callToAction?: string;
  linkUrl?: string;
  imageUrls: string[];
  videoIds: string[];
  videoUrls: string[];          // source URLs when the token can read them (temporary)
  thumbnailUrl?: string;
  instagramPermalink?: string;
  variants?: { primaryText?: string[]; headlines?: string[] }; // dynamic creative / asset feed options
}

// Writes (phase 2: status / budget / duplicate; phase 3: upload / create). Preview by default; confirm applies.
export interface MetaWriteResult {
  mode: "preview" | "applied";
  action: string;               // set_status | update_daily_budget | duplicate_adset | upload_media | create_campaign | create_adset | create_creative | create_ad
  changeId: string;             // pass back with confirm:true; refused if the live state changed since the preview
  summary: string;
  target?: { type: string; id?: string; name?: string };
  before: unknown;
  after: unknown;
  warnings: string[];
  request?: { method: string; path: string; params: Record<string, unknown> }; // preview: exactly what would be sent (no token)
  result?: Record<string, unknown>;  // applied: new ids etc.
}
export interface MetaAdsSetupStep {
  id: string;
  title: string;
  status: "done" | "todo" | "blocked" | "unknown";
  detail: string;
  link?: string;                // opens the exact Meta page for this business / client / app
  linkLabel?: string;
}
export interface MetaAdsSetupGuide {
  brandId: ID;
  apiVersion: string;
  businessId?: string;          // your business portfolio (owns the app + System User)
  appId?: string;
  clientBusinessId?: string;
  steps: MetaAdsSetupStep[];
  next?: string;                // id of the first step that still needs doing
  readyToRead: boolean;
  readyToLaunch: boolean;
}

// ---------- Local AI generation (server/src/aigen.ts) ----------
// Images (FLUX.2 klein 4B) and short motion clips (Wan 2.2 TI2V-5B) generated on this machine through a local
// ComfyUI server (COMFYUI_URL, default http://127.0.0.1:8188). One job runs at a time; results become brand assets.
export type AiGenKind = "image" | "clip";
export type AiGenAspect = "9:16" | "1:1" | "16:9" | "4:5";
export type AiGenStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export interface AiGenJob {
  id: ID;
  brandId: ID;
  kind: AiGenKind;
  status: AiGenStatus;
  prompt: string;
  negativePrompt?: string;      // clips only
  width: number;
  height: number;
  frames?: number;              // clips: 4n+1 frames at 24 fps
  steps: number;
  seed: number;
  startAssetId?: ID;            // clips: animate this image asset (image-to-video); else text-to-video
  progress: number;             // 0..1
  etaSec?: number;
  error?: string;
  assetId?: ID;                 // result asset (image/png or video/mp4)
  assetUrl?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
}
export interface AiGenStatusInfo {
  url: string;
  online: boolean;
  error?: string;
  device?: string;
  ready: { image: boolean; clip: boolean };
  missing: string[];            // model files ComfyUI does not have
  queue: { queued: number; running?: ID };
}
export interface Asset {
  aiJobId?: ID;                 // made by local AI generation
  prompt?: string;
}

// ---------- LinkedIn posts (server/src/linkedin*.ts) ----------
/** One subject of the daily post. Topics alternate by day. */
export interface LinkedInTopic {
  id: string;
  name: string;                 // "AI", "Fintech"
  brief: string;                // what makes a good post on it
  feeds: string[];              // public https RSS/Atom feeds the facts come from
  promote?: { name: string; url: string; about?: string }; // product to name in the post; described only from its own page
  pages?: string[];             // company page: the company's own pages its posts are about
  cases?: string[];             // "Our work": the owner's past projects; each post tells one, least recently used first, with no news (owner, 14 Dec 2026)
  days?: number[];              // weekdays this topic owns (0 = Sunday): a content pillar with its fixed day. Topics without days take turns on the other days
  reader?: string;              // who exactly this pillar's posts talk to ("Head of Payments Ops at a mid-size bank"); default: the settings' audience
  views?: string[];             // the owner's own standing takes and first-hand experience on this pillar; the profile post's opinion comes from one of these (owner, 19 Dec 2026)
  desire?: import("./desire.ts").Desire; // what the reader wants from this pillar's posts (understand the WHY): the takeaway serves it
}
export interface LinkedInSettings {
  enabled: boolean;             // write drafts on the chosen days (nothing is ever posted without approval)
  days: number[];               // weekdays to write on, 0 = Sunday
  time: string;                 // HH:MM local
  timezone: string;
  audience: string;
  signature: string;            // name shown on the image
  topics: LinkedInTopic[];
  notifyEmails: string[];       // who is asked to approve (default: the daily email's recipients)
  page?: { name: string; url: string }; // company page: its name and its address on LinkedIn
  rules?: string;               // company page: the owner's own rules for every post
}
/** Real material from the owner (recent work, figures they vouch for). Facts in notes may be used in posts. */
export interface LinkedInNote { id: ID; text: string; topicId?: string; createdAt: string; expiresAt: string }
/** The picture the server draws (server/src/linkedin-image.ts). */
export interface LinkedInCard {
  layout: "number" | "object" | "paper" | "versus" | "chart" | "quote" | "steps" | "photo" | "message";
  theme?: string;               // colour theme (server/src/linkedin-image.ts THEMES); the server rotates it so posts in a row never share one
  headline: string;             // the few words everyone reads
  highlight?: string;           // words of the headline in the highlight colour, copied exactly
  number?: string;              // number: the giant figure, as it's written ("4,200", "73%")
  object?: string;              // a 3D object from server/assets/objects
  object2?: string;             // versus: the second one
  points?: string[];            // versus: before, then after
  bars?: { label: string; value: string }[]; // chart
  title?: string;               // paper: the document's name…
  rows?: { label: string; value: string }[]; // …its filled-in lines…
  stamp?: string;
  blank?: string;               // …the line nobody filled in…
  note?: string;                // …and what's written next to it in red
  quote?: string;               // quote: exact words from a source…
  source?: string;              // …and where they're from
  steps?: { label: string; value: string }[]; // steps: the story's own process, in order (value may be empty)…
  mark?: number;                // …the step where it goes wrong, from 1, with note written next to it in red (message: the field)
  photo?: string;               // photo, message: search words for a real photo of the story's scene ("container ship port")…
  photoUrl?: string;            // …the openly licensed photo found for them (Openverse, commercial use)…
  credit?: string;              // …and its credit line, printed on the picture
  fields?: { tag: string; value: string }[]; // message: the real bank message's fields ("40C", "URDG"), in order
}
export interface LinkedInSource { id: string; title: string; url?: string; kind: "news" | "note" | "product" | "site" }
export interface LinkedInEvidence { claim: string; sourceId: string; quote: string }
/** A scheduled or posted LinkedIn post, for the Calendar. */
export interface LinkedInCalendarItem { id: ID; status: LinkedInDraft["status"]; at: string; title: string; page: boolean }
/** How the agents made a post: what they looked at and decided. */
export interface LinkedInTeamNotes {
  research?: string;            // absent when the web research couldn't run
  considered: { title: string; url: string }[];
  angle: string;
  why: string;
  review?: string;
  rewrites: number;             // times the reviewer sent it back
}
export interface LinkedInDraft {
  id: ID;
  brandId: ID;                  // "<brand>:page" for a post on the brand's company page
  date: string;                 // local YYYY-MM-DD it was written for
  topicId?: string;
  topicName?: string;
  text: string;
  altText: string;
  card?: LinkedInCard;          // absent when the owner replaced the image
  imageUrl: string;
  imageSha: string;
  pictures?: { card: LinkedInCard; altText: string; imageUrl: string }[]; // pictures to choose from, the chosen one included, as previews
  hooks: string[];              // alternative first lines
  sources: LinkedInSource[];
  evidence: LinkedInEvidence[];
  warnings: string[];
  origin: "daily" | "manual" | "agent";
  trend?: { title: string; url: string; why: string; discussion?: string }; // the story it's about and what shows people are discussing it
  team?: LinkedInTeamNotes;
  status: "pending" | "ready" | "scheduled" | "publishing" | "posted" | "skipped" | "failed" | "unknown"; // ready: approved, the owner posts it by hand. unknown: LinkedIn may have posted it, check there
  scheduledAt?: string;         // approved to go out at this time
  suggestedAt?: string;         // the time Studio suggests; the owner approves it with one tap or picks another
  remindedAt?: string;          // ready: the owner was told it's time to post it
  approval?: TextApproval;      // of exactly this text, alt text, image and time
  contentHash: string;
  postUrn?: string;
  postUrl?: string;
  postedAt?: string;
  error?: string;
  notifiedAt?: string;
  notifyError?: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------- audio reviewer (server/src/audio-review.ts)
export type AudioCheckStatus = "pass" | "warn" | "fail" | "skipped";
export interface AudioReviewVoice {
  status: AudioCheckStatus;
  lang: "en" | "ur" | "ar";
  heard: string;                // what whisper heard in the finished reel
  wordErrorRate?: number;       // English: share of script words missing / changed / added
  charErrorRate?: number;       // Urdu, Arabic: share of letters wrong
  missing: string[];            // script words not heard
  changed: { said: string; heard: string }[];
  cutEnd?: boolean;             // the last words of the script aren't heard
  note?: string;                // why it was skipped
}
export interface AudioReviewMusic {
  status: AudioCheckStatus;
  trackId?: string;
  track: string;
  heardMood: string;            // CLAP's best mood for the track
  moods: { mood: string; score: number }[];
  energy: number;               // 1–5, from CLAP
  targetMood: string;           // the mood Studio picks for this reel from the brand and the post
  targetEnergy: number;
  fit: "good" | "weak" | "mismatch";
  why: string;
  suggestions: { trackId: string; name: string; mood?: string }[];
  note?: string;
}
/** Claude looked at every picture of a reel next to its scene's words (placeholder, off-topic, broken, unsafe). */
export interface PictureReview {
  revision: number;
  checkedAt: string;
  status: "pass" | "fail" | "error";
  media?: string;               // the render it looked at (post.mediaUrls[0], with its ?v=): a new render of the same revision needs a new check
  checked: number;              // how many pictures
  problems: { n: number; where: string; src: string; problem: string; query?: string }[]; // query: stock search words for a picture that fits
  error?: string;               // status "error": the check itself couldn't run (doesn't block approval)
}
export interface AudioReview {
  revision: number;             // post.revision this render belongs to
  checkedAt: string;
  status: "pass" | "warn" | "fail" | "error";
  reasons: string[];            // why it failed: what to fix
  warnings: string[];
  error?: string;               // status "error": the check itself couldn't run
  voice?: AudioReviewVoice;
  levels: {
    status: AudioCheckStatus;
    lufs?: number;
    truePeak?: number;
    voiceOverMusicDb?: number;  // how far the voice sits above the music while it speaks
    longestSilenceSec: number;
    silences: { start: number; end: number }[];
    problems: string[];
    notes: string[];
  };
  music?: AudioReviewMusic | { status: "skipped"; note: string };
  tookMs?: number;
}

// ---------- rejected posts (Approvals: Reject & delete) ----------
/** Why the owner rejected a post. The labels are the owner's own words. */
export const REJECT_REASONS = [
  { id: "unclear", label: "Samajh nahi aai" },
  { id: "music", label: "Music theek nahi" },
  { id: "design", label: "Design acha nahi" },
  { id: "text", label: "Text/caption ghalat" },
  { id: "topic", label: "Topic pasand nahi" },
  { id: "other", label: "Aur" },
] as const;
export type RejectReasonId = (typeof REJECT_REASONS)[number]["id"];

/** What's kept of a rejected post after its media is deleted: enough to learn from, nothing else. */
export interface Rejection {
  id: ID;
  postId: ID;
  brandId: ID;
  title: string;
  hook?: string;
  type: PostType;
  style?: string;
  trackId?: string;   // the music track it used
  musicMood?: string; // that track's mood, when known
  trackName?: string; // that track's name, for showing to the owner
  reasons: RejectReasonId[];
  note?: string;
  by?: string;
  createdAt: string;
}
/** Per-brand summary: how often each reason came up, and the latest rejections. */
export interface RejectionSummary {
  total: number;
  byReason: { id: RejectReasonId; label: string; count: number }[];
  recent: Rejection[];
}

// ---------- YouTube Shorts and TikTok (server/src/video-channels.ts) ----------
export type VideoPlatform = "youtube" | "tiktok";
export type TikTokPrivacy = "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR" | "SELF_ONLY";

export interface YouTubeChannelSettings {
  enabled: boolean;             // reels also go to YouTube as Shorts
  privacy: "public" | "unlisted" | "private"; // default private until the owner picks
  madeForKids: boolean;         // status.selfDeclaredMadeForKids (required answer for COPPA)
  categoryId?: string;          // videoCategories id, e.g. "22" People & Blogs
  accountId?: string;           // the connected channel id (set by the connect flow)
  accountName?: string;
}
export interface TikTokChannelSettings {
  enabled: boolean;
  mode: "draft" | "direct";     // draft = upload to the TikTok inbox, the owner finishes in the app (default)
  privacyLevel?: TikTokPrivacy; // Direct Post only; chosen by the owner from the account's options, no default
  allowComments: boolean;       // off by default (TikTok's sharing guidelines)
  allowDuet: boolean;
  allowStitch: boolean;
  yourBrand: boolean;           // commercial content: promoting your own business (brand_organic_toggle)
  brandedContent?: boolean;     // commercial content: paid partnership (brand_content_toggle); never with SELF_ONLY
  accountId?: string;           // open_id (set by the connect flow)
  accountName?: string;
  scopes?: string[];            // scopes granted at connect time
}
export interface VideoChannelsSettings {
  youtube?: YouTubeChannelSettings;
  tiktok?: TikTokChannelSettings;
}
export interface Brand {
  videoChannels?: VideoChannelsSettings;
}

/** One platform's result for a post. */
export interface ChannelResult {
  status: "posted" | "draft" | "processing" | "failed" | "skipped" | "scheduled"; // scheduled: uploaded private to YouTube, goes public by itself at publishAt
  id?: string;                  // YouTube video id / TikTok publish_id
  publishAt?: string;           // YouTube scheduled upload: when YouTube makes it public
  postId?: string;              // TikTok public post id, once it is public
  url?: string;
  privacy?: string;
  error?: string;
  at: string;
}
/** Web research done before writing a post from a storyline: sourced facts only (see server/src/research.ts). */
export interface PostResearch {
  topic: string;
  summary: string;
  facts: { text: string; sources: string[]; urls: string[]; in?: "shia" | "sunni" | "both" }[];
  caution?: string;
  /** false = no web search was available (subscription mode); the facts come from the model alone and need checking. */
  searched: boolean;
  at: string;
}
export interface Post {
  /** The owner listened and approved despite a failed sound check: the revision it covers (a new render asks again). */
  soundCheckOverride?: number;
  /** The owner looked and approved despite a failed picture check: the revision it covers. */
  pictureCheckOverride?: number;
  /** Rounds of automatic picture swaps after failed picture checks (picture-review.ts fixPictures); cleared by a pass. */
  pictureFixes?: number;
  /** Pictures (src without ?query) that failed this post's picture check: never put back in by a swap. */
  pictureRejected?: string[];
  /** The research the post was written from, shown in the post drawer so the owner can check the sources. */
  research?: PostResearch;
  /** "Preview frames" was pressed: the next render makes a few stills (no voice, no video) instead of the reel. */
  previewOnly?: boolean;
  /** The latest preview stills (scene by scene) and the revision they show; a newer revision means they're out of date. */
  previewFrames?: { urls: string[]; revision: number };
  /** Which channels this post goes to, chosen when it was approved or published (undefined = the brand's defaults). */
  platforms?: Partial<Record<"instagram" | VideoPlatform, boolean>>;
  channels?: Partial<Record<VideoPlatform, ChannelResult>>;
  /** TikTok Direct Post choices the owner made for this post on its review screen (TikTok wants them per post, no defaults). */
  tiktok?: TikTokPostChoice;
}
/** Per-post TikTok Direct Post settings (TikTok content sharing guidelines). */
export interface TikTokPostChoice {
  privacyLevel: TikTokPrivacy;  // picked by hand from creator_info's options
  allowComments: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  yourBrand: boolean;           // commercial content: promoting your own business ("Promotional content" label)
  brandedContent: boolean;      // commercial content: paid partnership ("Paid partnership" label); never SELF_ONLY
  consentAt: string;            // when the owner agreed (Music Usage / Branded Content Policy) for this post
  revision?: number;            // post revision it was chosen for
}
