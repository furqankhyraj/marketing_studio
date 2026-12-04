// Local AI generation tools (server/src/aigen.ts): FLUX.2 klein images and Wan 2.2 5B motion clips made on this
// computer through ComfyUI, queued one at a time; results become brand assets.
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AiGenJob, AiGenStatusInfo } from "../../shared/types.ts";
import { get, post } from "./api.ts";
import { fail, ok, safe } from "./format.ts";

const enc = encodeURIComponent;
const mins = (s?: number) => (s === undefined ? "?" : s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);
function line(j: AiGenJob): string {
  const size = `${j.width}x${j.height}${j.frames ? `, ${((j.frames - 1) / 24).toFixed(1)} s` : ""}`;
  const state =
    j.status === "running" ? `running ${Math.round(j.progress * 100)}%, ~${mins(j.etaSec)} left`
    : j.status === "queued" ? `queued (~${mins(j.etaSec)} once started)${j.error ? ` — waiting: ${j.error}` : ""}`
    : j.status === "done" ? `done → asset ${j.assetId} ${j.assetUrl ?? ""}`
    : j.status === "failed" ? `failed: ${j.error}`
    : j.status;
  return `- ${j.id} ${j.kind} (${size}): ${state} — "${j.prompt.slice(0, 70)}${j.prompt.length > 70 ? "…" : ""}"`;
}
const aspect = z.enum(["9:16", "4:5", "1:1", "16:9"]).optional().describe("Default 9:16 (Reels/Stories).");

export function registerAiGenTools(server: McpServer) {
  server.registerTool(
    "ai_generate_image",
    {
      title: "Generate AI image (local)",
      description: [
        "Generate photoreal images on this computer with FLUX.2 klein 4B through local ComfyUI: free, about 2 minutes each on an M1 Pro.",
        "Jobs run in the background one at a time; each result becomes a brand image asset (list_assets) usable in reels, carousels and image posts.",
        "Write an English photo description: shot type, subject, action, setting, light, mood ('realistic, natural skin texture' helps). Keep words out of the image; add titles in the reel.",
        "Poll with ai_gen_jobs.",
      ].join(" "),
      inputSchema: {
        brandId: z.string().min(1).describe("Brand id (from list_brands)."),
        prompt: z.string().min(3).max(2000),
        aspect,
        count: z.number().int().min(1).max(8).optional().describe("Variations (default 1)."),
        seed: z.number().int().min(0).optional().describe("Repeat a result exactly (count 1 only)."),
      },
    },
    safe(async ({ brandId, ...body }) => {
      const jobs = await post<AiGenJob[]>(`/brands/${enc(brandId)}/ai-gen`, { kind: "image", ...body });
      return ok(`Queued ${jobs.length} image job(s):\n${jobs.map(line).join("\n")}\nCall ai_gen_jobs to follow them.`, jobs);
    }),
  );

  server.registerTool(
    "ai_generate_clip",
    {
      title: "Generate AI motion clip (local)",
      description: [
        "Generate a short motion clip on this computer with Wan 2.2 TI2V-5B through local ComfyUI: free but slow (about 20 minutes for 2 s at 480x832 on an M1 Pro, longer for more seconds).",
        "Best as image-to-video: pass startAssetId of a brand image (e.g. made with ai_generate_image) and describe what moves and how the camera moves.",
        "Use it for 1–2 hero shots in a reel, not whole videos. The result becomes a brand video asset (mp4, 24 fps, no audio).",
      ].join(" "),
      inputSchema: {
        brandId: z.string().min(1).describe("Brand id (from list_brands)."),
        prompt: z.string().min(3).max(2000),
        startAssetId: z.string().optional().describe("Image asset to animate (recommended)."),
        seconds: z.number().min(1).max(5).optional().describe("Default 2."),
        aspect,
        negativePrompt: z.string().optional(),
      },
    },
    safe(async ({ brandId, ...body }) => {
      const jobs = await post<AiGenJob[]>(`/brands/${enc(brandId)}/ai-gen`, { kind: "clip", ...body });
      return ok(`Queued clip job:\n${jobs.map(line).join("\n")}\nIt takes a while; call ai_gen_jobs every few minutes.`, jobs);
    }),
  );

  server.registerTool(
    "ai_gen_jobs",
    {
      title: "Local AI generation: status and queue",
      description: "ComfyUI status (online, models ready) and the image/clip queue with progress and ETA. Pass jobId for one job; jobId + cancel:true cancels it.",
      inputSchema: {
        brandId: z.string().optional(),
        jobId: z.string().optional(),
        cancel: z.boolean().optional(),
      },
    },
    safe(async ({ brandId, jobId, cancel }) => {
      if (cancel) {
        if (!jobId) return fail("Pass jobId to cancel.");
        const j = await post<AiGenJob>(`/ai-gen/jobs/${enc(jobId)}/cancel`);
        return ok(`Cancel requested:\n${line(j)}`, j);
      }
      if (jobId) {
        const j = await get<AiGenJob>(`/ai-gen/jobs/${enc(jobId)}`);
        return ok(line(j), j);
      }
      const [s, jobs] = await Promise.all([get<AiGenStatusInfo>("/ai-gen/status"), get<AiGenJob[]>("/ai-gen/jobs", brandId ? { brandId } : undefined)]);
      const head = s.online
        ? `ComfyUI online at ${s.url} (${s.device ?? "?"}) — images ${s.ready.image ? "ready" : "not ready"}, clips ${s.ready.clip ? "ready" : "not ready"}${s.missing.length ? `; missing: ${s.missing.join(", ")}` : ""}`
        : (s.error ?? "ComfyUI offline");
      return ok(`${head}\n${jobs.length ? jobs.slice(0, 20).map(line).join("\n") : "No AI jobs yet."}`, { status: s, jobs: jobs.slice(0, 20) });
    }),
  );
}
