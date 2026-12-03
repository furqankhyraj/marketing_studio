// LinkedIn's official API for a member's own profile, self-serve products only (docs read 2026-12-04):
//  - Products "Sign in with LinkedIn using OpenID Connect" (openid, profile) and "Share on LinkedIn" (w_member_social)
//    https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access
//  - Authorization code flow; access tokens last 60 days. Refresh tokens are for approved partners only, so the member
//    reconnects; LinkedIn skips the consent screen while they're signed in and the old token is still valid.
//    https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
//  - Text + image: POST /v2/assets?action=registerUpload → upload the bytes → POST /v2/ugcPosts (X-RestLi-Id = the post)
//    https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin
import { SERVER_URL } from "./config.ts";

export const SCOPES = ["openid", "profile", "w_member_social"];
export const redirectUri = () => `${SERVER_URL}/api/linkedin/callback`;
const API = "https://api.linkedin.com";

/** `unsure`: the request may have reached LinkedIn (timeout, dropped connection, 5xx), so posting again could duplicate. */
export class LinkedInError extends Error {
  constructor(message: string, public httpStatus = 0, public unsure = false) {
    super(message);
  }
}

async function call(url: string, init: RequestInit, what: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(45_000) });
  } catch (e: any) {
    throw new LinkedInError(`${what}: LinkedIn didn't answer (${e?.cause?.code ?? e?.name ?? "network error"})`, 0, true);
  }
  if (res.ok) return res;
  const j: any = await res.json().catch(() => ({}));
  const why = String(j?.error_description ?? j?.message ?? j?.error ?? `HTTP ${res.status}`).slice(0, 300);
  const hint = res.status === 401 ? " Reconnect LinkedIn." : res.status === 403 ? ' Check that the app has the "Share on LinkedIn" product, then reconnect.' : res.status === 429 ? " LinkedIn's daily limit is reached; try again tomorrow." : "";
  throw new LinkedInError(`${what}: ${why}.${hint}`, res.status, res.status >= 500);
}

export function authorizeUrl(clientId: string, state: string): string {
  return `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri(), state, scope: SCOPES.join(" ") })}`;
}

export async function exchangeCode(code: string, clientId: string, clientSecret: string): Promise<{ token: string; expiresAt: string; memberId: string; name: string }> {
  const r = await call(
    "https://www.linkedin.com/oauth/v2/accessToken",
    { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri() }) },
    "Connecting",
  );
  const t: any = await r.json();
  if (!t?.access_token || !Number(t.expires_in)) throw new LinkedInError("Connecting: LinkedIn returned no access token");
  const granted = String(t.scope ?? "").split(/[\s,]+/).filter(Boolean);
  if (granted.length && !granted.includes("w_member_social")) throw new LinkedInError('LinkedIn didn\'t grant permission to post. Add the "Share on LinkedIn" product to the app, then connect again');
  const me: any = await (await call(`${API}/v2/userinfo`, { headers: { Authorization: `Bearer ${t.access_token}` } }, "Reading your profile")).json();
  if (!me?.sub) throw new LinkedInError('LinkedIn didn\'t return your member id. Add the "Sign in with LinkedIn using OpenID Connect" product to the app, then connect again');
  return { token: String(t.access_token), expiresAt: new Date(Date.now() + Number(t.expires_in) * 1000).toISOString(), memberId: String(me.sub), name: String(me.name ?? "") };
}

/** Post text + one image to the member's own feed. Returns the new post's URN. */
export async function publishImagePost(a: { token: string; memberId: string }, p: { text: string; altText: string; image: Buffer }): Promise<string> {
  const author = `urn:li:person:${a.memberId}`;
  const headers = { Authorization: `Bearer ${a.token}`, "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0" };
  // nothing is public until the last call, so a failure while uploading is always safe to retry
  let asset = "";
  try {
    const reg: any = await (
      await call(`${API}/v2/assets?action=registerUpload`, {
        method: "POST",
        headers,
        body: JSON.stringify({ registerUploadRequest: { recipes: ["urn:li:digitalmediaRecipe:feedshare-image"], owner: author, serviceRelationships: [{ relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" }] } }),
      }, "Preparing the image")
    ).json();
    const up = reg?.value?.uploadMechanism?.["com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"];
    asset = String(reg?.value?.asset ?? "");
    const host = up?.uploadUrl ? new URL(up.uploadUrl).hostname : "";
    if (!asset || !/(^|\.)linkedin\.com$/.test(host)) throw new LinkedInError("Preparing the image: LinkedIn returned no upload address");
    // the docs' sample uploads with curl --upload-file, which is a PUT
    await call(up.uploadUrl, { method: "PUT", headers: { ...(up.headers ?? {}), Authorization: `Bearer ${a.token}`, "Content-Type": "application/octet-stream" }, body: new Uint8Array(p.image) }, "Uploading the image");
  } catch (e: any) {
    throw new LinkedInError(e.message, e.httpStatus ?? 0, false);
  }
  const res = await call(`${API}/v2/ugcPosts`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      author,
      lifecycleState: "PUBLISHED",
      specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text: p.text }, shareMediaCategory: "IMAGE", media: [{ status: "READY", description: { text: p.altText }, media: asset }] } },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    }),
  }, "Posting");
  return res.headers.get("x-restli-id") ?? "";
}
