// HTTP routes for image posts + autopilot + occasions. Registered from index.ts via registerAutopostRoutes(app).
import type { Express, Request } from "express";
import type { ImageDesign } from "../../shared/types.ts";
import { getAsset, getBrand, listPosts, updatePost } from "./db.ts";
import { ensureBrain } from "./brain.ts";
import { newPost } from "./posts.ts";
import { enqueueRender } from "./render.ts";
import { getStyles } from "./engines.ts";
import { nextSlotForBrand } from "./schedule.ts";
import { IMAGE_DESIGNS, IMAGE_DESIGN_INFO, brandPhotos, imageSpecFromIdea, normalizeImageSpec, planImageIdeas, imageStyleFor } from "./imagepost.ts";
import { autopilotDigest, autopilotOf, autopilotStatus, planAutopilot, runAutopilot, setAutopilot } from "./autopilot.ts";
import { OCCASIONS, upcomingOccasions } from "./occasions.ts";
import { capHashtags, heuristicHashtags, keywordFirstCaption } from "./hashtags.ts";
import { cleanPadColor, photoSources, runPhotoJob } from "./photopost.ts";
import { normalizeVideoSpec, runVideoJob } from "./videopost.ts";
import { cleanCollaborators, MAX_ALT_TEXT } from "./igparams.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const brandOr404 = (id: string) => {
  const b = getBrand(id);
  if (!b) throw httpErr(404, "Brand not found");
  return b;
};
const iso = (v: unknown) => {
  if (v === undefined || v === null || v === "") return undefined;
  const t = Date.parse(String(v));
  if (isNaN(t)) throw httpErr(400, `Invalid date: ${v}`);
  return new Date(t).toISOString();
};

/**
 * Create one image post. Either give the text yourself (headline + optional fields → used as-is) or just a
 * design / topic and let the planner write it (LLM when a key is set, otherwise templates).
 */
export async function createImagePost(brandId: string, body: any) {
  const brand = brandOr404(brandId);
  const brain = ensureBrain(brand);
  const { styles } = await getStyles();
  const design: ImageDesign | undefined = IMAGE_DESIGNS.includes(body?.design) ? body.design : undefined;
  if (body?.design && !design) throw httpErr(400, `design must be one of ${IMAGE_DESIGNS.join(", ")}`);
  const offset = listPosts({ brandId }).length;
  const scheduledAt = iso(body?.scheduledAt) ?? (body?.schedule === false ? undefined : nextSlotForBrand(brand));
  let post;
  if (typeof body?.headline === "string" && body.headline.trim()) {
    const d = design ?? "tip";
    const photo = body.media?.src ? body.media : body.mediaAssetId ? (() => { const a = getAsset(String(body.mediaAssetId)); return a && a.brandId === brandId && a.kind === "image" ? { src: a.url, kind: "image" as const } : undefined; })() : d === "product" ? brandPhotos(brandId)[offset % Math.max(1, brandPhotos(brandId).length)] : undefined;
    const spec = normalizeImageSpec({ ...body, design: d, style: body.style ?? imageStyleFor(d, brain, offset, styles), media: photo }, brand);
    const hook = String(body.hook ?? spec.headline);
    post = newPost({
      brandId,
      type: "image",
      title: body.title ? String(body.title) : `${d.replace("-", "/")}: ${spec.headline.slice(0, 50)}`,
      hook,
      caption: typeof body.caption === "string" ? body.caption : keywordFirstCaption({ hook, keyword: "", body: spec.body, cta: spec.cta }),
      hashtags: Array.isArray(body.hashtags) ? capHashtags(body.hashtags) : heuristicHashtags(brain, `${spec.headline} ${spec.body ?? ""}`),
      spec,
      scheduledAt,
    });
  } else {
    const recent = listPosts({ brandId }).slice(-60);
    const [idea] = await planImageIdeas(brand, brain, 1, offset, { design, topic: typeof body?.topic === "string" ? body.topic : undefined, existingTitles: recent.map((p) => p.title) });
    if (!idea) throw httpErr(500, "Could not write an image post");
    const own = brandPhotos(brandId);
    const spec = imageSpecFromIdea(idea, brand, brain, offset, styles, idea.usePhoto || idea.image.design === "product" ? own[offset % Math.max(1, own.length)] : undefined);
    if (typeof body?.style === "string" && styles.some((s) => s.id === body.style)) spec.style = body.style;
    post = newPost({ brandId, type: "image", title: idea.title, hook: idea.hook, caption: idea.caption, hashtags: idea.hashtags, spec, scheduledAt, seo: idea.seo });
  }
  return body?.render === false ? post : enqueueRender(post.id, "image post") ?? post;
}

/**
 * Create an as-is post from the owner's finished design(s): one image asset → "image" post, 2–10 → "carousel".
 * No template and no AI rewrite: the images are only converted to an Instagram-safe JPEG (photopost.ts). The post
 * lands in "ready" (waiting for the owner's yes) like every other post; nothing here approves or schedules it for real.
 */
export async function createPhotoPost(brandId: string, body: any) {
  const brand = brandOr404(brandId);
  const ids: string[] = Array.isArray(body?.mediaAssetIds) ? body.mediaAssetIds.map(String) : body?.mediaAssetId ? [String(body.mediaAssetId)] : [];
  let sources;
  try {
    sources = photoSources(ids, brandId);
  } catch (e: any) {
    throw httpErr(400, e.message);
  }
  if (body?.padColor !== undefined && !cleanPadColor(body.padColor)) throw httpErr(400, "padColor must be a hex colour like #ffffff");
  const alt: string[] | undefined = typeof body?.altText === "string" ? [body.altText] : Array.isArray(body?.altText) ? body.altText.map((a: any) => String(a ?? "")) : undefined;
  const caption = typeof body?.caption === "string" ? body.caption : "";
  const scheduledAt = iso(body?.scheduledAt) ?? (body?.schedule === false ? undefined : nextSlotForBrand(brand));
  const first = getAsset(sources[0].assetId);
  const post = newPost({
    brandId,
    type: sources.length > 1 ? "carousel" : "image",
    title: typeof body?.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : `Own design: ${(caption.split("\n")[0] || first?.originalName || "image").slice(0, 60)}`,
    hook: typeof body?.hook === "string" ? body.hook : caption.split("\n")[0]?.slice(0, 150) ?? "",
    caption,
    hashtags: Array.isArray(body?.hashtags) ? capHashtags(body.hashtags) : [],
    spec: { kind: "photo", sources, ...(cleanPadColor(body?.padColor) ? { padColor: cleanPadColor(body.padColor) } : {}) },
    scheduledAt,
  });
  updatePost(post.id, (x) => {
    x.status = "rendering";
    x.renderProgress = 0;
    if (alt?.some((a) => a.trim())) x.altText = alt.slice(0, sources.length).map((a) => a.trim().slice(0, MAX_ALT_TEXT));
    const collab = cleanCollaborators(body?.collaborators);
    if (collab.length) x.collaborators = collab;
  });
  return (await runPhotoJob(post.id)) ?? post;
}

/**
 * Create an as-is reel from the owner's finished video (MP4/MOV in the library): no render, no re-encode. Lands in
 * "ready" for approval like every post; refused with the reason if Instagram wouldn't take the file.
 */
export async function createVideoPost(brandId: string, body: any) {
  const brand = brandOr404(brandId);
  let spec;
  try {
    spec = normalizeVideoSpec({ assetId: body?.mediaAssetId, coverAssetId: body?.coverAssetId, coverOffsetMs: body?.coverOffsetMs }, brandId);
  } catch (e: any) {
    throw httpErr(400, e.message);
  }
  const caption = typeof body?.caption === "string" ? body.caption : "";
  const scheduledAt = iso(body?.scheduledAt) ?? (body?.schedule === false ? undefined : nextSlotForBrand(brand));
  const a = getAsset(spec.source.assetId);
  const post = newPost({
    brandId,
    type: "reel",
    title: typeof body?.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : `Own reel: ${(caption.split("\n")[0] || a?.originalName || "video").slice(0, 60)}`,
    hook: caption.split("\n")[0]?.slice(0, 150) ?? "",
    caption,
    hashtags: Array.isArray(body?.hashtags) ? capHashtags(body.hashtags) : [],
    spec,
    scheduledAt,
  });
  updatePost(post.id, (x) => {
    x.status = "rendering";
    x.renderProgress = 0;
    x.audioName = ""; // keep the reel's own audio name: never rename it
    const collab = cleanCollaborators(body?.collaborators);
    if (collab.length) x.collaborators = collab;
  });
  return (await runVideoJob(post.id)) ?? post;
}

export function registerAutopostRoutes(app: Express) {
  const id = (req: Request) => String(req.params.id);

  // ----- image posts -----
  app.get("/api/image-designs", (_req, res) =>
    res.json(IMAGE_DESIGNS.map((d) => ({ id: d, description: IMAGE_DESIGN_INFO[d] }))),
  );
  app.post("/api/brands/:id/image-posts", async (req, res) => {
    const body = req.body ?? {};
    // asIs: the owner's own finished image(s), posted unchanged instead of a template design
    res.status(201).json(body.asIs === true ? await createPhotoPost(id(req), body) : await createImagePost(id(req), body));
  });
  app.post("/api/brands/:id/photo-posts", async (req, res) => res.status(201).json(await createPhotoPost(id(req), req.body ?? {})));
  app.post("/api/brands/:id/video-posts", async (req, res) => res.status(201).json(await createVideoPost(id(req), req.body ?? {})));

  // ----- autopilot -----
  app.get("/api/brands/:id/autopilot", (req, res) => {
    const b = brandOr404(id(req));
    const preview = planAutopilot(b, new Date());
    res.json({ settings: autopilotOf(b), status: autopilotStatus(b), preview: preview.items });
  });
  app.patch("/api/brands/:id/autopilot", (req, res) => {
    const b = setAutopilot(id(req), req.body);
    res.json({ settings: autopilotOf(b), status: autopilotStatus(b) });
  });
  app.post("/api/brands/:id/autopilot/run", async (req, res) => {
    const body = req.body ?? {};
    const now = body.now ? new Date(iso(body.now)!) : undefined; // testing aid: plan as if it were this time
    const r = await runAutopilot(id(req), { now, dryRun: !!body.dryRun, render: typeof body.render === "boolean" ? body.render : undefined, leadDays: body.leadDays, force: !!body.force });
    res.json(r);
  });
  app.get("/api/autopilot/digest", (req, res) => res.json(autopilotDigest(typeof req.query.brandId === "string" ? req.query.brandId : undefined)));

  // ----- occasions -----
  app.get("/api/occasions", (req, res) => {
    const days = Math.max(1, Math.min(400, Number(req.query.days) || 60));
    const now = new Date();
    const to = new Date(now.getTime() + days * 86400000);
    if (typeof req.query.brandId === "string" && req.query.brandId) {
      const b = brandOr404(req.query.brandId);
      return res.json(upcomingOccasions(ensureBrain(b), now, to, b.website));
    }
    const a = now.toISOString().slice(0, 10);
    const z = to.toISOString().slice(0, 10);
    res.json(OCCASIONS.filter((o) => o.date >= a && o.date <= z));
  });
}
