// What a lead's own website says: enough text to check an email against, an address for business email, and whether it's a
// registered company. Read politely (web/read.ts): robots.txt and refusals are respected.
import * as cheerio from "cheerio";
import { htmlToText } from "../answer-core.ts";
import { politeGet } from "../web/read.ts";
import type { Signals } from "../../../shared/company.ts";
import { noSignals, scan } from "./outreach-match.ts";
import { careersLink, openingOn } from "./careers.ts";
import { limit as lim } from "../core/limits.ts";

export interface Site { text: string; emails: string[]; noSales: boolean; chat?: string; signals?: Signals } // chat: the chat assistant their pages run, if Studio knows it
const PAGES = 4;
const SHARED = /(?:^|\.)(?:facebook|instagram|linkedin|twitter|x|yell|yelp|linktr|google|wixsite|weebly|blogspot|wordpress|squarespace|godaddysites|business|nhs|tripadvisor|booksy|fresha)\.(?:com|ee|site|uk|co\.uk)$/;
const FREE = /^(?:gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|btinternet|btconnect|sky|talktalk|virginmedia|ntlworld|protonmail|proton|gmx|comcast|att|sbcglobal|verizon|cox|bellsouth|charter)\./;

/** "london.brand.co.uk" -> "brand.co.uk" */
export function domainOf(host: string): string {
  const p = host.toLowerCase().replace(/^https?:\/\//, "").split(/[/?#:]/)[0].split(".").filter(Boolean);
  return p.slice(p.at(-1)?.length === 2 && /^(?:co|org|me|ltd|plc|net|ac|gov|nhs|sch|com)$/.test(p.at(-2) ?? "") ? -3 : -2).join(".");
}
/** The domain, unless many businesses share it. */
export const ownDomain = (website: string) => (!website || SHARED.test(website.toLowerCase().replace(/^https?:\/\//, "").split(/[/?#:]/)[0]) ? "" : domainOf(website));
export const mailDomain = (email: string) => {
  const d = domainOf(email.split("@")[1] ?? "");
  return FREE.test(d) ? "" : d;
};

/** Addresses meant for anyone who writes to the business, never a named person's. */
const ROLE = /^(?:info|hello|hi|contact|contactus|enquir(?:y|ies)|inquir(?:y|ies)|office|reception|frontdesk|admin|mail|email|team|practice|clinic|surgery|shop|store|sales|support|help|customerservices?|appointments?|bookings?|optical|opticians?|dental|smile)\d*$/;
export async function readSite(website: string): Promise<Site> {
  const domain = ownDomain(website);
  if (!domain) throw new Error("This lead has no website of its own");
  const start = website.replace(/^http:/i, "https:");
  const texts: string[] = [];
  const emails = new Set<string>();
  const todo = [start];
  const seen = new Set<string>();
  let chat: string | undefined;
  let careers: string | undefined;
  const signals = noSignals();
  for (let n = 0; todo.length && n < PAGES; n++) {
    const url = todo.shift()!;
    seen.add(url);
    let r;
    try {
      r = await politeGet(url, { patient: true, maxWaitMs: n ? 30_000 : 120_000 }); // a long crawl-delay skips the extra pages rather than holding up writing
    } catch (e) {
      if (!n) throw e; // the first page decides; a missing contact page doesn't
      continue;
    }
    if (domainOf(new URL(r.url).hostname) !== domain) {
      if (!n) throw new Error(`The website now leads to ${new URL(r.url).hostname}`);
      continue;
    }
    if (!/html/i.test(r.type || "text/html")) continue;
    const $ = cheerio.load(r.body);
    scan(signals, r.body, $, r.url);
    chat ??= chatOn($("script[src],iframe[src]").toArray().map((x) => $(x).attr("src") ?? "").join(" ") + " " + $("script:not([src])").text().slice(0, 200_000));
    $("script,style,noscript,svg,template").remove();
    for (const a of $("a[href]").toArray()) {
      const href = ($(a).attr("href") ?? "").trim();
      if (/^mailto:/i.test(href)) emails.add(safeDecode(href.slice(7).split("?")[0]).trim().toLowerCase());
      else if (!n && !/contact[-_ ]?lens/i.test(`${href} ${$(a).text()}`) && /contact|about|opening|hours|visit|legal|terms|privacy|impressum/i.test(`${href} ${$(a).text()}`)) {
        const u = URL.canParse(href, r.url) && new URL(href, r.url);
        if (u && u.protocol === "https:" && domainOf(u.hostname) === domain && !/\.(?:pdf|jpe?g|png|docx?)$/i.test(u.pathname)) {
          u.hash = "";
          if (!seen.has(u.href) && u.href !== r.url && !todo.includes(u.href)) todo.push(u.href);
        }
      }
    }
    if (!n) careers = careersLink($, r.url, (h) => domainOf(h) === domain);
    // the contact page usually has the hours and address, the legal pages the company number: one of each, and one about them
    if (!n) {
      const one = (re: RegExp) => todo.find((u) => re.test(new URL(u).pathname));
      const pick = [one(/contact/i) ?? one(/opening|hours|visit/i), one(/terms|legal|impressum/i) ?? one(/privacy/i), one(/about/i)];
      todo.splice(0, Infinity, ...new Set(pick.filter((u) => u !== undefined)));
    }
    const text = htmlToText($("body").html() ?? "").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
    texts.push(text);
    for (const m of text.toLowerCase().match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []) emails.add(m.replace(/\.$/, ""));
  }
  // one more page: their careers page, if the home page links to one. Its text goes with the rest, so the fact check sees the opening as it is today
  if (careers && !seen.has(careers) && texts.length) {
    try {
      const r = await politeGet(careers, { patient: true, maxWaitMs: 30_000 });
      if (domainOf(new URL(r.url).hostname) === domain && /html/i.test(r.type || "text/html")) {
        const $ = cheerio.load(r.body);
        $("script,style,noscript,svg,template").remove();
        const o = openingOn($);
        if (o) {
          signals.hiring = { role: o.role, kind: o.kind, url: r.url, seen: new Date().toISOString(), ...(o.service ? { service: o.service } : {}) };
          const t = htmlToText($("body").html() ?? "").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
          texts.splice(1, 0, `Their careers page:\n${t.slice(0, 4000)}`); // early, so the 40,000-character cut never drops it
        }
      }
    } catch {} // a careers page that won't load changes nothing
  }
  const text = texts.join("\n\n").slice(0, 40_000);
  if (text.length < 300) throw new Error("The website shows too little text to check");
  return {
    text,
    emails: [...emails].filter((e) => ROLE.test(e.split("@")[0]) && mailDomain(e) === domain),
    ...(chat ? { chat } : {}),
    signals: { ...signals, ...(chat ? { chat } : {}) },
    noSales: /\bunsolicited (?:sales |marketing |commercial )?(?:e-?mails?|mail|contact|approaches|calls)|\bno (?:sales|marketing|cold)[ -](?:e-?mails?|calls)|(?:do not|don['’]t) (?:send|accept) (?:us )?(?:sales|marketing)/i.test(text),
  };
}
/** Chat assistants a website runs from a script: removed with the scripts before the text is read, so looked for here (8 Dec 2026). */
const CHATS: [RegExp, string][] = [
  [/tidio/i, "Tidio"], [/intercom(?:cdn)?\.(?:io|com)|widget\.intercom/i, "Intercom"], [/js\.driftt\.com|drift\.com\/include/i, "Drift"], [/livechatinc\.com|cdn\.livechat/i, "LiveChat"],
  [/zopim|static\.zdassets\.com/i, "Zendesk chat"], [/client\.crisp\.chat/i, "Crisp"], [/embed\.tawk\.to/i, "tawk.to"], [/js\.usemessages\.com/i, "HubSpot chat"], [/olark/i, "Olark"],
  [/podium\.com/i, "Podium"], [/birdeye\.com/i, "Birdeye"], [/getweave\.com/i, "Weave"], [/chatbase\.co/i, "Chatbase"], [/botpress/i, "Botpress"], [/voiceflow/i, "Voiceflow"],
  [/landbot\.io/i, "Landbot"], [/wchat\.freshchat|freshchat/i, "Freshchat"], [/liveperson|lpcdn\.lpsnmedia/i, "LivePerson"], [/userlike/i, "Userlike"], [/chatra\.io/i, "Chatra"],
  [/jivosite|jivochat/i, "JivoChat"], [/smartsupp/i, "Smartsupp"], [/gorgias/i, "Gorgias"], [/kommunicate/i, "Kommunicate"], [/ada\.support/i, "Ada"], [/manychat/i, "ManyChat"],
  [/chatbot|chat-widget|chatwidget|live-chat|webchat/i, "a chat widget"],
];
export const chatOn = (scripts: string): string | undefined => CHATS.find(([re]) => re.test(scripts))?.[1];
/** An offer a chat assistant already covers: chat, answering questions, replies. */
export const CHATTY = /chat|assistant|answer|repl(?:y|ies)|respon|messag|receptionist|\bAI\b/i;
const PLACES = new Set("alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada hampshire jersey mexico york carolina dakota ohio oklahoma oregon pennsylvania rhode island tennessee texas utah vermont virginia washington west wisconsin wyoming new north south east district columbia england scotland wales britain united kingdom states usa america".split(" "));
const FILLER = /^(?:emergency|best|top|near|me|affordable|cosmetic|local|general|walk|ins?|same|day|open|now|24|hours?|appointments?|dentistry|orthodontist|orthodontics|optometry|chiropractor|chiropractors|podiatrist|podiatry|audiologist|dermatologist)$/;
/** A name from the map data that only says what and where ("Dentist in Oregon", "Dental Clinic"): not the business's own name (8 Dec 2026). */
export const genericName = (name: string, city = "", region = "") => {
  const here = new Set([...words(city), region.toLowerCase()]);
  return words(name).every((w) => PLACES.has(w) || here.has(w) || FILLER.test(w));
};
const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const COMMON = /^(?:the|and|of|for|at|in|by|on|st|dr|mr|co|dds|md|od|ltd|limited|llp|uk|opticians?|optical|optometrists?|eye|eyes|eyecare|eyewear|care|vision|dental|dentist|dentists|practice|clinic|clinics|centre|center|surgery|health|healthcare|physio|physiotherapy|chiropractic|hearing|group|company|services|studio|shop|london)$/;
const words = (s: string) => s.toLowerCase().replace(/&/g, " ").match(/[\p{L}\p{N}]{2,}/gu)?.filter((w) => !COMMON.test(w)) ?? [];
/** Is this website about this business at all? */
export const mentions = (text: string, name: string) => {
  const w = words(name);
  return w.length ? w.some((x) => text.toLowerCase().includes(x)) : flat(text).includes(flat(name));
};
/** Words a website in that trade can't do without. A trade not listed here isn't checked. */
const TRADE_WORDS: [RegExp, RegExp][] = [
  [/optic|optom|eye/i, /optic|optom|optometr|\beyes?\b|eyewear|eye ?care|eye exam|eye test|glasses|spectacles|contact lens/i],
  [/dent|orthodon/i, /dentist|dental|\bteeth\b|\btooth\b|orthodont|hygienist/i],
  [/chiro/i, /chiropract/i],
  [/physio|physical/i, /physio|physical therap/i],
  [/podiat|chiropod/i, /podiat|chiropod/i],
  [/audio|hearing/i, /hearing|audiolog/i],
  [/derma/i, /dermatolog|\bskin\b/i],
  [/coach/i, /coach/i],
];
/** Is this website about a business in this trade? Open data sometimes gives a business someone else's website. */
export const fitsTrade = (text: string, trade: string) => {
  const rule = TRADE_WORDS.find(([t]) => t.test(trade));
  return !rule || rule[1].test(text);
};
/** Clearly someone else's website: enough of its text was read to tell, and none of it is about the trade. A site that gave
 *  little text (a holding page, one built by script) proves nothing, so a real business is never skipped for that. */
export const ENOUGH_TEXT = 500;
export const wrongTrade = (text: string, trade: string) => text.length >= ENOUGH_TEXT && !fitsTrade(text, trade);
/** The same business under another address or branch has a key in common. */
export const businessKeys = (l: { name: string; website: string; email: string; company: string }) =>
  [ownDomain(l.website), mailDomain(l.email), l.name.toLowerCase().replace(/\b(?:ltd|limited|llp|inc|llc|pllc|pc)\b|[^\p{L}\p{N}]/gu, ""), /\b(?:[A-Z]{2}\d{6}|\d{8})\b/.exec(l.company)?.[0] ?? ""].filter(Boolean);

/** How the website shows it belongs to a UK registered company, or undefined. Someone else's "Ltd" (the web designer's) doesn't count. */
export function companyOnSite(text: string, name: string): string | undefined {
  const t = text.replace(/\s+/g, " ").replace(/\b(?:website|site|design(?:ed)?|built|developed|created|powered|hosted|maintained) by [^.|•]{0,100}/gi, " ");
  const no =
    /\b(?:company|registered in (?:england|wales|scotland|northern ireland|great britain|the uk|the united kingdom))\b(?:(?!\bvat\b|\bcharity\b|\bsole\b)[^.;|]){0,70}?\b((?:SC|NI|OC|SO|NC)\d{6}|\d{8})\b/i.exec(t) ??
    /\b(?:company|registered) (?:registration )?(?:number|no)\b[.: ]{0,3}((?:SC|NI|OC|SO|NC)\d{6}|\d{7,8})\b/i.exec(t) ?? // many leave out the first 0
    /\b(?:Ltd|Limited|LLP)[,.( ]{1,3}(\d{8})\b/.exec(t);
  if (no) return `Company no. ${no[1].toUpperCase().padStart(8, "0")} (on their website)`;
  const mine = new Set(words(name));
  for (const m of text.matchAll(/((?:[\p{Lu}&][\p{L}\p{N}&'’.-]* +){1,6})(?:Ltd|Limited|LTD|LIMITED|LLP)\b/gu)) if (words(m[1]).some((w) => mine.has(w))) return `${m[0].replace(/\s+/g, " ").trim()} (on their website)`;
}

// ---------- when a business is open for email ----------
const ET = "America/New_York", CT = "America/Chicago", MT = "America/Denver", PT = "America/Los_Angeles";
const STATES: [string, string[]][] = [
  ["CT DE DC GA ME MD MA NH NJ NY NC OH PA RI SC VT VA WV", [ET]], ["FL IN KY MI TN", [ET, CT]], ["AL AR IL IA LA MN MS MO OK WI", [CT]], ["KS NE ND SD TX", [CT, MT]],
  ["CO MT NM UT WY", [MT]], ["ID OR", [MT, PT]], ["AZ", ["America/Phoenix"]], ["CA NV WA", [PT]], ["AK", ["America/Anchorage"]], ["HI", ["Pacific/Honolulu"]],
];
export const STATE_CODES = STATES.flatMap(([s]) => s.split(" "));
/** Every time zone the business may be in. A state with two zones, or an unknown state, has to suit all of them. */
const EU_ZONE: Record<string, string> = { PL: "Europe/Warsaw", IE: "Europe/Dublin", FR: "Europe/Paris", SE: "Europe/Stockholm", FI: "Europe/Helsinki", NO: "Europe/Oslo", PT: "Europe/Lisbon", EE: "Europe/Tallinn", LV: "Europe/Riga", HR: "Europe/Zagreb", SI: "Europe/Ljubljana", SK: "Europe/Bratislava", HU: "Europe/Budapest", LU: "Europe/Luxembourg" };
const PROVINCES: Record<string, string> = { BC: "America/Vancouver", AB: "America/Edmonton", SK: "America/Regina", MB: "America/Winnipeg", ON: "America/Toronto", QC: "America/Toronto", NB: "America/Halifax", NS: "America/Halifax", PE: "America/Halifax", NL: "America/St_Johns", YT: "America/Whitehorse", NT: "America/Yellowknife", NU: "America/Iqaluit" };
const AU_STATES: Record<string, string> = { NSW: "Australia/Sydney", ACT: "Australia/Sydney", VIC: "Australia/Melbourne", TAS: "Australia/Hobart", QLD: "Australia/Brisbane", SA: "Australia/Adelaide", NT: "Australia/Darwin", WA: "Australia/Perth" };
/** Canada, Australia and New Zealand: the province's or state's zone; an unknown one has to suit the country's far ends. */
const otherZones = (l: { country: string; region?: string }): string[] | undefined =>
  l.country === "NZ" ? ["Pacific/Auckland"]
    : l.country === "CA" ? (l.region && PROVINCES[l.region] ? [PROVINCES[l.region]] : ["America/Halifax", "America/Vancouver"])
    : l.country === "AU" ? (l.region && AU_STATES[l.region] ? [AU_STATES[l.region]] : ["Australia/Sydney", "Australia/Perth"]) : undefined;
export const zonesOf = (l: { country: string; region?: string }): string[] =>
  l.country === "UK" ? ["Europe/London"] : EU_ZONE[l.country] ? [EU_ZONE[l.country]] : otherZones(l) ?? STATES.find(([s]) => l.region && s.split(" ").includes(l.region))?.[1] ?? [ET, PT, "America/Anchorage", "Pacific/Honolulu"];
/** Monday to Friday, 9:00 to 16:00 there by default (Settings → Limits). */
const hourFormats = new Map<string, Intl.DateTimeFormat>(); // one per zone: making one is slow
export const officeHours = (now: number, zones: string[]) =>
  zones.every((timeZone) => {
    let f = hourFormats.get(timeZone);
    if (!f) hourFormats.set(timeZone, (f = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23" })));
    const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
    return !/^S/.test(p.weekday) && Number(p.hour) >= lim("outreach.officeStart") && Number(p.hour) < lim("outreach.officeEnd");
  });

// ---------- is every claim true? ----------
export const flat = (s: string) => s.toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
export interface Checked { n: number; aboutThem: "yes" | "no"; quote: string; offer: "yes" | "no"; offered: "yes" | "no"; haveIt: "yes" | "no" }
/** Judges the checker's answers: its quotes must really be on the website. Says what is wrong with each sentence, if anything. `ours`: a sentence of our own that claims nothing. */
export function faults(list: string[], got: Checked[], site: string, name: string, ours: number[] = []): (string | undefined)[] {
  const page = flat(site);
  return list.map((s, i) => {
    const c = got.find((x) => x.n === i + 1);
    if (!c) return `“${s}” wasn't checked`;
    if (ours.includes(i)) return c.haveIt === "yes" ? `“${s}” offers something their website shows they already have` : undefined;
    const digits = s.replaceAll(name, "").match(/\d+/g) ?? [];
    const states = /^(?:your|you(?:['’]re)?|they|their)\b/i.test(s) && !/\?$/.test(s); // says something about them, whatever the checker thinks
    if (c.aboutThem === "yes" || states) {
      const q = flat(c.quote);
      if (q.length < 8 || !page.includes(q)) return `“${s}” isn't on their website`;
      const n = digits.find((d) => !q.includes(d));
      if (n) return `“${s}” says ${n}, which isn't on their website`;
    } else if (digits.length) return `“${s}” has a number that isn't from their website`;
    if (c.offer === "yes" && c.offered !== "yes") return `“${s}” offers something that isn't on your list for this lead`;
    if (c.offer === "yes" && c.haveIt === "yes") return `“${s}” offers something their website shows they already have`;
  });
}
