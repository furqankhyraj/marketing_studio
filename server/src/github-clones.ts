// Daily GitHub clone counts for one repository. GitHub only keeps 14 days, so each day is saved here as it comes in.
// The API gives counts, never who cloned. Needs a fine-grained token with "Administration: read" on the repository.
import type { CloneHistory } from "../../shared/company.ts";
import { nowIso } from "./config.ts";
import * as db from "./db.ts";

db.db.exec("CREATE TABLE IF NOT EXISTS company_clones (repo TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, uniques INTEGER NOT NULL, PRIMARY KEY (repo, day))");
const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });
export const githubToken = () => db.getSetting("githubTrafficToken") || process.env.GITHUB_TRAFFIC_TOKEN || undefined;
export const githubRepo = () => db.getSetting("githubRepo") ?? "";
export function setGithubRepo(v: unknown) {
  const r = String(v ?? "").trim().replace(/^https:\/\/github\.com\//, "").replace(/(\.git)?\/?$/, "");
  if (r && !/^[\w.-]+\/[\w.-]+$/.test(r)) throw httpErr(400, "Write the repository as owner/name");
  db.setSetting("githubRepo", r);
}

export function cloneHistory(): CloneHistory {
  const repo = githubRepo();
  return {
    repo, tokenSet: !!githubToken(), lastSyncAt: db.getSetting("githubSyncedAt"), lastError: db.getSetting("githubSyncError"),
    days: db.db.prepare("SELECT day, count, uniques FROM company_clones WHERE repo = ? ORDER BY day").all(repo) as unknown as CloneHistory["days"],
  };
}
export async function syncClones(): Promise<CloneHistory> {
  const repo = githubRepo();
  const token = githubToken();
  if (!repo || !token) throw httpErr(400, repo ? "Add a GitHub token first" : "Choose the repository first");
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/traffic/clones?per=day`, {
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "studio" },
      signal: AbortSignal.timeout(30_000),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) throw httpErr(502, res.status === 403 || res.status === 404 ? "GitHub refused. The token needs “Administration: read” on this repository" : `GitHub: ${j?.message ?? `HTTP ${res.status}`}`);
    // today's numbers keep growing, so the latest answer for a day wins; a lower one (a partial window) never replaces it
    const put = db.db.prepare("INSERT INTO company_clones(repo, day, count, uniques) VALUES(?, ?, ?, ?) ON CONFLICT(repo, day) DO UPDATE SET count = MAX(count, excluded.count), uniques = MAX(uniques, excluded.uniques)");
    for (const c of j.clones ?? []) if (/^\d{4}-\d\d-\d\d/.test(c?.timestamp) && Number.isInteger(c.count) && Number.isInteger(c.uniques)) put.run(repo, c.timestamp.slice(0, 10), c.count, c.uniques);
    db.setSetting("githubSyncedAt", nowIso());
    db.setSetting("githubSyncError", "");
  } catch (e: any) {
    db.setSetting("githubSyncError", String(e?.message ?? e).slice(0, 300));
    throw e;
  }
  return cloneHistory();
}
let triedAt = 0;
/** Four times a day, so one bad day never loses a count. */
export async function clonesTick() {
  if (!githubRepo() || !githubToken() || Date.now() - triedAt < 3600_000) return;
  if (Date.now() - Date.parse(db.getSetting("githubSyncedAt") ?? "1970-01-01") < 6 * 3600_000) return;
  triedAt = Date.now();
  await syncClones().catch((e) => console.warn("[github]", e?.message ?? e));
}
