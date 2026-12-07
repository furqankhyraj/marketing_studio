// For the developer job that builds the owner's ideas for Studio. Saying yes and marking something live happen only in the dashboard.
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { get, post } from "./api.ts";
import { ok, safe } from "./format.ts";

const show = (i: any) =>
  [`${i.id} [${i.status}] ${i.text}`, i.own && "Started by the developer job", i.notes?.length && i.notes.join("\n"), i.question && `Waiting for the owner's answer: ${i.question}`, i.result && `Result: ${i.result}`, i.branch && `Branch: ${i.branch} ${i.commit ?? ""}`, i.approved && `The owner said yes to commit ${i.approved.commit}`].filter(Boolean).join("\n");

export function registerIdeaTools(server: McpServer) {
  server.registerTool(
    "ideas_list",
    { title: "List ideas for Studio", description: "The owner's ideas for Studio itself, in their order, with status, branch and any decision.", inputSchema: {}, annotations: { readOnlyHint: true } },
    safe(async () => {
      const list = await get<any[]>("/company/ideas");
      return ok(list.map(show).join("\n\n") || "No ideas yet.", { ideas: list });
    }),
  );
  server.registerTool(
    "ideas_take_next",
    { title: "Take the next idea", description: "Takes the owner's next idea and marks it as being built. Read its notes: they hold the owner's answers and requested changes. With none waiting, use studio_improvements to choose one improvement.", inputSchema: {} },
    safe(async () => {
      const { idea } = await post<any>("/company/ideas/next");
      return ok(idea ? show(idea) : "No idea is waiting. Use studio_improvements, improve one thing, and report it with a title.", { idea });
    }),
  );
  server.registerTool(
    "ideas_report",
    {
      title: "Report on an idea",
      description: "Report what came of an idea. ready = built, tested and pushed to its own branch, for the owner to review. This approves and deploys nothing. Never include secrets, leads or email text.",
      inputSchema: {
        id: z.string().optional().describe("The idea's id. Leave out only for an improvement you chose yourself."),
        title: z.string().max(200).optional().describe("Only without an id: what you improved."),
        status: z.enum(["building", "ready", "cant"]),
        summary: z.string().min(1).max(2000).describe("Short and plain: what the owner gets, or why it can't be done."),
        branch: z.string().max(200).optional(),
        commit: z.string().optional().describe("Full 40-character commit id. Needed for ready."),
        tested: z.string().max(2000).optional().describe("What was tested and what wasn't. Needed for ready."),
        question: z.string().max(1000).optional().describe("A question only the owner can answer, with status building. The idea waits until they answer."),
        check: z.string().max(500).optional().describe("For ready: how the owner sees it working once it's live, in one or two plain sentences. Name the screen and the part to look at. Example: On the Outreach page, the \"Today's emails\" box at the top shows each email's send time."),
        link: z.string().max(200).optional().describe("For ready: the Studio screen to open, as a path like /company/outreach. No full web addresses."),
      },
    },
    safe(async (args) => {
      const i = await post<any>("/company/ideas/report", args);
      return ok(`Saved.\n${show(i)}`, { idea: i });
    }),
  );
  server.registerTool(
    "studio_improvements",
    { title: "What could be better in Studio", description: "Failures from Studio's own records, as counts and error types. No text from any record.", inputSchema: { days: z.number().int().min(1).max(90).optional().describe("Default 14.") }, annotations: { readOnlyHint: true } },
    safe(async ({ days }) => {
      const r = await get<any>("/company/improvements", { days });
      return ok(r.problems.map((p: any) => `${p.count} × ${p.where}: ${p.type}`).join("\n") || `Nothing failed in the last ${r.days} days.`, r);
    }),
  );
}
