// What Studio sells and the problems its emails talk about, as shipped. The owner edits both in Settings → Offers;
// these are the starting values and what "Reset to defaults" brings back (see catalog.ts).
import type { Industry, Service } from "../../../shared/company.ts";

/** result: one real result the owner can stand behind, said once they reply (owner, 14 Dec 2026). Never written by Studio: empty until the owner adds one. */
export type OfferText = { offer: string; does: string; about: string; result?: string };
export type Angle = { id: string; industry: Industry | "any"; services: Service[]; idea: string };

export const DEFAULT_SERVICES: Record<Service, OfferText> = {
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
  // white-label builds: agencies hand over overflow web, app and SaaS work under their own name (owner, 14 Dec 2026)
  dev_partner: { offer: "Web and app builds for your clients", does: "builds websites, web apps and mobile apps for the agency's clients under the agency's name, so it can say yes to build work without hiring developers", about: "web and app builds for your clients" },
  // AI video ads (owner, 17 Dec 2026): online stores already running Meta ads with few or no video ads; agencies get it white-label
  ai_video: { offer: "AI video ads", does: "makes short video ads for a store's products with AI, several different ones each month, without a shoot", about: "short video ads for your products" },
  video_partner: { offer: "AI video ads for your clients", does: "makes short AI video ads for the agency's clients under the agency's name, so it can sell video ads without a shoot or an editor", about: "video ads for your clients" },
};

/** The ideas behind the email's middle sentence: a problem businesses of this kind have, said in the writer's own words, never as a fact about them. */
export const DEFAULT_ANGLES: Angle[] = [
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
  { id: "agency-devpartner", industry: "agency", services: ["dev_partner"], idea: "Clients who like an agency's marketing often ask it for a website or an app too" },
  { id: "webagency-devpartner", industry: "webagency", services: ["dev_partner"], idea: "A busy month can bring more build work, like apps or client portals, than the team has hands for" },
  { id: "any-devpartner", industry: "any", services: ["dev_partner"], idea: "Taking on build work for clients usually means hiring developers for it" },
  { id: "any-aipartner", industry: "any", services: ["ai_partner"], idea: "Taking on AI work for clients usually means hiring for it" },
  { id: "shop-adfresh", industry: "ecommerce", services: ["ai_video"], idea: "Ads that run for weeks with the same picture tend to get tired, and a shoot for new ones takes time" },
  { id: "shop-advideo", industry: "ecommerce", services: ["ai_video"], idea: "A video ad can show a product moving and in use, which a still image can't" },
  { id: "agency-video", industry: "agency", services: ["video_partner"], idea: "Clients running ads keep needing new video ads, and each one usually means a shoot or an editor" },
  { id: "any-video", industry: "any", services: ["ai_video", "video_partner"], idea: "New video ads usually take a shoot and an editor" },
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
