// Pure helpers for the two Instagram connection methods. No DB / network access, so they're unit-testable.
//
//  - "instagram_login": Instagram API with Instagram Login → graph.instagram.com, Instagram User token (60 days, refreshable).
//  - "facebook_login":  Instagram API with Unified Login (Facebook Login for Business, system-user token) or the
//                       Page-linked Facebook Login → graph.facebook.com.
//
// Sources (checked 2026-12-01, Graph API v27.0 pages):
//  - Overview (three setups, hosts, token types): https://developers.facebook.com/docs/instagram-platform/overview
//  - Unified Login: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started
//      dialog https://www.facebook.com/dialog/oauth?client_id&config_id&redirect_uri&response_type=code; code → GET
//      graph.facebook.com/{v}/oauth/access_token; /me is the business integration system user, so the IG account comes
//      from GET /me/assigned_instagram_accounts?fields=id,username. Permissions:
//      https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/permissions
//  - Facebook Login for Business (config_id replaces scope; system-user configs need response_type=code and
//      override_default_response_type=true): https://developers.facebook.com/docs/facebook-login/facebook-login-for-business
//  - Manual flow (redirect_uri must match on the code exchange): https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow
//  - Long-lived user tokens (fb_exchange_token, ~60 days): https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived
//  - System users and their tokens: https://developers.facebook.com/docs/marketing-api/businessmanager/systemuser/install-apps-and-generate-tokens
//  - Page-linked fallback (GET /me/accounts, /{page-id}?fields=instagram_business_account):
//      https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/get-started
//  - appsecret_proof: https://developers.facebook.com/docs/graph-api/guides/secure-requests
//  - debug_token (expires_at 0 = never): https://developers.facebook.com/docs/graph-api/reference/debug_token
//  - Publishing / comments / private replies on graph.facebook.com use the same paths as graph.instagram.com:
//      https://developers.facebook.com/docs/instagram-platform/content-publishing ·
//      https://developers.facebook.com/docs/instagram-platform/comment-moderation ·
//      https://developers.facebook.com/docs/instagram-platform/private-replies
// Unverified against a live Unified-login token: the IG Media reference marks `caption` "Facebook Login only"
// (getInsights retries without it), and business_discovery is documented inconsistently (research falls back to Apify).
import crypto from "node:crypto";

export type IgAuthMode = "instagram_login" | "facebook_login";
export const IG_AUTH_MODES: IgAuthMode[] = ["instagram_login", "facebook_login"];

/** Unknown / missing values fall back to the original Instagram Login mode, so brands connected before modes existed keep working. */
export function normalizeMode(m: unknown): IgAuthMode {
  return m === "facebook_login" ? "facebook_login" : "instagram_login";
}

export function graphHost(mode: IgAuthMode | undefined): string {
  return normalizeMode(mode) === "facebook_login" ? "graph.facebook.com" : "graph.instagram.com";
}

export function graphBase(mode: IgAuthMode | undefined, version: string): string {
  return `https://${graphHost(mode)}/${version}`;
}

/** Unified Login / Facebook Login for Business scopes (only used when no configuration id is set; config_id replaces scope). */
export const FB_SCOPES = [
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  "instagram_manage_messages",
  "instagram_manage_insights",
];

/** OAuth state: Instagram Login keeps the bare brand id (as before); Facebook Login prefixes it. */
export function buildState(brandId: string, mode: IgAuthMode): string {
  return normalizeMode(mode) === "facebook_login" ? `fb:${brandId}` : brandId;
}
export function parseState(state: string): { brandId: string; mode: IgAuthMode } {
  return state.startsWith("fb:") ? { brandId: state.slice(3), mode: "facebook_login" } : { brandId: state, mode: "instagram_login" };
}

function qs(params: Record<string, string | number | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.set(k, String(v));
  return u.toString();
}

/**
 * Facebook Login for Business dialog. With a configuration id: config_id + response_type=code +
 * override_default_response_type=true (needed for system-user token configurations), and no scope.
 * Without one, it falls back to scope (allowed for user-token logins).
 */
export function fbLoginDialogUrl(o: { appId: string; redirectUri: string; state: string; version: string; configId?: string }): string {
  const base = `https://www.facebook.com/${o.version}/dialog/oauth?`;
  return (
    base +
    qs({
      client_id: o.appId,
      redirect_uri: o.redirectUri,
      state: o.state,
      response_type: "code",
      ...(o.configId ? { config_id: o.configId, override_default_response_type: "true" } : { scope: FB_SCOPES.join(",") }),
    })
  );
}

export function fbCodeExchangeUrl(o: { appId: string; appSecret: string; redirectUri: string; code: string; version: string }): string {
  return `https://graph.facebook.com/${o.version}/oauth/access_token?${qs({ client_id: o.appId, redirect_uri: o.redirectUri, client_secret: o.appSecret, code: o.code })}`;
}

/** appsecret_proof = hex HMAC-SHA256 of the access token keyed by the app secret. */
export function appSecretProof(token: string, appSecret: string): string {
  return crypto.createHmac("sha256", appSecret).update(token).digest("hex");
}

export interface IgAccountRef {
  id: string;
  username?: string;
}

/** Accounts from GET /me/assigned_instagram_accounts (Unified Login). */
export function accountsFromAssigned(json: any): IgAccountRef[] {
  return (Array.isArray(json?.data) ? json.data : [])
    .filter((a: any) => a?.id)
    .map((a: any) => ({ id: String(a.id), username: a.username ? String(a.username) : undefined }));
}

/** Accounts from GET /me/accounts?fields=id,name,instagram_business_account{id,username} (Page-linked Facebook Login). */
export function accountsFromPages(json: any): IgAccountRef[] {
  return (Array.isArray(json?.data) ? json.data : [])
    .map((p: any) => p?.instagram_business_account)
    .filter((a: any) => a?.id)
    .map((a: any) => ({ id: String(a.id), username: a.username ? String(a.username) : undefined }));
}

/**
 * Pick the IG account for a brand: an explicit id wins (it must be one the token can reach, when the list is known),
 * then the one matching the brand's handle, then the only one. Several accounts with no match → error naming them.
 */
export function pickIgAccount(accounts: IgAccountRef[], o: { wantedId?: string; handle?: string } = {}): IgAccountRef {
  const wanted = o.wantedId?.trim();
  if (wanted) {
    const hit = accounts.find((a) => a.id === wanted);
    if (hit || !accounts.length) return hit ?? { id: wanted };
    throw new Error(`This token can't reach Instagram account id ${wanted}. It can reach: ${describe(accounts)}`);
  }
  if (!accounts.length)
    throw new Error(
      "This token can't reach any Instagram professional account. In Business settings, assign the Instagram account to the system user (or link it to a Facebook Page you manage), then generate the token again.",
    );
  const handle = o.handle?.trim().replace(/^@+/, "").toLowerCase();
  if (handle) {
    const hit = accounts.find((a) => a.username?.toLowerCase() === handle);
    if (hit) return hit;
  }
  if (accounts.length === 1) return accounts[0];
  throw new Error(`This token can reach several Instagram accounts (${describe(accounts)}). Enter the IG user id of the one for this brand.`);
}

function describe(accounts: IgAccountRef[]): string {
  return accounts.map((a) => (a.username ? `@${a.username} (${a.id})` : a.id)).join(", ");
}

/** Expiry from a token response / debug_token: expires_in seconds, or expires_at unixtime (0 = never). undefined = never expires. */
export function expiryIso(o: { expiresIn?: unknown; expiresAt?: unknown }, now = Date.now()): string | undefined {
  const at = Number(o.expiresAt);
  if (o.expiresAt !== undefined && Number.isFinite(at)) return at > 0 ? new Date(at * 1000).toISOString() : undefined;
  const sec = Number(o.expiresIn);
  if (o.expiresIn !== undefined && Number.isFinite(sec) && sec > 0) return new Date(now + sec * 1000).toISOString();
  return undefined;
}
