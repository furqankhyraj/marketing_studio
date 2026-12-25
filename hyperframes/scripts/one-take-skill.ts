// Saqqa: "Claude Skill kya hota hai?" as a one-take documentary (script approved 25 Dec 2026).
// Frame check (no MP4): npx tsx scripts/one-take-skill.ts [t1,t2,...]  ->  out/one-take/shots
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Scene, TemplateCta } from "../../shared/types.ts";
import { buildFromTemplate, configureEnvironment, prepareProject } from "../src/index.ts";

const P = (shot: string, extra: Partial<NonNullable<Scene["panel"]>> = {}) => ({ kind: "page", title: `one-take:${shot}`, ...extra }) as Scene["panel"];
export const SCENES: Scene[] = [
  { id: "s1", durationSec: 5, headline: "1 lafz se poori *documentary*", panel: P("hook", { items: ["Mohenjo-daro"] }),
    captionText: "Claude ko sirf *ek lafz* diya: Mohenjo-daro. Aur poori documentary ka script *tayyar.*",
    voiceoverText: "Claude کو صرف ایک لفظ دیا: موہنجو دڑو۔ اور پوری documentary کا script تیار۔" },
  { id: "s2", durationSec: 6, headline: "Claude *Skill* = ek folder", panel: P("folder", { label: "SKILL.md" }),
    captionText: "Raaz hai Claude *Skill.* Yani ek folder, jis mein aap apna tareeqa *ek hi dafa* likh dete ho.",
    voiceoverText: "راز ہے Claude Skill۔ یعنی ایک folder، جس میں آپ اپنا طریقہ ایک ہی دفعہ لکھ دیتے ہو۔" },
  { id: "s3", durationSec: 6, headline: "Skill ke baghair", panel: P("repeat", { items: ["Documentary script likho. Hook pehli line mein ho. 5 scenes hon, har scene ka voice-over aur visual alag. Zabaan asaan ho. Facts check karo, sources bhi do."] }),
    captionText: "Warna har video par *wohi lamba prompt:* hook aisa ho, scene aise hon, facts check karo.",
    voiceoverText: "ورنہ ہر video پر وہی لمبا prompt: hook ایسا ہو، scene ایسے ہوں، facts check کرو۔" },
  { id: "s4", durationSec: 8, headline: "Pehle naam, phir *poori file*",
    panel: P("shelf", { items: ["cv-banao", "excel-report", "brand-rules", "email-jawab", "documentary-script", "logo-check", "lesson-plan", "invoice", "caption-likho"], mark: "documentary-script" }),
    bullets: ["Chhupa hua shehar", "1922 ki khudai", "Seedhi galiyan", "Paani ka nizaam", "Do tihai abhi baaqi"],
    captionText: "Claude pehle har Skill ka sirf *naam aur ek line* parhta hai. Kaam match hua, to *poori file* khol leta hai.",
    voiceoverText: "Claude پہلے ہر Skill کا صرف نام اور ایک line پڑھتا ہے۔ کام match ہوا، تو پوری file کھول لیتا ہے۔" },
  { id: "s5", durationSec: 11, headline: "Mohenjo-daro", panel: P("doc", { label: "Sindh, Pakistan", from: 2026, to: -2500 }), bullets: ["Seedhi galiyan", "Nikasi ka poora nizaam"],
    captionText: "Phir script banti hai. Sindh, Pakistan. *Saarhe chaar hazaar saal* purana shehar. *Seedhi galiyan,* aur nikasi ka *poora nizaam.*",
    voiceoverText: "پھر script بنتی ہے۔ سندھ، پاکستان۔ ساڑھے چار ہزار سال پرانا شہر۔ سیدھی گلیاں، اور نکاسی کا پورا نظام۔" },
  { id: "s6", durationSec: 6, headline: "Khud *banao*", panel: P("make", { items: ["Mere saath documentary script ki Skill banao"] }),
    bullets: ["*Hook:* pehli line mein", "*Scenes:* 5, awaaz + visual", "*Sources:* har fact ka link"], subtext: "Settings > Capabilities mein Code execution on ho",
    captionText: "Khud banani hai? Claude se kaho: mere saath *documentary script ki Skill* banao.",
    voiceoverText: "خود بنانی ہے؟ Claude سے کہو: میرے ساتھ documentary script کی Skill بناؤ۔" },
];
export const CTA: TemplateCta = { text: "Us dost ko bhejo | jo har baar | *wohi prompt* likhta hai", share: true, voiceoverText: "یہ اس دوست کو بھیجو جو ہر بار وہی prompt دوبارہ لکھتا ہے۔" };

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve("hyperframes/package.json")), "bin", "hyperframes.mjs");
  configureEnvironment();
  const brand = { name: "Saqqa Academy", handle: "@saqqa.academy", colors: { primary: "#C4602F", secondary: "#35B8AE", accent: "#FFC24B", background: "#2B1A13", text: "#FFF4DF" }, ...(process.env.LOGO_URL ? { logoUrl: process.env.LOGO_URL } : {}) };
  const spec = buildFromTemplate("one-take", { brand, scenes: SCENES, cta: CTA });
  const dir = join(ROOT, "out", "one-take");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  await prepareProject(spec, dir);
  writeFileSync(join(dir, "scenes.json"), JSON.stringify({ templateId: "one-take", scenes: SCENES, cta: CTA }, null, 1));
  const times = process.argv[2] ?? Array.from({ length: Math.floor(spec.durationSec) }, (_, i) => i + 0.5).join(",");
  const res = spawnSync(process.execPath, [cli, "snapshot", dir, "--at", times, "--no-end", "-o", join(dir, "shots")], { encoding: "utf8", env: process.env });
  console.log(`${spec.durationSec} s, snapshot exit=${res.status}`);
  if (res.status !== 0) console.log((res.stdout || "") + (res.stderr || ""));
}
