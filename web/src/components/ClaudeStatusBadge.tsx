// Header badge: whether Studio's Claude works right now, and when a usage limit resets (Pakistan time). Only what
// Claude reported is shown; a reset time Claude didn't give reads "unknown". The owner can run one tiny real call.
import { useEffect, useRef, useState } from "react";
import { request } from "../lib/api";
import { isOwner, useMe } from "../state/me";
import { cx } from "../lib/format";

interface ClaudeStatus {
  state: "ok" | "limited" | "error" | "unknown";
  mode?: "subscription" | "api";
  checkedAt?: string;
  how?: "test" | "call";
  resetAt?: string;
  detail?: string;
  remaining?: { requests?: number; tokens?: number };
  lastTestAt?: string;
  hint?: string;
  configured: boolean;
}

const PKT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
/** "8 Dec, 11:00 pm" → "8 Dec 11:00 PM (PKT)" */
const pkt = (iso?: string) => (iso ? `${PKT.format(new Date(iso)).replace(",", "").replace(/\b(am|pm)\b/, (m) => m.toUpperCase())} (PKT)` : "unknown");

function label(s: ClaudeStatus): { text: string; tone: string } {
  if (!s.configured) return { text: "Claude: not set up", tone: "gray" };
  if (s.state === "ok") return { text: "Claude: OK", tone: "green" };
  if (s.state === "limited") {
    const passed = s.resetAt && Date.parse(s.resetAt) <= Date.now();
    if (passed) return { text: "Claude: limit may have reset, test again", tone: "amber" };
    return { text: `Claude: limit reached, resets ${pkt(s.resetAt)}`, tone: "red" };
  }
  if (s.state === "error") return { text: "Claude: error", tone: "red" };
  return { text: "Claude: not checked yet", tone: "gray" };
}
const STATE_WORDS: Record<ClaudeStatus["state"] | "unset", string> = { ok: "Working", limited: "Usage limit reached", error: "Not working", unknown: "Not checked yet", unset: "Not set up" };
const TONES: Record<string, string> = {
  green: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300",
  red: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300",
  amber: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200",
  gray: "border-zinc-200 bg-white text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
};
const DOT: Record<string, string> = { green: "bg-emerald-500", red: "bg-rose-500", amber: "bg-amber-500", gray: "bg-zinc-400" };

export function ClaudeStatusBadge() {
  const owner = isOwner(useMe());
  const [s, setS] = useState<ClaudeStatus>();
  const [open, setOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<string>();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const load = () => request<ClaudeStatus>("GET", "/api/claude-status").then((r) => alive && setS(r), () => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!s) return null;
  const l = label(s);
  const test = async () => {
    setTesting(true);
    setMsg(undefined);
    try {
      setS(await request<ClaudeStatus>("POST", "/api/claude-status/test"));
    } catch (e: any) {
      setMsg(String(e?.message ?? e));
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="relative shrink-0" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={l.text}
        className={cx("inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-xl border px-3 text-xs font-medium", TONES[l.tone])}
      >
        <span className={cx("size-2 shrink-0 rounded-full", DOT[l.tone])} />
        <span className="sm:hidden">Claude</span>
        <span className="hidden sm:inline">{l.text}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-zinc-200 bg-white p-4 text-sm shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
            <dt className="text-zinc-500">State</dt>
            <dd>{STATE_WORDS[s.configured ? s.state : "unset"]}</dd>
            {s.state === "limited" && (
              <>
                <dt className="text-zinc-500">Resets</dt>
                <dd>{pkt(s.resetAt)}</dd>
              </>
            )}
            <dt className="text-zinc-500">Last checked</dt>
            <dd>{s.checkedAt ? `${pkt(s.checkedAt)}, ${s.how === "test" ? "by a test" : "during normal work"}` : "never"}</dd>
            {s.mode && (
              <>
                <dt className="text-zinc-500">Uses</dt>
                <dd>{s.mode === "subscription" ? "Claude subscription" : "Anthropic API key"}</dd>
              </>
            )}
            {s.remaining && (s.remaining.requests !== undefined || s.remaining.tokens !== undefined) && (
              <>
                <dt className="text-zinc-500">Remaining</dt>
                <dd>{[s.remaining.requests !== undefined && `${s.remaining.requests} requests`, s.remaining.tokens !== undefined && `${s.remaining.tokens} tokens`].filter(Boolean).join(", ")}</dd>
              </>
            )}
            {s.detail && s.state !== "ok" && (
              <>
                <dt className="text-zinc-500">Details</dt>
                <dd className="break-words">{s.detail}</dd>
              </>
            )}
            {s.hint && (
              <>
                <dt className="text-zinc-500">What to do</dt>
                <dd className="break-words font-medium">{s.hint}</dd>
              </>
            )}
          </dl>
          {owner && (
            <div className="mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
              <button
                type="button"
                onClick={test}
                disabled={testing || !s.configured}
                className="inline-flex h-9 items-center rounded-lg bg-zinc-900 px-3 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900"
              >
                {testing ? "Testing…" : "Test now"}
              </button>
              <p className="mt-2 text-xs text-zinc-500">
                Sends Claude one short message using Studio's account and shows the reply. You can test once a minute.
                {s.lastTestAt ? ` Last test: ${pkt(s.lastTestAt)}.` : ""}
              </p>
              {msg && <p className="mt-2 text-xs text-rose-700 dark:text-rose-300">{msg}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
