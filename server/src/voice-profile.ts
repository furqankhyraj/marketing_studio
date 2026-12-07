// Voice profile: how the owner really talks, from three of their own reels.
//
//  1. The owner picks up to 3 library videos (Brand Brain page, or the voice_profile_draft MCP tool).
//  2. Studio transcribes them with the clips whisper pipeline (clips-transcribe.ts) and measures the speaking rate
//     from the word timings.
//  3. The LLM (or a word count when no LLM is connected) fills a structured profile: words used, words never said,
//     emoji, pace, sample lines, and the transcript excerpts it used.
//  4. The draft waits on brand.voiceProfileDraft, which no prompt reads. The owner edits and approves it in Brand
//     Brain; only then does it move to brain.voiceProfile, which the planner, hook and caption prompts and the beat
//     sheet use.
//
// Numbers and results never come from transcripts: sample lines and words with a number, money or a percentage are
// dropped, and "proof" is left for the owner to fill. A hosted Studio has no whisper: it answers with a message that
// the PC is needed, and accepts pasted transcripts instead.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Express, Request } from "express";
import type { Brand, BrandBrain, ClipWord, TranscriptSegment, VoiceProfile } from "../../shared/types.ts";
import { HOSTED } from "./config.ts";
import { getAsset, getBrand, updateBrand } from "./db.ts";
import { askJson, llmAvailable } from "./llm.ts";
import { hasNumber } from "./copy.ts";
import { normalizeLanguage } from "./language.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

export const MAX_SOURCES = 3;
const MAX_SECONDS = 180; // reels are short; a long video only contributes its first three minutes
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------- speaking rate
/** Words per second while speaking: word count over the time inside runs of speech (pauses over 1 s don't count).
 *  Pass one segment list per video (each video's times start at 0); the totals are added up across videos.
 *  undefined when there is too little speech to say (under 20 words or 5 s). */
export function measureWordsPerSec(videos: TranscriptSegment[] | TranscriptSegment[][]): number | undefined {
  const lists = (videos.length && Array.isArray(videos[0]) ? videos : [videos]) as TranscriptSegment[][];
  let count = 0;
  let speakingMs = 0;
  for (const segs of lists) {
    const s = speakingStats(segs);
    count += s.count;
    speakingMs += s.speakingMs;
  }
  if (count < 20 || speakingMs < 5000) return undefined;
  const wps = count / (speakingMs / 1000);
  return wps >= 0.8 && wps <= 6 ? Math.round(wps * 100) / 100 : undefined;
}

function speakingStats(segments: TranscriptSegment[]): { count: number; speakingMs: number } {
  const words: ClipWord[] = segments.flatMap((s) => s.words ?? []).filter((w) => /[\p{L}\p{N}]/u.test(w.text) && w.endMs >= w.startMs);
  let count = words.length;
  let speakingMs = 0;
  if (count) {
    words.sort((a, b) => a.startMs - b.startMs);
    let runStart = words[0].startMs;
    let runEnd = words[0].endMs;
    for (const w of words.slice(1)) {
      if (w.startMs - runEnd > 1000) {
        speakingMs += runEnd - runStart;
        runStart = w.startMs;
      }
      runEnd = Math.max(runEnd, w.endMs);
    }
    speakingMs += runEnd - runStart;
  } else {
    // no word timings (imported text): whole segments
    for (const s of segments) {
      count += s.text.split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x)).length;
      speakingMs += Math.max(0, s.endMs - s.startMs);
    }
  }
  return { count, speakingMs };
}

// ---------------------------------------------------------------- cleaning
const NUMBERISH = (s: string) => hasNumber(s) || /\b(clients?|customers?|revenue|sales|profit|results?|roi|followers|students)\b.*\b(made|got|grew|earned|doubled|tripled|increased|saved)\b/i.test(s);
const cleanList = (v: unknown, max: number, len = 120, dropNumbers = false): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = String(x ?? "").replace(/\s+/g, " ").trim().slice(0, len);
    if (!s || (dropNumbers && NUMBERISH(s)) || out.some((o) => o.toLowerCase() === s.toLowerCase())) continue;
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
};
const cleanText = (v: unknown, len = 160) => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, len) : undefined);
const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Validate a profile from the model, the owner or storage. `transcripts` (when given) limits excerpts to text that
 *  really is in them. Numbers and results are dropped from everything the model wrote; `proof` is kept only when
 *  `owner` is true. */
export function normalizeProfile(raw: any, o: { transcripts?: string[]; owner?: boolean; base?: Partial<VoiceProfile> } = {}): VoiceProfile {
  const r = raw && typeof raw === "object" ? raw : {};
  const b = o.base ?? {};
  const owner = !!o.owner;
  const wps = Number(r.wordsPerSec ?? b.wordsPerSec);
  let excerpts = cleanList(r.excerpts ?? b.excerpts, 8, 300);
  if (o.transcripts) {
    const hay = squash(o.transcripts.join("\n"));
    excerpts = excerpts.filter((e) => hay.includes(squash(e)));
  }
  return {
    sourceAssetIds: cleanList(r.sourceAssetIds ?? b.sourceAssetIds, MAX_SOURCES, 40),
    ...(Number.isFinite(wps) && wps > 0 ? { wordsPerSec: Math.round(Math.min(6, Math.max(0.8, wps)) * 100) / 100 } : {}),
    wordsUsed: cleanList(r.wordsUsed ?? b.wordsUsed, 30, 40, !owner),
    wordsNeverSaid: cleanList(r.wordsNeverSaid ?? b.wordsNeverSaid, 30, 40),
    emoji: cleanList(r.emoji ?? b.emoji, 12, 16),
    ...(cleanText(r.swearing ?? b.swearing, 60) ? { swearing: cleanText(r.swearing ?? b.swearing, 60) } : {}),
    ...(cleanText(r.pace ?? b.pace) ? { pace: cleanText(r.pace ?? b.pace) } : {}),
    sampleLines: cleanList(r.sampleLines ?? b.sampleLines, 8, 160, !owner),
    excerpts: owner ? excerpts : excerpts.filter((e) => !NUMBERISH(e)),
    proof: owner ? cleanList(r.proof ?? b.proof, 10, 200) : cleanList(b.proof, 10, 200),
    ...(cleanText(r.language ?? b.language, 12) ? { language: cleanText(r.language ?? b.language, 12) } : {}),
    by: owner ? "owner" : r.by === "llm" || r.by === "heuristic" ? r.by : (b.by ?? "heuristic"),
    createdAt: cleanText(r.createdAt ?? b.createdAt, 40) ?? nowIso(),
    ...(cleanText(r.approvedAt ?? b.approvedAt, 40) ? { approvedAt: cleanText(r.approvedAt ?? b.approvedAt, 40) } : {}),
  };
}

// ---------------------------------------------------------------- drafting
const VOICE_SYSTEM = `You describe how one person really talks, from transcripts of their own Instagram reels, so a writer
can sound like them. Input: {brand, language, wordsPerSec, transcripts: string[]}.
Return JSON: {"wordsUsed": string[] (up to 20 words or short phrases they actually say, typical of them),
"wordsNeverSaid": string[] (up to 15 words that would sound wrong from them: corporate or hype words they avoid, judged from how they talk),
"emoji": string[] (leave empty: speech has no emoji; the owner fills it),
"swearing": string ("never", "mild" or "often", from the transcripts),
"pace": string (<= 12 words, e.g. "fast, short sentences, few pauses"),
"sampleLines": string[] (3-6 short lines in their voice, built from their own phrasing),
"excerpts": string[] (3-6 short verbatim quotes from the transcripts that show the voice; copy them exactly)}
Hard rules: never put a number, a price, a percentage, a result, a client or a claim in any field. Never infer
results, sales, client outcomes or credentials from the transcripts. Describe how they talk, not what they achieved.`;

const STOP = new Set(
  "the a an and or but if of to in on at for with from by is are was were be been it its this that these those you your we our us they them their my me i he she his her not no do does did don't can can't will just so than then there here what why how when who which more most very really about into over out up get got have has had i'm it's that's you're we're gonna like um uh yeah okay ok".split(" "),
);

/** Without an LLM: the person's most frequent words and their opening lines, minus anything with a number. */
export function heuristicProfile(transcripts: string[], wordsPerSec?: number): Partial<VoiceProfile> {
  const counts = new Map<string, number>();
  for (const t of transcripts)
    for (const w of t.toLowerCase().split(/[^\p{L}\p{N}']+/u)) {
      if (w.length < 3 || STOP.has(w) || /\d/.test(w)) continue;
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  const wordsUsed = [...counts].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([w]) => w);
  const sentences = transcripts.flatMap((t) => t.split(/(?<=[.!?؟۔])\s+/).map((s) => s.trim())).filter((s) => s.split(/\s+/).length >= 4 && s.length <= 140);
  const lines = sentences.filter((s) => !NUMBERISH(s));
  return {
    wordsUsed,
    wordsNeverSaid: [],
    emoji: [],
    ...(wordsPerSec ? { pace: wordsPerSec >= 3 ? "fast" : wordsPerSec >= 2.3 ? "steady" : "slow and deliberate" } : {}),
    sampleLines: lines.slice(0, 5),
    excerpts: lines.slice(0, 5),
  };
}

export async function draftFromTranscripts(brand: Brand, transcripts: string[], o: { wordsPerSec?: number; sourceAssetIds?: string[]; language?: string } = {}): Promise<VoiceProfile> {
  const texts = transcripts.map((t) => String(t ?? "").trim()).filter(Boolean).map((t) => t.slice(0, 6000));
  if (!texts.length) throw httpErr(400, "There is no speech to learn from: the transcripts are empty");
  let raw: any = heuristicProfile(texts, o.wordsPerSec);
  let by: VoiceProfile["by"] = "heuristic";
  if (llmAvailable()) {
    try {
      const out = await askJson<any>(
        VOICE_SYSTEM,
        JSON.stringify({ brand: { name: brand.name, niche: brand.brain?.niche }, language: o.language, wordsPerSec: o.wordsPerSec, transcripts: texts }),
        2500,
      );
      if (out && typeof out === "object") {
        raw = out;
        by = "llm";
      }
    } catch (e: any) {
      console.warn("[voice-profile] LLM failed, using word counts:", e?.message ?? e);
    }
  }
  return normalizeProfile(
    { ...raw, emoji: [], proof: [], by, sourceAssetIds: o.sourceAssetIds ?? [], wordsPerSec: o.wordsPerSec, language: o.language, createdAt: nowIso(), approvedAt: undefined },
    { transcripts: texts },
  );
}

// ---------------------------------------------------------------- transcription
export type Transcriber = (file: string, lang: string) => Promise<{ segments: TranscriptSegment[]; language?: string }>;

/** The clips whisper pipeline on one video: 16 kHz wav, whisper.cpp with word timings (first MAX_SECONDS only). */
export const whisperTranscriber: Transcriber = async (file, lang) => {
  const t = await import("./clips-transcribe.ts");
  const info = await t.probeVideo(file);
  if (!info.hasAudio) throw httpErr(400, `${path.basename(file)} has no audio track`);
  const durSec = Math.min(MAX_SECONDS, info.durationMs / 1000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "smcp-voice-"));
  try {
    const wav = path.join(tmp, "audio.wav");
    await t.extractWav(file, wav, durSec, () => undefined);
    const model = lang === "en" ? t.EN_MODEL : t.MULTI_MODEL;
    await t.ensureModel(model);
    return await t.whisperFile(wav, { model, lang, durationMs: durSec * 1000 });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

/** Whisper language code for the brand: Roman Urdu brands speak Urdu. */
const whisperLang = (brain?: BrandBrain) => {
  const l = normalizeLanguage(brain?.language);
  return l === "en" ? "en" : l === "ar" ? "ar" : "ur";
};

export interface VoiceJob {
  state: "running" | "done" | "failed";
  step: string;
  error?: string;
  startedAt: string;
}
const jobs = new Map<string, VoiceJob>();
export const voiceJob = (brandId: string) => jobs.get(brandId);

export const HOSTED_MESSAGE =
  "Transcribing reels needs the render PC: this hosted Studio has no whisper. Open Studio on the PC and make the voice profile there (Brand Brain → Your voice), or paste the transcripts of three of your reels here instead.";

/** Start drafting a profile from library videos (in the background) or from pasted transcripts (right away). */
export async function startVoiceDraft(
  brandId: string,
  input: { assetIds?: unknown; transcripts?: unknown },
  o: { transcribe?: Transcriber; hosted?: boolean } = {},
): Promise<{ job?: VoiceJob; draft?: VoiceProfile }> {
  const brand = getBrand(brandId);
  if (!brand) throw httpErr(404, "Brand not found");
  const pasted = Array.isArray(input.transcripts) ? input.transcripts.map((t) => String(t ?? "").trim()).filter(Boolean).slice(0, MAX_SOURCES) : [];
  if (pasted.length) {
    const draft = await draftFromTranscripts(brand, pasted, { language: whisperLang(brand.brain) });
    updateBrand(brandId, (x) => void (x.voiceProfileDraft = draft));
    return { draft };
  }
  const ids = Array.isArray(input.assetIds) ? [...new Set(input.assetIds.map(String))] : [];
  if (!ids.length || ids.length > MAX_SOURCES) throw httpErr(400, `Pick 1 to ${MAX_SOURCES} of your own videos from the library (3 works best)`);
  const assets = ids.map((id) => getAsset(id));
  for (let i = 0; i < ids.length; i++) {
    const a = assets[i];
    if (!a || a.brandId !== brandId) throw httpErr(404, `Video ${ids[i]} is not in this brand's library`);
    if (a.kind !== "video") throw httpErr(400, `${a.originalName} is not a video`);
  }
  if (o.hosted ?? HOSTED) throw httpErr(409, HOSTED_MESSAGE);
  if (jobs.get(brandId)?.state === "running") throw httpErr(409, "A voice profile is already being made for this brand");
  const job: VoiceJob = { state: "running", step: "Starting", startedAt: nowIso() };
  jobs.set(brandId, job);
  const transcribe = o.transcribe ?? whisperTranscriber;
  const lang = whisperLang(brand.brain);
  const run = async () => {
    try {
      const texts: string[] = [];
      const perVideo: TranscriptSegment[][] = [];
      for (let i = 0; i < assets.length; i++) {
        const a = assets[i]!;
        job.step = `Transcribing ${i + 1} of ${assets.length}: ${a.originalName}`;
        if (!fs.existsSync(a.path)) throw new Error(`${a.originalName} is missing from this machine`);
        const r = await transcribe(a.path, lang);
        texts.push(r.segments.map((s) => s.text).join(" "));
        perVideo.push(r.segments);
      }
      job.step = llmAvailable() ? "Claude is describing your voice" : "Describing your voice";
      const draft = await draftFromTranscripts(getBrand(brandId) ?? brand, texts, { wordsPerSec: measureWordsPerSec(perVideo), sourceAssetIds: ids, language: lang });
      updateBrand(brandId, (x) => void (x.voiceProfileDraft = draft));
      job.state = "done";
      job.step = "Ready for you to check and approve";
    } catch (e: any) {
      job.state = "failed";
      job.error = String(e?.message ?? e).slice(0, 400);
      job.step = "Failed";
    }
  };
  const p = run();
  if (o.transcribe) await p; // tests wait for the result
  return { job };
}

/** Owner saves edits to the draft (approve=false) or approves it (approve=true), which is what prompts then use. */
export function saveVoiceProfile(brandId: string, body: any): Brand {
  const brand = getBrand(brandId);
  if (!brand) throw httpErr(404, "Brand not found");
  const base = brand.voiceProfileDraft ?? brand.brain?.voiceProfile;
  if (!base && !body?.profile) throw httpErr(400, "There is no voice profile yet: make one from your reels first");
  const profile = normalizeProfile(body?.profile ?? {}, { owner: true, base });
  return updateBrand(brandId, (x) => {
    if (body?.approve === true) {
      if (!x.brain) throw httpErr(400, "Analyse the brand first");
      x.brain.voiceProfile = { ...profile, approvedAt: nowIso() };
      delete x.voiceProfileDraft;
    } else if (x.voiceProfileDraft || !x.brain?.voiceProfile) {
      x.voiceProfileDraft = { ...profile, approvedAt: undefined };
      delete x.voiceProfileDraft.approvedAt;
    } else {
      // editing the approved profile: the owner is editing it directly, so it stays approved
      x.brain.voiceProfile = { ...profile, approvedAt: x.brain.voiceProfile.approvedAt ?? nowIso() };
    }
  })!;
}

export function deleteVoiceProfile(brandId: string, which: "draft" | "approved" | "all" = "all"): Brand {
  const out = updateBrand(brandId, (x) => {
    if (which !== "approved") delete x.voiceProfileDraft;
    if (which !== "draft" && x.brain) delete x.brain.voiceProfile;
  });
  if (!out) throw httpErr(404, "Brand not found");
  return out;
}

// ---------------------------------------------------------------- what prompts see
/** The approved profile, or undefined. Drafts are never returned. */
export function approvedVoice(brain: BrandBrain | undefined): VoiceProfile | undefined {
  const v = brain?.voiceProfile;
  return v && v.approvedAt ? v : undefined;
}

/** The short form of the approved voice for prompts (no excerpts, no source ids), or undefined. */
export function ownVoiceForPrompt(brain: BrandBrain | undefined) {
  const v = approvedVoice(brain);
  if (!v) return undefined;
  return {
    wordsUsed: v.wordsUsed,
    wordsNeverSaid: v.wordsNeverSaid,
    ...(v.emoji.length ? { emoji: v.emoji } : {}),
    ...(v.swearing ? { swearing: v.swearing } : {}),
    ...(v.pace ? { pace: v.pace } : {}),
    sampleLines: v.sampleLines,
    ...(v.proof.length ? { proofTheOwnerCanUse: v.proof } : {}),
  };
}

/** The brain as prompts should see it: the approved voice in short form as `ownVoice`, never a draft or excerpts. */
export function brainForPrompt(brain: BrandBrain): Omit<BrandBrain, "voiceProfile"> & { ownVoice?: ReturnType<typeof ownVoiceForPrompt> } {
  const { voiceProfile: _v, ...rest } = brain;
  const own = ownVoiceForPrompt(brain);
  return own ? { ...rest, ownVoice: own } : rest;
}

/** Prompt rule that goes with ownVoice. */
export const OWN_VOICE_RULE = `If brand.ownVoice (or brain.ownVoice) is present, it is the owner's real voice, approved by them from their own reels: write
hooks, narration and captions the way they talk. Use their words and sentence length, never use a word in wordsNeverSaid, keep their
swearing and emoji habits. Sample lines show the tone; don't copy them word for word. Numbers, results and proof only from
proofTheOwnerCanUse or the brand brain, never invented.`;

/** The owner's measured speaking rate, once approved (for the beat sheet). */
export const measuredRate = (brain: BrandBrain | undefined): number | undefined => approvedVoice(brain)?.wordsPerSec;

// ---------------------------------------------------------------- routes
export function registerVoiceProfileRoutes(app: Express) {
  const brandId = (req: Request) => {
    const id = String(req.params.id);
    if (!getBrand(id)) throw httpErr(404, "Brand not found");
    return id;
  };
  const view = (id: string) => {
    const b = getBrand(id)!;
    return { approved: b.brain?.voiceProfile ?? null, draft: b.voiceProfileDraft ?? null, job: voiceJob(id) ?? null, hosted: HOSTED, ...(HOSTED ? { hostedNote: HOSTED_MESSAGE } : {}) };
  };
  app.get("/api/brands/:id/voice-profile", (req, res) => res.json(view(brandId(req))));
  // { assetIds: [up to 3 library videos] } transcribes in the background; { transcripts: [text…] } drafts right away
  app.post("/api/brands/:id/voice-profile/draft", async (req, res) => {
    const id = brandId(req);
    const r = await startVoiceDraft(id, req.body ?? {});
    res.status(r.job?.state === "running" ? 202 : 200).json(view(id));
  });
  // owner edits ({profile}) or approves ({profile, approve: true}); only an approved profile reaches the prompts
  app.put("/api/brands/:id/voice-profile", (req, res) => {
    const id = brandId(req);
    saveVoiceProfile(id, req.body ?? {});
    res.json(view(id));
  });
  app.delete("/api/brands/:id/voice-profile", (req, res) => {
    const id = brandId(req);
    const which = req.query.which === "draft" || req.query.which === "approved" ? req.query.which : "all";
    deleteVoiceProfile(id, which);
    res.json(view(id));
  });
}
