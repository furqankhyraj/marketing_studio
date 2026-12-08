// A business that is hiring says so on its own careers page. The role tells us what work they need done now, so a match is the
// strongest signal there is: the email names the role and offers help while they hire, never "don't hire" (owner, 8 Dec 2026).
// Public pages on their own domain only: no LinkedIn or Indeed, no guessed emails.
import type * as cheerio from "cheerio";
import type { Service } from "../../../shared/company.ts";

/** A link to their careers or jobs page, by its text or address. */
const CAREERS = /\bcareers?\b|\bjobs?\b|vacanc|join[-_ ]?(?:us|our[-_ ]team|the[-_ ]team)\b|work[-_ ]with[-_ ]us|we['’]?re[-_ ]hiring|now[-_ ]hiring/i;
/** The first link on their own domain that leads to a careers page, or undefined. */
export function careersLink($: cheerio.CheerioAPI, base: string, sameDomain: (host: string) => boolean): string | undefined {
  for (const a of $("a[href]").toArray()) {
    const href = ($(a).attr("href") ?? "").trim();
    if (!href || /^(?:mailto|tel|javascript):/i.test(href) || !CAREERS.test(`${href} ${$(a).text()}`)) continue;
    if (/blow ?jobs?|job ?done|jobs? (?:we['’]ve|completed|gallery)|our (?:work|projects)/i.test(`${href} ${$(a).text()}`)) continue; // a trade's "recent jobs" page isn't hiring
    const u = URL.canParse(href, base) ? new URL(href, base) : undefined;
    if (!u || u.protocol !== "https:" || !sameDomain(u.hostname) || /\.(?:pdf|jpe?g|png|docx?)$/i.test(u.pathname)) continue;
    u.hash = "";
    if (u.href !== base) return u.href;
  }
}

export type HiringKind = "marketing" | "web" | "ads" | "support" | "finance";
/** What each kind of role says they need, and the service that helps while they hire. Finance roles fit DouzeSuite, which serves Pakistan and the Gulf only: never offered to US or UK businesses. */
const KINDS: [HiringKind, RegExp, Service | undefined][] = [
  ["ads", /\bseo\b|\bppc\b|paid (?:search|social|media)|\bads\b|advertising|google ads|performance marketing/i, "meta_ads"],
  ["web", /web ?(?:site)? ?(?:developer|designer|design)|front[- ]?end|full[- ]?stack|wordpress|shopify|e-?commerce/i, "website"],
  ["marketing", /marketing|social media|\bsocial\b|content|digital|communications|community/i, "social"],
  ["support", /customer (?:service|support|care|success)|receptionist|front desk|front of house|call handler|patient (?:coordinator|care)|client services/i, "chat_booking"],
  ["finance", /bookkeep|accounts? (?:assistant|clerk|payable|receivable)|accountant|payroll|\bhr\b|human resources/i, undefined],
];
/** A job title has a role word. "Marketing" alone in a menu isn't an opening. */
const ROLE = /\b(?:manager|executive|assistant|intern(?:ship)?|coordinator|specialist|officer|developer|designer|lead|apprentice(?:ship)?|receptionist|advis[eo]r|agent|representative|bookkeeper|administrator|admin|clerk|associate|strategist|writer|creator|editor|analyst|director|head of|accountant|consultant|technician|handler)\b/i;
/** Obvious typos in a title are fixed quietly; the title is otherwise kept as written. */
const TYPOS: [RegExp, string][] = [
  [/\bmarketting\b|\bmaketing\b|\bmarekting\b/gi, "Marketing"], [/\bmanger\b/gi, "Manager"], [/\brecep?tion?ist\b/gi, "Receptionist"], [/\bexecutvie\b|\bexecuitve\b/gi, "Executive"],
  [/\bassitant\b|\bassisstant\b|\bassistent\b/gi, "Assistant"], [/\bdevloper\b|\bdeveloer\b/gi, "Developer"], [/\bcoordinater\b|\bcordinator\b/gi, "Coordinator"], [/\bintren\b/gi, "Intern"],
];
export const fixTitle = (s: string) => TYPOS.reduce((t, [re, to]) => t.replace(re, (m) => (m[0] === m[0].toUpperCase() ? to : to.toLowerCase())), s);

export interface Opening { role: string; kind: HiringKind; service?: Service }
/** The first opening on a careers page whose role maps to a kind of work, in page order. */
export function openingOn($: cheerio.CheerioAPI): Opening | undefined {
  for (const el of $("h1,h2,h3,h4,h5,li,a,strong,b,dt,td,option,[class*=job],[class*=title],[class*=position],[class*=vacanc]").toArray()) {
    if ($(el).children("h1,h2,h3,h4,h5,li,ul,ol,div,p,table").length) continue; // the title itself, not a box holding a whole listing
    const t = fixTitle($(el).text().replace(/\s+/g, " ").trim());
    if (t.length < 5 || t.length > 70 || t.split(" ").length > 8 || /[?!]|\bwe\b|\byou\b|\bour\b/i.test(t) || !ROLE.test(t)) continue;
    const k = KINDS.find(([, re]) => re.test(t));
    if (k) return { role: t.replace(/\s+[-–|:]\s.*$/, "").replace(/\s*\(.*$/, "").trim() || t, kind: k[0], service: k[2] };
  }
}
