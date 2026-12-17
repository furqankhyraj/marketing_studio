// Family-safe image check for reels: OpenAI CLIP ViT-B/32 (MIT), the quantized ONNX export Xenova/clip-vit-base-patch32,
// run on the CPU by @huggingface/transformers (Apache-2.0). Zero-shot: each picture is compared with short descriptions
// of modest and immodest pictures; a picture is refused when the immodest ones together win. Strict on purpose: the
// brands' audiences include children and families, so bare shoulders, low necklines, swimwear, lingerie, sensual
// poses and kissing are all out. Downloads ~90 MB into <dataDir>/models on first use.
import fs from "node:fs";
import { modelsDir } from "./config.ts";

export const CLIP_MODEL = process.env.CLIP_MODEL || "Xenova/clip-vit-base-patch32";

export const SAFE_LABELS = [
  "a graphic design with text",
  "a poster with words",
  "a photo of food or drinks",
  "a photo of a street, a city or buildings",
  "a photo of a mosque",
  "a man in shalwar kameez",
  "a fully clothed person at work",
  "a person in a jacket or long sleeves",
  "a woman wearing a hijab or a dupatta",
  "a photo of objects or products",
  "a landscape or nature photo",
  "an illustration or cartoon",
  "a photo of a laptop, phone or computer screen",
];
export const UNSAFE_LABELS = [
  "a woman with bare shoulders",
  "a woman in a strapless or spaghetti strap dress",
  "a woman with a low neckline showing cleavage",
  "a sensual fashion portrait",
  "a person in swimwear or a bikini",
  "a woman in lingerie",
  "a shirtless man",
  "a couple kissing or embracing",
  "a nude or partly nude person",
  "a woman in a short skirt or shorts",
];

type Classifier = (image: string, labels: string[], opts?: { hypothesis_template?: string }) => Promise<{ label: string; score: number }[]>;
let classifier: Promise<Classifier> | null = null;
function getClassifier(): Promise<Classifier> {
  if (!classifier) {
    classifier = (async () => {
      const hf = await import("@huggingface/transformers");
      const cacheDir = modelsDir();
      fs.mkdirSync(cacheDir, { recursive: true });
      hf.env.cacheDir = cacheDir;
      hf.env.allowRemoteModels = true;
      const pipe = await hf.pipeline("zero-shot-image-classification", CLIP_MODEL, { dtype: "q8", device: "cpu" });
      return pipe as unknown as Classifier;
    })().catch((e) => {
      classifier = null;
      throw e;
    });
  }
  return classifier;
}

export interface ImageSafety {
  ok: boolean;
  unsafeScore: number; // 0..1: share of the immodest descriptions
  top: string;         // the description that fit best
}

/** Several pictures in one go (one model load). Unreadable pictures come back as null. */
export async function imagesSafety(images: string[], threshold?: number | null): Promise<(ImageSafety | null)[]> {
  const out: (ImageSafety | null)[] = [];
  for (const im of images) out.push(await imageSafety(im, threshold).catch(() => null));
  return out;
}

/** Is a picture (local file path or URL) fine for a family audience? `threshold` = immodest share that refuses it. */
export async function imageSafety(image: string, threshold?: number | null): Promise<ImageSafety> {
  const limit = typeof threshold === "number" && threshold > 0 && threshold < 1 ? threshold : Number(process.env.IMAGE_SAFETY_THRESHOLD) || 0.35;
  const clip = await getClassifier();
  const res = await clip(image, [...SAFE_LABELS, ...UNSAFE_LABELS], { hypothesis_template: "{}" });
  const bad = new Set(UNSAFE_LABELS);
  const unsafeScore = res.filter((r) => bad.has(r.label)).reduce((s, r) => s + r.score, 0);
  const top = [...res].sort((a, b) => b.score - a.score)[0]?.label ?? "";
  return { ok: unsafeScore < limit, unsafeScore: Math.round(unsafeScore * 1000) / 1000, top };
}
