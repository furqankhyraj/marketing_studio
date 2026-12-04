// The owner's ideas for Studio itself. A developer job builds them one at a time; nothing goes live from here.
import { useState } from "react";
import { Link } from "react-router";
import { ArrowDown, ArrowUp, Lightbulb } from "lucide-react";
import { Badge, Button, Card, EmptyState, SectionTitle, Skeleton, Textarea } from "../components/ui";
import { request } from "../lib/api";
import { relTime } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import type { Idea, IdeaStatus } from "../../../shared/company.ts";

const API = "/api/company/ideas";
const SECTIONS: [IdeaStatus, string][] = [["review", "Ready to review"], ["building", "Being built"], ["new", "New"], ["cant", "Can't be done"], ["live", "Live"]];

export function Ideas({ onChange }: { onChange: () => void }) {
  const { toast, fail } = useToast();
  const { data: list, setData, error, reload } = useApi(() => request<Idea[]>("GET", API), [], { poll: () => 15000 });
  const [text, setText] = useState("");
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
      {!list.length && <EmptyState icon={<Lightbulb className="size-6" />} title="No ideas yet">Ideas are built one at a time, from the top. You decide what goes live.</EmptyState>}
      {SECTIONS.map(([status, label]) => {
        const group = list.filter((i) => i.status === status);
        return !!group.length && (
          <section key={status}>
            <SectionTitle right={<span className="text-sm text-zinc-500">{group.length}</span>}>{label}</SectionTitle>
            <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {group.map((i, n) => <Row key={i.id} i={i} busy={busy} act={act} up={status === "new" && n > 0 ? () => move(i.id, -1) : undefined} down={status === "new" && n < group.length - 1 ? () => move(i.id, 1) : undefined} />)}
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
      {i.own && <Badge>Found by the developer</Badge>}
      {i.result && <div dir="auto" className="content-text whitespace-pre-wrap break-words">{i.result}</div>}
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
        {i.status === "review" && !i.approved && <Link to={`/company/approvals?item=idea:${i.id}`}><Button variant="primary">Review</Button></Link>}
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
