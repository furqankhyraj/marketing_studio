import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import type {
  Asset,
  Audit,
  Automation,
  Brand,
  BrandBrain,
  CommentLog,
  MusicTrack,
  Post,
  PostStatus,
  RejectionSummary,
} from "../../shared/types.ts";
import { API_BASE, del, get, patch, post, sleep } from "./api.ts";
import {
  assetLine,
  audioText,
  auditText,
  automationLine,
  brandLine,
  commentLine,
  fail,
  ok,
  postDetail,
  postLine,
  safe,
} from "./format.ts";
import {
  DEFAULT_COLORS,
  buildCarouselSpec,
  buildHtmlReelSpec,
  buildReelSpec,
  buildScenes,
  cleanTags,
  fetchBrand,
  mediaResolver,
  validateStyle,
  type StylesResponse,
} from "./specs.ts";

// ---------- shared zod pieces ----------
const brandId = z.string().min(1).describe("Brand id (from list_brands).");
const postId = z.string().min(1).describe("Post id (from list_posts / create_* results).");
const isoDate = z
  .string()
  .describe("ISO 8601 date-time, e.g. 2026-11-14T18:00:00+05:00. Interpreted by the server in the configured timezone.");
const hashtags = z
  .array(z.string())
  .describe("Hashtags without '#', e.g. [\"etsyfinds\",\"handmadejewelry\"]. MAX 5 (Instagram's limit; extras are dropped) — use 3–5 specific niche keywords, not generic tags.");
const cta = z
  .object({
    text: z.string().describe("End-card text, e.g. \"Comment GROW for the free guide\"."),
    keyword: z.string().optional().describe("Comment keyword shown big on the end card, e.g. \"GROW\" (pair with create_automation)."),
  })
  .describe("Final call-to-action end card.");

const sceneSchema = z.object({
  headline: z.string().describe("Big on-screen text. Short: max ~7 words."),
  subtext: z.string().optional().describe("Smaller supporting line."),
  bullets: z.array(z.string()).optional().describe("Optional 2–4 short bullet points."),
  voiceoverText: z
    .string()
    .optional()
    .describe(
      "Narration line for this scene. ALWAYS fill this: the server auto-generates a Google AI Studio (Gemini) voiceover + word-timed captions from it and stretches scene durations to fit the narration (no fallback voice: if Gemini fails the render fails). For Urdu brands (brain.language \"ur\" or \"ur-roman\") write it in Urdu script (e.g. \"آج ہم سیکھیں گے\"; English terms phonetically: AI → \"اے آئی\"). For Arabic (brain.language \"ar\" or language \"ar\") write Modern Standard Arabic in Arabic script.",
    ),
  captionText: z
    .string()
    .optional()
    .describe("Optional caption text when it should differ from voiceoverText, e.g. the Roman Urdu transliteration of Urdu-script narration for brain.language \"ur-roman\". Timings still follow the narration."),
  mediaAssetId: z.string().optional().describe("Id of an uploaded brand asset (image/video) to use as background (see list_assets)."),
  mediaUrl: z.string().optional().describe("Or a direct http(s) URL of an image/video to use as background."),
  durationSec: z.number().min(0.5).max(20).describe("Scene length in seconds (1.5–4 typical; first scene ≤ 2s for the hook)."),
});

const slideSchema = z.object({
  headline: z.string().describe("Slide headline (big text)."),
  body: z.string().optional().describe("Slide body text (1–3 short sentences)."),
  mediaAssetId: z.string().optional().describe("Uploaded brand asset id for a background image."),
  mediaUrl: z.string().optional().describe("Or a direct http(s) image URL."),
});

const platforms = z
  .array(z.enum(["instagram", "youtube", "tiktok"]))
  .min(1)
  .optional()
  .describe("Where this post goes (YouTube and TikTok: reels only, and only if connected). Omit to use the brand's channel switches (video_channels_status). Tell the user the channels before they approve.");

const userConfirmed = z
  .boolean()
  .describe(
    "Must be true, and only after the user has explicitly said yes in this conversation to this exact action. Never set it on your own initiative.",
  );

// ---------- progress helper ----------
type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;

async function progress(extra: Extra, value: number, total: number, message: string) {
  const token = extra?._meta?.progressToken;
  if (token === undefined || !extra.sendNotification) return;
  try {
    await extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: value, total, message } });
  } catch {
    /* ignore */
  }
}

const DONE_STATUSES: PostStatus[] = ["ready", "failed", "approved", "posted", "publishing"];

async function waitForPost(id: string, timeoutSec: number, extra: Extra): Promise<{ post: Post; timedOut: boolean }> {
  const deadline = Date.now() + timeoutSec * 1000;
  let p = await get<Post>(`/posts/${encodeURIComponent(id)}`);
  let tick = 0;
  while (!DONE_STATUSES.includes(p.status)) {
    // A draft that isn't rendering will never finish by itself.
    if (p.status === "draft" && tick > 3) break;
    if (Date.now() >= deadline || extra?.signal?.aborted) return { post: p, timedOut: true };
    await progress(extra, Math.round((p.renderProgress ?? 0) * 100), 100, `${p.status} ${Math.round((p.renderProgress ?? 0) * 100)}%`);
    await sleep(3000);
    tick++;
    p = await get<Post>(`/posts/${encodeURIComponent(id)}`);
  }
  return { post: p, timedOut: false };
}

function mergeBrain(existing: BrandBrain | undefined, partial: Partial<BrandBrain>): BrandBrain {
  const base: BrandBrain = existing ?? {
    summary: "",
    products: [],
    audience: "",
    voice: "",
    niche: "",
    colors: { ...DEFAULT_COLORS },
    claimsToAvoid: [],
    differentiators: [],
    ctas: [],
    keywords: [],
    contentPillars: [],
  };
  const merged: BrandBrain = { ...base, ...stripUndefined(partial) } as BrandBrain;
  merged.colors = { ...base.colors, ...stripUndefined(partial.colors ?? {}) };
  if (partial.fonts) merged.fonts = { ...(base.fonts ?? {}), ...stripUndefined(partial.fonts) };
  return merged;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

const READY_HINT =
  "Next: call wait_for_render, then show the user the video/thumbnail URL and ask for approval. Do NOT approve or publish without the user's explicit yes.";

export function registerTools(server: McpServer) {
  // ================= Brands =================
  server.registerTool(
    "list_brands",
    {
      title: "List brands",
      description: "List all brands in Social MCP Studio with their ids, analysis status and Instagram connection state. Start here.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    safe(async () => {
      const brands = await get<Brand[]>("/brands");
      if (!brands.length) return ok("No brands yet. Create one with create_brand (name + website and/or description).", []);
      return ok(`${brands.length} brand(s):\n${brands.map(brandLine).join("\n")}`, brands.map(({ brain, ...b }) => ({ ...b, hasBrain: !!brain })));
    }),
  );

  server.registerTool(
    "get_brand",
    {
      title: "Get brand (with brain)",
      description:
        "Get one brand including its brand brain (summary, products, audience, voice, colors, logo, CTAs, keywords, content pillars, best posting times, claims to avoid). Read this before writing any content for the brand.",
      inputSchema: { brandId },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId }) => {
      const b = await fetchBrand(brandId);
      const br = b.brain;
      const rej = await get<RejectionSummary>(`/brands/${encodeURIComponent(brandId)}/rejections`).catch(() => undefined);
      const text = [
        brandLine(b),
        br
          ? [
              `Summary: ${br.summary}`,
              `Niche: ${br.niche} | Audience: ${br.audience}`,
              `Voice: ${br.voice}`,
              `Products: ${br.products.join(", ")}`,
              `Pillars: ${br.contentPillars.join(", ")}`,
              `CTAs: ${br.ctas.join(" / ")}`,
              `Claims to avoid: ${br.claimsToAvoid.join("; ") || "-"}`,
              `Best times: ${br.bestTimes?.join(", ") || "-"}`,
              `Language: ${br.language || "en"}${br.voiceId ? ` (voice ${br.voiceId})` : ""}${/^ar/i.test(br.language ?? "") ? " — write voiceoverText, headlines and caption in Modern Standard Arabic (Arabic script)" : ""}${/^ur/i.test(br.language ?? "") ? " — write voiceoverText in Urdu script" + (/roman/i.test(br.language ?? "") ? ", headlines + captionText in Roman Urdu" : ", headlines in Urdu script") : ""}`,
              `Colors: ${Object.entries(br.colors).map(([k, v]) => `${k} ${v}`).join(", ")}`,
              ...(br.wordsWeKeep?.length ? [`Words we keep (never suggest replacing): ${br.wordsWeKeep.join(", ")}`] : []),
              ...(br.voiceProfile?.approvedAt ? [`Own voice (approved, from their reels): uses ${br.voiceProfile.wordsUsed.slice(0, 10).join(", ") || "-"}; never says ${br.voiceProfile.wordsNeverSaid.slice(0, 10).join(", ") || "-"}${br.voiceProfile.pace ? `; pace ${br.voiceProfile.pace}` : ""}${br.voiceProfile.wordsPerSec ? ` (${br.voiceProfile.wordsPerSec} words/s)` : ""}`] : []),
            ].join("\n")
          : "No brand brain yet — run analyze_brand (or fill it with update_brand_brain).",
        ...(rej?.total
          ? [
              `Rejected by the owner (${rej.total}): ${rej.byReason.map((r) => `${r.label} ×${r.count}`).join(", ")}. Don't repeat these:`,
              ...rej.recent.slice(0, 8).map((r) => `  - "${r.title}" (${r.type}${r.style ? `, ${r.style}` : ""}${r.musicMood ? `, ${r.musicMood} music` : ""}): ${r.reasons.join(", ")}${r.note ? ` — ${r.note}` : ""}`),
            ]
          : []),
      ].join("\n");
      return ok(text, b);
    }),
  );

  server.registerTool(
    "voice_profile",
    {
      title: "Voice profile from the owner's own reels",
      description:
        "How the owner really talks, learned from up to 3 of their own videos in the brand library: words they use, words they never say, pace (measured words per second), sample lines. action 'get' shows the approved profile and any draft; action 'draft' transcribes the given library videos (assetIds, 3 works best; runs in the background on the PC, call 'get' to follow it) or uses pasted transcripts. A draft is used nowhere until the owner edits and approves it in Studio → Brand Brain → Your voice; this tool cannot approve it. Numbers and results are never taken from transcripts. A hosted Studio can't transcribe (it needs the PC); pass transcripts there.",
      inputSchema: {
        brandId,
        action: z.enum(["get", "draft"]).default("get"),
        assetIds: z.array(z.string()).max(3).optional().describe("Up to 3 video asset ids from the brand library (list_assets)."),
        transcripts: z.array(z.string()).max(3).optional().describe("Instead of videos: the words of up to 3 of the owner's reels."),
      },
    },
    safe(async ({ brandId, action, assetIds, transcripts }) => {
      type VP = { wordsUsed: string[]; wordsNeverSaid: string[]; emoji: string[]; pace?: string; wordsPerSec?: number; sampleLines: string[]; excerpts: string[]; approvedAt?: string };
      type View = { approved: VP | null; draft: VP | null; job: { state: string; step: string; error?: string } | null; hosted?: boolean; hostedNote?: string };
      const path = `/brands/${encodeURIComponent(brandId)}/voice-profile`;
      const r =
        action === "draft"
          ? await post<View>(`${path}/draft`, stripUndefined({ assetIds, transcripts }))
          : await get<View>(path);
      const show = (label: string, v: VP | null) =>
        v
          ? [
              `${label}:`,
              `  uses: ${v.wordsUsed.join(", ") || "-"}`,
              `  never says: ${v.wordsNeverSaid.join(", ") || "-"}`,
              `  pace: ${v.pace ?? "-"}${v.wordsPerSec ? ` (${v.wordsPerSec} words/s measured)` : ""}`,
              ...(v.sampleLines.length ? [`  sample lines: ${v.sampleLines.map((l) => `"${l}"`).join(" ")}`] : []),
            ].join("\n")
          : `${label}: none`;
      const job = r.job ? `Job: ${r.job.state}, ${r.job.step}${r.job.error ? ` (${r.job.error})` : ""}` : "";
      return ok(
        [show("Approved (used by the planner, hooks and captions)", r.approved), show("Draft (waiting for the owner to approve in Brand Brain)", r.draft), job, r.hostedNote ?? ""].filter(Boolean).join("\n"),
        r,
      );
    }),
  );

  server.registerTool(
    "create_brand",
    {
      title: "Create brand",
      description:
        "Create a new brand. If a website or description is given, the server starts building the brand brain in the background — follow with analyze_brand to wait for it.",
      inputSchema: {
        name: z.string().min(1).describe("Brand / business name."),
        website: z.string().optional().describe("Website or shop URL (e.g. Etsy shop URL)."),
        instagramHandle: z.string().optional().describe("Instagram handle, with or without @."),
        driveLink: z.string().optional().describe("Optional Google Drive folder link with brand media."),
        description: z.string().optional().describe("What the business does, in the user's words."),
      },
    },
    safe(async (args) => {
      const b = await post<Brand>("/brands", stripUndefined(args));
      return ok(`Created brand ${b.name} (id: ${b.id}). Analysis: ${b.analysisStatus}. Next: analyze_brand to wait for / build the brand brain.`, b);
    }),
  );

  server.registerTool(
    "analyze_brand",
    {
      title: "Analyze brand (build brand brain)",
      description:
        "Scrape the brand's website/description and build its brand brain. Starts analysis if not already running and waits up to ~90s for it to finish.",
      inputSchema: {
        brandId,
        restart: z.boolean().optional().describe("Force a fresh analysis even if one already finished (default: true unless already running)."),
      },
    },
    safe(async ({ brandId, restart }, extra: Extra) => {
      let b = await fetchBrand(brandId);
      if (b.analysisStatus !== "running" && restart !== false) {
        b = await post<Brand>(`/brands/${encodeURIComponent(brandId)}/analyze`);
      }
      const deadline = Date.now() + 90_000;
      let i = 0;
      while (b.analysisStatus === "running" && Date.now() < deadline) {
        await progress(extra, i, 30, "analyzing brand…");
        await sleep(3000);
        i++;
        b = await fetchBrand(brandId);
      }
      if (b.analysisStatus === "running")
        return ok(`Analysis still running after 90s for ${b.name}. Call analyze_brand again with restart=false to keep waiting, or get_brand later.`, { id: b.id, analysisStatus: b.analysisStatus });
      if (b.analysisStatus === "failed") return fail(`Analysis failed for ${b.name}: ${b.analysisError ?? "unknown error"}`);
      return ok(`Brand brain ready for ${b.name}.\n${b.brain?.summary ?? ""}`, b.brain);
    }),
  );

  const colorsSchema = z
    .object({
      primary: z.string().optional(),
      secondary: z.string().optional(),
      accent: z.string().optional(),
      background: z.string().optional(),
      text: z.string().optional(),
    })
    .describe("Hex colors, e.g. {primary:\"#1E3A8A\"}");

  server.registerTool(
    "update_brand_brain",
    {
      title: "Update brand brain",
      description:
        "Merge a partial update into the brand brain (fields you pass replace those fields; colors/fonts are merged key by key; everything else is kept). Use to fix voice, colors, CTAs, keywords, best times, etc.",
      inputSchema: {
        brandId,
        brain: z
          .object({
            summary: z.string().optional(),
            products: z.array(z.string()).optional(),
            audience: z.string().optional(),
            voice: z.string().optional(),
            niche: z.string().optional(),
            colors: colorsSchema.optional(),
            fonts: z.object({ heading: z.string().optional(), body: z.string().optional() }).optional(),
            logoUrl: z.string().optional(),
            claimsToAvoid: z.array(z.string()).optional(),
            differentiators: z.array(z.string()).optional(),
            ctas: z.array(z.string()).optional(),
            keywords: z.array(z.string()).optional(),
            contentPillars: z.array(z.string()).optional(),
            competitors: z.array(z.string()).optional(),
            bestTimes: z.array(z.string()).optional().describe("e.g. [\"Tue 18:00\",\"Thu 12:30\"] local time"),
            language: z
              .enum(["en", "ur", "ur-roman", "ar"])
              .optional()
              .describe("Posting language: en = English; ur = Urdu script (Urdu voice + Lateef captions); ur-roman = Urdu voice with Roman Urdu on-screen text; ar = Modern Standard Arabic (Arabic voice ar_kareem + Naskh captions)."),
            voiceId: z
              .string()
              .optional()
              .describe("Optional narration voice for this brand: a Google AI Studio voice id \"gemini:<Name>\" (see list_voices; default gemini:Algenib). \"\" = default."),
          })
          .describe("Partial brand brain."),
      },
    },
    safe(async ({ brandId, brain }) => {
      const b = await fetchBrand(brandId);
      const merged = mergeBrain(b.brain, brain as Partial<BrandBrain>);
      const updated = await patch<Brand>(`/brands/${encodeURIComponent(brandId)}`, { brain: merged });
      return ok(`Updated brand brain for ${updated.name} (fields: ${Object.keys(brain).join(", ")}).`, updated.brain);
    }),
  );

  // ================= Assets & stock =================
  server.registerTool(
    "upload_asset",
    {
      title: "Upload a file as brand asset",
      description:
        "Add an image/video/audio file to the brand's media library and get its asset id (for scene mediaAssetId or create_photo_post). " +
        "Give `path` for a file on the computer this MCP server runs on: it works with a local Studio and with a hosted Studio (the file is sent up, ≤ 30 MB). " +
        "Or give `data` (base64 or a data: URL, ≤ 30 MB) plus `name` with its extension. For a file at a public https link use add_asset_from_url instead.",
      inputSchema: {
        brandId,
        path: z.string().min(1).optional().describe("Absolute file path on this computer, e.g. /Users/me/Designs/hadith-12.png"),
        data: z.string().min(1).optional().describe("Base64 file contents (or a data: URL). Use with name."),
        name: z.string().min(1).optional().describe("File name with extension, e.g. hadith-12.png (required with data)."),
      },
    },
    safe(async ({ brandId, path: p, data, name }) => {
      const b = encodeURIComponent(brandId);
      if (data) {
        if (!name) return fail("name (with a file extension) is required with data");
        const a = await post<Asset>(`/brands/${b}/assets/base64`, { name, data }, 180_000);
        return ok(`Uploaded asset:\n${assetLine(a)}`, a);
      }
      if (!p) return fail("Give path (a file on this computer), or data + name. For a public https link use add_asset_from_url.");
      const abs = path.resolve(p);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile())
        return fail(`File not found here: ${abs}. If the file is on another computer, upload it with add_asset_from_url (public https link) or data + name.`);
      const localApi = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(API_BASE);
      if (localApi) {
        const a = await post<Asset>(`/brands/${b}/assets/from-path`, { path: abs });
        return ok(`Uploaded asset:\n${assetLine(a)}`, a);
      }
      // hosted Studio: the server can't read this computer's disk, so send the bytes
      const size = fs.statSync(abs).size;
      if (size > 30 * 1024 * 1024) return fail(`${path.basename(abs)} is ${Math.round(size / 1048576)} MB; the hosted Studio takes up to 30 MB this way. Use add_asset_from_url with a public https link, or the Library page in the browser.`);
      const a = await post<Asset>(`/brands/${b}/assets/base64`, { name: path.basename(abs), data: fs.readFileSync(abs).toString("base64") }, 180_000);
      return ok(`Uploaded asset:\n${assetLine(a)}`, a);
    }),
  );

  server.registerTool(
    "add_asset_from_url",
    {
      title: "Add media from a public link",
      description:
        "Download an image/video/audio file from a public https link into the brand's media library (≤ 40 MB) and get its asset id. Works with a hosted Studio. Only public internet addresses are allowed.",
      inputSchema: {
        brandId,
        url: z.string().url().describe("Public https link to the file itself (not a web page)."),
        name: z.string().optional().describe("Optional file name to show in the library, e.g. eid-post.png"),
      },
    },
    safe(async ({ brandId, url, name }) => {
      const a = await post<Asset>(`/brands/${encodeURIComponent(brandId)}/assets/from-url`, { url, name }, 180_000);
      return ok(`Added asset:\n${assetLine(a)}`, a);
    }),
  );

  server.registerTool(
    "list_assets",
    {
      title: "List brand assets",
      description: "List the brand's uploaded media (images, videos, audio) with ids and URLs.",
      inputSchema: { brandId, kind: z.enum(["image", "video", "audio"]).optional() },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId, kind }) => {
      let assets = await get<Asset[]>(`/brands/${encodeURIComponent(brandId)}/assets`);
      if (kind) assets = assets.filter((a) => a.kind === kind);
      if (!assets.length) return ok("No assets. Use upload_asset (local file) or search_stock + add_stock_asset.", []);
      return ok(`${assets.length} asset(s):\n${assets.map(assetLine).join("\n")}`, assets);
    }),
  );

  server.registerTool(
    "search_stock",
    {
      title: "Search free stock footage/images",
      description:
        "Search free portrait stock videos or images (Pexels/Pixabay; needs an API key in Settings). Use add_stock_asset to import one into the brand library before using it in a scene.",
      inputSchema: {
        query: z.string().min(1).describe("Search terms, e.g. \"handmade jewelry closeup\"."),
        kind: z.enum(["video", "image"]).default("video"),
      },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ query, kind }) => {
      const res = await get<unknown>("/stock", { query, kind, orientation: "portrait" });
      const items = (Array.isArray(res) ? res : ((res as { results?: unknown[]; items?: unknown[] })?.results ?? (res as { items?: unknown[] })?.items ?? [])) as {
        id: string; kind: string; url: string; previewUrl: string; width: number; height: number; credit: string; source: string;
      }[];
      if (!items.length) return ok(`No ${kind} results for "${query}".`, res);
      return ok(
        `${items.length} ${kind} result(s) for "${query}":\n` +
          items.map((x) => `- ${x.id} ${x.width}x${x.height} ${x.source} (${x.credit}) url: ${x.url} preview: ${x.previewUrl}`).join("\n"),
        items,
      );
    }),
  );

  server.registerTool(
    "add_stock_asset",
    {
      title: "Import stock item into brand assets",
      description: "Download a stock video/image URL (from search_stock) into the brand's media library. Returns an asset id usable as mediaAssetId.",
      inputSchema: { brandId, url: z.string().url().describe("The stock item's url from search_stock."), kind: z.enum(["video", "image"]) },
    },
    safe(async ({ brandId, url, kind }) => {
      const a = await post<Asset>(`/brands/${encodeURIComponent(brandId)}/assets/from-stock`, { url, kind }, 300_000);
      return ok(`Imported stock asset:\n${assetLine(a)}`, a);
    }),
  );

  server.registerTool(
    "list_voices",
    {
      title: "List voiceover voices",
      description: "List the Google AI Studio (Gemini TTS) voices available for auto-voiceover (the active voice is set in app Settings).",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    safe(async () => {
      const voices = await get<{ id: string; name: string; gender: string; accent: string }[] | { voices: { id: string; name: string; gender: string; accent: string }[] }>("/voices");
      const list = Array.isArray(voices) ? voices : (voices.voices ?? []);
      return ok(`${list.length} voice(s):\n${list.map((v) => `- ${v.id}: ${v.name} (${v.gender}, ${v.accent})`).join("\n")}`, voices);
    }),
  );

  // ================= Music =================
  server.registerTool(
    "list_music",
    {
      title: "List background music",
      description:
        "List background-music tracks: built-in royalty-free tracks (one per mood: calm, lofi, upbeat, inspiring, cinematic, playful, elegant, focus), files in data/music/library and audio assets uploaded to the brand. With auto-music on (default), every reel/story gets a mood-matched track automatically; use set_post_music to change or remove it.",
      inputSchema: { brandId: z.string().optional().describe("Also list this brand's uploaded audio assets (omit = all brands).") },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId }) => {
      const tracks = await get<MusicTrack[]>(`/music${brandId ? `?brandId=${encodeURIComponent(brandId)}` : ""}`);
      const line = (t: MusicTrack) =>
        `- ${t.id}: ${t.name}${t.mood ? ` [${t.mood}]` : ""} (${t.source}${t.durationSec ? `, ${Math.round(t.durationSec)}s` : ""})${t.credit ? ` — credit: ${t.credit}` : ""}`;
      return ok(`${tracks.length} track(s):\n${tracks.map(line).join("\n")}`, tracks);
    }),
  );

  server.registerTool(
    "set_post_music",
    {
      title: "Set or remove a post's music",
      description:
        "Change the background music of a reel/story: a trackId from list_music, \"auto\" (mood-matched pick), or null to remove music (auto-music will then leave the post silent apart from the voice). Music is mixed under the voiceover and ducked while speaking. With render=true the audio of the existing video is re-mixed in seconds (or the post is re-rendered if needed).",
      inputSchema: {
        postId,
        trackId: z.string().nullable().optional().describe('Track id (e.g. "builtin:elegant"), "auto", or null to remove music. Omit to change only the volume.'),
        volume: z.number().min(0).max(1).optional().describe("Music level relative to the voice, 0–1 (default from Settings, 0.3)."),
        render: z.boolean().optional().describe("Apply now: re-mix/re-render the video (default false: applies on the next render)."),
      },
    },
    safe(async ({ postId, trackId, volume, render }) => {
      const p = await post<Post>(`/posts/${encodeURIComponent(postId)}/music`, stripUndefined({ trackId, volume, render }));
      const m = (p.spec as { music?: { trackId?: string; src: string; volume?: number } }).music;
      const what = m ? `Music: ${m.trackId ?? m.src}${m.volume !== undefined ? ` at ${Math.round(m.volume * 100)}%` : ""}` : "Music removed";
      return ok(`${what}.\n${postLine(p)}${render ? "\n\nIf the status is rendering, call wait_for_render." : ""}`, slimPost(p));
    }),
  );

  // ================= Audit =================
  server.registerTool(
    "run_audit",
    {
      title: "Run growth audit",
      description: "Run a growth audit for the brand (strengths, weaknesses, opportunities, first 3 reels to make). Takes up to ~30–60s.",
      inputSchema: { brandId },
    },
    safe(async ({ brandId }) => {
      const a = await post<Audit>(`/brands/${encodeURIComponent(brandId)}/audit`, {}, 240_000);
      return ok(auditText(a), a);
    }),
  );

  server.registerTool(
    "get_latest_audit",
    {
      title: "Get latest audit",
      description: "Get the most recent growth audit for the brand.",
      inputSchema: { brandId },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId }) => {
      const list = await get<Audit[]>(`/brands/${encodeURIComponent(brandId)}/audits`);
      if (!list.length) return ok("No audits yet — run run_audit.", null);
      return ok(auditText(list[0]), list[0]);
    }),
  );

  // ================= Styles / templates =================
  server.registerTool(
    "list_styles",
    {
      title: "List styles",
      description: "List reel/carousel/story visual styles and caption styles (ids to pass as style / captionStyle), plus HyperFrames HTML templates.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    safe(async () => {
      const s = await get<StylesResponse>("/styles");
      const text = [
        `Styles (${s.styles.length}):`,
        ...s.styles.map((x) => `- ${x.id}: ${x.name} — ${x.description} [${x.supports.join("/")}] ${x.tags?.length ? `(${x.tags.join(", ")})` : ""}`),
        "",
        `Caption styles (${s.captionStyles.length}):`,
        ...s.captionStyles.map((c) => `- ${c.id}: ${c.name} — ${c.description}`),
        ...(s.htmlTemplates?.length
          ? ["", `HTML templates (HyperFrames, ${s.htmlTemplates.length}):`, ...s.htmlTemplates.map((t) => `- ${t.id}: ${t.name} — ${t.description}`)]
          : []),
      ].join("\n");
      return ok(text, s);
    }),
  );

  server.registerTool(
    "list_html_templates",
    {
      title: "List HyperFrames HTML templates",
      description: "List the brand-able HyperFrames (HTML + GSAP) reel templates for create_reel_from_html_template.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    safe(async () => {
      const s = await get<StylesResponse>("/styles");
      const t = s.htmlTemplates ?? [];
      if (!t.length) return ok("No HTML templates available (HyperFrames engine not installed on the server?).", []);
      return ok(`${t.length} HTML template(s):\n${t.map((x) => `- ${x.id}: ${x.name} — ${x.description}${x.tags?.length ? ` (${x.tags.join(", ")})` : ""}`).join("\n")}`, t);
    }),
  );

  // ================= Planning & creation =================
  server.registerTool(
    "plan_content",
    {
      title: "Plan content",
      description:
        "Let the server auto-plan draft posts for the brand (scheduled at the brand's best times) and queue renders. Good for a quick batch; for higher-quality custom content write it yourself with create_reel / create_carousel / create_story.",
      inputSchema: {
        brandId,
        reels: z.number().int().min(0).max(20).optional().describe("Number of reels (default 3)."),
        carousels: z.number().int().min(0).max(20).optional(),
        stories: z.number().int().min(0).max(20).optional(),
        images: z.number().int().min(0).max(20).optional().describe("Single-image feed posts (designed 4:5 graphics: tip, quote, poll, product, fact…). For one specific image post use create_image_post."),
        startDate: isoDate.optional().describe("First day to schedule from (ISO)."),
        render: z.boolean().optional().describe("Queue renders right away (default true)."),
      },
    },
    safe(async ({ brandId, render, ...rest }) => {
      const posts = await post<Post[]>(`/brands/${encodeURIComponent(brandId)}/plan`, { ...stripUndefined(rest), render: render ?? true }, 300_000);
      return ok(`Planned ${posts.length} post(s):\n${posts.map(postLine).join("\n")}\n\n${READY_HINT}`, posts.map(slimPost));
    }),
  );

  server.registerTool(
    "create_reel",
    {
      title: "Create reel (Remotion)",
      description: [
        "Write a full Instagram reel yourself and queue its render. The brand's colors, name, handle and logo are filled in automatically from the brand brain.",
        "Guidelines: scene 1 is a selling hook with the proof visible (≤2s): show, don't explain; 4–7 scenes, each showing one thing; short on-screen headlines. Numbered lists and open loops are options, not the default.",
        "Keep narration short: voiceoverText where a voice helps (the server auto-generates a Google AI Studio voiceover + word-timed captions from it and fits scene durations to the narration); leave it empty on scenes the pictures and music carry. ALWAYS set captionStyle (see list_styles).",
        "End with one clear cta that has a comment keyword (e.g. \"Comment GROW\") and create a matching automation.",
        "Respect the brand brain's voice and claimsToAvoid. Read the social-mcp://guides/reelspec resource for the full guide.",
        "Before creating: run score_hook on the hook (aim for 7+) and lint_copy on the caption + narration. For reach, add an opener (fakeout, loading, or beads for dhikr content).",
      ].join(" "),
      inputSchema: {
        brandId,
        title: z.string().describe("Internal title for the post."),
        hook: z.string().describe("The scroll-stopping hook line (also scene 1 headline usually)."),
        caption: z.string().describe("Instagram caption WITHOUT hashtags."),
        hashtags,
        style: z.string().describe("Style id from list_styles (must support reel)."),
        captionStyle: z.string().optional().describe("Caption style id from list_styles — always set one for burned-in captions."),
        scenes: z.array(sceneSchema).min(1).max(15).describe("4–7 scenes recommended."),
        language: z.enum(["en", "ur", "ur-roman", "ar"]).optional().describe("Language of THIS post (overrides the brand's): en, ur (Urdu script), ur-roman, ar (Modern Standard Arabic — Arabic voice + Naskh captions; write voiceoverText and headlines in Arabic script)."),
        cta: cta.optional(),
        musicUrl: z.string().optional().describe("Optional http(s) URL of background music."),
        opener: openerSchema.optional(),
        soundEffects: z.boolean().optional().describe("Whooshes on scene changes, ticks/impact on the opener, a pop on the end card. Default true; false = none."),
        scheduledAt: isoDate.optional().describe("Proposed publish time. Posting still requires the user's approval."),
      },
    },
    safe(async (a) => createReelLike("reel", a)),
  );

  server.registerTool(
    "create_story",
    {
      title: "Create story (Remotion)",
      description:
        "Write an Instagram story (9:16 video, 1–4 short scenes, ~5–15s total) and queue its render. Brand styling is filled in automatically. Fill voiceoverText per scene and set captionStyle as for reels.",
      inputSchema: {
        brandId,
        title: z.string(),
        hook: z.string().optional(),
        caption: z.string().optional().describe("Optional (stories have no caption on IG, kept for reference)."),
        hashtags: hashtags.optional(),
        style: z.string().describe("Style id from list_styles (must support story)."),
        captionStyle: z.string().optional(),
        scenes: z.array(sceneSchema).min(1).max(6),
        language: z.enum(["en", "ur", "ur-roman", "ar"]).optional().describe("Language of THIS post (overrides the brand's): en, ur (Urdu script), ur-roman, ar (Modern Standard Arabic — Arabic voice + Naskh captions; write voiceoverText and headlines in Arabic script)."),
        cta: cta.optional(),
        musicUrl: z.string().optional(),
        scheduledAt: isoDate.optional(),
      },
    },
    safe(async (a) => createReelLike("story", { ...a, hook: a.hook ?? a.title, caption: a.caption ?? "", hashtags: a.hashtags ?? [] })),
  );

  server.registerTool(
    "create_carousel",
    {
      title: "Create carousel",
      description:
        "Write an Instagram carousel (2–10 slides, 1080x1350) and queue its render to PNGs. Slide 1 = hook, middle slides = value, last slide = CTA. Brand styling is automatic.",
      inputSchema: {
        brandId,
        title: z.string(),
        hook: z.string().optional(),
        caption: z.string().describe("Instagram caption WITHOUT hashtags."),
        hashtags,
        style: z.string().describe("Style id from list_styles that supports carousel."),
        slides: z.array(slideSchema).min(2).max(10),
        scheduledAt: isoDate.optional(),
      },
    },
    safe(async (a) => {
      const err = await validateStyle(a.style, "carousel").catch(() => undefined);
      if (err) return fail(err);
      const brand = await fetchBrand(a.brandId);
      const spec = await buildCarouselSpec({ brand, style: a.style, slides: a.slides });
      const p = await post<Post>("/posts", {
        brandId: a.brandId,
        type: "carousel",
        title: a.title,
        hook: a.hook ?? a.slides[0].headline,
        caption: a.caption,
        hashtags: cleanTags(a.hashtags),
        spec,
        scheduledAt: a.scheduledAt,
        render: true,
      });
      return ok(`Created carousel (${spec.slides.length} slides):\n${postLine(p)}\n\n${READY_HINT}`, slimPost(p));
    }),
  );

  server.registerTool(
    "create_html_reel",
    {
      title: "Create reel from custom HTML (HyperFrames)",
      description:
        "Author a fully custom reel as a HyperFrames HTML+GSAP composition (1080x1920, 30fps) and queue its render. Read the social-mcp://guides/hyperframes resource first. Assets listed here are downloaded next to index.html and referenced as ./assets/<name>.",
      inputSchema: {
        brandId,
        html: z.string().min(20).describe("Full index.html contents of the HyperFrames composition."),
        durationSec: z.number().min(1).max(90),
        title: z.string(),
        hook: z.string(),
        caption: z.string().describe("Instagram caption WITHOUT hashtags."),
        hashtags,
        assets: z
          .array(z.object({ name: z.string().describe("File name, e.g. product.jpg"), src: z.string().describe("http(s) URL (e.g. an asset url from list_assets)") }))
          .optional(),
        type: z.enum(["reel", "story"]).optional().describe("Default reel."),
        scheduledAt: isoDate.optional(),
      },
    },
    safe(async (a) => {
      const brand = await fetchBrand(a.brandId);
      const spec = buildHtmlReelSpec({ brand, html: a.html, durationSec: a.durationSec, assets: a.assets });
      const p = await post<Post>("/posts", {
        brandId: a.brandId,
        type: a.type ?? "reel",
        title: a.title,
        hook: a.hook,
        caption: a.caption,
        hashtags: cleanTags(a.hashtags),
        spec,
        scheduledAt: a.scheduledAt,
        render: true,
      });
      return ok(`Created HTML reel:\n${postLine(p)}\n\n${READY_HINT}`, slimPost(p));
    }),
  );

  server.registerTool(
    "create_reel_from_html_template",
    {
      title: "Create reel from HyperFrames template",
      description:
        "Build a reel from a brand-able HyperFrames HTML template (see list_html_templates) with your scenes and CTA; the server brands it and queues the render. Fill voiceoverText on scenes.",
      inputSchema: {
        brandId,
        templateId: z.string().describe("Template id from list_html_templates."),
        scenes: z.array(sceneSchema).min(1).max(15),
        cta: cta.optional(),
        title: z.string().optional(),
        hook: z.string().optional(),
        caption: z.string().optional(),
        hashtags: hashtags.optional(),
        scheduledAt: isoDate.optional(),
      },
    },
    safe(async (a) => {
      const scenes = await buildScenes(a.brandId, a.scenes);
      const p = await post<Post>(
        `/brands/${encodeURIComponent(a.brandId)}/html-reel-from-template`,
        stripUndefined({
          templateId: a.templateId,
          scenes,
          cta: a.cta,
          title: a.title,
          hook: a.hook,
          caption: a.caption,
          hashtags: a.hashtags ? cleanTags(a.hashtags) : undefined,
          scheduledAt: a.scheduledAt,
          render: true,
        }),
      );
      return ok(`Created reel from template ${a.templateId}:\n${postLine(p)}\n\n${READY_HINT}`, slimPost(p));
    }),
  );

  // ================= Posts =================
  server.registerTool(
    "list_posts",
    {
      title: "List posts",
      description: "List posts, optionally filtered by brand, status (draft, rendering, ready, changes_requested, approved, publishing, posted, failed) and type.",
      inputSchema: {
        brandId: brandId.optional(),
        status: z.enum(["draft", "rendering", "ready", "changes_requested", "approved", "publishing", "posted", "failed"]).optional(),
        type: z.enum(["reel", "carousel", "story", "image"]).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    safe(async (q) => {
      const posts = await get<Post[]>("/posts", q);
      if (!posts.length) return ok("No posts match.", []);
      return ok(`${posts.length} post(s):\n${posts.map(postLine).join("\n")}`, posts.map(slimPost));
    }),
  );

  server.registerTool(
    "get_post",
    {
      title: "Get post",
      description: "Get one post with full details, its render spec, rendered media URLs and status.",
      inputSchema: { postId },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ postId }) => {
      const p = await get<Post>(`/posts/${encodeURIComponent(postId)}`);
      return ok(postDetail(p), p);
    }),
  );

  server.registerTool(
    "wait_for_render",
    {
      title: "Wait for render",
      description:
        "Poll a post until its render is ready or failed (default timeout 300s). Then show the user the media URL and ask whether to approve, change, or skip it.",
      inputSchema: { postId, timeoutSec: z.number().int().min(5).max(1800).default(300) },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ postId, timeoutSec }, extra: Extra) => {
      const { post: p, timedOut } = await waitForPost(postId, timeoutSec ?? 300, extra);
      if (timedOut) {
        // hosted Studio: renders are done by a separate PC, which may be switched off
        const h = await get<{ render?: { mode?: string; workerOnline?: boolean } }>("/health").catch(() => undefined);
        if (h?.render?.mode === "remote" && !h.render.workerOnline)
          return ok(`Queued, not started: the render PC is offline. The post renders by itself when that PC is switched on with the Studio running. Tell the user; do not keep waiting.\n${postLine(p)}`, slimPost(p));
        return ok(`Still ${p.status} after ${timeoutSec}s (${Math.round((p.renderProgress ?? 0) * 100)}%). Call wait_for_render again.\n${postLine(p)}`, slimPost(p));
      }
      if (p.status === "failed") return fail(`Render failed for ${p.id}: ${p.error ?? "unknown error"}`);
      if (p.status === "draft") return ok(`Post ${p.id} is a draft and is not rendering. Use update_post with render or ask the server to render it.\n${postLine(p)}`, slimPost(p));
      const audioFailed = (p.type === "reel" || p.type === "story") && p.audioReview?.revision === p.revision && (p.audioReview.status === "fail" || p.audioReview.status === "error");
      return ok(
        audioFailed
          ? `${postDetail(p)}\n\nThe sound check failed, so this reel can't be approved yet. Fix what it lists (narration text, music with set_post_music, levels) and render again, then wait_for_render. Don't ask the user to approve it as it is.`
          : `${postDetail(p)}\n\nShow the user the media above and ask: approve (and when), request a change, or skip. Only call approve_post after an explicit yes.`,
        slimPost(p),
      );
    }),
  );

  server.registerTool(
    "audio_review",
    {
      title: "Audio check",
      description:
        "The audio reviewer's verdict on a rendered reel or story: whisper compares the voiceover with the script (any language), the levels are checked (about -14 LUFS, no clipping, voice clearly above the music, no long silence) and CLAP tags the music's mood and energy against the reel's mood, with better tracks from the library. It runs on every render; reels that fail can't be approved or published. Call it before asking the user to approve a reel, and fix what it lists first.",
      inputSchema: { postId },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ postId }) => {
      const r = await get<{ post: Post; blocked: string | null }>(`/posts/${encodeURIComponent(postId)}/audio-review`);
      const text = audioText(r.post) || "This post has no sound check (only reels and stories are checked).";
      return ok(`${text}${r.blocked ? `\n\nBlocked: ${r.blocked}` : ""}`, r.post.audioReview ?? null);
    }),
  );

  server.registerTool(
    "request_change",
    {
      title: "Request change",
      description: "Send revision feedback for a post (e.g. \"make the hook punchier, use green\"); the server revises the spec and re-renders. Then use wait_for_render.",
      inputSchema: { postId, text: z.string().min(1).describe("What to change, in plain words.") },
    },
    safe(async ({ postId, text }) => {
      const p = await post<Post>(`/posts/${encodeURIComponent(postId)}/change`, { text }, 180_000);
      return ok(`Change requested — ${postLine(p)}\nNext: wait_for_render.`, slimPost(p));
    }),
  );

  server.registerTool(
    "update_post",
    {
      title: "Update post",
      description:
        "Edit a post's title, hook, caption, hashtags, search words (seo), schedule, or full spec (pass the complete spec object from get_post, modified). Set rerender=true to re-render after a spec change. Editing an APPROVED post sends it back to 'ready' (needs the user's approval again): approval is tied to the exact words, media and time that were approved.",
      inputSchema: {
        postId,
        title: z.string().optional(),
        hook: z.string().optional(),
        caption: z.string().optional(),
        hashtags: hashtags.optional(),
        seo: z
          .object({
            keyword: z.string().max(60).optional().describe("Main search phrase as people type it (Urdu brands: Roman Urdu, e.g. 'nazar ki dua')."),
            alt: z.array(z.string().max(60)).max(3).optional().describe("Other ways people search it (English, Urdu script)."),
            ytTitle: z.string().max(100).optional().describe("YouTube Shorts title, if the hook isn't a good one."),
          })
          .optional()
          .describe("Search words: any the caption doesn't say are added on their own line above the hashtags; the keyword leads the YouTube Shorts title. See get_keyword_bank."),
        scheduledAt: isoDate.optional(),
        spec: z.record(z.string(), z.unknown()).optional().describe("Complete replacement ReelSpec / CarouselSpec / HtmlReelSpec."),
        rerender: z.boolean().optional().describe("Queue a re-render after updating (default: true if spec changed)."),
      },
    },
    safe(async ({ postId, rerender, hashtags, ...rest }) => {
      const body = stripUndefined({ ...rest, hashtags: hashtags ? cleanTags(hashtags) : undefined });
      let p = await patch<Post>(`/posts/${encodeURIComponent(postId)}`, body);
      if (rerender ?? !!rest.spec) p = await post<Post>(`/posts/${encodeURIComponent(postId)}/render`);
      return ok(`Updated:\n${postLine(p)}${(rerender ?? !!rest.spec) ? "\nRe-render queued — use wait_for_render." : ""}`, slimPost(p));
    }),
  );

  server.registerTool(
    "approve_post",
    {
      title: "Approve post (schedule)",
      description:
        "Approve a rendered post so it auto-publishes at scheduledAt (or the next best time slot) to Instagram and, for reels, to YouTube Shorts / TikTok when the brand has them connected and switched on (or exactly the `platforms` given). The channels are fixed at approval. ONLY call after the user has explicitly approved this specific post, and the channels, in the conversation.",
      inputSchema: { postId, scheduledAt: isoDate.optional(), platforms, userConfirmed },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    safe(async ({ postId, scheduledAt, platforms, userConfirmed }) => {
      if (userConfirmed !== true) return fail("Not approved: ask the user to explicitly approve this post first, then call again with userConfirmed=true.");
      const p = await post<Post>(`/posts/${encodeURIComponent(postId)}/approve`, stripUndefined({ scheduledAt, platforms }));
      const to = Object.entries(p.platforms ?? {}).filter(([, v]) => v).map(([k]) => k).join(", ");
      return ok(`Approved — will publish at ${p.scheduledAt ?? "the next best time"}${to ? ` to ${to}` : ""}.\n${postLine(p)}`, slimPost(p));
    }),
  );

  server.registerTool(
    "publish_now",
    {
      title: "Publish now (Instagram, YouTube Shorts, TikTok)",
      description:
        "Immediately publish a rendered post to the brand's Instagram account and, for reels, to YouTube Shorts / TikTok when connected and switched on (or exactly the `platforms` given; an earlier approval's channels are kept when platforms is omitted). A failure on one channel doesn't stop the others. Public and irreversible — ONLY call after the user explicitly asked to post this specific post now, to these channels.",
      inputSchema: { postId, platforms, userConfirmed },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    safe(async ({ postId, platforms, userConfirmed }) => {
      if (userConfirmed !== true) return fail("Not published: ask the user to explicitly confirm posting this now, then call again with userConfirmed=true.");
      const p = await post<Post>(`/posts/${encodeURIComponent(postId)}/publish`, stripUndefined({ platforms }), 900_000);
      return ok(`Publish result:\n${postLine(p)}`, slimPost(p));
    }),
  );

  server.registerTool(
    "delete_post",
    {
      title: "Delete post",
      description: "Delete a post (draft or rendered) from Social MCP Studio. Does not delete anything already on Instagram. Confirm with the user first.",
      inputSchema: { postId },
      annotations: { destructiveHint: true },
    },
    safe(async ({ postId }) => {
      await del(`/posts/${encodeURIComponent(postId)}`);
      return ok(`Deleted post ${postId}.`);
    }),
  );

  server.registerTool(
    "get_calendar",
    {
      title: "Get content calendar",
      description: "List posts scheduled in a date range (default: today through the next 14 days).",
      inputSchema: { brandId: brandId.optional(), from: isoDate.optional(), to: isoDate.optional() },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId, from, to }) => {
      const f = from ?? new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
      const t = to ?? new Date(Date.now() + 14 * 86400_000).toISOString();
      const posts = await get<Post[]>("/calendar", { brandId, from: f, to: t });
      const sorted = [...posts].sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""));
      if (!sorted.length) return ok(`Nothing scheduled between ${f} and ${t}.`, []);
      return ok(`Calendar ${f} → ${t}:\n${sorted.map(postLine).join("\n")}`, sorted.map(slimPost));
    }),
  );

  // ================= Instagram =================
  server.registerTool(
    "connect_instagram_url",
    {
      title: "Get Instagram connect link",
      description:
        "Get the connect link for a brand's Instagram. mode 'instagram_login' = Instagram Login (graph.instagram.com, older Meta apps); 'facebook_login' = Meta's 'API setup with Unified login' (Facebook Login for Business / system-user token, graph.facebook.com, the only option for new Meta apps). Omit mode to use the brand's current method (Instagram Login for brands not connected yet); use facebook_login only when the owner chose Unified login. Give any link to the user to open and log in themselves. If the method needs a system-user token, relay the returned steps: the owner pastes the token in Studio's Instagram page themselves. Never ask for passwords, app secrets or tokens and never enter them yourself.",
      inputSchema: {
        brandId,
        mode: z.enum(["instagram_login", "facebook_login"]).optional().describe("Connection method (see description). Omit for the brand's current method / Instagram Login."),
      },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId, mode }) => {
      const r = await get<{ mode: string; url?: string; instructions?: string }>("/instagram/auth-url", { brandId, ...(mode ? { mode } : {}) });
      const how = r.mode === "facebook_login" ? "Unified login (Facebook Login for Business)" : "Instagram Login";
      const parts = [
        r.url ? `Ask the user to open this link and log in to connect the account (${how}):\n${r.url}` : `Connection method: ${how}. There is no login link yet.`,
        r.instructions ? `Steps for the owner (they do these themselves; never ask for or enter the token):\n${r.instructions}` : "",
      ];
      return ok(parts.filter(Boolean).join("\n\n"), r);
    }),
  );

  server.registerTool(
    "instagram_insights",
    {
      title: "Instagram insights",
      description: "Get followers, media count and recent posts (likes, comments, permalinks) for a connected brand.",
      inputSchema: { brandId },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId }) => {
      const r = await get<{ followers?: number; mediaCount?: number; recent: { id: string; caption: string; likeCount: number; commentsCount: number; permalink: string; timestamp: string }[] }>(
        `/brands/${encodeURIComponent(brandId)}/instagram/insights`,
      );
      const text = [
        `Followers: ${r.followers ?? "?"} | Media: ${r.mediaCount ?? "?"}`,
        ...(r.recent ?? []).map((m) => `- ${m.timestamp} ♥${m.likeCount} 💬${m.commentsCount} ${m.permalink} — ${(m.caption ?? "").slice(0, 80)}`),
      ].join("\n");
      return ok(text, r);
    }),
  );

  // ================= Automations =================
  server.registerTool(
    "list_automations",
    {
      title: "List comment→DM automations",
      description: "List the brand's comment-keyword automations (public reply + private DM).",
      inputSchema: { brandId },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId }) => {
      const list = await get<Automation[]>(`/brands/${encodeURIComponent(brandId)}/automations`);
      if (!list.length) return ok("No automations yet.", []);
      return ok(`${list.length} automation(s):\n${list.map(automationLine).join("\n")}`, list);
    }),
  );

  server.registerTool(
    "create_automation",
    {
      title: "Create comment→DM automation",
      description:
        "When someone comments the keyword (case-insensitive) on the brand's posts, reply publicly and send them a DM (with optional link). The exact reply and DM wording must be shown to the user and approved before this is called (userConfirmed=true); the server records who created it.",
      inputSchema: {
        brandId,
        userConfirmed,
        keyword: z.string().min(1).describe("e.g. GROW"),
        replyText: z.string().describe("Public comment reply, e.g. \"Sent you a DM! 📩\""),
        dmText: z.string().describe("Private DM text."),
        link: z.string().optional().describe("Link included in the DM."),
        postId: z.string().optional().describe("Limit to one post (omit = all posts)."),
        enabled: z.boolean().optional(),
      },
    },
    safe(async ({ brandId, userConfirmed, ...body }) => {
      if (userConfirmed !== true) return fail("Not approved: show the user the exact reply and DM text, get an explicit yes, then call again with userConfirmed=true.");
      const a = await post<Automation>(`/brands/${encodeURIComponent(brandId)}/automations`, stripUndefined(body));
      return ok(`Created automation:\n${automationLine(a)}`, a);
    }),
  );

  server.registerTool(
    "delete_automation",
    {
      title: "Delete automation",
      description: "Delete a comment→DM automation by id.",
      inputSchema: { automationId: z.string().min(1) },
      annotations: { destructiveHint: true },
    },
    safe(async ({ automationId }) => {
      await del(`/automations/${encodeURIComponent(automationId)}`);
      return ok(`Deleted automation ${automationId}.`);
    }),
  );

  server.registerTool(
    "get_comment_log",
    {
      title: "Get comment log",
      description: "Recent Instagram comments the automation poller has seen, with keyword matches and whether reply/DM were sent.",
      inputSchema: { brandId, limit: z.number().int().min(1).max(500).default(50) },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId, limit }) => {
      const list = (await get<CommentLog[]>(`/brands/${encodeURIComponent(brandId)}/comments`)).slice(0, limit ?? 50);
      if (!list.length) return ok("No comments logged yet.", []);
      return ok(`${list.length} comment(s):\n${list.map(commentLine).join("\n")}`, list);
    }),
  );
}

// ---------- helpers ----------
type ReelArgs = {
  brandId: string;
  title: string;
  hook: string;
  caption: string;
  hashtags: string[];
  style: string;
  captionStyle?: string;
  scenes: z.infer<typeof sceneSchema>[];
  cta?: { text: string; keyword?: string };
  musicUrl?: string;
  scheduledAt?: string;
  language?: string;
  opener?: z.infer<typeof openerSchema>;
  soundEffects?: boolean;
};

const openerSchema = z
  .object({
    kind: z
      .enum(["fakeout", "beads", "loading", "countdown", "spill"])
      .describe(
        "The Studio's own designs (use these): fakeout = pattern break: the reel scrolls itself away to the next post, then snaps back with a stamp ('Not yet.'). Works for any brand. beads = anticipation: the last beads of a tasbih cross one at a time, the final one hesitates, then the count (33) and the dhikr land together. For dhikr / faith content only. loading = anticipation: a bar runs to 99% and stalls until a missing piece (text) drops in and completes it. For 'the one thing you were missing' offers. countdown and spill are studies of other creators' reels: keep them for private tests, not for a brand's feed.",
      ),
    durationSec: z.number().min(3).max(12).optional().describe("fakeout default 4.2, beads 6.5, loading 6, countdown 7, spill 4.5."),
    count: z.number().int().min(3).max(999).optional().describe("beads: the count the viewer waits for (default 33)."),
    projectile: z.enum(["bullet", "dart"]).optional(),
    target: z.enum(["can", "balloon", "image"]).optional().describe("countdown target. can shows the brand name; image shows mediaAssetId / mediaUrl (product or logo)."),
    mediaAssetId: z.string().optional(),
    mediaUrl: z.string().optional(),
    label: z.string().optional().describe("loading: what is loading, e.g. LOADING YOUR AI CAREER. beads: small line under the count (default OF 33). countdown: counter label."),
    reveal: z.string().optional().describe("fakeout: the stamp (default 'Not yet.'). loading: the line shown while the bar is stuck (default 'Stuck at 99%.'). countdown: line 1."),
    payoff: z.string().optional().describe("The line the opener ends on. Tie it to the offer. fakeout default 'You almost scrolled past this.'; beads / loading default: scene 1 headline."),
    text: z.string().optional().describe("fakeout: the hook shown on the reel before it scrolls away (default: scene 1 headline). beads: the dhikr or word that lands with the last bead. loading: the missing piece, one or two words (e.g. 'Urdu'). spill: headline."),
  })
  .describe("Optional hook opener played BEFORE scene 1 (narration starts after it). Use it on reels whose job is reach; skip it on stories and on reels that already open on strong footage.");

async function createReelLike(type: "reel" | "story", a: ReelArgs) {
  const err = await validateStyle(a.style, type, a.captionStyle).catch(() => undefined);
  if (err) return fail(err);
  const brand = await fetchBrand(a.brandId);
  const scenes = await buildScenes(a.brandId, a.scenes);
  const spec = buildReelSpec({ brand, style: a.style, captionStyle: a.captionStyle, scenes, cta: a.cta, musicUrl: a.musicUrl });
  if (a.language) (spec as { language?: string }).language = a.language;
  if (a.opener) {
    const { mediaAssetId, mediaUrl, ...o } = a.opener;
    const media = await mediaResolver(a.brandId)({ mediaAssetId, mediaUrl });
    spec.opener = { ...o, ...(media ? { media } : {}) };
  }
  if (a.soundEffects === false) spec.sfxOff = true;
  const p = await post<Post>("/posts", {
    brandId: a.brandId,
    type,
    title: a.title,
    hook: a.hook,
    caption: a.caption,
    hashtags: cleanTags(a.hashtags),
    spec,
    scheduledAt: a.scheduledAt,
    render: true,
  });
  const total = scenes.reduce((s, x) => s + x.durationSec, 0);
  const warn = scenes.some((s) => !s.voiceoverText) ? "\nNote: some scenes have no voiceoverText (no narration/captions for them)." : "";
  return ok(`Created ${type} (${scenes.length} scenes, ~${total.toFixed(1)}s):\n${postLine(p)}${warn}\n\n${READY_HINT}`, slimPost(p));
}

/** Post without the (possibly large) spec, for list outputs. */
function slimPost(p: Post) {
  const { spec, changeRequests, ...rest } = p;
  return { ...rest, changeRequests: changeRequests?.length ?? 0, specStyle: (spec as { style?: string; engine?: string })?.style ?? (spec as { engine?: string })?.engine };
}
