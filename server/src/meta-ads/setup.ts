// Meta Ads setup checklist: every step with its live status and a link that opens the exact Meta page for
// this business / client / app. Works for any brand: your own business portfolio (agency) owns the app and the
// System User; a client's business shares its ad account, Page, Instagram account and dataset with yours.
//
// Business Settings links use the "latest/settings/<section>?business_id=" form Meta uses today (verified for
// system_users; partners / ad_accounts / pages / apps follow the same pattern). Meta renames menus often, so
// every step also says what to look for on the page.
import path from "node:path";
import type { MetaAdsSetupGuide, MetaAdsSetupStep } from "../../../shared/types.ts";
import { ROOT_DIR } from "../config.ts";
import { getSetting, setSetting } from "../db.ts";
import { MetaApiError, graphVersion, type MetaGraph } from "./graph.ts";
import { getAdAccount, listAdAccounts } from "./read.ts";
import { brandConfig, graphFor, tokenSource } from "./store.ts";
import { HOSTED } from "../config.ts";

export const READ_PERMISSIONS = ["ads_read", "business_management"];
export const LAUNCH_PERMISSIONS = ["ads_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads", "instagram_basic"];

const BIZ = "https://business.facebook.com/latest/settings";
const bizLink = (section: string, businessId?: string) => `${BIZ}/${section}${businessId ? `?business_id=${businessId}` : ""}`;

/** Your own business portfolio + app (non-secret ids; settings, else .env). */
export function agencyIds(): { businessId?: string; appId?: string } {
  return {
    businessId: getSetting("metaBusinessId") || process.env.META_BUSINESS_ID || undefined,
    appId: getSetting("metaAppId") || process.env.META_APP_ID || undefined,
  };
}
export function saveAgencyIds(input: { businessId?: string | null; appId?: string | null }) {
  for (const [key, v] of [["metaBusinessId", input.businessId], ["metaAppId", input.appId]] as const) {
    if (v === undefined) continue;
    if (v !== null && v !== "" && !/^\d{5,25}$/.test(String(v).trim())) throw new MetaApiError("invalid_param", `${key === "metaAppId" ? "App" : "Business"} id must be numeric`);
    setSetting(key, v ? String(v).trim() : null);
  }
  return agencyIds();
}

async function grantedPermissions(g: MetaGraph): Promise<Set<string> | undefined> {
  try {
    const r = await g.get(["me", "permissions"]);
    return new Set((r?.data ?? []).filter((p: any) => p.status === "granted").map((p: any) => String(p.permission)));
  } catch {
    return undefined;
  }
}

export async function setupGuide(brandId: string): Promise<MetaAdsSetupGuide> {
  const { businessId, appId } = agencyIds();
  const cfg = brandConfig(brandId);
  const src = tokenSource(brandId);
  const clientBiz = cfg.clientBusinessId && cfg.clientBusinessId !== businessId ? cfg.clientBusinessId : undefined;
  const steps: MetaAdsSetupStep[] = [];
  const envFile = path.join(ROOT_DIR, ".env");

  // live checks (only when a token exists)
  let granted: Set<string> | undefined;
  let visible: string[] | undefined;
  let accountStatus: string | undefined;
  let tokenError: string | undefined;
  if (src !== "none") {
    const g = graphFor(brandId);
    try {
      visible = (await listAdAccounts(g)).map((a) => a.id);
      granted = await grantedPermissions(g);
      if (cfg.adAccountId) accountStatus = (await getAdAccount(g, cfg.adAccountId).catch(() => undefined))?.status;
    } catch (e) {
      tokenError = (e as Error).message;
    }
  }
  const sees = cfg.adAccountId && visible ? visible.includes(cfg.adAccountId) : undefined;
  const missing = granted ? [...READ_PERMISSIONS, ...LAUNCH_PERMISSIONS].filter((p) => !granted!.has(p)) : undefined;
  const accountNum = cfg.adAccountId?.replace(/^act_/, "");

  steps.push({
    id: "ids",
    title: "Tell the studio your business portfolio and app",
    status: businessId && appId ? "done" : "todo",
    detail: businessId && appId ? `Business ${businessId}, app ${appId}.` : "Paste your business portfolio id and app id (both are in the URLs Meta shows you: business_id=… and /apps/<app id>/). Use meta_ads_setup {businessId, appId}.",
  });
  steps.push({
    id: "app",
    title: "Business app in your portfolio",
    status: appId ? "done" : "todo",
    detail: appId ? "Meta requires an app before you can add a System User. Yours is set." : "Create a Business-type app linked to your portfolio (use case \"Create & manage ads with Marketing API\", or Other → Business).",
    link: appId ? `https://developers.facebook.com/apps/${appId}/dashboard/${businessId ? `?business_id=${businessId}` : ""}` : "https://developers.facebook.com/apps/creation/",
    linkLabel: appId ? "Open app dashboard" : "Create app",
  });
  if (clientBiz)
    steps.push({
      id: "partner",
      title: "Client shares its assets with your business",
      status: sees ? "done" : src === "none" ? "unknown" : "todo",
      detail: `In the client's portfolio (${clientBiz}): Partners → Add → Give a partner access to your assets → business id ${businessId ?? "<your business id>"}. Share the ad account (Manage campaigns), the Page (Create ads), the Instagram account and the dataset/Pixel.`,
      link: bizLink("partners", clientBiz),
      linkLabel: "Open client's Partners page",
    });
  steps.push({
    id: "system_user",
    title: "System User with the brand's assets",
    status: sees ? "done" : src === "none" ? "todo" : cfg.adAccountId ? "todo" : "unknown",
    detail: sees
      ? `The token can see ${cfg.adAccountId}.`
      : `System users → Add (role Admin) → Assign assets: the ad account${cfg.adAccountId ? ` ${cfg.adAccountId}` : ""} (Manage campaigns / full control), the Page, the Instagram account, the dataset, and your app (Manage app).`,
    link: bizLink("system_users", businessId),
    linkLabel: "Open System users",
  });
  steps.push({
    id: "token",
    title: "Generate the token",
    status: tokenError ? "blocked" : src === "none" ? "todo" : missing?.length ? "todo" : granted ? "done" : "unknown",
    detail: tokenError
      ? tokenError
      : src === "none"
        ? `On the System User: Generate token → app ${appId ?? "(yours)"} → expiry Never → permissions ${[...READ_PERMISSIONS, ...LAUNCH_PERMISSIONS].join(", ")}. Meta shows it once: copy it.`
        : missing?.length
          ? `The token is missing: ${missing.join(", ")}. On the System User: Generate token → tick ${missing.join(", ")} (keep the ones it has) → copy it, then ${src === "instagram" ? "reconnect Instagram with it (Instagram page → Unified login → paste token), since this brand uses its Unified-login token" : src === "brand" ? "save it for this brand again" : "update META_ACCESS_TOKEN in .env"}. Read-only tools work without the launch permissions.`
          : `Token works (${src === "brand" ? "saved for this brand" : src === "instagram" ? "the brand's Unified-login System User token" : "from .env"}).`,
    link: bizLink("system_users", businessId),
    linkLabel: "Open System users → Generate token",
  });
  steps.push({
    id: "env",
    title: "Save the token in the studio",
    status: src !== "none" ? "done" : "todo",
    detail: src !== "none" ? `Using the ${src === "brand" ? "brand's own Meta Ads" : src === "instagram" ? "brand's Unified-login (System User)" : "shared .env"} token.` : (HOSTED ? "Connect Instagram for this brand with Unified login using this System User token (Instagram page → Unified login → paste token), or save it as the brand's Meta Ads token in the dashboard. Never paste tokens into a chat." : `Paste it into ${envFile} as META_ACCESS_TOKEN=… and restart the studio (npm start). Never paste tokens into a chat.`),
  });
  steps.push({
    id: "connect",
    title: "Link this brand to its ad account and Page",
    status: cfg.adAccountId && cfg.pageId ? "done" : "todo",
    detail: cfg.adAccountId && cfg.pageId
      ? `Ad account ${cfg.adAccountId}, Page ${cfg.pageId}${cfg.pixelId ? `, pixel ${cfg.pixelId}` : ", no pixel yet (needed for sales campaigns)"}${cfg.instagramUserId ? `, Instagram ${cfg.instagramUserId}` : ""}.`
      : "meta_ads_list_ad_accounts → meta_ads_connect {brandId, adAccountId, pageId, pixelId}. The ids are on the client's Ad accounts and Pages settings pages.",
    link: bizLink("ad_accounts", clientBiz ?? businessId),
    linkLabel: "Find the ad account id",
  });
  steps.push({
    id: "billing",
    title: "Payment method on the ad account",
    status: accountStatus === "ACTIVE" ? "done" : accountStatus ? "blocked" : "unknown",
    detail: accountStatus === "ACTIVE" ? "Account is active." : accountStatus ? `Account status is ${accountStatus}: usually a missing or failed payment method (the client's card).` : "Checked once the token and ad account are set.",
    link: accountNum ? `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${accountNum}` : undefined,
    linkLabel: accountNum ? "Open in Ads Manager" : undefined,
  });

  const next = steps.find((s) => s.status === "todo" || s.status === "blocked")?.id;
  return { brandId, apiVersion: graphVersion(), businessId, appId, clientBusinessId: clientBiz, steps, next, readyToRead: !!sees, readyToLaunch: !!sees && !!cfg.pageId && missing?.length === 0 };
}
