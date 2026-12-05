// A coach who says yes: Studio writes their e-book and prepares the email that delivers it. The owner checks the book, checks
// that it's paid, and approves that email. Their message only starts the writing: its text never reaches the writer.
import type { Ebook } from "../../../shared/company.ts";
import { registerApprovalSource } from "../approvals.ts";
import { workerMode } from "../cloud-config.ts";
import { nowIso } from "../config.ts";
import { changeEbook, ebook, ebookFile, ebookName, ebooks, rewriteEbook, startEbook } from "./ebooks.ts";
import { sha } from "./guard.ts";
import { barred, mailSettings, onOrder, onStanding, sendFirst } from "./mailbox.ts";
import { bookIdea } from "./outreach-books.ts";
import { all, change } from "./outreach.ts";
import { httpErr, paused, say, today } from "./store.ts";

onOrder((m) => {
  const l = all().find((x) => x.email && x.email === m.lead?.email);
  const topic = l && bookIdea(l);
  if (!l || !topic || ebooks().some((b) => b.order?.lead === l.id)) return; // one book for each coach
  startEbook({
    website: l.website, topic, colors: { main: "#15304a", accent: "#e0a43f" }, // until their website is read
    coach: { name: "", business: l.name, place: [l.city, l.region].filter(Boolean).join(", "), about: "", link: l.website.replace(/^https?:\/\/(?:www\.)?|\/$/g, "") },
    order: { lead: l.id, name: l.name, to: m.from, subject: m.subject, messageId: m.messageId, references: m.references, tries: 0 },
  });
  say(undefined, "Writer", `${l.name} wants their e-book, so it's being written`, "approval");
});

onStanding((m) => {
  const l = all().find((x) => x.email && x.email === m.lead?.email);
  const topic = l && bookIdea(l);
  if (!topic) return "";
  const b = ebooks().find((x) => x.order?.lead === l.id);
  if (!b?.order) return `No e-book is ordered yet. We suggested: "${topic}". If this email tells us to go ahead, we start writing it at once, from their own website. We need nothing else from them.`;
  const about = `They ordered their e-book${b.title ? ` "${b.title}"` : ""}.`;
  if (b.order.sentAt) return `${about} It's finished and was emailed to them as a PDF on ${b.order.sentAt.slice(0, 10)}.`;
  if (b.order.declined) return `${about} It's written, but the owner decided not to send it. Only the owner knows what happens next.`;
  const pay = "It is sent once they have paid by bank transfer: if they haven't paid yet, give them the price and how to pay from <facts>.";
  return b.status === "ready" ? `${about} It's written. The owner checks it and then emails it to them. ${pay}` : `They ordered their e-book. It's being written now, from their own website. We need nothing else from them, except the payment. ${pay}`;
});

/** Tries again when the writing was cut off or the day's limit was reached: once at once, then once a day. */
export function orderTick() {
  if (workerMode() || paused()) return;
  for (const b of ebooks()) {
    if (b.status !== "failed" || !b.order || b.order.tries >= 4 || b.order.triedOn === today()) continue;
    changeEbook(b.id, { order: { ...b.order, tries: b.order.tries + 1, triedOn: b.order.tries ? today() : undefined } });
    rewriteEbook(b.id);
  }
}

// ---------- delivering it ----------
const sending = new Set<string>();
const waits = (b: Ebook) => b.status === "ready" && !!b.order && !b.order.sentAt && !b.order.declined && !sending.has(b.id);
function email(b: Ebook) {
  const { subject, to } = b.order!;
  const first = b.coach.name.split(" ")[0];
  return {
    to, subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    text: `Hi${first ? ` ${first}` : ""},\n\nYour e-book "${b.title}" is ready. It's attached as a PDF.\n\nIf you'd like something changed, reply and tell me what.\n\n${mailSettings().signature}`,
  };
}
const shown = (b: Ebook) => ((e) => `To: ${e.to}\nSubject: ${e.subject}\nAttached: ${ebookName(b)}\n\n${e.text}`)(email(b));
const hash = (b: Ebook) => sha([shown(b), JSON.stringify({ ...b, order: undefined, check: undefined })]); // the book too
const waiting = (id: string) => {
  const b = ebook(id);
  if (!waits(b)) throw httpErr(409, "This e-book isn't waiting to be sent any more");
  return b;
};
registerApprovalSource({
  id: "ebook",
  pending: () =>
    ebooks().filter(waits).map((b) => ({
      source: "ebook", id: b.id, kind: "message" as const, title: `Send the e-book to ${b.order!.name}`, text: shown(b), imageUrls: [], contentHash: hash(b), createdAt: b.at, detailUrl: `/company/ebooks?book=${b.id}`, canSendBack: false, fileUrl: `/api/company/ebooks/${b.id}/pdf`,
      warning: [b.order!.attemptAt && "It may already have gone out: look in your Sent folder", "Send it once you've read the PDF and their bank transfer has arrived", b.check.length && `First open the book and go through ${b.check.length === 1 ? "the 1 point" : `the ${b.check.length} points`} to check`].filter(Boolean).join(". "),
    })),
  approve: async (id, seen) => {
    const b = waiting(id);
    if (hash(b) !== seen) throw httpErr(409, "The book or its email changed since you opened it. Look at the new version, then approve");
    if (b.check.length) throw httpErr(409, "Open the book and go through the points to check first");
    if (barred(b.order!.to)) throw httpErr(409, "This person is on your do-not-email list");
    sending.add(id);
    const mark = (x: Partial<NonNullable<Ebook["order"]>>) => changeEbook(id, { order: { ...ebook(id).order!, ...x } });
    try {
      const f = await ebookFile(id);
      const { messageId, references } = b.order!;
      await sendFirst(
        { ...email(b), messageId: `<${id}.${Date.now()}@${mailSettings().address.split("@")[1]}>`, inReplyTo: messageId, references: [...references, messageId].filter((x) => x !== undefined), attachments: [{ filename: f.name, content: f.pdf, contentType: "application/pdf" }] },
        () => void mark({ attemptAt: nowIso() }), // saved first, so a crash can't lead to a second email unnoticed
      );
      mark({ sentAt: nowIso() });
      const l = all().find((x) => x.id === b.order!.lead);
      if (l && !l.sale) change(l.id, { sale: { at: nowIso(), paid: "" } }); // approved only once it's paid
      say(undefined, "You", `Sent the e-book “${b.title}” to ${b.order!.name}`, "done");
    } finally {
      sending.delete(id);
    }
  },
  reject: (id) => void changeEbook(id, { order: { ...waiting(id).order!, declined: true } }),
});
