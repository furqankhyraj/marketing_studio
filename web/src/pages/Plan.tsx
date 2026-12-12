import { useState } from "react";
import { Link } from "react-router";
import { ArrowRight, CalendarDays, Clock, Film, GalleryHorizontalEnd, Image as ImageIcon, Minus, Plus, Smartphone, Wand2 } from "lucide-react";
import { api } from "../lib/api";
import { fmtDateTime, fromLocalInput } from "../lib/format";
import type { LibraryItem, Post } from "../lib/types";
import { useApi } from "../lib/useApi";
import { useBrands } from "../state/brand";
import { useToast } from "../state/toast";
import { NeedBrand, PostPreview } from "../components/media";
import { ReelRecipeCard } from "../components/ReelRecipeCard";
import { Button, Card, Field, Input, PageHeader, Select, Textarea, StatusBadge, Toggle } from "../components/ui";

function Counter({ icon, label, hint, value, onChange }: { icon: React.ReactNode; label: string; hint: string; value: number; onChange: (n: number) => void }) {
  return (
    <Card className="flex items-center gap-4 p-4">
      <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-300">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{label}</div>
        <div className="text-xs text-zinc-500">{hint}</div>
      </div>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => onChange(Math.max(0, value - 1))} aria-label={`Fewer ${label}`}><Minus className="size-4" /></Button>
        <div className="w-8 text-center text-xl font-bold tabular-nums">{value}</div>
        <Button size="sm" variant="ghost" onClick={() => onChange(Math.min(14, value + 1))} aria-label={`More ${label}`}><Plus className="size-4" /></Button>
      </div>
    </Card>
  );
}

function PlanInner({ brandId }: { brandId: string }) {
  const { brand } = useBrands();
  const { fail, toast } = useToast();
  const [reels, setReels] = useState(3);
  const [carousels, setCarousels] = useState(0);
  const [stories, setStories] = useState(0);
  const [images, setImages] = useState(0);
  const [start, setStart] = useState("");
  const [topic, setTopic] = useState("");
  const [itemId, setItemId] = useState("");
  const [libQ, setLibQ] = useState("");
  const libQ_ = useApi(() => (brand?.libraryUrl ? api.library(brandId) : Promise.resolve([] as LibraryItem[])), [brandId, brand?.libraryUrl]);
  const lib = libQ_.data ?? [];
  const shown = lib.filter((it) => !libQ.trim() || [it.title, it.titleUr, it.translation, ...it.tags].join(" ").toLowerCase().includes(libQ.trim().toLowerCase()));
  const picked = lib.find((it) => it.id === itemId);
  const [render, setRender] = useState(true);
  const [research, setResearch] = useState(true);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Post[] | null>(null);
  const total = reels + carousels + stories + images;

  const go = async () => {
    setLoading(true);
    try {
      const posts = await api.plan(brandId, { reels, carousels, stories, images, startDate: start ? fromLocalInput(`${start}T00:00`) : undefined, render, topic: topic.trim() || undefined, libraryItemId: itemId || undefined, research });
      setResult(posts);
      toast("success", `Planned ${posts.length} post${posts.length === 1 ? "" : "s"}`, render ? "Rendering has started." : undefined);
    } catch (e) { fail(e, "Couldn't plan your week"); } finally { setLoading(false); }
  };

  return (
    <div>
      <PageHeader icon={<Wand2 className="size-5" />} title="Weekly plan" subtitle={`Pick how much to post — we'll write, design and schedule it at ${brand?.name ?? "your brand"}'s best times.`} />
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-3">
          <Counter icon={<Film className="size-5" />} label="Reels" hint="9:16 videos · best for reach" value={reels} onChange={setReels} />
          <Counter icon={<GalleryHorizontalEnd className="size-5" />} label="Carousels" hint="Swipeable slides · best for saves" value={carousels} onChange={setCarousels} />
          <Counter icon={<ImageIcon className="size-5" />} label="Image posts" hint="Designed 4:5 graphics · tips, quotes, polls" value={images} onChange={setImages} />
          <Counter icon={<Smartphone className="size-5" />} label="Stories" hint="24h vertical posts" value={stories} onChange={setStories} />
          {brand ? <ReelRecipeCard brand={brand} /> : null}
        </div>
        <Card className="space-y-4 p-5">
          {brand?.libraryUrl ? (
            <Field label="From your library" hint={libQ_.error ? "Couldn't read your content library" : "Optional: the post uses this item's exact text and reference"}>
              <Input value={libQ} onChange={(e) => setLibQ(e.target.value)} placeholder="Search, e.g. rizq, protection, Kawthar" className="mb-1.5" />
              <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
                <option value="">None</option>
                {(picked && !shown.includes(picked) ? [picked, ...shown] : shown).slice(0, 80).map((it) => (
                  <option key={it.id} value={it.id}>{it.title}{it.tags.length ? ` · ${it.tags.slice(0, 2).join(", ")}` : ""}</option>
                ))}
              </Select>
              {picked && (
                <div className="mt-1.5 rounded-lg bg-zinc-50 p-2 text-xs dark:bg-zinc-800/60">
                  <div dir="rtl" className="content-text text-base leading-relaxed">{picked.text.slice(0, 140)}{picked.text.length > 140 ? "…" : ""}</div>
                  <div className="mt-1 text-zinc-500">{picked.reference ? `Reference: ${picked.reference}` : "No reference in the library"}</div>
                </div>
              )}
            </Field>
          ) : null}
          <Field label="Topic" hint="Optional: every post is about this, e.g. a dhikr and what it's for. The reel type is picked from it.">
            <Textarea rows={2} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Hasbunallahu wa ni'mal wakeel for worried hearts" />
          </Field>
          {topic.trim() && !itemId ? (
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">Research the topic first</div>
                <div className="text-xs text-zinc-500">Searches the web and writes only from facts with a source. The sources go on the caption.</div>
              </div>
              <Toggle checked={research} onChange={setResearch} label="Research the topic first" />
            </div>
          ) : null}
          <Field label="Start date" hint="Leave empty to start today">
            <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">Render right away</div>
              <div className="text-xs text-zinc-500">Make the videos now so they're ready to approve</div>
            </div>
            <Toggle checked={render} onChange={setRender} label="Render right away" />
          </div>
          {brand?.brain?.bestTimes?.length ? (
            <div className="rounded-xl bg-zinc-50 p-3 text-xs dark:bg-zinc-800/60">
              <div className="mb-1.5 flex items-center gap-1.5 font-semibold"><Clock className="size-3.5" />Best times</div>
              <div className="flex flex-wrap gap-1.5">{brand.brain.bestTimes.map((t) => <span key={t} className="rounded-md bg-white px-1.5 py-0.5 dark:bg-zinc-900">{t}</span>)}</div>
            </div>
          ) : null}
          <Button variant="primary" size="lg" className="w-full" disabled={total === 0} loading={loading} icon={<Wand2 className="size-4" />} onClick={go}>
            Plan {total} post{total === 1 ? "" : "s"}
          </Button>
        </Card>
      </div>

      {result && (
        <div className="mt-10">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Your week</h2>
            <div className="flex gap-2">
              <Link to="/calendar"><Button size="sm" icon={<CalendarDays className="size-4" />}>Calendar</Button></Link>
              <Link to="/approve"><Button size="sm" variant="primary">Go approve <ArrowRight className="size-4" /></Button></Link>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {result.map((p) => (
              <div key={p.id}>
                <PostPreview post={p} />
                <div className="mt-2 space-y-1">
                  <div className="line-clamp-2 text-sm font-medium">{p.title}</div>
                  <div className="text-xs text-zinc-500">{fmtDateTime(p.scheduledAt)}</div>
                  <StatusBadge status={p.status} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function PlanPage() {
  return <NeedBrand>{(id) => <PlanInner key={id} brandId={id} />}</NeedBrand>;
}
