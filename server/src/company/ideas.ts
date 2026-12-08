// Ideas for Studio itself. The owner writes them; a developer job outside Studio takes one at a time and reports back through MCP.
// - Only the signed-in owner adds ideas, answers questions, says yes to a version, and marks it live.
// - That yes covers one exact commit and deploys nothing. A new commit clears it.
import { nanoid } from "nanoid";
import type { Idea, Lead, Mail } from "../../../shared/company.ts";
import { registerApprovalSource } from "../approvals.ts";
import { githubRepo, githubToken } from "../github-clones.ts";
import { nowIso } from "../config.ts";
import * as db from "../db.ts";
import { sha } from "./guard.ts";
import { ROLES } from "./roles.ts";
import { httpErr, listRuns, listTasks, say } from "./store.ts";

const WHO = "Developer";
const STUCK_MS = 6 * 3600_000; // a job that stopped without reporting: the next one takes the idea over
db.db.exec("CREATE TABLE IF NOT EXISTS company_ideas (id TEXT PRIMARY KEY, pos INTEGER NOT NULL, data TEXT NOT NULL)");
export const ideas = (): Idea[] => (db.db.prepare("SELECT data FROM company_ideas ORDER BY pos, rowid").all() as any[]).map((r) => JSON.parse(r.data));
function get(id: string): Idea {
  const r = db.db.prepare("SELECT data FROM company_ideas WHERE id = ?").get(id) as any;
  if (!r) throw httpErr(404, "Idea not found");
  return JSON.parse(r.data);
}
const change = (id: string, x: Partial<Idea>): Idea => {
  const i = { ...get(id), ...x, updatedAt: nowIso() };
  db.db.prepare("UPDATE company_ideas SET data = ? WHERE id = ?").run(JSON.stringify(i), id);
  return i;
};
function add(x: Partial<Idea> & { text: string }): Idea {
  const i: Idea = { id: nanoid(12), status: "new", at: nowIso(), updatedAt: nowIso(), ...x };
  db.db.prepare("INSERT INTO company_ideas(id, pos, data) VALUES(?, (SELECT COALESCE(MAX(pos), 0) + 1 FROM company_ideas), ?)").run(i.id, JSON.stringify(i));
  return i;
}
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ---------- the owner ----------
export function addIdea(text: unknown): Idea {
  const t = str(text, 4000);
  if (!t) throw httpErr(400, "Write your idea");
  return add({ text: t });
}
export function changeIdea(id: string, b: any): Idea {
  const i = get(id);
  if (b.text !== undefined) {
    const text = str(b.text, 4000);
    if (!text) throw httpErr(400, "Write your idea");
    if (i.status !== "new" && i.status !== "cant") throw httpErr(409, "This idea is already being worked on. Ask for changes when it's ready");
    return change(id, { text, status: "new", question: undefined });
  }
  if (b.answer !== undefined) {
    const answer = str(b.answer, 2000);
    if (!answer || !i.question) throw httpErr(400, "Write your answer");
    return change(id, { status: "new", notes: [...(i.notes ?? []), `Question: ${i.question}\nOwner's answer: ${answer}`], question: undefined });
  }
  if (b.live === true) {
    if (i.status !== "review" || !i.approved || i.approved.commit !== i.commit) throw httpErr(409, "Say yes to this version first");
    say(undefined, "You", `Marked as live: ${i.text.slice(0, 150)}`, "done");
    return change(id, { status: "live", liveAt: nowIso() });
  }
  throw httpErr(400, "Nothing to change");
}
export const deleteIdea = (id: string) => void db.db.prepare("DELETE FROM company_ideas WHERE id = ?").run(get(id).id);
export function orderIdeas(ids: unknown) {
  if (!Array.isArray(ids)) throw httpErr(400, "Send the ideas in their new order");
  const set = db.db.prepare("UPDATE company_ideas SET pos = ? WHERE id = ?");
  const rest = ideas().map((i) => i.id).filter((id) => !ids.includes(id));
  [...ids.map(String), ...rest].forEach((id, n) => set.run(n + 1, id));
}
const shown = (i: Idea) => [i.result, `Tested: ${i.tested}`, `Branch: ${i.branch}\nCommit: ${i.commit}`].join("\n\n");
const hash = (i: Idea) => sha([i.id, i.text, shown(i)]);
const waiting = (id: string) => {
  const i = get(id);
  if (i.status !== "review" || i.approved) throw httpErr(409, "This idea isn't waiting for review any more");
  return i;
};
registerApprovalSource({
  id: "idea",
  pending: () =>
    ideas().filter((i) => i.status === "review" && !i.approved).map((i) => ({
      source: "idea", id: i.id, kind: "deploy" as const, title: i.text.split("\n")[0].slice(0, 200), text: shown(i), imageUrls: [], contentHash: hash(i), createdAt: i.updatedAt, detailUrl: "/company/ideas", canSendBack: true,
      warning: "This records your decision on this exact commit. It doesn't deploy anything",
    })),
  approve: (id, seen, by) => {
    const i = waiting(id);
    if (hash(i) !== seen) throw httpErr(409, "There is a newer version. Read it, then decide");
    change(id, { approved: { commit: i.commit!, by, at: nowIso() } });
    say(undefined, "You", `Said yes to making this live: ${i.text.slice(0, 150)} (${i.commit!.slice(0, 7)})`, "approval");
  },
  reject: (id, _by, note) => {
    const i = waiting(id);
    if (!note) throw httpErr(400, "Write what should change");
    change(id, { status: "new", notes: [...(i.notes ?? []), `Owner asked for changes to ${i.commit!.slice(0, 7)}: ${note}`] });
  },
});

// ---------- the developer job ----------
/** The next idea to build. Taking it marks it as being built. */
export function takeIdea(now = Date.now()): Idea | null {
  const list = ideas().filter((i) => !i.question);
  const i = list.find((x) => x.status === "building" && now - Date.parse(x.updatedAt) > STUCK_MS) ?? list.find((x) => x.status === "new");
  return i ? change(i.id, { status: "building" }) : null;
}
/** What came of it. It can't say yes for the owner or mark anything live. Without an id: something the job improved by itself. */
export function reportIdea(b: any): Idea {
  const status = ({ building: "building", ready: "review", cant: "cant" } as const)[String(b.status) as "ready"];
  if (!status) throw httpErr(400, "Status must be building, ready or cant");
  const x = { result: str(b.summary, 2000), branch: str(b.branch, 200), commit: str(b.commit, 40).toLowerCase(), tested: str(b.tested, 2000), question: str(b.question, 1000), check: str(b.check, 500), link: str(b.link, 200) };
  if (!x.result) throw httpErr(400, "Write a short, plain summary");
  if (x.branch && !/^[\w][\w./-]*$/.test(x.branch)) throw httpErr(400, "That isn't a branch name");
  if (x.commit && !/^[0-9a-f]{40}$/.test(x.commit)) throw httpErr(400, "Send the full 40-character commit id");
  if (status === "review" && (!x.branch || !x.commit || !x.tested)) throw httpErr(400, "A finished idea needs its branch, commit and what was tested");
  if (x.link && !/^\/(?!\/)[\w\-/?=&.#%]*$/.test(x.link)) throw httpErr(400, "The link must be a Studio screen, like /company/outreach");
  if (status === "review" && x.question) throw httpErr(400, "Ask the question with status building, before it's finished");
  const title = str(b.title, 200);
  const old = b.id ? get(String(b.id)) : undefined;
  if (!old && !title) throw httpErr(400, "Send the idea's id, or a title for your own improvement");
  if (old && old.status !== "building" && old.status !== "review") throw httpErr(409, "Take this idea first: the owner may have changed it");
  const i = old ?? add({ text: title, own: true, status: "building" });
  const now = change(i.id, {
    status, result: x.result, question: x.question || undefined, branch: x.branch || i.branch, commit: x.commit || i.commit, tested: x.tested || i.tested, check: x.check || i.check, link: x.link || i.link,
    approved: status === "review" && i.approved?.commit === x.commit ? i.approved : undefined, // a new commit needs a new yes
    readyAt: status === "review" && i.commit !== x.commit ? nowIso() : i.readyAt,
  });
  const what = now.text.split("\n")[0].slice(0, 150);
  say(undefined, WHO, now.question ? `Has a question about: ${what}` : status === "review" ? `Ready to review: ${what}` : status === "cant" ? `Can't be done: ${what}` : `Working on: ${what}`, now.question || status === "review" ? "approval" : "info");
  return now;
}

// ---------- is it live? ----------
// The commit Studio runs comes from the build (Coolify's SOURCE_COMMIT). An idea is live once that commit contains
// the idea's commit: the same one, or a later one on GitHub. Without the running commit, only the owner can mark it live.
const HEX = /^[0-9a-f]{40}$/;
export const runningCommit = (): string => {
  const c = (process.env.STUDIO_COMMIT || process.env.SOURCE_COMMIT || "").trim().toLowerCase();
  return HEX.test(c) ? c : "";
};
const seen = new Map<string, { yes: boolean; at: number }>();
async function contains(running: string, commit: string): Promise<boolean> {
  if (running === commit) return true;
  const repo = githubRepo();
  if (!repo) return false;
  const key = `${commit}..${running}`;
  const c = seen.get(key);
  if (c && (c.yes || Date.now() - c.at < 3600_000)) return c.yes;
  const token = githubToken();
  const r = await fetch(`https://api.github.com/repos/${repo}/compare/${commit}...${running}`, { headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(15000) });
  const yes = r.ok && ["ahead", "identical"].includes(((await r.json()) as any).status);
  seen.set(key, { yes, at: Date.now() });
  return yes;
}
let liveAt = 0;
export async function liveTick(now = Date.now()) {
  const running = runningCommit();
  if (!running || now - liveAt < 600_000) return;
  liveAt = now;
  for (const i of ideas().filter((x) => x.status === "review" && x.commit && HEX.test(x.commit))) {
    if (!(await contains(running, i.commit!).catch(() => false))) continue;
    change(i.id, { status: "live", liveAt: nowIso() });
    say(undefined, WHO, `Now live: ${i.text.split("\n")[0].slice(0, 150)}`, "done");
  }
}

// ---------- what could be better ----------
// The job works in a public repository, so it gets counts and fixed error types: never text from a record.
const SERVICES = ["Instagram", "Facebook", "LinkedIn", "Pinterest", "Shopify", "Etsy", "GitHub", "Claude", "SMTP", "IMAP", "Resend"];
const TYPES: [RegExp, string][] = [
  [/time(?:d)? ?out|ETIMEDOUT/i, "timed out"], [/too many|rate limit|\b429\b/i, "rate limit"], [/budget|daily limit|usage limit/i, "limit reached"], [/password|login|log in|sign in|token|expired|\b401\b/i, "sign-in problem"], [/permission|not allowed|doesn't allow|\b403\b/i, "not allowed"],
  [/didn't pass|not accepted|checks/i, "failed its checks"], [/restart/i, "interrupted by a restart"], [/not found|\b404\b/i, "not found"], [/render|ffmpeg|chrom/i, "rendering problem"], [/too long|cut off|too large/i, "too large"], [/ECONN|ENOTFOUND|network|fetch failed|socket/i, "connection problem"],
];
export function errorType(text = ""): string {
  const service = SERVICES.find((s) => text.toLowerCase().includes(s.toLowerCase()));
  const code = /\bHTTP ([1-5]\d\d)\b/.exec(text)?.[1];
  return [service, TYPES.find(([re]) => re.test(text))?.[1] ?? "other error", code && `HTTP ${code}`].filter(Boolean).join(", ");
}
/** Why an outreach email waits for the owner, as a fixed reason. These are Studio's own messages, so their wording is known; anything else falls back to errorType. */
const HELD: [RegExp, string][] = [
  [/^It reads as if a machine wrote it/, "reads as machine-written"],
  [/so you check it yourself$/, "bank or fintech, the owner checks it"],
  [/^“[\s\S]*” (?:isn't on their website|wasn't checked|says \d+, which isn't on their website|has a number that isn't from their website|offers something [\s\S]*)$/, "a claim failed the fact check"],
  [/^Their website couldn't be checked/, "their website couldn't be read"],
  [/^Their website says no sales emails$/, "their website says no sales emails"],
  [/^(?:Automatic sending was (?:interrupted|switched off)|The agents are paused|Studio is paused|Studio couldn't check your mailbox)/, "sending stopped before it went"],
  [/^Your signature, address or mailbox changed/, "changed after approval"],
  [/^This looks like a sole trader, not a company/, "a UK sole trader, the owner decides"],
  [/^You held it so you could read it first$/, "the owner held it to read"],
  [/^For UK Manual Review and Send(?:\.|$)/, "UK register didn't confirm it, the owner sends it"], // a follow-up's reason has no full stop
  [/^The website doesn't mention this business's name$/, "their website doesn't name the business"],
  [/^Their office hours ended$/, "sending stopped before it went"],
  [/^You sent the first email yourself, so the follow-up waits for you too$/, "follow-up to an email the owner sent"],
  [/^(?:You're rewriting it with a note|Rewritten with your note\.)/, "the owner rewrote it with a note"],
  [/^Not confirmed yet as an active company on the UK register$/, "not yet checked on the UK register"],
  [/^(?:No email address|Asked not to be emailed|Already bought from you)$/, "no longer one to email"],
  [/^Studio only sends to UK and US businesses on its own/, "outside the UK and US"],
  [/ isn't on your list of trades for automatic emails$/, "trade not on the automatic list"],
];
export const heldType = (warning = ""): string => {
  if (!warning) return "reason not kept, the owner already acted on it"; // held before Studio kept the reason, and the warning is gone
  const why = warning.replace(/^Not sent automatically\. /, "");
  return HELD.find(([re]) => re.test(why))?.[1] ?? errorType(warning);
};
export function improvements(days = 14, now = Date.now()): { days: number; problems: { where: string; type: string; count: number }[] } {
  const since = new Date(now - days * 86400_000).toISOString();
  const n = new Map<string, number>();
  const add = (where: string, type: string) => void n.set(`${where}|${type}`, (n.get(`${where}|${type}`) ?? 0) + 1);
  const count = (where: string, text?: string) => add(where, errorType(text));
  const rows = <T>(table: string): T[] => (db.db.prepare(`SELECT data FROM ${table}`).all() as any[]).map((r) => JSON.parse(r.data));
  for (const r of listRuns(undefined, 2000)) if (r.status === "failed" && r.startedAt > since) count(`Agent run: ${r.role}`, r.error);
  for (const p of db.listPosts()) {
    if (p.status === "failed" && p.updatedAt > since) count(`Post: ${p.type}`, p.error);
    if (p.fbError && (p.postedAt ?? "") > since) count("Post: Facebook copy", p.fbError);
  }
  for (const t of listTasks()) if (t.updatedAt > since) for (const p of t.posts ?? []) if (p.state === "held") count("Post held back by the reviewer", "checks");
  for (const m of rows<Mail>("company_mail")) if (m.state === "failed" && m.at > since) count("Email that couldn't be sorted", m.why);
  for (const l of rows<Lead>("company_leads")) if ((l.heldAt ?? "") > since) add("Outreach email held for the owner", heldType(l.heldWhy ?? l.warning));
  const actors = [...ROLES.map((r) => r.name), "Outreach", "Mail assistant", "Daily email"];
  for (const e of db.db.prepare("SELECT actor, text FROM company_events WHERE kind = 'failed' AND at > ?").all(since) as any[]) {
    if (/^Held back after \d+ fixes:/.test(e.text ?? "")) continue; // already counted above as a post held back by the reviewer
    count(`Logged failure: ${actors.includes(e.actor) ? e.actor : "Studio"}`, e.text);
  }
  return { days, problems: [...n].map(([k, count]) => ({ where: k.split("|")[0], type: k.split("|")[1], count })).sort((a, b) => b.count - a.count).slice(0, 50) };
}
