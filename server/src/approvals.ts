// One inbox for everything that needs the owner's yes. Each part of Studio adds a source; an approval covers exactly the
// version the owner saw (contentHash), and only the signed-in dashboard can give it. Emails carry the exact content and a
// link that opens the page; opening a link never approves anything.
import type { ApprovalItem } from "../../shared/company.ts";
import type { Post } from "../../shared/types.ts";
import { HOSTED, SERVER_URL, WEB_URL, nowIso } from "./config.ts";
import * as db from "./db.ts";
import { mailProvider, sendMail } from "./digest-email.ts";
import { fullCaption } from "./posts.ts";
import { nextSlotForBrand } from "./schedule.ts";
import { postHash, recordApproval, sha } from "./company/guard.ts";
import { approvePlan, planHash, planText, planWaiting, sendBackPlan, sendBackPost } from "./company/social.ts";
import { httpErr, listTasks, say } from "./company/store.ts";

export interface ApprovalSource {
  id: string;
  ownEmail?: boolean; // this source already emails its own items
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

/** `broken` collects the sources that couldn't be read. */
export async function pendingApprovals(broken?: string[]): Promise<ApprovalItem[]> {
  const all = await Promise.all(
    [...sources.values()].map(async (s) => {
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
export const approve = async (source: string, id: string, seen: unknown, by: string) => {
  if (typeof seen !== "string" || !seen) throw httpErr(400, "Open the item and approve the version you see");
  return sourceOf(source).approve(id, seen, by);
};
export const reject = async (source: string, id: string, by: string, note?: string) => sourceOf(source).reject(id, by, note);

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
  pending: () =>
    db.listPosts({ status: "ready" }).map((p) => {
      const when = postTime(p);
      return {
        source: "post", id: p.id, brandId: p.brandId, kind: "publish" as const, title: p.title, text: `${fullCaption(p)}${p.altText?.some(Boolean) ? `\n\nImage description: ${p.altText.join(" / ")}` : ""}`,
        imageUrls: p.mediaUrls, when, warning: db.getBrand(p.brandId)?.igConnected ? undefined : "Instagram isn't connected for this brand, so it won't go out until you connect it",
        contentHash: postHash(p, when), createdAt: p.createdAt, detailUrl: `/library?post=${p.id}`, canSendBack: !!p.companyTaskId,
      };
    }),
  approve: (id, seen, by) => {
    const p = readyPost(id);
    const when = postTime(p);
    if (postHash(p, when) !== seen) throw httpErr(409, "This post or its time changed since you opened it. Look at the new version, then approve");
    db.updatePost(id, (x: Post) => {
      x.scheduledAt = when;
      x.status = "approved";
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
    return db.updatePost(id, (x: Post) => void (x.status = "draft")); // kept in the library, not deleted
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
export const approvalLink = (i: ApprovalItem) => `${portalUrl}/company/approvals?item=${encodeURIComponent(`${i.source}:${i.id}`)}`;
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: db.timezone(), weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const KIND: Record<ApprovalItem["kind"], string> = { publish: "Publish", spend: "Spend money", message: "Send a message", delete: "Delete", deploy: "Deploy", plan: "Approve a plan" };

export function approvalEmail(items: ApprovalItem[]) {
  const subject = items.length === 1 ? `Needs your approval: ${items[0].title}` : `${items.length} things need your approval`;
  const meta = (i: ApprovalItem) => [KIND[i.kind], i.brandName, when(i.when)].filter(Boolean).join(" · ");
  const text = items.map((i) => `${i.title}\n${meta(i)}\n\n${i.text}${i.warning ? `\n\nNote: ${i.warning}` : ""}${i.imageUrls.map((u) => `\nImage: ${u}`).join("")}\n\nOpen: ${approvalLink(i)}`).join("\n\n----------\n\n");
  const html = `<div style="font:16px/1.5 system-ui,sans-serif;max-width:600px;margin:auto;color:#18181b">${items
    .map(
      (i) => `<div style="border:1px solid #e4e4e7;border-radius:12px;padding:20px;margin:0 0 16px"><div style="color:#71717a;font-size:14px">${esc(meta(i))}</div><h2 style="font-size:18px;margin:4px 0 12px">${esc(i.title)}</h2>${i.imageUrls
        .filter((u) => /\.(jpe?g|png|webp)(\?|$)/i.test(u))
        .map((u) => `<img src="${esc(u)}" alt="" style="max-width:100%;border-radius:8px;margin:0 0 12px">`)
        .join("")}<div style="white-space:pre-wrap" dir="auto">${esc(i.text)}</div>${i.warning ? `<p style="color:#b45309">${esc(i.warning)}</p>` : ""}<p style="margin:16px 0 0"><a href="${esc(approvalLink(i))}" style="background:#18181b;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;display:inline-block">Open and decide</a></p></div>`,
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
