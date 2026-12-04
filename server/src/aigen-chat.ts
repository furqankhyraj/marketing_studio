// Chat assistant tools for local AI generation (aigen.ts): queue images / motion clips, check the queue.
import type { AiGenJob } from "../../shared/types.ts";
import type { ChatTool } from "./chat-agent.ts";
import { assertCanQueue, cancelJob, enqueue, getJob, listJobs, status } from "./aigen.ts";
import * as db from "./db.ts";

const brandSchema = { type: "string", description: "Brand id (from list_brands)." };
const aspectSchema = { type: "string", enum: ["9:16", "4:5", "1:1", "16:9"], description: "Default 9:16 (Reels/Stories)." };
const mins = (s?: number) => (s === undefined ? "?" : s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

export function jobLine(j: AiGenJob): string {
  const size = `${j.width}x${j.height}${j.frames ? `, ${((j.frames - 1) / 24).toFixed(1)} s` : ""}`;
  const state =
    j.status === "running" ? `running ${Math.round(j.progress * 100)}%, ~${mins(j.etaSec)} left`
    : j.status === "queued" ? `queued (~${mins(j.etaSec)} once started)${j.error ? ` — waiting: ${j.error}` : ""}`
    : j.status === "done" ? `done → asset ${j.assetId}`
    : j.status === "failed" ? `failed: ${j.error}`
    : j.status;
  return `- ${j.id} ${j.kind} (${size}): ${state} — "${j.prompt.slice(0, 70)}${j.prompt.length > 70 ? "…" : ""}"`;
}

const brandOf = (id: unknown) => {
  const b = typeof id === "string" ? db.getBrand(id) : undefined;
  if (!b) throw Object.assign(new Error(`Brand not found: ${id ?? "(none)"} — use list_brands.`), { status: 404 });
  return b;
};

export function aiGenChatTools(): ChatTool[] {
  return [
    {
      name: "ai_generate_image",
      description:
        "Generate photoreal images on this computer (FLUX.2 klein, free, ~2 min each). Queued in the background; each result becomes a brand image asset usable in reels, carousels and image posts. Write a full photo description (shot, subject, action, setting, light, mood). Keep text/words out of the image: add titles in the reel instead.",
      input_schema: {
        type: "object",
        properties: {
          brandId: brandSchema,
          prompt: { type: "string", description: "English photo description." },
          aspect: aspectSchema,
          count: { type: "integer", minimum: 1, maximum: 8, description: "Variations (default 1)." },
        },
        required: ["brandId", "prompt"],
      },
      run: async (a) => {
        const b = brandOf(a.brandId);
        await assertCanQueue("image");
        const jobs = enqueue(b.id, { kind: "image", prompt: a.prompt, aspect: a.aspect, count: a.count });
        return { ok: true, label: `Queued ${jobs.length} AI image${jobs.length === 1 ? "" : "s"}`, brandId: b.id, text: `Queued on local ComfyUI:\n${jobs.map(jobLine).join("\n")}\nCheck with ai_gen_jobs.` };
      },
    },
    {
      name: "ai_generate_clip",
      description:
        "Generate a short motion clip on this computer (Wan 2.2 5B, free but slow: ~20 min for 2 s at 480x832). Best as image-to-video: pass startAssetId of a brand image (e.g. one made with ai_generate_image) and describe the movement. Use for 1–2 hero shots in a reel, not whole videos. Result becomes a brand video asset.",
      input_schema: {
        type: "object",
        properties: {
          brandId: brandSchema,
          prompt: { type: "string", description: "What moves and how the camera moves, in English." },
          startAssetId: { type: "string", description: "Image asset to animate (recommended)." },
          seconds: { type: "number", minimum: 1, maximum: 5, description: "Default 2. Time grows with length." },
          aspect: aspectSchema,
        },
        required: ["brandId", "prompt"],
      },
      run: async (a) => {
        const b = brandOf(a.brandId);
        await assertCanQueue("clip");
        const jobs = enqueue(b.id, { kind: "clip", prompt: a.prompt, startAssetId: a.startAssetId, seconds: a.seconds, aspect: a.aspect });
        return { ok: true, label: "Queued AI clip", brandId: b.id, text: `Queued on local ComfyUI:\n${jobs.map(jobLine).join("\n")}\nClips are slow; close heavy apps while it runs. Check with ai_gen_jobs.` };
      },
    },
    {
      name: "ai_gen_jobs",
      description: "Local AI generation: ComfyUI status and the image/clip queue (optionally one job, or cancel one).",
      input_schema: {
        type: "object",
        properties: { brandId: brandSchema, jobId: { type: "string" }, cancel: { type: "boolean", description: "Cancel jobId." } },
      },
      run: async (a) => {
        if (a.jobId && a.cancel) {
          const j = cancelJob(String(a.jobId));
          return { ok: true, label: "Cancelled AI job", text: jobLine(j) };
        }
        if (a.jobId) {
          const j = getJob(String(a.jobId));
          if (!j) throw Object.assign(new Error("Job not found"), { status: 404 });
          return { ok: true, label: `AI ${j.kind} ${j.status}`, brandId: j.brandId, text: jobLine(j) + (j.assetUrl ? `\n${j.assetUrl}` : "") };
        }
        const s = await status();
        const jobs = listJobs({ brandId: typeof a.brandId === "string" ? a.brandId : undefined, limit: 20 });
        const head = s.online
          ? `ComfyUI online (${s.device ?? "?"}) — images ${s.ready.image ? "ready" : "not ready"}, clips ${s.ready.clip ? "ready" : "not ready"}${s.missing.length ? `; missing: ${s.missing.join(", ")}` : ""}`
          : (s.error ?? "ComfyUI offline");
        return { ok: true, label: `${s.queue.queued} queued`, text: `${head}\n${jobs.length ? jobs.map(jobLine).join("\n") : "No AI jobs yet."}` };
      },
    },
  ];
}
