import { useEffect, useMemo, useState } from "react";
import { AudioCheck } from "./AudioCheck";
import { ArrowDown, ArrowUp, BookOpen, Braces, Check, ExternalLink, Images, MessageCircle, Plus, RefreshCw, Send, SlidersHorizontal, Trash2, Volume2 } from "lucide-react";
import { api, request, type StylesResponse } from "../lib/api";
import { cx, fmtDateTime, fromLocalInput, mediaUrl, relTime, toLocalInput } from "../lib/format";
import type { TikTokChannelSettings } from "../lib/types";
import type { Asset, CarouselSlide, CarouselSpec, ClipReelSpec, HtmlReelSpec, ImageSpec, MediaRef, PhotoSpec, Post, PostEvent, ReelSpec, Scene, VideoAsIsSpec } from "../lib/types";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { AssetThumb, isHtmlSpec, PostPreview } from "./media";
import { RebrandEditor } from "./RebrandEditor";
import { GrowthPanel } from "./GrowthPanel";
import { DesireField } from "./DesireField";
import { Badge, Button, Card, ChipInput, Drawer, Field, Input, Segmented, Select, StatusBadge, Textarea } from "./ui";
import { PostChat } from "./chat/PostChat";
import { MusicPicker } from "./MusicPicker";
import { ImagePostEditor } from "./ImagePostEditor";
import { TikTokPostBox } from "./TikTokPostBox";
import { channelRows, isBad, isDone, STATE_LABEL } from "../lib/channels";
import { EFFECTS } from "../../../shared/effect-demos.ts";

let stylesCache: Promise<StylesResponse> | null = null;
const CHANNEL_NAME: Record<string, string> = { instagram: "Instagram", youtube: "YouTube", tiktok: "TikTok" };
const CHANNEL_STATUS: Record<string, string> = { posted: "posted", draft: "in the TikTok inbox: finish it in the app", processing: "processing", failed: "failed", skipped: "skipped", scheduled: "uploaded, goes public by itself at the scheduled time" };

export function loadStyles() {
  if (!stylesCache) stylesCache = api.styles().catch((e) => { stylesCache = null; throw e; });
  return stylesCache;
}

function MediaPicker({ value, onChange, assets }: { value?: MediaRef; onChange: (m?: MediaRef) => void; assets: Asset[] }) {
  const visual = assets.filter((a) => a.kind !== "audio");
  return (
    <div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => onChange(undefined)}
          className={cx("flex size-14 shrink-0 items-center justify-center rounded-lg border-2 text-[10px] font-medium text-zinc-500", !value ? "border-violet-500" : "border-zinc-200 dark:border-zinc-700")}
        >
          None
        </button>
        {visual.map((a) => (
          <button
            key={a.id}
            type="button"
            title={a.originalName}
            onClick={() => onChange({ src: a.url, kind: a.kind as "image" | "video" })}
            className={cx("size-14 shrink-0 overflow-hidden rounded-lg border-2", value?.src === a.url ? "border-violet-500" : "border-transparent")}
          >
            <AssetThumb asset={a} />
          </button>
        ))}
        {value && !visual.some((a) => a.url === value.src) && (
          <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 border-violet-500 bg-zinc-100 text-[10px] dark:bg-zinc-800" title={value.src}>
            {value.kind === "image" ? <img src={mediaUrl(value.src)} alt="" className="size-full object-cover" /> : "Video"}
          </div>
        )}
      </div>
      {visual.length === 0 && <p className="text-xs text-zinc-500">Upload brand assets on the Brand Brain page to pick media here.</p>}
    </div>
  );
}

function SceneEditor({ spec, onChange, assets }: { spec: ReelSpec; onChange: (s: ReelSpec) => void; assets: Asset[] }) {
  const scenes = spec.scenes ?? [];
  const setScene = (i: number, patch: Partial<Scene>) => onChange({ ...spec, scenes: scenes.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const move = (i: number, d: number) => {
    const next = [...scenes];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    onChange({ ...spec, scenes: next });
  };
  return (
    <div className="space-y-3">
      {scenes.map((s, i) => (
        <Card key={s.id ?? i} className="p-3.5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="text-sm font-semibold">Scene {i + 1}</div>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="size-4" /></Button>
              <Button size="sm" variant="ghost" disabled={i === scenes.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="size-4" /></Button>
              <Button size="sm" variant="ghost" onClick={() => onChange({ ...spec, scenes: scenes.filter((_, j) => j !== i) })} aria-label="Remove scene"><Trash2 className="size-4 text-rose-500" /></Button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
            <Field label="Headline"><Input value={s.headline ?? ""} onChange={(e) => setScene(i, { headline: e.target.value })} /></Field>
            <Field label="Seconds">
              <Input type="number" min={0.5} max={30} step={0.5} value={s.durationSec ?? 3} onChange={(e) => setScene(i, { durationSec: Number(e.target.value) || 3 })} />
            </Field>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Subtext"><Input value={s.subtext ?? ""} onChange={(e) => setScene(i, { subtext: e.target.value || undefined })} /></Field>
            <Field label="Voiceover line"><Input value={s.voiceoverText ?? ""} onChange={(e) => setScene(i, { voiceoverText: e.target.value || undefined })} /></Field>
          </div>
          <Field label="Media" className="mt-3"><MediaPicker value={s.media} onChange={(m) => setScene(i, { media: m })} assets={assets} /></Field>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Effect" hint="The scene plays this video effect on its media (for reels that teach it)">
              <Select
                value={s.demo?.effect ?? ""}
                onChange={(e) => setScene(i, { demo: e.target.value ? { ...s.demo, effect: e.target.value as NonNullable<Scene["demo"]>["effect"] } : undefined })}
              >
                <option value="">None</option>
                {EFFECTS.map((fx) => <option key={fx.id} value={fx.id}>{fx.name}</option>)}
              </Select>
            </Field>
            {s.demo && EFFECTS.find((fx) => fx.id === s.demo?.effect)?.two ? (
              <Field label="Second shot"><MediaPicker value={s.demo.media2} onChange={(m) => setScene(i, { demo: { ...s.demo!, media2: m } })} assets={assets} /></Field>
            ) : null}
          </div>
        </Card>
      ))}
      <Button
        size="sm"
        icon={<Plus className="size-4" />}
        onClick={() => onChange({ ...spec, scenes: [...scenes, { id: `s${Date.now().toString(36)}`, durationSec: 3, headline: "New scene" }] })}
      >
        Add scene
      </Button>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="End card CTA"><Input value={spec.cta?.text ?? ""} placeholder="Send this to a friend who needs it" onChange={(e) => onChange({ ...spec, cta: e.target.value ? { ...spec.cta, text: e.target.value } : undefined })} /></Field>
        <Field label="CTA keyword" hint="Used by comment → DM automations">
          <Input value={spec.cta?.keyword ?? ""} placeholder="GROW" disabled={!spec.cta} onChange={(e) => spec.cta && onChange({ ...spec, cta: { ...spec.cta, keyword: e.target.value.toUpperCase() || undefined } })} />
        </Field>
      </div>
    </div>
  );
}

function SlideEditor({ spec, onChange, assets }: { spec: CarouselSpec; onChange: (s: CarouselSpec) => void; assets: Asset[] }) {
  const slides = spec.slides ?? [];
  const set = (i: number, p: Partial<CarouselSlide>) => onChange({ ...spec, slides: slides.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  return (
    <div className="space-y-3">
      {slides.map((s, i) => (
        <Card key={i} className="p-3.5">
          <div className="mb-3 flex items-center justify-between">
            <div className="text-sm font-semibold">Slide {i + 1}</div>
            <Button size="sm" variant="ghost" disabled={slides.length <= 2} onClick={() => onChange({ ...spec, slides: slides.filter((_, j) => j !== i) })} aria-label="Remove slide">
              <Trash2 className="size-4 text-rose-500" />
            </Button>
          </div>
          <Field label="Headline"><Input value={s.headline} onChange={(e) => set(i, { headline: e.target.value })} /></Field>
          <Field label="Body" className="mt-3"><Textarea value={s.body ?? ""} onChange={(e) => set(i, { body: e.target.value || undefined })} className="min-h-16" /></Field>
          <Field label="Media" className="mt-3"><MediaPicker value={s.media} onChange={(m) => set(i, { media: m })} assets={assets} /></Field>
        </Card>
      ))}
      <Button size="sm" icon={<Plus className="size-4" />} disabled={slides.length >= 10} onClick={() => onChange({ ...spec, slides: [...slides, { headline: "New slide" }] })}>
        Add slide
      </Button>
    </div>
  );
}

function describeEvent(e: PostEvent): string {
  const d = (e.detail ?? {}) as Record<string, any>;
  switch (e.action) {
    case "status": return `Status ${d.from ?? "?"} → ${d.to ?? "?"}`;
    case "rescheduled": return `Rescheduled to ${d.to ? fmtDateTime(d.to) : "no time"}`;
    case "approved": return `Approved rev ${d.revision ?? "?"} for ${d.scheduledAt ? fmtDateTime(d.scheduledAt) : "next slot"}`;
    case "edited": return `Edited ${(d.fields ?? []).join(", ")}`;
    case "edited_after_approval": return `Edited ${(d.fields ?? []).join(", ")} after approval → back to review`;
    case "change_requested": return `Change requested: “${d.text ?? ""}”${d.wasApproved ? " (was approved)" : ""}`;
    case "publish_now": return "Publish now";
    case "deleted": return "Deleted";
    case "automation_created": return `Automation “${d.keyword}” created`;
    default: return e.action.replace(/_/g, " ");
  }
}

export function PostDrawer({ post, onClose, onChanged, onDeleted }: { post: Post | null; onClose: () => void; onChanged: (p: Post) => void; onDeleted?: (id: string) => void }) {
  const { toast, fail } = useToast();
  const [current, setCurrent] = useState<Post | null>(post);
  const [draft, setDraft] = useState<Post | null>(post);
  const [busy, setBusy] = useState<string | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [tab, setTab] = useState<"chat" | "edit">("chat");
  const [when, setWhen] = useState<string | undefined>(undefined); // Reschedule box (approved posts)
  const styles = useApi(loadStyles, []);
  // Action history: who did what to this post (dashboard, Claude via MCP, system), refreshed whenever the post changes.
  const events = useApi(() => (post ? api.postEvents(post.id) : Promise.resolve([] as PostEvent[])), [post?.id, current?.updatedAt]);
  const assets = useApi(() => (post ? api.assets(post.brandId) : Promise.resolve([])), [post?.brandId]);
  // TikTok Direct Post wants its settings picked on each post's review screen
  type ChannelsView = { tiktok: { connected: boolean; account: { directPostAllowed: boolean } | null; settings: TikTokChannelSettings } };
  const videoChannels = useApi(() => (post && post.type === "reel" ? request<ChannelsView>("GET", `/api/brands/${post.brandId}/video-channels`) : Promise.resolve(null)), [post?.brandId, post?.type]);
  // looks this brand already used in other reels (the owner never wants a format twice)
  type UsedLooks = { styles: Record<string, number>; openers: Record<string, number> };
  const usedLooks = useApi<UsedLooks>(
    () => (post && post.type !== "carousel" && post.type !== "image" ? request<UsedLooks>("GET", `/api/brands/${post.brandId}/used-looks?exclude=${encodeURIComponent(post.id)}`) : Promise.resolve({ styles: {}, openers: {} })),
    [post?.id],
  );

  useEffect(() => {
    setCurrent(post);
    setDraft(post ? structuredClone(post) : null);
    setRaw(null);
  }, [post?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = useMemo(() => {
    if (!draft || !current) return false;
    const pick = (p: Post) => JSON.stringify([p.title, p.hook, p.caption, p.firstComment ?? "", p.hashtags, p.seo ?? null, p.spec, p.scheduledAt ?? null, p.desire ?? null, p.payoff ?? ""]);
    return pick(draft) !== pick(current);
  }, [draft, current]);

  // Poll while rendering / remaking.
  const live = current && ["rendering", "changes_requested", "publishing"].includes(current.status);
  useEffect(() => {
    if (!live || !current) return;
    const t = setInterval(async () => {
      try {
        const p = await api.post(current.id);
        setCurrent(p);
        onChanged(p);
        if (!dirty) setDraft(structuredClone(p));
      } catch { /* ignore transient */ }
    }, 2500);
    return () => clearInterval(t);
  }, [live, current?.id, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!post || !draft || !current) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>;

  const apply = (p: Post) => {
    setCurrent(p);
    setDraft(structuredClone(p));
    onChanged(p);
  };
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (e) { fail(e); } finally { setBusy(null); }
  };
  const save = async () => {
    const p = await api.updatePost(current.id, {
      title: draft.title, hook: draft.hook, caption: draft.caption, firstComment: draft.firstComment ?? "", hashtags: draft.hashtags, seo: draft.seo ?? null, spec: draft.spec, scheduledAt: draft.scheduledAt,
      desire: draft.desire ?? null, payoff: draft.payoff ?? "",
    });
    apply(p);
    return p;
  };

  const spec = draft.spec;
  const html = isHtmlSpec(spec);
  const canPreview = (draft.type === "reel" || draft.type === "story") && !html && Array.isArray((spec as ReelSpec | undefined)?.scenes) && !(spec as { engine?: string }).engine;
  const photo = (spec as { kind?: string }).kind === "photo" ? (spec as PhotoSpec) : undefined;
  const ownVideo = (spec as { kind?: string }).kind === "video" ? (spec as VideoAsIsSpec) : undefined;
  const rebrand = (spec as { engine?: string }).engine === "clip" && Array.isArray((spec as unknown as ClipReelSpec).lines) ? (spec as unknown as ClipReelSpec) : undefined;
  const setSpec = (s: Post["spec"]) => setDraft({ ...draft, spec: s });
  const allStyles = styles.data?.styles ?? [];
  const styleOptions = draft.type === "image" ? allStyles : allStyles.filter((s) => !s.supports?.length || s.supports.includes(draft.type as "reel" | "carousel" | "story"));
  const voiceover = !html ? (spec as ReelSpec).voiceover?.src : undefined;
  const canPublish = current.status !== "posted" && current.mediaUrls?.length > 0;
  // a publish that failed on some platforms: publishing again sends only to those (the server skips the ones already done)
  const rows = channelRows(current);
  const retryNames = current.status === "failed" && rows.some((r) => isDone(r.state)) ? rows.filter((r) => !isDone(r.state)).map((r) => r.name).join(" + ") : "";
  const doneNames = rows.filter((r) => isDone(r.state)).map((r) => r.name).join(" + ");

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate">{current.title || "Untitled post"}</span>
          <StatusBadge status={current.status} />
        </div>
      }
      footer={
        <>
          <Button variant="primary" loading={busy === "save"} disabled={!dirty} onClick={() => run("save", async () => { await save(); toast("success", "Saved"); })}>
            Save
          </Button>
          <Button
            icon={<RefreshCw className="size-4" />}
            loading={busy === "render"}
            onClick={() => run("render", async () => { if (dirty) await save(); apply(await api.render(current.id)); toast("info", "Re-render queued"); })}
          >
            {dirty ? "Save & re-render" : "Re-render"}
          </Button>
          {canPreview && (
            <Button
              icon={<Images className="size-4" />}
              loading={busy === "preview"}
              disabled={current.status === "rendering"}
              title="A few stills of the script as written, before the full render (no voice, takes seconds)"
              onClick={() => run("preview", async () => { if (dirty) await save(); apply(await api.previewFrames(current.id)); toast("info", "Making preview frames…"); })}
            >
              Preview frames
            </Button>
          )}
          <Button
            variant="success"
            icon={<Check className="size-4" />}
            loading={busy === "approve"}
            disabled={current.status === "approved" || current.status === "posted"}
            onClick={() => run("approve", async () => { if (dirty) await save(); apply(await api.approve(current.id, draft.scheduledAt)); toast("success", "Approved", "It will post at its scheduled time."); })}
          >
            Approve
          </Button>
          {current.audioReview?.status === "fail" && current.audioReview.revision === current.revision && current.soundCheckOverride !== current.revision && current.status !== "approved" && current.status !== "posted" && (
            <Button
              variant="secondary"
              loading={busy === "approve-anyway"}
              title="You listened and it sounds right: approve this version even though the sound check failed"
              onClick={() => run("approve-anyway", async () => { if (dirty) await save(); apply(await api.approve(current.id, draft.scheduledAt, true)); toast("success", "Approved", "The sound check was overridden for this version."); })}
            >
              Approve anyway
            </Button>
          )}
          {current.pictureReview?.status === "fail" && current.pictureReview.revision === current.revision && (!current.pictureReview.media || current.pictureReview.media === current.mediaUrls[0]) && current.pictureCheckOverride !== current.revision && current.status !== "approved" && current.status !== "posted" && (
            <Button
              variant="secondary"
              loading={busy === "approve-pictures"}
              title={`The picture check found: ${current.pictureReview.problems.map((x) => `${x.where}: ${x.problem}`).join("; ")}. You looked and they're fine: approve this version anyway`}
              onClick={() => run("approve-pictures", async () => { if (dirty) await save(); apply(await api.approve(current.id, draft.scheduledAt, false, true)); toast("success", "Approved", "The picture check was overridden for this version."); })}
            >
              Approve anyway (pictures)
            </Button>
          )}
          <Button
            icon={<Send className="size-4" />}
            loading={busy === "publish"}
            disabled={!canPublish}
            title={canPublish ? (retryNames ? `Send again only to ${retryNames}` : "Publish now") : "Render the post first"}
            onClick={() => confirm(retryNames ? `Send again only to ${retryNames}? ${doneNames} already has it and is skipped, so nothing posts twice.` : "Publish this post right now?") && run("publish", async () => {
              const p = await api.publish(current.id);
              apply(p);
              toast(p.status === "failed" ? "error" : "success", p.status === "failed" ? "Still failing" : "Published", p.status === "failed" ? p.error : undefined);
            })}
          >
            {retryNames ? `Retry ${retryNames}` : "Publish now"}
          </Button>
          <div className="flex-1" />
          <Button
            variant="ghost"
            icon={<Trash2 className="size-4 text-rose-500" />}
            loading={busy === "delete"}
            onClick={() => confirm("Delete this post? This can't be undone.") && run("delete", async () => { await api.deletePost(current.id); onDeleted?.(current.id); toast("success", "Post deleted"); onClose(); })}
          >
            Delete
          </Button>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-[minmax(0,15rem)_1fr]">
        <div className="space-y-3">
          <div className="mx-auto w-full max-w-[15rem]">
            <PostPreview post={current} controls />
          </div>
          {current.previewFrames?.urls.length ? (
            <Card className="p-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                <span className="flex items-center gap-1.5"><Images className="size-3.5" />Preview frames</span>
                {current.previewFrames.revision !== current.revision && <span className="font-normal text-amber-600">older than your edits</span>}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {current.previewFrames.urls.map((u) => (
                  <a key={u} href={mediaUrl(u)} target="_blank" rel="noreferrer"><img src={mediaUrl(u)} alt="" className="w-full rounded-md border border-zinc-200 dark:border-zinc-700" /></a>
                ))}
              </div>
              <p className="mt-2 text-xs text-zinc-500">Happy with the look? Press Re-render for the full reel with voice and music.</p>
            </Card>
          ) : null}
          {current.research ? (
            <Card className="p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300"><BookOpen className="size-3.5" />Research</div>
              {!current.research.searched && <p className="mb-2 text-xs text-amber-600">No web search was available: check every fact before approving.</p>}
              <ol className="list-decimal space-y-1.5 pl-4 text-xs">
                {current.research.facts.map((f, i) => (
                  <li key={i}>
                    {f.text}
                    <div className="text-zinc-500">
                      {f.sources.join("; ")}{f.in ? ` · ${f.in === "both" ? "Shia and Sunni" : f.in === "shia" ? "Shia" : "Sunni"}` : ""}
                      {f.urls.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer" className="ml-1 inline-flex align-middle text-violet-600"><ExternalLink className="size-3" /></a>)}
                    </div>
                  </li>
                ))}
              </ol>
              {current.research.caution && <p className="mt-2 text-xs text-amber-600">Check: {current.research.caution}</p>}
            </Card>
          ) : null}
          {voiceover && (
            <Card className="p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300"><Volume2 className="size-3.5" />Voiceover</div>
              <audio src={mediaUrl(voiceover)} controls className="h-9 w-full" />
            </Card>
          )}
          {(current.type === "reel" || current.type === "story") && <AudioCheck review={current.audioReview} revision={current.revision} />}
          <MusicPicker post={current} onChanged={(p) => { setCurrent(p); onChanged(p); if (!dirty) setDraft(structuredClone(p)); }} />
          <div className="space-y-1 text-xs text-zinc-500">
            <div>Type: <span className="font-medium capitalize text-zinc-700 dark:text-zinc-300">{current.type}</span>{html && <Badge tone="pink" className="ml-1.5">HTML engine</Badge>}</div>
            <div>Revision {current.revision} · updated {relTime(current.updatedAt)}</div>
            {current.postedAt && <div>Posted {fmtDateTime(current.postedAt)}</div>}
            {current.igPermalink && (
              <a href={current.igPermalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-violet-600 dark:text-violet-300">
                View on Instagram <ExternalLink className="size-3" />
              </a>
            )}
            {current.fbPostId && <div>Also on the Facebook Page <span className="text-zinc-400">({current.fbPostId})</span></div>}
            {current.fbPostId && current.type === "reel" && (
              <label className={cx("inline-flex cursor-pointer items-center gap-1 font-medium text-violet-600 dark:text-violet-300", busy === "fbcover" && "pointer-events-none opacity-60")}>
                <Images className="size-3" />{busy === "fbcover" ? "Changing the Facebook cover…" : "Change the Facebook cover"}
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void run("fbcover", async () => {
                    const [a] = await api.uploadAssets(current.brandId, [file]);
                    await request("POST", `/api/posts/${current.id}/facebook-cover`, { assetId: a.id });
                    toast("success", "Facebook cover changed", "Facebook can take a few minutes to show it.");
                  });
                }} />
              </label>
            )}
            {current.status === "posted" && !current.fbPostId && (
              <Button size="sm" variant="secondary" loading={busy === "fb"} onClick={() => confirm("Post this to the Facebook Page now? It goes public; the Instagram post isn't changed.") && run("fb", async () => {
                const r = await request<{ fbPostId: string }>("POST", `/api/brands/${current.brandId}/facebook-repost`, { postId: current.id });
                toast("success", "Posted to the Facebook Page", r.fbPostId);
                apply(await api.post(current.id));
              })}>Post to Facebook Page</Button>
            )}
            {current.fbError && <div className="rounded-lg bg-amber-50 p-2 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">Facebook Page: {current.fbError}</div>}
            {current.status === "approved" && (
              <div className="flex flex-wrap items-center gap-2">
                <span>Posts at</span>
                <Input type="datetime-local" className="h-8 w-auto py-1 text-xs" value={toLocalInput(when ?? current.scheduledAt)} onChange={(e) => setWhen(fromLocalInput(e.target.value))} />
                {when && when !== current.scheduledAt && (
                  <Button size="sm" variant="secondary" loading={busy === "move"} onClick={() => run("move", async () => {
                    if (Date.parse(when) < Date.now() + 60_000) throw new Error("Pick a time in the future");
                    const p = await api.updatePost(current.id, { scheduledAt: when });
                    apply(p);
                    setWhen(undefined);
                    toast("success", "Rescheduled", `Still approved; posts ${fmtDateTime(p.scheduledAt!)}`);
                  })}>Reschedule</Button>
                )}
              </div>
            )}
            {(() => {
              const tt = videoChannels.data?.tiktok;
              const goes = current.platforms ? !!current.platforms.tiktok : !!tt?.settings.enabled;
              const show = current.type === "reel" && goes && tt?.connected && tt.settings.mode === "direct" && tt.account?.directPostAllowed && !["posted", "publishing"].includes(current.status);
              return show ? <TikTokPostBox post={current} brand={tt.settings} onSaved={apply} /> : null;
            })()}
            {current.platforms && current.status !== "posted" && (
              <div>Goes to: {Object.entries(current.platforms).filter(([, on]) => on).map(([k]) => CHANNEL_NAME[k] ?? k).join(", ") || "nothing"}</div>
            )}
            {rows.filter((r) => r.key === "instagram").map((r) => (
              <div key={r.key} className={isBad(r.state) ? "rounded-lg bg-rose-50 p-2 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" : ""}>
                Instagram: {STATE_LABEL[r.state]}
                {r.url && <> · <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-violet-600 dark:text-violet-300">open <ExternalLink className="size-3" /></a></>}
                {r.error && <> · {r.error}</>}
              </div>
            ))}
            {Object.entries(current.channels ?? {}).map(([k, c]) => c && (
              <div key={k} className={c.status === "failed" || c.status === "skipped" ? "rounded-lg bg-amber-50 p-2 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200" : ""}>
                {CHANNEL_NAME[k] ?? k}: {CHANNEL_STATUS[c.status] ?? c.status}
                {c.url && <> · <a href={c.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-violet-600 dark:text-violet-300">open <ExternalLink className="size-3" /></a></>}
                {c.error && <> · {c.error}</>}
                {/* TikTok's inbox (draft) upload takes no caption: the creator pastes it when posting from the app */}
                {k === "tiktok" && c.status === "draft" && (
                  <> · <button type="button" className="font-medium text-violet-600 dark:text-violet-300" onClick={() => navigator.clipboard?.writeText([current.caption.trim(), [current.seo?.keyword, ...(current.seo?.alt ?? [])].filter((w) => w && !current.caption.toLowerCase().includes(w.toLowerCase())).join(" · "), current.hashtags.map((h) => `#${h.replace(/^#/, "")}`).join(" ")].filter(Boolean).join("\n\n")).then(() => toast("success", "TikTok caption copied", "Paste it when you post the draft in the TikTok app."))}>copy caption + hashtags</button></>
                )}
              </div>
            ))}
            {current.status === "approved" && current.platforms?.youtube && !current.channels?.youtube && current.scheduledAt && Date.parse(current.scheduledAt) > Date.now() + 10 * 60_000 && (
              <Button size="sm" variant="secondary" loading={busy === "ytsched"} onClick={() => confirm("Upload this video to YouTube now as private? YouTube makes it public by itself at the scheduled time, and you get its link right away. After this, the video and the time can't be changed here.") && run("ytsched", async () => {
                apply(await request<Post>("POST", `/api/posts/${current.id}/youtube/schedule`));
                toast("success", "Uploaded to YouTube", "It goes public at the scheduled time. The link is under Goes to.");
              })}>Upload to YouTube now, public at the scheduled time</Button>
            )}
            {current.status === "posted" && Object.values(current.channels ?? {}).some((c) => c && (c.status === "failed" || c.status === "skipped")) && (
              <Button size="sm" variant="secondary" loading={busy === "channels"} onClick={() => confirm("Send this post again to the YouTube / TikTok channels that failed?") && run("channels", async () => {
                apply(await request<Post>("POST", `/api/posts/${current.id}/channels/retry`));
                toast("success", "Sent again");
              })}>Try YouTube / TikTok again</Button>
            )}
            {current.error && !rows.some((r) => r.key === "instagram" && r.error === current.error) && <div className="rounded-lg bg-rose-50 p-2 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">{current.error}</div>}
          </div>
          {(events.data?.length ?? 0) > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300">History</div>
              <ul className="max-h-56 space-y-1 overflow-y-auto pr-1">
                {events.data!.map((e) => (
                  <li key={e.id} className="flex items-start gap-2 rounded-lg bg-zinc-100 px-2.5 py-1.5 text-xs dark:bg-zinc-800">
                    <span className={cx("mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold", e.actor === "claude-mcp" ? "bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-200" : e.actor === "system" ? "bg-zinc-200 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300" : "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200")}>{e.actor}</span>
                    <span className="min-w-0 flex-1">{describeEvent(e)}</span>
                    <span className="shrink-0 text-zinc-500" title={fmtDateTime(e.at)}>{relTime(e.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {current.changeRequests?.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300">Change requests</div>
              <ul className="space-y-1.5">
                {current.changeRequests.map((c, i) => (
                  <li key={i} className="rounded-lg bg-zinc-100 px-2.5 py-1.5 text-xs dark:bg-zinc-800">
                    “{c.text}” <span className="text-zinc-500">· {relTime(c.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "chat", label: <span className="flex items-center gap-1.5"><MessageCircle className="size-4" />Chat</span> },
              { value: "edit", label: <span className="flex items-center gap-1.5"><SlidersHorizontal className="size-4" />Edit</span> },
            ]}
          />
          {tab === "chat" ? (
            <PostChat
              post={current}
              poll={false}
              className="h-[min(72vh,44rem)]"
              onPost={(p) => {
                setCurrent(p);
                onChanged(p);
                if (!dirty) setDraft(structuredClone(p));
              }}
            />
          ) : (
          <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title"><Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
            <Field label="Scheduled for">
              <Input type="datetime-local" value={toLocalInput(draft.scheduledAt)} onChange={(e) => setDraft({ ...draft, scheduledAt: fromLocalInput(e.target.value) })} />
            </Field>
          </div>
          <Field label="Hook"><Input value={draft.hook} onChange={(e) => setDraft({ ...draft, hook: e.target.value })} /></Field>
          <DesireField draft={draft} setDraft={setDraft} />
          <Field label="Caption" right={<span className="text-xs font-normal text-zinc-400">{draft.caption.length}/2200</span>}>
            <Textarea value={draft.caption} maxLength={2200} onChange={(e) => setDraft({ ...draft, caption: e.target.value })} className="min-h-28" />
          </Field>
          <Field
            label="First comment"
            hint={current.firstCommentId ? "Posted on Instagram." : current.igMediaId ? "Save, then post it under the reel." : "Studio posts it under the post right after Instagram publishes it. Pair it with a keyword reply in Automations (e.g. \"Comment ALI\")."}
            right={current.igMediaId && !current.firstCommentId && (current.firstComment ?? "").trim() && !dirty ? (
              <Button size="sm" variant="ghost" icon={<MessageCircle className="size-4" />} loading={busy === "first-comment"} onClick={() => run("first-comment", async () => { apply(await request<Post>("POST", `/api/posts/${current.id}/first-comment`, {})); toast("success", "First comment posted"); })}>Post now</Button>
            ) : undefined}
          >
            <Textarea value={draft.firstComment ?? ""} maxLength={2200} onChange={(e) => setDraft({ ...draft, firstComment: e.target.value })} className="min-h-16" placeholder="Comment ALI and we'll DM you a saying of Imam Ali 📩" />
          </Field>
          <Field label="Hashtags" hint={`${draft.hashtags.length}/5 · Instagram allows max 5 · use specific niche keywords`}>
            <ChipInput hashtag value={draft.hashtags} onChange={(h) => setDraft({ ...draft, hashtags: h.slice(0, 5) })} placeholder="handmadejewelry, etsyfinds" />
          </Field>
          <Field label="Search words" hint="What people type to find this post. Words the caption doesn't say yet go on one line above the hashtags; the first one leads the YouTube Shorts title. Urdu posts: add the Roman Urdu way, e.g. nazar ki dua.">
            <div className="grid gap-2 sm:grid-cols-2">
              <Input dir="auto" value={draft.seo?.keyword ?? ""} maxLength={60} placeholder="Main search phrase" onChange={(e) => setDraft({ ...draft, seo: { ...draft.seo, keyword: e.target.value } })} />
              <Input dir="auto" value={draft.seo?.ytTitle ?? ""} maxLength={100} placeholder="YouTube title (optional)" onChange={(e) => setDraft({ ...draft, seo: { ...draft.seo, ytTitle: e.target.value } })} />
            </div>
            <div className="mt-2">
              <ChipInput value={draft.seo?.alt ?? []} onChange={(v) => setDraft({ ...draft, seo: { ...draft.seo, alt: v.slice(0, 3) } })} placeholder="Other ways people search it (English, Urdu)" />
            </div>
          </Field>
          <GrowthPanel post={current} onChanged={apply} dirty={dirty} />

          <div className="border-t border-zinc-200 pt-5 dark:border-zinc-800">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="font-semibold">{ownVideo ? "Your video (posted as-is)" : photo ? "Your design (posted as-is)" : html ? "HTML composition" : draft.type === "image" ? "Design" : draft.type === "carousel" ? "Slides" : "Scenes"}</h3>
              <Button size="sm" variant="ghost" icon={<Braces className="size-4" />} onClick={() => setRaw(raw === null ? JSON.stringify(spec, null, 2) : null)}>
                {raw === null ? "Raw JSON" : "Form view"}
              </Button>
            </div>

            {raw !== null ? (
              <div className="space-y-2">
                <Textarea value={raw} onChange={(e) => setRaw(e.target.value)} spellCheck={false} className="min-h-96 font-mono text-xs" />
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    try { setSpec(JSON.parse(raw)); setRaw(null); } catch (e) { fail(e, "Invalid JSON"); }
                  }}
                >
                  Apply JSON
                </Button>
              </div>
            ) : rebrand ? (
              <RebrandEditor
                spec={rebrand}
                assets={assets.data ?? []}
                onChange={(x) => setSpec(x as unknown as Post["spec"])}
                translating={busy === "translate"}
                onTranslate={() => run("translate", async () => { if (dirty) await save(); apply(await api.translateLines(current.id)); toast("success", "Lines translated", "Check each line, then Re-render."); })}
              />
            ) : ownVideo ? (
              <div className="space-y-2 text-sm text-zinc-600 dark:text-zinc-400">
                <p>Posted exactly as uploaded: no render, no re-encode, no music or text added. Edit the caption and hashtags above.</p>
                {ownVideo.probe && <p className="text-xs">{ownVideo.probe.width}×{ownVideo.probe.height} · {ownVideo.probe.fps} fps · {ownVideo.probe.durationSec}s · {ownVideo.probe.videoCodec}{ownVideo.probe.audioCodec ? ` + ${ownVideo.probe.audioCodec}` : ", no audio"} · {(ownVideo.probe.bytes / 1048576).toFixed(1)} MB</p>}
                <p className="text-xs">Cover: {ownVideo.coverAssetId ? "your cover image" : ownVideo.coverOffsetMs !== undefined ? `the frame at ${(ownVideo.coverOffsetMs / 1000).toFixed(1)}s` : "Instagram's default frame"}</p>
              </div>
            ) : photo ? (
              <div className="space-y-3">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Posted exactly as uploaded: no template or text is added. Studio only made the Instagram copy (JPEG{photo.width && photo.height ? `, ${photo.width}×${photo.height}` : ""}); a ratio outside Instagram's 4:5–1.91:1 range is padded, never cropped. Edit the caption, hashtags and alt text above.
                </p>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {photo.sources.map((s, i) => (
                    <a key={`${s.assetId}-${i}`} href={mediaUrl(s.url)} target="_blank" rel="noreferrer" className="group relative block overflow-hidden rounded-lg bg-zinc-100 dark:bg-zinc-800" title="Open the original">
                      <img src={mediaUrl(s.url)} alt={`Original ${i + 1}`} className="aspect-[4/5] w-full object-contain" />
                      <span className="absolute left-1 top-1 rounded bg-black/55 px-1.5 text-[10px] text-white">{i + 1}{s.width && s.height ? ` · ${s.width}×${s.height}` : ""}</span>
                    </a>
                  ))}
                </div>
              </div>
            ) : draft.type === "image" ? (
              <ImagePostEditor spec={spec as ImageSpec} onChange={setSpec} styles={styleOptions} assets={assets.data ?? []} MediaPicker={MediaPicker} />
            ) : html ? (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Duration (s)">
                    <Input type="number" min={1} max={90} value={(spec as HtmlReelSpec).durationSec} onChange={(e) => setSpec({ ...(spec as HtmlReelSpec), durationSec: Number(e.target.value) || 10 })} />
                  </Field>
                  <Field label="Size"><Input disabled value={`${spec.width}×${spec.height}`} /></Field>
                  <Field label="Template"><Input disabled value={(spec as HtmlReelSpec).template ?? "custom"} /></Field>
                </div>
                <Field label="index.html" hint="HyperFrames composition (HTML + GSAP). Save & re-render to see changes.">
                  <Textarea
                    value={(spec as HtmlReelSpec).html}
                    onChange={(e) => setSpec({ ...(spec as HtmlReelSpec), html: e.target.value })}
                    spellCheck={false}
                    onKeyDown={(e) => {
                      if (e.key === "Tab") {
                        e.preventDefault();
                        const t = e.currentTarget;
                        const { selectionStart: a, selectionEnd: b, value } = t;
                        const v = value.slice(0, a) + "  " + value.slice(b);
                        setSpec({ ...(spec as HtmlReelSpec), html: v });
                        requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = a + 2; });
                      }
                    }}
                    className="min-h-[28rem] whitespace-pre bg-zinc-950 font-mono text-xs leading-relaxed text-emerald-200 dark:bg-black"
                  />
                </Field>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Reel style">
                    <Select value={(spec as ReelSpec).style} onChange={(e) => setSpec({ ...(spec as ReelSpec), style: e.target.value } as Post["spec"])}>
                      {!styleOptions.some((s) => s.id === (spec as ReelSpec).style) && <option value={(spec as ReelSpec).style}>{(spec as ReelSpec).style}</option>}
                      {styleOptions.map((s) => {
                        const n = usedLooks.data?.styles[s.id] ?? 0;
                        return <option key={s.id} value={s.id}>{s.name}{n ? ` · used in ${n} reel${n > 1 ? "s" : ""}` : " · new"}</option>;
                      })}
                    </Select>
                    {(usedLooks.data?.styles[(spec as ReelSpec).style] ?? 0) > 0 && (
                      <p className="mt-1 text-xs text-amber-600">This brand already has a reel in this style. Pick one marked "new" so no two reels look the same.</p>
                    )}
                  </Field>
                  {draft.type !== "carousel" && (
                    <Field label="Caption style">
                      <Select value={(spec as ReelSpec).captionStyle ?? ""} onChange={(e) => setSpec({ ...(spec as ReelSpec), captionStyle: e.target.value || undefined })}>
                        <option value="">No captions</option>
                        {(styles.data?.captionStyles ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        {(spec as ReelSpec).captionStyle && !(styles.data?.captionStyles ?? []).some((c) => c.id === (spec as ReelSpec).captionStyle) && (
                          <option value={(spec as ReelSpec).captionStyle}>{(spec as ReelSpec).captionStyle}</option>
                        )}
                      </Select>
                    </Field>
                  )}
                </div>
                {draft.type === "reel" && Array.isArray((spec as ReelSpec).scenes) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Hook opener">
                      <Select
                        value={(spec as ReelSpec).opener?.kind ?? ""}
                        onChange={(e) => {
                          const kind = e.target.value as "" | NonNullable<ReelSpec["opener"]>["kind"];
                          const cur = spec as ReelSpec;
                          setSpec({ ...cur, opener: kind ? { ...(cur.opener?.kind === kind ? cur.opener : {}), kind } : undefined });
                        }}
                      >
                        <option value="">None</option>
                        <option value="fakeout">Scroll fake-out (pattern break, 4s)</option>
                        <option value="loading">Stuck at 99% (anticipation, 6s)</option>
                        <option value="beads">33rd bead (dhikr, 6.5s)</option>
                        <option value="light">Crack of light (stories, 3s)</option>
                        <option value="ink">Calligraphy in ink (Arabic dhikr, 3.6s)</option>
                        <option value="message">Phone message (everyday dua, 3.2s)</option>
                        <option value="prompt">Prompt → result (AI tutorials, 3.2s)</option>
                        <option value="beforeafter">Before / after wipe (needs a picture, 3s)</option>
                        <option value="realai">Real or AI? scan (needs a picture, 3.4s)</option>
                        <option value="comment">Comment reply (a viewer's question, 3s)</option>
                        <option value="quiz">Quiz tap (question + options, 4.6s)</option>
                        <option value="search">Search bar (query + suggestions, 4.6s)</option>
                        <option value="countdown">Study: countdown (7s)</option>
                        <option value="spill">Study: spill (4.5s)</option>
                      </Select>
                    </Field>
                    <Field label="Sound effects">
                      <Select value={(spec as ReelSpec).sfxOff ? "off" : "on"} onChange={(e) => setSpec({ ...(spec as ReelSpec), sfxOff: e.target.value === "off" ? true : undefined })}>
                        <option value="on">On (whooshes, ticks, pop)</option>
                        <option value="off">Off</option>
                      </Select>
                    </Field>
                    {["fakeout", "beads", "loading", "light", "ink", "message", "prompt", "beforeafter", "realai", "comment", "quiz", "search"].includes((spec as ReelSpec).opener?.kind ?? "") && (
                      <>
                        <Field label={(spec as ReelSpec).opener?.kind === "beads" ? "Dhikr that lands on the last bead" : (spec as ReelSpec).opener?.kind === "loading" ? "The missing piece (1–2 words)" : (spec as ReelSpec).opener?.kind === "ink" ? "Arabic words written in ink" : (spec as ReelSpec).opener?.kind === "message" ? "The message" : (spec as ReelSpec).opener?.kind === "prompt" ? "The prompt that types itself" : (spec as ReelSpec).opener?.kind === "comment" ? "The viewer's comment" : (spec as ReelSpec).opener?.kind === "quiz" ? "The question" : (spec as ReelSpec).opener?.kind === "search" ? "What gets typed in the search bar" : "Hook on the reel"}>
                          <Input
                            value={(spec as ReelSpec).opener?.text ?? ""}
                            placeholder={(spec as ReelSpec).opener?.kind === "beads" ? "SubhanAllah" : (spec as ReelSpec).opener?.kind === "loading" ? "+1%" : ((spec as ReelSpec).scenes[0]?.headline ?? "")}
                            onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, text: e.target.value || undefined } })}
                          />
                        </Field>
                        <Field label="Line it ends on">
                          <Input
                            value={(spec as ReelSpec).opener?.payoff ?? ""}
                            placeholder={(spec as ReelSpec).opener?.kind === "fakeout" ? "You almost scrolled past this." : ((spec as ReelSpec).scenes[0]?.headline ?? "")}
                            onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, payoff: e.target.value || undefined } })}
                          />
                        </Field>
                        {["message", "comment"].includes((spec as ReelSpec).opener?.kind ?? "") && (
                          <Field label={(spec as ReelSpec).opener?.kind === "comment" ? "Who commented" : "Who sends it"}>
                            <Input
                              value={(spec as ReelSpec).opener?.label ?? ""}
                              placeholder="Ammi ❤️"
                              onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, label: e.target.value || undefined } })}
                            />
                          </Field>
                        )}
                        {["quiz", "search"].includes((spec as ReelSpec).opener?.kind ?? "") && (
                          <>
                            <Field label={(spec as ReelSpec).opener?.kind === "quiz" ? "Answer options, one per line" : "Suggestions, one per line"}>
                              <Textarea
                                rows={4}
                                value={((spec as ReelSpec).opener?.options ?? []).join("\n")}
                                placeholder={(spec as ReelSpec).opener?.kind === "quiz" ? "Bible\nTorah\nQuran" : "…how many times?\n…what did he say?"}
                                onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, options: e.target.value.split("\n").slice(0, 4).filter((l, i, a) => l.trim() || i < a.length - 1) } })}
                              />
                            </Field>
                            <Field label={(spec as ReelSpec).opener?.kind === "quiz" ? "Right answer (option number)" : "Suggestion that opens (number)"}>
                              <Input
                                type="number"
                                min={1}
                                max={4}
                                value={((spec as ReelSpec).opener?.answer ?? 0) + 1}
                                onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, answer: Math.max(0, Number(e.target.value) - 1) } })}
                              />
                            </Field>
                            {(spec as ReelSpec).opener?.kind === "search" && (
                              <Field label="Answer shown under it">
                                <Input
                                  value={(spec as ReelSpec).opener?.reveal ?? ""}
                                  placeholder="25 times"
                                  onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, reveal: e.target.value || undefined } })}
                                />
                              </Field>
                            )}
                          </>
                        )}
                        {(spec as ReelSpec).opener?.kind === "loading" && (
                          <>
                            <Field label="What is loading">
                              <Input
                                value={(spec as ReelSpec).opener?.label ?? ""}
                                placeholder="LOADING"
                                onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, label: e.target.value || undefined } })}
                              />
                            </Field>
                            <Field label="Line while it is stuck">
                              <Input
                                value={(spec as ReelSpec).opener?.reveal ?? ""}
                                placeholder="Stuck at 99%."
                                onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, reveal: e.target.value || undefined } })}
                              />
                            </Field>
                          </>
                        )}
                      </>
                    )}
                    {(spec as ReelSpec).opener?.kind === "countdown" && (
                      <Field label="Line after the countdown">
                        <Input
                          value={(spec as ReelSpec).opener?.payoff ?? ""}
                          placeholder="A bullet that doesn't exist."
                          onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, payoff: e.target.value || undefined } })}
                        />
                      </Field>
                    )}
                    {(spec as ReelSpec).opener?.kind === "spill" && (
                      <Field label="Headline the paint lands on">
                        <Input
                          value={(spec as ReelSpec).opener?.text ?? ""}
                          placeholder={(spec as ReelSpec).scenes[0]?.headline ?? ""}
                          onChange={(e) => setSpec({ ...(spec as ReelSpec), opener: { ...(spec as ReelSpec).opener!, text: e.target.value || undefined } })}
                        />
                      </Field>
                    )}
                  </div>
                )}
                {draft.type === "carousel" ? (
                  <SlideEditor spec={spec as CarouselSpec} onChange={setSpec} assets={assets.data ?? []} />
                ) : (
                  <SceneEditor spec={spec as ReelSpec} onChange={setSpec} assets={assets.data ?? []} />
                )}
              </div>
            )}
          </div>
          </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
