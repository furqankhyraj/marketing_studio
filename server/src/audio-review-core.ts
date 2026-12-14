// The audio reviewer's rules, kept apart from ffmpeg / whisper / CLAP so they can be tested. A safety check: the limits
// live here in code and are never settings (core/limits.ts says the same of the other checks).
//
//  - voice:  what whisper hears in the finished reel against the script. English is compared word by word; Urdu and
//            Arabic letter by letter (whisper's multilingual model spells and spaces them loosely).
//  - levels: loudness about -14 LUFS, no clipping, the voice clearly above the music, no long dead silence.
//  - music:  CLAP's mood and energy for the track against the mood Studio picks for the reel from the brand and the post.
import type { AudioReview, AudioReviewMusic, AudioReviewVoice } from "../../shared/types.ts";

// ---------------------------------------------------------------- limits
export const LIMITS = {
  /** English: share of script words missing, changed or added in what whisper hears. TTS heard by base.en is usually under 0.08. */
  wordErrorFail: 0.25,
  wordErrorWarn: 0.12,
  /** Urdu / Arabic: share of letters wrong (multilingual whisper is loose with spelling, so the bar is lower). */
  charErrorFail: 0.45,
  charErrorWarn: 0.3,
  /** the last words of the script must be heard, or the voice was cut */
  tailWords: 3,
  lufsTarget: -14,
  lufsTolerance: 2,
  /** true peak above this is clipping risk (mastering aims at -1.5 dBTP) */
  truePeakMax: -1,
  /** silence: quieter than this for at least silenceWarnSec */
  silenceDb: -50,
  silenceWarnSec: 2,
  silenceFailSec: 3,
  /** how far the voice sits above the music while it speaks, in dB */
  voiceOverMusicFail: 6,
  voiceOverMusicWarn: 9,
  /** music energy (1–5) this far from the reel's is a mismatch; half of it is a weak fit */
  energyGapFail: 2.5,
  energyGapWarn: 1.5,
} as const;

// ---------------------------------------------------------------- text
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
/** 0–999,999 in words, as a TTS voice reads digits. */
export function numberWords(n: number): string {
  if (!Number.isFinite(n) || n < 0 || n >= 1_000_000) return String(n);
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  if (n < 1000) return ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + numberWords(n % 100) : "");
  return numberWords(Math.floor(n / 1000)) + " thousand" + (n % 1000 ? " " + numberWords(n % 1000) : "");
}

/** English words, lower case, digits spelled out, punctuation gone. */
export function englishWords(text: string): string[] {
  const t = text
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/%/g, " percent ")
    .replace(/&/g, " and ")
    .replace(/\$(\d+)/g, "$1 dollars")
    .replace(/\d+/g, (d) => " " + numberWords(Number(d)) + " ")
    .replace(/-/g, " ")
    .replace(/[^a-z' ]+/g, " ")
    .replace(/'(?![a-z])|(?<![a-z])'/g, " ");
  return t.split(/\s+/).filter(Boolean);
}

/** Urdu / Arabic letters only, variants folded (ي→ی, ك→ک, ه/ة/ۃ→ہ, ے→ی, ں→ن, ھ→ہ, hamza forms→ا), vowel marks and spaces dropped. */
export function arabicLetters(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200C\u200D]/g, "")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[هةۃ]/g, "ہ")
    .replace(/ھ/g, "ہ")
    .replace(/ے/g, "ی")
    .replace(/ں/g, "ن")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ی")
    .replace(/[^\u0600-\u06FF]/g, "")
    .replace(/[\u060C\u061B\u061F\u06D4]/g, ""); // ، ؛ ؟ ۔
}
export const arabicWords = (text: string) => text.split(/\s+/).map(arabicLetters).filter(Boolean);

/** Edit-distance alignment of two sequences: counts and the script items that were dropped or changed. */
export function align<T>(said: T[], heard: T[]): { errors: number; missing: T[]; changed: { said: T; heard: T }[]; added: T[] } {
  const n = said.length;
  const m = heard.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (said[i - 1] === heard[j - 1] ? 0 : 1));
  const missing: T[] = [];
  const changed: { said: T; heard: T }[] = [];
  const added: T[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (said[i - 1] === heard[j - 1] ? 0 : 1)) {
      if (said[i - 1] !== heard[j - 1]) changed.unshift({ said: said[i - 1], heard: heard[j - 1] });
      i--;
      j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) missing.unshift(said[--i]);
    else added.unshift(heard[--j]);
  }
  return { errors: d[n][m], missing, changed, added };
}

/**
 * What whisper writes for sounds that aren't speech: "[MUSIC]", "(upbeat music)", "[SPEAKING KOREAN]", "♪ ... ♪",
 * "*laughs*". Over a music bed whisper often makes these up; they are never part of the narration, so they are dropped
 * before the comparison (otherwise a made-up tag after the last line reads as "the voice is cut off").
 */
export function stripNonSpeech(heard: string): string {
  return heard
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|<[^>]*>/g, " ")
    .replace(/[♪♫♬🎵🎶]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The voice part of the review. lang "en" compares words; "ur" / "ar" compare letters. */
export function judgeVoice(script: string, heardRaw: string, lang: "en" | "ur" | "ar"): AudioReviewVoice {
  const heard = stripNonSpeech(heardRaw);
  const base = { lang, heard: heardRaw.trim().slice(0, 2000) };
  if (!script.trim()) return { ...base, status: "skipped", note: "No narration in this reel", missing: [], changed: [] };
  if (lang === "en") {
    const s = englishWords(script);
    const h = englishWords(heard);
    const a = align(s, h);
    const rate = s.length ? a.errors / s.length : 0;
    const tail = s.slice(-LIMITS.tailWords);
    const cutEnd = tail.length > 0 && !tail.every((w) => h.slice(-(LIMITS.tailWords + 4)).includes(w));
    const status = rate > LIMITS.wordErrorFail || cutEnd ? "fail" : rate > LIMITS.wordErrorWarn ? "warn" : "pass";
    return { ...base, status, wordErrorRate: round(rate), missing: a.missing.slice(0, 12), changed: a.changed.slice(0, 12), cutEnd };
  }
  const s = arabicLetters(script);
  const h = arabicLetters(heard);
  const a = align([...s], [...h]);
  // English words written in English letters inside Urdu (how Uplift / Gemini read them best) are heard back in Urdu
  // letters, which only look like extra letters here: with such a script, extra letters don't count
  const mixed = /[A-Za-z]{2,}/.test(script);
  const rate = s.length ? (a.errors - (mixed ? a.added.length : 0)) / s.length : 0;
  // the end: the script's last word must show up near the end of what was heard
  const lastWord = arabicWords(script).slice(-1)[0] ?? "";
  const tailHeard = h.slice(-Math.max(12, lastWord.length * 3));
  const cutEnd = lastWord.length >= 2 && !fuzzyContains(tailHeard, lastWord);
  const missingWords = arabicWords(script).filter((w) => w.length >= 3 && !fuzzyContains(h, w));
  const status = rate > LIMITS.charErrorFail ? "fail" : cutEnd || rate > LIMITS.charErrorWarn ? "warn" : "pass";
  return { ...base, status, charErrorRate: round(rate), missing: missingWords.slice(0, 12), changed: [], cutEnd };
}
/** `word` appears in `text` with at most one letter wrong (two for long words). */
function fuzzyContains(text: string, word: string): boolean {
  if (text.includes(word)) return true;
  const allow = word.length >= 6 ? 2 : 1;
  for (let i = 0; i + word.length - 1 <= text.length; i++) {
    const piece = text.slice(i, i + word.length);
    let diff = 0;
    for (let k = 0; k < word.length && diff <= allow; k++) if (piece[k] !== word[k]) diff++;
    if (diff <= allow) return true;
  }
  return false;
}

// ---------------------------------------------------------------- levels
export interface LevelInput {
  lufs?: number;
  truePeak?: number;
  silences: { start: number; end: number }[];
  durationSec: number;
  /** median dB the voice sits above the music while it speaks; undefined when there's no voice or no music */
  voiceOverMusicDb?: number;
  hasSound: boolean;
}
export function judgeLevels(x: LevelInput): AudioReview["levels"] {
  const fails: string[] = [];
  const warns: string[] = [];
  // a fade-out in the last second isn't dead air
  const silences = x.silences.filter((s) => s.end - s.start >= LIMITS.silenceWarnSec && s.start < x.durationSec - 1).map((s) => ({ start: round(s.start, 1), end: round(Math.min(s.end, x.durationSec), 1) }));
  const longest = Math.max(0, ...silences.map((s) => s.end - s.start));
  if (!x.hasSound) fails.push("The reel has no sound at all: add a voiceover or music");
  else {
    if (x.lufs === undefined) warns.push("Loudness couldn't be measured");
    else if (Math.abs(x.lufs - LIMITS.lufsTarget) > LIMITS.lufsTolerance)
      fails.push(`Loudness is ${x.lufs.toFixed(1)} LUFS; reels should be about ${LIMITS.lufsTarget} (±${LIMITS.lufsTolerance})`);
    // above 0 dBTP it really clips; between the limit and 0 it's only short of the headroom target
    if (x.truePeak !== undefined && x.truePeak > 0) fails.push(`The sound clips: peaks reach ${x.truePeak.toFixed(1)} dBTP (limit ${LIMITS.truePeakMax})`);
    else if (x.truePeak !== undefined && x.truePeak > LIMITS.truePeakMax) warns.push(`Peaks reach ${x.truePeak.toFixed(1)} dBTP, a little above the ${LIMITS.truePeakMax} target`);
    if (longest >= LIMITS.silenceFailSec) fails.push(`${longest.toFixed(1)} s of dead silence at ${fmtTime(silences.find((s) => s.end - s.start === longest)!.start)}`);
    else if (longest >= LIMITS.silenceWarnSec) warns.push(`${longest.toFixed(1)} s of silence at ${fmtTime(silences.find((s) => s.end - s.start === longest)!.start)}`);
    if (x.voiceOverMusicDb !== undefined) {
      if (x.voiceOverMusicDb < LIMITS.voiceOverMusicFail) fails.push(`The music buries the voice: the voice is only ${x.voiceOverMusicDb.toFixed(1)} dB above it (needs ${LIMITS.voiceOverMusicFail}+). Lower the music`);
      else if (x.voiceOverMusicDb < LIMITS.voiceOverMusicWarn) warns.push(`The voice is ${x.voiceOverMusicDb.toFixed(1)} dB above the music; a little quieter music would be clearer`);
    }
  }
  return {
    status: fails.length ? "fail" : warns.length ? "warn" : "pass",
    lufs: x.lufs === undefined ? undefined : round(x.lufs, 1),
    truePeak: x.truePeak === undefined ? undefined : round(x.truePeak, 1),
    voiceOverMusicDb: x.voiceOverMusicDb === undefined ? undefined : round(x.voiceOverMusicDb, 1),
    longestSilenceSec: round(longest, 1),
    silences: silences.slice(0, 6),
    problems: fails,
    notes: warns,
  };
}
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Median of (voice − bed) over the moments the voice speaks, from two ebur128 momentary-loudness logs (same timestamps). */
export function voiceOverBed(voice: { t: number; m: number }[], bed: { t: number; m: number }[]): number | undefined {
  const top = Math.max(-70, ...voice.map((v) => v.m));
  if (top <= -60) return undefined; // no voice to speak of
  const at = new Map(bed.map((b) => [Math.round(b.t * 10), b.m]));
  const diffs = voice
    .filter((v) => v.m >= top - 12) // speaking, not breaths or tails
    .map((v) => v.m - Math.max(-70, at.get(Math.round(v.t * 10)) ?? -70))
    .sort((a, b) => a - b);
  if (diffs.length < 5) return undefined;
  return diffs[Math.floor(diffs.length / 2)];
}
/** ffmpeg ebur128=framelog=verbose stderr → [{t, m}] (momentary loudness, LUFS). */
export function parseEbur128(stderr: string): { t: number; m: number }[] {
  const out: { t: number; m: number }[] = [];
  for (const m of stderr.matchAll(/t:\s*([\d.]+)\s+TARGET:[^M]*M:\s*(-?[\d.]+|-inf)/g)) out.push({ t: Number(m[1]), m: m[2] === "-inf" ? -120 : Number(m[2]) });
  return out;
}
/** ffmpeg silencedetect stderr → [{start, end}] (an open silence runs to `durationSec`). */
export function parseSilences(stderr: string, durationSec: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let open: number | undefined;
  for (const line of stderr.split("\n")) {
    const s = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (s) open = Math.max(0, Number(s[1]));
    const e = line.match(/silence_end:\s*([\d.]+)/);
    if (e && open !== undefined) {
      out.push({ start: open, end: Number(e[1]) });
      open = undefined;
    }
  }
  if (open !== undefined) out.push({ start: open, end: durationSec });
  return out;
}

// ---------------------------------------------------------------- music
/** CLAP prompts for Studio's moods (musicgen.ts MOODS) and for energy. */
export const MOOD_PROMPTS: Record<string, string> = {
  calm: "calm ambient music with soft pads",
  "islamic-suspense": "tense middle eastern drone music, slow and suspenseful",
  "islamic-hope": "hopeful middle eastern ambient pads, warm and uplifting",
  "islamic-calm": "peaceful middle eastern drone, very calm and meditative",
  lofi: "lofi hip hop chill beat",
  upbeat: "upbeat energetic pop music",
  inspiring: "inspiring uplifting corporate music with piano",
  cinematic: "dark dramatic cinematic music",
  playful: "playful bouncy cheerful music",
  elegant: "elegant smooth jazzy lounge music",
};
export const ENERGY_PROMPTS = { low: "slow quiet relaxing music", mid: "music with a moderate steady tempo", high: "fast loud energetic music" } as const;
const ENERGY_VALUE = { low: 1, mid: 3, high: 5 } as const;

/** Tags back from CLAP → mood, energy 1–5. */
export function readTags(tags: Record<string, { label: string; score: number }[]>): { mood: string; moods: { mood: string; score: number }[]; energy: number } {
  const byPrompt = new Map(Object.entries(MOOD_PROMPTS).map(([k, v]) => [v, k]));
  const moods = (tags.mood ?? []).map((t) => ({ mood: byPrompt.get(t.label) ?? t.label, score: round(t.score) }));
  const eLabel = new Map<string, keyof typeof ENERGY_VALUE>(Object.entries(ENERGY_PROMPTS).map(([k, v]) => [v as string, k as keyof typeof ENERGY_VALUE]));
  const energy = (tags.energy ?? []).reduce((sum, t) => sum + (ENERGY_VALUE[eLabel.get(t.label) ?? "mid"] ?? 3) * t.score, 0);
  return { mood: moods[0]?.mood ?? "unknown", moods: moods.slice(0, 3), energy: round(energy || 3, 1) };
}

export function judgeMusic(o: {
  track: { id?: string; name: string };
  heard: { mood: string; moods: { mood: string; score: number }[]; energy: number };
  target: { mood: string; energy: number };
  moodEnergy: Record<string, number>;
  candidates: { id: string; name: string; mood?: string; energy?: number }[];
}): AudioReviewMusic {
  const gap = Math.abs(o.heard.energy - o.target.energy);
  const sameMood = o.heard.moods.some((m) => m.mood === o.target.mood) || (o.moodEnergy[o.heard.mood] !== undefined && Math.abs(o.moodEnergy[o.heard.mood] - o.target.energy) < 1);
  const fit: AudioReviewMusic["fit"] = gap >= LIMITS.energyGapFail ? "mismatch" : gap >= LIMITS.energyGapWarn || !sameMood ? "weak" : "good";
  const suggestions =
    fit === "good"
      ? []
      : o.candidates
          .filter((c) => c.id !== o.track.id)
          .map((c) => ({ c, d: (c.mood === o.target.mood ? 0 : 2) + Math.abs((c.energy ?? o.moodEnergy[c.mood ?? ""] ?? 3) - o.target.energy) }))
          .sort((a, b) => a.d - b.d)
          .slice(0, 3)
          .map(({ c }) => ({ trackId: c.id, name: c.name, mood: c.mood }));
  const why =
    fit === "good"
      ? `${o.track.name} sounds ${o.heard.mood} (energy ${o.heard.energy}/5), which suits this ${o.target.mood} reel`
      : `${o.track.name} sounds ${o.heard.mood} (energy ${o.heard.energy}/5) but this reel calls for ${o.target.mood} music (energy ${o.target.energy}/5)`;
  return { status: fit === "mismatch" ? "fail" : fit === "weak" ? "warn" : "pass", trackId: o.track.id, track: o.track.name, heardMood: o.heard.mood, moods: o.heard.moods, energy: o.heard.energy, targetMood: o.target.mood, targetEnergy: o.target.energy, fit, why, suggestions };
}

// ---------------------------------------------------------------- verdict
/** Combine the parts: any fail fails the reel, and the reasons say what to fix. */
export function verdict(parts: { voice?: AudioReviewVoice; levels: AudioReview["levels"]; music?: AudioReview["music"] }): Pick<AudioReview, "status" | "reasons" | "warnings"> {
  const reasons: string[] = [];
  const warnings: string[] = [];
  const v = parts.voice;
  if (v && v.status !== "skipped") {
    const what = v.missing.length ? ` Missing or unclear: ${v.missing.slice(0, 6).join(", ")}.` : "";
    const rate = v.wordErrorRate ?? v.charErrorRate ?? 0;
    const unit = v.wordErrorRate !== undefined ? "words" : "letters";
    // Urdu/Arabic (letters): whisper often mangles the last word, so a "cut" ending there is a warning to listen, not a block
    if (v.cutEnd) (v.charErrorRate !== undefined && v.status !== "fail" ? warnings : reasons).push(`The voiceover ${v.charErrorRate !== undefined && v.status !== "fail" ? "may be" : "is"} cut off: the last words of the script aren't heard.${what}`);
    if (v.status === "fail" && !v.cutEnd) reasons.push(`The voiceover doesn't match the script: ${Math.round(rate * 100)}% of the ${unit} are missing, wrong or garbled.${what}`);
    if (v.status === "warn") warnings.push(`Some of the voiceover is unclear (${Math.round(rate * 100)}% of the ${unit} differ from the script).${what}`);
  }
  reasons.push(...parts.levels.problems);
  warnings.push(...parts.levels.notes);
  const m = parts.music;
  if (m && "fit" in m) {
    const alt = m.suggestions.length ? ` Try: ${m.suggestions.map((s) => s.name).join(", ")}.` : "";
    if (m.fit === "mismatch") reasons.push(`The music doesn't fit: ${m.why}.${alt}`);
    else if (m.fit === "weak") warnings.push(`The music could fit better: ${m.why}.${alt}`);
  }
  return { status: reasons.length ? "fail" : warnings.length ? "warn" : "pass", reasons, warnings };
}

/** Why a reel can't be approved or published because of its audio check, or undefined when it may. */
export function audioBlock(p: { type: string; revision: number; audioReview?: AudioReview; mediaUrls?: string[]; soundCheckOverride?: number; spec?: unknown }, forApproval: boolean): string | undefined {
  if (p.type !== "reel" && p.type !== "story") return undefined;
  if ((p.spec as { kind?: string } | undefined)?.kind === "video") return undefined; // the owner's own finished video, posted as-is: Studio made no sound, so there is nothing to check
  if (!p.mediaUrls?.length) return undefined; // nothing rendered yet: approval waits for the render (approvedPending)
  const r = p.audioReview;
  if (!r || r.revision !== p.revision) return forApproval ? "The sound check hasn't run on this version of the reel. Render it again" : undefined;
  if (r.status === "error") return `The sound check couldn't run: ${r.error ?? "unknown error"}. Render it again`;
  if (r.status === "fail" && p.soundCheckOverride !== p.revision) return `The sound check failed: ${r.reasons.join(" ")}`;
  return undefined;
}

function round(n: number, dp = 3): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}
