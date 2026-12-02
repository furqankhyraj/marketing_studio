// HTTP routes for Meta Ads (read-only, phase 1). Thin: validate, call read.ts, return compact JSON.
//   GET  /api/meta-ads/accounts[?brandId]          ad accounts the token can see
//   GET  /api/brands/:id/meta-ads[?check=1]        config + token source (+ live account check)
//   PUT  /api/brands/:id/meta-ads                  {adAccountId?, pageId?, token?, fromEnv?}
//   GET  /api/brands/:id/meta-ads/performance      ?level&datePreset | since&until &ids=1,2
//   GET  /api/brands/:id/meta-ads/campaigns        ?status=ACTIVE,PAUSED
//   GET  /api/brands/:id/meta-ads/adsets           ?campaignId&status
//   GET  /api/brands/:id/meta-ads/ads              ?adsetId|campaignId&status
//   GET  /api/brands/:id/meta-ads/creatives        ?adId|adsetId|campaignId
//   GET  /api/brands/:id/meta-ads/setup            checklist with live status + direct Meta links
//   GET|PUT /api/meta-ads/setup                    your business portfolio id + app id {businessId, appId}
//   GET  /api/brands/:id/meta-ads/lookup           ?kind=locations|interests|pixels|instagram&q=
//   POST /api/brands/:id/meta-ads/estimate         targeting (as for create_adset) + breakdown none|age|gender|city; read-only
//   POST /api/brands/:id/meta-ads/write/:action    set_status | update_daily_budget | duplicate_adset | upload_media |
//                                                  create_campaign | create_adset | create_creative | create_ad
//                                                  body: {...input, confirm?: boolean, changeId?: string}
//                                                  without confirm → preview only; nothing is sent to Meta
import type { Express, Request } from "express";
import type { MetaAdsStatus, MetaLevel } from "../../../shared/types.ts";
import * as db from "../db.ts";
import { HOSTED } from "../config.ts";
import { MetaApiError, graphVersion } from "./graph.ts";
import { getAdAccount, getAdCreatives, getPerformance, listAdAccounts, listAdSets, listAds, listCampaigns } from "./read.ts";
import { brandConfig, graphFor, requireAccount, saveBrandConfig, setBrandToken, tokenSource, uploaderFor } from "./store.ts";
import { lintCopy } from "../copy.ts";
import { lookup, uploadMedia, type LookupKind } from "./media.ts";
import { estimateAudience } from "./estimate.ts";
import { agencyIds, saveAgencyIds, setupGuide } from "./setup.ts";
import { planCreateAd, planCreateIgEngagementAudience, planCreateAdSet, planCreateCampaign, planCreateCreative, planDailyBudget, planDuplicateAdset, planSetStatus, runWrite, type PlannedWrite } from "./write.ts";
import type { MetaWriteResult } from "../../../shared/types.ts";

const httpErr = (e: unknown) => {
  if (e instanceof MetaApiError) return Object.assign(new Error(e.message), { status: e.status });
  return e;
};
const wrap = <T>(fn: (req: Request) => Promise<T> | T) => async (req: Request, res: any) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    throw httpErr(e);
  }
};
const brandId = (req: Request) => {
  const id = String(req.params.id);
  if (!db.getBrand(id)) throw new MetaApiError("not_found", "Brand not found");
  return id;
};
const q = (req: Request, k: string) => {
  const v = req.query[k];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
};
const list = (req: Request, k: string) => q(req, k)?.split(",").map((s) => s.trim()).filter(Boolean);

export function registerMetaAdsRoutes(app: Express) {
  app.get("/api/meta-ads/accounts", wrap(async (req) => {
    const b = q(req, "brandId");
    if (b && !db.getBrand(b)) throw new MetaApiError("not_found", "Brand not found");
    return listAdAccounts(graphFor(b));
  }));

  app.get("/api/brands/:id/meta-ads", wrap(async (req): Promise<MetaAdsStatus> => {
    const id = brandId(req);
    const cfg = brandConfig(id);
    const status: MetaAdsStatus = { brandId: id, ...cfg, tokenSource: tokenSource(id), apiVersion: graphVersion() };
    if (q(req, "check") && cfg.adAccountId && status.tokenSource !== "none") {
      try {
        status.account = await getAdAccount(graphFor(id), cfg.adAccountId);
      } catch (e) {
        status.error = (e as Error).message;
      }
    }
    return status;
  }));

  app.put("/api/brands/:id/meta-ads", wrap(async (req) => {
    const id = brandId(req);
    const b = req.body ?? {};
    if (typeof b.token === "string") {
      // tokens only through the dashboard on the hosted Studio (never through an agent / chat)
      if (HOSTED && ((req as any).principal !== "session" || req.get("x-actor") !== "dashboard")) throw new MetaApiError("permission", "Save the Meta Ads token yourself in the Studio dashboard; never paste tokens into a chat", undefined, undefined, 403);
      setBrandToken(id, b.token.trim() || null); // "" clears the brand's own token
    }
    const cfg = saveBrandConfig(id, { adAccountId: b.adAccountId, pageId: b.pageId, instagramUserId: b.instagramUserId, pixelId: b.pixelId, clientBusinessId: b.clientBusinessId, fromEnv: b.fromEnv === true });
    db.logEvent({ brandId: id, action: "meta_ads_config", detail: { ...cfg, tokenChanged: typeof b.token === "string" } });
    // verify straight away so a wrong id or missing permission shows up now, not on the first report
    let account;
    let error: string | undefined;
    if (cfg.adAccountId && tokenSource(id) !== "none") {
      try {
        account = await getAdAccount(graphFor(id), cfg.adAccountId);
      } catch (e) {
        error = (e as Error).message;
      }
    }
    return { brandId: id, ...cfg, tokenSource: tokenSource(id), apiVersion: graphVersion(), account, error } satisfies MetaAdsStatus;
  }));

  app.get("/api/brands/:id/meta-ads/performance", wrap((req) => {
    const id = brandId(req);
    return getPerformance(graphFor(id), requireAccount(id), {
      level: (q(req, "level") ?? "account") as MetaLevel,
      datePreset: q(req, "datePreset"),
      since: q(req, "since"),
      until: q(req, "until"),
      filterIds: list(req, "ids"),
      limit: Number(q(req, "limit")) || undefined,
    });
  }));

  app.get("/api/brands/:id/meta-ads/campaigns", wrap((req) => {
    const id = brandId(req);
    return listCampaigns(graphFor(id), requireAccount(id), { statuses: list(req, "status"), limit: Number(q(req, "limit")) || undefined });
  }));

  app.get("/api/brands/:id/meta-ads/adsets", wrap((req) => {
    const id = brandId(req);
    return listAdSets(graphFor(id), requireAccount(id), { campaignId: q(req, "campaignId"), statuses: list(req, "status"), limit: Number(q(req, "limit")) || undefined });
  }));

  app.get("/api/brands/:id/meta-ads/ads", wrap((req) => {
    const id = brandId(req);
    return listAds(graphFor(id), requireAccount(id), { adsetId: q(req, "adsetId"), campaignId: q(req, "campaignId"), statuses: list(req, "status"), limit: Number(q(req, "limit")) || undefined });
  }));

  app.get("/api/brands/:id/meta-ads/creatives", wrap((req) => {
    const id = brandId(req);
    return getAdCreatives(graphFor(id), requireAccount(id), { adId: q(req, "adId"), adsetId: q(req, "adsetId"), campaignId: q(req, "campaignId") });
  }));

  // ---------------------------------------------------------------- setup (user-friendly checklist)
  app.get("/api/meta-ads/setup", wrap(() => agencyIds()));
  app.put("/api/meta-ads/setup", wrap((req) => saveAgencyIds({ businessId: req.body?.businessId, appId: req.body?.appId })));
  app.get("/api/brands/:id/meta-ads/setup", wrap((req) => setupGuide(brandId(req))));

  // ---------------------------------------------------------------- audience size check (read-only)
  app.post("/api/brands/:id/meta-ads/estimate", wrap(async (req) => {
    const id = brandId(req);
    const g = graphFor(id);
    return estimateAudience(g, await getAdAccount(g, requireAccount(id)), req.body ?? {});
  }));

  // ---------------------------------------------------------------- lookups
  app.get("/api/brands/:id/meta-ads/lookup", wrap(async (req) => {
    const id = brandId(req);
    const g = graphFor(id);
    const kind = (q(req, "kind") ?? "") as LookupKind;
    const account = kind === "locations" || kind === "interests" ? ({ id: "", name: "", currency: "", status: "" } as any) : await getAdAccount(g, requireAccount(id));
    return lookup(g, account, brandConfig(id), kind, q(req, "q"));
  }));

  // ---------------------------------------------------------------- writes: preview by default, confirm applies
  const copyLint = (t: string) => lintCopy(t).issues.map((i) => `"${i.phrase}": ${i.why}`);
  app.post("/api/brands/:id/meta-ads/write/:action", wrap(async (req): Promise<MetaWriteResult> => {
    const id = brandId(req);
    const action = String(req.params.action);
    const b = (req.body ?? {}) as Record<string, any>;
    const g = graphFor(id);
    const account = await getAdAccount(g, requireAccount(id));
    const cfg = brandConfig(id);
    const opts = { confirm: b.confirm === true, changeId: typeof b.changeId === "string" ? b.changeId : undefined };
    // spending money (turning delivery on, changing a budget) needs the user's explicit OK on top of the preview
    const spends = (action === "set_status" && b.status === "ACTIVE") || action === "update_daily_budget";
    if (opts.confirm && spends && b.userConfirmed !== true)
      throw new MetaApiError("invalid_param", "Turning ads on or changing a budget spends money: show the user the preview and only confirm with userConfirmed: true after they explicitly say yes to this exact change.", undefined, undefined, 400);
    let out: MetaWriteResult;
    if (action === "upload_media") out = await uploadMedia(g, uploaderFor(id), account, id, { assetId: b.assetId, postId: b.postId, index: b.index, title: b.title }, opts);
    else {
      let plan: PlannedWrite;
      switch (action) {
        case "set_status": plan = await planSetStatus(g, account, { objectType: b.objectType, id: b.id, status: b.status }); break;
        case "update_daily_budget": plan = await planDailyBudget(g, account, { objectType: b.objectType, id: b.id, dailyBudget: b.dailyBudget }); break;
        case "duplicate_adset": plan = await planDuplicateAdset(g, account, { adsetId: b.adsetId, campaignId: b.campaignId, nameSuffix: b.nameSuffix }); break;
        case "create_campaign": plan = planCreateCampaign(account, { name: b.name, objective: b.objective, dailyBudget: b.dailyBudget, specialAdCategories: b.specialAdCategories }); break;
        case "create_adset": plan = await planCreateAdSet(g, account, cfg, b as any); break;
        case "create_creative": plan = await planCreateCreative(g, account, cfg, b as any, copyLint); break;
        case "create_ad": plan = await planCreateAd(g, account, { adsetId: b.adsetId, creativeId: b.creativeId, name: b.name }); break;
        case "create_audience": plan = await planCreateIgEngagementAudience(g, account, cfg, { name: b.name, days: b.days, events: b.events, instagramUserId: b.instagramUserId }); break;
        default: throw new MetaApiError("not_found", `Unknown action ${action}`);
      }
      out = await runWrite(g, plan, opts);
    }
    if (out.mode === "applied")
      db.logEvent({ brandId: id, action: `meta_ads_${out.action}`, detail: { account: account.id, target: out.target ?? null, before: out.before ?? null, after: out.after ?? null, result: out.result ?? null, ...(spends ? { userConfirmed: true } : {}) } });
    return out;
  }));
}
