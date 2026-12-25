// Azkaar January 2027 series: 10 dhikr reels, each in its own format (scripts approved 24 Dec 2026; build as written).
// References are Shia books or the Quran only. Nine use the zikr-film template, "qalam" is a new recite-world.
// Frame check (no MP4): npx tsx scripts/zikr-series.ts [id]  ->  out/zikr/<id>/shots (PNGs + contact sheet)
// ARABIC_FONT_URL: the brand's Arabic font for a local check (Studio sends it with the brand).
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Scene, TemplateCta } from "../../shared/types.ts";
import { buildFromTemplate, configureEnvironment, prepareProject } from "../src/index.ts";

type Beat = { shot: string; sec: number; headline: string; sub?: string; bullets?: string[]; counter?: string; vo: string; look?: number };
export interface ZikrReel {
  id: string;
  template: "zikr-film" | "recite-world";
  beats: Beat[];
  cta: TemplateCta;
  /** How the voice tells this story (spec.voiceStyle). */
  voiceStyle: string;
}
/** The same line recited n times, one scene per count (the voice says it once per scene). */
const times = (n: number, sec: number, shot: string, headline: string, vo: string, extra: (i: number) => Partial<Beat> = () => ({})): Beat[] =>
  Array.from({ length: n }, (_, i) => ({ shot, sec, headline, vo, counter: `${i + 1} / ${n}`, ...extra(i) }));

/**
 * End card (owner, 25 Dec 2026): not "comment", but share and forward it as sadqa-e-jariya.
 * Benefit: al-Kafi vol 1, reward of the scholar and the learner, #4 (Imam al-Baqir: "whoever teaches a door of guidance has the like of the reward of the one who acts on it").
 */
const share = (text: string, says: string): TemplateCta => ({
  text,
  share: true,
  benefit: "جو عمل کرے گا، | ثواب *آپ کو بھی* ملے گا",
  reference: "الکافی، ج 1",
  voiceoverText: `${says} جو اس پر عمل کرے گا، ثواب آپ کو بھی ملے گا۔ یہی صدقۂ جاریہ ہے۔`,
});
const SALAWAT = "اللّٰهُمَّ صَلِّ عَلَىٰ مُحَمَّدٍ وَآلِ مُحَمَّدٍ";
const LA_HAWLA = "بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيمِ لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللّٰهِ الْعَلِيِّ الْعَظِيمِ";
const HAMD = "الْحَمْدُ لِلّٰهِ رَبِّ الْعَالَمِينَ كَثِيرًا عَلَىٰ كُلِّ حَالٍ";
const QARZ = "اللّٰهُمَّ أَغْنِنِي بِحَلَالِكَ عَنْ حَرَامِكَ، وَبِفَضْلِكَ عَمَّنْ سِوَاكَ";

export const ZIKR: ZikrReel[] = [
  {
    id: "waqt",
    voiceStyle: "soft and caring, like an elder brother gently reminding you; the opening question is quiet and thoughtful, the four steps are clear and steady with a short pause after each, the ending is warm and hopeful",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 3.2, headline: "پورا دن گزر گیا… اور *ذکر؟*", vo: "کیا آپ کا پورا دن اللہ کے ذکر کے بغیر گزر جاتا ہے؟" },
      { shot: "ayat", sec: 5, headline: "أَلَا بِذِكْرِ اللَّهِ | تَطْمَئِنُّ الْقُلُوبُ", sub: "سورۂ رعد 13:28", vo: "اللہ کے ذکر سے دلوں کو سکون ملتا ہے۔ بس چار وقت پکے کر لیں۔" },
      { shot: "fajr", sec: 7, headline: "فجر کے بعد", sub: "بسم اللہ… لا حول ولا قوۃ | الا باللہ العلی العظیم", bullets: ["7 بار", "الکافی، ج 2"], vo: "پہلا: فجر کے بعد، سات بار، بسم اللہ کے ساتھ لا حول ولا قوۃ الا باللہ العلی العظیم۔" },
      { shot: "namaz", sec: 7, headline: "ہر نماز کے بعد", sub: "تسبیحِ فاطمہؑ", bullets: ["34، 33، 33", "الکافی، ج 3"], vo: "دوسرا: ہر فرض نماز کے بعد، اپنی جگہ سے ہلنے سے پہلے، تسبیحِ فاطمہ۔ اللہ گناہ معاف کر دیتا ہے۔" },
      { shot: "din", sec: 6, headline: "دن بھر", sub: "درود", bullets: ["100 بار", "الکافی، ج 2"], vo: "تیسرا: دن بھر میں سو بار درود۔ اللہ اور فرشتے ہزار بار رحمت بھیجتے ہیں۔" },
      { shot: "raat", sec: 6, headline: "سونے سے پہلے", sub: "آیت الکرسی | سورۂ فلق | سورۂ ناس", bullets: ["", "الکافی، ج 2"], vo: "چوتھا: سونے سے پہلے آیت الکرسی، سورۂ فلق اور سورۂ ناس۔" },
      { shot: "app", sec: 2.8, headline: "Azkaar میں | یاد دہانی لگائیں", vo: "یاد رکھنا اب ایپ کا کام ہے۔" },
    ],
    cta: share("جو ذکر بھول جاتا ہے، | *اسے بھیجیں*", "جو ذکر کرنا بھول جاتا ہے، یہ اسے بھیجیں۔"),
  },
  {
    id: "sau",
    voiceStyle: "warm storyteller, sympathetic at first, then quietly amazed and happy as each reward is told, ending with a smile",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 4, headline: "جیب *خالی* ہے؟", vo: "جیب خالی ہے، اور نیکی کرنے کو دل چاہتا ہے؟" },
      { shot: "ameer", sec: 8, headline: "امیر آگے نکل گئے؟", vo: "کچھ غریب لوگ رسول اللہ صلی اللہ علیہ و آلہ وسلم کے پاس آئے: امیروں کے پاس حج اور صدقے کے پیسے ہیں، ہمارے پاس نہیں۔ آپ صلی اللہ علیہ و آلہ وسلم نے چار ذکر بتائے۔", look: 3 },
      { shot: "tag", sec: 6, headline: "اَللّٰهُ أَكْبَرُ", sub: "100 غلام آزاد کرنے | سے بہتر", bullets: ["100 بار"], vo: "سو بار اللہ اکبر: سو غلام آزاد کرنے سے بہتر۔" },
      { shot: "tag", sec: 6, headline: "سُبْحَانَ اللّٰهِ", sub: "100 اونٹ قربان کرنے | سے بہتر", bullets: ["100 بار"], vo: "سو بار سبحان اللہ: سو اونٹ قربانی کے لیے لے جانے سے بہتر۔" },
      { shot: "tag", sec: 6, headline: "اَلْحَمْدُ لِلّٰهِ", sub: "اللہ کی راہ میں | 100 گھوڑے دینے سے بہتر", bullets: ["100 بار"], vo: "سو بار الحمد للہ: اللہ کی راہ میں سو گھوڑے دینے سے بہتر۔" },
      { shot: "tag", sec: 6, headline: "لَا إِلٰهَ إِلَّا اللّٰهُ", sub: "اس دن سب سے | بہتر عمل", bullets: ["100 بار"], vo: "اور سو بار لا الہ الا اللہ: اس دن سب سے بہتر عمل، سوائے اس کے جو اس سے زیادہ پڑھے۔" },
      { shot: "fazl", sec: 5.4, headline: "یہ اللہ کا فضل ہے، | جسے چاہے دے", bullets: ["الکافی، ج 2"], vo: "پھر امیروں نے بھی یہی شروع کر دیا! آپ آج کون سا پڑھیں گے؟" },
    ],
    cta: share("جس کا دل نیکی کو چاہے، | *اسے بھیجیں*", "جس کا دل نیکی کو چاہتا ہے، یہ اسے بھیجیں۔"),
  },
  {
    id: "qarz",
    voiceStyle: "gentle and understanding, like a friend who knows the worry of debt; heavy and slow at first, then reassuring, ending with relief and hope",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 4, headline: "قرض *پہاڑ* لگتا ہے؟", vo: "قرض پہاڑ جیسا لگتا ہے؟" },
      { shot: "pahaar", sec: 10, headline: "یمن کا سب سے بڑا پہاڑ: *صبیر*", vo: "حضرت علی علیہ السلام نے رسول اللہ صلی اللہ علیہ و آلہ وسلم کو اپنے قرض کا بتایا۔ آپ صلی اللہ علیہ و آلہ وسلم نے ایک دعا سکھائی، اور فرمایا: قرض صبیر پہاڑ جتنا بھی ہو، اللہ ادا کر دے گا۔", look: 6.5 },
      ...times(3, 6.6, "dua", "اللّٰهُمَّ أَغْنِنِي بِحَلَالِكَ عَنْ حَرَامِكَ، | وَبِفَضْلِكَ عَمَّنْ سِوَاكَ", QARZ, (i) => ({ bullets: ["تعداد مقرر نہیں"], ...(i ? {} : { vo: `میرے ساتھ پڑھیں۔ ${QARZ}` }) })),
      { shot: "matlab", sec: 6, headline: "اے اللہ! حلال دے کر حرام سے بچا، | اور اپنے فضل سے | کسی کا محتاج نہ رکھ", sub: "امالی شیخ صدوق، مجلس 61", vo: "اے اللہ! حلال دے کر مجھے حرام سے بچا، اور اپنے فضل سے کسی کا محتاج نہ رکھ۔" },
    ],
    cta: share("جو قرض سے پریشان ہے، | *اسے بھیجیں*", "جو قرض سے پریشان ہے، یہ دعا اسے بھیجیں۔"),
  },
  {
    id: "qalam",
    voiceStyle: "hushed and full of wonder, like telling a beautiful secret at night, slow and reverent",
    template: "recite-world",
    beats: [
      { shot: "hook", sec: 4, headline: "آج رات صرف *ایک چیز* لکھی جا رہی ہے", vo: "آج جمعرات ہے۔ آج رات صرف ایک چیز لکھی جا رہی ہے۔" },
      { shot: "pens", sec: 8, headline: "*سونے* کے قلم، | چاندی کے کاغذ", vo: "امام جعفر صادق علیہ السلام فرماتے ہیں: جمعرات کی شام سے جمعے کے سورج ڈوبنے تک، فرشتے سونے کے قلم اور چاندی کے کاغذ لے کر اترتے ہیں، اور صرف درود لکھتے ہیں۔", look: 5 },
      ...times(10, 2.4, "count", SALAWAT, SALAWAT, (i) => ({ sub: "Allahumma salli ala Muhammadin wa Aal-e-Muhammad", ...(i ? {} : { bullets: ["میرے ساتھ پڑھیں"], vo: `میرے ساتھ پڑھیں۔ ${SALAWAT}` }) })),
      { shot: "payoff", sec: 6, headline: "10 درود | ← *100* رحمتیں", sub: "100 درود ← 1000", bullets: ["الکافی، ج 2 · الخصال، شیخ صدوق"], vo: "دس بار درود، تو اللہ اور فرشتے سو بار رحمت بھیجتے ہیں۔ سو بار، تو ہزار بار۔" },
    ],
    cta: share("آج رات | *گھر والوں کو بھیجیں*", "آج رات یہ اپنے گھر والوں کو بھیجیں۔"),
  },
  {
    id: "chaar",
    voiceStyle: "calm and reassuring, each worry asked softly and each answer given with certainty and comfort",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 6, headline: "4 *ڈر* · 4 جواب", vo: "امام جعفر صادق علیہ السلام فرماتے ہیں: مجھے حیرت ہے اس پر جو چار چیزوں سے پریشان ہو، اور ان چار آیتوں کی طرف نہ جائے۔" },
      { shot: "khat", sec: 9, headline: "حَسْبُنَا اللَّهُ | وَنِعْمَ الْوَكِيلُ", sub: "آل عمران 3:173", bullets: ["خوف"], vo: "کسی کا خوف ہے؟ حسبنا اللہ ونعم الوکیل۔ اگلی ہی آیت میں ہے: انہیں کوئی نقصان نہ پہنچا۔" },
      { shot: "khat", sec: 10, headline: "لَا إِلٰهَ إِلَّا أَنْتَ سُبْحَانَكَ | إِنِّي كُنْتُ مِنَ الظَّالِمِينَ", sub: "انبیاء 21:87", bullets: ["غم"], vo: "دل میں غم ہے؟ یہ حضرت یونس علیہ السلام کی دعا ہے۔ آگے ہے: ہم نے اس کی دعا سنی اور اسے غم سے نکالا۔" },
      { shot: "khat", sec: 9, headline: "وَأُفَوِّضُ أَمْرِي | إِلَى اللَّهِ", sub: "غافر 40:44", bullets: ["سازش"], vo: "کوئی آپ کے خلاف چال چل رہا ہے؟ اپنا معاملہ اللہ کے حوالے کریں۔ آگے ہے: اللہ نے اسے ان کی چالوں سے بچا لیا۔" },
      { shot: "khat", sec: 9, headline: "مَا شَاءَ اللَّهُ | لَا قُوَّةَ إِلَّا بِاللَّهِ", sub: "کہف 18:39", bullets: ["دنیا کی چاہت"], vo: "دنیا کی نعمت چاہیے؟ ما شاء اللہ لا قوۃ الا باللہ۔ آگے ہے: امید ہے میرا رب مجھے اس سے بہتر دے۔" },
      { shot: "sab", sec: 4.4, headline: "سکرین شاٹ لے لیں", sub: "الخصال، شیخ صدوق", vo: "آپ کا نمبر کون سا ہے؟" },
    ],
    cta: share("جو کسی بات سے پریشان ہے، | *اسے بھیجیں*", "جو کسی بات سے پریشان ہے، یہ اسے بھیجیں۔"),
  },
  {
    id: "sehat",
    voiceStyle: "peaceful and grateful, like a quiet morning, slow and sincere",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 4, headline: "آج صبح ان کا *شکر* کیا؟", vo: "آپ کے جسم کی ہر رگ چل رہی ہے۔ آج ان کا شکر کیا؟" },
      { shot: "ragein", sec: 9, headline: "انسان میں 360 رگیں", vo: "رسول اللہ صلی اللہ علیہ و آلہ وسلم نے فرمایا: انسان میں تین سو ساٹھ رگیں ہیں۔ اور آپ صلی اللہ علیہ و آلہ وسلم ہر صبح تین سو ساٹھ بار یہ پڑھتے، اور ہر شام بھی۔", look: 7 },
      ...times(10, 2.8, "zikr", "الْحَمْدُ لِلّٰهِ رَبِّ الْعَالَمِينَ | كَثِيرًا عَلَىٰ كُلِّ حَالٍ", HAMD, (i) => (i ? {} : { vo: `آج 10 سے شروع کریں، میرے ساتھ۔ ${HAMD}` })),
      { shot: "poora", sec: 4.4, headline: "ہر حال میں، | اللہ کا *بہت* شکر", sub: "الکافی، ج 2", vo: "ہر حال میں، اللہ کا بہت بہت شکر۔" },
      { shot: "app", sec: 2.6, headline: "باقی گنتی Azkaar میں", vo: "باقی گنتی اذکار ایپ میں۔" },
    ],
    cta: share("جن کی صحت عزیز ہے، | *انہیں بھیجیں*", "جن کی صحت آپ کو عزیز ہے، یہ انہیں بھیجیں۔"),
  },
  {
    id: "mizan",
    voiceStyle: "serious and quiet at first with a little suspense, then relieved and joyful when the scale tips",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 4, headline: "اگر نیکیاں *کم* پڑ گئیں؟", vo: "سوچیں، قیامت کا دن ہے، اور آپ کی نیکیاں کم پڑ رہی ہیں۔" },
      { shot: "amal", sec: 6, headline: "اعمال رکھے گئے… | پلڑا *ہلکا*", vo: "اعمال ترازو میں رکھے گئے، مگر پلڑا ہلکا رہ گیا۔" },
      { shot: "moti", sec: 7, headline: "پھر *درود* رکھا گیا", vo: "پھر اس کا درود لا کر رکھا گیا… اور پلڑا بھاری ہو گیا۔" },
      { shot: "hadis", sec: 7, headline: "مَا فِي الْمِيزَانِ شَيْءٌ أَثْقَلَ | مِنَ الصَّلَاةِ عَلَىٰ مُحَمَّدٍ وَآلِ مُحَمَّدٍ", sub: "الکافی، ج 2", vo: "ترازو میں محمد و آل محمد پر درود سے بھاری کوئی چیز نہیں۔" },
      ...times(3, 2.6, "teen", SALAWAT, SALAWAT, (i) => (i ? {} : { vo: `ابھی تین بار پڑھیں۔ ${SALAWAT}` })),
    ],
    cta: share("جس سے محبت ہے، | *اسے بھیجیں*", "جس سے آپ کو محبت ہے، یہ اسے بھیجیں۔"),
  },
  {
    id: "saat",
    voiceStyle: "light and inviting at first, then calm and focused, ending with gentle confidence",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 5, headline: "*40 سیکنڈ* میں کیا ہو سکتا ہے؟", vo: "چالیس سیکنڈ۔ ایک ریل، یا ستر بلاؤں سے حفاظت؟" },
      ...times(7, 5.2, "zikr", "بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيمِ | لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللّٰهِ الْعَلِيِّ الْعَظِيمِ", LA_HAWLA, (i) => (i ? {} : { vo: `میرے ساتھ پڑھیں۔ ${LA_HAWLA}` })),
      { shot: "hifazat", sec: 5, headline: "فجر اور مغرب کے بعد · *7 بار*", sub: "الکافی، ج 2", vo: "امام جعفر صادق علیہ السلام: فجر اور مغرب کے بعد سات بار پڑھیں، تو ستر قسم کی بلاؤں سے حفاظت۔" },
    ],
    cta: share("مغرب سے پہلے | *کسی ایک کو بھیجیں*", "مغرب سے پہلے یہ کسی ایک کو بھیجیں۔"),
  },
  {
    id: "tasbih",
    voiceStyle: "tender and deeply respectful, moved by the story, unhurried, ending with warmth and love",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 4, headline: "گھر کا کام *تھکا* دیتا ہے؟", vo: "گھر کا کام تھکا دیتا ہے؟ یہ آپ کے لیے ہے۔" },
      { shot: "kaam", sec: 4, headline: "", sub: "من لا یحضرہ الفقیہ، ج 1", vo: "حضرت فاطمہ سلام اللہ علیہا خود پانی بھرتیں،" },
      { shot: "kaam", sec: 2.4, headline: "", sub: "من لا یحضرہ الفقیہ، ج 1", vo: "جھاڑو دیتیں،" },
      { shot: "kaam", sec: 6, headline: "", sub: "من لا یحضرہ الفقیہ، ج 1", vo: "اور چکی پیستے پیستے ہاتھوں میں چھالے پڑ گئے۔ وہ اپنے بابا سے مددگار مانگنے گئیں۔" },
      { shot: "tohfa", sec: 7, headline: "مددگار سے *بہتر تحفہ*", vo: "رسول اللہ صلی اللہ علیہ و آلہ وسلم نے فرمایا: میں تمہیں اس سے بہتر چیز سکھاؤں؟ سوتے وقت یہ تسبیح پڑھو۔" },
      { shot: "akbar", sec: 6.8, headline: "اَللّٰهُ أَكْبَرُ", vo: "چونتیس بار اللہ اکبر۔ اَللّٰهُ أَكْبَرُ، اَللّٰهُ أَكْبَرُ، اَللّٰهُ أَكْبَرُ" },
      { shot: "hamd", sec: 6.8, headline: "اَلْحَمْدُ لِلّٰهِ", vo: "تینتیس بار الحمد للہ۔ اَلْحَمْدُ لِلّٰهِ، اَلْحَمْدُ لِلّٰهِ، اَلْحَمْدُ لِلّٰهِ" },
      { shot: "subhan", sec: 6.8, headline: "سُبْحَانَ اللّٰهِ", vo: "تینتیس بار سبحان اللہ۔ سُبْحَانَ اللّٰهِ، سُبْحَانَ اللّٰهِ، سُبْحَانَ اللّٰهِ" },
      { shot: "roshan", sec: 5, headline: "ہر نماز کے بعد بھی", sub: "الکافی، ج 3", vo: "یہی تسبیح ہر نماز کے بعد بھی پڑھیں۔" },
      { shot: "app", sec: 2.8, headline: "آج رات سونے سے پہلے", vo: "آج رات سونے سے پہلے۔" },
    ],
    cta: share("گھر میں سب سے زیادہ | کام کرنے والی *کو بھیجیں*", "گھر میں جو سب سے زیادہ کام کرتی ہیں، یہ انہیں بھیجیں۔"),
  },
  {
    id: "bagh",
    voiceStyle: "bright and gentle storyteller, curious and smiling, slightly emotional when the garden is given away",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 4, headline: "ایک جملہ = *40 درخت*", vo: "ایک جملہ، اور جنت میں چالیس درخت۔" },
      { shot: "sawal", sec: 10, headline: "اس سے *بہتر باغ* بتاؤں؟", vo: "ایک شخص باغ میں پودا لگا رہا تھا۔ رسول اللہ صلی اللہ علیہ و آلہ وسلم رکے اور فرمایا: ایسا باغ بتاؤں جس کی جڑ زیادہ مضبوط ہو، پھل زیادہ میٹھا ہو، اور جو ہمیشہ رہے؟" },
      { shot: "lafz", sec: 4.5, headline: "سُبْحَانَ اللّٰهِ", bullets: ["10"], vo: "صبح اور شام یہ پڑھو۔ میرے ساتھ۔ سُبْحَانَ اللّٰهِ" },
      { shot: "lafz", sec: 4.5, headline: "وَالْحَمْدُ لِلّٰهِ", bullets: ["20"], vo: "وَالْحَمْدُ لِلّٰهِ" },
      { shot: "lafz", sec: 4.5, headline: "وَلَا إِلٰهَ إِلَّا اللّٰهُ", bullets: ["30"], vo: "وَلَا إِلٰهَ إِلَّا اللّٰهُ" },
      { shot: "lafz", sec: 4.5, headline: "وَاللّٰهُ أَكْبَرُ", bullets: ["40"], vo: "وَاللّٰهُ أَكْبَرُ۔ ہر تسبیح پر دس درخت، ہر قسم کے پھل کے۔" },
      { shot: "sadqa", sec: 8, headline: "اس نے اپنا باغ | غریبوں کو دے دیا", vo: "یہ سن کر اس شخص نے اپنا باغ غریبوں کو دے دیا۔ اور قرآن کی آیتیں اتریں۔", look: 5 },
      { shot: "hara", sec: 5, headline: "آپ کا باغ آج | کتنا بڑا ہو گا؟", sub: "سورۂ لیل 92:5-7 · الکافی، ج 2", vo: "آپ کا باغ آج کتنا بڑا ہو گا؟" },
    ],
    cta: share("جسے یہ ذکر نہیں پتا، | *اسے بھیجیں*", "جسے یہ ذکر نہیں پتا، یہ اسے بھیجیں۔"),
  },
  {
    // Sahifa Sajjadiya, dua 20 (Makarim al-Akhlaq), opening lines; script approved 25 Dec 2026, for 13 Jan (near the birth of Imam Zayn al-Abidin)
    id: "makarim",
    voiceStyle: "warm and curious at first, like a friend asking about your list, then reverent and calm for the dua, ending with quiet hope",
    template: "zikr-film",
    beats: [
      { shot: "hook", sec: 5.5, headline: "آپ کی دعاؤں کی | *لسٹ* میں کیا ہے؟", bullets: ["نوکری", "گھر", "صحت"], vo: "آپ کی دعاؤں کی لسٹ میں کیا ہے؟ نوکری، گھر، صحت؟" },
      { shot: "imam", sec: 9, headline: "دعائے مکارم الاخلاق", sub: "صحیفۂ سجادیہ، دعا 20", vo: "امام زین العابدین علیہ السلام نے دعائے مکارم الاخلاق ان چار چیزوں سے شروع کی۔ میرے ساتھ پڑھیں۔" },
      { shot: "salam", sec: 5, headline: "اَللّٰهُمَّ صَلِّ عَلَىٰ مُحَمَّدٍ وَآلِهِ", vo: "اَللّٰهُمَّ صَلِّ عَلَىٰ مُحَمَّدٍ وَآلِهِ" },
      { shot: "likho", sec: 6.5, headline: "وَبَلِّغْ بِإِيمَانِي أَكْمَلَ الْإِيمَانِ", sub: "سب سے کامل ایمان", vo: "وَبَلِّغْ بِإِيمَانِي أَكْمَلَ الْإِيمَانِ۔ سب سے کامل ایمان۔" },
      { shot: "likho", sec: 6.5, headline: "وَاجْعَلْ يَقِينِي أَفْضَلَ الْيَقِينِ", sub: "سب سے بہتر یقین", vo: "وَاجْعَلْ يَقِينِي أَفْضَلَ الْيَقِينِ۔ سب سے بہتر یقین۔" },
      { shot: "likho", sec: 6.5, headline: "وَانْتَهِ بِنِيَّتِي إِلَىٰ أَحْسَنِ النِّيَّاتِ", sub: "سب سے اچھی نیت", vo: "وَانْتَهِ بِنِيَّتِي إِلَىٰ أَحْسَنِ النِّيَّاتِ۔ سب سے اچھی نیت۔" },
      { shot: "likho", sec: 6.5, headline: "وَبِعَمَلِي إِلَىٰ أَحْسَنِ الْأَعْمَالِ", sub: "سب سے اچھا عمل", vo: "وَبِعَمَلِي إِلَىٰ أَحْسَنِ الْأَعْمَالِ۔ سب سے اچھا عمل۔" },
      { shot: "list", sec: 4.5, headline: "", bullets: ["کامل ایمان", "بہتر یقین", "اچھی نیت", "اچھا عمل"], vo: "آج اپنی لسٹ میں یہ چار بھی لکھ لیں۔" },
    ],
    cta: share("جس کے لیے آپ دعا کرتے ہیں، | *اسے بھیجیں*", "جس کے لیے آپ دعا کرتے ہیں، یہ اسے بھیجیں۔"),
  },
];

export function zikrScenes(r: ZikrReel): Scene[] {
  return r.beats.map((b, i) => ({
    id: `s${i + 1}`,
    durationSec: b.sec,
    headline: b.headline,
    ...(b.sub ? { subtext: b.sub } : {}),
    ...(b.bullets ? { bullets: b.bullets } : {}),
    ...(b.counter ? { counter: b.counter } : {}),
    panel: { kind: "page", title: r.template === "zikr-film" ? `${r.id}:${b.shot}` : r.id } as Scene["panel"],
    voiceoverText: b.vo,
  }));
}

const BRAND = {
  name: "Azkaar",
  handle: "@azkaar.org",
  colors: { primary: "#1F7A5C", secondary: "#B8902F", accent: "#1F7A5C", background: "#FFF9EE", text: "#1E2A2F" },
  ...(process.env.ARABIC_FONT_URL ? { scriptFonts: { arabic: process.env.ARABIC_FONT_URL } } : {}),
  ...(process.env.LOGO_URL ? { logoUrl: process.env.LOGO_URL } : {}),
};

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve("hyperframes/package.json")), "bin", "hyperframes.mjs");
  configureEnvironment();
  const only = process.argv[2];
  for (const r of ZIKR) {
    if (only && r.id !== only) continue;
    const scenes = zikrScenes(r);
    const spec = buildFromTemplate(r.template, { brand: BRAND, scenes, cta: r.cta });
    const dir = join(ROOT, "out", "zikr", r.id);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    await prepareProject(spec, dir);
    // one frame late in every scene, plus the end card
    const at: number[] = [];
    let acc = 0;
    r.beats.forEach((b) => {
      at.push(+(acc + (b.look ?? Math.max(0.5, b.sec - 0.45))).toFixed(2));
      acc += b.sec;
    });
    at.push(+(spec.durationSec - 0.6).toFixed(2));
    const res = spawnSync(process.execPath, [cli, "snapshot", dir, "--at", at.join(","), "--no-end", "-o", join(dir, "shots")], { encoding: "utf8", env: process.env });
    console.log(`${r.id}: ${spec.durationSec.toFixed(1)} s, snapshot exit=${res.status} at ${at.join(",")}`);
    if (res.status !== 0) console.log((res.stdout || "") + (res.stderr || ""));
  }
}
