// The brand's WhatsApp number: connection, the bot switch, and every chat with a reply box for the team.
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, Clock, Link2, MessageCircle, Send, Trash2, Unplug } from "lucide-react";
import { NeedBrand } from "../components/media";
import { SearchBox } from "../components/Paged";
import { Pagination } from "../components/Pagination";
import { SecretField, Section } from "../components/settings-ui";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Spinner, Textarea, Toggle } from "../components/ui";
import { request } from "../lib/api";
import { cx, relTime } from "../lib/format";
import { useListParams } from "../lib/useListParams";
import { useToast } from "../state/toast";

type Account = { saved: boolean; connected: boolean; phoneNumberId?: string; number?: string; bridgeUrl?: string; facts?: string; botOn?: boolean; followUp?: boolean; followText?: string; timezone?: string; lastError?: string; tokenSaved?: boolean; appSecretSaved?: boolean; geminiKeySaved?: boolean; claudeKeySaved?: boolean; historyAt?: string; oldChats?: number };
type ChatRow = { contact: string; name?: string; lastAt: string; lastSender: string; lastText: string; pausedUntil?: string };
type ChatPage = { items: ChatRow[]; total: number; page: number; pageSize: number };
type Media = { kind: string; name?: string; state: "show" | "download" | "loading" | "missing" };
type Message = { id: number; sender: "person" | "bot" | "team"; body: string; alert?: string | null; at: string; media?: Media };
type Chat = { contact: string; name?: string; hidden: boolean; pausedUntil?: string; canWrite: boolean; messages: Message[] };

const WHO: Record<string, string> = { person: "", bot: "Bot: ", team: "Team: " };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The date some days ago, as the date field wants it. */
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString("en-CA");

function Connection({ base, account, onChange }: { base: string; account: Account; onChange: (a: Account) => void }) {
  const { toast, fail } = useToast();
  const blank = { phoneNumberId: account.phoneNumberId ?? "", bridgeUrl: account.bridgeUrl ?? "", facts: account.facts ?? "", token: "", appSecret: "", geminiKey: "", claudeKey: "" };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState("");
  const [from, setFrom] = useState(day(30));
  const [open, setOpen] = useState(!account.connected);
  const act = async (key: string, run: () => Promise<Account>, ok: string) => {
    setBusy(key);
    try {
      onChange(await run());
      setF((x) => ({ ...x, token: "", appSecret: "", geminiKey: "", claudeKey: "" }));
      if (key === "connect") setOpen(false);
      toast("success", ok);
    } catch (e) {
      fail(e, key === "connect" ? "Couldn't connect" : undefined);
    } finally {
      setBusy("");
    }
  };
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Section icon={<Link2 className="size-5" />} title="Connection" desc={account.connected ? `${account.number ?? "Your number"} sends its messages here, so the bot can answer.` : "Nothing changes on the number until you connect it."}>
      {account.lastError && <p className="flex gap-2 text-sm text-red-600 dark:text-red-400"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{account.lastError}</p>}
      {open ? (
        <>
          <Field label="Phone number ID" hint="Meta app > WhatsApp > API setup"><Input value={f.phoneNumberId} inputMode="numeric" onChange={(e) => set("phoneNumberId")(e.target.value)} /></Field>
          <SecretField label="WhatsApp access token" isSet={!!account.tokenSaved} value={f.token} onChange={set("token")} />
          <SecretField label="Meta app secret" isSet={!!account.appSecretSaved} value={f.appSecret} onChange={set("appSecret")} />
          <SecretField label="Claude API key" isSet={!!account.claudeKeySaved} value={f.claudeKey} onChange={set("claudeKey")} hint="Lets Claude write the answers. Create the key in the Claude Console (platform.claude.com). Usage is billed to that account's API credit, not your Claude subscription." />
          <SecretField label="Google AI Studio key" isSet={!!account.geminiKeySaved} value={f.geminiKey} onChange={set("geminiKey")} hint="Writes out voice notes so the bot can answer them, and answers when there is no Claude key or Claude fails. Without it, voice notes go to the team. Use a key with billing on, so Google does not use the chats to improve its products." />
          <Field label="Website address for answers" hint="Only if your website already answers questions for Studio. Otherwise leave it empty and fill in the facts below."><Input value={f.bridgeUrl} onChange={(e) => set("bridgeUrl")(e.target.value)} placeholder="https://example.com/api/bridge" /></Field>
          {!f.bridgeUrl && <Field label="Facts the bot may use" hint="Prices, timings, address, policies, links. It never answers with a number or link that isn't here."><Textarea rows={8} value={f.facts} onChange={(e) => set("facts")(e.target.value)} /></Field>}
          <div className="flex flex-wrap gap-2">
            <Button loading={busy === "save"} disabled={!!busy} onClick={() => act("save", () => request<Account>("PUT", base, f), "Saved")}>Save</Button>
            {!account.connected && (
              <Button variant="primary" loading={busy === "connect"} disabled={!!busy} onClick={() => act("connect", async () => { onChange(await request<Account>("PUT", base, f)); return request<Account>("POST", `${base}/connect`); }, "Connected")}>Save and connect the number</Button>
            )}
            {account.connected && <Button variant="ghost" onClick={() => setOpen(false)}>Close</Button>}
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium">Bot answers</span>
          <Toggle checked={!!account.botOn} label="Bot answers" onChange={(on) => act("bot", () => request<Account>("POST", `${base}/bot`, { on }), on ? "The bot answers again" : "The bot is off. Messages are still saved.")} />
          <Button size="sm" onClick={() => setOpen(true)}>Change details</Button>
          <Button size="sm" loading={busy === "history"} disabled={!!busy || !from} onClick={() => confirm(`Bring in the chats since ${new Date(`${from}T00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long" })} from the WhatsApp Business app? This covers everyone who wrote to this number, but not groups. WhatsApp allows it once, within 24 hours of connecting the number.`) && act("history", () => request<Account>("POST", `${base}/history`, { from: new Date(`${from}T00:00`).toISOString() }), "Asked WhatsApp for the old chats. They can take a few minutes.")}>Bring in old chats</Button>
          <label className="flex items-center gap-2 text-sm">since <Input type="date" className="w-40" min={day(30)} max={day(0)} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <Button size="sm" variant="ghost" icon={<Unplug className="size-4" />} disabled={!!busy} onClick={() => confirm("Disconnect this number from Studio? New messages stop coming here, so this bot stops answering them. The chats already here stay.") && act("off", () => request<Account>("POST", `${base}/disconnect`), "Disconnected")}>Disconnect</Button>
          {account.historyAt && <p className="w-full text-sm text-zinc-500">Old chats asked for on {when(account.historyAt)}. {account.oldChats ? `${account.oldChats} ${account.oldChats === 1 ? "chat" : "chats"} here so far.` : "None have arrived yet."}</p>}
        </div>
      )}
    </Section>
  );
}

function FollowUp({ base, account, onChange }: { base: string; account: Account; onChange: (a: Account) => void }) {
  const { toast, fail } = useToast();
  const [text, setText] = useState(account.followText ?? "");
  const [busy, setBusy] = useState(false);
  const save = async (on: boolean) => {
    setBusy(true);
    try {
      onChange(await request<Account>("POST", `${base}/follow-up`, account.bridgeUrl ? { on } : { on, text }));
      toast("success", on ? "Follow-up is on" : "Follow-up is off");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section icon={<Clock className="size-5" />} title="Follow-up" desc={`Someone asks and then goes quiet? They get one message, usually the next day, between 10am and 9pm (${account.timezone ?? "Studio time"}), at most once a week. Not when the team has the chat.`}>
      {!account.bridgeUrl && <Field label="Message"><Textarea rows={3} dir="auto" value={text} onChange={(e) => setText(e.target.value)} placeholder="Do you still have a question? Write here any time." /></Field>}
      {account.bridgeUrl && <p className="text-sm text-zinc-500">Your website picks the message, and skips people who have paid or said no.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-medium">Send follow-ups</span>
        <Toggle checked={!!account.followUp} label="Send follow-ups" disabled={busy} onChange={save} />
        {!account.bridgeUrl && text !== (account.followText ?? "") && <Button size="sm" loading={busy} onClick={() => save(!!account.followUp)}>Save message</Button>}
      </div>
    </Section>
  );
}

const NAMES: Record<string, string> = { image: "Picture", sticker: "Sticker", audio: "Voice note", video: "Video", document: "File" };
/** A picture, voice note, video or file in a chat, with its caption underneath. */
function Attachment({ src, media, onReady }: { src: string; media: Media; onReady: () => void }) {
  const name = media.name ?? NAMES[media.kind] ?? "File";
  if (media.state === "loading") return <p className="text-sm italic">{name} is loading…</p>;
  if (media.state === "missing") return <p className="text-sm italic">{name}: open it in the WhatsApp Business app</p>;
  if (media.state === "show" && (media.kind === "image" || media.kind === "sticker"))
    return <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={`${name} from this chat`} onLoad={onReady} className="max-h-80 min-h-16 max-w-full rounded-xl object-contain" /></a>;
  if (media.state === "show" && media.kind === "audio") return <audio src={src} controls preload="metadata" aria-label={name} className="h-11 w-60 max-w-full" />;
  if (media.state === "show" && media.kind === "video") return <video src={src} controls playsInline preload="metadata" aria-label={name} className="max-h-80 max-w-full rounded-xl" />;
  return <a href={src} download={name} className="break-all underline">Download {media.name ?? "the file"}</a>;
}
/** Meta sends what was in an old file only when it is less than two weeks old. */
const OLD_FILE = "Picture, voice note or file: open it in the WhatsApp Business app";
/** "[image] my caption" is how a file is saved as text; next to the file itself only the caption is needed. */
const caption = (m: Message) => (m.media ? m.body.replace(/^\[\w+\]\s*/, "").replace(m.media.name ?? "\0", "").trim() : m.body === "[media]" ? OLD_FILE : m.body);

function ChatView({ base, contact, onBack, onGone }: { base: string; contact: string; onBack: () => void; onGone: () => void }) {
  const { toast, fail } = useToast();
  const [chat, setChat] = useState<Chat | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const url = `${base}/chats/${encodeURIComponent(contact)}`;
  const load = useCallback(() => request<Chat>("GET", url).then(setChat), [url]);
  useEffect(() => {
    load().catch((e) => fail(e, "Couldn't open this chat"));
    const t = setInterval(() => void load().catch(() => {}), 10_000);
    return () => clearInterval(t);
  }, [load]);
  const last = chat?.messages[chat.messages.length - 1]?.id;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [last]);
  const act = async (run: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await run();
      if (ok) toast("success", ok);
      await load();
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (!chat) return <Card className="flex justify-center p-10"><Spinner className="size-6" /></Card>;
  return (
    <Card className="flex h-[70dvh] min-h-96 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 p-3 dark:border-zinc-800">
        <Button size="sm" variant="ghost" className="lg:hidden" icon={<ArrowLeft className="size-4" />} onClick={onBack}>Chats</Button>
        <div className="min-w-44 flex-1">
          <div className="truncate font-medium">{chat.name ?? chat.contact}</div>
          <div className="text-xs text-zinc-500">{chat.hidden ? "Number hidden" : chat.contact} · {chat.pausedUntil ? `bot quiet until ${when(chat.pausedUntil)}` : "bot answers"}</div>
        </div>
        <Button size="sm" disabled={busy} onClick={() => act(() => request("POST", `${url}/pause`, { on: !chat.pausedUntil }))}>{chat.pausedUntil ? "Let the bot answer" : "Pause the bot for 7 days"}</Button>
        <Button size="sm" variant="ghost" aria-label="Delete this chat" icon={<Trash2 className="size-4" />} disabled={busy}
          onClick={() => confirm("Delete this chat from Studio? This can't be undone. The chat in WhatsApp isn't touched, and a copy on your website stays.") && request("DELETE", url).then(onGone, (e) => fail(e))} />
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {chat.messages.map((m) => (
          <div key={m.id} className={cx("flex flex-col", m.sender === "person" ? "items-start" : "items-end")}>
            <div dir="auto" className={cx("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm", m.sender === "person" ? "bg-zinc-100 dark:bg-zinc-800" : m.sender === "bot" ? "bg-violet-600 text-white" : "bg-emerald-700 text-white")}>
              {m.media && <Attachment src={`${base}/media/${m.id}`} media={m.media} onReady={() => m.id === last && end.current?.scrollIntoView({ block: "nearest" })} />}
              {caption(m) && <div className={m.media && "mt-2"}>{caption(m)}</div>}
            </div>
            <div className="mt-1 text-xs text-zinc-500">{m.sender === "person" ? "" : m.sender === "bot" ? "Bot · " : "Team · "}{when(m.at)}</div>
            {m.alert && <div className="mt-0.5 max-w-[85%] text-xs text-amber-700 dark:text-amber-300">{m.alert}</div>}
          </div>
        ))}
        <div ref={end} />
      </div>
      {/* room on the right for the assistant's floating button */}
      <form className="flex items-end gap-2 border-t border-zinc-200 p-3 pr-20 dark:border-zinc-800"
        onSubmit={async (e) => { e.preventDefault(); if (text.trim() && (await act(() => request("POST", `${url}/send`, { text })))) setText(""); }}>
        <Textarea rows={2} dir="auto" aria-label="Your reply" value={text} disabled={!chat.canWrite} onChange={(e) => setText(e.target.value)} placeholder={chat.canWrite ? "Write a reply. The bot then stays quiet here for 3 hours." : "WhatsApp allows replies only within 24 hours of their last message."} />
        <Button type="submit" variant="primary" icon={<Send className="size-4" />} loading={busy} disabled={!chat.canWrite || !text.trim()}>Send</Button>
      </form>
    </Card>
  );
}

function Inner({ brandId }: { brandId: string }) {
  const base = `/api/brands/${brandId}/whatsapp`;
  const { fail } = useToast();
  const list = useListParams("whatsapp");
  const [account, setAccount] = useState<Account | null>(null);
  const [chats, setChats] = useState<ChatPage | null>(null);
  const q = list.get("q");
  const contact = list.get("chat");
  useEffect(() => void request<Account>("GET", base).then(setAccount, (e) => fail(e, "Couldn't load WhatsApp")), [base]);
  const load = useCallback(() => request<ChatPage>("GET", `${base}/chats?${new URLSearchParams({ page: String(list.page), pageSize: String(list.pageSize), q })}`).then(setChats), [base, list.page, list.pageSize, q]);
  useEffect(() => {
    load().catch((e) => fail(e, "Couldn't load the chats"));
    const t = setInterval(() => void load().catch(() => {}), 15_000);
    return () => clearInterval(t);
  }, [load]);
  if (!account || !chats) return <div className="flex justify-center py-24"><Spinner className="size-7" /></div>;
  const open = (c?: string) => list.set("chat", c);
  return (
    <div className="space-y-6">
      <Connection base={base} account={account} onChange={setAccount} />
      {account.saved && <FollowUp base={base} account={account} onChange={setAccount} />}
      {!chats.total && !q ? (
        <EmptyState icon={<MessageCircle className="size-6" />} title="No chats yet">Messages to the connected number show up here.</EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
          <div className={cx("space-y-3", contact && "hidden lg:block")}>
            <SearchBox value={q} onChange={(v) => list.set("q", v)} label="Search name, number or words" />
            <Card className="divide-y divide-zinc-100 overflow-hidden dark:divide-zinc-800">
              {chats.items.map((c) => (
                <button key={c.contact} type="button" onClick={() => open(c.contact)} aria-current={c.contact === contact || undefined} className={cx("block w-full p-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60", c.contact === contact && "bg-violet-50 dark:bg-violet-950/40")}>
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.name ?? c.contact}</span>
                    {c.pausedUntil && <Badge tone="amber">Team</Badge>}
                    <span className="text-xs text-zinc-500">{relTime(c.lastAt)}</span>
                  </span>
                  <span dir="auto" className="mt-0.5 block truncate text-xs text-zinc-500">{WHO[c.lastSender]}{c.lastText}</span>
                </button>
              ))}
              {!chats.items.length && <p className="p-4 text-sm text-zinc-500">No chat matches this search.</p>}
            </Card>
            <Pagination page={chats.page} pageSize={chats.pageSize} total={chats.total} onPage={list.setPage} onPageSize={list.setPageSize} noun="chats" />
          </div>
          {contact ? (
            <ChatView key={contact} base={base} contact={contact} onBack={() => open()} onGone={() => { open(); void load(); }} />
          ) : (
            <Card className="hidden items-center justify-center p-10 text-sm text-zinc-500 lg:flex">Pick a chat to read it.</Card>
          )}
        </div>
      )}
    </div>
  );
}

export default function WhatsAppPage() {
  return (
    <>
      <PageHeader icon={<MessageCircle className="size-5" />} title="WhatsApp" subtitle="Chats on this brand's number. The bot answers, and the team can step in." />
      <NeedBrand>{(id) => <Inner key={id} brandId={id} />}</NeedBrand>
    </>
  );
}
