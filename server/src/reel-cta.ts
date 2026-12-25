// How a reel ends. Owner, 25 Dec 2026: no reel asks for a comment any more ("Comment AI and we'll DM you"); every reel
// ends on a share or a follow ask written for that reel's own content. The writer is told so (CTA_NOTE), and what comes
// back is checked here, because one leftover "comment KEYWORD" in the voice-over is one too many.
import type { BrandBrain } from "../../shared/types.ts";
import type { ReelRecipe } from "../../shared/reel-recipe.ts";
import { normalizeLanguage } from "./language.ts";

export interface Cta { text: string; keyword?: string }

const COMMENT_ASKS = [
  // "Comment AI", "comment mein GHAR likhein", "drop INFO in the comments"
  /\b[Cc](?:omment|OMMENT)s?\b[^.!?۔\n]{0,14}["'“”«»]?\b[A-Z][A-Z0-9]+\b/,
  /\b[A-Z][A-Z0-9]+\b["'“”«»]?\s+(?:(?:in|on)\s+(?:the|your)\s+)?[Cc]omments?\b/,
  /\bcomments?\s+(?:(?:mein|me|mai|main|may)\s+)?(?:[^\s.!?۔]+\s+){0,3}?(?:kar|karo|karein|karen|kijiye|likh|likho|likhein|likhen|likhiye|batao|batayein|bataen)\b/i,
  /(?:^|[.!?۔:,،\n]\s*|\band\s+)(?:just\s+)?(?:comment|reply)\s+(?:below|with|your|the word|a or b|for|and (?:i|we))\b/i,
  /(?:کمنٹ|کومنٹ|تبصر)[^.!?۔\n]{0,40}(?:کریں|کرو|کیجیے|کیجئے|کر\s?دیں|لکھیں|لکھو|لکھیے|لکھ\s?دیں|بتائیں|بتاؤ)/,
  // the promise that came with it
  /\b(?:we|i)(?:'|’)?(?:ll| will)\s+(?:dm|send|message)\s+(?:you|it)\b/i,
];
/** Does this line ask the viewer to comment (or promise the DM that came with it)? */
export const asksForComment = (t: string | undefined): boolean => !!t && COMMENT_ASKS.some((re) => re.test(t));

const SHARE_OR_FOLLOW = /\b(share|send (?:this|it)|forward|tag|follow|bhej(?:o|ein|en|iye|na|dein|do)?|follow karo)\b|شی[ئی]?ر|بھیج|فالو|پہنچائ|شارك|أرسل|تابع/i;
export const asksToShareOrFollow = (t: string | undefined): boolean => !!t && SHARE_OR_FOLLOW.test(t) && !asksForComment(t);

/** The text without its comment asks; whole sentences go, so nothing is left half said. */
export function dropCommentAsks(t: string): string {
  if (!asksForComment(t)) return t;
  return t
    .split("\n")
    .map((line) => (asksForComment(line) ? line.split(/(?<=[.!?۔؟])\s+|\s+[·|]\s+/).filter((s) => !asksForComment(s)).join(" ") : line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const FALLBACK = {
  en: "Send this to someone who needs it today",
  "ur-roman": "Ye us ko bhejo jise aaj is ki zaroorat hai",
  ur: "یہ اسے بھیجیں جسے آج اس کی ضرورت ہے",
  ar: "أرسل هذا لمن يحتاجه اليوم",
};

/** The brand's own share / follow line, else a plain one in its language (only when the writer gave none that fits). */
export function shareAsk(brain: BrandBrain | undefined): string {
  return brain?.ctas?.find((c) => asksToShareOrFollow(c) && !/link|enrol|course/i.test(c)) ?? FALLBACK[normalizeLanguage(brain?.language)];
}

/** The brand's own asks as a writer may see them: none that wants a comment. */
export function withoutCommentAsks<T extends BrandBrain>(brain: T): T {
  return Array.isArray(brain.ctas) && brain.ctas.some(asksForComment) ? { ...brain, ctas: brain.ctas.filter((c) => !asksForComment(c)) } : brain;
}

/** The recipe with an end-card ask only when that ask is a share or a follow (an older "Comment GHAR" setting is ignored). */
export function shareRecipe(r: ReelRecipe): ReelRecipe {
  if (!r.cta) return r;
  const { cta, ...rest } = r;
  return asksToShareOrFollow(cta.text) ? { ...rest, cta: { text: cta.text } } : rest;
}

type Line = { headline?: string; subtext?: string; body?: string; voiceoverText?: string; captionText?: string; bullets?: string[] };

/** A written post with every comment ask taken out; a reel always ends on a share or follow ask. */
export function endOnShare<T extends { type?: string; caption?: string; cta?: Cta; scenes?: Line[]; slides?: Line[] }>(idea: T, brain: BrandBrain | undefined): T {
  const reel = (idea.type ?? "reel") === "reel";
  const own = idea.cta?.text?.trim();
  const text = own && !asksForComment(own) && (!reel || asksToShareOrFollow(own)) ? own : shareAsk(brain);
  const urduVoice = /^ur/.test(normalizeLanguage(brain?.language));
  const clean = <L extends Line>(l: L): L => {
    const out: L = { ...l };
    const voiceAsked = asksForComment(l.voiceoverText);
    for (const k of ["headline", "subtext", "body", "voiceoverText", "captionText"] as const) {
      if (!asksForComment(l[k])) continue;
      const left = dropCommentAsks(l[k]!);
      if (left) out[k] = left;
      else if (k === "headline") out.headline = text;
      // the Urdu voice can't read Latin letters: a Roman Urdu ask is said in Urdu script
      else if (k === "voiceoverText") out.voiceoverText = urduVoice && !/[\u0600-\u06FF]/.test(text) ? FALLBACK.ur : text;
      else delete out[k];
    }
    // the running caption is the voice in Roman Urdu: never leave one without the other
    if (voiceAsked && l.captionText && !out.captionText) out.captionText = /[\u0600-\u06FF]/.test(text) ? FALLBACK["ur-roman"] : text;
    if (l.bullets?.some(asksForComment)) out.bullets = l.bullets.filter((b) => !asksForComment(b));
    return out;
  };
  const caption = typeof idea.caption === "string" ? dropCommentAsks(idea.caption) : undefined;
  return {
    ...idea,
    ...(caption !== undefined ? { caption: reel && !asksToShareOrFollow(caption) ? [caption, text].filter(Boolean).join("\n\n") : caption } : {}),
    ...(idea.scenes ? { scenes: idea.scenes.map(clean) } : {}),
    ...(idea.slides ? { slides: idea.slides.map(clean) } : {}),
    cta: { text },
  };
}

/** What the writer is told about the ending. */
export const CTA_NOTE = `The ending (owner's firm rule): every reel ends by asking the viewer to share it or to follow, written for THIS reel's own content. Share: name the exact person who needs this one ("Us dost ko bhejo jo har mahine Canva ke paise deta hai", "Send this to the friend who still types invoices by hand"). Follow: say what comes next on this topic ("Follow karo, kal isi tool se logo banayenge"), never something the brand hasn't planned. Pick the one that fits; never the same line as another post. NEVER ask for a comment, never give a keyword to type, never promise a DM, on screen, in the voice-over or in the caption, whatever the brand brain, the pillar or the given format says. cta.keyword = "". cta.text, the last scene and the caption's last line carry that same one ask.`;
/** Added for creator brands outside their course pillars (owner, Dec 2026: "Comment AI" on every reel read as a pitch). */
export const NO_PITCH_NOTE = "This post must not mention, pitch or link the course or any offer.";
