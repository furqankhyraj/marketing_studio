// The audio reviewer: every rendered reel and story is listened to before it can be approved or published.
// Runs where the render ran (the render worker, or the local Studio), right after mastering, because it needs the raw
// render, the stems and whisper.cpp. The verdict is stored on the post for that revision; the worker sends it back with
// the render. Rules and limits: audio-review-core.ts (in code, never settings).
//
//   voice   whisper.cpp transcribes the finished reel (voice and music together, as a viewer hears it) → compared with
//           the script, in every language.
//   levels  loudness, true peak, dead silence (ffmpeg on the finished file); the voice alone and the bed alone, mixed
//           exactly as in the master, give how far the voice sits above the music.
//   music   LAION CLAP (local, Apache-2.0) tags the track's mood and energy → compared with the mood Studio picks for the
//           reel from the brand and the post; suggests tracks from the library when it doesn't fit.
import fs from "node:fs";
import path from "node:path";
import type { AudioReview, HtmlReelSpec, MusicRef, Post, ReelSpec } from "../../shared/types.ts";
import { nowIso } from "./config.ts";
import { getBrand, getPost, updatePost } from "./db.ts";
import { loadVoice, tryLoad } from "./engines.ts";
import { findSilences, measureLoudness, mixInputsFor, probeMedia, rawPathFor, stemLoudness } from "./audio.ts";
import { ENERGY_PROMPTS, LIMITS, MOOD_PROMPTS, judgeLevels, judgeMusic, judgeVoice, readTags, verdict, voiceOverBed } from "./audio-review-core.ts";

const isArabicScript = (t: string) => /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(t);

/** The narration script of a post and the language whisper should listen for. */
export function scriptOf(post: Post): { text: string; lang: "en" | "ur" | "ar" } {
  const spec = post.spec as (ReelSpec | HtmlReelSpec) & { engine?: string };
  let lines: string[] = [];
  if (spec?.engine === "hyperframes") {
    const h = spec as HtmlReelSpec;
    const tpl = [...(h.templateInput?.scenes?.map((s) => s.voiceoverText ?? "") ?? []), h.templateInput?.cta?.voiceoverText ?? ""].filter((t) => t.trim());
    lines = tpl.length ? tpl : (h.narration ?? []).map((n) => n.text);
  } else if (spec?.engine !== "clip" && Array.isArray((spec as ReelSpec)?.scenes)) {
    lines = (spec as ReelSpec).scenes.map((s) => s.voiceoverText ?? "");
  }
  const text = lines.map((l) => l.trim()).filter(Boolean).join(" ");
  const arabicLines = lines.filter(isArabicScript).length;
  if (!text || arabicLines * 2 < lines.filter((l) => l.trim()).length) return { text, lang: "en" };
  const brandLang = getBrand(post.brandId)?.brain?.language;
  const lang = (spec as ReelSpec).language ?? brandLang;
  return { text, lang: /^ar/.test(lang ?? "") || (!/^ur/.test(lang ?? "") && /[ةيكى]/.test(text) && !/[ٹڈڑںےھگچپژکیہ]/.test(text)) ? "ar" : "ur" };
}

async function trackFor(ref: MusicRef, brandId: string) {
  const { listTracks, musicFileFor } = await import("./music.ts");
  const tracks = await listTracks(brandId);
  const t = ref.trackId ? tracks.find((x) => x.id === ref.trackId) : undefined;
  const name = t?.name ?? ref.credit ?? path.basename(decodeURIComponent(ref.src.split(/[?#]/)[0])).replace(/\.[a-z0-9]+$/i, "");
  return { id: t?.id ?? ref.trackId, name, tracks, file: musicFileFor };
}

/** The voice-over file alone against the script; undefined when it can't be checked or doesn't clear the reel. */
async function checkVoiceTrack(
  post: Post,
  videoPath: string,
  videoSec: number,
  script: { text: string; lang: "en" | "ur" | "ar" },
  v: { transcribeHeard?: (f: string, o: { lang?: string }) => Promise<{ text: string }[]> },
  mixed: AudioReview["voice"] & {},
): Promise<AudioReview["voice"] | undefined> {
  try {
    const inputs = await mixInputsFor(post, rawPathFor(videoPath), videoPath);
    const vo = inputs.voice;
    if (!vo || !v.transcribeHeard) return undefined;
    const voSec = (await probeMedia(vo.path)).durationSec || 0;
    // where the voice ends on the reel's timeline: after the opener delay, or at the last placed segment
    const endSec = vo.segments?.length ? Math.max(...vo.segments.map((s) => s.atMs + (s.endMs - s.startMs))) / 1000 : (vo.delayMs ?? 0) / 1000 + voSec;
    if (!voSec || endSec > videoSec + 0.3) return undefined; // the reel really ends before the voice does
    const heard = await v.transcribeHeard(vo.path, { lang: script.lang });
    const alone = judgeVoice(script.text, heard.map((w) => w.text).join(" "), script.lang);
    if (alone.status === "fail" || alone.cutEnd) return undefined; // the voice-over itself is off: keep the reel's verdict
    return {
      ...alone,
      status: "warn",
      heard: mixed.heard,
      note: `Over the music whisper heard the voice poorly ("${mixed.heard.slice(0, 120)}"), but the voice-over track on its own matches the script and ends at ${endSec.toFixed(1)} s of a ${videoSec.toFixed(1)} s reel. Listen once to be sure.`,
    };
  } catch (e: any) {
    console.warn(`[audio-review] ${post.id}: voice-over track check skipped: ${e?.message ?? e}`);
    return undefined;
  }
}

/** Listen to the finished reel at `videoPath`, store the verdict on the post and return it. Never throws. */
export async function reviewAudio(postId: string, videoPath: string): Promise<AudioReview | undefined> {
  const t0 = Date.now();
  const post = getPost(postId);
  if (!post || (post.type !== "reel" && post.type !== "story")) return undefined;
  let review: AudioReview;
  try {
    const info = await probeMedia(videoPath);
    const D = info.durationSec || 1;
    const spec = post.spec as (ReelSpec | HtmlReelSpec) & { music?: MusicRef; musicOff?: boolean; engine?: string };

    // levels
    const loud = info.hasAudio ? await measureLoudness(videoPath).catch(() => undefined) : undefined;
    const hasSound = !!loud && loud.I > -60;
    const silences = info.hasAudio ? await findSilences(videoPath, LIMITS.silenceDb, LIMITS.silenceWarnSec, D) : [{ start: 0, end: D }];
    const raw = rawPathFor(videoPath);
    let voiceOverMusicDb: number | undefined;
    if (hasSound && fs.existsSync(raw) && spec.engine !== "clip") {
      const stems = await stemLoudness(post, raw, videoPath).catch((e) => {
        console.warn(`[audio-review] ${postId}: stem levels skipped: ${e?.message ?? e}`);
        return undefined;
      });
      if (stems) voiceOverMusicDb = voiceOverBed(stems.voice, stems.bed);
    }
    const levels = judgeLevels({ lufs: loud?.I, truePeak: loud?.TP, silences, durationSec: D, voiceOverMusicDb, hasSound });

    // voice: whisper on the finished file
    const script = scriptOf(post);
    let voice: AudioReview["voice"];
    if (script.text && spec.voiceover?.src) {
      const v = await tryLoad(loadVoice);
      if (!v?.transcribeHeard) throw new Error("whisper.cpp isn't available on this machine");
      const heard = await v.transcribeHeard(videoPath, { lang: script.lang });
      voice = judgeVoice(script.text, heard.map((w) => w.text).join(" "), script.lang);
      // Over music whisper can mishear or make up words. When the finished reel doesn't match, listen to the
      // voice-over track on its own: if that matches the script and the whole of it fits inside the reel, the voice
      // is there and complete, and only the mix confused whisper (a warning to listen, not a block).
      if (voice.status === "fail" || voice.cutEnd) voice = (await checkVoiceTrack(post, videoPath, D, script, v, voice)) ?? voice;
    } else if (script.text) {
      voice = { status: "fail", lang: script.lang, heard: "", missing: [], changed: [], cutEnd: true, note: "The script has narration but the reel has no voiceover" };
    } else voice = judgeVoice("", "", script.lang);

    // music
    let music: AudioReview["music"];
    if (spec.music?.src && !spec.musicOff) {
      try {
        const tr = await trackFor(spec.music, post.brandId);
        const file = await tr.file(spec.music, path.dirname(videoPath));
        if (!file) throw new Error("the track file couldn't be found");
        const v = await tryLoad(loadVoice);
        if (!v?.tagAudio) throw new Error("the music tagger isn't available on this machine");
        const tags = await v.tagAudio(file, { mood: Object.values(MOOD_PROMPTS), energy: Object.values(ENERGY_PROMPTS) }, { usedSec: D, durationSec: (await probeMedia(file)).durationSec });
        const { pickMood } = await import("./music.ts");
        const { MOODS, getMood } = await import("./musicgen.ts");
        const targetMood = pickMood(getBrand(post.brandId), post);
        const moodEnergy = Object.fromEntries(MOODS.map((m) => [m.id, m.energy]));
        music = judgeMusic({
          track: { id: tr.id, name: tr.name },
          heard: readTags(tags),
          target: { mood: targetMood, energy: getMood(targetMood)?.energy ?? 3 },
          moodEnergy,
          candidates: tr.tracks.map((t) => ({ id: t.id, name: t.name, mood: t.mood, energy: t.energy })),
        });
      } catch (e: any) {
        music = { status: "skipped", note: `The music fit couldn't be checked: ${e?.message ?? e}` };
      }
    } else music = { status: "skipped", note: "No music on this reel" };

    const v = verdict({ voice, levels, music });
    if (music.status === "skipped" && spec.music?.src && !spec.musicOff) v.warnings.push(music.note ?? "The music fit wasn't checked");
    if (v.status === "pass" && v.warnings.length) v.status = "warn";
    review = { revision: post.revision, checkedAt: nowIso(), ...v, voice, levels, music, tookMs: Date.now() - t0 };
  } catch (e: any) {
    review = {
      revision: post.revision,
      checkedAt: nowIso(),
      status: "error",
      reasons: [],
      warnings: [],
      error: String(e?.message ?? e).slice(0, 400),
      levels: { status: "skipped", longestSilenceSec: 0, silences: [], problems: [], notes: [] },
      tookMs: Date.now() - t0,
    };
  }
  updatePost(postId, (x) => {
    if (x.revision === review.revision) x.audioReview = review;
  });
  console.log(`[audio-review] ${postId} r${review.revision}: ${review.status} in ${((review.tookMs ?? 0) / 1000).toFixed(1)}s${review.reasons.length ? " — " + review.reasons.join(" | ") : ""}${review.error ? " — " + review.error : ""}`);
  return review;
}
