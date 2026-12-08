// Email that sessions send through Studio, from the owner's mailbox, instead of a webmail page. The password never leaves
// the server. Every email is logged. Bank, fintech, Finastra and T24 email needs the owner's yes, and every email must read
// as a person wrote it (the human-feel check) before it goes.
import { nanoid } from "nanoid";
import * as db from "../db.ts";
import { htmlToText } from "../answer-core.ts";
import { nowIso } from "../config.ts";
import { aiTells, NORMAL } from "./human-check.ts";
import { barred, lastSent, sendOwn } from "./mailbox.ts";
import { ownerOnly } from "./owner-only.ts";
import { httpErr, say } from "./store.ts";
import { limit } from "../core/limits.ts";

db.db.exec("CREATE TABLE IF NOT EXISTS company_sent_by_sessions (id TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL)");
const aDay = () => limit("mailbox.sendPerDay"); // emails a day this way: a session gone wrong stops here (Settings → Limits)
const MAX_BYTES = 15 * 1024 * 1024; // all attachments together

export interface OwnEmail { to: string[]; cc: string[]; subject: string; text: string; html?: string; inReplyTo?: string; references?: string[]; thread?: boolean; attachments: { filename: string; content: Buffer; contentType: string }[]; ownerApproved: boolean; by: string }
export interface SentLog { id: string; at: string; by: string; to: string[]; cc: string[]; subject: string; attachments: string[]; messageId: string; inReplyTo?: string; ownerApproved: boolean; audit: "passed" }

const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" && v ? v.split(/[,;]/) : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
/** The request body, read safely. */
export function readEmail(b: any, by: string): OwnEmail {
  const files = Array.isArray(b?.attachments) ? b.attachments : [];
  const attachments = files.map((f: any) => {
    const filename = String(f?.filename ?? "").replace(/[\\/\r\n]/g, "").trim().slice(0, 200);
    if (!filename || typeof f?.contentBase64 !== "string") throw httpErr(400, "Each attachment needs a filename and contentBase64");
    return { filename, content: Buffer.from(f.contentBase64, "base64"), contentType: String(f.contentType || "application/octet-stream").slice(0, 100) };
  });
  if (attachments.reduce((n: number, a: { content: Buffer }) => n + a.content.length, 0) > MAX_BYTES) throw httpErr(400, "Attachments are over 15 MB together");
  const html = typeof b?.html === "string" && b.html.trim() ? b.html.slice(0, 500_000) : undefined;
  const text = typeof b?.text === "string" && b.text.trim() ? b.text.slice(0, 50_000) : html ? htmlToText(html) : "";
  const id = (v: unknown) => (typeof v === "string" && /^<[^<>\s]{3,300}>$/.test(v.trim()) ? v.trim() : undefined);
  if (b?.inReplyTo !== undefined && !id(b.inReplyTo)) throw httpErr(400, "inReplyTo must be a Message-ID, like <abc@example.com>");
  const references = (Array.isArray(b?.references) ? b.references : typeof b?.references === "string" ? b.references.split(/\s+/) : []).map(id).filter((x: string | undefined): x is string => !!x).slice(-20);
  const e: OwnEmail = { to: list(b?.to), cc: list(b?.cc), subject: String(b?.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 300), text, html, inReplyTo: id(b?.inReplyTo), references, thread: b?.thread === true, attachments, ownerApproved: b?.ownerApproved === true, by };
  if (!e.to.length) throw httpErr(400, "Say who it goes to");
  if (e.to.length + e.cc.length > 10) throw httpErr(400, "At most 10 people in one email");
  if (!e.subject) throw httpErr(400, "Write a subject");
  if (!e.text.trim()) throw httpErr(400, "Write the email");
  return e;
}
export const sentLog = (limit = 50): SentLog[] => (db.db.prepare("SELECT data FROM company_sent_by_sessions ORDER BY at DESC LIMIT ?").all(limit) as any[]).map((r) => JSON.parse(r.data));

/** Checks it, then sends it. Throws with the reason when it may not go. */
export async function sendEmail(e: OwnEmail): Promise<SentLog> {
  const day = nowIso().slice(0, 10);
  if (sentLog(aDay() + 1).filter((x) => x.at.startsWith(day)).length >= aDay()) throw httpErr(429, `${aDay()} emails went out this way today already. Try again tomorrow`);
  const out = [...e.to, ...e.cc].find((a) => barred(a));
  if (out) throw httpErr(409, `${out} is on the do-not-email list`);
  const ask = [...e.to, ...e.cc].map((to) => ownerOnly({ to, texts: [] })).find(Boolean) ?? ownerOnly({ texts: [e.subject, e.text, ...e.attachments.map((a) => a.filename)] });
  if (ask && !e.ownerApproved) throw httpErr(403, `${ask}. Show the owner this exact email, and send it again with ownerApproved: true only after they say yes`);
  const tells = await aiTells(`Subject: ${e.subject}\n\n${e.text}`, `${e.to.join(", ")}`, NORMAL.reply);
  if (tells.length) throw httpErr(422, `Not sent: it reads as if a machine wrote it. Change these and send it again:\n${tells.map((t) => `- ${t}`).join("\n")}`);
  if (e.thread && !e.inReplyTo) {
    // a follow-up: answer our newest email to them about this subject, so it lands in the same thread
    const last = await lastSent(e.to[0], e.subject).catch(() => undefined);
    if (!last) throw httpErr(404, `No earlier email to ${e.to[0]} about "${e.subject}" was found in Sent. Pass inReplyTo, or leave thread out to start a new one`);
    e.inReplyTo = last.messageId;
    e.references = [...last.references, last.messageId];
  }
  if (e.inReplyTo && !e.references?.includes(e.inReplyTo)) e.references = [...(e.references ?? []), e.inReplyTo];
  if (e.inReplyTo && !/^re:/i.test(e.subject)) e.subject = `Re: ${e.subject}`;
  const messageId = await sendOwn(e);
  const log: SentLog = { id: nanoid(12), at: nowIso(), by: e.by, to: e.to, cc: e.cc, subject: e.subject, attachments: e.attachments.map((a) => a.filename), messageId, inReplyTo: e.inReplyTo, ownerApproved: e.ownerApproved, audit: "passed" };
  db.db.prepare("INSERT INTO company_sent_by_sessions(id, at, data) VALUES(?, ?, ?)").run(log.id, log.at, JSON.stringify(log));
  say(undefined, e.by, `Sent an email to ${e.to.join(", ")}: ${e.subject}`, "done");
  return log;
}
