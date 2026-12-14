// The audio reviewer: comparing what was heard with the script (English by words, Urdu and Arabic by letters), the level
// limits, the music fit, the verdict, and the gate on approving and publishing. One test mixes real audio with ffmpeg to
// check that the voice-over-music measurement follows the music volume. Whisper and CLAP are not run here.
// Run: cd server && npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "audio-review-test-"));
process.env.DATA_DIR = DATA;
process.env.SERVER_URL = "https://studio.example.test";

const C = await import("../src/audio-review-core.ts");
const db = await import("../src/db.ts");
const A = await import("../src/audio.ts");
const { fileUrlFor } = await import("../src/config.ts");

after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test("numbers and English words are read the way a voice says them", () => {
  assert.equal(C.numberWords(15), "fifteen");
  assert.equal(C.numberWords(2026), "two thousand twenty six");
  assert.deepEqual(C.englishWords("Get 15% off, today!"), ["get", "fifteen", "percent", "off", "today"]);
  assert.deepEqual(C.englishWords("Don't wait — it's $5"), ["don't", "wait", "it's", "five", "dollars"]);
});

test("English voice: a clean read passes, dropped words fail, a cut ending fails", () => {
  const script = "Stop scrolling if you love handmade mugs. Every glaze is one of a kind. Comment MUG for the link.";
  const clean = C.judgeVoice(script, "Stop scrolling if you love handmade mugs every glaze is one of a kind comment mug for the link", "en");
  assert.equal(clean.status, "pass");
  assert.equal(clean.wordErrorRate, 0);

  const garbled = C.judgeVoice(script, "Stop scrolling if you love handmade. Every is kind. Comment mug for the link.", "en");
  assert.equal(garbled.status, "fail");
  assert.ok(garbled.missing.includes("glaze"));

  const cut = C.judgeVoice(script, "Stop scrolling if you love handmade mugs every glaze is one of a kind comment", "en");
  assert.equal(cut.cutEnd, true);
  assert.equal(cut.status, "fail");
});

test("Made-up non-speech tags over music ([SPEAKING KOREAN], (music), ♪) don't count as words or a cut ending", () => {
  const script = "Stop scrolling if you love handmade mugs. Every glaze is one of a kind. Comment MUG for the link.";
  const heard = "[MUSIC] Stop scrolling if you love handmade mugs every glaze is one of a kind comment mug for the link (upbeat music) [SPEAKING KOREAN] ♪";
  const r = C.judgeVoice(script, heard, "en");
  assert.equal(r.status, "pass");
  assert.equal(r.cutEnd, false);
  assert.equal(r.heard, heard); // what whisper wrote is kept for the owner to see
  assert.equal(C.stripNonSpeech("[SPEAKING KOREAN] hello *laughs* world"), "hello world");
});

test("Urdu voice: letter variants and spacing don't count, missing words do", () => {
  const script = "گھر کی بنی روٹی کا اصل ذائقہ۔ آٹا ہم خود پیستے ہیں۔";
  // whisper writes Arabic-style ي and ه and joins words differently: still the same letters
  const heard = "گھر کي بني روٹي کا اصل ذائقه آٹا ہم خود پيستے ہيں";
  assert.equal(C.judgeVoice(script, heard, "ur").status, "pass");
  const half = C.judgeVoice(script, "گھر کی بنی روٹی", "ur");
  assert.equal(half.status, "fail");
  assert.equal(half.cutEnd, true);
  assert.ok(half.missing.includes(C.arabicLetters("پیستے")));
});

test("no narration: the voice check is skipped, not failed", () => {
  const v = C.judgeVoice("", "", "en");
  assert.equal(v.status, "skipped");
});

test("levels: loudness, clipping, dead silence and a buried voice each fail with a reason", () => {
  const good = C.judgeLevels({ lufs: -14.2, truePeak: -1.6, silences: [{ start: 14.5, end: 15 }], durationSec: 15, voiceOverMusicDb: 14, hasSound: true });
  assert.equal(good.status, "pass");
  const quiet = C.judgeLevels({ lufs: -19, truePeak: -6, silences: [], durationSec: 15, hasSound: true });
  assert.match(quiet.problems.join(" "), /Loudness is -19\.0 LUFS/);
  const clip = C.judgeLevels({ lufs: -14, truePeak: 0.3, silences: [], durationSec: 15, hasSound: true });
  assert.match(clip.problems.join(" "), /clips/);
  const gap = C.judgeLevels({ lufs: -14, truePeak: -2, silences: [{ start: 6, end: 9.6 }], durationSec: 15, hasSound: true });
  assert.match(gap.problems.join(" "), /3\.6 s of dead silence at 0:06/);
  const fade = C.judgeLevels({ lufs: -14, truePeak: -2, silences: [{ start: 14.4, end: 18 }], durationSec: 15, hasSound: true });
  assert.equal(fade.status, "pass"); // the fade-out at the end isn't dead air
  const buried = C.judgeLevels({ lufs: -14, truePeak: -2, silences: [], durationSec: 15, voiceOverMusicDb: 3.5, hasSound: true });
  assert.match(buried.problems.join(" "), /music buries the voice/);
  const silent = C.judgeLevels({ silences: [{ start: 0, end: 15 }], durationSec: 15, hasSound: false });
  assert.match(silent.problems.join(" "), /no sound at all/);
});

test("ffmpeg logs are read: momentary loudness and silences", () => {
  const eb = "[Parsed_ebur128_0 @ 0x1] t: 0.1      TARGET:-23 LUFS    M: -120.7 S:-120.7     I: -70.0 LUFS\n[Parsed_ebur128_0 @ 0x1] t: 0.2      TARGET:-23 LUFS    M: -18.4 S:-120.7     I: -18.4 LUFS";
  assert.deepEqual(C.parseEbur128(eb), [{ t: 0.1, m: -120.7 }, { t: 0.2, m: -18.4 }]);
  const sd = "[silencedetect @ 0x2] silence_start: 2.5\n[silencedetect @ 0x2] silence_end: 5.75 | silence_duration: 3.25\n[silencedetect @ 0x2] silence_start: 12";
  assert.deepEqual(C.parseSilences(sd, 15), [{ start: 2.5, end: 5.75 }, { start: 12, end: 15 }]);
});

test("voice over bed: the median gap while the voice speaks", () => {
  const voice = Array.from({ length: 30 }, (_, i) => ({ t: i / 10, m: i < 20 ? -16 : -90 }));
  const bed = Array.from({ length: 30 }, (_, i) => ({ t: i / 10, m: -28 }));
  assert.equal(C.voiceOverBed(voice, bed), 12);
  assert.equal(C.voiceOverBed(voice.map((v) => ({ ...v, m: -100 })), bed), undefined); // no voice at all
});

test("music: CLAP tags become a mood and an energy; a calm track on an upbeat reel is a mismatch with better tracks", () => {
  const tags = {
    mood: [
      { label: C.MOOD_PROMPTS.calm, score: 0.7 },
      { label: C.MOOD_PROMPTS.lofi, score: 0.2 },
      { label: C.MOOD_PROMPTS.upbeat, score: 0.1 },
    ],
    energy: [
      { label: C.ENERGY_PROMPTS.low, score: 0.8 },
      { label: C.ENERGY_PROMPTS.mid, score: 0.15 },
      { label: C.ENERGY_PROMPTS.high, score: 0.05 },
    ],
  };
  const heard = C.readTags(tags);
  assert.equal(heard.mood, "calm");
  assert.equal(heard.energy, 1.5);
  const moodEnergy = { calm: 1, lofi: 2, upbeat: 5, inspiring: 4 };
  const candidates = [
    { id: "builtin:calm", name: "Calm Ambient", mood: "calm", energy: 1 },
    { id: "builtin:upbeat", name: "Upbeat Pop", mood: "upbeat", energy: 5 },
    { id: "builtin:inspiring", name: "Inspiring Corporate", mood: "inspiring", energy: 4 },
  ];
  const bad = C.judgeMusic({ track: { id: "builtin:calm", name: "Calm Ambient" }, heard, target: { mood: "upbeat", energy: 5 }, moodEnergy, candidates });
  assert.equal(bad.fit, "mismatch");
  assert.equal(bad.status, "fail");
  assert.deepEqual(bad.suggestions.map((s) => s.trackId), ["builtin:upbeat", "builtin:inspiring"]);
  const fine = C.judgeMusic({ track: { id: "builtin:calm", name: "Calm Ambient" }, heard, target: { mood: "calm", energy: 1 }, moodEnergy, candidates });
  assert.equal(fine.fit, "good");
  assert.deepEqual(fine.suggestions, []);
});

test("verdict and gate: a failed check blocks approval and publishing; an old or missing check blocks approval only", () => {
  const levels = C.judgeLevels({ lufs: -14, truePeak: -2, silences: [], durationSec: 10, voiceOverMusicDb: 4, hasSound: true });
  const v = C.verdict({ levels });
  assert.equal(v.status, "fail");
  const review = { revision: 3, checkedAt: "2026-12-08T10:00:00.000Z", ...v, levels };
  const reel = { type: "reel", revision: 3, mediaUrls: ["https://studio.example.test/files/renders/p/r3/reel.mp4"], audioReview: review };
  assert.match(C.audioBlock(reel, true)!, /sound check failed: The music buries the voice/);
  assert.match(C.audioBlock(reel, false)!, /sound check failed/);
  const passed = { ...reel, audioReview: { ...review, status: "pass" as const, reasons: [] } };
  assert.equal(C.audioBlock(passed, true), undefined);
  const older = { ...passed, revision: 4 };
  assert.match(C.audioBlock(older, true)!, /hasn't run on this version/);
  assert.equal(C.audioBlock(older, false), undefined); // approved before the check existed: still publishes
  const asIs = { type: "reel", revision: 1, mediaUrls: ["https://studio.example.test/files/renders/p/reel.mp4"], spec: { kind: "video" } };
  assert.equal(C.audioBlock(asIs, true), undefined); // the owner's own finished video: no Studio sound to check
  assert.equal(C.audioBlock({ type: "image", revision: 1, mediaUrls: ["x"] }, true), undefined);
});

// ---------------------------------------------------------------- real audio through the real mixer
const ffmpeg = A.FFMPEG;
const ff = (args: string[]) => {
  const r = spawnSync(ffmpeg!, ["-hide_banner", "-loglevel", "error", "-y", ...args]);
  if (r.status !== 0) throw new Error(String(r.stderr));
};

let brandId = "";
before(() => {
  brandId = db.saveBrand({ id: "brand-audio-test", name: "Test Bakery (test data)", handle: "@testbakery", colors: {}, createdAt: "2026-12-08T10:00:00.000Z" } as any).id;
});

async function mixedPost(id: string, musicVolume: number, voice = true) {
  const dir = path.join(DATA, "renders", id, "r1");
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, "reel.mp4");
  ff(["-f", "lavfi", "-i", "color=c=black:s=320x568:d=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", video]);
  const voicePath = path.join(dir, "voice.wav");
  // a "voice": a tone that speaks from 1 s to 6 s
  ff(["-f", "lavfi", "-i", "sine=frequency=300:duration=5", "-af", "adelay=1000:all=1,apad=whole_dur=8", "-ar", "48000", voicePath]);
  const musicPath = path.join(dir, "music.wav");
  ff(["-f", "lavfi", "-i", "anoisesrc=color=pink:duration=8:amplitude=0.5", "-ar", "48000", musicPath]);
  db.savePost({
    id,
    brandId,
    type: "reel",
    status: "rendering",
    title: "Audio test (test data)",
    caption: "",
    hashtags: [],
    mediaUrls: [],
    revision: 1,
    changeRequests: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    spec: {
      engine: "hyperframes", // no sound effects bed: just voice and music
      html: "<html></html>",
      durationSec: 8,
      ...(voice ? { voiceover: { src: fileUrlFor(voicePath) } } : {}),
      music: { src: fileUrlFor(musicPath), volume: musicVolume },
    },
  } as any);
  await A.masterRender(id, video);
  return video;
}

test("measured voice-over-music follows the music volume, through the same mix as the master", { skip: !ffmpeg && "ffmpeg not installed" }, async () => {
  const soft = await mixedPost("audio-soft", 0.15);
  const loud = await mixedPost("audio-loud", 1);
  const gap = async (id: string, video: string) => {
    const s = await A.stemLoudness(db.getPost(id)!, A.rawPathFor(video), video);
    assert.ok(s, "both stems present");
    return C.voiceOverBed(s.voice, s.bed)!;
  };
  const g1 = await gap("audio-soft", soft);
  const g2 = await gap("audio-loud", loud);
  assert.ok(g1 > g2 + 8, `quieter music leaves the voice further above it (${g1} vs ${g2})`);
  const lufs = await A.measureLoudness(soft);
  assert.ok(lufs && Math.abs(lufs.I + 14) < 1.5, `mastered to about -14 LUFS (${lufs?.I})`);
  const silences = await A.findSilences(soft, C.LIMITS.silenceDb, C.LIMITS.silenceWarnSec, 8);
  assert.deepEqual(silences, []); // the music runs the whole time
});

test("a reel with no sound fails the check and can't be approved", { skip: !ffmpeg && "ffmpeg not installed" }, async () => {
  const id = "audio-silent";
  const dir = path.join(DATA, "renders", id, "r1");
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, "reel.mp4");
  ff(["-f", "lavfi", "-i", "color=c=black:s=320x568:d=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", video]);
  db.savePost({ id, brandId, type: "reel", status: "rendering", title: "Silent (test data)", caption: "", hashtags: [], mediaUrls: [], revision: 1, changeRequests: [], createdAt: "2026-12-08T10:00:00.000Z", updatedAt: "2026-12-08T10:00:00.000Z", spec: { engine: "hyperframes", html: "<html></html>", durationSec: 6, musicOff: true } } as any);
  await A.masterRender(id, video);
  const { reviewAudio } = await import("../src/audio-review.ts");
  const r = await reviewAudio(id, video);
  assert.equal(r?.status, "fail");
  assert.match(r!.reasons.join(" "), /no sound at all/);
  const p = db.updatePost(id, (x) => void (x.mediaUrls = [fileUrlFor(video)]))!;
  assert.equal(p.audioReview?.revision, 1);
  assert.match(C.audioBlock(p, true)!, /no sound at all/);
});

test("Urdu with English words in English letters: words heard back in Urdu letters are not errors", () => {
  const script = "نہ camera، نہ designer... بس ایک prompt! Step one: scene لکھو۔ لاہور کا چائے ڈھابہ، رات، اور بارش۔";
  const heard = "نا کیمرہ نہ ڈیزائنر بس ایک پرامپٹ سٹیپ ون سین لکھو لاہور کا چائے ڈھابہ رات اور بارش";
  const v = C.judgeVoice(script, heard, "ur");
  assert.notEqual(v.status, "fail");
  const missing = C.judgeVoice(script, "نا کیمرہ نہ ڈیزائنر بس ایک", "ur");
  assert.equal(missing.status, "fail");
});
