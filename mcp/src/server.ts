// Builds the MCP server with every tool, prompt and resource. Used by the stdio entry (index.ts) and by the
// HTTP entry a hosted Studio mounts at /mcp (http.ts).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SERVER_INSTRUCTIONS } from "./guides.ts";
import { registerTools } from "./tools.ts";
import { registerPrompts } from "./prompts.ts";
import { registerResources } from "./resources.ts";
import { registerGrowthTools } from "./growthTools.ts";

export async function buildServer(): Promise<McpServer> {
  const server = new McpServer(
    { name: "social-mcp-studio", title: "Social MCP Studio", version: "0.1.0" },
    { instructions: SERVER_INSTRUCTIONS, capabilities: { logging: {} } },
  );
  registerTools(server);
  registerGrowthTools(server);
  (await import("./videoChannelTools.ts")).registerVideoChannelTools(server); // video_channels_status, set_video_channels, retry_video_channels
  (await import("./etsyTools.ts")).registerEtsyTools(server); // etsy_import, etsy_list_listings, etsy_add_listing, etsy_create_posts
  (await import("./clipTools.ts")).registerClipTools(server); // clips_start_job, clips_job_status, clips_make_custom
  (await import("./autopostTools.ts")).registerAutopostTools(server); // create_image_post, update_image_post, get_autopilot, set_autopilot, run_autopilot, autopilot_digest
  (await import("./researchTools.ts")).registerResearchTools(server); // research_start, research_status, research_report, research_apply
  (await import("./playstoreTools.ts")).registerPlayStoreTools(server); // playstore_import, playstore_get
  (await import("./pinterestTools.ts")).registerPinterestTools(server); // pinterest_* (pin queue + publisher-agent loop)
  (await import("./metaAdsTools.ts")).registerMetaAdsTools(server); // meta_ads_* (per-brand ad account: performance, campaigns, ad sets, ads, creatives; writes preview → confirm, PAUSED)
  (await import("./linkedinTools.ts")).registerLinkedInTools(server); // linkedin_* (status, notes, drafts; approving is dashboard-only)
  (await import("./webTools.ts")).registerWebTools(server); // news_search, news_trending, read_web_page
  (await import("./ideaTools.ts")).registerIdeaTools(server); // ideas_list, ideas_take_next, ideas_report, studio_improvements
  (await import("./mailTools.ts")).registerMailTools(server); // send_email, sent_emails
  registerPrompts(server);
  registerResources(server);
  return server;
}
