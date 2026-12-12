// Visualise the meaning of a dhikr: each scene of a dhikr reel gets stock footage that shows what the words mean
// ("Allah is enough" → a storm that clears; "glory be to Allah" → the beauty of creation) instead of generic b-roll.
// Queries are English because the stock libraries are searched in English. No faces of people praying, no depiction
// of prophets or revered personalities: nature, light, weather and objects carry the meaning.

const VISUALS: { re: RegExp; shots: string[] }[] = [
  { re: /حسبنا|حَسْبُنَا|hasbun|وکیل|وَكِيل|کافی ہے|kafi|enough|tawakkul|توکل/i, shots: ["storm clouds dark sky", "lone person walking in rain", "sun rays breaking through clouds", "calm sea after storm"] },
  { re: /سبحان|سُبْحَان|subhan|glory/i, shots: ["milky way night sky timelapse", "ocean waves aerial", "mountains at sunrise", "forest light rays"] },
  { re: /الحمد|اَلْحَمْد|alhamd|شکر|shukr|grateful|gratitude/i, shots: ["rain on green field", "fresh bread on table", "sunlight through window", "water drops on leaves"] },
  { re: /استغفر|اَسْتَغْفِر|astaghfir|توبہ|tauba|forgive|معاف/i, shots: ["rain washing window", "dark room light entering", "river flowing clear water", "dawn over city"] },
  { re: /لا حول|لَا حَوْلَ|la hawla|قوۃ|strength/i, shots: ["climbing steep mountain path", "heavy rain umbrella", "sunrise mountain summit", "path through forest"] },
  { re: /اللہ اکبر|اَللّٰهُ اَكْبَر|allahu akbar|takbir/i, shots: ["vast desert dunes aerial", "huge mountains clouds", "night sky stars timelapse", "ocean horizon"] },
  { re: /لا الہ|لَا اِلٰهَ|la ilaha|توحید|tawheed/i, shots: ["single tree in field", "one candle in dark", "lighthouse at night", "mosque minaret night"] },
  { re: /درود|صلوات|صَلِّ|salawat|durood/i, shots: ["madinah green dome night", "roses close up", "soft lantern light", "mosque courtyard night"] },
  { re: /دعا|dua|pray|سن رہ|listen/i, shots: ["hands raised in dua silhouette", "night sky moon", "lantern in dark", "rain at night window"] },
  { re: /قبر|موت|grave|death|آخرت|akhirah/i, shots: ["empty road fog", "graveyard mist", "sand slipping through hands", "sunset silhouette walking"] },
];

/** A stock query that shows this scene's meaning, or undefined when the scene isn't about a known dhikr. */
export function dhikrVisual(text: string, sceneIndex: number): string | undefined {
  const hit = VISUALS.find((v) => v.re.test(text));
  return hit ? hit.shots[sceneIndex % hit.shots.length] : undefined;
}

/** Instruction for the LLM planner. */
export const DHIKR_VISUAL_RULE =
  "Dhikr, dua and verse reels: every scene's mediaQuery shows the MEANING of its line as a visual metaphor (\"Allah is enough\" → storm clouds then sun rays; \"glory be to Allah\" → stars, ocean, mountains; gratitude → rain on a field, bread; forgiveness → rain washing a window, light entering a dark room). Nature, light, weather and objects only: no faces of people praying, never a prophet or revered personality.";
