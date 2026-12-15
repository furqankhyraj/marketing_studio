import { ChannelChips } from "../components/ChannelChips";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { LayoutGrid, Search, Wand2 } from "lucide-react";
import { api } from "../lib/api";
import { fmtDateTime, STATUS_META } from "../lib/format";
import type { Post, PostStatus, PostType } from "../lib/types";
import { useApi } from "../lib/useApi";
import { useListParams } from "../lib/useListParams";
import { Pagination } from "../components/Pagination";
import { NeedBrand, PostPreview } from "../components/media";
import { PostDrawer } from "../components/PostDrawer";
import { Button, EmptyState, FilterChip, Input, PageHeader, Segmented, Select, Skeleton, StatusBadge } from "../components/ui";

const STATUSES: PostStatus[] = ["ready", "rendering", "changes_requested", "approved", "posted", "draft", "failed"];

const SORTS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "title", label: "Title A–Z" },
];

function LibraryInner({ brandId }: { brandId: string }) {
  const lp = useListParams("library", 24);
  const status = lp.get("status", "all") as PostStatus | "all";
  const type = lp.get("type", "all") as PostType | "all";
  const sort = lp.get("sort", "newest");
  const search = lp.get("q");
  const [typed, setTyped] = useState(search);
  useEffect(() => {
    const t = setTimeout(() => typed !== search && lp.set("q", typed), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);
  const f = { brandId, status: status === "all" ? undefined : status, type: type === "all" ? undefined : type, q: search || undefined, sort, page: lp.page, pageSize: lp.pageSize };
  const q = useApi(() => api.postsPage(f), [JSON.stringify(f)], {
    poll: (d) => (d?.items.some((p) => ["rendering", "changes_requested", "publishing"].includes(p.status)) ? 3000 : false),
  });
  const [open, setOpen] = useState<Post | null>(null);
  const last = useRef<typeof q.data>(undefined);
  last.current = q.data ?? last.current; // keep the grid while the next page loads
  const data = last.current;
  const posts = data?.items ?? [];
  const counts = data?.counts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  const filtered = status !== "all" || type !== "all" || !!search;
  const replace = (p: Post) => q.setData((d) => d && { ...d, items: d.items.map((x) => (x.id === p.id ? p : x)) });

  return (
    <div>
      <PageHeader
        icon={<LayoutGrid className="size-5" />}
        title="Library"
        subtitle="Every reel, carousel, image post and story — open one to edit, re-render, approve or publish."
        actions={
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
              <Input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Search posts" placeholder="Search posts" className="w-full pl-9 sm:w-56" />
            </div>
            <Segmented
              value={type}
              onChange={(v) => lp.set("type", v)}
              options={[{ value: "all", label: "All" }, { value: "reel", label: "Reels" }, { value: "carousel", label: "Carousels" }, { value: "image", label: "Images" }, { value: "story", label: "Stories" }]}
            />
          </>
        }
      />
      <div className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        <FilterChip active={status === "all"} onClick={() => lp.set("status", undefined)} count={all}>All</FilterChip>
        {STATUSES.map((s) => (
          <FilterChip key={s} active={status === s} onClick={() => lp.set("status", s)} count={counts[s] ?? 0}>{STATUS_META[s].label}</FilterChip>
        ))}
        <div className="ms-auto shrink-0">
          <Select value={sort} onChange={(e) => lp.set("sort", e.target.value === "newest" ? undefined : e.target.value)} aria-label="Sort posts" className="!h-9 !w-auto text-sm">
            {SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </div>
      </div>

      {!data ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="aspect-[9/16] rounded-2xl" />)}</div>
      ) : posts.length === 0 && !filtered ? (
        <EmptyState icon={<LayoutGrid className="size-6" />} title="No posts yet" action={<Link to="/plan"><Button variant="primary" icon={<Wand2 className="size-4" />}>Plan my week</Button></Link>}>
          Plan your week and we'll write and render your first reels.
        </EmptyState>
      ) : posts.length === 0 ? (
        <div className="py-16 text-center text-sm text-zinc-500">
          No posts match these filters.{" "}
          <button className="font-medium text-violet-700 underline dark:text-violet-300" onClick={() => { setTyped(""); lp.set("status", undefined); lp.set("type", undefined); lp.set("q", undefined); }}>Clear filters</button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {posts.map((p) => (
            <button key={p.id} onClick={() => setOpen(p)} className="group text-left">
              <div className="transition group-hover:-translate-y-0.5 group-hover:shadow-xl">
                <PostPreview post={p} autoPlay={false} />
              </div>
              <div className="mt-2 space-y-1 px-0.5">
                <div className="line-clamp-2 text-sm font-medium">{p.title || "Untitled"}</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={p.status} />
                  <span className="text-xs capitalize text-zinc-500">{p.type}</span>
                </div>
                <ChannelChips post={p} />
                <div className="text-xs text-zinc-500">{p.status === "posted" ? `Posted ${fmtDateTime(p.postedAt ?? p.scheduledAt)}` : fmtDateTime(p.scheduledAt)}</div>
              </div>
            </button>
          ))}
        </div>
      )}
      {data && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={lp.setPage} onPageSize={lp.setPageSize} noun="posts" />}
      <PostDrawer post={open} onClose={() => setOpen(null)} onChanged={replace} onDeleted={() => void q.reload(true)} />
    </div>
  );
}

export default function LibraryPage() {
  return <NeedBrand>{(id) => <LibraryInner key={id} brandId={id} />}</NeedBrand>;
}
