// The one approvals inbox: posts, LinkedIn drafts and pins from your own brands, and (for the owner) plans, emails,
// e-books and Studio changes. Each approval covers exactly the version on screen.
import { AudioCheck } from "./AudioCheck";
import { Paged } from "./Paged";
import { RejectDialog } from "./RejectDialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { Check, Trash2 } from "lucide-react";
import { Button, Card, EmptyState, FilterChip, Skeleton, Textarea } from "./ui";
import { request } from "../lib/api";
import { cx, fmtDateTime, mediaUrl } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { useBrands } from "../state/brand";
import type { ApprovalItem } from "../../../shared/company.ts";

const Text = ({ children, className }: { children: ReactNode; className?: string }) => <div dir="auto" className={cx("content-text whitespace-pre-wrap break-words text-sm", className)}>{children}</div>;
const Notice = ({ children }: { children: ReactNode }) => <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">{children}</div>;
/** Plans are Markdown: show headings, bullets and bold, and every other character as it is. */
function Doc({ children }: { children: string }) {
  const bold = (s: string) => s.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
  return (
    <div className="content-text mt-3 space-y-1.5 break-words text-sm">
      {children.split("\n").map((l, i) => {
        const h = l.match(/^#{1,6}\s+(.*)/);
        const li = l.match(/^\s*[-*]\s+(.*)/);
        if (h) return <div key={i} dir="auto" className="pt-2 text-base font-semibold">{h[1]}</div>;
        if (li) return <div key={i} dir="auto" className="flex gap-2"><span>•</span><span className="min-w-0">{bold(li[1])}</span></div>;
        return l.trim() ? <div key={i} dir="auto" className={/^\s/.test(l) ? "ps-4" : ""}>{bold(l)}</div> : null;
      })}
    </div>
  );
}

const YES: Record<ApprovalItem["kind"], string> = { publish: "Approve and schedule", plan: "Approve plan", spend: "Approve spending", message: "Approve and send", delete: "Approve deletion", deploy: "Make it live" };
/** People who wait for an answer come first. */
const GROUPS: [string, string][] = [["mail", "Email replies"], ["ebook", "E-books to deliver"], ["post", "Posts"], ["linkedin", "LinkedIn"], ["pin", "Pinterest"], ["plan", "Plans"], ["idea", "Changes to Studio"], ["outreach", "Outreach emails"], ["", "Other"]];
const groupOf = (i: ApprovalItem) => (GROUPS.some(([g]) => g === i.source) ? i.source : "");
const A_FEW = 3; // of each group, when all are shown
/** Items without a brand are the owner's company work: outreach, email replies, e-books, Studio changes. */
const COMPANY = "company";
const brandKey = (i: ApprovalItem) => i.brandId ?? COMPANY;
const PICKED_BRAND = "sms-approvals-brand"; // the brand last picked, so the page opens on it again
const stored = () => {
  try {
    return localStorage.getItem(PICKED_BRAND) ?? undefined;
  } catch {
    return undefined;
  }
};
export function ApprovalsInbox({ onChange, only }: { onChange?: () => void; only?: string }) {
  const [params, setParams] = useSearchParams();
  const [picked, setPicked] = useState<string>();
  const known = useBrands()?.brands ?? [];
  const { data, setData, error, reload } = useApi(() => request<ApprovalItem[]>("GET", "/api/approvals"), [], { poll: () => 15000 });
  const first = params.get("item");
  // one brand at a time (owner, 9 Dec 2026): ?brand=<id> (or "company"), remembered for next time
  const brand = only ? undefined : params.get("brand") ?? undefined;
  useEffect(() => {
    if (only || params.has("brand")) return;
    const last = stored();
    if (last && (last === COMPANY || known.some((b) => b.id === last))) setParams((p) => (p.set("brand", last), p), { replace: true });
  }, [only, params, setParams, known]);
  const pickBrand = (k?: string) => {
    setPicked(undefined);
    try {
      if (k) localStorage.setItem(PICKED_BRAND, k);
      else localStorage.removeItem(PICKED_BRAND);
    } catch {
      /* the choice just isn't remembered */
    }
    setParams((p) => (k ? p.set("brand", k) : p.delete("brand"), p), { replace: true });
  };
  const names = useRef(new Map<string, string>()); // a brand's name stays on its chip after its last item is decided
  for (const i of data ?? []) if (i.brandId && i.brandName) names.current.set(i.brandId, i.brandName);
  const nameOf = (k: string) => (k === COMPANY ? "Company work" : names.current.get(k) ?? known.find((b) => b.id === k)?.name ?? "This brand");
  const emptyTitle = (k: string) => (k === COMPANY ? "No company work is waiting for you" : `Nothing from ${names.current.get(k) ?? known.find((b) => b.id === k)?.name ?? "this brand"} is waiting for you`);
  const mine = (data ?? []).filter((i) => !only || i.source === only);
  const brands = [...new Set(mine.map(brandKey))].map((k) => ({ k, name: nameOf(k), n: mine.filter((i) => brandKey(i) === k).length })).sort((a, b) => Number(a.k === COMPANY) - Number(b.k === COMPANY) || a.name.localeCompare(b.name));
  if (brand && !brands.some((b) => b.k === brand)) brands.push({ k: brand, name: nameOf(brand), n: 0 }); // picked, with nothing waiting: still there to switch back from
  const items = mine.filter((i) => !brand || brandKey(i) === brand);
  const linked = mine.find((i) => `${i.source}:${i.id}` === first); // a link opens its item whichever brand is picked
  const groups = GROUPS.map(([id, label]) => ({ id, label, list: items.filter((i) => groupOf(i) === id) })).filter((g) => g.list.length);
  const one = groups.find((g) => g.id === picked) ?? (groups.length === 1 ? groups[0] : undefined); // its last item may just have been decided
  const card = (i: ApprovalItem) => <Approval key={`${i.source}:${i.id}`} i={i} done={(list) => { setData(list); onChange?.(); }} stale={() => void reload(true)} />;
  if (error && !data) return <p>{(error as Error).message}</p>;
  if (!data) return <Skeleton className="h-64" />;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {first && !data.some((i) => `${i.source}:${i.id}` === first) && <Notice>The item in that link isn't waiting any more. It was decided, or it changed.</Notice>}
      {!only && brands.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by brand">
          <FilterChip active={!brand} onClick={() => pickBrand(undefined)} count={mine.length}>All brands</FilterChip>
          {brands.map((b) => <FilterChip key={b.k} active={b.k === brand} onClick={() => pickBrand(b.k)} count={b.n}>{b.name}</FilterChip>)}
        </div>
      )}
      {!items.length && (brand ? (
        <EmptyState icon={<Check className="size-6" />} title={emptyTitle(brand)} action={<Button onClick={() => pickBrand(undefined)}>Show all brands</Button>} />
      ) : (
        <EmptyState icon={<Check className="size-6" />} title={only ? "No email needs a reply" : "Nothing needs your approval"} />
      ))}
      {linked && card(linked)}
      {groups.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <FilterChip active={!one} onClick={() => setPicked(undefined)} count={items.length}>All</FilterChip>
          {groups.map((g) => <FilterChip key={g.id} active={g === one} onClick={() => setPicked(g.id)} count={g.list.length}>{g.label}</FilterChip>)}
        </div>
      )}
      {(one ? [one] : groups).map((g) => {
        const list = g.list.filter((i) => i !== linked);
        return !!list.length && (
          <section key={g.id} className="space-y-4">
            {groups.length > 1 && <h2 className="pt-2 font-semibold">{g.label} <span className="font-normal text-zinc-500">{g.list.length}</span></h2>}
            {one ? <Paged items={list} noun="items">{(page) => page.map(card)}</Paged> : list.slice(0, A_FEW).map(card)}
            {!one && list.length > A_FEW && <Button onClick={() => { setPicked(g.id); window.scrollTo({ top: 0 }); }}>Show all {g.list.length}</Button>}
          </section>
        );
      })}
    </div>
  );
}
function Approval({ i, done, stale }: { i: ApprovalItem; done: (l: ApprovalItem[]) => void; stale: () => void }) {
  const { toast, fail } = useToast();
  const [note, setNote] = useState<string>();
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const saveDraft = async () => {
    setBusy("draft");
    try {
      done(await request("PATCH", `/api/company/mail/${i.id}`, { draft }));
      setDraft(undefined);
    } catch (e) {
      fail(e, "Couldn't save the reply");
    }
    setBusy("");
  };
  const send = async (what: "approve" | "reject", body: object, ok: string) => {
    setBusy(what);
    try {
      done(await request("POST", `/api/approvals/${i.source}/${i.id}/${what}`, body));
      toast("success", ok);
    } catch (e) {
      fail(e, what === "approve" ? "Not approved" : "That didn't work");
      stale();
    }
    setBusy("");
  };
  return (
    <Card className="overflow-hidden">
      {i.imageUrls.map((u) => (/\.(mp4|mov)(\?|$)/i.test(u) ? <video key={u} src={mediaUrl(u)} controls playsInline className="max-h-[32rem] w-full bg-black" /> : <img key={u} src={mediaUrl(u)} alt="" className="max-h-[32rem] w-full bg-zinc-100 object-contain dark:bg-zinc-950" />))}
      <div className="p-5">
        <div className="text-sm text-zinc-500">{[i.brandName, i.when && fmtDateTime(i.when)].filter(Boolean).join(" · ")}</div>
        <h2 dir="auto" className="content-text mt-1 text-lg font-semibold">{i.title}</h2>
        {i.about && <Text className="mt-3 max-h-72 overflow-y-auto border-s-2 border-zinc-300 ps-3 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">{i.about}</Text>}
        {i.about && <div className="mt-5 text-sm font-semibold">Your reply</div>}
        {i.kind === "plan" ? <Doc>{i.text}</Doc> : draft === undefined ? <Text className="mt-3">{i.text}</Text> : <Textarea autoFocus dir="auto" className="content-text mt-3 min-h-48" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Your reply, without the signature" />}
        {i.goesTo && <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">Goes to: {i.goesTo}</p>}
        {i.why && <p dir="auto" className={i.why.ok ? "mt-1 text-sm text-zinc-600 dark:text-zinc-400" : "mt-1 text-sm text-amber-800 dark:text-amber-300"}>{i.why.text}</p>}
        {i.warning && <p className="mt-3 text-sm text-amber-800 dark:text-amber-300">{i.warning}</p>}
        {i.audio && <AudioCheck review={i.audio} className="mt-3" />}
        {note !== undefined && <Textarea autoFocus className="mt-4" placeholder="What should change?" value={note} onChange={(e) => setNote(e.target.value)} aria-label="What should change?" />}
        <div className="mt-4 flex flex-wrap gap-2">
          {draft !== undefined ? (
            <>
              <Button variant="primary" size="lg" loading={busy === "draft"} disabled={!draft.trim()} onClick={saveDraft}>Save changes</Button>
              <Button size="lg" variant="ghost" onClick={() => setDraft(undefined)}>Cancel</Button>
            </>
          ) : note === undefined ? (
            <>
              <Button variant="success" size="lg" className="basis-full sm:flex-1 sm:basis-auto" loading={busy === "approve"} disabled={!!busy} onClick={() => send("approve", { contentHash: i.contentHash }, i.source === "idea" ? "Your decision is saved. Nothing was deployed" : "Approved")}>{i.source === "linkedin" ? "Approve and schedule" : YES[i.kind]}</Button>
              {i.draft !== undefined && <Button size="lg" disabled={!!busy} onClick={() => setDraft(i.draft)}>Edit</Button>}
              {i.fileUrl && <a href={i.fileUrl} target="_blank" rel="noreferrer"><Button size="lg">Open the PDF</Button></a>}
              {(i.source === "outreach" || i.source === "ebook") && <Link to={i.detailUrl}><Button size="lg">Open and edit</Button></Link>}
              {(i.source === "linkedin" || i.source === "pin") && <Link to={i.detailUrl}><Button size="lg">{i.source === "linkedin" ? "Pick a time on the LinkedIn page" : "Open on the Pinterest page"}</Button></Link>}
              {i.canSendBack && <Button size="lg" disabled={!!busy} onClick={() => setNote("")}>Ask for changes</Button>}
              {i.source === "post" && <Button size="lg" variant="ghost" disabled={!!busy} onClick={() => setRejecting(true)}><Trash2 className="size-4" />Reject &amp; delete</Button>}
              {i.kind !== "plan" && i.source !== "idea" && i.source !== "post" && <Button size="lg" variant="ghost" loading={busy === "reject"} disabled={!!busy} onClick={() => send("reject", {}, i.source === "linkedin" || i.source === "pin" ? "Skipped. It won't be posted." : i.kind === "publish" ? "Won't be published. It's kept as a draft" : i.draft !== undefined ? "Skipped. No reply is sent" : "Declined")}>{i.source === "linkedin" || i.source === "pin" ? "Skip" : i.kind === "publish" ? "Don't publish" : i.draft !== undefined ? "Skip" : "Decline"}</Button>}
            </>
          ) : (
            <>
              <Button variant="primary" size="lg" loading={busy === "reject"} disabled={!note.trim()} onClick={() => send("reject", { note }, i.source === "idea" ? "Sent back to the developer" : "Sent back to the team")}>Send back</Button>
              <Button size="lg" variant="ghost" onClick={() => setNote(undefined)}>Cancel</Button>
            </>
          )}
        </div>
      </div>
      {i.source === "post" && (
        <RejectDialog
          post={rejecting ? { id: i.id, title: i.title } : null}
          onClose={() => setRejecting(false)}
          onDone={() => {
            setRejecting(false);
            toast("success", "Rejected and deleted", "Its files are gone. Your reasons are saved for this brand.");
            stale();
          }}
        />
      )}
    </Card>
  );
}

