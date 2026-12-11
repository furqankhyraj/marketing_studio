// YouTube Shorts and TikTok: see the connection, switch channels on or off per brand, send a failed upload again.
// Connecting is done by the owner in the Studio dashboard (Video channels page): these tools never handle tokens.
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Post } from "../../shared/types.ts";
import { get, patch, post } from "./api.ts";
import { fail, ok, postLine, safe } from "./format.ts";

const brandId = z.string().min(1).describe("Brand id (from list_brands).");
const enc = encodeURIComponent;

interface ChannelView {
  configured: boolean;
  missing: string[];
  redirectUri: string;
  connected: boolean;
  account: { id?: string; name?: string; directPostAllowed?: boolean } | null;
  settings: Record<string, unknown>;
}
type View = { youtube: ChannelView; tiktok: ChannelView };

function describe(v: View): string {
  const line = (name: string, c: ChannelView) =>
    !c.configured
      ? `${name}: not set up on this Studio (server needs ${c.missing.join(", ")}; redirect URL ${c.redirectUri}). Steps: README, "YouTube Shorts and TikTok setup".`
      : !c.connected
        ? `${name}: not connected. The owner connects it in Studio → Video channels.`
        : `${name}: connected to ${c.account?.name || c.account?.id || "an account"} · ${c.settings.enabled ? "ON" : "off"} · ${JSON.stringify(c.settings)}`;
  return [line("YouTube Shorts", v.youtube), line("TikTok", v.tiktok)].join("\n");
}

export function registerVideoChannelTools(server: McpServer) {
  server.registerTool(
    "video_channels_status",
    {
      title: "YouTube / TikTok status for a brand",
      description: "Whether YouTube Shorts and TikTok are set up, connected and switched on for a brand, and their settings (YouTube privacy, TikTok draft or direct post). Reels approved while a channel is on also go there.",
      inputSchema: { brandId },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ brandId }) => {
      const v = await get<View>(`/brands/${enc(brandId)}/video-channels`);
      return ok(describe(v), v);
    }),
  );

  server.registerTool(
    "set_video_channels",
    {
      title: "Switch YouTube / TikTok on or off for a brand",
      description:
        "Change a brand's YouTube or TikTok switch and settings. Only reels approved AFTER this change follow it; already-approved posts keep the channels they were approved with. TikTok: mode 'draft' (default) puts the video in the TikTok inbox for the owner to finish in the app; 'direct' posts it straight away and needs privacyLevel chosen by the owner (an app TikTok hasn't audited can only use SELF_ONLY). Only change these when the user asked.",
      inputSchema: {
        brandId,
        platform: z.enum(["youtube", "tiktok"]),
        enabled: z.boolean().optional(),
        privacy: z.enum(["public", "unlisted", "private"]).optional().describe("YouTube only."),
        madeForKids: z.boolean().optional().describe("YouTube only: is the content made for children (COPPA)? Ask the owner."),
        categoryId: z.string().optional().describe("YouTube only: category number, e.g. 22 (People & Blogs)."),
        mode: z.enum(["draft", "direct"]).optional().describe("TikTok only."),
        privacyLevel: z.enum(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]).optional().describe("TikTok Direct Post only; the owner chooses."),
        allowComments: z.boolean().optional().describe("TikTok Direct Post only (default off)."),
        allowDuet: z.boolean().optional(),
        allowStitch: z.boolean().optional(),
        yourBrand: z.boolean().optional().describe("TikTok Direct Post: the video promotes the creator's own business."),
      },
    },
    safe(async ({ brandId, platform, ...body }) => {
      const v = await patch<View>(`/brands/${enc(brandId)}/video-channels/${platform}`, Object.fromEntries(Object.entries(body).filter(([, x]) => x !== undefined)));
      return ok(`Saved.\n${describe(v)}`, v);
    }),
  );

  server.registerTool(
    "retry_video_channels",
    {
      title: "Send a published post to YouTube / TikTok again",
      description: "For a post that is already published but whose YouTube or TikTok upload failed or was skipped: try those channels again (only the ones it was approved for). Ask the user first.",
      inputSchema: { postId: z.string().min(1), userConfirmed: z.boolean().describe("true only after the user said yes to this.") },
      annotations: { openWorldHint: true },
    },
    safe(async ({ postId, userConfirmed }) => {
      if (userConfirmed !== true) return fail("Ask the user first, then call again with userConfirmed=true.");
      const p = await post<Post>(`/posts/${enc(postId)}/channels/retry`, {}, 900_000);
      return ok(postLine(p), p);
    }),
  );
}
