// Which one service a lead is offered, and why: decided by what their website's code shows, not one offer for everyone
// (owner, 8 Dec 2026: every email pitched the same chat/WhatsApp idea, with no hook for their industry and none of the research).
// Signals are read with the pages (lead-site.ts), turned into plain notes the writer may quote and the fact check verifies,
// and matched to a catalogue of what the agency really delivers. Chat and booking are offered only when nothing on the site does it.
import type * as cheerio from "cheerio";
import type { Industry, Lead, Pitch, Service, Signals } from "../../../shared/company.ts";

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
export const SERVICES: Record<Service, { offer: string; does: string; about: string }> = {
  social: { offer: "Social media management", does: "plans, makes and posts their Instagram and Facebook content", about: "posting for your business on Instagram and Facebook" },
  reels: { offer: "Reels and short videos", does: "turns what the business already does into short videos ready to post", about: "short videos made from what you already do" },
  meta_ads: { offer: "Facebook and Instagram ads", does: "sets up Facebook and Instagram ads, with the pixel so each sale or booking is tracked, and makes the ads", about: "Facebook and Instagram ads" },
  analytics: { offer: "Google Analytics and ad tracking", does: "sets up Google Analytics and the Meta pixel so it's clear where customers come from", about: "seeing where customers come from" },
  shopify: { offer: "Shopify store improvements", does: "improves a Shopify store: product pages, reviews, speed and checkout", about: "a few changes to your Shopify store" },
  website: { offer: "Website refresh", does: "refreshes or rebuilds a website so it's secure, quick and easy to use on a phone", about: "refreshing your website" },
  local_seo: { offer: "Local search setup", does: "sets up the website and Google profile so the business shows up properly when people nearby search", about: "showing up when people nearby search" },
  automation: { offer: "AI tools for routine tasks", does: "sets up AI tools that take repeat work off a team, and looks after them so the team doesn't have to", about: "taking repeat work off your team" },
  lead_magnet: { offer: "Email signup with a free guide", does: "writes and designs a short guide people swap their email address for, and sets up the signup", about: "a free guide people swap their email for" },
  chat_booking: { offer: "Online booking with WhatsApp replies", does: "sets up online booking and quick WhatsApp replies to new enquiries", about: "online booking and quick WhatsApp replies" },
  white_label: { offer: "Social media content for your clients", does: "makes social media posts and reels for the agency's clients, under the agency's name, so it can take on more work without hiring", about: "social media content for your clients" },
  ebook: { offer: "A short e-book for your clients", does: "writes and designs a short e-book in the business's name, so the people they help can download it from their website", about: "a short e-book for your clients" },
  ai_partner: { offer: "AI tools for your clients", does: "builds and looks after AI automations for the agency's clients, under the agency's name or alongside it", about: "AI tools for your clients" },
};
/** Offered as a partner, never as a customer: firms that sell what we sell (owner, 8 Dec 2026). */
export const PARTNER: Service[] = ["white_label", "ai_partner"];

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

/** The ideas behind the email's middle sentence: a problem businesses of this kind have, said in the writer's own words, never as a fact about them. */
export const ANGLES: { id: string; industry: Industry | "any"; services: Service[]; idea: string }[] = [
  { id: "salon-look", industry: "salon", services: ["social", "reels"], idea: "A first-time client wants to see recent work before choosing a salon" },
  { id: "salon-after-hours", industry: "salon", services: ["chat_booking"], idea: "A booking request sent at night has to wait for the morning" },
  { id: "salon-ads", industry: "salon", services: ["meta_ads", "analytics"], idea: "Without tracking, it's hard to tell which local ad brought in a booking" },
  { id: "dental-friendly", industry: "dental", services: ["social", "reels"], idea: "Someone looking for a new dentist wants a feel for the practice before ringing" },
  { id: "dental-nervous", industry: "dental", services: ["lead_magnet"], idea: "Nervous patients may want to read up before they book" },
  { id: "dental-phone", industry: "dental", services: ["chat_booking"], idea: "Some patients would rather book online late in the evening than ring during the day" },
  { id: "dental-ads", industry: "dental", services: ["meta_ads", "analytics"], idea: "Ads for treatments like whitening only make sense when each enquiry can be traced" },
  { id: "dental-search", industry: "dental", services: ["local_seo"], idea: "Most new patients start by searching for a dentist nearby" },
  { id: "clinic-trust", industry: "clinic", services: ["social", "reels"], idea: "People like to see the faces and the place before booking with a clinic" },
  { id: "clinic-guide", industry: "clinic", services: ["lead_magnet"], idea: "Plenty of people read up on a problem for a while before choosing who to see" },
  { id: "clinic-booking", industry: "clinic", services: ["chat_booking"], idea: "An enquiry that comes in after closing can sit unanswered until the next day" },
  { id: "clinic-search", industry: "clinic", services: ["local_seo"], idea: "A clinic that doesn't show up well in local searches is easy to miss" },
  { id: "coach-proof", industry: "coach", services: ["social", "reels"], idea: "Clients choose a coach they feel they already know a little" },
  { id: "coach-list", industry: "coach", services: ["lead_magnet"], idea: "Most people who visit a coach's website aren't ready to book, and leave with no way to stay in touch" },
  { id: "coach-calls", industry: "coach", services: ["chat_booking"], idea: "Finding a time by email can take several messages" },
  { id: "trades-proof", industry: "trades", services: ["social", "reels"], idea: "Homeowners want to see finished jobs before asking for a quote" },
  { id: "trades-quotes", industry: "trades", services: ["chat_booking"], idea: "A quote request left until tomorrow may go to whoever answers first" },
  { id: "trades-ads", industry: "trades", services: ["meta_ads", "analytics"], idea: "Local ads for a trade are only worth it when it's clear which ones turned into jobs" },
  { id: "trades-search", industry: "trades", services: ["local_seo"], idea: "When something breaks, people search for someone nearby and call whoever comes up first" },
  { id: "food-look", industry: "restaurant", services: ["social", "reels"], idea: "Seeing the food can be a big part of choosing where to eat" },
  { id: "food-ads", industry: "restaurant", services: ["meta_ads"], idea: "Ads for a restaurant work best when they show the food to people close enough to come in" },
  { id: "food-search", industry: "restaurant", services: ["local_seo"], idea: "Plenty of people choose where to eat from a quick search on their phone" },
  { id: "shop-pixel", industry: "ecommerce", services: ["meta_ads", "analytics"], idea: "Without the Meta pixel, there's no telling which ads led to a sale" },
  { id: "shop-reviews", industry: "ecommerce", services: ["shopify"], idea: "Many shoppers look for reviews on a product page before they buy" },
  { id: "shop-list", industry: "ecommerce", services: ["lead_magnet"], idea: "Most store visitors leave without buying, and with no email signup there's no way to reach them again" },
  { id: "shop-video", industry: "ecommerce", services: ["reels", "social"], idea: "A short video can show how a product is used, which a photo doesn't" },
  { id: "agency-time", industry: "agency", services: ["automation"], idea: "Reports and admin eat into the time an agency team has for client work" },
  { id: "agency-own", industry: "agency", services: ["social", "reels"], idea: "Client work tends to push an agency's own social media to the bottom of the list" },
  { id: "startup-ai", industry: "startup", services: ["automation"], idea: "AI tools need someone to keep them working after they're set up" },
  { id: "startup-content", industry: "startup", services: ["social", "reels", "lead_magnet"], idea: "Posting regularly is hard for a small team with a product to build" },
  { id: "charity-donors", industry: "charity", services: ["social", "reels"], idea: "Supporters like to see what their donation helped do" },
  { id: "charity-list", industry: "charity", services: ["lead_magnet"], idea: "A supporter who visits once may not come back without a reason to leave their email" },
  { id: "agency-whitelabel", industry: "agency", services: ["white_label"], idea: "When the team is full, an agency has to turn content work away or squeeze it in" },
  { id: "webagency-ai", industry: "webagency", services: ["ai_partner"], idea: "Clients ask web teams about AI, and building it and looking after it is a job of its own" },
  { id: "finance-trust", industry: "finance", services: ["social", "reels"], idea: "People choosing an accountant or adviser want to know who they'll be dealing with" },
  { id: "finance-search", industry: "finance", services: ["local_seo"], idea: "Plenty of small business owners search for an accountant nearby" },
  { id: "finance-guide", industry: "finance", services: ["lead_magnet"], idea: "Business owners may want something useful to read before they pick an adviser" },
  { id: "any-whitelabel", industry: "any", services: ["white_label"], idea: "Extra content work is hard to take on without hiring" },
  { id: "any-aipartner", industry: "any", services: ["ai_partner"], idea: "Taking on AI work for clients usually means hiring for it" },
  { id: "any-social", industry: "any", services: ["social", "reels"], idea: "Keeping social media going every week is hard to fit around running the business" },
  { id: "any-ads", industry: "any", services: ["meta_ads", "analytics"], idea: "Ads are hard to judge when it isn't clear which ones brought customers" },
  { id: "any-list", industry: "any", services: ["lead_magnet"], idea: "Most visitors leave a website without any way to stay in touch" },
  { id: "any-site", industry: "any", services: ["website", "shopify"], idea: "A website that's slow or awkward on a phone can make people give up" },
  { id: "any-search", industry: "any", services: ["local_seo"], idea: "A business that doesn't show up well in local searches is easy to miss" },
  { id: "any-ai", industry: "any", services: ["automation"], idea: "Repeat admin takes up time that AI tools could handle" },
  { id: "any-booking", industry: "any", services: ["chat_booking"], idea: "An enquiry that waits for a reply may go somewhere else" },
  { id: "coach-ebook", industry: "coach", services: ["ebook"], idea: "People who aren't ready to book a coach often look for a guide or an example first" },
  { id: "coach-ebook-trust", industry: "coach", services: ["ebook"], idea: "A short guide lets someone get a feel for a coach's way of working before they get in touch" },
  { id: "any-hiring", industry: "any", services: [], idea: "Until someone starts in a new role, that work often falls to whoever has time" }, // only for an opening on their careers page
  { id: "any-ebook", industry: "any", services: ["ebook"], idea: "A free download gives a first-time visitor a reason to come back" },
];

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
  if (s.hiring?.service) return { ...pick(industry, [[s.hiring.service, 10, `Their careers page lists a ${s.hiring.role} opening, so the offer is to cover that work until they've hired`]], used, "customer"), angle: "any-hiring", role: s.hiring.role };
  // firms that sell what we sell get a partner offer, not a customer pitch (owner, 8 Dec 2026)
  if (industry === "agency") return pick(industry, [["white_label", 10, "A marketing or social media agency, so the offer is to do content work for their clients, not to sell to them directly"]], used, "partner");
  if (industry === "webagency") return pick(industry, [["ai_partner", 10, "A web or IT agency, so the offer is to build and look after AI tools for their clients, alongside them"]], used, "partner");
  const local = ["salon", "dental", "clinic", "restaurant", "trades", "finance"].includes(industry);
  const old = s.copyright && s.copyright <= new Date().getUTCFullYear() - 2 ? s.copyright : 0;
  // website health first: whatever else they need, an insecure or phone-unfriendly site comes before it
  if (s.https === false) c.push(["website", 9, "Their website doesn't use a secure connection (https), so browsers warn visitors it isn't safe"]);
  if (s.viewport === false) c.push(["website", 8, "Their home page isn't set up for phone screens, which is how many visitors will see it"]);
  if (old) c.push(["website", 4, `Their website's footer still says © ${old}, which can make visitors wonder if the business is still running`]);
  if (industry === "ecommerce") {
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
  return c.length ? pick(industry, c, used, "customer") : undefined;
}
function pick(industry: Industry, c: [Service, number, string][], used: ReturnType<typeof usedToday>, kind: Pitch["kind"]): Pitch {
  const top = Math.max(...c.map((x) => x[1]));
  const [service, , why] = c.filter((x) => x[1] >= top - 1).sort((a, b) => b[1] - a[1] + 2 * ((used.services.get(a[0]) ?? 0) - (used.services.get(b[0]) ?? 0)))[0];
  const fits = ANGLES.filter((a) => a.services.includes(service) && a.industry === industry);
  const angle = (fits.length ? fits : ANGLES.filter((a) => a.services.includes(service) && a.industry === "any")).sort((a, b) => (used.angles.get(a.id) ?? 0) - (used.angles.get(b.id) ?? 0))[0];
  return { service, offer: SERVICES[service].offer, why, industry, angle: angle.id, kind };
}
/** A coach found with an e-book idea gets the e-book, when their website has no free guide or signup of its own: the gap it fills. */
export function ebookPitch(l: Pick<Lead, "trade">, s: Signals, idea: string, used = usedToday([], "")): Pitch | undefined {
  if (s.newsletter || s.popup) return;
  return { ...pick(industryOf(l.trade, s), [["ebook", 10, "Their website has no free guide or email signup, so visitors who aren't ready to book leave with nothing of theirs to read"]], used, "customer"), idea };
}
export const angleIdea = (id: string) => ANGLES.find((a) => a.id === id)?.idea ?? "";
