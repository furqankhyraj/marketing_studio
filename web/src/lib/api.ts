import type {
  LibraryItem,
  Asset, Audit, Automation, Brand, BrandBrain, CaptionStyleMeta, CommentLog, MusicTrack, Post, PostStatus, PostType, Settings, StyleMeta,
  AutopilotDigest, AutopilotSettings, ImageDesign, PostEvent, TrialTwinSettings,
} from "./types";
import type { ReelRecipe } from "../../../shared/reel-recipe.ts";

/** Thrown for any failed API call. `down` = the API server is unreachable. */
export class ApiError extends Error {
  status: number;
  down: boolean;
  constructor(message: string, status = 0, down = false) {
    super(message);
    this.status = status;
    this.down = down;
  }
}

export const SERVER_DOWN_MSG = "Can't reach the API server. Start the server: npm run dev in server/";

/** Dev-only mock toggle: add ?mock=1 to the URL (persists in localStorage), ?mock=0 to turn off. Off by default. */
export function mockEnabled(): boolean {
  try {
    const q = new URLSearchParams(location.search).get("mock");
    if (q === "1") localStorage.setItem("sms-mock", "1");
    if (q === "0") localStorage.removeItem("sms-mock");
    return localStorage.getItem("sms-mock") === "1";
  } catch {
    return false;
  }
}
const MOCK = mockEnabled();

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  if (MOCK) {
    const { mockHandle } = await import("./mock");
    return mockHandle(method, path, body) as Promise<T>;
  }
  const init: RequestInit = { method, headers: { "x-actor": "dashboard" } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(SERVER_DOWN_MSG, 0, true);
  }
  const text = await res.text();
  let data: unknown = undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | undefined)?.error;
    // Vite proxy answers 500/502/504 with an empty / non-JSON body when the target is down.
    if (!msg && (res.status >= 500 || res.status === 0)) throw new ApiError(SERVER_DOWN_MSG, res.status, true);
    throw new ApiError(msg ?? `Request failed (${res.status})`, res.status);
  }
  if (data === undefined && text && path.startsWith("/api")) {
    // Got HTML instead of JSON — the proxy isn't reaching the API.
    throw new ApiError(SERVER_DOWN_MSG, res.status, true);
  }
  return data as T;
}

const q = (o: Record<string, string | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) s.set(k, v);
  const str = s.toString();
  return str ? `?${str}` : "";
};

export type IgAuthMode = "instagram_login" | "facebook_login";
export type BrandInput = { name: string; website?: string; instagramHandle?: string; driveLink?: string; description?: string; libraryUrl?: string };
export type SettingsPatch = {
  claudeOauthToken?: string; llmProvider?: "auto" | "api" | "subscription"; apifyToken?: string;
  anthropicApiKey?: string; anthropicModel?: string; igAppId?: string; igAppSecret?: string; fbAppId?: string; fbAppSecret?: string; fbConfigId?: string;
  publicBaseUrl?: string; timezone?: string; autoPublish?: boolean;
  voice?: string; autoVoiceover?: boolean; pexelsApiKey?: string; pixabayApiKey?: string; etsyApiKey?: string;
  autoMusic?: boolean; musicVolume?: number; defaultMusicMood?: string;
  musicTakes?: number; soundNoRepeat?: number; sfxPacks?: number; sfxTransitions?: number;
};
/** Settings plus fields added in the voice/media contract update (optional until the server ships them). */
export type SettingsX = Settings & { voice?: string; autoVoiceover?: boolean; pexelsApiKeySet?: boolean; pixabayApiKeySet?: boolean };
export type MusicTrackX = MusicTrack & { description?: string };
export type Voice = { id: string; name: string; gender: string; accent: string };
export type StockResult = { id: string; kind: "video" | "image"; url: string; previewUrl: string; width: number; height: number; credit: string; source: "pexels" | "pixabay" };
export type HtmlTemplate = { id: string; name: string; description: string; tags: string[] };
export type StylesResponse = { styles: StyleMeta[]; captionStyles: CaptionStyleMeta[]; htmlTemplates?: HtmlTemplate[] };
export type PostPatch = Partial<Pick<Post, "title" | "hook" | "caption" | "firstComment" | "hashtags" | "spec" | "scheduledAt" | "payoff">> & { seo?: Post["seo"] | null; desire?: Post["desire"] | null };
export type AutomationInput = { keyword: string; replyText: string; dmText: string; link?: string; postId?: string; enabled?: boolean };
export type Occasion = { id: string; name: string; date: string; angle: string; approx?: boolean };
export type AutopilotPlanItem = { type: "reel" | "carousel" | "image" | "story"; slot: string; pillar?: string; occasion?: { name: string; date: string } };
export type AutopilotStatus = { windowStart: string; windowEnd: string; targets: Record<string, number>; scheduled: Record<string, number>; deficit: Record<string, number>; occasions: Occasion[] };
export type AutopilotInfo = { settings: AutopilotSettings; status: AutopilotStatus; preview: AutopilotPlanItem[] };
export type AutopilotRun = { created: Post[]; plan: AutopilotPlanItem[]; summary: string; dryRun: boolean };
export type Insights = {
  followers?: number; mediaCount?: number;
  recent: { id: string; caption: string; likeCount: number; commentsCount: number; permalink: string; timestamp: string; isReel?: boolean; views?: number; reach?: number; shares?: number; saves?: number; avgWatchSec?: number }[];
  metricsError?: string;
};

export const api = {
  testLlm: () => request<{ ok: boolean; mode: "api" | "subscription" | null; ms?: number; sample?: unknown; message?: string }>("POST", "/api/settings/test-llm", {}),
  health: () =>
    request<{
      ok: boolean;
      version: string;
      build?: { commit?: string; builtAt?: string; startedAt?: string };
      workers?: { name: string; commit?: string; lastSeenAt: string }[];
    }>("GET", "/api/health"),
  settings: () => request<SettingsX>("GET", "/api/settings"),
  updateSettings: (b: SettingsPatch) => request<SettingsX>("PATCH", "/api/settings", b),
  styles: () => request<StylesResponse>("GET", "/api/styles"),
  voices: () => request<Voice[]>("GET", "/api/voices"),
  music: (brandId?: string) => request<MusicTrackX[]>("GET", `/api/music${q({ brandId })}`),
  setPostMusic: (postId: string, b: { trackId?: string | null; volume?: number; render?: boolean }) => request<Post>("POST", `/api/posts/${postId}/music`, b),
  stock: (query: string, kind: "video" | "image") => request<StockResult[] | { results: StockResult[] }>("GET", `/api/stock${q({ query, kind })}`)
    .then((r) => (Array.isArray(r) ? r : r?.results ?? [])),
  assetFromStock: (brandId: string, url: string, kind: "video" | "image") =>
    request<Asset>("POST", `/api/brands/${brandId}/assets/from-stock`, { url, kind }),
  htmlReelFromTemplate: (brandId: string, b: { templateId: string; scenes: { id: string; durationSec: number; headline: string; subtext?: string }[]; cta?: { text: string; keyword?: string } }) =>
    request<Post>("POST", `/api/brands/${brandId}/html-reel-from-template`, b),

  brands: () => request<Brand[]>("GET", "/api/brands"),
  brand: (id: string) => request<Brand>("GET", `/api/brands/${id}`),
  createBrand: (b: BrandInput) => request<Brand>("POST", "/api/brands", b),
  updateBrand: (id: string, b: Partial<BrandInput & { brain: BrandBrain; reelRecipe: Partial<ReelRecipe> | null; trialTwin: Partial<TrialTwinSettings> | null }>) => request<Brand>("PATCH", `/api/brands/${id}`, b),
  deleteBrand: (id: string) => request<{ ok: true }>("DELETE", `/api/brands/${id}`),
  analyze: (id: string) => request<Brand>("POST", `/api/brands/${id}/analyze`),

  assets: (brandId: string) => request<Asset[]>("GET", `/api/brands/${brandId}/assets`),
  uploadAssets: (brandId: string, files: File[]) => {
    const fd = new FormData();
    for (const f of files) fd.append("files", f, f.name);
    return request<Asset[]>("POST", `/api/brands/${brandId}/assets`, fd);
  },
  /** The brand's content library (read-only), searched by words and/or a tag such as "rizq". */
  library: (brandId: string, f: { q?: string; tag?: string } = {}) => request<LibraryItem[]>("GET", `/api/brands/${brandId}/library${q(f)}`),
  /** Upload a font file for Brand brain → Urdu & Arabic fonts; returns its URL (saved in brain.scriptFonts). */
  uploadFont: (brandId: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file, file.name);
    return request<{ url: string; name: string }>("POST", `/api/brands/${brandId}/font`, fd);
  },
  deleteAsset: (id: string) => request<{ ok: true }>("DELETE", `/api/assets/${id}`),

  runAudit: (brandId: string) => request<Audit>("POST", `/api/brands/${brandId}/audit`),
  audits: (brandId: string) => request<Audit[]>("GET", `/api/brands/${brandId}/audits`),
  plan: (brandId: string, b: { reels?: number; carousels?: number; stories?: number; images?: number; startDate?: string; render?: boolean; topic?: string; libraryItemId?: string; research?: boolean }) =>
    request<Post[]>("POST", `/api/brands/${brandId}/plan`, b),

  posts: (f: { brandId?: string; status?: PostStatus; type?: PostType } = {}) => request<Post[]>("GET", `/api/posts${q(f)}`),
  /** One page of posts with search and sort; `counts` are per status for the filter chips. */
  postsPage: (f: { brandId: string; status?: string; type?: string; q?: string; sort?: string; page: number; pageSize: number }) =>
    request<{ items: Post[]; total: number; page: number; pageSize: number; pages: number; counts: Record<string, number> }>("GET", `/api/posts${q({ ...f, page: String(f.page), pageSize: String(f.pageSize) })}`),
  post: (id: string) => request<Post>("GET", `/api/posts/${id}`),
  updatePost: (id: string, b: PostPatch) => request<Post>("PATCH", `/api/posts/${id}`, b),
  deletePost: (id: string) => request<{ ok: true }>("DELETE", `/api/posts/${id}`),
  rejectPost: (id: string, body: { reasons: string[]; note?: string }) => request<{ ok: true }>("POST", `/api/posts/${id}/reject`, body),
  rejections: (brandId: string) => request<import("./types").RejectionSummary>("GET", `/api/brands/${brandId}/rejections`),
  keywordBank: (brandId: string) => request<KeywordBankState>("GET", `/api/brands/${brandId}/keyword-bank`),
  setKeywordBank: (brandId: string, body: { enabled?: boolean; country?: string; seeds?: string[] }) => request<{ settings: KeywordBankState["settings"] }>("PATCH", `/api/brands/${brandId}/keyword-bank`, body),
  runKeywordBank: (brandId: string) => request<KeywordBank>("POST", `/api/brands/${brandId}/keyword-bank/run`),
  postEvents: (id: string) => request<PostEvent[]>("GET", `/api/posts/${id}/events`),
  render: (id: string) => request<Post>("POST", `/api/posts/${id}/render`),
  /** Translate & rebrand: a draft post over a library video (its lines, paint-out boxes and end card are edited in the post). */
  rebrand: (brandId: string, b: { assetId: string; look?: "card" | "glow"; srt?: string }) => request<Post>("POST", `/api/brands/${brandId}/rebrand`, b),
  translateLines: (postId: string, to?: string) => request<Post>("POST", `/api/posts/${postId}/translate-lines`, { to }),
  /** A few stills of the script as written (no voice) before the full render; they arrive on post.previewFrames. */
  previewFrames: (id: string) => request<Post>("POST", `/api/posts/${id}/preview`),
  approve: (id: string, scheduledAt?: string, ignoreSoundCheck?: boolean, ignorePictureCheck?: boolean) => request<Post>("POST", `/api/posts/${id}/approve`, { ...(scheduledAt ? { scheduledAt } : {}), ...(ignoreSoundCheck ? { ignoreSoundCheck: true } : {}), ...(ignorePictureCheck ? { ignorePictureCheck: true } : {}) }),
  requestChange: (id: string, text: string) => request<Post>("POST", `/api/posts/${id}/change`, { text }),
  publish: (id: string) => request<Post>("POST", `/api/posts/${id}/publish`),
  calendar: (f: { brandId?: string; from: string; to: string }) => request<Post[]>("GET", `/api/calendar${q(f)}`),

  automations: (brandId: string) => request<Automation[]>("GET", `/api/brands/${brandId}/automations`),
  createAutomation: (brandId: string, b: AutomationInput) => request<Automation>("POST", `/api/brands/${brandId}/automations`, b),
  updateAutomation: (id: string, b: Partial<AutomationInput>) => request<Automation>("PATCH", `/api/automations/${id}`, b),
  deleteAutomation: (id: string) => request<{ ok: true }>("DELETE", `/api/automations/${id}`),
  comments: (brandId: string) => request<CommentLog[]>("GET", `/api/brands/${brandId}/comments`),

  igToken: (brandId: string, accessToken: string, igUserId?: string, mode?: IgAuthMode) =>
    request<Brand>("POST", `/api/brands/${brandId}/instagram/token`, { accessToken, igUserId: igUserId || undefined, mode }),
  igAuthUrl: (brandId: string, mode?: IgAuthMode) =>
    request<{ mode: IgAuthMode; url?: string; instructions?: string }>("GET", `/api/instagram/auth-url${q({ brandId, mode })}`),
  igDisconnect: (brandId: string) => request<Brand>("DELETE", `/api/brands/${brandId}/instagram`),
  igInsights: (brandId: string) => request<Insights>("GET", `/api/brands/${brandId}/instagram/insights`),

  mcpConfig: () => request<{ claudeDesktopConfigSnippet: object; configPath: string }>("GET", "/api/mcp/config"),

  // image posts + autopilot (autopost)
  imageDesigns: () => request<{ id: ImageDesign; description: string }[]>("GET", "/api/image-designs"),
  createImagePost: (brandId: string, b: Record<string, unknown>) => request<Post>("POST", `/api/brands/${brandId}/image-posts`, b),
  /** The owner's own finished video as a reel, as-is (no re-encode). Lands in "ready" for approval, or "failed" with the reason. */
  createVideoPost: (brandId: string, b: { mediaAssetId: string; caption?: string; hashtags?: string[]; coverAssetId?: string; coverOffsetMs?: number; scheduledAt?: string }) =>
    request<Post>("POST", `/api/brands/${brandId}/video-posts`, b),
  facebookPage: (brandId: string) => request<FacebookPageInfo>("GET", `/api/brands/${brandId}/facebook-page`),
  setFacebookPage: (brandId: string, b: { enabled?: boolean; pageId?: string }) => request<FacebookPageInfo>("PATCH", `/api/brands/${brandId}/facebook-page`, b),
  /** A Page with its own login (system-user or Page token), for a brand without Instagram: posts go straight to the Page. */
  facebookPageToken: (brandId: string, b: { accessToken: string; pageId?: string }) => request<FacebookPageInfo>("POST", `/api/brands/${brandId}/facebook-page/token`, b),
  facebookPageDisconnect: (brandId: string) => request<FacebookPageInfo>("DELETE", `/api/brands/${brandId}/facebook-page/token`),
  /** The owner's own finished image(s), posted unchanged (no template). Lands in "ready" for approval. */
  createPhotoPost: (brandId: string, b: { mediaAssetIds: string[]; caption?: string; hashtags?: string[]; altText?: string | string[]; scheduledAt?: string; padColor?: string }) =>
    request<Post>("POST", `/api/brands/${brandId}/photo-posts`, b),
  autopilot: (brandId: string) => request<AutopilotInfo>("GET", `/api/brands/${brandId}/autopilot`),
  setAutopilot: (brandId: string, b: Partial<AutopilotSettings> & { acknowledgeAutoApprove?: boolean }) =>
    request<Omit<AutopilotInfo, "preview">>("PATCH", `/api/brands/${brandId}/autopilot`, b),
  runAutopilot: (brandId: string, b: { dryRun?: boolean } = {}) => request<AutopilotRun>("POST", `/api/brands/${brandId}/autopilot/run`, b),
  autopilotDigest: (brandId?: string) => request<AutopilotDigest>("GET", `/api/autopilot/digest${q({ brandId })}`),
  occasions: (brandId?: string, days = 60) => request<Occasion[]>("GET", `/api/occasions${q({ brandId, days: String(days) })}`),
};

export interface KeywordBank {
  id: string;
  createdAt: string;
  country: string;
  searches: { seed: string; phrases: string[]; error?: string }[];
  trending: { title: string; traffic?: string }[];
  notes: string[];
}
export interface KeywordBankState {
  settings: { enabled: boolean; country: string; seeds: string[] };
  latest: KeywordBank | null;
}

export interface FacebookPageInfo {
  enabled: boolean;
  pageId?: string;
  /** the Page's own login, without the token */
  login?: { pageId: string; pageName?: string; kind: "user" | "page" };
  /** posts go straight to the Page (no Instagram on the brand) */
  direct?: boolean;
}
