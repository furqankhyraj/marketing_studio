// Drawn stories (reelRecipe.drawnStories): how Studio makes a devotional reel by itself in the style the owner approved
// on 25 Dec 2026 ("Approved, reel is awesome"): one drawn place that tells the story and changes scene by scene, Urdu
// text that runs with the voice, the source on screen, and a share card instead of a comment keyword.
//
// He also never wants two reels in the same format, so nothing here is a fixed look: for every reel Claude writes a new
// story and then draws a new world for it (shared/drawn-world.ts), told which places and devices the brand's reels
// already used. The drawing is looked at as pictures and corrected before it is rendered; one that stays poor is not used.
//
// Two steps, because drawing takes minutes: the planner writes the script and saves the post (post.drawing is set), then
// the "drawn stories" job draws the waiting posts one at a time and only then lets them render.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { Brand, BrandBrain, DrawnWorld, HtmlReelSpec, LibraryItem, Post, Scene, TemplateCta } from "../../shared/types.ts";
import type { ReelRecipe } from "../../shared/reel-recipe.ts";
import { normalizeWorld, stillSvg } from "../../shared/drawn-world.ts";
import { getBrand, getPost, listPosts, updatePost } from "./db.ts";
import { DATA_DIR } from "./config.ts";
import { brandStyleRef } from "./brain.ts";
import { COPY_RULES } from "./copy.ts";
import { desireForPrompt, readDesire, recentDesires, WHY_RULE } from "./desire.ts";
import { DESIRES, nextDesire, type Desire, type PostDesire } from "../../shared/desire.ts";
import { loadHyperframes } from "./engines.ts";
import { capHashtags, heuristicHashtags, normSeo, SEO_RULE, type Seo } from "./hashtags.ts";
import { askJson, askJsonWithImage, type Effort } from "./llm.ts";
import { brainForPrompt } from "./voice-profile.ts";
import { REJECTED_RULE, rejectedForPrompt } from "./rejections.ts";
import { asBrandOwner } from "./core/user-settings.ts";
import { jobNote, startJob } from "./core/jobs.ts";

export const DRAWN = "drawn-story";

/**
 * The share card (approved by the owner, 25 Dec 2026): share it as sadqa-e-jariya. Its benefit is al-Kafi vol. 1, the
 * reward of the scholar and the learner, no. 4: whoever teaches a door of guidance has the like of the reward of those who act on it.
 */
export function shareCard(text: string, says: string): TemplateCta {
  return {
    text,
    share: true,
    benefit: "جو عمل کرے گا، | ثواب *آپ کو بھی* ملے گا",
    reference: "الکافی، ج 1",
    voiceoverText: `${says.trim().replace(/[۔.!؟?\s]*$/, "")}۔ جو اس پر عمل کرے گا، ثواب آپ کو بھی ملے گا۔ یہی صدقۂ جاریہ ہے۔`,
  };
}

// ---------------------------------------------------------------- what the brand's reels already used

/** The places and devices of the brand's reels, newest first: a new reel must not look like any of them. */
export function usedWorlds(brandId: string, exceptId?: string, n = 30): string[] {
  return listPosts({ brandId })
    .filter((p) => p.type === "reel" && p.status !== "failed" && p.id !== exceptId && (p.spec as HtmlReelSpec)?.engine === "hyperframes")
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, n)
    .map((p) => {
      const ti = (p.spec as HtmlReelSpec).templateInput;
      if (ti?.world) return `${p.title}: ${ti.world.name}${ti.world.device ? ` (${ti.world.device})` : ""}; text look "${ti.world.text.look}"`;
      const world = ti?.scenes?.map((s) => s.panel?.title?.split(":")[0]).find(Boolean);
      return world ? `${p.title}: ${world}` : p.title;
    });
}

// ---------------------------------------------------------------- the script

export interface DrawnScript {
  title: string;
  hook: string;
  caption: string;
  hashtags: string[];
  seo?: Seo;
  desire?: PostDesire;
  payoff?: string;
  scenes: Scene[];
  cta: TemplateCta;
  place: string;
  device: string;
}
export interface ScriptContext {
  pillar?: string;
  occasion?: { name: string; date: string; angle?: string };
  avoidTitles?: string[];
  desire?: Desire;
  item?: LibraryItem;
}

const letters = (t: string) =>
  t
    .normalize("NFKC")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ةه]/g, "ہ")
    .replace(/[^\p{L}]/gu, "");
const digits = (t: string) =>
  (t.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).match(/\d+/g) ?? []);
/** Arabic as recited (vowel marks, no Urdu-only letters): a verse, dua or hadith. */
const recited = (t: string) => (t.match(/[\u064B-\u0652]/g) ?? []).length >= 3 && !/[ٹڈڑںےھگچپژ]/.test(t);
const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
/** The voice reads the small honorific signs wrongly or not at all: they are written out in full (owner, 25 Dec 2026). */
export const spokenHonorifics = (t: string) =>
  t
    .replace(/\s*ﷺ/g, " صلی اللہ علیہ و آلہ وسلم")
    .replace(/\s*\u0610/g, " صلی اللہ علیہ و آلہ وسلم")
    .replace(/\s*\u0611/g, " علیہ السلام")
    .replace(/\s+/g, " ")
    .trim();
const NOT_SHIA = /بخاری|صحیح مسلم|مسلم شریف|ترمذی|ابو داؤد|ابوداؤد|نسائی|ابن ماجہ|bukhari|sahih muslim|tirmidhi/i;
export const MAX_WORDS = 90;

/** What is wrong with a script, in words the writer can act on. Empty = it can be drawn. */
export function scriptProblems(s: DrawnScript, item?: LibraryItem): string[] {
  const out: string[] = [];
  const n = s.scenes.length;
  if (n < 5 || n > 8) out.push(`it has ${n} scenes; write 5 to 8`);
  if (s.scenes.some((x) => !x.headline.trim())) out.push("every scene needs a headline");
  if (words(s.scenes[0]?.headline.replace(/[|*]/g, " ") ?? "") > 9) out.push("the first headline is too long: 7 words at most");
  const vo = s.scenes.map((x) => x.voiceoverText ?? "").join(" ");
  if (words(vo) > MAX_WORDS) out.push(`the narration is ${words(vo)} words; ${MAX_WORDS} at most`);
  if (words(vo) < 25) out.push("the narration is too thin: tell the story in 55 to 80 words");
  const all = JSON.stringify([s.title, s.hook, s.caption, s.scenes.map((x) => [x.headline, x.subtext, x.voiceoverText, x.bullets]), s.cta.text, s.cta.voiceoverText]);
  if (/کمنٹ|تبصرے میں|\bcomment\b/i.test(all)) out.push("it asks for a comment; the only ask is to share it with someone");
  if (NOT_SHIA.test(all)) out.push("it cites a book outside the given reference");
  const verses = s.scenes.map((x) => x.headline).filter(recited);
  const said = letters(verses.join(" "));
  if (item) {
    const text = letters(item.text);
    if (!said.includes(text)) out.push(`the given Arabic text must stand in the headline of one scene (or run across scenes in order), exactly as given: ${item.text}`);
    else {
      const plainOf = (t: string) => t.normalize("NFC").replace(/[|*۔.،,؛]/g, " ").replace(/\s+/g, " ").trim();
      if (!plainOf(verses.join(" ")).includes(plainOf(item.text))) out.push(`the Arabic vowel marks were changed; copy the text exactly: ${item.text}`);
    }
    if (verses.some((v) => !text.includes(letters(v)))) out.push("it shows Arabic that is not in the given text; use only the given text");
  } else if (verses.length) out.push("it quotes Arabic, but no verified text was given: tell it in Urdu without a quote");
  const refs = s.scenes.map((x) => x.bullets?.[0] ?? "").filter((r) => r.trim());
  if (item?.reference) {
    if (!refs.length) out.push(`the source must be on screen: bullets[0] of the scene with the text = a short Urdu form of "${item.reference}"`);
    const ok = new Set(digits(item.reference));
    if (refs.some((r) => digits(r).some((d) => !ok.has(d)))) out.push(`the source on screen has a number that is not in "${item.reference}"`);
  } else if (refs.length) out.push("it names a source, but none was given");
  return out;
}

const SCRIPT_SYSTEM = `You write short Urdu reels for a Shia devotional brand. Each reel is a small drawn film: ONE place, seen for the whole reel, that changes because of the dhikr, dua or hadith it is about. The viewer first sees their own problem, then the turn, then the change and what it gives them.
Return JSON: {"concepts": [ {"place": string, "device": string, "typicality": number 0-1} ] (4 clearly different ideas, written first; build the least typical one that a viewer understands without sound),
 "place": string (English: the one place or object that is drawn), "device": string (English: what visibly changes in it from the first scene to the last, and why that IS the message),
 "title": string (Urdu), "hook": string (Urdu, <= 9 words),
 "scenes": [ {"headline": string, "subtext"?: string, "bullets"?: [string], "voiceoverText": string, "see": string (English: what the drawing shows and what changes in this scene)} ] (5 to 8),
 "share": {"text": string (who to send it to, <= 8 words, "|" = line break, the ask in *stars*, e.g. "جو قرض سے پریشان ہے، | *اسے بھیجیں*"), "says": string (the same as one spoken sentence)},
 "caption": string (line 1 = the hook with the words people search; then the text, its meaning and what to do in 2 or 3 short lines; last line = send it to someone; no hashtags, no source line: Studio adds it),
 "hashtags": string[] (3-5, no #), "seo": {"keyword": string, "alt": string[]}, "desire": one key of desires or "none", "payoff": string }
${SEO_RULE}
How it is written:
- Scene 1 is the hook: a situation from the viewer's own day or a surprising true image, <= 7 words on screen, understood in one second with the sound off. No greeting, no brand name, no "in this video".
- Then one beat per scene, each a visible step of the same change. Something must happen in the drawing in every scene.
- The given Arabic text stands alone as the headline of its scene, copied exactly with every vowel mark ("|" may split it into lines). Its Urdu meaning is the subtext. bullets[0] of that scene = the given reference in short Urdu form (e.g. "الکافی، ج 2"), never with a number that was not given. No other verse, hadith, reward, count or source than the one given. Never a Sunni book.
- voiceoverText is Urdu script, natural spoken Pakistani Urdu in simple everyday words, full sentences that connect like one person telling a story; 55 to 80 words in the whole reel. In the text's scene the voice says the Arabic itself. Write honorifics in full (صلی اللہ علیہ و آلہ وسلم, علیہ السلام), never as a sign.
- Headlines: 2 to 7 words of Urdu, one or two words in *stars* for the accent colour. The headline is the point, not a copy of the narration.
- The last scene shows the change complete and says what the viewer does today. It never says comment, follow, save or like: the share card comes after it.
- Everything seen is a place, an object, light, weather, plants or animals. No people, no faces, no hands, no prophet, imam, angel or grave.
- Nothing already used: usedWorlds lists the places and devices of earlier reels. Choose another place, another object and another way of changing than all of them.
${WHY_RULE}
${COPY_RULES}
${REJECTED_RULE}`;

export function toScript(r: any, brain: BrandBrain, desire?: Desire): DrawnScript {
  const str = (v: unknown, max = 400) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const scenes: Scene[] = (Array.isArray(r?.scenes) ? r.scenes : []).slice(0, 10).map((x: any, i: number) => {
    const vo = spokenHonorifics(str(x?.voiceoverText));
    const ref = str(Array.isArray(x?.bullets) ? x.bullets[0] : "", 80);
    return {
      id: `s${i + 1}`,
      durationSec: Math.max(3, Math.round((words(vo) / 2.2 + 0.8) * 10) / 10), // the render sets it from the voice
      headline: str(x?.headline),
      ...(str(x?.subtext) ? { subtext: str(x.subtext) } : {}),
      ...(ref ? { bullets: [ref] } : {}),
      ...(vo ? { voiceoverText: vo } : {}),
      mediaQuery: str(x?.see, 300),
    };
  });
  const title = str(r?.title, 120) || str(r?.hook, 120);
  const tags = capHashtags(Array.isArray(r?.hashtags) ? r.hashtags : []);
  const who = str(r?.share?.text, 90) || "جسے اس کی ضرورت ہے، | *اسے بھیجیں*";
  return {
    title,
    hook: str(r?.hook, 120) || title,
    caption: str(r?.caption, 1800),
    hashtags: tags.length ? tags : heuristicHashtags(brain, title),
    seo: normSeo(r?.seo),
    ...readDesire(r ?? {}, desire),
    scenes,
    cta: shareCard(who, spokenHonorifics(str(r?.share?.says, 160)) || who.replace(/[|*]/g, " ").replace(/\s+/g, " ")),
    place: str(r?.place, 200),
    device: str(r?.device, 300),
  };
}

/** Write the script; one that breaks a rule goes back once with what is wrong. */
export async function writeDrawnScript(brand: Brand, brain: BrandBrain, ctx: ScriptContext): Promise<DrawnScript> {
  const posts = listPosts({ brandId: brand.id });
  const input = {
    brand: { name: brand.name, website: brand.website },
    brain: brainForPrompt(brain),
    ...(ctx.pillar ? { about: ctx.pillar } : {}),
    ...(ctx.item ? { text: ctx.item.text, meaning: ctx.item.translation, ...(ctx.item.reference ? { reference: ctx.item.reference } : { referenceNote: "No reference was given: name no source." }) } : { textNote: "No verified text was given: quote no verse, dua or hadith and name no source." }),
    ...(ctx.occasion ? { occasion: ctx.occasion } : {}),
    ...desireForPrompt(brand, brain, ctx.desire, ctx.desire ? undefined : nextDesire(recentDesires(posts), DESIRES, posts.length)),
    usedWorlds: usedWorlds(brand.id),
    existingTitles: [...posts.slice(-30).map((p) => p.title), ...(ctx.avoidTitles ?? []).slice(-40)],
    ...(rejectedForPrompt(brand.id).length ? { rejectedBefore: rejectedForPrompt(brand.id) } : {}),
  };
  let raw = await askJson<any>(SCRIPT_SYSTEM, JSON.stringify(input), 8000);
  let script = toScript(raw, brain, ctx.desire);
  let bad = scriptProblems(script, ctx.item);
  for (let k = 0; bad.length && k < 2; k++) {
    raw = await askJson<any>(SCRIPT_SYSTEM, JSON.stringify({ ...input, yourDraft: raw, fix: bad, fixNote: "Return the whole reel again with these problems fixed and the rest unchanged." }), 8000);
    script = toScript(raw, brain, ctx.desire);
    bad = scriptProblems(script, ctx.item);
  }
  if (bad.length) throw new Error(`the script broke the rules three times (${bad.join("; ").slice(0, 300)})`);
  return script;
}

/** The last raw drawing (also of a reel whose drawing failed), to look at or to hand in a corrected one. */
export const drawingDraft = (postId: string) => readDraft(postId);

export async function buildDrawnSpec(brand: Brand, scenes: Scene[], cta: TemplateCta | undefined, world?: DrawnWorld): Promise<HtmlReelSpec> {
  const h = await loadHyperframes();
  return { ...h.buildFromTemplate(DRAWN, { brand: brandStyleRef(brand), scenes, cta, ...(world ? { world } : {}) }), runningText: true };
}

/** Are drawn stories on for this brand's reels? */
export const drawsStories = (recipe: ReelRecipe, type: string) => type === "reel" && recipe.drawnStories === true;

// ---------------------------------------------------------------- the drawing

const FORMAT = `The drawing is JSON:
{"name": string (the place, English), "device": string (what changes, English),
 "defs": string (SVG gradients, clipPaths, masks with ids),
 "layers": [ {"id": string, "svg": string (SVG shapes), "origin": [x, y] (the point it turns and grows around), "start"?: STATE, "idle"?: "sway"|"float"|"pulse"|"twinkle"|"drift"} ] (12 to 30, back to front),
 "moves": [ {"scene": number (1 = first), "layer": id, "to": STATE, "at"?: number 0-0.9 (when in the scene), "dur"?: seconds, "ease"?: "smooth"|"out"|"in"|"spring"|"linear"} ],
 "camera": [ {"scene": number, "x": number, "y": number (the point it looks at), "zoom": number 1-2.2} ],
 "text": {"look": "bare"|"paper"|"glass"|"ribbon", "ink": hex, "panel": hex, "accent": hex, "low"?: number[] (scenes whose text sits below the subject)}}
STATE = {"x"?, "y"?: px moved from where it is drawn, "scale"?, "rotate"?: degrees, "opacity"?: 0-1, "draw"?: 0-1 (how much of the layer's lines with class="draw" is drawn: a thread, a crack, a path)}. A state lasts until a later move changes it.
Canvas 1080 x 1920, origin top left. Allowed tags: g path circle ellipse rect line polyline polygon linearGradient radialGradient stop clipPath mask. Colours are attributes (fill, stroke); no style attribute, no text, no image, no filter, no link, no script. Use single quotes inside the svg strings.`;

const DRAW_SYSTEM = `You are an illustrator and animator. You draw one flat, warm, carefully composed vector world for a vertical reel and move it scene by scene, like a small animated film. It is drawn in code, so its quality is in its shapes: believable silhouettes with curves, three tones per object (base, shade, highlight), depth from back to front, light that falls from one side, and one clear subject.
${FORMAT}
Rules:
- One place for the whole reel. The background covers the whole canvas (draw 80 px past every edge) with at least three depths (sky or wall, middle, foreground).
- The subject is large: 500 to 850 px wide, its middle between y 850 and y 1180. The text starts at y 260 and is as tall as the scene's "textHeight" (for scenes in "low" it ends at y 1260 instead: then the subject stands above it). In the scene with the verse the text reaches y 860, so what matters then happens below that. Running captions sit at y 1330 to 1470 and the app covers what is below y 1500 and the right 130 px below y 1000: only ground or background there.
- Every scene has moves that show its "see" line, and by its end the picture is visibly different from the scene before. The first frame already shows the problem. The last scene is the change complete: the richest, brightest frame.
- Whatever appears later exists from the start with opacity 0, scale 0 or draw 0, and is moved in. Things grow from their base (set origin) and come one after another ("at").
- Light tells the feeling: put another sky or a light wash as a layer with opacity and fade it as the story turns.
- 3 to 6 layers have idle movement so nothing is ever a still picture. The camera moves gently: 2 or 3 changes in the reel, zoom 1 in the last scene. It shows an area 1080 / zoom wide and 1920 / zoom high around (x, y): at zoom 1.3 that is only 830 px wide, so anything drawn outside it is cut off. Zoom past 1.1 only onto one object; when a scene needs two things far apart, stay at zoom 1.
- Fill the picture: two buildings that face each other are each 320 to 370 px wide, whole inside x 30 to 1050, with 320 px or more of open space between them; what changes between them fills that space and hangs or stands clearly in it. A thread or rope is a slack curve 8 to 12 px thick with its own shadow line, never a fat band. The lower third is scenery with depth (a valley with a river, far trees, a path), not one flat colour. Distant hills, sky and empty ground are the setting, never most of the picture.
- Text colours: ink on panel must be easy to read (contrast 7 or more) and both belong to the scene's palette. Choose a look the last reels did not use.
- No people, faces, hands or human silhouettes. No writing or letters. Nothing that stands for a prophet, imam, angel or God. A mosque or shrine only when the story names one.
- Nothing already used: usedWorlds lists earlier reels. Another place, other objects, another palette.
- What made earlier drawings pass, and what made them fail: a landscape is one "land" layer built of 8 or more overlapping shapes that get darker and larger towards the viewer, not two or three bare rectangles; rock is a few flat facets in three tones (light top facet, middle, dark side), with a lit grass rim on top; a river starts 10 px wide far away, winds, and is 350 px wide at the bottom edge; far trees are 60 px high and near ones 180 px, each of three stacked triangles whose right half is darker. Draw that same land twice, in evening colours and in morning colours, and fade the second one in together with the sky: the whole world then changes its light, not only the sky. Two mirrored objects are the same shapes with a transform, in other colours.
Keep the whole JSON under 35,000 characters: 15 to 20 layers, coordinates as whole numbers.`;

const LOOK_SYSTEM = `You are the art director. The picture shows the end of every scene of a drawn reel in order, numbered, each under its place for the text (dashed frame) and for the captions (dotted frame). Judge it like a viewer who stops or scrolls:
- Does each object read at once as what it should be? Is anything broken, floating, cut off, overlapping wrongly, upside down or out of scale?
- Does each scene show its "see" line and differ from the one before? Is the last frame the best one?
- Is the subject large and clear, and free of the dashed frame? Is the background full to every edge?
- Does it look designed (depth, light, shaded shapes, one palette), or like clip art and bare boxes?
- Any person, face, hand or letters? That is never allowed.
Return JSON {"score": number 1-10 (7 = good enough to publish, 9 = excellent), "problems": string[], "patch": {"layers"?: [whole layers to replace by id, or new ones; a new one may have "after": id of the layer below it], "remove"?: [ids], "moves"?: [ALL moves, only when they change], "camera"?: [...], "defs"?: string (added to the defs), "text"?: {...}}}. When the size or the placing of the main objects is wrong, don't nudge: give those layers again in full, larger and better drawn, with moves and camera to match. A crop that comes from the camera is fixed in "camera". Patch everything you list as a problem; an empty patch only when the score is 9 or more.
${FORMAT}`;

/** The art director's corrections put into the raw drawing (before it is checked again). */
export function patchWorld(raw: any, patch: any): any {
  if (!patch || typeof patch !== "object") return raw;
  const gone = new Set((Array.isArray(patch.remove) ? patch.remove : []).map(String));
  const layers = (raw.layers ?? []).filter((l: any) => !gone.has(String(l?.id)));
  for (const l of Array.isArray(patch.layers) ? patch.layers : []) {
    if (!l?.id || typeof l.svg !== "string") continue;
    const i = layers.findIndex((x: any) => x.id === l.id);
    if (i >= 0) layers[i] = { ...layers[i], ...l };
    else {
      const below = layers.findIndex((x: any) => x.id === l.after);
      layers.splice(below >= 0 ? below + 1 : layers.length, 0, l);
    }
  }
  return {
    ...raw,
    layers,
    ...(Array.isArray(patch.moves) && patch.moves.length ? { moves: patch.moves } : {}),
    ...(Array.isArray(patch.camera) && patch.camera.length ? { camera: patch.camera } : {}),
    ...(typeof patch.defs === "string" && patch.defs.trim() ? { defs: `${raw.defs ?? ""}${patch.defs}` } : {}),
    ...(patch.text && typeof patch.text === "object" ? { text: { ...raw.text, ...patch.text } } : {}),
  };
}

/** About how tall a scene's text is: a headline alone, with a second line, or a verse with its meaning and source. */
const textHeight = (s: Pick<Scene, "subtext" | "bullets">) => (s.bullets?.[0] ? 600 : s.subtext ? 400 : 250);

/** The end of every scene side by side, with the places the text and captions will cover. */
export async function worldSheet(w: DrawnWorld, story: Pick<Scene, "subtext" | "bullets">[], file: string): Promise<string> {
  const scenes = story.length;
  const TW = 360;
  const TH = 640;
  const cols = Math.min(4, scenes);
  const tiles = await Promise.all(
    Array.from({ length: scenes }, async (_, i) => {
      const low = w.text.low?.includes(i + 1);
      const high = textHeight(story[i]);
      const frame = Buffer.from(
        `<svg width="${TW}" height="${TH}" viewBox="0 0 1080 1920"><rect x="80" y="${low ? 1260 - high : 262}" width="920" height="${high}" fill="none" stroke="#FF2D8A" stroke-width="7" stroke-dasharray="26 18"/><rect x="90" y="1330" width="900" height="140" fill="none" stroke="#FF2D8A" stroke-width="6" stroke-dasharray="4 14"/><circle cx="70" cy="80" r="54" fill="#000"/><text x="70" y="104" font-family="sans-serif" font-size="68" font-weight="bold" text-anchor="middle" fill="#fff">${i + 1}</text></svg>`,
      );
      return sharp(Buffer.from(stillSvg(w, i + 1)), { density: 72 }).resize(TW, TH).flatten({ background: "#FF00FF" }).composite([{ input: frame }]).png().toBuffer();
    }),
  );
  await sharp({ create: { width: cols * (TW + 8), height: Math.ceil(scenes / cols) * (TH + 8), channels: 3, background: "#202020" } })
    .composite(tiles.map((input, i) => ({ input, left: (i % cols) * (TW + 8), top: Math.floor(i / cols) * (TH + 8) })))
    .jpeg({ quality: 86 })
    .toFile(file);
  return file;
}

/** Scenes in which nothing moves: they would play as a still picture. */
export const stillScenes = (w: DrawnWorld, scenes: number) => Array.from({ length: scenes }, (_, i) => i + 1).filter((n) => !w.moves.some((m) => m.scene === n));

/** Drawing needs the strongest model (the default one stayed at 5/10 on six tries, 25 Dec 2026); the usual one takes over when it can't be used. */
const DRAW_MODEL = "claude-opus-5-6";
async function withDrawModel<T>(call: (model?: string, effort?: Effort) => Promise<T>): Promise<T> {
  try {
    return await call(DRAW_MODEL, "medium");
  } catch (e: any) {
    console.warn(`[drawn] ${DRAW_MODEL}: ${String(e?.message ?? e).slice(0, 200)}; trying the usual model`);
    return call();
  }
}
/** The drawing inside an answer that wrapped it in another object, or gave its layers by id instead of as a list. */
export function asDrawing(raw: any): any {
  const inner = [raw, raw?.drawing, raw?.world, raw?.json, raw?.patch, Array.isArray(raw) ? raw[0] : undefined].find((x) => x && typeof x === "object" && x.layers) ?? raw;
  if (!inner?.layers || Array.isArray(inner.layers) || typeof inner.layers !== "object") return inner;
  return { ...inner, layers: Object.entries(inner.layers).map(([id, l]) => (typeof l === "string" ? { id, svg: l } : { id, ...(l as object) })) };
}

const GOOD = 7;
const LOOKS = 4;
const DRAW_MS = 900_000;
/** The last raw drawing of a post, kept so the next try (or the owner's note) improves it instead of starting over. */
const draftFile = (postId: string) => path.join(DATA_DIR, "drawn", `${postId.replace(/[^\w-]/g, "")}.json`);
const readDraft = (postId: string): any => {
  try {
    return JSON.parse(fs.readFileSync(draftFile(postId), "utf8"));
  } catch {
    return undefined;
  }
};
function saveDraft(postId: string, raw: any) {
  fs.mkdirSync(path.dirname(draftFile(postId)), { recursive: true });
  fs.writeFileSync(draftFile(postId), JSON.stringify(raw));
}

/** Draw the world for a script, look at it, correct it; throws when it is still not good enough after LOOKS looks. */
export async function drawWorld(post: Pick<Post, "id" | "brandId" | "title">, scenes: Scene[], idea: { place?: string; device?: string; lastTryFailed?: string }, note?: string): Promise<{ world: DrawnWorld; score: number }> {
  const brand = getBrand(post.brandId);
  const story = scenes.map((s, i) => ({ scene: i + 1, onScreen: [s.headline, s.subtext].filter(Boolean).join(" / "), voice: s.voiceoverText, see: s.mediaQuery, textHeight: textHeight(s), seconds: s.durationSec }));
  const ask = { title: post.title, ...idea, scenes: story, brandColors: brand?.brain?.colors, usedWorlds: usedWorlds(post.brandId, post.id), ...(note ? { ownerNote: note } : {}) };
  let raw: any = readDraft(post.id) ?? (await withDrawModel((m, e) => askJson<any>(DRAW_SYSTEM, JSON.stringify(ask), 32000, DRAW_MS, m, e)));
  let best: { world: DrawnWorld; score: number } | undefined;
  let bestRaw: any;
  let problems: string[] = [];
  for (let look = 1; look <= LOOKS; look++) {
    raw = asDrawing(raw);
    const world = normalizeWorld(raw, scenes.length);
    if (!world) {
      problems = [`the answer had no usable layers: ${JSON.stringify(raw)?.slice(0, 160)}`];
      console.warn(`[drawn] ${post.id} look ${look}: ${problems[0]}`);
      if (look === LOOKS) break;
      jobNote(problems[0]);
      raw = await withDrawModel((m, e) => askJson<any>(DRAW_SYSTEM, JSON.stringify({ ...ask, problem: "The last answer had no usable layers. Follow the JSON format." }), 32000, DRAW_MS, m, e));
      continue;
    }
    saveDraft(post.id, raw); // a restart in the middle goes on from here
    const file = path.join(os.tmpdir(), `drawn-${post.id}-${look}.jpg`);
    let r: any;
    try {
      await worldSheet(world, scenes, file);
      const still = stillScenes(world, scenes.length);
      const look = JSON.stringify({ scenes: story, ...(still.length ? { nothingMovesInScenes: still } : {}), ...(note ? { ownerNote: note } : {}), drawing: raw });
      r = await withDrawModel((m, e) => askJsonWithImage<any>(LOOK_SYSTEM, look, file, 24000, DRAW_MS, m, e));
    } finally {
      fs.rm(file, { force: true }, () => undefined);
    }
    const score = Math.max(0, Math.min(10, Number(r?.score) || 0)) - (stillScenes(world, scenes.length).length ? 2 : 0);
    problems = (Array.isArray(r?.problems) ? r.problems : []).map(String);
    console.log(`[drawn] ${post.id} look ${look}: ${score}/10${problems.length ? ` (${problems.join("; ").slice(0, 300)})` : ""}`);
    if (!best || score >= best.score) {
      best = { world, score };
      bestRaw = raw;
    }
    if (score >= 9) {
      saveDraft(post.id, raw);
      break;
    }
    raw = patchWorld(raw, r?.patch);
    saveDraft(post.id, raw);
  }
  if (bestRaw && best && best.score >= GOOD) saveDraft(post.id, bestRaw); // the drawing in use is the one a later note corrects
  if (!best || best.score < GOOD) throw new Error(`the drawing is not good enough yet (${best?.score ?? 0}/10): ${problems.join("; ").slice(0, 300)}`);
  return best;
}

// ---------------------------------------------------------------- the job

export const MAX_DRAW_TRIES = 3;
let drawing = false;

/** Ask for a new drawing of a drawn-story reel (its script stays); it renders when the drawing is done. */
export function requestDrawing(postId: string, note?: string): Post | undefined {
  const p = getPost(postId);
  const spec = p?.spec as HtmlReelSpec | undefined;
  if (!p || spec?.template !== DRAWN || !spec.templateInput?.scenes?.length) return undefined;
  if (!note?.trim()) fs.rmSync(draftFile(postId), { force: true }); // no note = another drawing; a note corrects this one
  const next = updatePost(postId, (x) => {
    x.drawing = { tries: 0, render: true, ...(note?.trim() ? { note: note.trim().slice(0, 600) } : {}) };
    x.status = "draft";
    x.error = undefined;
  });
  setImmediate(() => void drawWaiting().catch((e) => console.warn("[drawn]", e?.message ?? e)));
  return next;
}

/** Draw the next waiting post (one at a time, soonest slot first). Returns the post it worked on. */
export async function drawWaiting(draw: typeof drawWorld = drawWorld): Promise<string | undefined> {
  if (drawing) return undefined;
  const p = listPosts({ status: "draft" })
    .filter((x) => x.drawing)
    .sort((a, b) => (a.scheduledAt ?? "9").localeCompare(b.scheduledAt ?? "9"))[0];
  if (!p?.drawing) return undefined;
  drawing = true;
  try {
    const ti = (p.spec as HtmlReelSpec).templateInput!;
    const { world } = await asBrandOwner(p.brandId, () => draw(p, ti.scenes, { place: p.drawing!.place, device: p.drawing!.device, ...(p.drawing!.said ? { lastTryFailed: p.drawing!.said } : {}) }, p.drawing!.note));
    const now = getPost(p.id);
    if (!now?.drawing) return p.id; // deleted or changed meanwhile
    const cur = (now.spec as HtmlReelSpec).templateInput!;
    const spec = await buildDrawnSpec(getBrand(p.brandId)!, cur.scenes, cur.cta, world);
    const render = now.drawing.render;
    updatePost(p.id, (x) => {
      const { voiceover: _v, ...rest } = x.spec as HtmlReelSpec;
      x.spec = { ...rest, ...spec, ...(_v ? { voiceover: _v } : {}) } as HtmlReelSpec;
      x.drawing = undefined;
      x.error = undefined;
    });
    // an autopilot draft is picked up by its own render feeder
    if (render) (await import("./render.ts")).enqueueRender(p.id, "drawn story");
  } catch (e: any) {
    const said = String(e?.message ?? e).slice(0, 400);
    jobNote(`${p.title}: ${said}`);
    console.warn(`[drawn] ${p.id}: ${said}`);
    updatePost(p.id, (x) => {
      if (!x.drawing) return;
      const tries = x.drawing.tries + 1;
      if (tries >= MAX_DRAW_TRIES) {
        x.drawing = undefined;
        x.status = "failed";
        x.error = `Couldn't draw this story: ${said}`;
      } else x.drawing = { ...x.drawing, tries, said };
    });
  } finally {
    drawing = false;
  }
  return p.id;
}

export function startDrawnStories() {
  startJob({ name: "drawn-stories", label: "Drawn stories: draw the next reel's world", everyMs: 60_000, firstMs: 45_000, skipsOnRenderPc: true, logTag: "drawn" }, async () => {
    if ((await import("./cloud-config.ts")).workerMode()) return;
    await drawWaiting();
  });
}
