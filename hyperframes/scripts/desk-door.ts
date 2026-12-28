// Two sample reels of the "etheron" look (scripts approved 28 Dec 2026): Saqqa "Yeh clip boring kyun hai?" on the laptop
// (desk-editor) and Azkaar "Darwaze se pehle" (doorway).
// Frame check (no MP4): npx tsx scripts/desk-door.ts saqqa|azkaar [t1,t2,...]  ->  out/<id>/shots
// MEDIA_DIR = a folder holding local copies of the files named below, used instead of the links.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrandStyleRef, Scene, TemplateCta } from "../../shared/types.ts";
import { buildFromTemplate, configureEnvironment, prepareProject } from "../src/index.ts";

const FILES = "https://studio.douzetech.com/files/uploads";
const TAILOR = `${FILES}/q8a7qlRi9G/HAW_uS5ysE.mp4`, SCISSORS = `${FILES}/q8a7qlRi9G/DVq3sFrBE9.mp4`, CLOTH = `${FILES}/q8a7qlRi9G/LVVeWrWjJS.jpg`, CUTOUT = `${FILES}/q8a7qlRi9G/IoE6S2Kh-f.webm`;
const DOOR = `${FILES}/DYXh0jWCzZ/oEBOWucSoA.jpg`, MORNING = `${FILES}/DYXh0jWCzZ/TigsJYrQaP.jpg`;
const thing = (n: string) => `${FILES}/DYXh0jWCzZ/${n}.png`;
const sfx = (n: string) => `${FILES}/q8a7qlRi9G/${n}.mp3`;
const vid = (src: string) => ({ kind: "video", src }) as Scene["media"];
const P = (title: string, extra: Partial<NonNullable<Scene["panel"]>> = {}) => ({ kind: "page", title, ...extra }) as Scene["panel"];

export const SAQQA: Scene[] = [
  { id: "s1", durationSec: 3, headline: "*Boring?*", media: vid(TAILOR), panel: P("desk:hook", { items: ["isay theek karo"] }),
    captionText: "Yeh clip boring hai. Masla clip ka nahi, *editing* ka hai.", voiceoverText: "یہ clip boring ہے۔ مسئلہ clip کا نہیں، editing کا ہے۔" },
  { id: "s2", durationSec: 6, headline: "1. *Harkat* par cut", media: vid(TAILOR), panel: P("desk:cut", { items: [SCISSORS] }), bullets: ["haath ruka hua", "haath hil raha"],
    captionText: "Pehli cheez: cut tab lagao jab *haath hil raha* ho. Jhatka mehsoos nahi hoga.", voiceoverText: "پہلی چیز: cut تب لگاؤ جب ہاتھ ہل رہا ہو۔ جھٹکا محسوس نہیں ہوگا۔" },
  { id: "s3", durationSec: 7, headline: "2. Text *peeche*", media: vid(TAILOR), panel: P("desk:behind", { items: [CUTOUT], mark: "DARZI" }),
    captionText: "Doosri: clip ki *copy* banao, upar wali ka background hatao, aur text dono ke *beech mein* rakh do.", voiceoverText: "دوسری: clip کی copy بناؤ، اوپر والی کا background ہٹاؤ، اور text دونوں کے بیچ میں رکھ دو۔" },
  { id: "s4", durationSec: 5, headline: "3. Awaaz *wahi* jo dikhe", media: vid(SCISSORS), panel: P("desk:sound", { items: [`Whoosh|${sfx("VaE_rfLFFs")}`, `Boom|${sfx("BCvhyIMkbE")}`, `Ding|${sfx("XAjTWseUBt")}`, `Riser|${sfx("3t6Q-uzebv")}`], mark: `Kainchi|${sfx("POEbml-0lv")}#t=2.65` }),
    captionText: "Teesri: awaaz sirf us cheez ki do jo *screen par* hil rahi hai.", voiceoverText: "تیسری: آواز صرف اُس چیز کی دو جو screen پر ہل رہی ہے۔" },
  { id: "s5", durationSec: 4, headline: "Wohi *clip*", media: vid(TAILOR), panel: P("desk:compare", { items: [CUTOUT, CLOTH], mark: "DARZI" }), bullets: ["Pehle", "Baad"],
    captionText: "Wohi clip. Sirf *teen tabdeeliyan.*", voiceoverText: "وہی clip۔ صرف تین تبدیلیاں۔" },
];
const SAQQA_CTA: TemplateCta = { text: "Us dost ko *bhejo*|jo reels banata hai", share: true, voiceoverText: "اُس دوست کو بھیجو جو reels بناتا ہے۔" };

/** Words spread evenly over the scene, standing in for the voice until it is recorded. */
const say = (t: string, dur: number) => { const w = t.split(/\s+/); return w.map((x, i) => ({ text: x, at: 0.2 + (i * (dur - 0.7)) / w.length })); };
const az = (id: string, durationSec: number, headline: string, voiceoverText: string, extra: Partial<Scene>): Scene => ({ id, durationSec, headline, voiceoverText, spoken: say(voiceoverText, durationSec), ...extra });
export const AZKAAR: Scene[] = [
  az("a1", 4, "چابی، فون… *اور یہ؟*", "گھر سے نکلتے وقت چابی یاد رہتی ہے، فون یاد رہتا ہے۔ اور یہ؟", { panel: P("door:leave", { items: [`چابی|${thing("keys")}`, `فون|${thing("phone")}`, `بٹوہ|${thing("wallet")}`] }) }),
  az("a2", 6, "امام زین العابدینؑ کا دروازہ", "ابو حمزہ ثمالی نے امام زین العابدین علیہ السلام کو گھر سے نکلتے دیکھا۔ آپ نے تین جملے پڑھے۔", { media: { kind: "image", src: DOOR } as Scene["media"], panel: P("door:closed", { items: [MORNING] }) }),
  az("a3", 5, "بِسْمِ اللّٰهِ", "بسم اللہ۔ فرشتے کہتے ہیں: تمہارے لیے یہی کافی ہے۔", { panel: P("door:light") }),
  az("a4", 5, "آمَنْتُ بِاللّٰهِ", "آمنت باللہ۔ فرشتے کہتے ہیں: تمہیں ہدایت مل گئی۔", { panel: P("door:path") }),
  az("a5", 5, "تَوَكَّلْتُ عَلَى اللّٰهِ", "توکلت علی اللہ۔ فرشتے کہتے ہیں: تم محفوظ ہو گئے۔", { panel: P("door:open") }),
  az("a6", 3, "الکافی، ج 2", "اور شیطان راستے سے ہٹ جاتا ہے۔", { panel: P("door:shadow"), bullets: ["الکافی، ج 2"] }),
];
const AZKAAR_CTA: TemplateCta = { text: "جو روز گھر سے نکلتا ہے،|اسے بھیجیں", share: true, benefit: "جو عمل کرے گا،|ثواب *آپ کو بھی* ملے گا", reference: "الکافی، ج 1", voiceoverText: "جو روز گھر سے نکلتا ہے، اسے بھیجیں۔ یہی صدقۂ جاریہ ہے۔" };

const REELS: Record<string, { template: string; scenes: Scene[]; cta: TemplateCta; brand: BrandStyleRef }> = {
  saqqa: { template: "desk-editor", scenes: SAQQA, cta: SAQQA_CTA, brand: { name: "Saqqa Academy", handle: "@saqqa.academy", logoUrl: "https://saqqaacademy.com/icon.svg", colors: { primary: "#1565C0", secondary: "#0B1F4D", accent: "#22C3D6", background: "#071433", text: "#FFFFFF" } } as BrandStyleRef },
  azkaar: { template: "doorway", scenes: AZKAAR, cta: AZKAAR_CTA, brand: { name: "azkaar.org", logoUrl: "https://www.azkaar.org/apple-icon.png", scriptFonts: { arabic: `${FILES}/DYXh0jWCzZ/fonts/_b5wDgCqsp.ttf` }, colors: { primary: "#7C2418", secondary: "#AD7F3C", accent: "#4F6B3A", background: "#FFFBF2", text: "#2B1D15" } } as BrandStyleRef },
};

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const id = process.argv[2] ?? "saqqa";
  const { template, scenes, cta, brand } = REELS[id];
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const cli = join(dirname(createRequire(import.meta.url).resolve("hyperframes/package.json")), "bin", "hyperframes.mjs");
  configureEnvironment();
  const spec = buildFromTemplate(template, { brand, scenes, cta });
  const local = process.env.MEDIA_DIR;
  if (local) for (const a of spec.assets ?? []) { const f = join(local, basename(a.src)); if (existsSync(f)) a.src = f; }
  const dir = join(ROOT, "out", id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  await prepareProject(spec, dir);
  const times = process.argv[3] ?? Array.from({ length: Math.floor(spec.durationSec) }, (_, i) => i + 0.5).join(",");
  const res = spawnSync(process.execPath, [cli, "snapshot", dir, "--at", times, "--no-end", "-o", join(dir, "shots")], { encoding: "utf8", env: process.env });
  console.log(`${id}: ${spec.durationSec} s, snapshot exit=${res.status}`);
  if (res.status !== 0) console.log((res.stdout || "") + (res.stderr || ""));
}
