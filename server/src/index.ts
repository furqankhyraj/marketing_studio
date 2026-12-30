// Social MCP Studio API server (port 4300).
import { DESIRES, normDesire } from "../../shared/desire.ts";
import { reviewAudio } from "./audio-review.ts";
import { current as currentPictureReview, pictureBlock, reviewPictures, scenePictures, startPictureReviews } from "./picture-review.ts";
import { wantsPage } from "./core/paging.ts";
import { pagePosts } from "./posts-page.ts";
import { normalizeReelRecipe } from "../../shared/reel-recipe.ts";
import { claudeStatus, testClaude } from "./claude-status.ts";
import { rejectAndDelete, rejectionSummary } from "./rejections.ts";
import { llmMode } from "./llm.ts";
import { rawPathFor } from "./audio.ts";
import { audioBlock } from "./audio-review-core.ts";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { nanoid } from "nanoid";
import type { Asset, Automation, Brand, Post, PostType } from "../../shared/types.ts";
import { VERSION, PORT, UPLOADS_DIR, RENDERS_DIR, DATA_DIR, ROOT_DIR, WEB_URL, HOSTED, ROLE, fileUrlFor, localPathForUrl, nowIso } from "./config.ts";
import { assertHostedConfig, bearerOf, installAuth, installDashboard, migrateBaseUrl, principalOf } from "./hosted.ts";
import { ownershipGuard, registerAccountRoutes } from "./accounts.ts";
import { registerUserSettingsRoutes, saveOwnerSecret } from "./core/user-settings.ts";
import { registerLimitRoutes } from "./core/limits.ts";
import { checkIncoming, MAX_VIDEO_BYTES } from "./core/disk.ts";
import { registerCatalogRoutes } from "./company/catalog.ts";
import { buildInfo, registerWorkerRoutes, renderWorkerState, startRenderWorker, workerCaps, workersSeen } from "./remote-render.ts";
import * as db from "./db.ts";
import { usedLooks } from "./reel-craft.ts";
import { createRebrandPost, translateLines } from "./rebrand.ts";
import { drawingDraft, requestDrawing } from "./drawn-story.ts";
import { removeRenders } from "./remove-renders.ts";
import { libraryBrief, libraryItems, referenceLine, searchLibrary } from "./library.ts";
import { referenceLines, researchBrief, researchTopic } from "./research.ts";
import { startAnalysis, brandStyleRef, normalizeBrain, heuristicBrain } from "./brain.ts";
import { runAudit } from "./audit.ts";
import { planPosts } from "./planner.ts";
import { newPost, normalizeSpec } from "./posts.ts";
import { normSeo } from "./hashtags.ts";
import { enqueueRender, resumeRenderQueue, queueState, configureVoice } from "./render.ts";
import { requestInfo } from "./render-runs.ts";
import { registerRenderRoutes } from "./render-routes.ts";
import { advanceLongVideos, deleteChapters, isLongSpec, registerLongVideoRoutes, repeatBlock } from "./longvideo.ts";
import { requestChange } from "./change.ts";
import { nextSlotForBrand } from "./schedule.ts";
import { getStyles, loadHyperframes, loadVoice } from "./engines.ts";
import * as ig from "./instagram.ts";
import * as vc from "./video-channels.ts";
import { decodeBase64Upload, downloadPublic, safeName } from "./fetch-asset.ts";
import { IG_AUTH_MODES, parseState, type IgAuthMode } from "./igauth.ts";
import { startWorkers } from "./workers.ts";
import { registerGrowthRoutes } from "./growth.ts";
import { normalizeTrialTwin } from "./trial-twin.ts";
import { registerVoiceProfileRoutes } from "./voice-profile.ts";

assertHostedConfig();
const app = express();
installAuth(app); // hosted mode: login cookie or bearer token on everything but /files
if (!HOSTED) app.use(cors());
(await import("./shopify.ts")).registerShopifyWebhook(app); // before the JSON parser: Shopify's HMAC needs the raw body
(await import("./meta-webhook.ts")).registerMetaWebhook(app); // Instagram messaging webhook (DMs, story replies/mentions → offers); raw body for the signature
(await import("./whatsapp.ts")).registerWhatsappWebhook(app); // WhatsApp messages, one address per brand; raw body for the signature
const jsonSmall = express.json({ limit: "10mb" });
const jsonUpload = express.json({ limit: "42mb" }); // base64 media uploads (≤ 30 MB decoded, see fetch-asset.ts)
app.use((req, res, next) => (/^\/api\/brands\/[^/]+\/assets\/base64$|^\/api\/company\/mail\/send$|^\/mcp$/.test(req.path) ? jsonUpload : jsonSmall)(req, res, next)); // email attachments come as base64 too, also through /mcp
app.use(ownershipGuard); // hosted: every brand / post / job id a request names must belong to the caller
registerAccountRoutes(app, HOSTED); // /api/me, personal tokens, and the owner's team page
for (const k of db.sealCompanySecrets()) console.log(`[settings] the company ${k} is now stored encrypted`); // once, for keys saved before this
registerUserSettingsRoutes(app); // /api/me/settings: each login's own Claude token, keys and defaults
// a request that took long is named in the log (path only: no query, no body)
app.use("/api", (req, res, next) => {
  const began = Date.now();
  res.on("finish", () => {
    const ms = Date.now() - began;
    if (ms > 3000) console.warn(`[slow] ${req.method} ${req.baseUrl}${req.path} took ${(ms / 1000).toFixed(1)} s (${res.statusCode})`);
  });
  next();
});
// Action history: every state change is recorded with the actor that caused it (x-actor header: "dashboard", "claude-mcp", …).
app.use((req, _res, next) => {
  const actor = String(req.header("x-actor") ?? "").trim().slice(0, 40) || "api";
  // where a render came from (Company → Renders): the API path, and an optional note such as which Claude session asked
  const note = String(req.header("x-source") ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120) || undefined;
  db.actorStore.run(actor, () => requestInfo.run({ path: `${req.method} ${req.path}`, note }, () => next()));
});
(await import("./music.ts")).registerMusicRoutes(app); // music library, /api/music, POST /api/posts/:id/music, music settings
(await import("./etsy.ts")).registerEtsyRoutes(app); // Etsy shop → listings → posts (+ etsyApiKey setting, brand etsyShop); see CONTRACTS.md "Etsy shop"

// Static files: only uploads/ and renders/ (never the DB)
const staticOpts = { fallthrough: false, maxAge: "1h" };
app.use("/files/uploads", express.static(UPLOADS_DIR, staticOpts));
app.use("/files/renders", express.static(RENDERS_DIR, staticOpts));

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
const bad = (msg: string) => new HttpError(400, msg);
const notFound = (what: string) => new HttpError(404, `${what} not found`);

function brandOr404(id: string): Brand {
  const b = db.getBrand(id);
  if (!b) throw notFound("Brand");
  return b;
}
const str = (v: unknown) => (typeof v === "string" ? v.trim() : undefined);
const optStr = (v: unknown) => (typeof v === "string" ? v.trim() || undefined : undefined);
const p = (req: Request, k: string) => String(req.params[k]);

// ---------- health / settings / styles ----------
app.get("/api/health", (req, res) => {
  // hosted: strangers only learn that the server is up
  if (HOSTED && !principalOf(req)) return void res.json({ ok: true });
  res.json({ ok: true, version: VERSION, role: ROLE, render: queueState(), build: buildInfo(), ...(HOSTED ? { workers: workersSeen() } : { renderWorker: renderWorkerState() }) });
});

// Studio's own Claude: OK, limited (with the reset time when Claude said it) or an error, from real calls; the owner can
// run one tiny real call to check (at most once a minute; owner only, see accounts.ts OWNER_ONLY).
// Both read the company's Claude, the one Outreach and the agent team use: a person's own token (Settings → Claude account)
// made the test pass while the company token was revoked and the agents kept failing (10 Dec 2026)
const companyClaude = () => db.companyView(() => ({ ...claudeStatus(), configured: !!llmMode() }));
app.get("/api/claude-status", (_req, res) => res.json(companyClaude()));
app.post("/api/claude-status/test", async (_req, res, next) => {
  try {
    await db.companyView(() => testClaude(llmMode()));
    res.json(companyClaude());
  } catch (e) {
    next(e);
  }
});
app.get("/api/settings", (_req, res) => res.json(db.companyView(() => db.getSettings()))); // the company values; personal ones are under /api/me/settings
app.patch("/api/settings", (req, res) => {
  const b = req.body ?? {};
  // validate first so a bad request changes nothing
  if (typeof b.timezone === "string" && b.timezone.trim()) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: b.timezone.trim() });
    } catch {
      throw bad(`Unknown timezone: ${b.timezone}`);
    }
  }
  // write-only secrets: empty string clears, undefined leaves untouched
  if (typeof b.claudeOauthToken === "string") b.claudeOauthToken = b.claudeOauthToken.replace(/\s+/g, ""); // terminals wrap the long token across lines
  if (typeof b.claudeOauthToken === "string" && b.claudeOauthToken && !/^sk-ant-oat\d*-[A-Za-z0-9_-]{20,}$/.test(b.claudeOauthToken)) throw bad("That doesn't look like a Claude Code token (it starts with sk-ant-oat01-). Run `claude setup-token` to get one.");
  if (b.llmProvider !== undefined && !["auto", "api", "subscription"].includes(b.llmProvider)) throw bad("llmProvider must be auto, api or subscription");
  for (const k of ["anthropicApiKey", "claudeOauthToken"] as const) if (typeof b[k] === "string" && saveOwnerSecret(k, b[k].trim()) && b[k].trim()) delete b[k]; // hosted: sealed as the owner's, used for everything. An empty one also clears the older shared copy below
  for (const k of ["anthropicApiKey", "igAppSecret", "fbAppSecret", "pexelsApiKey", "pixabayApiKey", "geminiApiKey", "claudeOauthToken", "apifyToken", "cloudWorkerToken"]) if (typeof b[k] === "string") db.setSetting(k, b[k].trim());
  if (typeof b.cloudUrl === "string") {
    const u = b.cloudUrl.trim().replace(/\/+$/, "");
    if (u && !/^https?:\/\//.test(u)) throw bad("cloudUrl must start with https://");
    db.setSetting("cloudUrl", u);
  }
  if (typeof b.llmProvider === "string") db.setSetting("llmProvider", b.llmProvider === "auto" ? "" : b.llmProvider);
  for (const k of ["anthropicModel", "igAppId", "fbAppId", "fbConfigId", "timezone", "voice"]) if (typeof b[k] === "string") db.setSetting(k, b[k].trim());
  if (typeof b.publicBaseUrl === "string") db.setSetting("publicBaseUrl", b.publicBaseUrl.trim().replace(/\/$/, ""));
  if (typeof b.autoPublish === "boolean") db.setSetting("autoPublish", String(b.autoPublish));
  if (typeof b.autoVoiceover === "boolean") db.setSetting("autoVoiceover", String(b.autoVoiceover));
  res.json(db.companyView(() => db.getSettings()));
});

// the company's Claude (owner only), and each person's own one (falls back to the company's when they have none)
app.post("/api/settings/test-llm", (req, res, next) => void db.companyView(() => testLlm(req, res).catch(next)));
app.post("/api/me/settings/test-llm", (req, res, next) => void testLlm(req, res).catch(next));
async function testLlm(_req: express.Request, res: express.Response) {
  const { llmMode, askJson } = await import("./llm.ts");
  const mode = llmMode();
  if (!mode) return res.json({ ok: false, mode: null, message: "No Claude subscription token or API key is set." });
  const t0 = Date.now();
  try {
    const r = await askJson<{ hook?: string }>("You write short social media hooks.", 'Return JSON {"hook": string}: a 6-word hook for a tasbih counter app.', 200);
    res.json({ ok: true, mode, ms: Date.now() - t0, sample: r?.hook ?? r });
  } catch (e: any) {
    res.json({ ok: false, mode, message: String(e?.message ?? e) });
  }
}

app.get("/api/styles", async (_req, res) => res.json(await getStyles()));

app.get("/api/voices", async (_req, res) => {
  try {
    const v = await loadVoice();
    res.json(v.listVoices());
  } catch {
    res.json(HOSTED ? (workerCaps()?.voices ?? []) : []);
  }
});

app.get("/api/stock", async (req, res) => {
  const query = str(req.query.query);
  const kind = req.query.kind === "image" ? "image" : "video";
  if (!query) throw bad("query is required");
  const s = db.getSettings();
  if (!s.pexelsApiKeySet && !s.pixabayApiKeySet) throw bad("Set a Pexels or Pixabay API key in Settings first");
  let v;
  try {
    v = await loadVoice();
  } catch (e: any) {
    throw new HttpError(503, e.message);
  }
  await configureVoice(v);
  res.json(await v.searchStock(query, { kind, orientation: "portrait", perPage: 20 }));
});

// ---------- brands ----------
app.get("/api/brands", (_req, res) => res.json(db.listBrands()));
app.post("/api/brands", (req, res) => {
  const b = req.body ?? {};
  const name = str(b.name);
  if (!name) throw bad("name is required");
  const now = nowIso();
  const brand: Brand = {
    id: nanoid(10),
    name,
    website: optStr(b.website),
    instagramHandle: optStr(b.instagramHandle)?.replace(/^@/, ""),
    driveLink: optStr(b.driveLink),
    description: optStr(b.description),
    analysisStatus: "idle",
    igConnected: false,
    createdAt: now,
    updatedAt: now,
  };
  db.saveBrand(brand);
  fs.mkdirSync(path.join(UPLOADS_DIR, brand.id), { recursive: true });
  const out = brand.website || brand.description ? startAnalysis(brand.id) : brand;
  res.status(201).json(out);
});
app.get("/api/brands/:id", (req, res) => res.json(brandOr404(p(req, "id"))));
app.patch("/api/brands/:id", (req, res) => {
  const cur = brandOr404(p(req, "id"));
  const b = req.body ?? {};
  const out = db.updateBrand(cur.id, (x) => {
    if (b.name !== undefined) {
      const n = str(b.name);
      if (!n) throw bad("name cannot be empty");
      x.name = n;
    }
    for (const k of ["website", "driveLink", "description"] as const) if (b[k] !== undefined) x[k] = optStr(b[k]);
    if (b.libraryUrl !== undefined) {
      const u = optStr(b.libraryUrl);
      if (u && !/^https?:\/\//.test(u)) throw bad("Content library URL must start with https://");
      x.libraryUrl = u;
    }
    if (b.instagramHandle !== undefined) x.instagramHandle = optStr(b.instagramHandle)?.replace(/^@/, "");
    if (b.trialTwin !== undefined) x.trialTwin = b.trialTwin === null ? undefined : normalizeTrialTwin(x.trialTwin, b.trialTwin);
    if (b.reelRecipe !== undefined) x.reelRecipe = b.reelRecipe === null ? undefined : normalizeReelRecipe({ ...(x.reelRecipe ?? {}), ...b.reelRecipe });
    if (b.brain !== undefined) {
      if (b.brain === null) x.brain = undefined;
      else {
        const base = x.brain ?? heuristicBrain(x);
        x.brain = normalizeBrain({ ...base, ...b.brain, colors: { ...base.colors, ...(b.brain.colors ?? {}) } }, base);
        if (x.analysisStatus === "idle") x.analysisStatus = "done";
      }
    }
  });
  res.json(out);
});
app.delete("/api/brands/:id", (req, res) => {
  const b = brandOr404(p(req, "id"));
  db.deleteBrand(b.id);
  res.json({ ok: true });
});
app.post("/api/brands/:id/analyze", (req, res) => {
  const b = brandOr404(p(req, "id"));
  res.json(startAnalysis(b.id));
});

// ---------- assets ----------
const IMAGE_MAX = 40 * 1024 * 1024; // finished designs at 3240×4050 PNG can be large; as-is posts shrink them to ≤ 8 MB JPEG
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _f, cb) => {
      const dir = path.join(UPLOADS_DIR, String(req.params.id));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, f, cb) => cb(null, `${nanoid(10)}${path.extname(f.originalname).toLowerCase().slice(0, 8)}`),
  }),
  limits: { fileSize: MAX_VIDEO_BYTES, files: 10 },
  fileFilter: (_req, f, cb) => {
    if (kindOf(f.mimetype, f.originalname)) cb(null, true);
    else cb(new HttpError(400, `Unsupported file type: ${f.originalname} (${f.mimetype})`));
  },
});

const EXT_MIME: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4",
};
function kindOf(mime: string, name: string): Asset["kind"] | undefined {
  const ext = path.extname(name).toLowerCase();
  if (/^image\/(jpeg|png|webp|gif)$/.test(mime) || [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext)) return "image";
  if (/^video\/(mp4|quicktime|webm)$/.test(mime) || [".mp4", ".mov", ".webm"].includes(ext)) return "video";
  if (/^audio\/(mpeg|mp3|wav|x-wav|wave|mp4|x-m4a|m4a|aac)$/.test(mime) || [".mp3", ".wav", ".m4a"].includes(ext)) return "audio";
  return undefined;
}
function assetFromFile(brandId: string, absPath: string, originalName: string, mime?: string): Asset {
  const ext = path.extname(originalName).toLowerCase();
  const m = mime && mime !== "application/octet-stream" ? mime : EXT_MIME[ext] ?? "application/octet-stream";
  const kind = kindOf(m, originalName);
  if (!kind) throw bad(`Unsupported file type: ${originalName}`);
  const size = fs.statSync(absPath).size;
  if (kind === "image" && size > IMAGE_MAX) {
    fs.rmSync(absPath, { force: true });
    throw bad(`Image too large (max 40MB): ${originalName}`);
  }
  return db.saveAsset({ id: nanoid(12), brandId, kind, url: fileUrlFor(absPath), path: absPath, originalName, mime: m, size, createdAt: nowIso() });
}

app.get("/api/brands/:id/assets", (req, res) => res.json(db.listAssets(brandOr404(p(req, "id")).id)));
app.post(
  "/api/brands/:id/assets",
  (req, _res, next) => {
    brandOr404(p(req, "id"));
    checkIncoming(Number(req.headers["content-length"] ?? 0), UPLOADS_DIR);
    next();
  },
  upload.array("files", 10),
  (req, res) => {
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (!files.length) throw bad("No files uploaded (multipart field 'files')");
    // multer finishes outside the request's async context, so put the signed-in user's scope back (hosted Studio)
    const scope = (req as any).user;
    const inScope = <T>(fn: () => T): T => (scope ? db.userStore.run(scope, fn) : fn());
    inScope(() => {
      const out: Asset[] = [];
      const errors: string[] = [];
      for (const f of files) {
        try {
          out.push(assetFromFile(p(req, "id"), f.path, f.originalname, f.mimetype));
        } catch (e: any) {
          errors.push(e.message);
        }
      }
      if (!out.length) throw bad(errors.join("; "));
      res.status(201).json(out);
    });
  },
);
// Brand brain → Urdu & Arabic fonts: a font file the brand's reels use for Arabic-script text. Not a library asset
// (it never shows in Library and can't be put in a post); the returned URL is saved in brain.scriptFonts.
const FONT_EXT = [".ttf", ".otf", ".woff", ".woff2"];
const fontUpload = multer({
  storage: multer.diskStorage({
    destination: (req, _f, cb) => {
      const dir = path.join(UPLOADS_DIR, String(req.params.id), "fonts");
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, f, cb) => cb(null, `${nanoid(10)}${path.extname(f.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, f, cb) => {
    if (FONT_EXT.includes(path.extname(f.originalname).toLowerCase())) cb(null, true);
    else cb(new HttpError(400, `Not a font file: ${f.originalname} (use .ttf, .otf, .woff or .woff2)`));
  },
});
app.post(
  "/api/brands/:id/font",
  (req, _res, next) => {
    brandOr404(p(req, "id"));
    next();
  },
  fontUpload.single("file"),
  (req, res) => {
    const f = req.file as Express.Multer.File | undefined;
    if (!f) throw bad("No font uploaded (multipart field 'file')");
    res.status(201).json({ url: fileUrlFor(f.path), name: f.originalname });
  },
);
const MIME_EXT: Record<string, string> = Object.fromEntries(Object.entries(EXT_MIME).map(([ext, m]) => [m, ext]).reverse());
/** Check an image really decodes (not an HTML error page saved as .jpg). */
async function assertImage(abs: string, name: string) {
  try {
    const m = await (await import("sharp")).default(abs).metadata();
    if (!m.width || !m.height) throw new Error("no size");
  } catch {
    fs.rmSync(abs, { force: true });
    throw bad(`${name} isn't a readable image`);
  }
}
/** Download a public https link into the brand's library (for agents that can't reach the server's disk). */
app.post("/api/brands/:id/assets/from-url", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const url = str(req.body?.url);
  if (!url) throw bad("url (https) is required");
  const dir = path.join(UPLOADS_DIR, b.id);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `dl-${nanoid(10)}.part`);
  let d;
  try {
    d = await downloadPublic(url, tmp);
  } catch (e: any) {
    fs.rmSync(tmp, { force: true });
    throw bad(e.message);
  }
  const name = safeName(str(req.body?.name) ?? d.fileName);
  const ext = EXT_MIME[path.extname(name).toLowerCase()] ? path.extname(name).toLowerCase() : d.contentType && MIME_EXT[d.contentType] ? MIME_EXT[d.contentType] : "";
  if (!ext || !kindOf(d.contentType ?? "", `x${ext}`)) {
    fs.rmSync(tmp, { force: true });
    throw bad(`Unsupported file type (${d.contentType ?? "unknown"}). Use a JPEG, PNG, WebP, GIF, MP4, MOV, WebM, MP3, WAV or M4A link.`);
  }
  const dest = path.join(dir, `${nanoid(10)}${ext}`);
  fs.renameSync(tmp, dest);
  const display = path.extname(name) ? name : `${name}${ext}`;
  if (kindOf("", dest) === "image") await assertImage(dest, display);
  // maxSide: a big licensed stock photo (often 10-25 MB) is stored as a JPEG of at most this many pixels on its long side
  const maxSide = Math.round(Number(req.body?.maxSide) || 0);
  let file = dest;
  let shown = display;
  if (maxSide >= 640 && kindOf("", dest) === "image") {
    const sharp = (await import("sharp")).default;
    const m = await sharp(dest).metadata();
    if ((m.width ?? 0) > maxSide || (m.height ?? 0) > maxSide || ext !== ".jpg") {
      file = path.join(dir, `${nanoid(10)}.jpg`);
      await sharp(dest).rotate().resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 86, mozjpeg: true }).toFile(file);
      fs.rmSync(dest, { force: true });
      shown = display.replace(/\.[a-z0-9]+$/i, "") + ".jpg";
    }
  }
  const asset = assetFromFile(b.id, file, shown, file === dest ? EXT_MIME[ext] : "image/jpeg");
  // about: what the picture shows, in words the planner's picture match reads (e.g. the picture-needs query)
  const about = str(req.body?.about);
  res.status(201).json(about ? db.saveAsset({ ...asset, about: about.replace(/\s+/g, " ").slice(0, 120) } as Asset) : asset);
});
/** Upload a file as base64 JSON {name, data} (≤ 30 MB): for MCP clients that can't send multipart. */
app.post("/api/brands/:id/assets/base64", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const name = safeName(str(req.body?.name) ?? "upload");
  const data = typeof req.body?.data === "string" ? req.body.data : "";
  let dec;
  try {
    dec = decodeBase64Upload(data);
  } catch (e: any) {
    throw bad(e.message);
  }
  const ext = EXT_MIME[path.extname(name).toLowerCase()] ? path.extname(name).toLowerCase() : dec.mime && MIME_EXT[dec.mime] ? MIME_EXT[dec.mime] : "";
  if (!ext) throw bad("name needs a file extension (.jpg, .png, .webp, .gif, .mp4, .mov, .webm, .mp3, .wav, .m4a)");
  const dir = path.join(UPLOADS_DIR, b.id);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${nanoid(10)}${ext}`);
  fs.writeFileSync(dest, dec.buf);
  const display = path.extname(name) ? name : `${name}${ext}`;
  if (kindOf("", dest) === "image") await assertImage(dest, display);
  res.status(201).json(assetFromFile(b.id, dest, display, EXT_MIME[ext]));
});
app.post("/api/brands/:id/assets/from-path", (req, res) => {
  const b = brandOr404(p(req, "id"));
  const src = str(req.body?.path);
  if (!src) throw bad("path is required");
  const abs = path.resolve(src);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw bad(`File not found: ${src}`);
  if (!kindOf("", abs)) throw bad(`Unsupported file type: ${path.basename(abs)}`);
  if (fs.statSync(abs).size > MAX_VIDEO_BYTES) throw bad("File too large (max 4 GB)");
  checkIncoming(fs.statSync(abs).size, UPLOADS_DIR);
  const dir = path.join(UPLOADS_DIR, b.id);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${nanoid(10)}${path.extname(abs).toLowerCase()}`);
  fs.copyFileSync(abs, dest);
  res.status(201).json(assetFromFile(b.id, dest, path.basename(abs)));
});
app.post("/api/brands/:id/assets/from-stock", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const url = str(req.body?.url);
  const kind = req.body?.kind === "image" ? "image" : "video";
  if (!url || !/^https?:\/\//.test(url)) throw bad("url (http/https) is required");
  let v;
  try {
    v = await loadVoice();
  } catch (e: any) {
    throw new HttpError(503, e.message);
  }
  await configureVoice(v);
  const dir = path.join(UPLOADS_DIR, b.id);
  fs.mkdirSync(dir, { recursive: true });
  const urlExt = path.extname(new URL(url).pathname).toLowerCase();
  const ext = EXT_MIME[urlExt] ? urlExt : kind === "image" ? ".jpg" : ".mp4";
  const dest = path.join(dir, `stock-${nanoid(8)}${ext}`);
  const saved = await v.downloadStock(url, dest);
  const finalPath = saved && fs.existsSync(saved) ? saved : dest;
  res.status(201).json(assetFromFile(b.id, finalPath, path.basename(finalPath)));
});
// keep a picture out of reels and posts (or allow it again); allowing it by hand also clears a failed automatic check
app.patch("/api/assets/:id", (req, res) => {
  const a = db.getAsset(p(req, "id"));
  if (!a) throw notFound("Asset");
  const b = req.body ?? {};
  if (typeof b.noReels !== "boolean" && typeof b.about !== "string") throw bad("noReels (true or false) or about (text) is required");
  const next = { ...a } as typeof a;
  if (typeof b.noReels === "boolean") {
    next.noReels = b.noReels || undefined;
    if (!b.noReels && next.safety?.ok === false) next.safety = { ...next.safety, ok: true };
  }
  if (typeof b.about === "string") next.about = b.about.replace(/\s+/g, " ").trim().slice(0, 120) || undefined;
  res.json(db.saveAsset(next));
});
app.delete("/api/assets/:id", (req, res) => {
  const a = db.getAsset(p(req, "id"));
  if (!a) throw notFound("Asset");
  db.deleteAssetRow(a.id);
  if (a.path.startsWith(UPLOADS_DIR)) fs.rmSync(a.path, { force: true });
  res.json({ ok: true });
});

// ---------- audit / plan ----------
app.post("/api/brands/:id/audit", async (req, res) => res.json(await runAudit(brandOr404(p(req, "id")))));
app.get("/api/brands/:id/audits", (req, res) => res.json(db.listAudits(brandOr404(p(req, "id")).id)));
app.post("/api/brands/:id/plan", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const body = req.body ?? {};
  // a library item (Brand brain → Content library): the posts are about it, with its exact text and reference
  const item = body.libraryItemId ? (await libraryItems(b)).find((x) => x.id === String(body.libraryItemId)) : undefined;
  if (body.libraryItemId && !item) throw bad("That library item wasn't found (was it unpublished?)");
  const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 300) : "";
  // a storyline with no library item: research it on the web first (on unless research:false) and write from the sourced facts
  const research = topic && !item && body.research !== false ? await researchTopic(topic, b, b.brain ?? heuristicBrain(b)) : undefined;
  const pillar = [item ? libraryBrief(item) : "", research ? researchBrief(research) : topic].filter(Boolean).join("\n");
  const posts = await planPosts(b, { reels: body.reels, carousels: body.carousels, stories: body.stories, images: body.images, startDate: body.startDate, render: body.render, ...(pillar ? { pillar } : {}), ...(item ? { item } : {}) });
  const ref = item ? referenceLine(item) : research ? referenceLines(research) : undefined;
  if (!ref && !research) return res.json(posts);
  res.json(posts.map((x) => db.updatePost(x.id, (y) => {
    if (ref && !y.caption.includes(ref)) y.caption = `${y.caption.trim()}\n\n${ref}`;
    if (research) y.research = research;
  }) ?? x));
});
// Translate & rebrand an uploaded video (rebrand.ts): a draft clip post over the whole video
app.post("/api/brands/:id/rebrand", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  res.status(201).json(await createRebrandPost(b.id, req.body ?? {}));
});
app.post("/api/posts/:id/translate-lines", async (req, res) => {
  const x = postOr404(p(req, "id"));
  res.json(await translateLines(x.id, typeof req.body?.to === "string" ? req.body.to : undefined));
});
// the brand's content library (read-only), searchable: ?q=words&tag=rizq&fresh=1
app.get("/api/brands/:id/library", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const items = await libraryItems(b, req.query.fresh === "1");
  res.json(searchLibrary(items, typeof req.query.q === "string" ? req.query.q : undefined, typeof req.query.tag === "string" ? req.query.tag : undefined));
});
app.post("/api/brands/:id/html-reel-from-template", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const body = req.body ?? {};
  const templateId = str(body.templateId);
  if (!templateId) throw bad("templateId is required");
  if (!Array.isArray(body.scenes) || !body.scenes.length) throw bad("scenes[] is required");
  let h;
  try {
    h = await loadHyperframes();
  } catch (e: any) {
    throw new HttpError(503, e.message);
  }
  const scenes = body.scenes.map((s: any, i: number) => ({
    ...s,
    id: String(s.id ?? `s${i + 1}`),
    durationSec: Number(s.durationSec) || 3,
    headline: String(s.headline ?? ""),
  }));
  let spec;
  try {
    const series = body.series && typeof body.series.name === "string" && Number.isFinite(Number(body.series.day)) ? { name: String(body.series.name).slice(0, 40), day: Math.max(0, Math.floor(Number(body.series.day))) } : undefined;
    spec = h.buildFromTemplate(templateId, { brand: brandStyleRef(b), scenes, cta: body.cta, durationSec: body.durationSec, ...(series ? { series } : {}) });
  } catch (e: any) {
    throw bad(`Template error: ${e?.message ?? e}`);
  }
  const type: PostType = body.type === "story" ? "story" : "reel";
  const post = newPost({
    brandId: b.id,
    type,
    title: optStr(body.title),
    hook: optStr(body.hook) ?? scenes[0]?.headline,
    caption: str(body.caption) ?? "",
    hashtags: Array.isArray(body.hashtags) ? body.hashtags : [],
    spec,
    scheduledAt: validIso(body.scheduledAt),
    seo: normSeo(body.seo),
  });
  res.status(201).json(body.render === false ? post : enqueueRender(post.id, "HTML reel template"));
});

// ---------- posts ----------
function validIso(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const t = Date.parse(String(v));
  if (isNaN(t)) throw bad(`Invalid date: ${v}`);
  return new Date(t).toISOString();
}
function postOr404(id: string) {
  const x = db.getPost(id);
  if (!x) throw notFound("Post");
  return x;
}

app.get("/api/posts", (req, res) => {
  const q = req.query as Record<string, unknown>;
  const f = { brandId: optStr(q.brandId), status: optStr(q.status), type: optStr(q.type) };
  if (!wantsPage(q)) return res.json(db.listPosts(f));
  res.json(pagePosts(db.listPosts({ brandId: f.brandId, type: f.type }), { ...q, status: f.status }));
});
app.post("/api/posts", (req, res) => {
  const body = req.body ?? {};
  const b = brandOr404(String(body.brandId ?? ""));
  const type = body.type as PostType;
  if (!["reel", "carousel", "story", "image"].includes(type)) throw bad("type must be reel | carousel | story | image");
  let spec;
  try {
    spec = normalizeSpec(type, body.spec, b);
  } catch (e: any) {
    throw bad(e.message);
  }
  const post = newPost({
    brandId: b.id,
    type,
    title: optStr(body.title),
    hook: optStr(body.hook),
    caption: str(body.caption) ?? "",
    hashtags: Array.isArray(body.hashtags) ? body.hashtags : [],
    spec,
    scheduledAt: validIso(body.scheduledAt),
  });
  res.status(201).json(body.render === false ? post : enqueueRender(post.id, "new post"));
});
app.get("/api/posts/:id", (req, res) => res.json(postOr404(p(req, "id"))));
app.patch("/api/posts/:id", (req, res) => {
  const cur = postOr404(p(req, "id"));
  const body = req.body ?? {};
  let spec: any;
  if (body.spec !== undefined) {
    try {
      spec = normalizeSpec(cur.type, body.spec, brandOr404(cur.brandId));
    } catch (e: any) {
      throw bad(e.message);
    }
    // an edit that sends a chapter's spec without its size keeps it: one 1080p chapter can't join 4K ones
    const scale = (cur.spec as any)?.renderScale;
    if (cur.chapterOf && scale && spec.renderScale === undefined) spec.renderScale = scale;
  }
  const sched = body.scheduledAt === null ? null : validIso(body.scheduledAt);
  ytScheduledGuard(cur, { spec: body.spec !== undefined, sched });
  const changed: string[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const wasApproved = cur.status === "approved" || (cur as any).approvedPending === true;
  const out = db.updatePost(cur.id, (x) => {
    if (typeof body.title === "string" && body.title !== x.title) { x.title = body.title; changed.push("title"); }
    if (typeof body.hook === "string" && body.hook !== x.hook) { x.hook = body.hook; changed.push("hook"); }
    // mark a hand-made post as covering an occasion (autopilot then won't plan another post for it); null clears it
    if (body.occasion === null && x.occasion) { x.occasion = undefined; changed.push("occasion"); }
    else if (typeof body.occasion === "string" && body.occasion.trim() && body.occasion.trim() !== x.occasion) { x.occasion = body.occasion.trim().slice(0, 120); changed.push("occasion"); }
    if (typeof body.caption === "string" && body.caption !== x.caption) { x.caption = body.caption; changed.push("caption"); }
    // the viewer desire it speaks to + its payoff (understand the WHY): a tag for planning and the post check; null clears it
    if (body.desire !== undefined) {
      const d = body.desire === null ? undefined : normDesire(body.desire);
      if (body.desire !== null && !d) throw bad(`desire must be one of: ${[...DESIRES, "none"].join(", ")}`);
      if (d !== x.desire) { if (d) x.desire = d; else delete x.desire; changed.push("desire"); }
    }
    if (body.payoff !== undefined) {
      const v = typeof body.payoff === "string" ? body.payoff.trim().slice(0, 140) : "";
      if (v !== (x.payoff ?? "")) { if (v) x.payoff = v; else delete x.payoff; changed.push("payoff"); }
    }
    if (typeof body.firstComment === "string" && body.firstComment.trim() !== (x.firstComment ?? "")) {
      x.firstComment = body.firstComment.trim().slice(0, 2200) || undefined;
      x.firstCommentId = undefined; // a new text can be posted again
      changed.push("firstComment");
    }
    if (body.seo !== undefined) {
      const seo = body.seo === null ? undefined : normSeo(body.seo);
      if (!same(seo, x.seo)) { if (seo) x.seo = seo; else delete x.seo; changed.push("seo"); }
    }
    if (Array.isArray(body.hashtags)) {
      const tags = body.hashtags.map((h: any) => String(h).replace(/^#/, "").replace(/\s+/g, ""));
      if (!same(tags, x.hashtags)) { x.hashtags = tags; changed.push("hashtags"); }
    }
    if (spec && !same(spec, x.spec)) {
      // narration text changed but the old auto voice-over came along with the spec: drop it so the voice reads the new words
      const said = (sp: any) => JSON.stringify([...(sp?.scenes ?? sp?.templateInput?.scenes ?? []).map((sc: any) => sc?.voiceoverText ?? ""), sp?.templateInput?.cta?.voiceoverText ?? "", sp?.voiceStyle ?? ""]);
      if (spec.voiceover?.src?.includes(`/renders/${x.id}/`) && same(spec.voiceover, (x.spec as any).voiceover) && said(spec) !== said(x.spec)) {
        delete spec.voiceover;
        delete spec.captions;
      }
      x.spec = spec;
      changed.push("spec");
    }
    if (sched === null && x.scheduledAt) { x.scheduledAt = undefined; changed.push("scheduledAt"); }
    else if (sched && sched !== x.scheduledAt) { x.scheduledAt = sched; changed.push("scheduledAt"); }
    // Approval is tied to the exact words and media that were approved: any edit after approval sends the post back to
    // review. Moving only the time (Calendar drag, Reschedule) keeps the approval: the owner chose the new time.
    const onlyMoved = changed.length === 1 && changed[0] === "scheduledAt" && !!x.scheduledAt && Date.parse(x.scheduledAt) > Date.now();
    // the occasion and desire tags are bookkeeping: they don't change what gets posted, so approval stays
    const content = changed.filter((f) => f !== "occasion" && f !== "desire" && f !== "payoff");
    if (wasApproved && content.length && !onlyMoved) {
      if (x.status === "approved") x.status = "ready";
      delete x.approvedPending;
    }
  });
  if (changed.length) db.logEvent({ postId: cur.id, brandId: cur.brandId, action: wasApproved ? (out?.status === "approved" ? "rescheduled" : "edited_after_approval") : "edited", detail: { fields: changed, ...(wasApproved && out?.status !== "approved" ? { approvalReset: true } : {}), ...(changed.includes("scheduledAt") ? { scheduledAt: out?.scheduledAt } : {}) } });
  res.json(out);
});
// Post the first comment now on a post that is already on Instagram (new posts get it right after publishing)
app.post("/api/posts/:id/first-comment", async (req, res) => {
  const x = postOr404(p(req, "id"));
  if (!x.firstComment?.trim()) throw bad("Write the first comment and save the post first");
  if (!x.igMediaId) throw bad("This post is not on Instagram yet: the comment goes up right after it is published");
  if (x.firstCommentId) return res.json(x);
  const out = await ig.postFirstComment(x.id);
  db.logEvent({ postId: x.id, brandId: x.brandId, action: "first_comment_posted", detail: { text: x.firstComment } });
  res.json(out);
});
app.get("/api/posts/:id/events", (req, res) => res.json(db.listPostEvents(postOr404(p(req, "id")).id)));
app.get("/api/brands/:id/events", (req, res) => res.json(db.listBrandEvents(brandOr404(p(req, "id")).id, Number(req.query.limit) || 100)));
app.delete("/api/posts/:id", (req, res) => {
  const x = postOr404(p(req, "id"));
  db.logEvent({ postId: x.id, brandId: x.brandId, action: "deleted", detail: { title: x.title, status: x.status } });
  // deleting an occasion post means "not this occasion": autopilot must not plan a fresh one for it
  if (x.occasion) db.updateBrand(x.brandId, (b) => void (b.skippedOccasions = [...new Set([...(b.skippedOccasions ?? []), x.occasion!])].slice(-50)));
  deleteChapters(x, RENDERS_DIR); // a long video's chapters go with it
  db.deletePostRow(x.id);
  removeRenders(RENDERS_DIR, x.id, db.listPosts().filter((y) => y.id !== x.id));
  res.json({ ok: true });
});
// Real screens of the tool a reel is about (its site's pictures and demo clips) onto its scenes, then render again.
// body.url: the tool's site or an article about it, when the post has no topic link
app.post("/api/posts/:id/tool-screens", async (req, res) => {
  const x = postOr404(p(req, "id"));
  if (x.type !== "reel") throw bad("Tool screens are for reels");
  const url = str(req.body?.url);
  const n = await (await import("./tool-screens.ts")).addToolScreens(x.id, {}, url ? [url] : []);
  res.json({ placed: n, post: n ? enqueueRender(x.id, "tool screens") : db.getPost(x.id) });
});
// Reject & delete (Approvals): reasons from the owner, the media and the post go, a short record stays (rejections.ts)
app.post("/api/posts/:id/reject", async (req, res) => {
  // the owner's own click in the dashboard only: an agent or API token can't reject and delete (it can ask for a change)
  if ((HOSTED && (req as any).principal !== "session") || req.get("x-actor") !== "dashboard") throw new HttpError(403, "Reject this yourself in the Studio dashboard");
  const x = postOr404(p(req, "id"));
  const by = HOSTED ? String((req as any).user?.login ?? (req as any).user?.id ?? "owner") : "owner (local Studio)";
  res.json({ ok: true, rejection: await rejectAndDelete(x.id, req.body ?? {}, by) });
});
app.get("/api/brands/:id/rejections", (req, res) => res.json(rejectionSummary(brandOr404(p(req, "id")).id)));
app.post("/api/posts/:id/render", (req, res) => {
  const x = postOr404(p(req, "id"));
  if (x.status === "publishing") throw new HttpError(409, "Post is being published");
  if (x.previewOnly) db.updatePost(x.id, (y) => void delete y.previewOnly);
  res.json(enqueueRender(x.id, "render button"));
});
// A drawn-story reel gets a new drawing for the same script (optional note: what to change), then renders
app.post("/api/posts/:id/redraw", (req, res) => {
  const x = postOr404(p(req, "id"));
  if (x.status === "publishing" || x.status === "posted") throw new HttpError(409, "This post is already out");
  if (x.status === "rendering") throw new HttpError(409, "This post is rendering; draw it again when that ends");
  const next = requestDrawing(x.id, typeof req.body?.note === "string" ? req.body.note : undefined);
  if (!next) throw new HttpError(400, "Only drawn-story reels can be drawn again");
  res.json(next);
});
// The drawing as it stands (layers, moves, camera), also when it didn't pass its check yet
app.get("/api/posts/:id/drawing", (req, res) => {
  const draft = drawingDraft(postOr404(p(req, "id")).id);
  if (!draft) throw new HttpError(404, "No drawing yet");
  res.json(draft);
});
// "Preview frames": a few stills of the script as written (no voice, no video) before the full render
app.post("/api/posts/:id/preview", (req, res) => {
  const x = postOr404(p(req, "id"));
  if (x.status === "publishing") throw new HttpError(409, "Post is being published");
  if (x.status === "rendering") throw new HttpError(409, "This post is rendering; preview it when that ends");
  const spec = x.spec as { scenes?: unknown[]; engine?: string; html?: string } | undefined;
  const long = x.type === "video" && isLongSpec(x.spec); // a long video previews every chapter
  if (!long && ((x.type !== "reel" && x.type !== "story") || !Array.isArray(spec?.scenes) || spec?.engine || spec?.html)) throw new HttpError(400, "Preview frames are for designed reels and stories");
  db.updatePost(x.id, (y) => void (y.previewOnly = true));
  res.json(enqueueRender(x.id, "preview frames"));
});
// the audio reviewer's verdict (audio-review.ts): read it, or listen again on a machine that renders (not the hosted Studio)
// the picture check's verdict, or run it again now (it also runs after every render)
app.get("/api/posts/:id/picture-review", (req, res) => {
  const x = postOr404(p(req, "id"));
  res.json({ review: x.pictureReview ?? null, pictures: scenePictures(x), blocked: pictureBlock(x, true) ?? null });
});
app.post("/api/posts/:id/picture-review", async (req, res) => {
  const x = postOr404(p(req, "id"));
  if (!x.mediaUrls?.length) throw new HttpError(409, "Render the post first");
  const review = await reviewPictures(x.id);
  res.json({ review: review ?? null, post: db.getPost(x.id), blocked: pictureBlock(db.getPost(x.id)!, true) ?? null });
});
app.get("/api/posts/:id/audio-review", (req, res) => {
  const x = postOr404(p(req, "id"));
  res.json({ post: x, blocked: audioBlock(x, true) ?? null });
});
app.post("/api/posts/:id/audio-review", async (req, res) => {
  const x = postOr404(p(req, "id"));
  if (x.type !== "reel" && x.type !== "story") throw new HttpError(400, "Only reels and stories have a sound check");
  const file = x.mediaUrls[0] ? localPathForUrl(x.mediaUrls[0].split("?")[0]) : undefined;
  if (HOSTED || !file || !fs.existsSync(file) || !fs.existsSync(rawPathFor(file))) throw new HttpError(409, "The sound check runs with the render. Render the post again to check it");
  if (["rendering", "publishing"].includes(x.status)) throw new HttpError(409, `Post is ${x.status}`);
  await reviewAudio(x.id, file);
  res.json({ post: db.getPost(x.id), blocked: audioBlock(db.getPost(x.id)!, true) ?? null });
});
app.post("/api/posts/:id/approve", (req, res) => {
  const x = postOr404(p(req, "id"));
  if (["posted", "publishing"].includes(x.status)) throw new HttpError(409, `Post is already ${x.status}`);
  ytScheduledGuard(x, { sched: validIso(req.body?.scheduledAt) });
  if (x.companyTaskId) throw new HttpError(403, "This post was made by the agent team. Approve it in Company → Approvals"); // there the approval covers the exact version
  if (x.status === "failed") throw new HttpError(409, `This post failed to render${x.error ? `: ${x.error}` : ""}. Fix it and render again before approving`);
  // the audio check must pass first (while it renders, the approval waits and finish() applies the same check)
  let audio = x.status === "rendering" || x.status === "changes_requested" ? undefined : audioBlock(x, true);
  // "Approve anyway": the owner listened to a reel the sound check failed (not one it couldn't check) and approves this version
  if (audio && req.body?.ignoreSoundCheck === true && x.audioReview?.status === "fail" && x.audioReview.revision === x.revision) {
    db.updatePost(x.id, (y) => void (y.soundCheckOverride = y.revision));
    audio = undefined;
  }
  if (audio) throw new HttpError(409, audio);
  // the picture check (picture-review.ts): "Approve anyway" with ignorePictureCheck covers a failed check of this version
  let pictures = x.status === "rendering" || x.status === "changes_requested" ? undefined : pictureBlock(x, true);
  if (pictures && req.body?.ignorePictureCheck === true && x.pictureReview?.status === "fail" && currentPictureReview(x)) {
    db.updatePost(x.id, (y) => void (y.pictureCheckOverride = y.revision));
    pictures = undefined;
  }
  if (pictures) throw new HttpError(409, pictures);
  const repeat = repeatBlock(x); // a long video too close to the channel's last ones: no way around it
  if (repeat) throw new HttpError(409, repeat);
  const b = brandOr404(x.brandId);
  const sched = validIso(req.body?.scheduledAt) ?? (x.scheduledAt && Date.parse(x.scheduledAt) > Date.now() ? x.scheduledAt : nextSlotForBrand(b));
  // where it goes is part of the approval: the platforms named here, else the brand's switches right now
  const platforms = vc.platformsForApproval(x, req.body?.platforms);
  db.logEvent({ postId: x.id, brandId: x.brandId, action: "approved", detail: { scheduledAt: sched, revision: x.revision, title: x.title, platforms: vc.describeTargets(x, platforms) } });
  res.json(
    db.updatePost(x.id, (y) => {
      // While a (re-)render is running, remember the approval and apply it when the render finishes.
      if (y.status === "rendering" || y.status === "changes_requested") y.approvedPending = true;
      else y.status = "approved";
      y.scheduledAt = sched;
      y.platforms = platforms;
      y.error = undefined;
    }),
  );
});
app.post("/api/posts/:id/change", async (req, res) => {
  const x = postOr404(p(req, "id"));
  const text = str(req.body?.text);
  if (!text) throw bad("text is required");
  if (["posted", "publishing"].includes(x.status)) throw new HttpError(409, `Post is already ${x.status}`);
  db.logEvent({ postId: x.id, brandId: x.brandId, action: "change_requested", detail: { text, wasApproved: x.status === "approved" } });
  res.json(await requestChange(x.id, text));
});
app.post("/api/posts/:id/publish", async (req, res) => {
  const x = postOr404(p(req, "id"));
  if (x.status === "publishing") throw new HttpError(409, "Already publishing");
  if (x.status === "posted") throw new HttpError(409, "Already posted");
  if (req.body?.platforms !== undefined || !x.platforms) {
    const platforms = vc.platformsForApproval(x, req.body?.platforms);
    db.updatePost(x.id, (y) => void (y.platforms = platforms));
  }
  db.logEvent({ postId: x.id, brandId: x.brandId, action: "publish_now", detail: { title: x.title, platforms: vc.describeTargets(db.getPost(x.id)!) } });
  try {
    res.json(await ig.publishPost(x.id));
  } catch (e: any) {
    throw new HttpError(400, e.message);
  }
});
/** A post already uploaded to YouTube as a scheduled (private until its time) video can't change its video or time
 *  here: YouTube would keep the old one. */
function ytScheduledGuard(x: Post, c: { spec?: boolean; sched?: string | null }) {
  const yt = x.channels?.youtube;
  if (yt?.status !== "scheduled") return;
  const moved = c.sched !== undefined && (c.sched === null || Date.parse(c.sched) !== Date.parse(x.scheduledAt ?? ""));
  if (c.spec || moved) throw new HttpError(409, `This video is already uploaded to YouTube and goes public there at ${yt.publishAt}. Delete it in YouTube Studio first, then remove the upload here, or keep the video and time as they are`);
}
// upload an approved, scheduled post to YouTube now; YouTube makes it public at the post's time (the link is known now)
app.post("/api/posts/:id/youtube/schedule", async (req, res) => res.json(await vc.scheduleOnYouTube(postOr404(p(req, "id")).id)));
// forget a scheduled YouTube upload (after deleting the video in YouTube Studio), so the post can change again
app.delete("/api/posts/:id/youtube/schedule", (req, res) => {
  const x = postOr404(p(req, "id"));
  if (x.channels?.youtube?.status !== "scheduled") throw new HttpError(409, "No scheduled YouTube upload on this post");
  const out = db.updatePost(x.id, (y) => void delete y.channels!.youtube);
  db.logEvent({ postId: x.id, brandId: x.brandId, action: "youtube_schedule_removed", detail: { id: x.channels.youtube.id } });
  res.json(out);
});
// send a published post again to the YouTube / TikTok channels it was approved for and that failed (or were skipped)
app.post("/api/posts/:id/channels/retry", async (req, res) => {
  const x = postOr404(p(req, "id"));
  if (x.status !== "posted") throw new HttpError(409, "Only published posts; publish it first");
  const again = vc.PLATFORMS.filter((k) => x.channels?.[k] && ["failed", "skipped"].includes(x.channels[k]!.status));
  if (!again.length) throw new HttpError(409, "No YouTube or TikTok upload of this post failed");
  db.updatePost(x.id, (y) => {
    for (const k of again) delete y.channels![k];
  });
  db.logEvent({ postId: x.id, brandId: x.brandId, action: "channels_retry", detail: { platforms: again } });
  const r = await vc.publishToChannels(x.id);
  if (!Object.values(r).some((c) => c?.status === "failed")) await (await import("./cleanup.ts")).cleanupAfterPublish(x.id);
  res.json(db.getPost(x.id));
});
app.get("/api/calendar", (req, res) => {
  const from = req.query.from ? Date.parse(String(req.query.from)) : -Infinity;
  const to = req.query.to ? Date.parse(String(req.query.to)) : Infinity;
  res.json(
    db
      .listPosts({ brandId: optStr(req.query.brandId) })
      .filter((x) => x.scheduledAt && Date.parse(x.scheduledAt) >= from && Date.parse(x.scheduledAt) <= to)
      .sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!)),
  );
});

// ---------- automations / comments ----------
app.get("/api/brands/:id/used-looks", (req, res) => res.json(usedLooks(db.listPosts({ brandId: brandOr404(p(req, "id")).id }), typeof req.query.exclude === "string" ? req.query.exclude : undefined)));
app.get("/api/brands/:id/automations", (req, res) => res.json(db.listAutomations(brandOr404(p(req, "id")).id)));
app.post("/api/brands/:id/automations", (req, res) => {
  const b = brandOr404(p(req, "id"));
  const body = req.body ?? {};
  const keyword = str(body.keyword);
  if (!keyword) throw bad("keyword is required");
  const a: Automation = {
    id: nanoid(12),
    brandId: b.id,
    keyword,
    replyText: str(body.replyText) ?? "",
    dmText: str(body.dmText) ?? "",
    link: optStr(body.link),
    enabled: body.enabled !== false,
    postId: optStr(body.postId),
    createdAt: nowIso(),
  };
  if (!a.replyText && !a.dmText) throw bad("replyText or dmText is required");
  db.logEvent({ postId: a.postId, brandId: b.id, action: "automation_created", detail: { keyword: a.keyword, replyText: a.replyText, dmText: a.dmText, link: a.link ?? null } });
  res.status(201).json(db.saveAutomation(a));
});
app.patch("/api/automations/:id", (req, res) => {
  const a = db.getAutomation(p(req, "id"));
  if (!a) throw notFound("Automation");
  const body = req.body ?? {};
  if (typeof body.keyword === "string" && body.keyword.trim()) a.keyword = body.keyword.trim();
  for (const k of ["replyText", "dmText"] as const) if (typeof body[k] === "string") a[k] = body[k];
  if (body.link !== undefined) a.link = optStr(body.link);
  if (body.postId !== undefined) a.postId = optStr(body.postId);
  if (typeof body.enabled === "boolean") a.enabled = body.enabled;
  res.json(db.saveAutomation(a));
});
app.delete("/api/automations/:id", (req, res) => {
  db.deleteAutomationRow(p(req, "id"));
  res.json({ ok: true });
});
app.get("/api/brands/:id/comments", (req, res) => res.json(db.listComments(brandOr404(p(req, "id")).id)));

// ---------- instagram ----------
app.post("/api/brands/:id/instagram/token", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const token = str(req.body?.accessToken);
  if (!token) throw bad("accessToken is required");
  const mode = req.body?.mode;
  if (mode !== undefined && !IG_AUTH_MODES.includes(mode)) throw bad("mode must be instagram_login or facebook_login");
  try {
    res.json(await ig.connectWithToken(b.id, token, optStr(req.body?.igUserId), undefined, mode));
  } catch (e: any) {
    throw bad(e.message);
  }
});
app.get("/api/instagram/auth-url", (req, res) => {
  const b = brandOr404(String(req.query.brandId ?? ""));
  const mode = req.query.mode;
  if (mode !== undefined && !IG_AUTH_MODES.includes(mode as IgAuthMode)) throw bad("mode must be instagram_login or facebook_login");
  try {
    // { mode, url?, instructions? }: Unified login without an app set up returns instructions to paste a system-user token instead of a url.
    res.json(ig.connectInfo(b.id, mode as IgAuthMode | undefined));
  } catch (e: any) {
    throw bad(e.message);
  }
});
app.get("/api/instagram/callback", async (req, res) => {
  const { brandId, mode } = parseState(String(req.query.state ?? ""));
  const code = str(req.query.code);
  const errDesc = str(req.query.error_description) ?? str(req.query.error);
  const back = (q: string) => res.redirect(`${WEB_URL}/brands/${encodeURIComponent(brandId)}?${q}`);
  if (!db.getBrand(brandId)) return res.status(400).send("Unknown brand (state)");
  if (!code) return back(`ig=error&message=${encodeURIComponent(errDesc ?? "No code returned")}`);
  try {
    await ig.exchangeCode(brandId, code, mode);
    back("ig=connected");
  } catch (e: any) {
    back(`ig=error&message=${encodeURIComponent(e.message)}`);
  }
});
app.get("/api/brands/:id/facebook-page", async (req, res) => res.json((await import("./fbpage.ts")).facebookPageOf(brandOr404(p(req, "id")))));
// a Facebook Page with its own login, for a brand without Instagram (posts go straight to the Page)
app.post("/api/brands/:id/facebook-page/token", async (req, res) => {
  const fbp = await import("./fbpage.ts");
  const b = brandOr404(p(req, "id"));
  const token = str(req.body?.accessToken);
  if (!token) throw bad("accessToken is required");
  try {
    res.json(fbp.facebookPageOf(await fbp.connectPageToken(b.id, token, optStr(req.body?.pageId))));
  } catch (e: any) {
    throw bad(e.message);
  }
});
app.delete("/api/brands/:id/facebook-page/token", async (req, res) => {
  const fbp = await import("./fbpage.ts");
  const b = brandOr404(p(req, "id"));
  fbp.disconnectPageLogin(b.id);
  res.json(fbp.facebookPageOf(db.getBrand(b.id)!));
});
app.patch("/api/brands/:id/facebook-page", async (req, res) => {
  const fbp = await import("./fbpage.ts");
  res.json(fbp.facebookPageOf(fbp.setFacebookPage(brandOr404(p(req, "id")).id, req.body ?? {})));
});
// ---------- weekly trend report ----------
app.get("/api/brands/:id/trends", async (req, res) => {
  const t = await import("./trends.ts");
  const b = brandOr404(p(req, "id"));
  res.json({ settings: t.trendsOf(b), latest: t.listReports(b.id, "trends", 1)[0] ?? null, history: t.listReports<{ id: string; createdAt: string }>(b.id, "trends", 12).map((r) => ({ id: r.id, createdAt: r.createdAt })) });
});
app.patch("/api/brands/:id/trends", async (req, res) => {
  const t = await import("./trends.ts");
  res.json({ settings: t.trendsOf(t.setTrends(brandOr404(p(req, "id")).id, req.body ?? {})) });
});
app.post("/api/brands/:id/trends/run", async (req, res) => res.json(await (await import("./trends.ts")).runTrendReport(brandOr404(p(req, "id")).id)));

// ---------- keyword bank (weekly search phrases + trending searches per brand, no AI) ----------
app.get("/api/brands/:id/keyword-bank", async (req, res) => {
  const k = await import("./keyword-bank.ts");
  const b = brandOr404(p(req, "id"));
  res.json({ settings: k.bankSettings(b), latest: k.latestBank(b.id) ?? null });
});
app.patch("/api/brands/:id/keyword-bank", async (req, res) => {
  const k = await import("./keyword-bank.ts");
  res.json({ settings: k.bankSettings(k.setBankSettings(brandOr404(p(req, "id")).id, req.body ?? {})) });
});
app.post("/api/brands/:id/keyword-bank/run", async (req, res) => res.json(await (await import("./keyword-bank.ts")).runKeywordBank(brandOr404(p(req, "id")).id)));

// ---------- format lab (trending reel formats, researched on a schedule) ----------
app.get("/api/brands/:id/formats", async (req, res) => {
  const f = await import("./formats.ts");
  const b = brandOr404(p(req, "id"));
  res.json({ settings: f.labOf(b), formats: f.listFormats(b.id, typeof req.query.status === "string" ? req.query.status : undefined) });
});
app.patch("/api/brands/:id/formats/settings", async (req, res) => res.json((await import("./formats.ts")).setLab(brandOr404(p(req, "id")).id, req.body ?? {})));
app.post("/api/brands/:id/formats/run", async (req, res) => res.json(await (await import("./formats.ts")).runFormatResearch(brandOr404(p(req, "id")).id)));
app.patch("/api/formats/:id", async (req, res) => {
  const f = await import("./formats.ts");
  const cur = f.getFormat(p(req, "id"));
  if (!cur) return res.status(404).json({ error: "Format not found" });
  brandOr404(cur.brandId);
  res.json(f.updateFormat(cur.id, req.body ?? {}));
});
app.delete("/api/formats/:id", async (req, res) => {
  const f = await import("./formats.ts");
  const cur = f.getFormat(p(req, "id"));
  if (!cur) return res.status(404).json({ error: "Format not found" });
  brandOr404(cur.brandId);
  f.deleteFormat(cur.id);
  res.json({ ok: true });
});

// ---------- daily growth & plan email ----------
app.get("/api/brands/:id/daily-email", async (req, res) => {
  const m = await import("./digest-email.ts");
  const prov = m.mailProvider();
  res.json({ settings: m.dailyEmailOf(brandOr404(p(req, "id"))), provider: { kind: prov.kind, from: prov.from, missing: prov.missing } });
});
app.patch("/api/brands/:id/daily-email", async (req, res) => {
  const m = await import("./digest-email.ts");
  res.json({ settings: m.dailyEmailOf(m.setDailyEmail(brandOr404(p(req, "id")).id, req.body ?? {})) });
});
// every brand whose daily email is on, as the one combined email they get when they share an inbox
app.get("/api/daily-email/preview", async (req, res) => {
  const m = await import("./digest-email.ts");
  const ids = db.listBrands().filter((b) => m.dailyEmailOf(b).enabled).map((b) => b.id);
  if (!ids.length) throw bad("Turn on the daily email for a brand first");
  const r = m.renderCombined(await m.gatherCombined(ids));
  if (req.query.format === "json") return res.json(r);
  res.type("html").send(r.html);
});
app.get("/api/brands/:id/daily-email/preview", async (req, res) => {
  const m = await import("./digest-email.ts");
  const r = m.renderDigest(await m.gatherDigest(brandOr404(p(req, "id")).id));
  if (req.query.format === "json") return res.json(r);
  res.type("html").send(r.html);
});
app.post("/api/brands/:id/daily-email/test", async (req, res) => res.json(await (await import("./digest-email.ts")).sendDigest(brandOr404(p(req, "id")).id)));

app.post("/api/brands/:id/facebook-repost", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const r = await (await import("./fbpage.ts")).repostToPage(b.id, {
    postId: optStr(req.body?.postId),
    igMediaId: optStr(req.body?.igMediaId),
    caption: typeof req.body?.caption === "string" ? req.body.caption : undefined,
    force: req.body?.force === true,
    mediaAssetId: optStr(req.body?.mediaAssetId),
  });
  res.json(r);
});
// change the cover of a reel that is already on the Facebook Page (assetId: an image in the library; without it, the post's own cover)
app.post("/api/posts/:id/facebook-cover", async (req, res) => res.json(await (await import("./fbpage.ts")).setFacebookCover(p(req, "id"), optStr(req.body?.assetId))));
// a finished library video (any shape or length) straight to the brand's Facebook Page as a normal video
app.post("/api/brands/:id/facebook-video", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  const fbp = await import("./fbpage.ts");
  res.status(201).json(
    await fbp.postLibraryVideo(b.id, {
      mediaAssetId: optStr(req.body?.mediaAssetId),
      title: optStr(req.body?.title),
      description: typeof req.body?.description === "string" ? req.body.description : undefined,
      thumbnailAssetId: optStr(req.body?.thumbnailAssetId),
    }),
  );
});
app.delete("/api/brands/:id/instagram", (req, res) => res.json(ig.disconnect(brandOr404(p(req, "id")).id)));
app.get("/api/brands/:id/instagram/insights", async (req, res) => {
  const b = brandOr404(p(req, "id"));
  try {
    res.json(await ig.getInsights(b.id));
  } catch (e: any) {
    throw bad(e.message);
  }
});

registerGrowthRoutes(app); // growth: hooks, alt text, covers, trial/collab/audio options
(await import("./picture-needs.ts")).registerPictureNeedRoutes(app); // GET /api/brands/:id/picture-needs: pictures the brand's library lacks
registerVoiceProfileRoutes(app); // the owner's voice from their own reels, approved in Brand Brain
(await import("./dailyjobs.ts")).registerDailyJobRoutes(app); // daily feed drafts + pre-approved recurring series
(await import("./meta-ads/routes.ts")).registerMetaAdsRoutes(app); // Meta (Facebook/Instagram) Ads per brand: accounts, performance, campaigns/ad sets/ads, creatives
(await import("./shopify.ts")).registerShopifyRoutes(app); // Shopify store connection: products, stock, policies → knowledge base
(await import("./web/routes.ts")).registerWebRoutes(app); // Studio's own news search and page reader
vc.registerVideoChannelRoutes(app); // YouTube Shorts + TikTok: connect, settings
(await import("./youtube-link.ts")).registerYouTubeLinkRoutes(app); // one-time upload link: a big finished video goes to YouTube (private) in small parts
registerLongVideoRoutes(app); // long YouTube videos made of 16:9 chapters (longvideo.ts)
(await import("./linkedin.ts")).registerLinkedInRoutes(app); // LinkedIn posts: daily draft, approval, publishing
(await import("./engage.ts")).registerEngageRoutes(app); // thank-you replies, questions queue, quiz posts
(await import("./company/routes.ts")).registerCompanyRoutes(app); // company portal: work board, agent team, approvals, GitHub clones
(await import("./whatsapp.ts")).registerWhatsappRoutes(app, (await import("./engage.ts")).dashboardOnly); // WhatsApp chats per brand: connection, inbox, team replies
registerLimitRoutes(app, (await import("./engage.ts")).dashboardOnly); // /api/limits: the owner tunes speeds, retries and time limits without a code change
registerCatalogRoutes(app, (await import("./engage.ts")).dashboardOnly); // /api/catalog: the owner edits offers and email angles without a code change
(await import("./approvals.ts")).registerApprovalRoutes(app, (await import("./engage.ts")).dashboardOnly);
{
  const { alertOwner } = await import("./approvals.ts");
  (await import("./core/account-guard.ts")).onWrongAccount((subject, text) => alertOwner(subject, text, "/approvals")); // a post stopped before the wrong account: email the owner
} // the one approvals inbox: posts, LinkedIn, pins and (owner) company items
(await import("./autopost-routes.ts")).registerAutopostRoutes(app); // image posts, autopilot, occasions

// ---------- mcp config ----------
app.get("/api/mcp/config", (_req, res) => {
  const entry = path.join(ROOT_DIR, "mcp", "src", "index.ts").replace(/\\/g, "/");
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || process.env.HOME || "", "AppData", "Roaming");
  res.json({
    claudeDesktopConfigSnippet: {
      mcpServers: {
        "social-mcp-studio": { command: "npx", args: ["tsx", entry], env: { SOCIAL_MCP_API: `http://localhost:${PORT}` } },
      },
    },
    configPath: path.join(appData, "Claude", "claude_desktop_config.json"),
  });
});

(await import("./chat.ts")).registerChatRoutes(app); // chat: post chat + global assistant (see CONTRACTS.md "Chat")
(await import("./research/index.ts")).registerResearchRoutes(app); // competitor + ad-library research → strategy; see CONTRACTS.md "Research"
(await import("./playstore.ts")).registerPlayStoreRoutes(app); // Google Play listing → brand facts + screenshots; see CONTRACTS.md "Play Store"
(await import("./pinterest.ts")).registerPinterestRoutes(app); // Pinterest pin queue + publisher-agent claim API; see CONTRACTS.md "Pinterest"
(await import("./clips.ts")).registerClipRoutes(app); // long video → short clips (jobs, transcript, clip posts); see CONTRACTS.md "Clips"

(await import("./cleanup.ts")).registerStorageRoutes(app); // disk usage + cleanup of published videos
registerWorkerRoutes(app); // hosted mode: the render PC's queue API (remote-render.ts)
registerRenderRoutes(app); // Company → Renders: queue, render PCs, render history and logs (render-routes.ts)

// Hosted mode: the MCP server over HTTP at /mcp (same tools as the stdio server), behind the same bearer token.
if (HOSTED) {
  process.env.SOCIAL_MCP_API = `http://127.0.0.1:${PORT}`;
  const mcpEntry = path.join(ROOT_DIR, "mcp", "src", "http.ts");
  app.all("/mcp", async (req, res) => {
    const { handleMcp } = await import(pathToFileURL(mcpEntry).href);
    // the tools call this server's API as the caller: their own token, so they only reach their own workspace
    const token = bearerOf(req);
    if (!token) return void res.status(401).json({ error: "The MCP endpoint needs a bearer token (create one under Settings → Account)" });
    await handleMcp(req, res, req.body, token);
  });
}
installDashboard(app); // hosted mode: the built dashboard + single-page fallback

// ---------- errors ----------
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: `Upload error: ${err.message}` });
  const status = err instanceof HttpError ? err.status : err?.status && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error("[api]", err?.stack ?? err);
  res.status(status).json({ error: err?.expose === false ? "Internal error" : String(err?.message ?? err) });
});

// ---------- boot ----------
function listen(host: string) {
  const srv = http.createServer(app);
  srv.on("error", (e: any) => {
    if (host === "::1" && (e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT")) return; // no IPv6 loopback
    console.error(`[server] cannot listen on ${host}:${PORT}: ${e.message}`);
    if (host === "127.0.0.1") process.exit(1);
  });
  srv.listen(PORT, host);
  return srv;
}
const host = process.env.HOST || (HOSTED ? "0.0.0.0" : undefined); // hosted: behind a reverse proxy in a container
if (host) listen(host);
else {
  listen("127.0.0.1");
  listen("::1");
}
console.log(`Social MCP Studio API v${VERSION} on http://localhost:${PORT}  (data: ${DATA_DIR})`);
migrateBaseUrl();
resumeRenderQueue();
startWorkers();
startPictureReviews(); // look at the pictures of reels waiting for approval that were rendered before the check existed
void import("./cleanup.ts").then((m) => m.startCleanupWorker()); // daily: delete videos of posts published long ago
void import("./web/news.ts").then((m) => m.startNewsWorker()); // collects news for the agents
startRenderWorker(); // PC side of the split setup (idle until a hosted Studio is configured)

process.on("unhandledRejection", (e: any) => console.error("[unhandledRejection]", e?.message ?? e));
