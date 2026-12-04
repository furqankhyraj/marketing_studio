// Posts made by the agent team publish only with the owner's approval of exactly this version: words, image, alt text and time.
import crypto from "node:crypto";
import fs from "node:fs";
import type { Post } from "../../../shared/types.ts";
import "../../../shared/company.ts";
import { localPathForUrl, nowIso } from "../config.ts";
import { updatePost } from "../db.ts";
import { fullCaption } from "../posts.ts";

export const sha = (x: unknown) => crypto.createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex");
const seen = new Map<string, string>(); // the inbox is read often and videos are large: hash each version of a file once
const fileSha = (url: string) => {
  const f = localPathForUrl(url);
  const st = f && fs.statSync(f, { throwIfNoEntry: false });
  if (!f || !st) return url;
  const version = `${f}:${st.mtimeMs}:${st.size}`;
  if (!seen.has(version)) {
    if (seen.size > 2000) seen.clear();
    seen.set(version, crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"));
  }
  return seen.get(version)!;
};
export const postHash = (p: Post, when = p.scheduledAt) => sha([p.id, p.brandId, p.type, fullCaption(p), p.altText ?? [], p.collaborators ?? [], p.mediaUrls.map(fileSha), when ?? ""]);

export function recordApproval(postId: string, by: string) {
  return updatePost(postId, (x: Post) => void (x.ownerApproval = { hash: postHash(x), by, at: nowIso() }));
}
/** Why this post may not publish now, or undefined when it may. Posts not made by the team keep Studio's own rules. */
export function blockedReason(p: Post): string | undefined {
  if (!p.companyTaskId) return undefined;
  if (!p.ownerApproval) return "The owner hasn't approved this post";
  if (p.ownerApproval.hash !== postHash(p)) return "This post changed after it was approved. Approve the new version";
  if (p.scheduledAt && Date.parse(p.scheduledAt) > Date.now() + 60_000) return "This post was approved for its scheduled time, not for now";
  return undefined;
}
