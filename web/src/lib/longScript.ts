// The script box of the Long videos page: plain text the owner can paste from an approved script.
//
//   # Chapter title            starts a chapter
//   Headline | narration       one scene: on-screen headline, then the narration line
//   narration only             one scene: its first words become the headline
//
// Blank lines are ignored. Lines before the first "#" go into a chapter called "Intro".

export interface ScriptScene {
  headline: string;
  voiceoverText: string;
}
export interface ScriptChapter {
  title: string;
  scenes: ScriptScene[];
}

const HEADLINE_WORDS = 6;

/** First few words of a narration line, as its on-screen headline. */
export function headlineOf(line: string): string {
  const first = line.split(/(?<=[.!?۔؟])\s/)[0] ?? line; // the first sentence (Urdu full stop ۔ and question mark ؟ too)
  const words = first.trim().split(/\s+/);
  return words.length <= HEADLINE_WORDS ? first.trim() : `${words.slice(0, HEADLINE_WORDS).join(" ")}…`;
}

export function parseLongScript(text: string): ScriptChapter[] {
  const out: ScriptChapter[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^#+\s*(.*)$/);
    if (h) {
      out.push({ title: h[1].trim() || `Chapter ${out.length + 1}`, scenes: [] });
      continue;
    }
    if (!out.length) out.push({ title: "Intro", scenes: [] });
    const bar = line.indexOf("|");
    const scene = bar >= 0 ? { headline: line.slice(0, bar).trim(), voiceoverText: line.slice(bar + 1).trim() } : { headline: headlineOf(line), voiceoverText: line };
    if (!scene.voiceoverText && !scene.headline) continue;
    out[out.length - 1].scenes.push(scene);
  }
  return out.filter((c) => c.scenes.length);
}

/** Rough narration length: Urdu and English voice-overs run about 130 words a minute. */
export function narrationMinutes(chapters: ScriptChapter[]): number {
  const words = chapters.reduce((n, c) => n + c.scenes.reduce((m, s) => m + (s.voiceoverText.match(/\S+/g)?.length ?? 0), 0), 0);
  return words / 130;
}
