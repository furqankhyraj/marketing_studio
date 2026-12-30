// Instagram growth tools: hook A/B, alt text, reel covers, trial reels / collaborators / audio name, publish preview.
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { HookVariant, Post } from "../../shared/types.ts";
import { get, patch, post } from "./api.ts";
import { fail, ok, postLine, safe } from "./format.ts";

const postId = z.string().min(1).describe("Post id (from list_posts / create_* results).");
const enc = encodeURIComponent;

const hookLine = (v: HookVariant, i: number) =>
  `${i}. "${v.text}" — score ${v.score}/10 (curiosity ${v.scores.curiosity}, specificity ${v.scores.specificity}, clarity ${v.scores.clarity})${v.why ? ` · ${v.why}` : ""} [${v.source}]`;

export function registerGrowthTools(server: McpServer) {
  server.registerTool(
    "score_hook",
    {
      title: "Score a hook before you use it",
      description:
        "Score any hook line 1-10 (curiosity, specificity, first-3-seconds clarity), name the hook formula it follows and flag problems. A greeting or announcement opener ('Hey guys, in this video…') scores 1. Use it BEFORE create_reel and rewrite until the hook scores 7 or more.",
      inputSchema: { text: z.string().min(2).describe("The hook line."), keyword: z.string().optional().describe("The post's main search keyword (raises specificity when the hook contains it).") },
    },
    safe(async ({ text, keyword }) => {
      const r = await post<HookVariant & { formula?: string; flags?: string[] }>("/hooks/score", { text, keyword });
      return ok(
        `"${text}" — ${r.score}/10 (curiosity ${r.scores.curiosity}, specificity ${r.scores.specificity}, clarity ${r.scores.clarity})${r.formula ? ` · formula: ${r.formula}` : ""}\n${r.why}${r.flags?.length ? "\nFix: " + r.flags.join("; ") : ""}`,
        r,
      );
    }),
  );

  server.registerTool(
    "list_hook_formulas",
    {
      title: "List hook formulas",
      description:
        "The 26 hook shapes the Studio knows: pattern, an example, what each suits and how it gets ruined (the trap). Pick two or three different shapes, fill them with the brand's own topic, avoid each shape's trap, then score_hook each. The notes are writing advice; score_hook does not check them.",
      inputSchema: {},
    },
    safe(async () => {
      const f = await get<{ id: string; name: string; pattern: string; example: string; bestFor?: string; trap?: string }[]>("/hooks/formulas");
      return ok(
        f
          .map((x, i) => [`${i + 1}. ${x.name}: ${x.pattern}`, `   e.g. "${x.example}"`, x.bestFor ? `   best for: ${x.bestFor}` : "", x.trap ? `   trap: ${x.trap}` : ""].filter(Boolean).join("\n"))
          .join("\n"),
        f,
      );
    }),
  );

  server.registerTool(
    "lint_copy",
    {
      title: "Check copy for machine-sounding phrases",
      description:
        "Find phrases that make a caption or narration read as AI-written ('it's not X, it's Y', em dashes, 'game-changer', 'unlock', 'in today's fast-paced world'…) with what to do instead. Pass text, or postId to check a post's hook, caption and scenes. Rewrite and re-check until clean. Also returns optional wording suggestions (find → replace) for stock words and Instagram slop ('stop scrolling', 'follow for more'; English brands only, skipping the brand's 'words we keep') and for invisible characters; nothing is changed until the owner accepts one, and the suggestions never affect 'clean'. Pass brandId with text to use that brand's language and kept words.",
      inputSchema: { text: z.string().optional(), postId: z.string().optional(), brandId: z.string().optional() },
    },
    safe(async ({ text, postId, brandId }) => {
      if (!text?.trim() && !postId) return fail("Pass text or postId.");
      type Suggestion = { find: string; replace: string; family: string; index: number; why?: string; field?: string };
      const r = postId
        ? await get<{ clean: boolean; issues: { phrase: string; why: string }[]; hook?: { text: string; score: number }; suggestions?: Suggestion[] }>(`/posts/${enc(postId)}/lint`)
        : await post<{ clean: boolean; issues: { phrase: string; why: string }[]; suggestions?: Suggestion[] }>("/copy/lint", { text, ...(brandId ? { brandId } : {}) });
      const hook = (r as { hook?: { text: string; score: number } }).hook;
      const cap = (r as { caption?: { preview: string; truncated: boolean; warnings: { message: string }[] } }).caption;
      const capText = cap
        ? `\nFeed preview${cap.truncated ? " (then \"more\")" : ""}: "${cap.preview}"${cap.warnings.length ? "\nCaption (advice only):\n" + cap.warnings.map((w) => `- ${w.message}`).join("\n") : ""}`
        : "";
      const sugg = r.suggestions ?? [];
      const suggText = sugg.length
        ? "\nWording suggestions (optional; nothing was changed):\n" +
          sugg
            .map((x) => {
              const where = x.field ? `[${x.field}] ` : "";
              if (x.family === "invisible") return `- ${where}${x.why ?? "invisible character"} at ${x.index}`;
              return `- ${where}"${x.find.trim()}" → ${x.replace.trim() ? `"${x.replace.trim()}"` : "remove"}${x.why ? ` (${x.why})` : ""}`;
            })
            .join("\n")
        : "";
      return ok(`${hook ? `Hook "${hook.text}" scores ${hook.score}/10.\n` : ""}${r.clean ? "Clean: no machine-sounding phrases." : r.issues.map((x) => `- "${x.phrase}" → ${x.why}`).join("\n")}${capText}${suggText}`, r);
    }),
  );

  server.registerTool(
    "beat_sheet",
    {
      title: "Timed beat sheet for a reel",
      description:
        "When each scene of a reel starts and ends, with advisory flags: hook scene over 2 s, any scene over 4 s, three scenes in a row with no number or name, a last scene that doesn't come back to the hook, and the gap to a target length. Pass postId (estimates until it has rendered, real scene lengths after), or scenes to check a script before create_reel. Advice only: it never blocks creating, approving or publishing.",
      inputSchema: {
        postId: z.string().optional().describe("Post id of a scene-based reel or story."),
        scenes: z
          .array(z.object({ headline: z.string(), voiceoverText: z.string().optional(), subtext: z.string().optional(), durationSec: z.number().optional() }))
          .optional()
          .describe("Or a script to check before creating it: scene 1 is the hook."),
        hook: z.string().optional().describe("The hook line, when it differs from scene 1's headline (scenes mode)."),
        targetSec: z.number().positive().max(180).optional().describe("Length to aim for, in seconds."),
      },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ postId, scenes, hook, targetSec }) => {
      if (!postId && !scenes?.length) return fail("Pass postId or scenes.");
      type Sheet = {
        estimate: boolean; openerSec: number; hookWindowSec: number; totalSec: number; targetSec?: number; targetGapSec?: number; note: string;
        beats: { index: number; start: number; end: number; dur: number; words: number; headline: string }[];
        flags: { message: string }[];
      };
      const r = postId
        ? await get<Sheet>(`/posts/${enc(postId)}/beats${targetSec ? `?target=${targetSec}` : ""}`)
        : await post<Sheet>("/beats", { spec: { scenes: scenes!.map((s, i) => ({ ...s, id: `s${i + 1}`, durationSec: s.durationSec ?? 3 })) }, hook, targetSec });
      const t = (n: number) => `${r.estimate ? "~" : ""}${n.toFixed(1)}s`;
      const lines = [
        `${r.estimate ? "Estimated" : "Rendered"} length ${t(r.totalSec)}${r.openerSec ? ` (opener ${r.openerSec}s; hook window ${t(r.hookWindowSec)})` : ""}${r.targetSec ? ` · target ${r.targetSec}s` : ""}`,
        ...r.beats.map((b) => `${b.index}. ${t(b.start)}–${t(b.end)} (${b.dur}s, ${b.words} words) "${b.headline}"`),
        r.flags.length ? "Flags (advice only):\n" + r.flags.map((f) => `- ${f.message}`).join("\n") : "No flags.",
        r.note,
      ];
      return ok(lines.join("\n"), r);
    }),
  );

  server.registerTool(
    "suggest_hooks",
    {
      title: "Suggest hook variants (A/B)",
      description:
        "Generate 3 alternative hooks for a post and score them (curiosity, specificity, first-3-seconds clarity). Show them to the user and let them pick; then call apply_hook with the chosen index or text.",
      inputSchema: { postId, count: z.number().int().min(2).max(5).optional().describe("How many variants (default 3).") },
    },
    safe(async ({ postId, count }) => {
      const r = await post<{ variants: HookVariant[]; post: Post }>(`/posts/${enc(postId)}/hooks`, { count }, 120_000);
      return ok(
        `Current hook: "${r.post.hook}"\nVariants (best first):\n${r.variants.map(hookLine).join("\n")}\n\nAsk the user which one to use, then call apply_hook {postId, index}.`,
        r.variants,
      );
    }),
  );

  server.registerTool(
    "apply_hook",
    {
      title: "Apply a hook",
      description:
        "Use a hook on the post (index from suggest_hooks, or your own text). Goes through the normal change path: scene 1 headline + voiceover are revised and the post re-renders. Then use wait_for_render.",
      inputSchema: {
        postId,
        index: z.number().int().min(0).optional().describe("Index from the last suggest_hooks result."),
        text: z.string().optional().describe("Or the exact hook text to use."),
      },
    },
    safe(async ({ postId, index, text }) => {
      if (index === undefined && !text?.trim()) return fail("Pass index (from suggest_hooks) or text.");
      const p = await post<Post>(`/posts/${enc(postId)}/hooks/apply`, { index, text }, 120_000);
      return ok(`Hook change requested — ${postLine(p)}\nNext: wait_for_render.`);
    }),
  );

  server.registerTool(
    "set_growth_options",
    {
      title: "Set growth options (trial reel, collaborators, audio name, alt text)",
      description: [
        "Set Instagram publishing options on a post. They are sent when it is published:",
        "trial (reels only) = post as a trial reel, shown to non-followers first; graduation MANUAL (graduate in the IG app) or SS_PERFORMANCE (auto-graduate if it performs well).",
        "collaborators = up to 3 Instagram usernames invited as collaborators (reels, carousels; not stories).",
        "audioName (reels) = name shown for the reel's original audio (can only be renamed once); empty string = don't rename.",
        "altText (carousels) = one alt text per slide.",
      ].join(" "),
      inputSchema: {
        postId,
        trial: z
          .object({ enabled: z.boolean(), graduation: z.enum(["MANUAL", "SS_PERFORMANCE"]).default("MANUAL") })
          .optional()
          .describe("Trial reel settings (reels only)."),
        collaborators: z.array(z.string()).max(3).optional().describe("Up to 3 IG usernames, with or without @."),
        audioName: z.string().max(100).optional(),
        altText: z.array(z.string().max(1000)).optional(),
        aiLabel: z.boolean().optional().describe("Declare realistic AI-made scenes with each platform's own AI label (off by default)."),
      },
    },
    safe(async ({ postId, ...body }) => {
      const p = await patch<Post>(`/posts/${enc(postId)}/growth`, body);
      const bits = [
        p.trial?.enabled ? `trial reel (${p.trial.graduation})` : "",
        p.collaborators?.length ? `collaborators: ${p.collaborators.map((u) => "@" + u).join(", ")}` : "",
        p.aiLabel ? "labelled as made with AI" : "",
        p.audioName !== undefined ? `audio name: ${p.audioName || "(not renamed)"}` : "",
        p.altText?.length ? `${p.altText.length} alt text(s)` : "",
      ].filter(Boolean);
      return ok(`Updated growth options${bits.length ? ": " + bits.join(" · ") : ""}\n${postLine(p)}`);
    }),
  );

  server.registerTool(
    "generate_alt_text",
    {
      title: "Generate alt text",
      description: "Write alt text for every slide of a carousel/image post (sent as alt_text when publishing). Reels and stories don't support alt text.",
      inputSchema: { postId },
    },
    safe(async ({ postId }) => {
      const p = await post<Post>(`/posts/${enc(postId)}/alt-text`, {}, 120_000);
      return ok(`Alt text for ${p.altText?.length ?? 0} image(s):\n${(p.altText ?? []).map((a, i) => `${i + 1}. ${a}`).join("\n")}`);
    }),
  );

  server.registerTool(
    "render_cover",
    {
      title: "Render reel cover",
      description:
        "Render a branded cover (title card with the hook) for a Remotion reel. Sent as cover_url when publicBaseUrl is set, otherwise Instagram uses thumb_offset. Covers are also made automatically after renders.",
      inputSchema: { postId },
    },
    safe(async ({ postId }) => {
      const p = await post<Post>(`/posts/${enc(postId)}/cover`, {}, 300_000);
      return ok(`Cover rendered: ${p.coverUrl}\n${postLine(p)}`);
    }),
  );

  server.registerTool(
    "preview_publish",
    {
      title: "Preview Instagram publish params",
      description: "Show exactly which container parameters (caption, hashtags, trial_params, collaborators, cover, alt_text...) would be sent to Instagram for a post. Read-only.",
      inputSchema: { postId },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ postId }) => {
      const g = await get<{ preview: { containers: unknown[]; caption: string; hashtagsInCaption: number; maxHashtags: number; notes: string[] } }>(
        `/posts/${enc(postId)}/growth`,
      );
      const pv = g.preview;
      return ok(
        `Caption has ${pv.hashtagsInCaption}/${pv.maxHashtags} hashtags.${pv.notes.length ? "\nNotes: " + pv.notes.join(" ") : ""}`,
        pv.containers,
      );
    }),
  );
}
