// Azkaar stick series: 6 everyday-dua reels in the stick-story template (hand-drawn stickman on cream paper).
// References are Shia books or the Quran only (checked on thaqalayn.com; grading = Allama Majlisi).
// Frame check (no MP4): npx tsx scripts/stick-series.ts [id]  ->  out/stick/<id>/shots (PNGs + contact sheet)
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Scene } from "../../shared/types.ts";
import { buildFromTemplate, configureEnvironment, prepareProject } from "../src/index.ts";

type Beat = { shot: string; sec: number; headline?: string; chip?: string; labels?: string[]; vo: string; counter?: string };
export interface StickReel {
  id: string;
  story: string;
  beats: Beat[];
  cta: { text: string; keyword: string };
}

export const STICK: StickReel[] = [
  {
    id: "raaste",
    story: "raaste",
    beats: [
      { shot: "hook", sec: 3.4, headline: "ایک ہی صبح… دو لوگ", chip: "فرق صرف 3 جملوں کا", vo: "ایک ہی صبح، دو لوگ گھر سے نکل رہے ہیں۔ فرق صرف تین جملوں کا ہے۔" },
      { shot: "rush", sec: 2.2, labels: ["جلدی میں نکل گیا", "رک کر پڑھا"], vo: "یہ جلدی میں سیدھا نکل گیا۔" },
      { shot: "dua1", sec: 3.6, headline: "بِسْمِ اللهِ", chip: "کافی ہے", vo: "اور یہ دروازے پر رکا… بِسْمِ اللهِ۔ فرشتے کہتے ہیں: کافی ہے۔" },
      { shot: "dua2", sec: 3.2, headline: "آمَنْتُ بِاللهِ", chip: "ہدایت مل گئی", vo: "آمَنْتُ بِاللهِ۔ فرشتے کہتے ہیں: ہدایت مل گئی۔" },
      { shot: "dua3", sec: 4.6, headline: "وَتَوَكَّلْتُ عَلَى اللهِ", chip: "حفاظت ہو گئی", labels: ["", "شیطان پیچھے ہٹ گیا"], vo: "وَتَوَكَّلْتُ عَلَى اللهِ۔ فرشتے کہتے ہیں: حفاظت ہو گئی۔ اور شیطان پیچھے ہٹ جاتا ہے۔" },
      { shot: "card", sec: 3.6, headline: "بِسْمِ اللهِ | آمَنْتُ بِاللهِ | وَتَوَكَّلْتُ عَلَى اللهِ", chip: "گھر سے نکلتے وقت", vo: "کل سے گھر سے نکلتے وقت یہ تین جملے ضرور پڑھیں۔" },
      { shot: "ref", sec: 4, headline: "امام زین العابدینؑ نے فرمایا", chip: "فرشتے کہتے ہیں: کافی ہے، ہدایت ملی، حفاظت ہوئی… اور شیطان ہٹ جاتا ہے", labels: ["الکافی، جلد 2، باب: گھر سے نکلنے کی دعا، حدیث 2"], vo: "یہ دعا امام زین العابدین علیہ السلام نے بتائی ہے۔" },
    ],
    cta: { text: "دعا DM میں", keyword: "HIFAZAT" },
  },
  {
    id: "gussa",
    story: "gussa",
    beats: [
      { shot: "hook", sec: 3.2, headline: "پیچھے والے نے ہارن بجایا…", vo: "پیچھے والے نے ہارن بجایا… اور اندر کچھ جلنے لگا۔" },
      { shot: "spark", sec: 4.4, headline: "غصہ = شیطان کی چنگاری", chip: "جو دل میں جلتی ہے", vo: "امام باقر علیہ السلام نے فرمایا: غصہ شیطان کی چنگاری ہے جو دل میں جلتی ہے۔" },
      { shot: "boil", sec: 3.8, headline: "آنکھیں لال، رگیں پھولی ہوئی", chip: "اور شیطان اندر آ گیا", vo: "آنکھیں لال، رگیں پھولی ہوئی… اور شیطان اندر آ جاتا ہے۔" },
      { shot: "sit", sec: 3.2, headline: "علاج؟", chip: "زمین سے لگ جاؤ", vo: "علاج؟ جسے یہ ڈر ہو، وہ زمین سے لگ جائے۔" },
      { shot: "audhu", sec: 6, headline: "أَعُوذُ بِاللهِ مِنَ الشَّيْطَانِ الرَّجِيمِ", chip: "اللہ کی پناہ مانگو", vo: "اور قرآن کہتا ہے: شیطان اکسائے تو اللہ کی پناہ مانگو۔ أَعُوذُ بِاللهِ مِنَ الشَّيْطَانِ الرَّجِيمِ" },
      { shot: "calm", sec: 2.2, headline: "چنگاری بجھ گئی", vo: "چنگاری بجھ گئی۔" },
      { shot: "ref", sec: 3.6, headline: "امام باقرؑ: غصہ شیطان کی چنگاری ہے", chip: "جسے یہ ڈر ہو وہ زمین سے لگ جائے", labels: ["الکافی، جلد 2، باب غصہ، حدیث 12 · سورۂ اعراف 7:200"], vo: "اگلی بار غصہ آئے، تو یہ یاد رکھیں۔" },
    ],
    cta: { text: "اگلی بار غصہ آئے تو یاد رکھیں", keyword: "SABR" },
  },
  {
    id: "neend",
    story: "neend",
    beats: [
      { shot: "hook", sec: 2.8, headline: "رات کے 2 بجے… نیند نہیں آ رہی؟", vo: "رات کے دو بجے… اور نیند نہیں آ رہی؟" },
      { shot: "shadows", sec: 3.2, headline: "ڈر اور سوچیں گھیر لیتی ہیں", vo: "ڈر اور سوچیں ایک ایک کر کے گھیر لیتی ہیں۔" },
      { shot: "edge", sec: 4.6, headline: "امام باقرؑ نے فرمایا:", chip: "جسے سوتے وقت ڈر لگے، بستر پر یہ پڑھے", vo: "امام باقر علیہ السلام نے فرمایا: جسے سوتے وقت ڈر لگے، وہ بستر پر یہ پڑھے…" },
      { shot: "kursi", sec: 2.8, headline: "اَللّٰهُ لَا إِلٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ", chip: "آیت الکرسی", vo: "آیت الکرسی…" },
      { shot: "falaq", sec: 2.6, headline: "قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ", chip: "سورۂ فلق", vo: "سورۂ فلق…" },
      { shot: "naas", sec: 2.6, headline: "قُلْ أَعُوذُ بِرَبِّ النَّاسِ", chip: "سورۂ ناس", vo: "اور سورۂ ناس۔" },
      { shot: "morning", sec: 3, headline: "ڈر کی جگہ سکون", chip: "صبح تک", vo: "ڈر کی جگہ سکون… صبح تک۔" },
      { shot: "ref", sec: 3.6, headline: "امام باقرؑ نے فرمایا", chip: "سوتے وقت ڈر لگے تو معوذتین اور آیت الکرسی پڑھیں", labels: ["من لا یحضرہ الفقیہ، باب: سوتے وقت کیا پڑھیں، حدیث 2"], vo: "آج رات سے شروع کریں۔" },
    ],
    cta: { text: "آج رات سے شروع کریں", keyword: "NEEND" },
  },
  {
    id: "kal",
    story: "kal",
    beats: [
      { shot: "hook", sec: 3, headline: "کل سے پکا!", chip: "سنا سنا لگ رہا ہے؟", vo: "کل سے پکا! … سنا سنا لگ رہا ہے؟" },
      { shot: "alarm", sec: 3, headline: "کل صبح 5 بجے اٹھوں گا، پکا!", vo: "کل صبح پانچ بجے اٹھوں گا، پکا!" },
      { shot: "diet", sec: 2.6, headline: "کل سے ڈائٹ، پکا!", vo: "کل سے ڈائٹ، پکا!" },
      { shot: "kaam", sec: 2.8, headline: "کل سارا کام ختم، پکا!", vo: "کل سارا کام ختم، پکا!" },
      { shot: "card", sec: 8, headline: "وَلَا تَقُولَنَّ لِشَيْءٍ إِنِّي فَاعِلٌ ذٰلِكَ غَدًا | إِلَّا أَنْ يَشَاءَ اللّٰهُ", chip: "کسی کام کے لیے یہ نہ کہو کہ میں کل کر دوں گا، مگر یہ کہ اللہ چاہے", labels: ["سورۂ کہف 18:23-24"], vo: "اللہ قرآن میں فرماتا ہے: کسی کام کے لیے یہ نہ کہو کہ میں کل کر دوں گا، مگر یہ کہ اللہ چاہے۔" },
      { shot: "plan", sec: 4.4, headline: "کل، ان شاء اللہ", chip: "ارادہ آپ کا، توفیق اللہ کی", vo: "تو اب کہیں: کل، ان شاء اللہ… اور پھر پوری کوشش۔" },
    ],
    cta: { text: "آیت DM میں", keyword: "INSHALLAH" },
  },
  {
    id: "shukr",
    story: "shukr",
    beats: [
      { shot: "hook", sec: 3, headline: "فون کی سکرین ٹوٹ گئی…", chip: "آج کا دن ہی خراب ہے", vo: "فون کی سکرین ٹوٹ گئی… آج کا دن ہی خراب ہے۔" },
      { shot: "zoom", sec: 2.6, headline: "پھر کیمرہ تھوڑا پیچھے ہٹا…", vo: "پھر کیمرہ تھوڑا پیچھے ہٹا…" },
      { shot: "quiet", sec: 5, headline: "امام باقرؑ نے فرمایا:", chip: "کسی کو مصیبت میں دیکھو تو 3 دفعہ آہستہ پڑھو", vo: "امام باقر علیہ السلام نے فرمایا: کسی کو مصیبت میں دیکھو تو تین دفعہ آہستہ پڑھو، کہ وہ نہ سنے۔" },
      { shot: "dua", sec: 4.6, counter: "3 / 3", headline: "الْحَمْدُ لِلّٰهِ الَّذِي عَافَانِي | مِمَّا ابْتَلَاكَ بِهِ وَلَوْ شَاءَ فَعَلَ", vo: "الْحَمْدُ لِلّٰهِ الَّذِي عَافَانِي مِمَّا ابْتَلَاكَ بِهِ وَلَوْ شَاءَ فَعَلَ" },
      { shot: "text", sec: 5, headline: "شکر ہے اللہ کا جس نے مجھے اس سے بچایا جس میں تمہیں آزمایا", chip: "اور وہ چاہتا تو مجھے بھی…", vo: "شکر ہے اللہ کا جس نے مجھے اس سے بچایا جس میں تمہیں آزمایا، اور وہ چاہتا تو مجھے بھی…" },
      { shot: "help", sec: 4.4, headline: "جو یہ پڑھے…", chip: "وہ اس بیماری میں کبھی مبتلا نہیں ہوگا", vo: "امامؑ نے فرمایا: جو یہ پڑھے، وہ اس بیماری میں کبھی مبتلا نہیں ہوگا۔" },
      { shot: "ref", sec: 3.2, headline: "اور ٹوٹا فون؟ الحمدللہ", labels: ["الکافی، جلد 2، باب شکر، حدیث 20"], vo: "اور ٹوٹا فون؟ … الحمدللہ۔" },
    ],
    cta: { text: "دعا DM میں", keyword: "AAFIYAT" },
  },
  {
    id: "khana",
    story: "khana",
    beats: [
      { shot: "hook", sec: 2.4, headline: "بھوک لگی تھی، سیدھا شروع…", vo: "بھوک لگی تھی، سیدھا شروع…" },
      { shot: "guest", sec: 2.6, headline: "پر یہ چھوٹا مہمان کون ہے؟", vo: "پر یہ چھوٹا مہمان کون ہے؟" },
      { shot: "shareek", sec: 3.6, headline: "بسم اللہ نہ ہو…", chip: "تو شیطان بھی شریک", vo: "بسم اللہ نہ ہو، تو شیطان بھی کھانے میں شریک ہو جاتا ہے۔" },
      { shot: "yaad", sec: 4.6, headline: "بِسْمِ اللهِ", chip: "بھول گئے؟ جب یاد آئے، اللہ کا نام لو", vo: "امیر المومنین علیہ السلام نے فرمایا: بھول جاؤ، پھر یاد آئے تو اللہ کا نام لو…" },
      { shot: "ugal", sec: 3.4, headline: "شیطان جو کھا چکا…", chip: "وہ بھی اُگل دیتا ہے", vo: "…شیطان جو کھا چکا تھا، وہ بھی اُگل دیتا ہے۔" },
      { shot: "ref", sec: 3.6, headline: "ہر کھانا، بسم اللہ سے", chip: "شروع میں بِسْمِ اللهِ، بھول جائیں تو جب یاد آئے", labels: ["الکافی، جلد 6، باب کھانے پر بسم اللہ، حدیث 5"], vo: "تو ہر کھانا، بسم اللہ سے۔" },
    ],
    cta: { text: "گھر والوں کو بھیجیں", keyword: "BISMILLAH" },
  },
];

export function stickScenes(r: StickReel): Scene[] {
  return r.beats.map((b, i) => ({
    id: `s${i + 1}`,
    durationSec: b.sec,
    headline: b.headline ?? "",
    ...(b.chip ? { subtext: b.chip } : {}),
    ...(b.labels ? { bullets: b.labels } : {}),
    ...(b.counter ? { counter: b.counter } : {}),
    panel: { kind: "page", title: `${r.story}:${b.shot}` } as Scene["panel"],
    voiceoverText: b.vo,
  }));
}

const BRAND = {
  name: "Azkaar",
  handle: "@azkaar.org",
  colors: { primary: "#1F7A5C", secondary: "#B8902F", accent: "#1F7A5C", background: "#F7EFE2", text: "#1E2A2F" },
};

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve("hyperframes/package.json")), "bin", "hyperframes.mjs");
  configureEnvironment();
  const only = process.argv[2];
  for (const r of STICK) {
    if (only && !r.id.startsWith(only)) continue;
    const scenes = stickScenes(r);
    const spec = buildFromTemplate("stick-story", { brand: BRAND as any, scenes, cta: r.cta });
    const dir = join(ROOT, "out", "stick", r.id);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    await prepareProject(spec, dir);
    // one frame late in every scene (after its animations), plus the CTA
    const times: number[] = [];
    let acc = 0;
    for (const s of scenes) {
      times.push(+(acc + Math.max(0.5, s.durationSec - 0.4)).toFixed(2));
      acc += s.durationSec;
    }
    times.push(+(spec.durationSec - 0.6).toFixed(2));
    const res = spawnSync(process.execPath, [cli, "snapshot", dir, "--at", times.join(","), "--no-end", "-o", join(dir, "shots")], { encoding: "utf8", env: process.env });
    console.log(`${r.id}: ${spec.durationSec.toFixed(1)} s, snapshot exit=${res.status} at ${times.join(",")}`);
    if (res.status !== 0) console.log((res.stdout || "") + (res.stderr || ""));
  }
}
