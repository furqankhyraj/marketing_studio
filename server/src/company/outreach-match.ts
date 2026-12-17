// Which one service a lead is offered, and why: decided by what their website's code shows, not one offer for everyone
// (owner, 8 Dec 2026: every email pitched the same chat/WhatsApp idea, with no hook for their industry and none of the research).
// Signals are read with the pages (lead-site.ts), turned into plain notes the writer may quote and the fact check verifies,
// and matched to a catalogue of what the agency really delivers. Chat and booking are offered only when nothing on the site does it.
import type * as cheerio from "cheerio";
import type { Industry, Lead, Pitch, Service, Signals } from "../../../shared/company.ts";
import { angles, offerOf, offerOn } from "./catalog.ts";

// ---------- what the code shows ----------
const BOOKING: [RegExp, string][] = [
  [/calendly\.com/i, "Calendly"], [/acuityscheduling\.com|as\.me\//i, "Acuity"], [/squareup\.com\/appointments|square\.site\/book|app\.squareup\.com\/appointments/i, "Square Appointments"],
  [/booksy\.com/i, "Booksy"], [/fresha\.com/i, "Fresha"], [/vagaro\.com/i, "Vagaro"], [/zocdoc\.com/i, "Zocdoc"], [/nexhealth\.com/i, "NexHealth"], [/localmed\.com/i, "LocalMed"],
  [/mindbodyonline\.com|healcode\.com/i, "Mindbody"], [/setmore\.com/i, "Setmore"], [/simplybook\.(?:me|it)/i, "SimplyBook"], [/opentable\.(?:com|co\.uk)/i, "OpenTable"],
  [/resy\.com/i, "Resy"], [/sevenrooms\.com/i, "SevenRooms"], [/\.janeapp\.com|jane\.app/i, "Jane"], [/cliniko\.com/i, "Cliniko"], [/schedulicity\.com/i, "Schedulicity"],
  [/glossgenius\.com/i, "GlossGenius"], [/joinblvd\.com|boulevard\.io/i, "Boulevard"], [/styleseat\.com/i, "StyleSeat"], [/housecallpro\.com/i, "Housecall Pro"],
  [/clienthub\.getjobber\.com|getjobber\.com/i, "Jobber"], [/servicetitan\.com/i, "ServiceTitan"], [/timely\.(?:co\.nz|com)|gettimely\.com/i, "Timely"], [/phorest\.com/i, "Phorest"],
  [/dentally\.(?:co|com)/i, "Dentally"], [/practo\.com/i, "Practo"], [/tidycal\.com/i, "TidyCal"], [/youcanbook\.me/i, "YouCanBookMe"], [/zcal\.co|cal\.com\//i, "Cal.com"],
];
const REVIEWS: [RegExp, string][] = [
  [/judge\.me|judgeme/i, "Judge.me"], [/yotpo/i, "Yotpo"], [/stamped\.io/i, "Stamped"], [/loox\.(?:io|app)/i, "Loox"], [/okendo/i, "Okendo"], [/widget\.trustpilot\.com|trustpilot\.com\/review/i, "Trustpilot"],
  [/reviews\.io|reviews\.co\.uk/i, "REVIEWS.io"], [/elfsight\.com/i, "Elfsight reviews"], [/birdeye\.com/i, "Birdeye"], [/feefo/i, "Feefo"], [/junip/i, "Junip"],
];
const NEWSLETTER: [RegExp, string][] = [
  [/klaviyo/i, "Klaviyo"], [/list-manage\.com|mailchimp/i, "Mailchimp"], [/convertkit|ck\.page|kit\.com\/forms/i, "Kit"], [/mailerlite/i, "MailerLite"], [/omnisend/i, "Omnisend"],
  [/sendinblue|brevo/i, "Brevo"], [/constantcontact/i, "Constant Contact"], [/beehiiv/i, "beehiiv"], [/substack\.com/i, "Substack"],
];
const POPUPS: [RegExp, string][] = [[/privy\.com|widget\.privy/i, "Privy"], [/justuno/i, "Justuno"], [/optinmonster|omappapi/i, "OptinMonster"], [/sumo\.com|load\.sumo/i, "Sumo"], [/poptin/i, "Poptin"], [/wisepops/i, "Wisepops"], [/klaviyo\.com\/onsite|klaviyo-form/i, "Klaviyo forms"]];
const find = (list: [RegExp, string][], s: string) => list.find(([re]) => re.test(s))?.[1];
/** A profile link, not a share button or a post. */
function profile($: cheerio.CheerioAPI, host: RegExp): string | undefined {
  for (const a of $("a[href]").toArray()) {
    const href = ($(a).attr("href") ?? "").trim();
    if (!URL.canParse(href)) continue;
    const u = new URL(href);
    if (!host.test(u.hostname) || /sharer|share\.php|\/share|intent|\/p\/|\/reel\/|\/posts?\/|\/video\/|\/tr\?|plugins|dialog/i.test(u.pathname + u.search)) continue;
    const path = u.pathname.replace(/\/+$/, "");
    if (path && path.split("/").length <= 3) return `https://${u.hostname.replace(/^m\./, "www.")}${path}`;
  }
}
/** Reads one page's code into the signals so far: called before its scripts are removed. */
export function scan(s: Signals, html: string, $: cheerio.CheerioAPI, url = "") {
  s.pages++;
  const code = html.slice(0, 600_000);
  if (s.pages === 1) {
    s.https = url ? url.startsWith("https:") : undefined;
    s.viewport = !!$('meta[name="viewport" i]').attr("content");
    s.title = !!$("title").first().text().trim();
    s.description = !!$('meta[name="description" i]').attr("content")?.trim();
    s.h1 = !!$("h1").first().text().trim();
  }
  if (/schema\.org/i.test(code) && /"@type"\s*:\s*"(?:LocalBusiness|Organization|Dentist|MedicalBusiness|MedicalClinic|Restaurant|Store|HealthAndBeautyBusiness|HairSalon|BeautySalon|DaySpa|HomeAndConstructionBusiness|Plumber|Electrician|RoofingContractor|HVACBusiness|ProfessionalService|LegalService|Optician|Physician|AutoRepair|FoodEstablishment|CafeOrCoffeeShop|Bakery|NGO|Corporation)"/i.test(code)) s.schema = true;
  for (const m of $("footer").text().concat(" ", $("body").text().slice(-3000)).matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)) s.copyright = Math.max(s.copyright ?? 0, Number(m[1]));
  if ($("form").toArray().some((f) => $(f).find("textarea").length || ($(f).find("input[type=email],input[type=tel]").length && /contact|enquir|inquir|message|get in touch|quote/i.test($(f).text() + ($(f).attr("action") ?? "") + ($(f).attr("id") ?? ""))))) s.contactForm = true;
  s.analytics ??= /gtag\/js\?id=G-|gtag\(\s*['"]config['"]\s*,\s*['"]G-/i.test(code) ? "Google Analytics" : /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/.test(code) ? "Google Tag Manager" : /google-analytics\.com\/(?:analytics|ga)\.js|UA-\d{4,}-\d/.test(code) ? "Google Analytics" : undefined;
  s.popup ??= find(POPUPS, code);
  s.platform ??= /cdn\.shopify\.com|shopify\.theme|myshopify\.com/i.test(code) ? "Shopify"
    : /woocommerce/i.test(code) ? "WooCommerce"
    : /static\.wixstatic\.com|wix\.com\/|_wixCIDX/i.test(code) ? "Wix"
    : /static1?\.squarespace\.com|squarespace-cdn/i.test(code) ? "Squarespace"
    : /wp-content\/|wp-includes\//i.test(code) ? "WordPress" : undefined;
  if (s.platform === "WordPress" && /woocommerce/i.test(code)) s.platform = "WooCommerce";
  s.instagram ??= profile($, /(?:^|\.)instagram\.com$/i);
  s.facebook ??= profile($, /(?:^|\.)facebook\.com$/i);
  s.tiktok ??= profile($, /(?:^|\.)tiktok\.com$/i);
  if (/connect\.facebook\.net\/[^"']*fbevents\.js|fbq\(\s*['"]init/i.test(code)) s.pixel = true;
  const links = $("a[href],iframe[src],script[src],form[action]").toArray().map((x) => $(x).attr("href") ?? $(x).attr("src") ?? $(x).attr("action") ?? "").join(" ");
  s.booking ??= find(BOOKING, `${links} ${code}`);
  // a booking page of their own, or a booking button: counts as booking, so booking is never offered to a business that has it (master, 8 Dec 2026)
  s.booking ??= $("a[href]").toArray().some((a) => /\/(?:book|booking|book-?online|book-?now|appointments?|schedule|request-an-appointment)(?:[\/?#.]|$)/i.test(($(a).attr("href") ?? "").replace(/^https?:\/\/[^/]+/i, "")) || /^(?:book (?:online|now|an appointment|a visit|your (?:appointment|visit))|request an appointment|schedule (?:an appointment|a visit|online))$/i.test($(a).text().replace(/\s+/g, " ").trim())) ? "a booking page" : undefined;
  s.reviews ??= find(REVIEWS, code);
  s.newsletter ??= find(NEWSLETTER, code) ?? ($("input[type=email]").length && /newsletter|subscribe|sign up for|join our (?:mailing )?list/i.test($("form").text()) ? "an email signup form" : undefined);
  if ($("a[href]").toArray().some((a) => /\/(?:blog|news|articles|journal|insights)(?:\/|$)/i.test($(a).attr("href") ?? "") || /^(?:blog|news|articles|journal)$/i.test($(a).text().trim()))) s.blog = true;
}
export const noSignals = (): Signals => ({ at: new Date().toISOString(), pages: 0 });

/** What the code shows is there, in plain sentences, added below their website's text: the writer may quote them and the fact check verifies them like the text.
 * Only what is there: a missing feature may decide the offer, but never goes in the email, as the pages read may not show everything (master, 8 Dec 2026). */
export function notes(s: Signals, chat?: string): string {
  const social = [s.instagram && "Instagram", s.facebook && "Facebook", s.tiktok && "TikTok"].filter(Boolean) as string[];
  return [
    s.platform && `The website runs on ${s.platform}.`,
    social.length ? `The website links to their ${social.join(" and ")}.` : "",
    s.pixel ? "The website runs the Meta pixel." : "",
    s.metaAds?.active ? `The Meta Ad Library shows their Facebook page running ${s.metaAds.active} ad${s.metaAds.active === 1 ? "" : "s"} right now.` : "",
    chat ? `The website has a chat tool (${chat}).` : "",
    s.booking ? `The website takes bookings through ${s.booking}.` : "",
    s.reviews ? `The website shows reviews through ${s.reviews}.` : "",
    s.newsletter ? `The website has an email signup (${s.newsletter}).` : "",
    s.blog ? "The website has a blog or news section." : "",
    s.analytics ? `The website runs ${s.analytics}.` : "",
    s.contactForm ? "The website has a contact form." : "",
  ].filter(Boolean).map((x) => `- ${x}`).join("\n");
}
export const NOTES_HEAD = "What Studio saw in the website's code:";

// ---------- what we deliver ----------
/** Offered as a partner, never as a customer: firms that sell what we sell (owner, 8 Dec 2026). */
export const PARTNER: Service[] = ["white_label", "ai_partner", "dev_partner", "video_partner"];

const INDUSTRY: [RegExp, Industry][] = [
  [/coach|consult|mentor|therap(?:y|ist)|counsel/i, "coach"], [/salon|hair|beaut|nail|spa\b|barber|lash|brow|aesthetic/i, "salon"], [/dent|orthodont/i, "dental"],
  [/optic|optom|eye|vet|physio|chiro|clinic|osteo|podiat|pharm|medical|doctor/i, "clinic"],
  [/plumb|electric|roof|hvac|heating|builder|construct|contractor|landscap|garden|clean|paint|decorat|lock|handyman|pest|carpent|joiner|trade/i, "trades"],
  [/restaurant|caf[eé]|coffee|bakery|bar\b|pub\b|food|pizza|catering|takeaway|bistro/i, "restaurant"],
  [/accountan|accounting|bookkeep|payroll|\bhr\b|human resources|\bcpa\b|tax prep|tax advis/i, "finance"],
  [/web design|web develop|website design|software house|software development|it services|it support|it consult|managed services|digital agency|app develop/i, "webagency"],
  [/marketing|social media|advertising|\bpr\b|public relations|branding|content agency|creative agency|design studio|creative studio/i, "agency"],
  [/shop|store|boutique|e-?commerce|retail|clothing|jewel|gift|cosmetic/i, "ecommerce"],
  [/charit|non-?profit|foundation|trust\b|appeal/i, "charity"], [/startup|software|saas|\btech|app\b|\bai\b/i, "startup"],
];
export const industryOf = (trade: string, s?: Signals): Industry =>
  /fintech|\bbank|finastra|temenos|\bt24\b|lend(?:er|ing)|payments? (?:provider|processing|platform)/i.test(trade) ? "other" : // banks and fintech are never pitched as startups (they wait for the owner anyway)
  INDUSTRY.find(([re]) => re.test(trade))?.[1] ?? (s?.platform === "Shopify" || s?.platform === "WooCommerce" ? "ecommerce" : "other");


/** How often each service and angle was used in emails written today. */
export function usedToday(list: Lead[], day: string) {
  const services = new Map<string, number>();
  const angles = new Map<string, number>();
  for (const l of list) {
    if (!l.pitch || !(l.autoAt?.startsWith(day) || l.readyAt?.startsWith(day) || l.sentAt?.startsWith(day))) continue;
    services.set(l.pitch.service, (services.get(l.pitch.service) ?? 0) + 1);
    angles.set(l.pitch.angle, (angles.get(l.pitch.angle) ?? 0) + 1);
  }
  return { services, angles };
}

const APPOINTMENTS: Industry[] = ["salon", "dental", "clinic", "coach", "trades"];
/** Clinics, dentists, physios, chiropractors and opticians: no store or sales offers, even when the site runs WooCommerce (master, 8 Dec 2026). */
const CARE: Industry[] = ["clinic", "dental"];
/** The one service a real gap on their website justifies, and why, with what it costs them. Close calls go to the service used least today, so the day's emails differ.
 * No real gap: undefined, and the lead is held rather than given a made-up reason (master, 8 Dec 2026). */
export function match(l: Pick<Lead, "trade">, s: Signals, chat: string | undefined, used = usedToday([], "")): Pitch | undefined {
  const industry = industryOf(l.trade, s);
  const social = !!(s.instagram || s.facebook || s.tiktok);
  const care = CARE.includes(industry);
  const c: [Service, number, string][] = [];
  // an opening on their careers page beats every other signal: help with that work while they hire (owner, 8 Dec 2026)
  if (s.hiring?.service && offerOn(s.hiring.service)) return { ...pick(industry, [[s.hiring.service, 10, `Their careers page lists a ${s.hiring.role} opening, so the offer is to cover that work until they've hired`]], used, "customer"), angle: "any-hiring", role: s.hiring.role };
  // firms that sell what we sell get a partner offer, not a customer pitch (owner, 8 Dec 2026)
  if (industry === "agency") return pickOn(industry, [["white_label", 10, "A marketing or social media agency, so the offer is to do content work for their clients, not to sell to them directly"], ["dev_partner", 9, "A marketing or social media agency, so the offer is to build websites and apps for their clients under their name, not to sell to them directly"], ["video_partner", 10, "A marketing or social media agency, so the offer is to make AI video ads for their clients under their name, not to sell to them directly"]], used, "partner");
  if (industry === "webagency") return pickOn(industry, [["ai_partner", 10, "A web or IT agency, so the offer is to build and look after AI tools for their clients, alongside them"], ["dev_partner", 9, "A web or IT agency, so the offer is to take on their overflow build work (apps, portals, SaaS) under their name"]], used, "partner");
  const local = ["salon", "dental", "clinic", "restaurant", "trades", "finance"].includes(industry);
  const old = s.copyright && s.copyright <= new Date().getUTCFullYear() - 2 ? s.copyright : 0;
  // website health first: whatever else they need, an insecure or phone-unfriendly site comes before it
  if (s.https === false) c.push(["website", 9, "Their website doesn't use a secure connection (https), so browsers warn visitors it isn't safe"]);
  if (s.viewport === false) c.push(["website", 8, "Their home page isn't set up for phone screens, which is how many visitors will see it"]);
  if (old) c.push(["website", 4, `Their website's footer still says © ${old}, which can make visitors wonder if the business is still running`]);
  if (industry === "ecommerce") {
    // already paying for Meta ads, with few or no videos among them: AI video ads (owner, 17 Dec 2026)
    const ads = s.metaAds;
    if (ads && ads.active > 0 && ads.video <= 3) c.push(["ai_video", 10, `Their Facebook page is running ${ads.active} ad${ads.active === 1 ? "" : "s"} in the Meta Ad Library right now, ${ads.video ? `only ${ads.video}` : "none"} of them video`]);
    if (!s.pixel) c.push(["meta_ads", 9, `Their ${s.platform ?? "online"} store doesn't run the Meta pixel, so ads can't be traced to sales`]);
    if (s.platform === "Shopify" && !s.reviews) c.push(["shopify", 7, "Their Shopify store has no product reviews, and many shoppers look for them before buying"]);
    if (!s.newsletter && !s.popup) c.push(["lead_magnet", 6, "Their store has no email signup, so visitors who don't buy can't be reached again"]);
    if (!social) c.push(["social", 6, "Their store doesn't link to any social media, so shoppers have nowhere to see the products in use"]);
  } else {
    if (industry === "startup") c.push(["automation", 8, "A young tech company, which could save its team time with AI tools set up and looked after for them"]);
    if (!social) c.push(["social", care ? 6 : 8, "Their website doesn't link to any social media, so people checking them out can't see their recent posts from there"]);
    if (!care && !s.analytics && !s.pixel) c.push(["analytics", local ? 5 : 4, "Their website runs no Google Analytics, Tag Manager or Meta pixel, so there's no way to see where visitors come from"]);
    if (local && !s.schema) c.push(["local_seo", care ? 7 : s.description === false ? 7 : 5, s.description === false ? "Their home page has no search-result description and doesn't tell Google basic details like opening hours or address, which helps a business show up in nearby searches" : "Their website doesn't tell Google basic details like opening hours or address, which helps a business show up in nearby searches"]);
    if (!s.blog && !s.newsletter && ["coach", "clinic", "dental", "charity", "finance"].includes(industry)) c.push(["lead_magnet", 6, care ? "Their website has no patient guides, blog or email signup, so people reading up before they choose have nothing of theirs to read" : "Their website has no blog or email signup, so visitors who aren't ready yet leave with no way to hear from them again"]);
    if (APPOINTMENTS.includes(industry) && !s.booking && !chat) c.push(["chat_booking", 6, "Their website has no online booking or chat, so every booking takes a call or an email"]);
  }
  return pickOn(industry, c, used, "customer");
}
/** Picks among the offers switched on in Settings → Offers; none left means no pitch, so the lead is held rather than given an offer that's off. */
function pickOn(industry: Industry, c: [Service, number, string][], used: ReturnType<typeof usedToday>, kind: Pitch["kind"]): Pitch | undefined {
  const on = c.filter(([s]) => offerOn(s));
  return on.length ? pick(industry, on, used, kind) : undefined;
}
function pick(industry: Industry, c: [Service, number, string][], used: ReturnType<typeof usedToday>, kind: Pitch["kind"]): Pitch {
  const top = Math.max(...c.map((x) => x[1]));
  const [service, , why] = c.filter((x) => x[1] >= top - 1).sort((a, b) => b[1] - a[1] + 2 * ((used.services.get(a[0]) ?? 0) - (used.services.get(b[0]) ?? 0)))[0];
  const all = angles();
  const fits = all.filter((a) => a.services.includes(service) && a.industry === industry);
  const angle = (fits.length ? fits : all.filter((a) => a.services.includes(service) && a.industry === "any")).sort((a, b) => (used.angles.get(a.id) ?? 0) - (used.angles.get(b.id) ?? 0))[0];
  return { service, offer: offerOf(service).offer, why, industry, angle: angle?.id ?? "", kind };
}
/** A coach found with an e-book idea gets the e-book, when their website has no free guide or signup of its own: the gap it fills. */
export function ebookPitch(l: Pick<Lead, "trade">, s: Signals, idea: string, used = usedToday([], "")): Pitch | undefined {
  if (s.newsletter || s.popup) return;
  if (!offerOn("ebook")) return;
  return { ...pick(industryOf(l.trade, s), [["ebook", 10, "Their website has no free guide or email signup, so visitors who aren't ready to book leave with nothing of theirs to read"]], used, "customer"), idea };
}
export const angleIdea = (id: string) => angles().find((a) => a.id === id)?.idea ?? "";
