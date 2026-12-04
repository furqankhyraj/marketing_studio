// Rules for the mailbox that need no network: what a drafted reply may say, who asked not to be emailed, how a reply looks.
export const URL_RE = /\bhttps?:\/\/[^\s)<>"']+|\bwww\.[^\s)<>"']+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|app|dev|ai|pk|uk|shop|store|link|me)(?:\/[^\s)<>"']*)?/gi;
const numbers = (s: string) => (s.replace(/(\d)[,\s](?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map((d) => d.replace(/\.0+$/, ""));
const url = (u: string) => u.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/[/.,!?]+$/, "").toLowerCase();
const MONEY = /(?:[$£€₨]|\b(?:rs\.?|pkr|usd|gbp|eur|aed)\s?)\s?\d[\d,.]*|\d[\d,.]*\s?(?:dollars?|rupees?|pkr|usd|gbp|eur|aed)\b/gi;

/** Gaps the owner must fill in look like [[price]]. A reply with one left can't be sent. */
export const GAP = /\[\[.*?\]\]/s;

/** What's wrong with a drafted reply, or undefined. Prices and links must come from the known facts. */
export function draftProblem(reply: string, facts: string, email: string): string | undefined {
  const text = reply.replace(new RegExp(GAP, "gs"), "");
  if (!reply.trim()) return "Write the reply";
  if (reply.length > 1500) return "Keep the reply under 1,500 characters";
  if (/^\s*(?:(?:kind |best |warm )?regards|sincerely|yours|cheers)\b.{0,20}$/im.test(text)) return "Leave out the sign-off: the signature is added by itself";
  const known = new Set(numbers(facts));
  const said = new Set([...known, ...numbers(email)]);
  const price = (text.match(MONEY) ?? []).flatMap(numbers).find((n) => !known.has(n));
  if (price) return `The price ${price} isn't in the facts. Put a gap like [[price]] instead`;
  const n = numbers(text).find((x) => !said.has(x));
  if (n) return `${n} isn't in the facts. Leave it out or put a gap like [[date]] instead`;
  const links = (facts.match(URL_RE) ?? []).map(url);
  const link = (text.match(URL_RE) ?? []).map(url).find((u) => !links.some((l) => l === u || l.startsWith(`${u}/`)));
  if (link) return `The link ${link} isn't in the facts. Leave it out`;
}

/** The words the sender wrote, without the older email quoted below them. */
export function ownWords(text: string): string {
  const i = text.search(/^\s*(?:>|On [\s\S]{5,200}?wrote:|-{2,}\s*Original Message|_{10,}|From:\s.+)/im);
  return (i < 0 ? text : text.slice(0, i)).trim();
}
/** "no" (or the like) and little else. */
export const saysNo = (text: string) => /^(?:no|nope|no,? thanks?(?: you)?|not interested|stop|unsubscribe|remove me)\b[\s.!,]*(?:thanks?(?: you)?|please)?[\s.!]*(?:$|\n)/i.test(ownWords(text));
/** Calls our email spam. "It was in my spam folder" doesn't. */
export const complains = (text: string) => /\b(?:(?:this|it)(?:['’]s| is) spam|spamming|stop spam|unsolicited|report(?:ed|ing) (?:you|this))\b/i.test(ownWords(text));
/** The same, for someone answering a first email we sent: any request to stop counts, wherever it stands. */
export const refuses = (text: string, subject = "") =>
  saysNo(text) || complains(text) || /\b(?:unsubscribe|opt(?:ed|ing)?[ -]?out|not interested|no,? thank|(?:remove|delete) (?:me|us|this|our|my)|take (?:me|us) off|stop (?:e-?mailing|contacting|sending|messaging|writing)|(?:do not|don['’]?t|never) (?:e-?mail|contact|message|write to)|no more e-?mails?)\b/i.test(`${subject}\n${ownWords(text)}`);
/** Our own outreach email, which promises not to write again after a "no". */
export const offeredNo = (text: string) => /reply\s+(?:with\s+)?["'“”‘’]?no["'“”‘’]?[\s>]+and[\s>]+I/i.test(text);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export const replyHtml = (text: string) =>
  `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${text.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}</div>`;
