// Reject & delete (Approvals): the owner picks why, the post's rendered media is deleted and the post is removed, and
// only a short text record stays so Studio learns from it: the planner is told what this brand rejected, and a track
// rejected for its music isn't picked automatically for that brand again (music.ts).
// Posted, publishing, approved and rendering posts are never touched here.
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import { REJECT_REASONS, type Post, type RejectReasonId, type Rejection, type RejectionSummary } from "../../shared/types.ts";
import { RENDERS_DIR } from "./config.ts";
import * as db from "./db.ts";

const sql = db.db;
sql.exec(`CREATE TABLE IF NOT EXISTS rejections (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, post_id TEXT, data TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS rejections_brand ON rejections(brand_id, created_at);`);

const REASON_IDS = REJECT_REASONS.map((r) => r.id) as string[];
const LABEL = Object.fromEntries(REJECT_REASONS.map((r) => [r.id, r.label])) as Record<RejectReasonId, string>;
/** Statuses a post may be rejected (and deleted) from. */
export const REJECTABLE: Post["status"][] = ["draft", "ready", "failed"];

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

/** Checks the owner's choice: at least one known reason; "Aur" needs a few words. */
export function parseReasons(body: { reasons?: unknown; note?: unknown }): { reasons: RejectReasonId[]; note?: string } {
  const raw = Array.isArray(body.reasons) ? body.reasons : [];
  const reasons = [...new Set(raw.map(String).filter((r) => REASON_IDS.includes(r)))] as RejectReasonId[];
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : undefined;
  if (!reasons.length) throw httpErr(400, "Pick at least one reason.");
  if (reasons.includes("other") && !note) throw httpErr(400, "Write a few words for “Aur”.");
  return { reasons, note };
}

const NOT_REJECTABLE: Record<string, string> = {
  rendering: "This post is being made right now. Reject it once it's ready.",
  changes_requested: "This post is being made right now. Reject it once it's ready.",
  approved: "This post is already approved. To reject it, edit it first so it goes back to review.",
  publishing: "This post is being published right now.",
  posted: "This post is already live, so it can't be rejected here.",
};

/** Delete a post's media and the post, keeping a short record. Returns the record. */
export async function rejectAndDelete(postId: string, input: { reasons?: unknown; note?: unknown }, by?: string): Promise<Rejection> {
  const { reasons, note } = parseReasons(input);
  const p = db.getPost(postId); // null for a post of a brand this user can't see
  if (!p) throw httpErr(404, "Post not found.");
  if (!REJECTABLE.includes(p.status))
    throw httpErr(409, NOT_REJECTABLE[p.status] ?? "This post can't be rejected here.");
  const spec = (p.spec ?? {}) as { style?: string; template?: string; music?: { trackId?: string } };
  const trackId = spec.music?.trackId;
  let musicMood: string | undefined;
  let trackName: string | undefined;
  if (trackId) {
    try {
      const { listTracks } = await import("./music.ts");
      const t = (await listTracks(p.brandId)).find((x) => x.id === trackId);
      musicMood = t?.mood;
      trackName = t?.name;
    } catch {}
  }
  const r: Rejection = {
    id: nanoid(12),
    postId: p.id,
    brandId: p.brandId,
    title: p.title,
    ...(p.hook ? { hook: p.hook } : {}),
    type: p.type,
    ...(spec.style || spec.template ? { style: spec.style ?? spec.template } : {}),
    ...(trackId ? { trackId } : {}),
    ...(musicMood ? { musicMood } : {}),
    ...(trackName ? { trackName } : {}),
    reasons,
    ...(note ? { note } : {}),
    ...(by ? { by } : {}),
    createdAt: new Date().toISOString(),
  };
  // the post may have changed state while the track was looked up: check again right before deleting
  const now = db.getPost(postId);
  if (!now || !REJECTABLE.includes(now.status)) throw httpErr(409, "This post changed while you were rejecting it. Refresh and check it again.");
  sql.prepare("INSERT INTO rejections(id, brand_id, post_id, data, created_at) VALUES(?, ?, ?, ?, ?)").run(r.id, r.brandId, r.postId, JSON.stringify(r), r.createdAt);
  db.logEvent({ postId: p.id, brandId: p.brandId, action: "rejected", detail: { title: p.title, reasons, note, by } });
  if (p.occasion) db.updateBrand(p.brandId, (b) => void (b.skippedOccasions = [...new Set([...(b.skippedOccasions ?? []), p.occasion!])].slice(-50)));
  db.deletePostRow(p.id);
  fs.rmSync(path.join(RENDERS_DIR, p.id), { recursive: true, force: true });
  return r;
}

export function listRejections(brandId: string, limit = 50): Rejection[] {
  if (!db.canSeeBrand(brandId)) return [];
  return (sql.prepare("SELECT data FROM rejections WHERE brand_id = ? ORDER BY created_at DESC LIMIT ?").all(brandId, limit) as { data: string }[]).map((r) => JSON.parse(r.data));
}

export function rejectionSummary(brandId: string): RejectionSummary {
  const all = listRejections(brandId, 500);
  const count = new Map<RejectReasonId, number>();
  for (const r of all) for (const id of r.reasons) count.set(id, (count.get(id) ?? 0) + 1);
  return {
    total: all.length,
    byReason: [...count.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, label: LABEL[id], count: n })),
    recent: all.slice(0, 10),
  };
}

/** Tracks this brand rejected for their music: the automatic music pick skips them. */
export function rejectedTrackIds(brandId: string): Set<string> {
  const rows = sql.prepare("SELECT data FROM rejections WHERE brand_id = ? ORDER BY created_at DESC LIMIT 200").all(brandId) as { data: string }[];
  const ids = new Set<string>();
  for (const row of rows) {
    const r = JSON.parse(row.data) as Rejection;
    if (r.trackId && r.reasons.includes("music")) ids.add(r.trackId);
  }
  return ids;
}

/** For prompts: the brand's latest rejections in a few short lines (the owner's reasons, in their words). */
export function rejectedForPrompt(brandId: string, limit = 12): { title: string; type: string; style?: string; music?: string; why: string[]; note?: string }[] {
  const rows = sql.prepare("SELECT data FROM rejections WHERE brand_id = ? ORDER BY created_at DESC LIMIT ?").all(brandId, limit) as { data: string }[];
  return rows.map((row) => {
    const r = JSON.parse(row.data) as Rejection;
    return {
      title: r.title,
      type: r.type,
      ...(r.style ? { style: r.style } : {}),
      ...(r.musicMood || r.trackId ? { music: r.musicMood ?? r.trackId } : {}),
      why: r.reasons.map((id) => LABEL[id]),
      ...(r.note ? { note: r.note } : {}),
    };
  });
}

/** Prompt rule that goes with `rejectedBefore`. */
export const REJECTED_RULE = `rejectedBefore lists posts the owner rejected for this brand, with their reasons (in Roman Urdu: "Samajh nahi aai" = unclear,
"Music theek nahi" = wrong music, "Design acha nahi" = weak design, "Text/caption ghalat" = wrong text or caption, "Topic pasand nahi" =
disliked topic) and any note. Don't repeat what they rejected: avoid those topics, angles, styles and music moods, and fix the kind of
mistake the reasons point to.`;
