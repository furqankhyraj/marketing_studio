// Meta Marketing API client: a thin layer over the official SDK's FacebookAdsApi.call() that adds clear
// error messages, cursor pagination and rate-limit backoff. No DB access, so it is unit-testable with a fake
// transport.
//
// Security notes:
//  - The SDK enables a crash reporter by default (a process-wide uncaughtException hook that can POST crash
//    details to Meta). We always construct it with crashLog = false.
//  - The SDK puts access_token in the request URL and copies that URL onto its errors. Messages here are built
//    from the error body only; URLs, params and headers are never logged or returned.
import sdk from "facebook-nodejs-business-sdk";

const { FacebookAdsApi } = sdk;

/** Graph API version used for every call (the SDK's own unless META_API_VERSION overrides it). */
export const SDK_GRAPH_VERSION: string = FacebookAdsApi.VERSION;
export function graphVersion(): string {
  const v = (process.env.META_API_VERSION ?? "").trim();
  return /^v\d{2,3}\.\d$/.test(v) ? v : SDK_GRAPH_VERSION;
}

export type MetaErrorKind = "auth" | "permission" | "rate_limit" | "invalid_param" | "not_found" | "transient" | "policy" | "unknown";

export class MetaApiError extends Error {
  constructor(
    public kind: MetaErrorKind,
    message: string,
    public code?: number,
    public subcode?: number,
    public status = kind === "auth" ? 401 : kind === "permission" ? 403 : kind === "rate_limit" ? 429 : kind === "invalid_param" ? 400 : kind === "not_found" ? 404 : 502,
    public retryAfterSec?: number,
  ) {
    super(message);
    this.name = "MetaApiError";
  }
}

const RATE_CODES = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);
const TRANSIENT_CODES = new Set([1, 2]);

/** Seconds until Meta lets this account call again, from the x-business-use-case-usage / x-ad-account-usage headers. */
function regainSeconds(headers: Record<string, string> | undefined): number | undefined {
  if (!headers) return undefined;
  const get = (k: string) => headers[k] ?? headers[k.toLowerCase()];
  let mins: number | undefined;
  for (const h of ["x-business-use-case-usage", "x-ad-account-usage"]) {
    const raw = get(h);
    if (!raw) continue;
    try {
      const j = JSON.parse(raw);
      const entries = h === "x-ad-account-usage" ? [j] : Object.values(j).flat();
      for (const e of entries as any[]) {
        const m = Number(e?.estimated_time_to_regain_access ?? e?.reset_time_duration);
        if (Number.isFinite(m) && m > 0) mins = Math.max(mins ?? 0, m);
      }
    } catch {
      /* ignore malformed header */
    }
  }
  return mins !== undefined ? Math.round(mins * 60) : undefined;
}

/** Turns an SDK / Graph error into a MetaApiError with a message a person can act on. */
export function toMetaError(err: unknown): MetaApiError {
  if (err instanceof MetaApiError) return err;
  const e = err as { response?: any; status?: number; headers?: Record<string, string>; message?: string };
  const body = e?.response?.error ?? e?.response ?? {};
  const code = Number(body?.code) || undefined;
  const sub = Number(body?.error_subcode) || undefined;
  const metaMsg = String(body?.error_user_msg || body?.message || "").replace(/access_token=[^&\s]+/gi, "access_token=***").slice(0, 300);
  const status = Number(e?.status) || undefined;
  const tag = code ? ` (Meta code ${code}${sub ? `/${sub}` : ""})` : status ? ` (HTTP ${status})` : "";

  if (code === 190 || code === 102 || status === 401) {
    const why = sub === 463 ? "has expired" : sub === 460 ? "was invalidated (the account password changed)" : sub === 467 ? "is invalid" : "is invalid or expired";
    return new MetaApiError("auth", `Meta access token ${why}. Create a new System User token in Business Settings → Users → System users, then save it for this brand (or update META_ACCESS_TOKEN in .env).${tag}`, code, sub);
  }
  if (code === 10 || (code !== undefined && code >= 200 && code < 300) || code === 294 || status === 403) {
    return new MetaApiError("permission", `Missing permission: ${metaMsg || "the token is not allowed to do this"}. The System User needs ads_read and ads_management (plus business_management and pages_read_engagement), and must be assigned to this ad account and Page in Business Settings.${tag}`, code, sub);
  }
  if (code !== undefined && RATE_CODES.has(code)) {
    const wait = regainSeconds(e?.headers);
    return new MetaApiError("rate_limit", `Meta rate limit reached${code === 17 || code === 80004 ? " for this ad account" : ""}${wait ? `; try again in about ${Math.ceil(wait / 60)} min` : "; try again in a few minutes"}.${tag}`, code, sub, 429, wait);
  }
  // 803 = unknown alias; 100/33 = "Object with ID … does not exist, cannot be loaded due to missing permissions…"
  if (code === 803 || (code === 100 && sub === 33)) {
    return new MetaApiError("not_found", `Not found: ${metaMsg || "that object does not exist or this token cannot see it"}.${tag}`, code, sub);
  }
  if (code === 100 || status === 400) return new MetaApiError("invalid_param", `Invalid request: ${metaMsg || "Meta rejected a parameter"}.${tag}`, code, sub);
  if (code === 368) return new MetaApiError("policy", `Meta blocked this action for policy reasons: ${metaMsg}.${tag}`, code, sub);
  if ((code !== undefined && TRANSIENT_CODES.has(code)) || (status !== undefined && status >= 500)) return new MetaApiError("transient", `Meta API is temporarily unavailable: ${metaMsg || "server error"}.${tag}`, code, sub);
  if (!e?.response && !status) return new MetaApiError("transient", `Could not reach Meta: ${String(e?.message ?? "network error").replace(/https?:\/\/\S+/g, "<url>").slice(0, 200)}`);
  return new MetaApiError("unknown", `Meta API error: ${metaMsg || "unknown error"}.${tag}`, code, sub);
}

/** What actually talks to Graph. Default: the SDK. Tests pass a fake. */
export type Transport = (method: "GET" | "POST" | "DELETE", path: string[], params: Record<string, unknown>) => Promise<any>;

export function sdkTransport(token: string): Transport {
  const api = new FacebookAdsApi(token, "en_US", false); // crash reporter off
  api.setDebug(false);
  const v = graphVersion();
  if (v !== SDK_GRAPH_VERSION) Object.defineProperty(FacebookAdsApi, "VERSION", { get: () => v, configurable: true });
  return (method, path, params) => api.call(method, path, params);
}

export interface GraphOptions {
  maxRetries?: number;          // retries for rate limits / transient errors (default 3)
  maxWaitSec?: number;          // never sleep longer than this for one retry (default 60)
  sleep?: (ms: number) => Promise<void>;
}

export class MetaGraph {
  private maxRetries: number;
  private maxWaitSec: number;
  private sleep: (ms: number) => Promise<void>;
  constructor(private transport: Transport, opts: GraphOptions = {}) {
    this.maxRetries = opts.maxRetries ?? 3;
    this.maxWaitSec = opts.maxWaitSec ?? 60;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async call<T = any>(method: "GET" | "POST" | "DELETE", path: string[], params: Record<string, unknown> = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return (await this.transport(method, path, { ...params })) as T;
      } catch (raw) {
        const err = toMetaError(raw);
        const retryable = err.kind === "rate_limit" || err.kind === "transient";
        // Writes are retried only on transient errors where Meta did not process them; never on rate limits mid-write.
        if (!retryable || attempt >= this.maxRetries || (method !== "GET" && err.kind === "rate_limit")) throw err;
        const backoff = Math.min(this.maxWaitSec, err.retryAfterSec ?? 2 ** (attempt + 1)) * 1000;
        if (err.retryAfterSec && err.retryAfterSec > this.maxWaitSec) throw err; // locked out for longer than we are willing to wait
        await this.sleep(backoff + Math.floor(Math.random() * 250));
      }
    }
  }

  get<T = any>(path: string[], params: Record<string, unknown> = {}) {
    return this.call<T>("GET", path, params);
  }

  /** Follows cursor pagination (paging.cursors.after) until `max` rows or the last page. */
  async list<T = any>(path: string[], params: Record<string, unknown> = {}, max = 500): Promise<T[]> {
    const out: T[] = [];
    let after: string | undefined;
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 100));
    for (let page = 0; page < 200; page++) {
      const res = await this.get<{ data?: T[]; paging?: { cursors?: { after?: string }; next?: string } }>(path, { ...params, limit, ...(after ? { after } : {}) });
      for (const row of res?.data ?? []) {
        out.push(row);
        if (out.length >= max) return out;
      }
      after = res?.paging?.next ? res.paging.cursors?.after : undefined;
      if (!after) break;
    }
    return out;
  }
}
