// The owner's ideas for Studio itself. A developer job builds them one at a time; nothing goes live from here.
import { useState } from "react";
import { Paged, SearchBox, matches } from "../components/Paged";
import { Link } from "react-router";
import { ArrowDown, ArrowUp, Lightbulb } from "lucide-react";
import { Badge, Button, Card, EmptyState, SectionTitle, Skeleton, Textarea } from "../components/ui";
import { request } from "../lib/api";
import { cx, fmtDate, relTime } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import type { Idea, IdeaStatus } from "../../../shared/company.ts";

const API = "/api/company/ideas";
const SECTIONS: [IdeaStatus, string][] = [["review", "Ready to review"], ["building", "Being built"], ["new", "New"], ["cant", "Can't be done"], ["live", "Live"]];
const STEPS = ["Waiting", "Being built and tested", "Needs your OK", "Live"];
const step = (i: Idea) => (i.status === "new" ? 0 : i.status === "building" ? 1 : i.status === "review" ? (i.approved ? 3 : 2) : 4);

/** Where an idea is, as four steps. A step is done once the idea is past it. */
function Steps({ i }: { i: Idea }) {
  if (i.status === "cant") return null;
  const at = step(i);
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label="Where this idea is">
      {STEPS.map((s, n) => (
        <li key={s} className={cx("flex items-center gap-1.5", n < at ? "text-emerald-700 dark:text-emerald-400" : n === at ? "font-medium text-zinc-900 dark:text-zinc-100" : "text-zinc-400")} aria-current={n === at ? "step" : undefined}>
          {n > 0 && <span className="h-px w-3 bg-zinc-300 dark:bg-zinc-600" aria-hidden />}
          <span className={cx("size-2 rounded-full", n < at ? "bg-emerald-600" : n === at ? "bg-amber-500" : "bg-zinc-300 dark:bg-zinc-600")} aria-hidden />
          {n === 3 && i.status === "live" && i.liveAt ? `Live since ${fmtDate(i.liveAt)}` : s}
        </li>
      ))}
    </ol>
  );
}

export function Ideas({ onChange }: { onChange: () => void }) {
  const { toast, fail } = useToast();
  const { data: list, setData, error, reload } = useApi(() => request<Idea[]>("GET", API), [], { poll: () => 15000 });
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const act = async (method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: object, ok?: string) => {
    setBusy(true);
    let done = false;
    try {
      setData(await request<Idea[]>(method, `${API}${path}`, body));
      if (ok) toast("success", ok);
      done = true;
      onChange();
    } catch (e) {
      fail(e, "That didn't work");
      await reload(true);
    }
    setBusy(false);
    return done;
  };
  if (!list) return error ? <p>{(error as Error).message}</p> : <Skeleton className="h-64" />;
  const move = (id: string, by: number) => {
    const ids = list.filter((i) => i.status === "new").map((i) => i.id);
    const at = ids.indexOf(id);
    [ids[at], ids[at + by]] = [ids[at + by], ids[at]];
    void act("PUT", "/order", { ids });
  };
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <Textarea dir="auto" className="content-text min-h-24" placeholder="What should Studio do better?" value={text} onChange={(e) => setText(e.target.value)} aria-label="Your idea" />
        <Button variant="primary" size="lg" className="mt-2 w-full sm:w-auto" disabled={busy || !text.trim()} onClick={async () => { if (await act("POST", "", { text }, "Idea added")) setText(""); }}>Add idea</Button>
      </div>
      {list.length > 5 && <SearchBox value={q} onChange={setQ} label="Search ideas" />}
      {!list.length && <EmptyState icon={<Lightbulb className="size-6" />} title="No ideas yet">Ideas are built one at a time, from the top. You decide what goes live.</EmptyState>}
      {SECTIONS.map(([status, label]) => {
        const group = list.filter((i) => i.status === status && matches(q, i.text, i.result));
        return !!group.length && (
          <section key={status}>
            <SectionTitle right={<span className="text-sm text-zinc-500">{group.length}</span>}>{label}</SectionTitle>
            <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {/* the "new" list stays whole so it can be reordered */}
              {status === "new" || q ? group.map((i, n) => <Row key={i.id} i={i} busy={busy} act={act} up={status === "new" && !q && n > 0 ? () => move(i.id, -1) : undefined} down={status === "new" && !q && n < group.length - 1 ? () => move(i.id, 1) : undefined} />)
                : <Paged items={group} noun="ideas">{(page) => page.map((i) => <Row key={i.id} i={i} busy={busy} act={act} />)}</Paged>}
            </Card>
          </section>
        );
      })}
    </div>
  );
}

function Row({ i, busy, act, up, down }: { i: Idea; busy: boolean; act: (m: "PATCH" | "DELETE", path: string, body?: object, ok?: string) => Promise<boolean>; up?: () => void; down?: () => void }) {
  const [edit, setEdit] = useState<string>();
  const [answer, setAnswer] = useState("");
  const [sure, setSure] = useState(false);
  const open = i.status === "new" || i.status === "cant";
  if (edit !== undefined)
    return (
      <div className="p-4">
        <Textarea autoFocus dir="auto" className="content-text min-h-24" value={edit} onChange={(e) => setEdit(e.target.value)} aria-label="Edit the idea" />
        <div className="mt-2 flex gap-2">
          <Button variant="primary" disabled={busy || !edit.trim()} onClick={async () => { if (await act("PATCH", `/${i.id}`, { text: edit }, "Saved")) setEdit(undefined); }}>Save</Button>
          <Button variant="ghost" onClick={() => setEdit(undefined)}>Cancel</Button>
        </div>
      </div>
    );
  return (
    <div className="space-y-2 p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div dir="auto" className="content-text min-w-0 whitespace-pre-wrap break-words font-medium">{i.text}</div>
        {(up || down) && (
          <div className="flex shrink-0 gap-1">
            <Button variant="ghost" icon={<ArrowUp className="size-4" />} disabled={busy || !up} onClick={up} aria-label="Move up" />
            <Button variant="ghost" icon={<ArrowDown className="size-4" />} disabled={busy || !down} onClick={down} aria-label="Move down" />
          </div>
        )}
      </div>
      <Steps i={i} />
      {i.own && <Badge>Found by the developer</Badge>}
      {i.result && <div dir="auto" className="content-text whitespace-pre-wrap break-words">{i.result}</div>}
      {(i.status === "review" || i.status === "live") && (i.check || i.link) && (
        <div className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-900">
          <span className="font-medium">{i.status === "live" ? "To see it: " : "Once it's live, you can check it: "}</span>
          {i.check && <span dir="auto" className="content-text whitespace-pre-wrap break-words">{i.check} </span>}
          {i.link && <Link to={i.link} className="font-medium text-sky-700 underline dark:text-sky-400">Open it</Link>}
        </div>
      )}
      {i.notes?.map((n, k) => <div key={k} dir="auto" className="content-text whitespace-pre-wrap break-words text-zinc-500">{n}</div>)}
      {i.branch && <div className="break-all text-zinc-500">{i.branch}{i.commit && ` · ${i.commit.slice(0, 7)}`} · {relTime(i.updatedAt)}</div>}
      {i.question && (
        <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
          <div dir="auto" className="content-text whitespace-pre-wrap font-medium">{i.question}</div>
          <Textarea dir="auto" value={answer} onChange={(e) => setAnswer(e.target.value)} aria-label="Your answer" />
          <Button variant="primary" disabled={busy || !answer.trim()} onClick={() => act("PATCH", `/${i.id}`, { answer }, "Answer saved")}>Answer</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {i.status === "review" && !i.approved && <Link to={`/approvals?item=idea:${i.id}`}><Button variant="primary">Review</Button></Link>}
        {i.status === "review" && i.approved && <><span>You said yes to this version. It isn't live yet.</span><Button disabled={busy} onClick={() => act("PATCH", `/${i.id}`, { live: true }, "Marked as live")}>It's live now</Button></>}
        {open && <Button disabled={busy} onClick={() => setEdit(i.text)}>Edit</Button>}
        {sure ? (
          <><Button variant="danger" disabled={busy} onClick={() => act("DELETE", `/${i.id}`, undefined, "Deleted")}>Delete for good</Button><Button variant="ghost" onClick={() => setSure(false)}>Keep</Button></>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => setSure(true)}>Delete</Button>
        )}
      </div>
    </div>
  );
}
