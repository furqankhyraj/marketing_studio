// One inbox for everything that needs the owner's yes. Each part of Studio adds a source; an approval covers exactly the
// version the owner saw (contentHash), and only the signed-in dashboard can give it. Emails carry the exact content and a
// link that opens the page; opening a link never approves anything.
import { audioBlock } from "./audio-review-core.ts";
import { repeatBlock } from "./longvideo.ts";
import { current as currentPictureReview, pictureBlock, pictureHeld } from "./picture-review.ts";
import type { Express, Request } from "express";
import type { ApprovalItem } from "../../shared/company.ts";
import type { Post } from "../../shared/types.ts";
import { HOSTED, SERVER_URL, WEB_URL, nowIso } from "./config.ts";
import * as db from "./db.ts";
import { mailProvider, sendMail } from "./digest-email.ts";
import { fullCaption } from "./posts.ts";
import { nextSlotForBrand } from "./schedule.ts";
import { postHash, recordApproval, sha } from "./company/guard.ts";
import { describeTargets, platformsForApproval, targetsOf } from "./video-channels.ts";
import { whyCheck } from "./desire.ts";
/** What the owner sees on the card: the post, its time and where it goes. */
const cardHash = (p: Post, when?: string) => sha([postHash(p, when), describeTargets(p, platformsForApproval(p))]);
/** Nothing connected that this post could go to. */
/** The approval card's WHY line (advice only). */
function whyLine(p: Post): { ok: boolean; text: string } {
  const w = whyCheck(p);
  return w.ok ? { ok: true, text: `Viewer desire: ${w.desire}${w.payoff ? ` (${w.payoff})` : ""}` } : { ok: false, text: w.note ?? "No viewer desire" };
}
function postWarning(p: Post): string | undefined {
  const pictures = pictureBlock(p, true) ?? (currentPictureReview(p) && p.pictureReview!.status === "error" ? `The picture check couldn't run (${p.pictureReview!.error ?? "unknown error"}): look at every picture yourself` : undefined);
  if (pictures) return pictures;
  const t = targetsOf({ ...p, platforms: platformsForApproval(p) });
  return t.instagram || t.youtube || t.tiktok ? undefined : "Instagram isn't connected for this brand, so it won't go out until you connect it";
}
import { approvePlan, planHash, planText, planWaiting, sendBackPlan, sendBackPost } from "./company/social.ts";
import { httpErr, listTasks, say } from "./company/store.ts";

export interface ApprovalSource {
  id: string;
  ownEmail?: boolean; // this source already emails its own items
  /** Items belong to one brand, so any signed-in user sees their own (posts, LinkedIn, pins). Others are the owner's company work. */
  brand?: boolean;
  pending(): ApprovalItem[] | Promise<ApprovalItem[]>;
  approve(itemId: string, seenHash: string, by: string): unknown;
  reject(itemId: string, by: string, note?: string): unknown;
}
const sources = new Map<string, ApprovalSource>();
export const registerApprovalSource = (s: ApprovalSource) => void sources.set(s.id, s);
const sourceOf = (id: string) => {
  const s = sources.get(id);
  if (!s) throw httpErr(404, "Unknown kind of approval");
  return s;
};

/** `broken` collects the sources that couldn't be read. `brandOnly`: leave out the owner's company sources (for a member). */
export async function pendingApprovals(broken?: string[], brandOnly = false): Promise<ApprovalItem[]> {
  const all = await Promise.all(
    [...sources.values()].filter((s) => !brandOnly || s.brand).map(async (s) => {
      try {
        return await s.pending();
      } catch (e: any) {
        console.warn(`[approvals] ${s.id}:`, e?.message ?? e); // one broken source doesn't hide the others
        broken?.push(s.id);
        return [];
      }
    }),
  );
  return all.flat().map((i) => ({ ...i, brandName: i.brandId ? db.getBrand(i.brandId)?.name : undefined })).sort((a, b) => (a.when ?? a.createdAt).localeCompare(b.when ?? b.createdAt));
}
const decided: (() => unknown)[] = [];
/** Runs after any approval or rejection (the agent team moves its tasks on). */
export const onDecided = (fn: () => unknown) => void decided.push(fn);
const after = async () => {
  for (const fn of decided) await fn();
};
/** `brandOnly`: a member may decide only on their own brands' items. */
export const approve = async (source: string, id: string, seen: unknown, by: string, brandOnly = false) => {
  if (typeof seen !== "string" || !seen) throw httpErr(400, "Open the item and approve the version you see");
  const s = sourceOf(source);
  if (brandOnly && !s.brand) throw httpErr(403, "Only the owner of this Studio can do that");
  const r = await s.approve(id, seen, by);
  await after();
  return r;
};
export const reject = async (source: string, id: string, by: string, note?: string, brandOnly = false) => {
  const s = sourceOf(source);
  if (brandOnly && !s.brand) throw httpErr(403, "Only the owner of this Studio can do that");
  const r = await s.reject(id, by, note);
  await after();
  return r;
};

// ---------- the agent team's plans ----------
registerApprovalSource({
  id: "plan",
  pending: () =>
    listTasks().filter(planWaiting).map((t) => ({
      source: "plan", id: t.id, brandId: t.brandId, kind: "plan" as const, title: `Strategy and calendar: ${t.title}`, text: planText(t), imageUrls: [],
      contentHash: planHash(t), createdAt: t.updatedAt, detailUrl: `/company?task=${t.id}`, canSendBack: true,
    })),
  approve: (id, seen) => approvePlan(id, seen),
  reject: (id, by, note) => sendBackPlan(id, by, note ?? ""),
});

// ---------- finished posts ----------
/** When it would go out: its own time, or the brand's next free slot when that has passed. */
function postTime(p: Post): string | undefined {
  if (p.daily || (p.scheduledAt && Date.parse(p.scheduledAt) > Date.now())) return p.scheduledAt;
  const b = db.getBrand(p.brandId);
  return b && nextSlotForBrand(b, new Date(Math.floor(Date.now() / 3600_000) * 3600_000 + 3600_000));
}
const readyPost = (id: string) => {
  const p = db.getPost(id);
  if (!p || p.status !== "ready") throw httpErr(409, "This post isn't waiting for approval any more");
  return p;
};
registerApprovalSource({
  id: "post",
  brand: true,
  pending: () =>
    // a reel whose pictures failed the check (it is fixing itself, or waits in the Library) or are still being checked
    // isn't the owner's to look at yet (18 Dec 2026: a failed reel reached Approvals with the failure as a note)
    db.listPosts({ status: "ready" }).filter((p) => !pictureHeld(p)).map((p) => {
      const when = postTime(p);
      return {
        source: "post", id: p.id, brandId: p.brandId, kind: "publish" as const, title: p.title, text: `${fullCaption(p)}${p.altText?.some(Boolean) ? `\n\nImage description: ${p.altText.join(" / ")}` : ""}`,
        imageUrls: p.mediaUrls, when, warning: postWarning(p), goesTo: describeTargets(p, platformsForApproval(p)), why: whyLine(p),
        contentHash: cardHash(p, when), createdAt: p.createdAt, detailUrl: `/library?post=${p.id}`, canSendBack: !!p.companyTaskId,
        ...(p.audioReview && p.audioReview.revision === p.revision ? { audio: p.audioReview } : {}),
      };
    }),
  approve: (id, seen, by) => {
    const p = readyPost(id);
    const when = postTime(p);
    if (cardHash(p, when) !== seen) throw httpErr(409, "This post, its time or its channels changed since you opened it. Look at the new version, then approve");
    const audio = audioBlock(p, true) ?? pictureBlock(p, true) ?? repeatBlock(p);
    if (audio) throw httpErr(409, audio);
    const platforms = platformsForApproval(p); // the channels shown on the card (the brand's switches) are part of the approval
    db.updatePost(id, (x: Post) => {
      x.scheduledAt = when;
      x.status = "approved";
      x.platforms = platforms;
      x.error = undefined;
    });
    db.logEvent({ postId: id, brandId: p.brandId, action: "approved", detail: { scheduledAt: when, revision: p.revision, title: p.title, by } });
    if (p.companyTaskId) say(p.companyTaskId, "You", `Approved “${p.title}”`, "done");
    return recordApproval(id, by);
  },
  reject: async (id, by, note) => {
    const p = readyPost(id);
    if (p.companyTaskId && note) return sendBackPost(p, by, note);
    db.logEvent({ postId: id, brandId: p.brandId, action: "declined", detail: { title: p.title, by } });
    // a skipped / declined post is deleted (owner, 18 Dec 2026: "jo dropped ya skip ho woh delete hojani chahyeh");
    // a short record stays in the brand's rejections so the planner learns from it
    const { rejectAndDelete } = await import("./rejections.ts");
    await rejectAndDelete(id, { reasons: ["other"], note: note || "Skipped in Approve" }, by);
    return { ...p, status: "deleted" } as unknown as Post;
  },
});

// ---------- email ----------
const EMAIL = /^[^\s@<>,"]+@[^\s@<>,"]+\.[^\s@<>,"]+$/;
export const ownerEmail = () => db.getSetting("companyEmail") ?? "";
export function setOwnerEmail(v: unknown) {
  const e = String(v ?? "").trim();
  if (e && !EMAIL.test(e)) throw httpErr(400, "That isn't a valid email address");
  db.setSetting("companyEmail", e);
}
export const emailProblem = (): string | undefined => {
  if (!ownerEmail()) return "No email address yet";
  const p = mailProvider();
  return p.kind === "none" || p.missing.length ? `The server can't send email yet: ${p.missing.join(", ")}` : undefined;
};
/** Everything the owner sees, and nobody else's brands (hosted Studios can have more than one user). */
export function asOwner<T>(fn: () => T): T {
  const id = HOSTED ? db.getSetting("ownerUserId") : undefined;
  return id ? db.userStore.run({ id, role: "owner" }, fn) : fn();
}
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export const portalUrl = HOSTED ? SERVER_URL : WEB_URL;
export const approvalLink = (i: ApprovalItem) => `${portalUrl}/approvals?item=${encodeURIComponent(`${i.source}:${i.id}`)}`;
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: db.timezone(), weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const KIND: Record<ApprovalItem["kind"], string> = { publish: "Publish", spend: "Spend money", message: "Send a message", delete: "Delete", deploy: "Deploy", plan: "Approve a plan" };

export function approvalEmail(items: ApprovalItem[]) {
  const subject = items.length === 1 ? `Needs your approval: ${items[0].title}` : `${items.length} things need your approval`;
  const meta = (i: ApprovalItem) => [KIND[i.kind], i.brandName, when(i.when)].filter(Boolean).join(" · ");
  const text = items.map((i) => `${i.title}\n${meta(i)}\n\n${i.text}${i.goesTo ? `\n\nGoes to: ${i.goesTo}` : ""}${i.why ? `\n${i.why.text}` : ""}${i.warning ? `\n\nNote: ${i.warning}` : ""}${i.imageUrls.map((u) => `\nImage: ${u}`).join("")}\n\nOpen: ${approvalLink(i)}`).join("\n\n----------\n\n");
  const html = `<div style="font:16px/1.5 system-ui,sans-serif;max-width:600px;margin:auto;color:#18181b">${items
    .map(
      (i) => `<div style="border:1px solid #e4e4e7;border-radius:12px;padding:20px;margin:0 0 16px"><div style="color:#71717a;font-size:14px">${esc(meta(i))}</div><h2 style="font-size:18px;margin:4px 0 12px">${esc(i.title)}</h2>${i.imageUrls
        .filter((u) => /\.(jpe?g|png|webp)(\?|$)/i.test(u))
        .map((u) => `<img src="${esc(u)}" alt="" style="max-width:100%;border-radius:8px;margin:0 0 12px">`)
        .join("")}<div style="white-space:pre-wrap" dir="auto">${esc(i.text)}</div>${i.goesTo ? `<p style="color:#52525b">Goes to: ${esc(i.goesTo)}</p>` : ""}${i.warning ? `<p style="color:#b45309">${esc(i.warning)}</p>` : ""}<p style="margin:16px 0 0"><a href="${esc(approvalLink(i))}" style="background:#18181b;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;display:inline-block">Open and decide</a></p></div>`,
    )
    .join("")}</div>`;
  return { subject, html, text };
}

let sending = false;
let retryAt = 0;
/** Email new items once. An edited item counts as new; a moved time doesn't. */
export async function approvalEmailTick() {
  if (sending || emailProblem() || Date.now() < retryAt) return;
  sending = true;
  try {
    const items = (await asOwner(() => pendingApprovals())).filter((i) => !sources.get(i.source)?.ownEmail);
    const seen = (i: ApprovalItem) => sha([i.title, i.text, i.imageUrls]);
    const done = db.db.prepare("SELECT seen FROM company_approvals WHERE source = ? AND item_id = ?");
    const fresh = items.filter((i) => (done.get(i.source, i.id) as any)?.seen !== seen(i)).slice(0, 15); // the rest follow in the next email
    if (!fresh.length) return;
    const m = approvalEmail(fresh);
    await sendMail([ownerEmail()], m.subject, m.html, m.text);
    for (const i of fresh) db.db.prepare("INSERT OR REPLACE INTO company_approvals(source, item_id, seen, emailed_at) VALUES(?, ?, ?, ?)").run(i.source, i.id, seen(i), nowIso());
    db.setSetting("companyEmailError", "");
  } catch (e: any) {
    retryAt = Date.now() + 15 * 60_000;
    db.setSetting("companyEmailError", `${nowIso().slice(0, 16)}: ${String(e?.message ?? e).slice(0, 300)}`);
  } finally {
    sending = false;
  }
}
/** link: the portal page with what it is about, so the owner lands on it (owner, 8 Dec 2026). */
export async function alertOwner(subject: string, text: string, link = "/company") {
  if (emailProblem()) return;
  const url = `${portalUrl}${link}`;
  await sendMail([ownerEmail()], subject, `<div style="font:16px/1.5 system-ui,sans-serif;white-space:pre-wrap">${esc(text)}\n\n<a href="${esc(url)}">${link === "/company" ? "Open the portal" : "See it in the portal"}</a></div>`, `${text}\n\n${url}`).catch((e) => db.setSetting("companyEmailError", String(e?.message ?? e).slice(0, 300)));
}

// ---------- /api/approvals: the one inbox for every signed-in user ----------
// The owner sees everything. A member sees and decides only on their own brands' items (posts, LinkedIn, pins), because
// the data layer already hides other people's brands and the company sources are left out for them.
const isMember = (req: Request) => ((req as any).user as db.ScopeUser | undefined)?.role === "member";
export function registerApprovalRoutes(app: Express, dashboardOnly: (req: Request) => string) {
  const list = (req: Request) => pendingApprovals(undefined, isMember(req));
  app.get("/api/approvals", async (req, res) => res.json(await list(req)));
  app.get("/api/approvals/count", async (req, res) => res.json({ count: (await list(req)).length }));
  app.post("/api/approvals/:source/:id/approve", async (req, res) => {
    const by = dashboardOnly(req);
    await approve(String(req.params.source), String(req.params.id), req.body?.contentHash, by, isMember(req));
    res.json(await list(req));
  });
  app.post("/api/approvals/:source/:id/reject", async (req, res) => {
    const by = dashboardOnly(req);
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 2000) || undefined : undefined;
    await reject(String(req.params.source), String(req.params.id), by, note, isMember(req));
    res.json(await list(req));
  });
}
