// Audio for reels/stories (both engines), using the ffmpeg-static / ffprobe-static binaries that ship in
// hyperframes/node_modules.
//
// Flow per render:
//   1. attachAutoMusic()   — before rendering: pick a mood-matched track (unless the user removed music).
//   2. prepareHtmlVoice()  — HyperFrames only: synthesize narration, re-time template scenes, rebuild the HTML.
//   3. rendererSpec()      — Remotion gets the spec WITHOUT voice/music (the renderer outputs a silent track).
//   4. masterRender()      — after rendering: keep the silent render as reel.raw.mp4, then mix voice + music
//                            (music ducked under the voice, faded in/out), loudness-normalize to -14 LUFS /
//                            -1.5 dBTP (two-pass loudnorm), AAC 192k 48 kHz, video stream copied. The encoded file
//                            is measured; if AAC pushed peaks over the limit it is encoded once more with a lower
//                            limiter ceiling (correctedCeiling). There is
//                            always an audio track (silence if nothing else).
//   remixPost()            — re-runs step 4 on the kept raw render (music change without a full re-render).
import path from "node:path";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type { HtmlReelSpec, MusicRef, Post, ReelSpec, Scene } from "../../shared/types.ts";
import { openerSeconds } from "../../shared/opener.ts";
import { DATA_DIR, ROOT_DIR, fileUrlFor, localPathForUrl } from "./config.ts";
import { getBrand, getPost, getSettings, updatePost, secrets } from "./db.ts";
import { loadVoice, tryLoad, type HyperframesModule } from "./engines.ts";

// ---------------------------------------------------------------- binaries
const hfRequire = createRequire(path.join(ROOT_DIR, "hyperframes", "package.json"));
function resolveBin(pkg: string, pick: (m: any) => string | undefined, env: string): string | undefined {
  if (process.env[env] && fs.existsSync(process.env[env]!)) return process.env[env];
  try {
    const p = pick(hfRequire(pkg));
    if (p && fs.existsSync(p)) return p;
  } catch {
    /* not installed */
  }
  return undefined;
}
export const FFMPEG = resolveBin("ffmpeg-static", (m) => (typeof m === "string" ? m : m?.default), "FFMPEG_PATH");
export const FFPROBE = resolveBin("ffprobe-static", (m) => m?.path, "FFPROBE_PATH");

function run(bin: string | undefined, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (!bin) return reject(new Error("ffmpeg/ffprobe not found (run npm install inside hyperframes/)"));
    const p = spawn(bin, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr = (stderr + d).slice(-60_000)));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve({ stdout, stderr }) : reject(new Error(`${path.basename(bin)} exited ${code}: ${stderr.slice(-1500)}`))));
  });
}

export async function probeMedia(file: string): Promise<{ durationSec: number; hasAudio: boolean; hasVideo: boolean; width?: number; height?: number }> {
  const { stdout } = await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", file]);
  const j = JSON.parse(stdout || "{}");
  const types = (j.streams ?? []).map((s: any) => s.codec_type);
  const v = (j.streams ?? []).find((s: any) => s.codec_type === "video");
  return { durationSec: Number(j.format?.duration) || 0, hasAudio: types.includes("audio"), hasVideo: types.includes("video"), width: v?.width, height: v?.height };
}

export interface Loudness {
  I: number;      // integrated LUFS
  TP: number;     // true peak dBTP
  LRA: number;
  thresh: number;
  offset: number;
}
function parseLoudnorm(stderr: string): Loudness | undefined {
  const i = stderr.lastIndexOf("{");
  const j = stderr.lastIndexOf("}");
  if (i < 0 || j < i) return undefined;
  try {
    const o = JSON.parse(stderr.slice(i, j + 1));
    const r = {
      I: Number(o.input_i),
      TP: Number(o.input_tp),
      LRA: Number(o.input_lra),
      thresh: Number(o.input_thresh),
      offset: Number(o.target_offset),
    };
    return Object.values(r).every(Number.isFinite) ? r : undefined;
  } catch {
    return undefined;
  }
}

/** Integrated loudness of a file's first audio stream (loudnorm analysis). */
export async function measureLoudness(file: string): Promise<Loudness | undefined> {
  const { stderr } = await run(FFMPEG, ["-hide_banner", "-nostats", "-i", file, "-map", "0:a:0", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"]);
  return parseLoudnorm(stderr);
}
const loudCache = new Map<string, number | undefined>();
async function fileLufs(file: string): Promise<number | undefined> {
  const st = fs.statSync(file);
  const key = `${file}|${st.size}|${st.mtimeMs}`;
  if (!loudCache.has(key)) {
    const l = await measureLoudness(file).catch(() => undefined);
    loudCache.set(key, l && l.I > -70 ? l.I : undefined);
  }
  return loudCache.get(key);
}

// ---------------------------------------------------------------- mixing / mastering
export interface VoiceSegment {
  startMs: number;  // slice of the narration file
  endMs: number;
  atMs: number;     // where it starts on the video timeline
}
export interface MasterInput {
  videoPath: string;           // input render (its own audio stream, if any, is kept in the mix)
  outPath: string;
  voice?: { path: string; segments?: VoiceSegment[]; delayMs?: number; room?: string }; // delayMs: narration starts after a hook opener; room: impulse response of a soft studio hall
  music?: { path: string; volume: number };
  sfx?: { path: string };      // sound-effects bed, already placed on the video timeline (sfx.ts)
  duckUnderVideo?: boolean;    // no separate voice: duck the music under the video's own sound (a long video's narration)
}
export const TARGET_LUFS = -14;
export const TARGET_TP = -1.5;
const STEM_LUFS = -16;         // voice / music are first levelled to this, then mixed
const ROOM_DB = 24;            // the room impulse is spread out and quiet: this puts it about 15 dB under the voice
const FMT = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo";
const f3 = (n: number) => (Math.round(n * 1000) / 1000).toString();

/**
 * Build the audio filter graph (without the final loudnorm). Returns the graph and the input args.
 * solo (audio reviewer): keep only the voice, or only the bed (music, effects, the render's own sound) as it sits under
 * the voice, ducking included. The final loudnorm is one linear gain, so the levels measured this way match the master.
 */
async function buildGraph(inp: MasterInput, D: number, videoHasAudio: boolean, solo?: "voice" | "bed") {
  const inputs: string[] = ["-i", inp.videoPath];
  const g: string[] = [];
  let mix: string[] = [];
  let idx = 1;
  let voiceLabel: string | undefined;
  let origMixed = false;

  if (inp.voice && fs.existsSync(inp.voice.path)) {
    const vi = idx++;
    inputs.push("-i", inp.voice.path);
    const lufs = await fileLufs(inp.voice.path);
    const gain = lufs === undefined ? 0 : Math.max(-12, Math.min(24, STEM_LUFS - lufs));
    // level → clean-up (rumble high-pass, gentle compression)
    const base = `[${vi}:a]${FMT},volume=${f3(gain)}dB,highpass=f=80,acompressor=threshold=-18dB:ratio=3:attack=5:release=100:makeup=1.5${inp.voice.room ? ",bass=g=2.5:f=140,equalizer=f=3000:t=q:w=1.2:g=-1.5" : ""}`;
    const segs = (inp.voice.segments ?? []).filter((s) => s.endMs > s.startMs);
    if (segs.length) {
      g.push(`${base},asplit=${segs.length}${segs.map((_, k) => `[vs${k}]`).join("")}`);
      segs.forEach((s, k) => {
        const at = Math.max(0, Math.round(s.atMs));
        g.push(`[vs${k}]atrim=start=${f3(s.startMs / 1000)}:end=${f3(s.endMs / 1000)},asetpts=PTS-STARTPTS,adelay=${at}:all=1[vd${k}]`);
      });
      const joined = segs.length > 1 ? `${segs.map((_, k) => `[vd${k}]`).join("")}amix=inputs=${segs.length}:normalize=0:duration=longest,` : `[vd0]`;
      g.push(`${joined}apad=whole_dur=${f3(D)},atrim=end=${f3(D)}[voice]`);
    } else {
      const delay = Math.max(0, Math.round(inp.voice.delayMs ?? 0));
      g.push(`${base},${delay ? `adelay=${delay}:all=1,` : ""}apad=whole_dur=${f3(D)},atrim=end=${f3(D)}[voice]`);
    }
    voiceLabel = "voice";
    if (inp.voice.room) {
      // after the lines are placed, so an echo rings on into the pause instead of being cut with its line
      const ri = idx++;
      inputs.push("-i", inp.voice.room);
      g.push(`[voice]asplit=2[vdry][vsend]`);
      g.push(`[${ri}:a]${FMT}[room]`);
      g.push(`[vsend][room]afir=gtype=none,volume=${ROOM_DB}dB[vwet]`);
      g.push(`[vdry][vwet]amix=inputs=2:normalize=0:duration=longest,apad=whole_dur=${f3(D)},atrim=end=${f3(D)}[vroom]`);
      voiceLabel = "vroom";
    }
  }

  if (inp.music && fs.existsSync(inp.music.path) && inp.music.volume > 0) {
    const mi = idx++;
    // A track shorter than the reel loops inside the filter graph (aloop). ffmpeg's -stream_loop input
    // option never finishes when a loop boundary lands exactly on the reel's end (4 s or 8 s music under
    // an 8 s reel), which hung renders; aloop has no such case. A long-enough track needs no loop.
    const musicSec = (await probeMedia(inp.music.path).catch(() => undefined))?.durationSec ?? 0;
    const loop = !(musicSec >= D + 0.5) ? ",aloop=loop=-1:size=2147483647" : "";
    inputs.push("-i", inp.music.path);
    const lufs = await fileLufs(inp.music.path);
    const level = STEM_LUFS - (lufs ?? STEM_LUFS);
    // relative level only matters when something else is in the mix; alone, the master loudnorm sets the level
    const rel = voiceLabel || videoHasAudio ? 20 * Math.log10(Math.max(0.01, inp.music.volume)) : 0;
    const fadeOut = Math.min(2, D / 4);
    g.push(
      `[${mi}:a]${FMT}${loop},volume=${f3(Math.max(-30, Math.min(24, level + rel)))}dB,atrim=end=${f3(D)},asetpts=PTS-STARTPTS,` +
        `afade=t=in:st=0:d=${f3(Math.min(1, D / 4))},afade=t=out:st=${f3(Math.max(0, D - fadeOut))}:d=${f3(fadeOut)}[mus]`,
    );
    if (voiceLabel) {
      // duck the music ~8–10 dB while the voice speaks
      g.push(`[${voiceLabel}]asplit=2[vmix][vsc]`);
      g.push(`[mus][vsc]sidechaincompress=threshold=0.05:ratio=4:attack=20:release=400[mduck]`);
      mix.push("[vmix]", "[mduck]");
    } else if (videoHasAudio && inp.duckUnderVideo && !solo) {
      // the narration is already in the video (joined long-video chapters): it drives the ducking
      g.push(`[0:a]${FMT},asplit=2[orig][osc]`);
      g.push(`[mus][osc]sidechaincompress=threshold=0.05:ratio=4:attack=20:release=400[mduck]`);
      mix.push("[orig]", "[mduck]");
      origMixed = true;
    } else mix.push("[mus]");
  } else if (voiceLabel) mix.push(`[${voiceLabel}]`);

  if (inp.sfx && fs.existsSync(inp.sfx.path)) {
    const si = idx++;
    inputs.push("-i", inp.sfx.path);
    // effects sit under the voice (which is levelled to STEM_LUFS); the bed is synthesized at a fixed level
    // the 16 kHz low-pass takes off the very top of the clicks: inaudible on a phone, but it is what the AAC encoder
    // turns into peaks above the limiter's ceiling
    g.push(`[${si}:a]${FMT},lowpass=f=16000,volume=-5dB,apad=whole_dur=${f3(D)},atrim=end=${f3(D)}[sfx]`);
    mix.push("[sfx]");
  }

  if (videoHasAudio && !origMixed) {
    g.push(`[0:a]${FMT}[orig]`);
    mix.push("[orig]");
  }
  if (solo) {
    const isVoice = (l: string) => l === "[vmix]" || l === `[${voiceLabel}]`;
    for (const l of mix) if (isVoice(l) !== (solo === "voice")) g.push(`${l}anullsink`); // a dropped stream must still end somewhere
    mix = mix.filter((l) => isVoice(l) === (solo === "voice"));
  }
  if (!mix.length) return undefined;
  const body = mix.length > 1 ? `${mix.join("")}amix=inputs=${mix.length}:normalize=0:duration=longest,` : `${mix[0]}`;
  g.push(`${body}apad=whole_dur=${f3(D)},atrim=end=${f3(D)}[mix]`);
  return { inputs, graph: g.join(";") };
}

/** Peak limiter ceiling (linear, about -2 dBFS) of the first mastering pass. */
export const LIMITER_CEILING = 0.79;
/** Re-encode when the encoded file's true peak is above this (the sound check warns above -1 dBTP). */
export const TP_RECHECK = -1.2;

/**
 * Encode, measure, correct: the limiter works on samples before the AAC encode, and the encoder can push sharp
 * transients (bead clicks, chimes) a few dB past it. When the encoded file peaks above TP_RECHECK, the second pass
 * lowers the limiter ceiling by the overshoot plus a margin. Only the peaks come down, so the loudness barely moves.
 * Returns undefined when no second pass is needed.
 */
export function correctedCeiling(ceiling: number, truePeak: number | undefined): number | undefined {
  if (truePeak === undefined || !Number.isFinite(truePeak) || truePeak <= TP_RECHECK) return undefined;
  const cutDb = truePeak - TARGET_TP + 0.5;
  return Math.max(0.25, ceiling * Math.pow(10, -cutDb / 20));
}

/** Mix + master. Writes inp.outPath (video copied). Returns the measured output loudness. */
export async function masterAudio(inp: MasterInput): Promise<{ lufs?: number; truePeak?: number }> {
  const info = await probeMedia(inp.videoPath);
  if (!info.hasVideo) throw new Error("render has no video stream");
  const D = info.durationSec || 1;
  const built = await buildGraph(inp, D, info.hasAudio);
  const tmp = inp.outPath.replace(/\.mp4$/i, "") + `.mastering-${process.pid}.mp4`;
  const outArgs = ["-map", "0:v:0", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-t", f3(D), "-movflags", "+faststart", "-y", tmp];
  try {
    if (!built) {
      // nothing to mix: add a silent stereo track (Instagram handles stream-less videos poorly)
      await run(FFMPEG, ["-hide_banner", "-loglevel", "error", "-i", inp.videoPath, "-f", "lavfi", "-t", f3(D), "-i", "anullsrc=r=48000:cl=stereo", "-filter_complex", "[1:a]anull[aout]", ...outArgs]);
    } else {
      // pass 1: measure the mix
      const target = `I=${TARGET_LUFS}:TP=${TARGET_TP}:LRA=11`;
      const p1 = await run(FFMPEG, ["-hide_banner", "-nostats", ...built.inputs, "-filter_complex", `${built.graph};[mix]loudnorm=${target}:print_format=json[aout]`, "-map", "[aout]", "-f", "null", "-"]);
      const m = parseLoudnorm(p1.stderr);
      // pass 2: linear normalization with the measured values (silent mixes are just encoded), then a peak limiter at
      // about -2 dBFS: linear loudnorm can't hold the true-peak target by itself and AAC adds overshoot, which left
      // reels sitting right on the -1 dBTP limit of the sound check
      const norm = (ceiling: number) =>
        m && m.I > -60
          ? `[mix]loudnorm=${target}:measured_I=${m.I}:measured_TP=${m.TP}:measured_LRA=${m.LRA}:measured_thresh=${m.thresh}:offset=${m.offset}:linear=true,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,alimiter=limit=${ceiling.toFixed(4)}:attack=3:release=60:level=disabled[aout]`
          : `[mix]anull[aout]`;
      await run(FFMPEG, ["-hide_banner", "-loglevel", "error", ...built.inputs, "-filter_complex", `${built.graph};${norm(LIMITER_CEILING)}`, ...outArgs]);
      // pass 3 (only when needed): the encoder pushed peaks past the ceiling; encode again with a lower one
      if (m && m.I > -60) {
        const first = await measureLoudness(tmp).catch(() => undefined);
        const lower = correctedCeiling(LIMITER_CEILING, first?.TP);
        if (lower !== undefined) {
          console.log(`[audio] ${path.basename(path.dirname(inp.outPath))}: encoded peak ${first!.TP.toFixed(1)} dBTP, encoding again with the limiter at ${(20 * Math.log10(lower)).toFixed(1)} dBFS`);
          await run(FFMPEG, ["-hide_banner", "-loglevel", "error", ...built.inputs, "-filter_complex", `${built.graph};${norm(lower)}`, ...outArgs]);
        }
      }
    }
    fs.renameSync(tmp, inp.outPath);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  const out = await measureLoudness(inp.outPath).catch(() => undefined);
  return { lufs: out?.I, truePeak: out?.TP };
}

// ---------------------------------------------------------------- render integration
type AudioSpec = (ReelSpec | HtmlReelSpec) & { music?: MusicRef; musicOff?: boolean };

/** Before rendering: attach an auto-picked track when auto-music is on and the user has not removed music. */
export async function attachAutoMusic(postId: string): Promise<void> {
  const s = getSettings();
  let post = getPost(postId);
  if (!post || post.type === "carousel") return;
  // a sound-effect pack the brand's last videos didn't use (kept once picked, so re-renders sound the same)
  if ((post.spec as ReelSpec).sfxPack == null && !(post.spec as ReelSpec).sfxOff) {
    const { pickFresh, recentBrandVideos } = await import("./music.ts");
    const packs = Array.from({ length: Math.max(1, Number((s as any).sfxPacks) || 12) }, (_, i) => i);
    const used = recentBrandVideos(post).map((p) => String((p.spec as any)?.sfxPack ?? "")).filter(Boolean);
    const pack = pickFresh(packs, String, used, post.id) ?? 0;
    post = updatePost(postId, (x) => {
      if ((x.spec as ReelSpec).sfxPack == null) (x.spec as ReelSpec).sfxPack = pack;
    }) ?? post;
  }
  // how many scene cuts get a whoosh (current setting, so changing it applies to the next render)
  {
    const n = Number((s as any).sfxTransitions ?? 2);
    if ((post.spec as ReelSpec).sfxTransitions !== n) post = updatePost(postId, (x) => void ((x.spec as ReelSpec).sfxTransitions = n)) ?? post;
  }
  // the brand's own sound effects ("sfx-<kind>-….mp3" audio files on the brand): one per kind for this reel
  if (!(post.spec as any).sfxFiles && !(post.spec as ReelSpec).sfxOff) {
    const { getAssetsSfx } = await import("./sfx-library.ts");
    const files = getAssetsSfx(post.brandId, Number((post.spec as ReelSpec).sfxPack) || 0);
    if (Object.keys(files).length) post = updatePost(postId, (x) => void ((x.spec as any).sfxFiles = files)) ?? post;
  }
  if (!s.autoMusic) return;
  const spec = post.spec as AudioSpec;
  if (spec.music?.src || spec.musicOff) return;
  const { autoMusicFor } = await import("./music.ts");
  const ref = await autoMusicFor(post).catch((e) => {
    console.warn("[audio] auto-music pick failed:", e?.message ?? e);
    return undefined;
  });
  if (!ref) return;
  updatePost(postId, (x) => {
    const sp = x.spec as AudioSpec;
    if (!sp.music?.src && !sp.musicOff) sp.music = ref;
  });
}

/** The spec handed to the Remotion renderer: voice and music are mixed by masterRender() instead. */
export function rendererSpec<T extends ReelSpec>(spec: T): T {
  const { music: _m, voiceover: _v, ...rest } = spec;
  return rest as T;
}

async function configureVoiceModule(v: { configure?: (o: any) => void }) {
  try {
    v.configure?.({ pexelsApiKey: secrets.pexels(), pixabayApiKey: secrets.pixabay(), geminiApiKey: secrets.gemini() ?? "", ffmpegPath: FFMPEG, dataDir: DATA_DIR });
  } catch {
    /* optional */
  }
}

/**
 * HyperFrames: synthesize narration (template scenes' voiceoverText, or spec.narration for custom HTML).
 * Template reels get their scenes stretched to the narration and the HTML rebuilt, with each scene's line
 * placed at the scene start. Persists and returns the updated spec.
 */
/** Is this html still exactly what its template built (by fingerprint, or by building it again)? */
function templateHtml(spec: HtmlReelSpec, h: HyperframesModule): boolean {
  if (spec.htmlHash && createHash("sha1").update(spec.html).digest("hex") === spec.htmlHash) return true;
  try {
    return !!spec.template && !!spec.templateInput && h.buildFromTemplate(spec.template, spec.templateInput).html === spec.html;
  } catch {
    return false;
  }
}

/**
 * A template reel whose scenes changed after it was built (tool screens, picture gate, family-safe drop) gets its html
 * built again from the scenes, keeping their timing; before this the render showed the old, picture-less html (20 Dec 2026).
 * Hand-edited html is left alone.
 */
export function syncTemplateHtml(postId: string, spec: HtmlReelSpec, h: HyperframesModule): HtmlReelSpec {
  const ti = spec.templateInput;
  if (!spec.template || !ti || !Array.isArray(ti.scenes) || !spec.htmlHash) return spec;
  if (createHash("sha1").update(spec.html).digest("hex") !== spec.htmlHash) return spec; // edited by hand
  let rebuilt: HtmlReelSpec;
  try {
    rebuilt = h.buildFromTemplate(spec.template, ti);
  } catch (e: any) {
    console.warn("[audio] couldn't rebuild the template html:", e?.message ?? e);
    return spec;
  }
  if (rebuilt.html === spec.html) return spec;
  const next: HtmlReelSpec = { ...spec, html: rebuilt.html, htmlHash: rebuilt.htmlHash, assets: rebuilt.assets, durationSec: rebuilt.durationSec };
  updatePost(postId, (x) => void (x.spec = next));
  console.log(`[audio] ${postId}: scenes changed since the html was built; rebuilt it from the template`);
  return next;
}

export async function prepareHtmlVoice(postId: string, spec: HtmlReelSpec, outDir: string, h: HyperframesModule): Promise<HtmlReelSpec> {
  const s = getSettings();
  spec = syncTemplateHtml(postId, spec, h);
  if (!s.autoVoiceover || spec.voiceover?.src) return spec;
  const ti = spec.templateInput;
  let tplScenes: Scene[] = ti && spec.template && Array.isArray(ti.scenes) ? ti.scenes : [];
  if (tplScenes.length) {
    // Only re-time when the HTML is still exactly the template's output; never overwrite hand/LLM-edited HTML.
    if (!templateHtml(spec, h)) {
      console.warn("[audio] HTML was edited after it was built from the template; not re-timing it to a voiceover");
      tplScenes = [];
    }
  }
  const tplLines = tplScenes.filter((sc) => sc.voiceoverText?.trim());
  const narr = tplLines.length ? [] : (spec.narration ?? []).filter((n) => n?.text?.trim());
  if (!tplLines.length && !narr.length) return spec;
  const v = await tryLoad(loadVoice);
  if (!v) return spec;
  try {
    await configureVoiceModule(v);
    const voDir = path.join(outDir, "voice");
    fs.mkdirSync(voDir, { recursive: true });
    const CTA_LINE = "end-card";
    const ctaLine = tplLines.length ? ti?.cta?.voiceoverText?.trim() : undefined;
    const lines = tplLines.length
      ? [...tplLines.map((sc) => ({ id: sc.id, text: sc.voiceoverText!.trim() })), ...(ctaLine ? [{ id: CTA_LINE, text: ctaLine }] : [])]
      : narr.map((n, i) => ({ id: String(n.id ?? `n${i + 1}`), text: n.text.trim() }));
    // same voice/language choice as Remotion reels (Urdu script → Urdu voice, brand voice override)
    const { narrationFor } = await import("./language.ts");
    const brandId = getPost(postId)?.brandId;
    const vo = narrationFor({ voice: spec.voice, scenes: lines.map((l) => ({ id: l.id, durationSec: 3, headline: "", voiceoverText: l.text })) } as unknown as ReelSpec, brandId ? getBrand(brandId) : undefined, s.voice);
    const res = await v.synthesizeScenes(lines, { voice: vo.voice, lang: vo.lang, style: spec.voiceStyle ?? (brandId ? getBrand(brandId)?.brain?.voiceStyle : undefined), outDir: voDir });
    let audioPath = res.path;
    if (!path.resolve(audioPath).startsWith(path.resolve(DATA_DIR))) {
      const dest = path.join(voDir, "narration" + (path.extname(audioPath) || ".wav"));
      fs.copyFileSync(audioPath, dest);
      audioPath = dest;
    }
    let next: HtmlReelSpec;
    // running text: when each word of the narration is spoken
    const spokenWords = tplLines.length && spec.runningText ? await v.transcribeWords(res.path, { lang: vo.lang === "en" ? "en" : "ur" }).catch((e: any) => (console.warn("[audio] running text skipped:", e?.message ?? e), [])) : [];
    if (tplLines.length) {
      const LEAD = 0.15; // narration starts just after the scene's entrance
      const PAD = 0.4;
      const timing = new Map(res.scenes.map((t) => [t.id, t]));
      const segments: VoiceSegment[] = [];
      let t = 0;
      const scenes = tplScenes.map((sc) => {
        const tm = timing.get(sc.id);
        let dur = Number(sc.durationSec) || 3;
        if (tm) {
          dur = Math.max(dur * 0.6, 1.5, (tm.endMs - tm.startMs) / 1000 + LEAD + PAD);
          segments.push({ startMs: tm.startMs, endMs: tm.endMs, atMs: Math.round((t + LEAD) * 1000) });
        }
        dur = Math.min(20, Math.max(1.2, Math.ceil(dur * 10) / 10)); // same clamp/rounding as the templates
        t += dur;
        const spoken = tm ? spokenWords.filter((w) => (w.startMs + w.endMs) / 2 >= tm.startMs && (w.startMs + w.endMs) / 2 < tm.endMs).map((w) => ({ text: w.text, at: Math.round(Math.max(0, w.startMs - tm.startMs) + LEAD * 1000) / 1000 })) : [];
        const { spoken: _old, ...rest } = sc;
        return { ...rest, durationSec: dur, ...(spoken.length ? { spoken } : {}) };
      });
      // the end card stays up until its own line is finished
      let cta = ti!.cta;
      const end = cta && timing.get(CTA_LINE);
      if (cta && end) {
        cta = { ...cta, durationSec: Math.ceil(((end.endMs - end.startMs) / 1000 + LEAD + 0.8) * 10) / 10 };
        segments.push({ startMs: end.startMs, endMs: end.endMs, atMs: Math.round((t + LEAD) * 1000) });
      }
      const rebuilt = h.buildFromTemplate(spec.template!, { brand: ti!.brand ?? spec.brand!, scenes, cta, ...(ti!.series ? { series: ti!.series } : {}), ...(ti!.world ? { world: ti!.world } : {}) });
      next = {
        ...spec,
        html: rebuilt.html,
        htmlHash: rebuilt.htmlHash,
        durationSec: rebuilt.durationSec,
        assets: rebuilt.assets,
        templateInput: { brand: ti!.brand ?? spec.brand!, scenes, ...(cta ? { cta } : {}), ...(ti!.series ? { series: ti!.series } : {}), ...(ti!.world ? { world: ti!.world } : {}) },
        voiceover: { src: fileUrlFor(audioPath), segments },
      };
    } else {
      next = { ...spec, voiceover: { src: fileUrlFor(audioPath) } };
    }
    updatePost(postId, (x) => {
      x.spec = next;
    });
    return next;
  } catch (e: any) {
    // no fallback voice and no silent reel: the post fails and shows why (owner, 14 Dec 2026)
    throw new Error(`Voice-over failed: ${e?.message ?? e}`);
  }
}

export function rawPathFor(videoPath: string) {
  return videoPath.replace(/\.mp4$/i, "") + ".raw.mp4";
}

/** What goes into a post's mix: voice (with its timing), music, sound effects. Shared by mastering and the audio reviewer. */
export async function mixInputsFor(post: Post, rawPath: string, videoPath: string): Promise<Omit<MasterInput, "videoPath" | "outPath">> {
  const spec = post.spec as AudioSpec;
  const s = getSettings();
  const voicePath = spec.voiceover?.src ? localPathForUrl(spec.voiceover.src) : undefined;
  const segments = (spec as HtmlReelSpec).voiceover?.segments;
  let music: MasterInput["music"];
  if (spec.music?.src && !spec.musicOff) {
    const { musicFileFor } = await import("./music.ts");
    const mp = await musicFileFor(spec.music, path.dirname(videoPath));
    if (mp) music = { path: mp, volume: typeof spec.music.volume === "number" ? spec.music.volume : s.musicVolume };
  }
  // Remotion reels: sound effects on scene changes / the hook opener, and the narration starts after the opener
  let sfx: MasterInput["sfx"];
  let delayMs = 0;
  const reel = spec as ReelSpec;
  if (Array.isArray(reel.scenes) && (spec as any).engine === undefined) {
    delayMs = Math.round(openerSeconds(reel.opener) * 1000);
    try {
      const D = (await probeMedia(rawPath)).durationSec;
      const file = path.join(path.dirname(videoPath), "sfx.wav");
      const { writeSfxWav } = await import("./sfx.ts");
      if (D > 0 && (await writeSfxWav(reel, D, file))) sfx = { path: file };
    } catch (e: any) {
      console.warn("[audio] sound effects skipped:", e?.message ?? e);
    }
  }
  // HyperFrames template reels: the sounds their scenes cue (e.g. a drop on every dhikr count)
  const html = spec as HtmlReelSpec;
  if ((spec as any).engine === "hyperframes" && !(spec as any).sfxOff && html.templateInput?.scenes?.some((sc) => Array.isArray(sc.sfx) && sc.sfx.length)) {
    try {
      const D = (await probeMedia(rawPath)).durationSec;
      const file = path.join(path.dirname(videoPath), "sfx.wav");
      const { htmlSceneSfxEvents, writeEventsWav } = await import("./sfx.ts");
      if (D > 0 && (await writeEventsWav(htmlSceneSfxEvents(html.templateInput.scenes), D, file, (spec as any).sfxPack))) sfx = { path: file };
    } catch (e: any) {
      console.warn("[audio] sound effects skipped:", e?.message ?? e);
    }
  }
  let voiceFile = voicePath && fs.existsSync(voicePath) ? voicePath : undefined;
  if (voiceFile) {
    // TTS thumps ("jhatka") at line ends are muted before the mix
    const { cleanVoiceFile } = await import("./voice-clean.ts");
    voiceFile = await cleanVoiceFile(voiceFile, FFMPEG);
    const pitch = Number((spec as any).voicePitch);
    if (pitch) {
      const { pitchVoiceFile } = await import("./voice-clean.ts");
      voiceFile = await pitchVoiceFile(voiceFile, FFMPEG, pitch);
    }
  }
  let room: string | undefined;
  if (voiceFile && ((spec as any).voiceRoom ?? getBrand(post.brandId)?.brain?.voiceRoom)) {
    const { writeRoomImpulse } = await import("./voice-clean.ts");
    room = path.join(path.dirname(videoPath), "voice-room.wav");
    writeRoomImpulse(room);
  }
  return { voice: voiceFile ? { path: voiceFile, segments, delayMs, room } : undefined, music, sfx };
}

async function masterFromPost(post: Post, rawPath: string, videoPath: string) {
  const t0 = Date.now();
  const inputs = await mixInputsFor(post, rawPath, videoPath);
  const r = await masterAudio({ videoPath: rawPath, outPath: videoPath, ...inputs });
  console.log(
    `[audio] ${post.id}: mastered in ${((Date.now() - t0) / 1000).toFixed(1)}s — voice:${inputs.voice ? "yes" : "no"} music:${inputs.music ? path.basename(inputs.music.path) : "no"} sfx:${inputs.sfx ? "yes" : "no"} → ${r.lufs?.toFixed(1)} LUFS, ${r.truePeak?.toFixed(1)} dBTP`,
  );
  return r;
}

/** Momentary loudness (every 100 ms) of the voice alone and of the bed alone, as mixed. Undefined without both. */
/** Run ffmpeg and return only the stderr lines containing `needle` (all of them, however long the run). */
function ffmpegLines(args: string[], needle: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!FFMPEG) return reject(new Error("ffmpeg not found (run npm install inside hyperframes/)"));
    const p = spawn(FFMPEG, args, { windowsHide: true });
    const kept: string[] = [];
    let partial = "";
    let tail = "";
    p.stdout.resume();
    p.stderr.on("data", (d) => {
      const text = partial + d;
      const lines = text.split("\n");
      partial = lines.pop() ?? "";
      for (const l of lines) if (l.includes(needle)) kept.push(l);
      tail = (tail + d).slice(-1500);
    });
    p.on("error", reject);
    p.on("close", (code) => {
      if (partial.includes(needle)) kept.push(partial);
      code === 0 ? resolve(kept.join("\n")) : reject(new Error(`ffmpeg exited ${code}: ${tail}`));
    });
  });
}

export async function stemLoudness(post: Post, rawPath: string, videoPath: string) {
  const inputs = await mixInputsFor(post, rawPath, videoPath);
  if (!inputs.voice || (!inputs.music && !inputs.sfx)) return undefined;
  const info = await probeMedia(rawPath);
  const D = info.durationSec || 1;
  const { parseEbur128 } = await import("./audio-review-core.ts");
  const log = async (solo: "voice" | "bed") => {
    const built = await buildGraph({ videoPath: rawPath, outPath: "", ...inputs }, D, info.hasAudio, solo);
    if (!built) return [];
    // ebur128 logs each frame at verbose level only; keep just those lines (run() keeps the last 60 KB of
    // stderr, which would drop the start of a long reel).
    const stderr = await ffmpegLines(["-hide_banner", "-nostats", "-v", "verbose", ...built.inputs, "-filter_complex", `${built.graph};[mix]ebur128=framelog=verbose[out]`, "-map", "[out]", "-f", "null", "-"], "TARGET:");
    return parseEbur128(stderr);
  };
  return { voice: await log("voice"), bed: await log("bed") };
}

/** ffmpeg silencedetect on a file's audio: stretches quieter than `db` for at least `minSec`. */
export async function findSilences(file: string, db: number, minSec: number, durationSec: number) {
  const { stderr } = await run(FFMPEG, ["-hide_banner", "-nostats", "-i", file, "-map", "0:a:0", "-af", `silencedetect=noise=${db}dB:d=${minSec}`, "-f", "null", "-"]);
  const { parseSilences } = await import("./audio-review-core.ts");
  return parseSilences(stderr, durationSec);
}

/**
 * After rendering: keep the renderer's output as reel.raw.mp4 and write the mastered file to videoPath.
 * Never fails the render: on error the unmastered video is kept.
 */
export async function masterRender(postId: string, videoPath: string): Promise<void> {
  const raw = rawPathFor(videoPath);
  try {
    fs.renameSync(videoPath, raw);
  } catch (e: any) {
    console.warn("[audio] cannot keep raw render:", e?.message ?? e);
    return;
  }
  try {
    const post = getPost(postId);
    if (!post) throw new Error("post disappeared");
    await masterFromPost(post, raw, videoPath);
  } catch (e: any) {
    console.warn("[audio] mastering failed, keeping the unmastered render:", e?.message ?? e);
    fs.copyFileSync(raw, videoPath);
  }
}

/** Re-mix the audio of the current render (after a music change). Returns false when a full render is needed. */
export async function remixPost(postId: string): Promise<boolean> {
  const post = getPost(postId);
  const url = post?.mediaUrls?.[0];
  if (!post || !url || post.type === "carousel") return false;
  const videoPath = localPathForUrl(url);
  if (!videoPath || !fs.existsSync(rawPathFor(videoPath))) return false;
  await masterFromPost(post, rawPathFor(videoPath), videoPath);
  if (post.uhdUrl) await (await import("./uhd.ts")).splitUhd(FFMPEG, videoPath); // the kept render is 4K: both files get the new mix
  // new music, new mix: listen again (the old verdict was for the old mix)
  const { reviewAudio } = await import("./audio-review.ts");
  await reviewAudio(postId, videoPath);
  updatePost(postId, (x) => {
    x.updatedAt = new Date().toISOString();
  });
  return true;
}
