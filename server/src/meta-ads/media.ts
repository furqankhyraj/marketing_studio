// Media for ads: uploads studio files (uploaded assets or rendered posts) to the brand's ad account library,
// plus lookups (locations, interests, pixels, Instagram account) used to build ad sets and creatives.
// Uploads go straight to Graph with fetch + FormData: the token travels in the form body, never in a URL.
import fs from "node:fs";
import path from "node:path";
import type { MetaAdAccount, MetaAdsBrandConfig, MetaWriteResult } from "../../../shared/types.ts";
import { DATA_DIR, localPathForUrl } from "../config.ts";
import * as db from "../db.ts";
import { MetaApiError, graphVersion, toMetaError, type MetaGraph } from "./graph.ts";
import { changeIdOf } from "./write.ts";

export type Uploader = (kind: "image" | "video", accountId: string, file: { name: string; type: string; bytes: Buffer }, fields: Record<string, string>) => Promise<any>;

export function fetchUploader(token: string): Uploader {
  return async (kind, accountId, file, fields) => {
    const host = kind === "video" ? "https://graph-video.facebook.com" : "https://graph.facebook.com";
    const url = `${host}/${graphVersion()}/${accountId}/${kind === "video" ? "advideos" : "adimages"}`;
    const form = new FormData();
    form.set("access_token", token);
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set(kind === "video" ? "source" : "filename", new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
    let res: Response;
    try {
      res = await fetch(url, { method: "POST", body: form, signal: AbortSignal.timeout(10 * 60_000) });
    } catch (e) {
      throw toMetaError(e);
    }
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = { error: { message: text.slice(0, 200) } };
    }
    if (!res.ok || json?.error) throw toMetaError({ status: res.status, response: json, headers: Object.fromEntries(res.headers) });
    return json;
  };
}

const MIME: Record<string, { kind: "image" | "video"; type: string }> = {
  ".jpg": { kind: "image", type: "image/jpeg" }, ".jpeg": { kind: "image", type: "image/jpeg" }, ".png": { kind: "image", type: "image/png" },
  ".mp4": { kind: "video", type: "video/mp4" }, ".mov": { kind: "video", type: "video/quicktime" },
};
const MAX = { image: 30 * 1024 * 1024, video: 1024 * 1024 * 1024 };

/** Resolves a studio asset id or post id to a local file inside the studio's data folder (never an arbitrary path). */
export function resolveMedia(brandId: string, input: { assetId?: string; postId?: string; index?: number }): { file: string; name: string; kind: "image" | "video"; type: string; size: number } {
  let file: string | undefined;
  if (input.assetId) {
    const a = db.getAsset(String(input.assetId));
    if (!a || a.brandId !== brandId) throw new MetaApiError("not_found", "Asset not found for this brand");
    file = a.path;
  } else if (input.postId) {
    const p = db.getPost(String(input.postId));
    if (!p || p.brandId !== brandId) throw new MetaApiError("not_found", "Post not found for this brand");
    const url = p.mediaUrls?.[input.index ?? 0];
    if (!url) throw new MetaApiError("invalid_param", `Post ${p.id} has no rendered media yet (status ${p.status}); render it first.`);
    file = localPathForUrl(url);
  } else throw new MetaApiError("invalid_param", "Pass assetId (from list_assets) or postId (a rendered post)");
  if (!file) throw new MetaApiError("not_found", "That media is not stored in the studio");
  const abs = path.resolve(file);
  if (!abs.startsWith(path.resolve(DATA_DIR) + path.sep) || !fs.existsSync(abs)) throw new MetaApiError("not_found", "Media file is missing from the studio data folder");
  const m = MIME[path.extname(abs).toLowerCase()];
  if (!m) throw new MetaApiError("invalid_param", `Unsupported file type ${path.extname(abs)}; Meta ads take JPG/PNG images and MP4/MOV videos.`);
  const size = fs.statSync(abs).size;
  if (size > MAX[m.kind]) throw new MetaApiError("invalid_param", `File is ${(size / 1e6).toFixed(1)} MB, over Meta's ${m.kind} limit`);
  return { file: abs, name: path.basename(abs), size, ...m };
}

export async function uploadMedia(
  g: MetaGraph,
  upload: Uploader,
  account: MetaAdAccount,
  brandId: string,
  input: { assetId?: string; postId?: string; index?: number; title?: string },
  opts: { confirm?: boolean; changeId?: string; waitSec?: number; sleep?: (ms: number) => Promise<void> },
): Promise<MetaWriteResult> {
  const m = resolveMedia(brandId, input);
  const plan = {
    action: "upload_media",
    target: { type: m.kind, name: m.name },
    before: null,
    after: { file: m.name, kind: m.kind, sizeMb: Math.round((m.size / 1e6) * 10) / 10, account: account.id },
  };
  const changeId = changeIdOf(plan);
  const base = { ...plan, changeId, summary: `Upload ${m.kind} "${m.name}" (${plan.after.sizeMb} MB) to the media library of ${account.name}. It is not shown to anyone until an ad uses it.`, warnings: [] as string[] };
  if (!opts.confirm) return { ...base, mode: "preview", request: { method: "POST", path: `${account.id}/${m.kind === "video" ? "advideos" : "adimages"}`, params: { file: m.name } } };
  if (opts.changeId && opts.changeId !== changeId) throw new MetaApiError("invalid_param", "The file changed since the preview; preview again.", undefined, undefined, 409);
  const bytes = fs.readFileSync(m.file);
  if (m.kind === "image") {
    const r = await upload("image", account.id, { name: m.name, type: m.type, bytes }, {});
    const img = Object.values(r?.images ?? {})[0] as any;
    if (!img?.hash) throw new MetaApiError("unknown", "Meta did not return an image hash");
    return { ...base, mode: "applied", result: { imageHash: img.hash, url: img.url ?? null } };
  }
  const r = await upload("video", account.id, { name: m.name, type: m.type, bytes }, { title: (input.title ?? m.name).slice(0, 100) });
  const videoId = String(r?.id ?? "");
  if (!videoId) throw new MetaApiError("unknown", "Meta did not return a video id");
  // Wait (briefly) for processing so the next step can use it; creatives can also be made while it processes.
  const sleep = opts.sleep ?? ((ms: number) => new Promise((res) => setTimeout(res, ms)));
  let status = "processing";
  const deadline = Date.now() + (opts.waitSec ?? 90) * 1000;
  while (Date.now() < deadline) {
    const v = await g.get([videoId], { fields: "status" }).catch(() => undefined);
    status = v?.status?.video_status ?? status;
    if (status === "ready" || status === "error") break;
    await sleep(4000);
  }
  if (status === "error") throw new MetaApiError("unknown", `Meta could not process the video ${videoId}`);
  return { ...base, mode: "applied", result: { videoId, status } };
}

// ---------------------------------------------------------------- lookups
export type LookupKind = "locations" | "interests" | "pixels" | "instagram";
export async function lookup(g: MetaGraph, account: MetaAdAccount, cfg: MetaAdsBrandConfig, kind: LookupKind, q?: string): Promise<unknown[]> {
  if (kind === "locations" || kind === "interests") {
    const query = String(q ?? "").trim();
    if (query.length < 2) throw new MetaApiError("invalid_param", "q needs at least 2 characters");
    if (kind === "locations") {
      const r = await g.get(["search"], { type: "adgeolocation", q: query, location_types: ["city", "region", "country"], limit: 10 });
      return (r?.data ?? []).map((x: any) => ({ key: String(x.key), name: x.name, type: x.type, region: x.region, country: x.country_code }));
    }
    const r = await g.get(["search"], { type: "adinterest", q: query, limit: 15 });
    return (r?.data ?? []).map((x: any) => ({ id: String(x.id), name: x.name, audienceLow: x.audience_size_lower_bound, audienceHigh: x.audience_size_upper_bound, path: Array.isArray(x.path) ? x.path.join(" › ") : undefined }));
  }
  if (kind === "pixels") {
    const rows = await g.list([account.id, "adspixels"], { fields: "id,name,last_fired_time" }, 50);
    return rows.map((p: any) => ({ id: String(p.id), name: p.name, lastFired: p.last_fired_time ?? null }));
  }
  if (kind === "instagram") {
    if (!cfg.pageId) throw new MetaApiError("invalid_param", "Set the brand's Page first (meta_ads_connect)");
    const p = await g.get([cfg.pageId], { fields: "name,instagram_business_account{id,username}" });
    return p?.instagram_business_account ? [{ id: String(p.instagram_business_account.id), username: p.instagram_business_account.username, page: p.name }] : [];
  }
  throw new MetaApiError("invalid_param", "kind must be locations, interests, pixels or instagram");
}
