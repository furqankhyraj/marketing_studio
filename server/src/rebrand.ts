// Translate & rebrand: an uploaded video (the owner has the rights to it) re-captioned as the brand's own reel.
// It is a clip post (engine "clip", layout "original") over the whole video: the original picture and sound stay,
// another creator's handles/watermarks are painted out (hide boxes → ffmpeg delogo), the new lines are drawn in the
// brand's fonts over a dark band, the brand badge sits on every frame and the brand end card closes it.
// Lines come from the video's transcript when Clips has one (whisper), else from a pasted SRT/VTT or are typed;
// "Translate" rewrites them into the brand's language with the AI writer (the owner reviews every line).
import type { ClipLine, ClipReelSpec, HideBox, Post } from "../../shared/types.ts";
import * as db from "./db.ts";
import { brandStyleRef, ensureBrain } from "./brain.ts";
import { newPost } from "./posts.ts";
import { loadTranscript } from "./clips.ts";
import { parseTranscript, probeVideo } from "./clips-transcribe.ts";
import { askJson } from "./llm.ts";

const err = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const even = (n: number) => Math.max(2, Math.round(n) - (Math.round(n) % 2));
const clamp01 = (n: unknown) => Math.max(0, Math.min(1, Number(n) || 0));

export function isRebrand(spec: unknown): spec is ClipReelSpec {
  return !!spec && typeof spec === "object" && (spec as ClipReelSpec).engine === "clip" && Array.isArray((spec as ClipReelSpec).lines);
}

/** Clean lines and boxes from a request body (times in ms, boxes as shares of the frame). */
export function cleanLines(v: unknown, maxMs: number): ClipLine[] {
  return (Array.isArray(v) ? v : [])
    .map((l: any) => ({
      text: String(l?.text ?? "").trim().slice(0, 300),
      startMs: Math.max(0, Math.round(Number(l?.startMs) || 0)),
      endMs: Math.min(maxMs, Math.round(Number(l?.endMs) || 0)),
      ...(l?.original ? { original: String(l.original).slice(0, 300) } : {}),
      ...(l?.gold ? { gold: true } : {}),
    }))
    .filter((l) => l.endMs > l.startMs)
    .sort((a, b) => a.startMs - b.startMs)
    .slice(0, 200);
}
export function cleanBoxes(v: unknown): HideBox[] {
  return (Array.isArray(v) ? v : [])
    .map((b: any) => {
      const box: HideBox = { x: clamp01(b?.x), y: clamp01(b?.y), w: clamp01(b?.w), h: clamp01(b?.h) };
      if (Number.isFinite(Number(b?.fromMs)) && b?.fromMs !== null && b?.fromMs !== "") box.fromMs = Math.max(0, Math.round(Number(b.fromMs)));
      if (Number.isFinite(Number(b?.toMs)) && b?.toMs !== null && b?.toMs !== "") box.toMs = Math.max(0, Math.round(Number(b.toMs)));
      return box;
    })
    .filter((b) => b.w > 0.005 && b.h > 0.005)
    .slice(0, 20);
}

/** POST /api/brands/:id/rebrand {assetId, look?, srt?}: a draft post over the whole video, ready to edit. */
export async function createRebrandPost(brandId: string, body: any): Promise<Post> {
  const brand = db.getBrand(brandId);
  if (!brand) throw err(404, "Brand not found");
  const asset = body?.assetId ? db.getAsset(String(body.assetId)) : undefined;
  if (!asset || asset.brandId !== brandId || asset.kind !== "video") throw err(400, "Pick a video from this brand's library");
  const info = await probeVideo(asset.path);
  if (!info.hasVideo || !info.width || !info.height) throw err(400, "That file has no picture");
  if (info.durationMs > 180_000) throw err(400, "Videos up to 3 minutes can be rebranded");
  const durationMs = info.durationMs;
  const source = { assetId: asset.id, path: asset.path, name: asset.originalName };
  // lines: a pasted SRT/VTT first, else the transcript Clips made for this video, else empty (typed in the editor)
  let segs = typeof body?.srt === "string" && body.srt.trim() ? parseTranscript(body.srt, durationMs) : loadTranscript(source)?.segments ?? [];
  const lines = cleanLines(segs.map((s) => ({ text: s.text, original: s.text, startMs: s.startMs, endMs: s.endMs })), durationMs);
  const scale = Math.min(1, 1920 / Math.max(info.width, info.height));
  const spec: ClipReelSpec = {
    engine: "clip",
    width: even(info.width * scale),
    height: even(info.height * scale),
    fps: 30,
    source,
    startMs: 0,
    endMs: durationMs,
    layout: "original",
    showProgress: false,
    brand: brandStyleRef(brand),
    language: ensureBrain(brand).language?.startsWith("ur") ? "ur" : undefined,
    musicOff: true,
    lines,
    lineLook: body?.look === "glow" ? "glow" : "card",
    hide: cleanBoxes(body?.hide),
    endCard: { atMs: Math.max(0, durationMs - 3500) },
  };
  const title = `Rebrand: ${asset.originalName.replace(/\.[a-z0-9]+$/i, "")}`.slice(0, 80);
  return newPost({ brandId, type: "reel", title, hook: title, caption: "", hashtags: [], spec: spec as unknown as Post["spec"] });
}

/** POST /api/posts/:id/translate-lines {to?}: every line rewritten in the brand's language by the AI writer. */
export async function translateLines(postId: string, to?: string): Promise<Post> {
  const post = db.getPost(postId);
  if (!post || !isRebrand(post.spec)) throw err(404, "Not a rebrand post");
  const spec = post.spec;
  const lines = spec.lines ?? [];
  if (!lines.length) throw err(400, "There are no lines to translate yet");
  const brand = db.getBrand(post.brandId);
  const lang = to || (brand ? ensureBrain(brand).language : undefined) || "ur";
  const target = lang.startsWith("ur") ? "Urdu in Urdu script (simple, warm, natural spoken Urdu)" : lang === "ar" ? "Arabic" : "English";
  const out = await askJson<{ lines: string[] }>(
    `You translate the on-screen lines of a short video into ${target}. Keep each line's meaning, tone and length (a line stays a short caption). ` +
      `Keep Quran verses, duas and Arabic dhikr in their original Arabic exactly as given. Never add facts, names, hadith or references. ` +
      `Return {"lines": string[]} with exactly ${lines.length} items, in the same order.`,
    JSON.stringify(lines.map((l) => l.original ?? l.text)),
    4000,
  );
  if (!Array.isArray(out?.lines) || out.lines.length !== lines.length) throw err(502, "The translation came back with a different number of lines; try again");
  return db.updatePost(postId, (x) => {
    const s = x.spec as ClipReelSpec;
    s.lines = (s.lines ?? []).map((l, i) => ({ ...l, original: l.original ?? l.text, text: String(out.lines[i] ?? l.text).trim() }));
    x.revision = (x.revision ?? 1) + 1;
  })!;
}
