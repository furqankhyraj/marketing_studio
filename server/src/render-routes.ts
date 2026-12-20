// Company → Renders: the render queue as it is right now (what renders, on which PC, how far; what waits, in which
// order), the render PCs, and the history of renders with each one's log. Owner only (everything under /api/company).
import type { Express } from "express";
import * as db from "./db.ts";
import { HOSTED } from "./config.ts";
import { activeJobs, queueState, workerOnline } from "./render.ts";
import { buildInfo, renderWorkerState, workersDetail } from "./remote-render.ts";
import { getRun, listRuns, runStats, sweepRuns } from "./render-runs.ts";
import { fallbackState } from "./render-fallback.ts";
import { workerMode } from "./cloud-config.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

export function rendersOverview() {
  sweepRuns();
  const q = queueState();
  const recent = listRuns({ limit: 300 });
  const byPost = new Map<string, (typeof recent)[number]>();
  for (const r of recent) if (["queued", "rendering"].includes(r.status) && !byPost.has(r.postId)) byPost.set(r.postId, r);
  const describe = (postId: string) => {
    const run = byPost.get(postId);
    if (run) return run;
    const p = db.getPost(postId); // queued before this server kept a history
    return p ? { id: "", postId, brandId: p.brandId, brandName: db.getBrand(p.brandId)?.name, postType: p.type, title: p.title, revision: p.revision, status: "queued", progress: p.renderProgress, startedBy: { actor: "unknown" }, queuedAt: p.updatedAt, lines: 0 } : undefined;
  };
  const active = activeJobs().map((j) => ({ ...j, run: describe(j.postId), progress: db.getPost(j.postId)?.renderProgress ?? 0 }));
  const queued = q.queued.map((postId, i) => ({ position: i + 1, postId, run: describe(postId) })).filter((x) => x.run);
  return {
    mode: HOSTED ? "remote" : workerMode() ? "worker" : "local",
    server: buildInfo(),
    workerOnline: HOSTED ? workerOnline() : true,
    workerSeenAt: "workerSeenAt" in q ? q.workerSeenAt : undefined,
    workers: HOSTED ? workersDetail() : [],
    ...(HOSTED ? { fallback: fallbackState() } : {}),
    // a render PC (or a local Studio) reports its own connection to the hosted Studio
    ...(HOSTED ? {} : { thisWorker: renderWorkerState() }),
    active,
    queued,
    stats: runStats(),
    recent: recent.filter((r) => !["queued", "rendering"].includes(r.status)).slice(0, 50),
  };
}

export function registerRenderRoutes(app: Express) {
  app.get("/api/company/renders", (_req, res) => void res.json(rendersOverview()));
  app.get("/api/company/renders/history", (req, res) => {
    const s = (k: string) => (typeof req.query[k] === "string" ? String(req.query[k]) : undefined);
    res.json({ runs: listRuns({ limit: Number(s("limit")) || 100, status: s("status"), brandId: s("brandId"), q: s("q") }).filter((r) => !s("status") || r.status === s("status")) });
  });
  app.get("/api/company/renders/:id", (req, res) => {
    const r = getRun(String(req.params.id));
    if (!r) throw httpErr(404, "No such render");
    res.json(r);
  });
}
