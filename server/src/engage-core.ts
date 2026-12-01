// Pure helpers for comment engagement (engage.ts): question detection in English / Urdu / Roman Urdu, answer matching
// that ignores case, diacritics and common Arabic/Urdu letter variants, reply rotation, and the approval hash.
import crypto from "node:crypto";

/** Arabic-script letters written more than one way (Arabic vs Urdu keyboards) → one form. */
const LETTERS: Record<string, string> = {
  "ي": "ی", "ى": "ی", "ئ": "ی", "ك": "ک", "ه": "ہ", "ة": "ہ", "ۀ": "ہ", "ھ": "ہ", "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ؤ": "و",
};

/** Lowercase, no diacritics (Latin accents, Arabic harakat), unified letters, punctuation/emoji → spaces. */
export function normalizeText(s: string): string {
  return (s ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[ـ]/g, "") // tatweel
    .replace(/[يىئكهةۀھأإآٱؤ]/g, (c) => LETTERS[c] ?? c)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Does the comment contain one of the accepted answers (as whole words)? */
export function matchesAnswer(comment: string, answers: string[]): boolean {
  const c = ` ${normalizeText(comment)} `;
  return answers.some((a) => {
    const n = normalizeText(a);
    return !!n && c.includes(` ${n} `);
  });
}

const QUESTION_WORDS_LATIN = [
  // English
  "what", "where", "when", "why", "how", "who", "whom", "whose", "which", "can", "could", "would", "should", "is", "are", "do", "does", "did", "will", "price", "cost", "available", "link",
  // Roman Urdu
  "kya", "kia", "kyaa", "kahan", "kahaan", "kaha", "kaise", "kaisay", "kese", "kesay", "kaisa", "kon", "kaun", "koun", "kab", "kyun", "kyon", "kiyon", "kitna", "kitne", "kitni", "kidhar", "konsa", "kaunsa",
];
const QUESTION_WORDS_URDU = ["کیا", "کہاں", "کیسے", "کیسا", "کیسی", "کون", "کونسا", "کب", "کیوں", "کتنا", "کتنے", "کتنی", "کدھر"].map(normalizeText);

/**
 * Looks like a question or a request that needs a real answer: a question mark (Latin or Arabic), or a question word.
 * English helpers like "is/are/do/can" only count at the start ("is this free"), so "this is beautiful" isn't one.
 */
export function looksLikeQuestion(text: string): boolean {
  if (/[?؟]/.test(text ?? "")) return true;
  const words = normalizeText(text).split(" ").filter(Boolean);
  if (!words.length) return false;
  const leadOnly = new Set(["can", "could", "would", "should", "is", "are", "do", "does", "did", "will"]);
  if (words.some((w, i) => QUESTION_WORDS_URDU.includes(w) || (QUESTION_WORDS_LATIN.includes(w) && (!leadOnly.has(w) || i === 0)))) return true;
  return false;
}

/**
 * Next reply index: never one used in the last `avoid` replies (and never the previous one), least recently used
 * first. With fewer replies than `avoid`, it still never repeats the previous one when there are two or more.
 */
export function nextReplyIndex(count: number, recent: number[] = [], avoid = 5): number {
  if (count <= 1) return 0;
  const window = recent.slice(-Math.min(avoid, count - 1));
  const free = Array.from({ length: count }, (_, i) => i).filter((i) => !window.includes(i));
  // least recently used among the free ones
  const lastUse = (i: number) => recent.lastIndexOf(i);
  return free.sort((a, b) => lastUse(a) - lastUse(b))[0];
}

export function pushRecent(recent: number[] = [], i: number, keep = 20): number[] {
  return [...recent, i].slice(-keep);
}

export function textsHash(parts: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Pre-reveal quiz replies must not give the answer away. Returns the offending reply texts. */
export function spoilers(replies: (string | undefined)[], answers: string[]): string[] {
  return replies.filter((r): r is string => !!r && matchesAnswer(r, answers));
}

export const fillUsername = (text: string, username: string) => text.replace(/\{username\}/g, username ? `@${username}` : "").replace(/\s{2,}/g, " ").trim();
