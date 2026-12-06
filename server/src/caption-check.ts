// Advisory caption checks for Instagram: what the feed shows before "more", and a few cheap mistakes.
// Pure and warnings-only: nothing here changes a caption, fails a check or holds a post. Callers show the
// warnings (post lint endpoint, publish preview notes); the owner decides.

/** About how much of a caption the feed shows before "… more": roughly 125 characters and no more than the first
 *  two lines. Instagram doesn't publish the exact cut, so this is an approximation. */
export const FEED_PREVIEW_CHARS = 125;
const FEED_PREVIEW_LINES = 2;

export function feedPreview(caption: string): string {
  const lines = String(caption ?? "").trim().split("\n").slice(0, FEED_PREVIEW_LINES).join("\n").trimEnd();
  return lines.length > FEED_PREVIEW_CHARS ? lines.slice(0, FEED_PREVIEW_CHARS).trimEnd() : lines;
}

export type CaptionWarningCode = "link" | "many-asks" | "filler-hashtag" | "hashtag-in-preview" | "starts-with-tag";

export interface CaptionWarning {
  code: CaptionWarningCode;
  message: string;
}

export interface CaptionCheck {
  /** roughly what the feed shows before "more" */
  preview: string;
  /** true when the caption is longer than the preview */
  truncated: boolean;
  warnings: CaptionWarning[];
}

// Tags that describe nothing about the post and only ask to be shown around.
const FILLER_TAGS = new Set([
  "fyp", "foryou", "foryoupage", "fy", "viral", "viralpost", "viralreels", "goviral", "explore", "explorepage", "explorepage✨",
  "trending", "trend", "reels", "reel", "reelsinstagram", "instareels", "reelitfeelit", "instagood", "instadaily", "instagram",
  "photooftheday", "likeforlikes", "like4like", "likeforlike", "l4l", "followforfollow", "follow4follow", "f4f", "followme",
  "tagsforlikes", "repost", "blowthisup",
]);

const HASHTAG = /(^|[^\p{L}\p{N}_&/])#([\p{L}\p{N}_]+)/gu;
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
// Links can't be tapped in an Instagram caption: http(s), www., or a bare domain with a common ending.
const LINK = /\bhttps?:\/\/\S+|\bwww\.\S+|\b[a-z0-9][a-z0-9-]*\.(com|net|org|io|co|pk|ae|sa|uk|shop|store|app|ly|me|link|site|online|biz|info)(\/\S*)?\b/i;

// Asks the caption makes of the viewer. Counted once per kind; "comment GUIDE and I'll DM you" is one ask.
// An ask has to look like an instruction: at the start of a line or sentence, or after "and"/"then"/"or"/"also".
const LEAD = String.raw`(?:^|[\n.!?:;)•\-–]\s*|\b(?:and|then|or|also|pls|please)\s+)`;
const ASKS: { kind: string; re: RegExp }[] = [
  { kind: "comment", re: new RegExp(LEAD + String.raw`(?:drop\s+(?:a|an|your)\s+\S+\s+(?:in|below)|comment|reply|tell\s+(?:me|us))\b`, "imu") },
  { kind: "follow", re: new RegExp(LEAD + String.raw`follow\s+(?:me|us|for|along|@)`, "imu") },
  { kind: "save", re: new RegExp(LEAD + String.raw`(?:save|bookmark)\s+(?:this|it|for)\b`, "imu") },
  { kind: "share", re: new RegExp(LEAD + String.raw`(?:share|send)\s+(?:this|it|to)\b`, "imu") },
  { kind: "tag", re: new RegExp(LEAD + String.raw`tag\s+(?:a|someone|your|a\s+friend)\b`, "imu") },
  { kind: "dm", re: new RegExp(LEAD + String.raw`(?:dm|message)\s+(?:me|us)\b`, "imu") },
  { kind: "link", re: /\blink in (?:the |my |our )?bio\b/i },
  { kind: "buy", re: new RegExp(LEAD + String.raw`(?:shop|buy|order|book|grab|get\s+yours|sign\s+up|register|enrol+|subscribe|join|download|whatsapp|visit)\b`, "imu") },
];

const firstLine = (s: string) => (s.split("\n").find((l) => l.trim()) ?? "").trim();

export function checkCaption(caption: string): CaptionCheck {
  const text = String(caption ?? "");
  const trimmed = text.trim();
  const preview = feedPreview(trimmed);
  const warnings: CaptionWarning[] = [];
  if (!trimmed) return { preview, truncated: false, warnings };

  const noEmail = trimmed.replace(EMAIL, " ");
  const noTags = noEmail.replace(HASHTAG, "$1 ");

  const link = noTags.match(LINK)?.[0];
  if (link) warnings.push({ code: "link", message: `"${link.slice(0, 60)}" isn't tappable in an Instagram caption: put it in the bio or a story link and say where it is.` });

  const asks = ASKS.filter((a) => a.re.test(noTags)).map((a) => a.kind);
  if (asks.length > 1) warnings.push({ code: "many-asks", message: `The caption asks for ${asks.length} different things (${asks.join(", ")}). One clear ask usually gets more people to do it.` });

  const tags = [...trimmed.matchAll(HASHTAG)].map((m) => m[2].toLowerCase());
  const filler = [...new Set(tags.filter((t) => FILLER_TAGS.has(t)))];
  if (filler.length) warnings.push({ code: "filler-hashtag", message: `${filler.map((t) => "#" + t).join(" ")} say nothing about the post: swap for tags people search in this niche.` });

  const line1 = firstLine(trimmed);
  if (/^[#@]/.test(line1)) warnings.push({ code: "starts-with-tag", message: `The first line starts with "${line1[0]}": open with the hook or the keyword people search for.` });
  else if (new RegExp(HASHTAG.source, "u").test(preview)) warnings.push({ code: "hashtag-in-preview", message: `A hashtag shows in the feed preview (about the first ${FEED_PREVIEW_CHARS} characters, before "more"): move tags below the text.` });

  return { preview, truncated: trimmed.length > preview.length, warnings };
}
