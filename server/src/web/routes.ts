// Studio's own web search for the owner's agents (MCP) and scripts. Owner only (accounts.ts).
import type { Express } from "express";
import { browserReady } from "./read.ts";
import { readStory, search, status, trending } from "./news.ts";

const num = (v: unknown) => (Number(v) > 0 ? Number(v) : undefined);
export function registerWebRoutes(app: Express) {
  app.get("/api/web/search", (req, res) => void res.json(search(String(req.query.q ?? "").slice(0, 300), { days: num(req.query.days), limit: num(req.query.limit) })));
  app.get("/api/web/trending", (req, res) => void res.json(trending({ days: num(req.query.days), limit: num(req.query.limit) })));
  app.get("/api/web/status", (_req, res) => void res.json({ ...status(), browser: browserReady() }));
  app.post("/api/web/read", async (req, res) => {
    try {
      const p = await readStory(String(req.body?.url ?? ""));
      res.json({ ...p, text: p.text.slice(0, 24_000) });
    } catch (e: any) {
      res.status(422).json({ error: String(e?.message ?? e) });
    }
  });
}
