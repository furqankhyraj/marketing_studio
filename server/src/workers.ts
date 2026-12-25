// Background workers: scheduler (60s) and comment-keyword poller (120s).
import { nanoid } from "nanoid";
import type { Automation } from "../../shared/types.ts";
import { nowIso } from "./config.ts";
import { listPosts, getSettings, getBrand, listBrands, listAutomations, hasComment, saveComment, getIgCreds, updatePost } from "./db.ts";
import { workerMode } from "./cloud-config.ts";
import { startJob, watchStalls } from "./core/jobs.ts";
import { publishPost, refreshTokens, listRecentMedia, listMediaComments, replyToComment, privateReply, igUsername, publishingQuota } from "./instagram.ts";
import { enforceFeedDeadlines, holdSeriesPost, verifySeriesPost } from "./dailyjobs.ts";
import { engageActive, engageComment } from "./engage.ts";
import { offerForComment, offersOf } from "./offers.ts";
import { asBrandOwner } from "./core/user-settings.ts";
import { followTikTok, refreshAll as refreshVideoLogins, targetsOf } from "./video-channels.ts";

let schedulerBusy = false;
export async function schedulerTick() {
  if (schedulerBusy || workerMode()) return; // a render PC never publishes: the hosted Studio does
  schedulerBusy = true;
  try {
    enforceFeedDeadlines(); // daily-feed drafts not approved by their slot never post
    if (!getSettings().autoPublish) return;
    const now = Date.now();
    const due = listPosts({ status: "approved" }).filter((p) => p.scheduledAt && Date.parse(p.scheduledAt) <= now && p.mediaUrls.length);
    const quota = new Map<string, Awaited<ReturnType<typeof publishingQuota>>>();
    for (const p of due) {
      const t = targetsOf(p); // Instagram and/or YouTube / TikTok, as chosen when it was approved
      if (t.igMissing || (!t.instagram && !t.youtube && !t.tiktok && !t.facebook)) {
        const msg = t.igMissing ? "Waiting: Instagram is not connected for this brand" : "Waiting: none of the channels chosen for this post is connected and switched on";
        if (p.error !== msg) updatePost(p.id, (x) => void (x.error = msg));
        continue;
      }
      if (p.daily?.kind === "series") {
        const v = verifySeriesPost(p); // pre-approved series: only the exact approved image + caption
        if (!v.ok) {
          holdSeriesPost(p, v.reason);
          continue;
        }
      }
      if (t.instagram && !quota.has(p.brandId)) quota.set(p.brandId, await publishingQuota(p.brandId));
      const q = quota.get(p.brandId) ?? { used: 0, total: Infinity, source: "studio" as const };
      if (t.instagram && q.used >= q.total) {
        const msg = `Waiting: Instagram's limit of ${q.total} posts per 24 hours is reached (${q.source === "api" ? "per Instagram" : "counted by Studio"})`;
        if (p.error !== msg) updatePost(p.id, (x) => void (x.error = msg));
        continue;
      }
      try {
        console.log(`[scheduler] publishing post ${p.id} (${p.type}${p.daily ? `, daily ${p.daily.kind} ${p.daily.date}` : ""})`);
        await publishPost(p.id);
        if (t.instagram) q.used++;
      } catch (e: any) {
        console.warn(`[scheduler] publish failed for ${p.id}: ${e?.message}`);
      }
    }
  } finally {
    schedulerBusy = false;
  }
}

function matches(a: Automation, text: string): boolean {
  const kw = a.keyword.trim();
  if (!kw) return false;
  const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "iu").test(text);
}

let pollerBusy = false;
export async function commentPollTick() {
  if (pollerBusy || workerMode()) return;
  pollerBusy = true;
  try {
    for (const brand of listBrands()) {
      if (!brand.igConnected || !getIgCreds(brand.id)) continue;
      const autos = listAutomations(brand.id).filter((a) => a.enabled);
      if (!autos.length && !engageActive(brand) && !offersOf(brand).enabled) continue;
      try {
        await asBrandOwner(brand.id, () => pollBrand(brand.id, autos));
      } catch (e: any) {
        console.warn(`[comments] brand ${brand.id}: ${e?.message}`);
      }
    }
  } finally {
    pollerBusy = false;
  }
}

async function pollBrand(brandId: string, autos: Automation[]) {
  const posts = listPosts({ brandId });
  const mediaToPost = new Map(posts.filter((p) => p.igMediaId).map((p) => [p.igMediaId!, p.id]));
  const own = igUsername(brandId)?.toLowerCase();
  const media = await listRecentMedia(brandId, 10);
  // also include media of post-specific automations even if older
  const ids = new Set(media.map((m) => m.id));
  for (const a of autos) {
    const mid = a.postId ? posts.find((p) => p.id === a.postId)?.igMediaId : undefined;
    if (mid) ids.add(mid);
  }
  for (const p of posts) if (p.quiz?.enabled && p.igMediaId) ids.add(p.igMediaId); // quiz posts, even older ones
  const brand = getBrand(brandId)!;
  for (const mediaId of ids) {
    let comments: Awaited<ReturnType<typeof listMediaComments>> = [];
    try {
      comments = await listMediaComments(brandId, mediaId);
    } catch (e: any) {
      console.warn(`[comments] media ${mediaId}: ${e?.message}`);
      continue;
    }
    for (const c of comments) {
      if (hasComment(c.id)) continue;
      const username = c.username ?? c.from?.username ?? "";
      if (own && username.toLowerCase() === own) continue;
      const ts = Date.parse(c.timestamp);
      const postId = mediaToPost.get(mediaId);
      const auto = autos.find((a) => (!a.postId || a.postId === postId) && ts >= Date.parse(a.createdAt) && matches(a, c.text ?? ""));
      if (!auto) {
        // no keyword: quiz answer, question for the owner, thank-you reply or nothing (engage.ts)
        const post = posts.find((p) => p.id === postId);
        const log = await engageComment(brand, mediaId, post, { id: c.id, text: c.text ?? "", username, timestamp: c.timestamp });
        await offerForComment(brand, post, log).catch((e) => console.warn(`[offers] ${brandId}: ${e?.message ?? e}`)); // (a) one private reply with an approved offer, if nothing else used it
        saveComment(log);
        continue;
      }
      const log = {
        id: nanoid(12),
        brandId,
        igCommentId: c.id,
        igMediaId: mediaId,
        username,
        text: c.text ?? "",
        matchedKeyword: auto?.keyword,
        kind: "keyword" as const,
        replied: false,
        dmSent: false,
        error: undefined as string | undefined,
        createdAt: nowIso(),
      };
      if (auto) {
        const errs: string[] = [];
        try {
          if (auto.replyText.trim()) {
            await replyToComment(brandId, c.id, auto.replyText.replace(/\{username\}/g, username));
            log.replied = true;
          }
        } catch (e: any) {
          errs.push(`reply: ${e?.message}`);
        }
        try {
          const dm = [auto.dmText.replace(/\{username\}/g, username), auto.link].filter(Boolean).join("\n\n");
          if (dm.trim()) {
            await privateReply(brandId, c.id, dm);
            log.dmSent = true;
          }
        } catch (e: any) {
          errs.push(`dm: ${e?.message}`);
        }
        if (errs.length) log.error = errs.join("; ");
      }
      saveComment(log);
    }
  }
}

export function startWorkers() {
  watchStalls();
  startJob({ name: "trial-twins", label: "Instagram: trial-reel copies of approved reels", everyMs: 5 * 60_000, firstMs: 60_000, skipsOnRenderPc: true, keepAlive: true }, async () => {
    if (workerMode()) return;
    await (await import("./trial-twin.ts")).sweepTrialTwins();
  });
  startJob({ name: "scheduler", label: "Instagram: publish approved posts", everyMs: 60_000, firstMs: 5_000, skipsOnRenderPc: true, keepAlive: true }, schedulerTick);
  startJob({ name: "comments", label: "Instagram: read new comments", everyMs: 120_000, firstMs: 15_000, skipsOnRenderPc: true, keepAlive: true }, commentPollTick);
  startJob({ name: "video-refresh", label: "YouTube / TikTok: refresh login tokens", everyMs: 12 * 3600_000, firstMs: 60_000, skipsOnRenderPc: true, keepAlive: true }, refreshVideoLogins);
  startJob({ name: "tiktok-follow", label: "TikTok: follow posts still processing", everyMs: 5 * 60_000, firstMs: 90_000, skipsOnRenderPc: true, keepAlive: true }, followTikTok);
  startJob({ name: "ig-refresh", label: "Instagram: refresh login tokens", everyMs: 12 * 3600_000, firstMs: 30_000, keepAlive: true }, refreshTokens);
  void import("./answers.ts").then((m) => m.startAnswerWorkers()); // Facebook Page comments + website re-reads for automatic answers
  void import("./linkedin.ts").then((m) => m.startLinkedIn()); // daily LinkedIn draft + connection expiry notices
  void import("./whatsapp.ts").then((m) => m.startWhatsapp()); // WhatsApp replies a restart or outage left open
  void import("./autopilot.ts").then((m) => m.startAutopilot()); // weekly content autopilot
  void import("./drawn-story.ts").then((m) => m.startDrawnStories()); // draws the worlds of drawn-story reels
  void import("./pinterest.ts").then((m) => m.startPinterestWorker()); // Pinterest pin queue
  void import("./company/routes.ts").then((m) => m.startCompanyWorkers()); // the agent team, approval emails, GitHub clone counts
  void import("./research/index.ts").then((m) => m.startResearchWorker()); // weekly competitor/ad refresh for watched brands
  void import("./dailyjobs.ts").then((m) => m.startDailyJobs()); // daily feed drafts + pre-approved recurring series
  void import("./growth.ts").then((m) => m.startCoverWatcher()); // reel covers on a local Studio (was started while registering routes)
  // weekly trend report + keyword bank + daily growth & plan email + format lab research (each brand's own day/time; checked every 10 minutes)
  startJob({ name: "reports", label: "Brands: trend report, daily email and format lab", everyMs: 10 * 60_000, firstMs: 60_000 }, () =>
    Promise.all([import("./trends.ts"), import("./digest-email.ts"), import("./formats.ts"), import("./keyword-bank.ts")]).then(([t, d, f, k]) => Promise.all([t.trendsTick(), d.digestTick(), f.formatsTick(), k.keywordBankTick()])),
  );
}
