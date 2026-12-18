// Family-safe pictures: every picture a post shows is checked before it renders (CLIP zero-shot on the render machine,
// voice/src/clip.ts). A picture that fails (bare shoulders, low necklines, swimwear, lingerie, sensual poses, kissing…)
// is swapped for another picture of the same post, and the brand's asset is marked so the planner never picks it again.
// The owner can also keep any asset out by hand (Asset.noReels). Children watch these brands (owner, 17 Dec 2026).
import type { Asset } from "../../shared/types.ts";
import { localPathForUrl } from "./config.ts";
import * as db from "./db.ts";
import { loadVoice, tryLoad } from "./engines.ts";

const IMG = /\.(jpe?g|png|webp|avif)(\?|#|$)/i;
export type Verdict = { ok: boolean; unsafeScore: number; top: string };

/** May this asset go into reels and posts? */
export const usableAsset = (a: Pick<Asset, "noReels" | "safety">) => !a.noReels && a.safety?.ok !== false;

/** Every { src } picture inside a spec (scenes, opener, slides, image designs…), with a way to swap it. */
export function pictureRefs(spec: unknown): { ref: Record<string, any> }[] {
  const out: { ref: Record<string, any> }[] = [];
  const seen = new Set<unknown>();
  const walk = (x: unknown, key = "") => {
    if (!x || typeof x !== "object" || seen.has(x)) return;
    seen.add(x);
    if (Array.isArray(x)) return x.forEach((y) => walk(y, key));
    const o = x as Record<string, any>;
    // the brand's own logo (HyperFrames assets "logo.*") is the owner's upload, not a scene picture: CLIP read the Azkaar
    // logo as immodest (18 Dec 2026) and failed every Azkaar template reel
    const ownLogo = key === "assets" && typeof o.name === "string" && /^logo\./i.test(o.name);
    if (typeof o.src === "string" && !ownLogo && key !== "voiceover" && key !== "music" && (o.kind === "image" || (o.kind !== "video" && IMG.test(o.src)))) out.push({ ref: o });
    for (const [k, v] of Object.entries(o)) if (k !== "voiceover" && k !== "music" && k !== "captions") walk(v, k);
  };
  walk(spec);
  return out;
}

/** Mark the brand's assets behind these pictures with their verdicts (server side: the planner reads them). */
export function rememberVerdicts(brandId: string, verdicts: Record<string, Verdict>): number {
  let bad = 0;
  const byFile = new Map<string, Verdict>();
  for (const [u, v] of Object.entries(verdicts)) byFile.set(u.split("/files/")[1]?.split(/[?#]/)[0] ?? u, v);
  for (const a of db.listAssets(brandId)) {
    const v = byFile.get(a.url.split("/files/")[1]?.split(/[?#]/)[0] ?? "");
    if (!v) continue;
    if (!v.ok) bad++;
    if (a.safety?.ok === v.ok) continue;
    db.saveAsset({ ...a, safety: { ...v, checkedAt: new Date().toISOString() } });
  }
  return bad;
}

/**
 * Check a post's pictures; swap any that fail for a picture of the same post that passed. Returns the new spec (or the
 * same object when nothing changed) with `mediaSafety` set to the verdicts. Without the checker (voice engine missing),
 * the spec is returned untouched. Throws when every picture fails: better no reel than an immodest one.
 */
export async function guardSpecPictures<T>(brandId: string, spec: T): Promise<T> {
  const refs = pictureRefs(spec);
  if (!refs.length) return spec;
  const srcs = [...new Set(refs.map((r) => r.ref.src as string))];
  const known = ((spec as any).mediaSafety ?? {}) as Record<string, Verdict>;
  const todo = srcs.filter((s) => !known[s]);
  const verdicts: Record<string, Verdict> = { ...known };
  if (todo.length) {
    const v = await tryLoad(loadVoice);
    if (!v?.imagesSafety) return spec;
    const res = await v.imagesSafety(todo.map((s) => localPathForUrl(s) ?? s)).catch((e) => {
      console.warn("[image-safety] check skipped:", e?.message ?? e);
      return undefined;
    });
    if (!res) return spec;
    todo.forEach((s, i) => res[i] && (verdicts[s] = res[i]!));
  }
  const bad = srcs.filter((s) => verdicts[s] && !verdicts[s].ok);
  const out = structuredClone(spec) as any;
  out.mediaSafety = verdicts;
  if (bad.length) {
    const good = srcs.filter((s) => !bad.includes(s));
    if (!good.length) throw new Error(`Every picture in this post failed the family-safe check (${bad.length}): pick other pictures`);
    let k = 0;
    for (const { ref } of pictureRefs(out)) if (bad.includes(ref.src)) ref.src = good[k++ % good.length];
    console.warn(`[image-safety] swapped ${bad.length} picture(s) that failed the family-safe check`);
  }
  rememberVerdicts(brandId, verdicts);
  return out as T;
}
