// Per-brand Meta Ads credentials and config.
//  - Ad account id + Page id live on the brand document (brand.metaAds), not secret.
//  - Token: a brand's own System User token (table meta_ads_creds, write-only: never returned by the API)
//    or the shared META_ACCESS_TOKEN from .env. One System User can be assigned to many brands' ad accounts,
//    so the shared token is the normal setup; a per-brand token is for brands in another Business Manager.
//  - META_AD_ACCOUNT_ID / META_PAGE_ID in .env are never used silently (two brands would end up on the same
//    account); PUT /api/brands/:id/meta-ads {fromEnv:true} copies them onto one brand explicitly.
import { db, getBrand, getIgCreds, updateBrand } from "../db.ts";
import { HOSTED } from "../config.ts";
import type { MetaAdsBrandConfig } from "../../../shared/types.ts";
import { MetaApiError, MetaGraph, sdkTransport, type Transport } from "./graph.ts";
import { fetchUploader, type Uploader } from "./media.ts";
import { normalizeAccountId } from "./read.ts";

db.exec(`CREATE TABLE IF NOT EXISTS meta_ads_creds (brand_id TEXT PRIMARY KEY, token TEXT NOT NULL, updated_at TEXT NOT NULL)`);

export function setBrandToken(brandId: string, token: string | null) {
  if (!token) db.prepare("DELETE FROM meta_ads_creds WHERE brand_id = ?").run(brandId);
  else db.prepare("INSERT INTO meta_ads_creds(brand_id, token, updated_at) VALUES(?, ?, ?) ON CONFLICT(brand_id) DO UPDATE SET token = excluded.token, updated_at = excluded.updated_at").run(brandId, token, new Date().toISOString());
}
function brandToken(brandId: string): string | undefined {
  const r = db.prepare("SELECT token FROM meta_ads_creds WHERE brand_id = ?").get(brandId) as { token?: string } | undefined;
  return r?.token || undefined;
}
// Hosted (multi-user) Studio: never the shared .env token, so one user's brand can't act through another business's
// System User. Instead a brand connected with Unified login (a graph.facebook.com System User token) uses that token.
const envToken = () => (HOSTED ? undefined : (process.env.META_ACCESS_TOKEN ?? "").trim() || undefined);
function unifiedToken(brandId: string): string | undefined {
  const b = getBrand(brandId);
  return b?.igAuthMode === "facebook_login" ? getIgCreds(brandId)?.token || undefined : undefined;
}

export function tokenSource(brandId?: string): "brand" | "instagram" | "env" | "none" {
  if (brandId && brandToken(brandId)) return "brand";
  if (brandId && unifiedToken(brandId)) return "instagram";
  return envToken() ? "env" : "none";
}

/** Tests replace this to run everything against a fake Graph. */
let transportFactory: (token: string) => Transport = sdkTransport;
export function setTransportFactory(f: ((token: string) => Transport) | null) {
  transportFactory = f ?? sdkTransport;
}
let graphOpts: ConstructorParameters<typeof MetaGraph>[1] = {};
export function setGraphOptions(o: ConstructorParameters<typeof MetaGraph>[1]) {
  graphOpts = o;
}

let uploaderFactory: (token: string) => Uploader = fetchUploader;
export function setUploaderFactory(f: ((token: string) => Uploader) | null) {
  uploaderFactory = f ?? fetchUploader;
}

function requireToken(brandId?: string): string {
  const token = (brandId && (brandToken(brandId) || unifiedToken(brandId))) || envToken();
  if (!token)
    throw new MetaApiError(
      "auth",
      HOSTED
        ? "No Meta token for this brand. Connect Instagram with Unified login (a System User token with ads_read and ads_management), or save a Meta Ads token for this brand in the dashboard. meta_ads_setup shows each step with a direct link."
        : "No Meta access token. Add META_ACCESS_TOKEN (a System User token) to the .env file in the studio folder and restart the server, or save a token for this brand. meta_ads_setup shows each step with a direct link.",
      undefined,
      undefined,
      400,
    );
  return token;
}
/** A Graph client with the brand's token (or the shared one). Without brandId: the shared token only. */
export function graphFor(brandId?: string): MetaGraph {
  return new MetaGraph(transportFactory(requireToken(brandId)), graphOpts);
}
export function uploaderFor(brandId: string): Uploader {
  return uploaderFactory(requireToken(brandId));
}

export function brandConfig(brandId: string): MetaAdsBrandConfig {
  const b = getBrand(brandId);
  if (!b) throw new MetaApiError("not_found", "Brand not found");
  return b.metaAds ?? {};
}

/** The brand's ad account id, or a clear error saying how to set it. */
export function requireAccount(brandId: string): string {
  const id = brandConfig(brandId).adAccountId;
  if (!id) throw new MetaApiError("invalid_param", "This brand has no Meta ad account yet. Run meta_ads_list_accounts, then meta_ads_connect {brandId, adAccountId, pageId}.", undefined, undefined, 409);
  return id;
}

type IdInput = string | null | undefined;
export function saveBrandConfig(brandId: string, input: { adAccountId?: IdInput; pageId?: IdInput; instagramUserId?: IdInput; pixelId?: IdInput; clientBusinessId?: IdInput; fromEnv?: boolean }): MetaAdsBrandConfig {
  const next: MetaAdsBrandConfig = { ...brandConfig(brandId) };
  const fromEnv = input.fromEnv && !HOSTED; // the hosted Studio's .env belongs to no brand
  const acct = fromEnv && input.adAccountId === undefined ? process.env.META_AD_ACCOUNT_ID : input.adAccountId;
  const page = fromEnv && input.pageId === undefined ? process.env.META_PAGE_ID : input.pageId;
  if (acct !== undefined) {
    if (acct === null || acct === "") next.adAccountId = undefined;
    else {
      const id = normalizeAccountId(acct);
      if (!id) throw new MetaApiError("invalid_param", `Ad account id must look like act_1234567890, got "${String(acct).slice(0, 40)}"`);
      next.adAccountId = id;
    }
  }
  if (page !== undefined) {
    if (page === null || page === "") next.pageId = undefined;
    else if (!/^\d{5,25}$/.test(String(page).trim())) throw new MetaApiError("invalid_param", "Page id must be numeric");
    else next.pageId = String(page).trim();
  }
  for (const k of ["instagramUserId", "pixelId", "clientBusinessId"] as const) {
    const v = input[k];
    if (v === undefined) continue;
    if (v === null || v === "") next[k] = undefined;
    else if (!/^\d{5,25}$/.test(String(v).trim())) throw new MetaApiError("invalid_param", `${k} must be numeric`);
    else next[k] = String(v).trim();
  }
  updateBrand(brandId, (b) => {
    b.metaAds = Object.values(next).some(Boolean) ? next : undefined;
  });
  return next;
}
