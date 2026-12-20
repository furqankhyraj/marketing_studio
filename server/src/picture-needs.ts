// The brand's picture shopping list: scenes of reels not posted yet whose picture is missing, came from free stock
// (Openverse / Pexels) or was rejected by the picture check. Whoever fills the library (a person, or an assistant
// downloading licensed stock from the owner's Magnific plan one file at a time) reads this list, saves each picture to
// the brand's library named with the list's words, and the planner's word match picks it for the next reels.
import type { Express } from "express";
import type { Post } from "../../shared/types.ts";
import { getBrand, listAssets, listPosts } from "./db.ts";
import { topKeywords } from "./brain.ts";
import { assetWords, bestMatch } from "./asset-match.ts";
import { usableAsset } from "./image-safety.ts";

export interface PictureNeed {
  query: string; // what to search for (2-4 words)
  postId: string;
  title: string;
  scene: string; // the scene's on-screen words
  why: "none" | "stock" | "rejected";
}

const OPEN = new Set(["draft", "ready", "approved", "scheduled"]);

export function pictureNeeds(brandId: string, max = 40): PictureNeed[] {
  const brand = getBrand(brandId);
  if (!brand) return [];
  const own = listAssets(brandId)
    .filter((a) => a.kind === "image" || a.kind === "video")
    .filter((a) => usableAsset(a))
    .map((a) => ({ item: a.url, words: assetWords(a as any), key: a.id }));
  const mine = (src: string) => src.includes(`/files/uploads/${brandId}/`);
  const out: PictureNeed[] = [];
  const seen = new Set<string>();
  const posts = listPosts({ brandId }).filter((p: Post) => OPEN.has(p.status) && (p.type === "reel" || p.type === "story"));
  for (const p of posts) {
    const sp = p.spec as { scenes?: { headline?: string; subtext?: string; mediaQuery?: string; media?: { src: string }; backdrop?: string }[]; engine?: string } | undefined;
    if (sp?.engine) continue;
    const rejected = new Set((p.pictureRejected ?? []).map((u) => u.split("?")[0]));
    for (const s of sp?.scenes ?? []) {
      if (s.backdrop) continue;
      const src = s.media?.src?.split("?")[0];
      const why: PictureNeed["why"] | undefined = !src ? "none" : rejected.has(src) ? "rejected" : !mine(src) ? "stock" : undefined;
      if (!why) continue;
      const query = (s.mediaQuery?.trim() || topKeywords(`${s.headline ?? ""} ${s.subtext ?? ""}`, 3).join(" ")).toLowerCase();
      if (!query || seen.has(query)) continue;
      // the library already has a fitting picture: nothing to fetch
      if (bestMatch(query, own, new Map())) continue;
      seen.add(query);
      out.push({ query, postId: p.id, title: p.title, scene: [s.headline, s.subtext].filter(Boolean).join(" · ").slice(0, 120), why });
      if (out.length >= max) return out;
    }
  }
  return out;
}

export function registerPictureNeedRoutes(app: Express) {
  app.get("/api/brands/:id/picture-needs", (req, res) => {
    const id = String(req.params.id);
    if (!getBrand(id)) return res.status(404).json({ error: "Brand not found" });
    res.json({ needs: pictureNeeds(id, Math.max(1, Math.min(100, Number(req.query.max) || 40))) });
  });
}
