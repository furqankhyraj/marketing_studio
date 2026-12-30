// How a long video's script holds the viewer (owner, 30 Dec 2026: "trap, hook, loop" for long videos), and an
// advice-only check of it. Used by the Long videos page while a script is pasted, and by POST /api/long-videos.
//
// Tease: the first line says what staying to the end gives. Re-hook: a line that pulls the viewer on. Answer late: the
// big question is answered at the end. Push to next: the payoff leads into the next video.
// The 15-20 s re-hook comes from short reels. In a long video it is kept for the first minute, where most viewers
// leave; after that a re-hook closes every chapter, at most 2 minutes apart. These gaps are practice, not measured data.

export const LONG_SCRIPT_RULE = `Long video script (trap, hook, loop):
1. Tease: the first line opens the one big question of the video and says what staying to the end gives. Promise only what the video really gives, and match the title and thumbnail. No greeting first.
2. First minute: a new reason to stay every 15-20 seconds.
3. After that: every chapter answers its own small question, then its last line opens the next one before the chapter closes. Never more than 2 minutes without a question, a turn or a tease.
4. Answer late: the big question is answered in the last chapter, not in the middle. Until then each chapter gives a real part of the answer, so nobody feels tricked.
5. End on the payoff: then one share or follow line and the next video, all within 5-20 seconds (the end screen needs that time). No recap, no long goodbye.
Faith content: never bend or hold back a narration to make suspense; the suspense comes from the order of the telling, and sources stay as they are.`;

/** What no word check can judge: the writer reads the script for these. */
export const LONG_SCRIPT_SELF_CHECK = [
  "Is the big question answered only in the last chapter?",
  "Does every chapter give a real part of the answer on the way?",
  "Does the video really give what the first line and the title promise?",
];

export const FIRST_MINUTE_GAP_SEC = 20;
export const LATER_GAP_SEC = 120;
export const ENDING_SEC = 20;
const WORDS_PER_SEC = 130 / 60;

export interface LongScriptNote {
  code: "greeting" | "no-tease" | "no-question" | "slow-first-minute" | "long-gap" | "flat-chapter-end" | "long-ending" | "no-next";
  /** Estimated seconds into the narration. */
  atSec: number;
  message: string;
}
interface InChapter {
  title: string;
  scenes: { headline?: string; voiceoverText?: string }[];
}

const QUESTION = /[?؟]/;
// a sentence that trails off, a turn, or a promise of something still to come (English, Roman Urdu, Urdu)
const TRAILS_OFF = /(…|\.{3})["'”»]?\s*$/;
const TEASE_LATIN = /\b(but (?:then|first|the real)|stay (?:to|till|until)|by the end|what happened next|not over|the real (?:story|reason|question)|secret|still to come|lekin|magar|par asl[iy]|raaz|raz|abhi (?:baqi|baaki|shuru)|akhir tak|aakhir tak|aage (?:kya|dekh))\b/i;
const TEASE_URDU = /(?:^|[\s"“،۔…])(?:لیکن|مگر|راز|آخر تک|ابھی باقی|ابھی ختم نہیں|ابھی شروع|آگے کیا|اور پھر|وہ دن آیا|باقی تھ[اےی])(?=$|[\s"”،۔…:!])/;
const GREETING = /^\s*(?:hi|hello|hey|welcome|assalam|asalam|salam|as-?salam|السلام علیکم|خوش آمدید)(?=$|[\s,،!.۔-])/i;
const CLOSING = /\b(subscribe|share|follow|comment|like karen|next video|agl[iy] video)\b|سبسکرائب|شیئر|فالو|کمنٹ|اگلی ویڈیو|(?:دوست|دوستوں) کو بھیج/i;
const NEXT = /\b(next (?:video|episode|part)|agl[iy] (?:video|qist|episode)|watch (?:this|that) next)\b|اگلی (?:ویڈیو|قسط)|اگلے حصے/i;

/** A line that gives a reason to keep watching. */
export const pullsOn = (line: string): boolean => QUESTION.test(line) || TRAILS_OFF.test(line) || TEASE_LATIN.test(line) || TEASE_URDU.test(line);

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Advice on a long script, in order of time. It reads words, not meaning: it never blocks a video. */
export function checkLongScript(chapters: InChapter[]): LongScriptNote[] {
  let t = 0;
  const lines = chapters.flatMap((c, chapter) =>
    c.scenes
      .map((s) => (s.voiceoverText ?? "").trim())
      .filter(Boolean)
      .map((text) => {
        const start = t;
        t += text.split(/\s+/).length / WORDS_PER_SEC;
        return { chapter, text, start, end: t, pull: pullsOn(text) };
      }),
  );
  const total = t;
  if (total < 60) return []; // an example or a half-pasted script
  const notes: LongScriptNote[] = [];
  const add = (code: LongScriptNote["code"], atSec: number, message: string) => notes.push({ code, atSec: Math.round(atSec), message });

  if (GREETING.test(lines[0].text)) add("greeting", 0, "It opens with a greeting. Open with the big question instead.");
  if (!lines.some((l) => l.pull && l.start < FIRST_MINUTE_GAP_SEC)) add("no-tease", 0, `Nothing in the first ${FIRST_MINUTE_GAP_SEC} seconds says why to stay to the end.`);
  if (!lines.some((l) => l.start < 60 && QUESTION.test(l.text))) add("no-question", 0, "The first minute asks no question. Open the one big question the last chapter answers.");

  // stretches with nothing that pulls the viewer on
  let last = 0;
  const gap = (from: number, to: number) => {
    const early = Math.min(to, 60) - from;
    if (early > FIRST_MINUTE_GAP_SEC) add("slow-first-minute", from, `First minute: ${Math.round(early)} seconds from ${clock(from)} with no new reason to stay.`);
    if (to - from > LATER_GAP_SEC) add("long-gap", from, `${clock(from)} to ${clock(to)}: no question, turn or tease.`);
  };
  for (const l of lines.filter((x) => x.pull)) {
    gap(last, l.start);
    last = l.end;
  }
  const ending = lines.findIndex((l, i) => l.chapter === chapters.length - 1 && CLOSING.test(l.text) && i > 0);
  gap(last, ending >= 0 ? Math.max(last, lines[ending].start) : total);

  chapters.slice(0, -1).forEach((c, i) => {
    const end = lines.filter((l) => l.chapter === i).at(-1);
    if (end && !end.pull) add("flat-chapter-end", end.start, `Chapter ${i + 1} ("${c.title}") closes without opening the next question.`);
  });

  if (ending >= 0 && total - lines[ending].start > ENDING_SEC) add("long-ending", lines[ending].start, `The goodbye takes ${Math.round(total - lines[ending].start)} seconds. Keep it under ${ENDING_SEC} after the payoff.`);
  if (!lines.some((l) => l.end > total - 40 && NEXT.test(l.text))) add("no-next", total, "The ending doesn't send the viewer to a next video.");
  return notes.sort((a, b) => a.atSec - b.atSec);
}
