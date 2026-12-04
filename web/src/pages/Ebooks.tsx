// E-books for business coaches: Studio writes one, the owner checks, edits and downloads it.
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ArrowDown, ArrowLeft, ArrowUp, BookOpen, Check, Download, ExternalLink, Plus } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input, SectionTitle, Select, Skeleton, Spinner, Textarea } from "../components/ui";
import { request } from "../lib/api";
import { relTime } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import type { Ebook, EbookPage } from "../../../shared/company.ts";

const API = "/api/company/ebooks";
const ARTS = ["notepad", "team", "checklist", "keys", "calendar", "chart", "chat", "money", "idea", "clock", "email", "suitcase"];
const LOOKS: [EbookPage["look"], string][] = [["chapter", "New part, with a picture"], ["light", "Light page"], ["dark", "Dark page"], ["card", "Template to copy"]];
const pdf = (b: Ebook, more = "") => `${API}/${b.id}/pdf${more}`;
type Act = (what: string, method: "POST" | "PATCH" | "DELETE", path: string, body?: object, ok?: string) => Promise<boolean>;
type Coach = Ebook["coach"];
type Colors = Ebook["colors"];
const Note = ({ children }: { children: ReactNode }) => <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">{children}</div>;

export function Ebooks() {
  const { toast, fail } = useToast();
  const { data: list, setData, error, reload } = useApi(() => request<Ebook[]>("GET", API), [], { poll: () => 10000 });
  const [params] = useSearchParams();
  const [view, setView] = useState(params.get("book") ?? "");
  const [busy, setBusy] = useState("");
  const act: Act = async (what, method, path, body, ok) => {
    setBusy(what);
    let done = false;
    try {
      setData(await request<Ebook[]>(method, `${API}${path}`, body));
      if (ok) toast("success", ok);
      done = true;
    } catch (e) {
      fail(e, "That didn't work");
      await reload(true);
    }
    setBusy("");
    return done;
  };
  if (!list) return error ? <p>{(error as Error).message}</p> : <Skeleton className="h-64" />;
  const book = list.find((b) => b.id === view);
  if (view === "new") return <New busy={!!busy} act={act} back={() => setView("")} />;
  if (book?.status === "ready") return <Book key={book.id} b={book} busy={busy} act={act} back={() => setView("")} />;
  const add = <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setView("new")}>New e-book</Button>;
  if (!list.length) return <EmptyState icon={<BookOpen className="size-6" />} title="No e-books yet" action={add}>Give Studio a coach's website and a topic. It writes a phone-size book you can edit and download.</EmptyState>;
  return (
    <div className="mx-auto max-w-2xl">
      <SectionTitle right={add}>E-books</SectionTitle>
      <Card className="divide-y divide-zinc-200 dark:divide-zinc-800">
        {list.map((b) => (
          <div key={b.id} className="flex items-start justify-between gap-4 p-4 text-sm">
            <div className="min-w-0">
              <div className="font-medium">{b.title || b.topic.slice(0, 80)}</div>
              <div className="mt-0.5 break-words text-zinc-500">{b.coach.business || b.coach.name || (b.sample && "Sample for coaches") || b.website.replace(/^https?:\/\//, "")} · {relTime(b.at)}</div>
              {b.status === "writing" && <div className="mt-2 flex items-center gap-2"><Spinner className="size-4" />{b.step}. This takes a while.</div>}
              {b.status === "failed" && <div className="mt-2 space-y-2"><p className="text-rose-600 dark:text-rose-400">{b.error}</p><Button disabled={!!busy} onClick={() => act("retry", "POST", `/${b.id}/retry`)}>Try again</Button></div>}
              {b.status === "ready" && !!b.check.length && <Badge tone="amber" className="mt-2">{b.check.length} to check</Badge>}
              {b.order?.sentAt && <div className="mt-1 text-zinc-500">Sent {relTime(b.order.sentAt)}</div>}
            </div>
            <div className="flex shrink-0 gap-2">{b.status === "ready" ? <Button onClick={() => setView(b.id)}>Open</Button> : <Delete busy={!!busy} go={() => act("delete", "DELETE", `/${b.id}`, undefined, "Deleted")} />}</div>
          </div>
        ))}
      </Card>
    </div>
  );
}

function Delete({ busy, go }: { busy: boolean; go: () => unknown }) {
  const [sure, setSure] = useState(false);
  return sure ? <><Button variant="danger" disabled={busy} onClick={go}>Delete for good</Button><Button variant="ghost" onClick={() => setSure(false)}>Keep</Button></> : <Button variant="ghost" disabled={busy} onClick={() => setSure(true)}>Delete</Button>;
}

function Colours({ c, set }: { c: Colors; set: (c: Colors) => void }) {
  const one = (k: keyof Colors, label: string) => (
    <Field label={label}>
      <div className="flex gap-2">
        <input type="color" className="h-10 w-12 shrink-0 cursor-pointer rounded-xl border border-zinc-200 bg-transparent p-1 dark:border-zinc-700" value={/^#[0-9a-f]{6}$/i.test(c[k]) ? c[k] : "#ffffff"} onChange={(e) => set({ ...c, [k]: e.target.value })} aria-label={`${label}: pick`} />
        <Input value={c[k]} placeholder="#123456" onChange={(e) => set({ ...c, [k]: e.target.value.trim() })} aria-label={label} />
      </div>
    </Field>
  );
  return <div className="grid gap-4 sm:grid-cols-2">{one("main", "Main colour")}{one("accent", "Second colour")}</div>;
}
function CoachFields({ c, set }: { c: Coach; set: (c: Coach) => void }) {
  const { fail } = useToast();
  const input = (k: "name" | "business" | "place" | "link", label: string, hint?: string) => <Field label={label} hint={hint}><Input value={c[k]} onChange={(e) => set({ ...c, [k]: e.target.value })} aria-label={label} /></Field>;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">{input("name", "Coach's name")}{input("business", "Business name")}{input("place", "Town or city")}{input("link", "Booking link or email")}</div>
      <Field label="About the coach" hint="One or two lines. Empty fields are shown as labelled placeholders"><Textarea value={c.about} maxLength={400} onChange={(e) => set({ ...c, about: e.target.value })} aria-label="About the coach" /></Field>
      <div className="flex flex-wrap items-center gap-3">
        {c.photo && <img src={c.photo} alt="The coach" className="size-14 rounded-full object-cover" />}
        <label className="inline-flex h-10 cursor-pointer items-center rounded-xl border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800">
          {c.photo ? "Change photo" : "Add photo"}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            if (f.size > 6_000_000) return fail(new Error("Use a photo under 6 MB"), "That photo is too large");
            const r = new FileReader();
            r.onload = () => set({ ...c, photo: String(r.result) });
            r.readAsDataURL(f);
          }} />
        </label>
        {c.photo && <Button variant="ghost" onClick={() => set({ ...c, photo: undefined })}>Remove photo</Button>}
      </div>
    </div>
  );
}

function New({ busy, act, back }: { busy: boolean; act: Act; back: () => void }) {
  const [website, setWebsite] = useState("");
  const [topic, setTopic] = useState("");
  const [colors, setColors] = useState<Colors>({ main: "", accent: "" });
  const [coach, setCoach] = useState<Coach>({ name: "", business: "", place: "", about: "", link: "" });
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={back}>E-books</Button>
      <h2 className="text-xl font-semibold">New e-book</h2>
      <Field label="Coach's website"><Input type="url" placeholder="example.com" value={website} onChange={(e) => setWebsite(e.target.value)} aria-label="Coach's website" /></Field>
      <Field label="What is the book about?"><Textarea className="min-h-24" placeholder="Who it's for, and what they can do after reading it" value={topic} maxLength={1000} onChange={(e) => setTopic(e.target.value)} aria-label="What is the book about?" /></Field>
      <Colours c={colors} set={setColors} />
      <CoachFields c={coach} set={setCoach} />
      <Button variant="primary" size="lg" className="w-full sm:w-auto" loading={busy} disabled={!website.trim() || !topic.trim() || !colors.main || !colors.accent} onClick={async () => { if (await act("add", "POST", "", { website, topic, colors, coach }, "Writing has started")) back(); }}>Write the e-book</Button>
    </div>
  );
}

function Book({ b, busy, act, back }: { b: Ebook; busy: string; act: Act; back: () => void }) {
  const [edit, setEdit] = useState<Partial<Ebook>>({});
  const [shown, setShown] = useState(0); // a saved change draws the preview again
  const v = { ...b, ...edit };
  const set = (x: Partial<Ebook>) => setEdit({ ...edit, ...x });
  const changed = !!Object.keys(edit).length;
  const save = async (body: object, ok: string) => {
    const done = await act("save", "PATCH", `/${b.id}`, body, ok);
    if (done) setShown(shown + 1);
    return done;
  };
  const page = (i: number, x: Partial<EbookPage>) => set({ pages: v.pages.map((p, k) => (k === i ? { ...p, ...x } : p)) });
  const move = (i: number, by: number) => {
    const pages = [...v.pages];
    pages.splice(i + by, 0, ...pages.splice(i, 1));
    set({ pages });
  };
  const source = (i: number, x: object) => set({ sources: v.sources.map((s, k) => (k === i ? { ...s, ...x } : s)) });
  const fold = "rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2"><Button variant="ghost" icon={<ArrowLeft className="size-4" />} disabled={changed} onClick={back} aria-label="Back to e-books" /><h2 className="text-xl font-semibold">{b.title}</h2></div>
        <div className="flex flex-wrap gap-2">
          <a href={pdf(b)} target="_blank" rel="noreferrer"><Button icon={<ExternalLink className="size-4" />}>Open PDF</Button></a>
          <a href={pdf(b, "?download=1")}><Button variant="primary" icon={<Download className="size-4" />}>Download</Button></a>
        </div>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <iframe key={shown} src={pdf(b, `?v=${shown}#toolbar=0&navpanes=0&view=FitH`)} title="Preview" className="sticky top-20 hidden h-[calc(100vh-6rem)] w-full rounded-2xl border border-zinc-200 bg-zinc-100 lg:block dark:border-zinc-800 dark:bg-zinc-800" />
        <div className="min-w-0 space-y-5 pb-20">
          {!!b.check.length && (
            <section className="space-y-2">
              <SectionTitle>Check before you use this</SectionTitle>
              {b.check.map((c) => <Note key={c}><div className="flex items-start justify-between gap-3"><span className="min-w-0 break-words">{c}</span><Button size="sm" icon={<Check className="size-4" />} disabled={!!busy || changed} onClick={() => save({ check: b.check.filter((x) => x !== c) }, "Checked")}>Checked</Button></div></Note>)}
            </section>
          )}
          <section className="space-y-4">
            <Field label="Title"><Input value={v.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} aria-label="Title" /></Field>
            <Field label="Line under the title"><Input value={v.subtitle} maxLength={150} onChange={(e) => set({ subtitle: e.target.value })} aria-label="Line under the title" /></Field>
            <Colours c={v.colors} set={(colors) => set({ colors })} />
          </section>
          <section className="space-y-2">
            <SectionTitle>Pages</SectionTitle>
            {v.pages.map((p, i) => (
              <details key={i} className={fold}>
                <summary className="cursor-pointer text-sm font-medium"><span className="mr-2 text-zinc-500">{i + 3}</span>{p.title || "New page"}</summary>
                <div className="mt-4 space-y-4">
                  <Field label="Heading"><Input value={p.title} maxLength={120} onChange={(e) => page(i, { title: e.target.value })} aria-label={`Heading of page ${i + 3}`} /></Field>
                  <Field label="Text" hint="Start a line with - for a list, 1. for steps, [ ] for a box to tick, ### for a small heading or > for a coloured box. **Bold**, [1] for a source, ___ for a line to write on"><Textarea className="min-h-56" value={p.text} maxLength={4000} onChange={(e) => page(i, { text: e.target.value })} aria-label={`Text of page ${i + 3}`} /></Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Style"><Select value={p.look} onChange={(e) => page(i, { look: e.target.value as EbookPage["look"] })} aria-label="Style">{LOOKS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
                    {p.look === "chapter" && <Field label="Picture"><Select value={p.art} onChange={(e) => page(i, { art: e.target.value })} aria-label="Picture">{ARTS.map((a) => <option key={a} value={a}>{a[0].toUpperCase() + a.slice(1)}</option>)}</Select></Field>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button icon={<ArrowUp className="size-4" />} disabled={!i} onClick={() => move(i, -1)} aria-label="Move up" />
                    <Button icon={<ArrowDown className="size-4" />} disabled={i === v.pages.length - 1} onClick={() => move(i, 1)} aria-label="Move down" />
                    <Button onClick={() => set({ pages: [...v.pages.slice(0, i + 1), { title: "New page", look: "light", art: "notepad", text: "" }, ...v.pages.slice(i + 1)] })}>Add a page after this</Button>
                    <Button variant="ghost" disabled={v.pages.length < 2} onClick={() => set({ pages: v.pages.filter((_, k) => k !== i) })}>Remove page</Button>
                  </div>
                </div>
              </details>
            ))}
          </section>
          <section className="space-y-2">
            <SectionTitle>Sources</SectionTitle>
            {v.sources.map((s, i) => (
              <details key={i} className={fold}>
                <summary className="cursor-pointer text-sm font-medium"><span className="mr-2 text-zinc-500">[{i + 1}]</span>{s.title || "New source"}</summary>
                <div className="mt-4 space-y-4">
                  <Field label="Name"><Input value={s.title} maxLength={150} onChange={(e) => source(i, { title: e.target.value })} aria-label={`Name of source ${i + 1}`} /></Field>
                  <Field label="Link" right={/^https:\/\//.test(s.url) && <a href={s.url} target="_blank" rel="noreferrer" className="text-sm underline">Open</a>}><Input type="url" value={s.url} onChange={(e) => source(i, { url: e.target.value })} aria-label={`Link of source ${i + 1}`} /></Field>
                  <Field label="What the page says" hint="Copied word for word. Studio checks that it's really there"><Textarea value={s.quote} maxLength={600} onChange={(e) => source(i, { quote: e.target.value })} aria-label={`Quote of source ${i + 1}`} /></Field>
                </div>
              </details>
            ))}
            {v.sources.length < 10 && <Button icon={<Plus className="size-4" />} onClick={() => set({ sources: [...v.sources, { title: "", url: "", quote: "" }] })}>Add source</Button>}
          </section>
          <section className="space-y-4">
            <SectionTitle>Last page</SectionTitle>
            <Field label="Heading"><Input value={v.ending} maxLength={80} onChange={(e) => set({ ending: e.target.value })} aria-label="Heading of the last page" /></Field>
            <CoachFields c={v.coach} set={(coach) => set({ coach })} />
          </section>
          {!changed && <Delete busy={!!busy} go={async () => { if (await act("delete", "DELETE", `/${b.id}`, undefined, "Deleted")) back(); }} />}
          {changed && (
            <div className="sticky bottom-24 z-10 flex lg:bottom-3 gap-2 rounded-2xl border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
              <Button variant="primary" loading={busy === "save"} onClick={async () => { if (await save(edit, "Saved")) setEdit({}); }}>Save changes</Button>
              <Button variant="ghost" disabled={!!busy} onClick={() => setEdit({})}>Discard</Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
