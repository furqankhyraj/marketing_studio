import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Eye, Film, Pencil, Play, Plus, Trash2 } from "lucide-react";
import type { LongVideoSpec, Post } from "../lib/types";
import { api, request } from "../lib/api";
import { useToast } from "../state/toast";
import { NeedBrand } from "../components/media";
import { PostDrawer } from "../components/PostDrawer";
import { Badge, Button, Card, ChipInput, EmptyState, Field, Input, PageHeader, Progress, Select, StatusBadge, Textarea } from "../components/ui";
import { mediaUrl } from "../lib/format";
import { LONG_SCRIPT_RULE, LONG_SCRIPT_SELF_CHECK, checkLongScript, type RepeatNote } from "../../../shared/long-script.ts";
import { narrationMinutes, parseLongScript } from "../lib/longScript";

interface Row {
  video: Post;
  chapterCount: number;
  renderedChapters: number;
}
interface View {
  video: Post;
  chapters: Post[];
  held?: string; // too close to one of the channel's last videos: it can't be approved
}

const EXAMPLE = `# Hook
امام محمد تقیؑ | صرف نو سال کی عمر میں امامت…
# Wiladat
دس رجب | آپؑ کی ولادت مدینہ میں ہوئی۔`;

const fmtMin = (m: number) => (m < 1 ? `${Math.round(m * 60)} s` : `${m.toFixed(1)} min`);
const chapterTime = (s?: number) => (typeof s === "number" ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "");

/** Trap, hook, loop: what the pasted script is missing, while it can still be changed. Advice, never a block. */
function ScriptCheck({ brandId, chapters }: { brandId: string; chapters: ReturnType<typeof parseLongScript> }) {
  const [repeats, setRepeats] = useState<RepeatNote[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      if (narrationMinutes(chapters) < 1) return setRepeats([]);
      request<{ repeats: RepeatNote[] }>("POST", "/api/long-videos/compare", { brandId, chapters })
        .then((r) => live && setRepeats(r.repeats))
        .catch(() => live && setRepeats([])); // checked again when the video is approved
    }, 800);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [brandId, chapters]);
  const notes = useMemo(() => checkLongScript(chapters), [chapters]);
  if (narrationMinutes(chapters) < 1) return null;
  return (
    <div className="space-y-2 rounded-xl border border-zinc-200 p-3 text-sm dark:border-zinc-800">
      {!!repeats.length && (
        <div className="rounded-lg bg-rose-50 p-2 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <p className="font-medium">Too close to an earlier video. It can't be approved like this.</p>
          <ul className="list-disc pl-5">
            {repeats.map((r) => <li key={r.code + r.title}>{r.message}</li>)}
          </ul>
        </div>
      )}
      <p className="font-medium">{notes.length ? `Script check: ${notes.length} ${notes.length === 1 ? "place" : "places"} where viewers may leave` : "Script check: the hook, re-hooks and ending are in place"}</p>
      {!!notes.length && (
        <ul className="list-disc space-y-1 pl-5">
          {notes.map((n, i) => <li key={i}>{n.message}</li>)}
        </ul>
      )}
      <p className="text-zinc-500">The check reads words, not meaning, so decide these yourself:</p>
      <ul className="list-disc space-y-1 pl-5 text-zinc-500">
        {LONG_SCRIPT_SELF_CHECK.map((q) => <li key={q}>{q}</li>)}
      </ul>
      <details className="text-zinc-500">
        <summary className="cursor-pointer">The rule</summary>
        <p className="mt-1 whitespace-pre-line">{LONG_SCRIPT_RULE}</p>
      </details>
    </div>
  );
}

function NewVideo({ brandId, onCreated }: { brandId: string; onCreated: (v: View) => void }) {
  const { toast, fail } = useToast();
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [style, setStyle] = useState("cinematic");
  const [styles, setStyles] = useState<{ id: string; name: string }[]>([]);
  const [script, setScript] = useState("");
  const [busy, setBusy] = useState<"create" | "preview" | null>(null);
  useEffect(() => void api.styles().then((r) => setStyles(r.styles.map((s) => ({ id: s.id, name: s.name })))).catch(() => undefined), []);
  const chapters = useMemo(() => parseLongScript(script), [script]);
  const scenes = chapters.reduce((n, c) => n + c.scenes.length, 0);

  const create = async (preview: boolean) => {
    setBusy(preview ? "preview" : "create");
    try {
      const v = await request<View>("POST", "/api/long-videos", { brandId, title, caption, hashtags, tags, style, chapters, preview });
      toast("success", preview ? "Long video made: preview frames are on the way" : "Long video made", `${v.chapters.length} chapters`);
      setTitle("");
      setCaption("");
      setScript("");
      onCreated(v);
    } catch (e) {
      fail(e, "Couldn't make the long video");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-semibold">New long video</h2>
      <Field label="Title" hint="Keyword first, under 70 characters">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="Imam Muhammad Taqi (AS) ki zindagi | امام محمد تقیؑ" />
      </Field>
      <Field label="Description" hint="The chapter times are added under it after the render">
        <Textarea rows={4} value={caption} onChange={(e) => setCaption(e.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Hashtags" hint="YouTube shows the first 3 above the title">
          <ChipInput value={hashtags} onChange={setHashtags} hashtag placeholder="Azkaar" />
        </Field>
        <Field label="Tags" hint="Keywords and spellings">
          <ChipInput value={tags} onChange={setTags} placeholder="imam jawad" />
        </Field>
        <Field label="Style" hint="Each chapter can change it later">
          <Select value={style} onChange={(e) => setStyle(e.target.value)}>
            {(styles.length ? styles : [{ id: "cinematic", name: "Cinematic" }]).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field
        label="Script"
        hint={<>A line starting with <code>#</code> starts a chapter. Each other line is one scene: <code>headline | narration</code>, or just the narration.</>}
        right={chapters.length ? <span className="text-xs text-zinc-500">{chapters.length} chapters · {scenes} scenes · about {fmtMin(narrationMinutes(chapters))} of narration</span> : undefined}
      >
        <Textarea rows={12} dir="auto" value={script} onChange={(e) => setScript(e.target.value)} placeholder={EXAMPLE} />
      </Field>
      <ScriptCheck brandId={brandId} chapters={chapters} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={<Eye className="size-4" />} loading={busy === "preview"} disabled={!title.trim() || !chapters.length || !!busy} onClick={() => void create(true)}>
          Make and preview frames
        </Button>
        <Button icon={<Plus className="size-4" />} loading={busy === "create"} disabled={!title.trim() || !chapters.length || !!busy} onClick={() => void create(false)}>
          Make as draft
        </Button>
      </div>
    </Card>
  );
}

function Detail({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const { toast, fail } = useToast();
  const [v, setV] = useState<View | null>(null);
  const [open, setOpen] = useState<Post | null>(null);
  const load = () => request<View>("GET", `/api/long-videos/${id}`).then(setV).catch((e) => fail(e, "Couldn't load the video"));
  useEffect(() => void load(), [id]);
  const busy = !!v && (v.video.status === "rendering" || v.chapters.some((c) => c.status === "rendering"));
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [busy, id]);
  if (!v) return null;
  const spec = v.video.spec as LongVideoSpec;
  const act = async (what: "render" | "preview") => {
    try {
      await request("POST", `/api/posts/${v.video.id}/${what}`);
      toast("success", what === "render" ? "Rendering: chapters first, then the merge" : "Preview frames for every chapter are on the way");
      void load();
    } catch (e) {
      fail(e, "Couldn't start it");
    }
  };
  const remove = async () => {
    if (!window.confirm(`Delete "${v.video.title}" and its ${v.chapters.length} chapters?`)) return;
    try {
      await request("DELETE", `/api/posts/${v.video.id}`);
      onDeleted();
    } catch (e) {
      fail(e, "Couldn't delete it");
    }
  };
  const video = v.video.mediaUrls[0];
  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">{v.video.title}</h2>
          <div className="mt-1 flex items-center gap-2"><StatusBadge status={v.video.status} />{spec.stage && <Badge tone="violet">{spec.stage === "merge" ? "joining chapters" : "rendering chapters"}</Badge>}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={<Eye className="size-4" />} disabled={busy} onClick={() => void act("preview")}>Preview frames</Button>
          <Button size="sm" variant="primary" icon={<Play className="size-4" />} disabled={busy} onClick={() => void act("render")}>Render video</Button>
          <Button size="sm" variant="ghost" icon={<Trash2 className="size-4 text-rose-500" />} onClick={() => void remove()}>Delete</Button>
        </div>
      </div>
      {v.video.status === "rendering" && <Progress value={v.video.renderProgress ?? 0} />}
      {v.video.error && <p className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{v.video.error}</p>}
      {v.held && <p className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{v.held}.</p>}
      {video && (
        <div className="space-y-2">
          <video className="aspect-video w-full rounded-xl bg-black" src={mediaUrl(video)} controls preload="metadata" />
          {v.video.status === "ready" && <p className="text-sm text-zinc-500">Approve it in <Link className="underline" to="/approvals">Approvals</Link> to upload it to YouTube at its scheduled time.</p>}
        </div>
      )}
      <ol className="space-y-2">
        {v.chapters.map((c, i) => {
          const frames = c.previewFrames?.urls ?? [];
          return (
            <li key={c.id} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium">{i + 1}. {spec.chapters[i]?.title ?? c.hook}</span>
                  {spec.chapters[i]?.startSec !== undefined && <span className="text-zinc-500">{chapterTime(spec.chapters[i].startSec)}</span>}
                  <StatusBadge status={c.status} />
                </div>
                <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setOpen(c)}>Edit scenes</Button>
              </div>
              {c.status === "rendering" && <Progress className="mt-2" value={c.renderProgress ?? 0} />}
              {c.error && <p className="mt-1 text-xs text-rose-600">{c.error}</p>}
              {!!frames.length && (
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {frames.slice(0, 4).map((u) => <img key={u} src={mediaUrl(u)} alt="" className="aspect-video w-full rounded-lg object-cover" />)}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <PostDrawer post={open} onClose={() => setOpen(null)} onChanged={() => void load()} />
    </Card>
  );
}

function Inner({ brandId }: { brandId: string }) {
  const { fail } = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = () => request<Row[]>("GET", `/api/long-videos?brandId=${encodeURIComponent(brandId)}`).then(setRows).catch((e) => fail(e, "Couldn't load long videos"));
  useEffect(() => void load(), [brandId]);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <div className="space-y-2">
        <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => { setAdding(true); setSel(null); }}>New long video</Button>
        {rows && !rows.length && <EmptyState icon={<Film className="size-6" />} title="No long videos yet">Paste an approved script to make the first one.</EmptyState>}
        {rows?.map((r) => (
          <button key={r.video.id} type="button" onClick={() => { setSel(r.video.id); setAdding(false); }} className={`block w-full rounded-xl border p-3 text-left text-sm transition ${sel === r.video.id ? "border-violet-500 bg-violet-50 dark:bg-violet-950/30" : "border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"}`}>
            <div className="font-medium">{r.video.title}</div>
            <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500"><StatusBadge status={r.video.status} /> {r.renderedChapters}/{r.chapterCount} chapters rendered</div>
          </button>
        ))}
      </div>
      <div className="min-w-0">
        {adding && <NewVideo brandId={brandId} onCreated={(v) => { setAdding(false); setSel(v.video.id); void load(); }} />}
        {sel && !adding && <Detail key={sel} id={sel} onDeleted={() => { setSel(null); void load(); }} />}
      </div>
    </div>
  );
}

export default function LongVideosPage() {
  return (
    <div>
      <PageHeader icon={<Film className="size-5" />} title="Long videos" subtitle="16:9 YouTube videos made of chapters. New ones render in 4K (3840x2160). Chapters render one by one on the render worker, then join into one video with one music bed." />
      <NeedBrand>{(id) => <Inner key={id} brandId={id} />}</NeedBrand>
    </div>
  );
}
