// Trial twins: every approved Instagram reel of a brand with "trialTwin" on also goes out as a trial reel
// (trial_params, shown to non-followers first). The copy gets the best other hook, so the pair is an A/B test, and it is
// posted leadHours BEFORE the normal reel: Instagram says a trial "may get limited reach" when the same content was
// already shared. The copy goes to Instagram only (no Facebook Page, YouTube or TikTok copy, no collaborators: trial
// reels can't have them). The owner's approval of the normal reel covers its trial copy; if the normal reel is sent
// back, deleted or rescheduled, the copy follows (deleted / moved) until it is posted.
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import type { Brand, Post, TrialTwinSettings } from "../../shared/types.ts";
import { nowIso, RENDERS_DIR } from "./config.ts";
import { deletePostRow, getBrand, getPost, listBrands, listPosts, logEvent, savePost, updatePost } from "./db.ts";

export const DEFAULT_TRIAL_TWIN: TrialTwinSettings = { enabled: false, leadHours: 3, graduation: "MANUAL" };
const MAX_LEAD_HOURS = 24;

export function trialTwinOf(b: Pick<Brand, "trialTwin">): TrialTwinSettings {
  const t = b.trialTwin;
  return {
    enabled: !!t?.enabled,
    leadHours: clampLead(t?.leadHours),
    graduation: t?.graduation === "SS_PERFORMANCE" ? "SS_PERFORMANCE" : "MANUAL",
  };
}

export function clampLead(h: unknown): number {
  const n = Number(h);
  if (!Number.isFinite(n)) return DEFAULT_TRIAL_TWIN.leadHours;
  return Math.max(0, Math.min(MAX_LEAD_HOURS, Math.round(n * 2) / 2));
}

/** Settings from a PATCH body merged over the current ones. */
export function normalizeTrialTwin(cur: TrialTwinSettings | undefined, b: any): TrialTwinSettings {
  const base = trialTwinOf({ trialTwin: cur });
  return trialTwinOf({
    trialTwin: {
      enabled: b?.enabled !== undefined ? !!b.enabled : base.enabled,
      leadHours: b?.leadHours !== undefined ? b.leadHours : base.leadHours,
      graduation: b?.graduation ?? base.graduation,
    },
  });
}

export const isTrialTwin = (p: Pick<Post, "twinOf">) => !!p.twinOf;

/** When the trial copy goes out: leadHours before the normal reel, never in the past (then: as soon as it's rendered). */
export function twinTime(originalIso: string, leadHours: number, now = Date.now()): string {
  const t = Date.parse(originalIso) - leadHours * 3600_000;
  return new Date(Math.max(t, now)).toISOString();
}

/** Does this post need a trial copy made now? */
export function needsTwin(p: Post, now = Date.now()): boolean {
  return (
    p.type === "reel" &&
    p.status === "approved" &&
    !p.twinOf &&
    !p.trial?.enabled &&
    !p.trialTwinId &&
    !p.companyTaskId && // agent-team posts carry their own owner approval hash
    !p.chapterOf &&
    p.daily?.kind !== "series" && // pre-approved series posts must go out byte-for-byte
    p.platforms?.instagram !== false &&
    !!p.mediaUrls?.length &&
    !!p.scheduledAt &&
    Date.parse(p.scheduledAt) > now
  );
}

/** The best hook variant that differs from the current hook and has no problem flags. */
export function pickHook(p: Pick<Post, "hook" | "hookVariants">): string | undefined {
  const cur = (p.hook ?? "").trim().toLowerCase();
  const ok = (p.hookVariants ?? []).filter((v) => v.text.trim() && v.text.trim().toLowerCase() !== cur);
  const clean = ok.filter((v) => !v.flags?.length);
  return [...(clean.length ? clean : ok)].sort((a, b) => b.score - a.score)[0]?.text.trim();
}

/** The copy of a post, before its new hook is applied. */
export function twinPost(p: Post, s: TrialTwinSettings, id = nanoid(10), now = Date.now()): Post {
  const x: Post = JSON.parse(JSON.stringify(p));
  for (const k of [
    "igMediaId", "igPermalink", "postedAt", "firstCommentId", "fbPostId", "fbPostedAt", "fbError", "channels", "publishWarnings",
    "hookVariants", "collaborators", "daily", "autopilot", "audioReview", "pictureReview", "soundCheckOverride", "pictureCheckOverride",
    "pictureFixes", "previewOnly", "previewFrames", "coverUrl", "coverRevision", "tiktok", "trialTwinId", "approvedPending", "error",
  ]) delete (x as any)[k];
  x.id = id;
  x.twinOf = p.id;
  x.title = `${p.title} (trial)`;
  x.trial = { enabled: true, graduation: s.graduation };
  x.platforms = { instagram: true, youtube: false, tiktok: false };
  x.scheduledAt = twinTime(p.scheduledAt!, s.leadHours, now);
  x.changeRequests = [];
  x.createdAt = x.updatedAt = new Date(now).toISOString();
  return x;
}

function dropTwin(twin: Post, why: string) {
  deletePostRow(twin.id);
  fs.rmSync(path.join(RENDERS_DIR, twin.id), { recursive: true, force: true });
  logEvent({ brandId: twin.brandId, action: "trial_twin_deleted", detail: { twinId: twin.id, of: twin.twinOf, why }, actor: "system" });
}

const UNSENT = (p: Post) => !["posted", "publishing"].includes(p.status);

/** Keep existing trial copies in step with their normal reel. */
function syncTwins(now: number) {
  for (const twin of listPosts().filter((p) => p.twinOf && UNSENT(p))) {
    const orig = getPost(twin.twinOf!);
    if (!orig) {
      dropTwin(twin, "the normal reel was deleted");
      continue;
    }
    if (!["approved", "publishing", "posted"].includes(orig.status)) {
      // sent back for changes / to Approvals: the copy goes too; a new one is made when it's approved again
      dropTwin(twin, `the normal reel is now "${orig.status}"`);
      updatePost(orig.id, (x) => void delete x.trialTwinId);
      continue;
    }
    if (orig.status === "approved" && orig.scheduledAt) {
      const s = trialTwinOf(getBrand(orig.brandId) ?? {});
      const want = twinTime(orig.scheduledAt, s.leadHours, now);
      // only move it when the normal reel moved (the copy's own time may sit at "now" while it renders)
      if (twin.scheduledAt && Math.abs(Date.parse(twin.scheduledAt) - Date.parse(want)) > 60_000 && Date.parse(want) > now)
        updatePost(twin.id, (x) => void (x.scheduledAt = want));
    }
  }
}

/** Make the trial copy: new id, best other hook, re-rendered, approved (approval of the normal reel covers it). */
export async function makeTwin(orig: Post, s: TrialTwinSettings, now = Date.now()): Promise<Post> {
  const twin = savePost(twinPost(orig, s, undefined, now));
  updatePost(orig.id, (x) => void (x.trialTwinId = twin.id));
  logEvent({ postId: twin.id, brandId: twin.brandId, action: "trial_twin_created", detail: { of: orig.id, scheduledAt: twin.scheduledAt }, actor: "system" });
  const { generateHooks } = await import("./growth.ts");
  const { requestChange } = await import("./change.ts");
  let hook: string | undefined;
  try {
    hook = pickHook((await generateHooks(twin.id, 3)).post);
  } catch (e: any) {
    console.warn(`[trial-twin] hooks for ${twin.id}: ${e?.message ?? e}`);
  }
  const text = hook
    ? `Change the hook to "${hook.replace(/"/g, "'")}". Keep the same language, script, scenes and message.`
    : "Give this reel a new hook with a different angle (a curiosity gap, a number or a direct callout). Keep the same language, script, scenes and message.";
  updatePost(twin.id, (x) => void (x.approvedPending = true)); // approved as soon as the new render is ready
  return requestChange(twin.id, text);
}

let busy = false;
export async function sweepTrialTwins(now = Date.now()): Promise<{ made: string[] }> {
  if (busy) return { made: [] };
  busy = true;
  const made: string[] = [];
  try {
    syncTwins(now);
    for (const b of listBrands()) {
      const s = trialTwinOf(b);
      if (!s.enabled || !b.igConnected) continue;
      for (const p of listPosts({ brandId: b.id, status: "approved" }).filter((x) => needsTwin(x, now))) {
        try {
          made.push((await makeTwin(p, s, now)).id);
        } catch (e: any) {
          console.warn(`[trial-twin] ${p.id}: ${e?.message ?? e}`);
        }
      }
    }
  } finally {
    busy = false;
  }
  if (made.length) console.log(`[trial-twin] made ${made.length} trial cop${made.length === 1 ? "y" : "ies"} at ${nowIso()}`);
  return { made };
}
