// "Mere saath parho" series: 10 Azkaar dhikr reels in the recite-world template, each with its own drawn world.
// Frame check (no MP4): npx tsx scripts/recite-series.ts [id]  ->  out/recite/<id>/shots (PNGs)
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Scene } from "../../shared/types.ts";
import { buildFromTemplate, configureEnvironment, prepareProject } from "../src/index.ts";

export interface ReciteReel {
  id: string;
  world: string;
  dhikr: string;
  translit: string;
  count: number;
  countSec: number;
  hook: { headline: string; subtext: string; sec?: number };
  nudges: Record<number, string>;
  payoff: { headline: string; subtext: string; ref: string; sec?: number };
  cta: { text: string; keyword: string };
}

const N_DEFAULT = (n: number): Record<number, string> => ({ 1: "میرے ساتھ پڑھیں", [n - 2]: "بس 2 باقی", [n]: `ماشاءاللہ! ${n}/${n}` });

export const RECITE: ReciteReel[] = [
  {
    id: "salawat-lamps",
    world: "lamps",
    dhikr: "اللّٰهُمَّ صَلِّ عَلَىٰ مُحَمَّدٍ وَآلِ مُحَمَّدٍ",
    translit: "Allahumma salli ala Muhammadin wa Aal-e-Muhammad",
    count: 10,
    countSec: 2.2,
    hook: { headline: "دل میں *اندھیرا* سا ہے؟", subtext: "10 دفعہ میرے ساتھ درود پڑھیں… اور اس گلی کو دیکھیں", sec: 3.4 },
    nudges: { 5: "ہر درود پر ایک چراغ جل رہا ہے" },
    payoff: { headline: "جو 10 دفعہ درود بھیجے… اللہ اور فرشتے اس پر *100* رحمتیں بھیجتے ہیں", subtext: "آج جمعہ ہے، درود زیادہ پڑھیں", ref: "الکافی 2:493", sec: 6 },
    cta: { text: "روز 10 دفعہ۔ دعا DM میں", keyword: "SALAWAT" },
  },
  {
    id: "kalima-qila",
    world: "fortress",
    dhikr: "لَا إِلٰهَ إِلَّا اللّٰهُ",
    translit: "La ilaha illallah",
    count: 10,
    countSec: 1.7,
    hook: { headline: "*ڈر* لگتا ہے؟", subtext: "10 دفعہ میرے ساتھ پڑھیں… اور اس گھر کو دیکھیں" },
    nudges: { 5: "ہر کلمے پر قلعے کی ایک دیوار" },
    payoff: { headline: "كَلِمَةُ لَا إِلٰهَ إِلَّا اللّٰهُ حِصْنِي | فَمَنْ دَخَلَ حِصْنِي أَمِنَ مِنْ عَذَابِي", subtext: "اللہ فرماتا ہے: لا الہ الا اللہ میرا قلعہ ہے، جو اس میں آ گیا وہ میرے عذاب سے بچ گیا", ref: "امام رضاؑ، حدیث سلسلۃ الذہب · عیون اخبار الرضا 2:135" },
    cta: { text: "روز 10 دفعہ۔ پوری حدیث DM میں", keyword: "QILA" },
  },
  {
    id: "yunus-deep",
    world: "deep",
    dhikr: "لَا إِلٰهَ إِلَّا أَنْتَ سُبْحَانَكَ إِنِّي كُنْتُ مِنَ الظَّالِمِينَ",
    translit: "La ilaha illa anta subhanaka inni kuntu minaz-zalimeen",
    count: 10,
    countSec: 3,
    hook: { headline: "کسی *مشکل* میں پھنسے ہیں؟", subtext: "حضرت یونسؑ تین اندھیروں میں تھے… 10 دفعہ میرے ساتھ پڑھیں", sec: 3.4 },
    nudges: { 5: "ہر دفعہ ایک اندھیرا کم" },
    payoff: { headline: "فَاسْتَجَبْنَا لَهُ وَنَجَّيْنَاهُ مِنَ الْغَمِّ | وَكَذٰلِكَ نُنْجِي الْمُؤْمِنِينَ", subtext: "ہم نے اس کی دعا سنی اور اسے غم سے نکالا… اور ہم مومنوں کو اسی طرح نکالتے ہیں", ref: "سورۂ انبیاء 21:87-88 · الخصال، امام صادقؑ", sec: 6 },
    cta: { text: "مشکل میں یہ پڑھیں۔ دعا DM میں", keyword: "YUNUS" },
  },
  {
    id: "tasbih-shore",
    world: "shore",
    dhikr: "سُبْحَانَ اللّٰهِ وَبِحَمْدِهِ",
    translit: "SubhanAllahi wa bihamdihi",
    count: 10,
    countSec: 1.7,
    hook: { headline: "گناہ بہت *زیادہ* ہیں؟", subtext: "10 دفعہ میرے ساتھ پڑھیں… اور یہ ساحل دیکھیں" },
    nudges: { 5: "ہر لہر ایک داغ لے جا رہی ہے" },
    payoff: { headline: "فَسَبِّحْ بِحَمْدِ رَبِّكَ وَاسْتَغْفِرْهُ | إِنَّهُ كَانَ تَوَّابًا", subtext: "اپنے رب کی حمد کے ساتھ تسبیح کرو اور اس سے معافی مانگو، بے شک وہ توبہ قبول کرنے والا ہے", ref: "سورۂ نصر 110:3" },
    cta: { text: "روز 10 دفعہ۔ آیت DM میں", keyword: "SAAF" },
  },
  {
    id: "lahawla-door",
    world: "door",
    dhikr: "لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللّٰهِ",
    translit: "La hawla wa la quwwata illa billah",
    count: 10,
    countSec: 2,
    hook: { headline: "خود کو *کمزور* محسوس کر رہے ہیں؟", subtext: "10 دفعہ میرے ساتھ پڑھیں… اور یہ دروازہ دیکھیں" },
    nudges: { 5: "ہر دفعہ چابی کا ایک ٹکڑا" },
    payoff: { headline: "وَلَوْلَا إِذْ دَخَلْتَ جَنَّتَكَ قُلْتَ | مَا شَاءَ اللّٰهُ لَا قُوَّةَ إِلَّا بِاللّٰهِ", subtext: "جب تم اپنے باغ میں گئے تو کیوں نہ کہا: جو اللہ چاہے، اللہ کے سوا کوئی طاقت نہیں", ref: "سورۂ کہف 18:39" },
    cta: { text: "روز 10 دفعہ۔ آیت DM میں", keyword: "KHAZANA" },
  },
  {
    id: "shukr-jar",
    world: "jar",
    dhikr: "اَلْحَمْدُ لِلّٰهِ",
    translit: "Alhamdulillah",
    count: 10,
    countSec: 1.5,
    hook: { headline: "جو ہے، وہ *کم* لگتا ہے؟", subtext: "10 دفعہ میرے ساتھ شکر کریں… اور یہ برتن دیکھیں" },
    nudges: { 5: "ہر شکر پر کچھ اور مل رہا ہے" },
    payoff: { headline: "لَئِنْ شَكَرْتُمْ لَأَزِيدَنَّكُمْ", subtext: "اگر تم شکر کرو گے تو میں تمہیں اور زیادہ دوں گا", ref: "سورۂ ابراہیم 14:7" },
    cta: { text: "آج 3 نعمتیں گنیں۔ کمنٹ کریں", keyword: "SHUKR" },
  },
  {
    id: "sadr-kite",
    world: "kite",
    dhikr: "رَبِّ اشْرَحْ لِي صَدْرِي",
    translit: "Rabbish-rahli sadri",
    count: 10,
    countSec: 1.8,
    hook: { headline: "دل *گھبرا* رہا ہے؟", subtext: "امتحان، انٹرویو یا کوئی مشکل بات؟ 10 دفعہ میرے ساتھ پڑھیں" },
    nudges: { 5: "ہر دفعہ ایک گرہ کھل رہی ہے" },
    payoff: { headline: "رَبِّ اشْرَحْ لِي صَدْرِي | وَيَسِّرْ لِي أَمْرِي | وَاحْلُلْ عُقْدَةً مِنْ لِسَانِي | يَفْقَهُوا قَوْلِي", subtext: "اے رب! میرا سینہ کھول دے، میرا کام آسان کر دے، میری زبان کی گرہ کھول دے، تاکہ لوگ میری بات سمجھیں", ref: "سورۂ طٰہٰ 20:25-28 · حضرت موسیٰؑ کی دعا", sec: 6.5 },
    cta: { text: "بات سے پہلے یہ پڑھیں۔ پوری دعا DM میں", keyword: "SADR" },
  },
  {
    id: "ilm-desk",
    world: "desk",
    dhikr: "رَبِّ زِدْنِي عِلْمًا",
    translit: "Rabbi zidni ilma",
    count: 10,
    countSec: 1.6,
    hook: { headline: "پڑھا ہوا *یاد* نہیں رہتا؟", subtext: "10 دفعہ میرے ساتھ پڑھیں… اور یہ آسمان دیکھیں" },
    nudges: { 5: "ہر دفعہ ایک ستارہ" },
    payoff: { headline: "وَقُلْ رَبِّ زِدْنِي عِلْمًا", subtext: "اور کہو: اے میرے رب! میرا علم بڑھا دے", ref: "سورۂ طٰہٰ 20:114" },
    cta: { text: "پڑھائی سے پہلے روز۔ دعا DM میں", keyword: "ILM" },
  },
  {
    id: "walidain-trees",
    world: "trees",
    dhikr: "رَبِّ ارْحَمْهُمَا كَمَا رَبَّيَانِي صَغِيرًا",
    translit: "Rabbirhamhuma kama rabbayani sagheera",
    count: 10,
    countSec: 2.3,
    hook: { headline: "امی ابو *بوڑھے* ہو رہے ہیں؟", subtext: "انہوں نے ہمیں پالا… 10 دفعہ ان کے لیے میرے ساتھ پڑھیں", sec: 3.2 },
    nudges: { 5: "اب ہماری باری ہے" },
    payoff: { headline: "وَقُلْ رَبِّ ارْحَمْهُمَا كَمَا رَبَّيَانِي صَغِيرًا", subtext: "اور کہو: اے رب! ان دونوں پر رحم فرما، جیسے انہوں نے مجھے بچپن میں پالا", ref: "سورۂ بنی اسرائیل 17:24", sec: 5.5 },
    cta: { text: "امی ابو کو بھیجیں۔ دعا DM میں", keyword: "WALIDAIN" },
  },
  {
    id: "hasana-two",
    world: "two",
    dhikr: "رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الْآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ",
    translit: "Rabbana atina fid-dunya hasanah, wa fil-akhirati hasanah, wa qina adhaban-nar",
    count: 10,
    countSec: 3.2,
    hook: { headline: "دنیا بھی *اچھی*، آخرت بھی؟", subtext: "ایک دعا میں دونوں… 10 دفعہ میرے ساتھ پڑھیں", sec: 3.2 },
    nudges: { 5: "ایک طرف دنیا، ایک طرف آخرت" },
    payoff: { headline: "رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً | وَفِي الْآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ", subtext: "اے رب! ہمیں دنیا میں بھی بھلائی دے، آخرت میں بھی، اور آگ کے عذاب سے بچا", ref: "سورۂ بقرہ 2:201", sec: 5.5 },
    cta: { text: "ہر نماز کے بعد۔ دعا DM میں", keyword: "HASANA" },
  },
];

export function reciteScenes(r: ReciteReel): Scene[] {
  const nudges = { ...N_DEFAULT(r.count), ...r.nudges };
  return [
    { id: "hook", durationSec: r.hook.sec ?? 3.6, headline: r.hook.headline, subtext: r.hook.subtext, panel: { kind: "page", title: r.world } },
    ...Array.from({ length: r.count }, (_, i) => ({
      id: `c${i + 1}`,
      durationSec: r.countSec,
      headline: r.dhikr,
      subtext: r.translit,
      counter: `${i + 1} / ${r.count}`,
      sfx: [{ kind: i === r.count - 1 ? ("chime" as const) : ("drip" as const), at: 0.08 }],
      ...(nudges[i + 1] ? { bullets: [nudges[i + 1]] } : {}),
    })),
    { id: "payoff", durationSec: r.payoff.sec ?? 6.5, headline: r.payoff.headline, subtext: r.payoff.subtext, bullets: [r.payoff.ref] },
  ];
}

const BRAND = {
  name: "Azkaar",
  handle: "@azkaar.org",
  colors: { primary: "#1F7A5C", secondary: "#B8902F", accent: "#1F7A5C", background: "#FFF9EE", text: "#1E2A2F" },
};

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve("hyperframes/package.json")), "bin", "hyperframes.mjs");
  configureEnvironment();
  const only = process.argv[2];
  for (const r of RECITE) {
    if (only && !r.id.startsWith(only)) continue;
    const scenes = reciteScenes(r);
    const spec = buildFromTemplate("recite-world", { brand: BRAND, scenes, cta: r.cta });
    const dir = join(ROOT, "out", "recite", r.id);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    await prepareProject(spec, dir);
    // hook, count 1, ~30%, ~60%, ~90%, last count (+1.4 s for its payoff animation), payoff, CTA
    const starts: number[] = [];
    let acc = 0;
    for (const s of scenes) {
      starts.push(acc);
      acc += s.durationSec;
    }
    const c = (i: number) => starts[1 + i];
    const pick = [1.8, c(0) + 1.0, c(Math.round(r.count * 0.3)) + 1.0, c(Math.round(r.count * 0.6)) + 1.0, c(r.count - 2) + 1.0, c(r.count - 1) + Math.min(1.9, r.countSec - 0.1), starts[r.count + 1] + 2.4, spec.durationSec - 0.8];
    const times = pick.map((x) => +x.toFixed(2));
    const res = spawnSync(process.execPath, [cli, "snapshot", dir, "--at", times.join(","), "--no-end", "-o", join(dir, "shots")], { encoding: "utf8", env: process.env });
    console.log(`${r.id}: ${spec.durationSec.toFixed(1)} s, snapshot exit=${res.status} at ${times.join(",")}`);
    if (res.status !== 0) console.log((res.stdout || "") + (res.stderr || ""));
  }
}
