// The company portal: work board, agent team, approvals inbox and GitHub clone history (server/src/company/*).
import type { AudioReview } from "./types.ts";
export type TaskStatus = "todo" | "working" | "waiting" | "failed" | "done" | "cancelled"; // waiting = needs the owner
export const DEPARTMENTS = ["social", "support", "sales", "qa", "development", "finance", "hr", "operations", "general"] as const;
export type Department = (typeof DEPARTMENTS)[number];
export type RoleId = "researcher" | "strategist" | "copywriter" | "designer" | "reviewer" | "analyst";

export interface CalendarEntry {
  key: string;                  // p1, p2… stable through copy, design and review
  date: string;                 // YYYY-MM-DD (Studio timezone)
  time: string;                 // HH:MM
  pillar: string;
  idea: string;
  goal: string;
  cta: string;
}
export interface PostCopy {
  hook: string;
  caption: string;
  hashtags: string[];
  imageHeadline: string;
  imageText: string;
  sources: string;              // where the facts come from
}
export interface PostDesign {
  layout: "statement" | "split" | "photo";
  tone: "brand" | "dark" | "light";
  photoAssetId?: string;
  altText: string;
  assetId: string;
  imageUrl: string;
}
/** copy/design/review = which agent has it; approval = waiting for the owner; held = couldn't pass review. */
export type TeamPostState = "copy" | "design" | "review" | "approval" | "scheduled" | "held" | "dropped";
export interface TeamPost {
  key: string;
  plan: CalendarEntry;
  state: TeamPostState;
  fixes: number;                // times the reviewer sent it back
  note?: string;                // what to change (from the reviewer or the owner)
  copy?: PostCopy;
  design?: PostDesign;
  review?: string;
  postId?: string;              // the Studio post, made once review passes
}

/** Something only the owner can answer. The card shows this question and its two answers. */
export interface OwnerQuestion {
  question: string;
  about: string;                // the exact text the question is about
  link: string;                 // where to see it (http/https), or empty
  yes: string;                  // button labels
  no: string;                   // opens a box for the correction
  retry?: { taskId: string; key: string }; // a post the reviewer held back: yes = the team tries again, no = leave it out
}
export interface CompanyTask {
  id: string;
  title: string;
  detail: string;
  brandId?: string;
  department: Department;
  status: TaskStatus;
  kind: "task" | "social";      // social = the social team works through it
  agent?: RoleId;               // who has it now; undefined = the owner or nobody
  nextStep: string;
  postCount?: number;
  posts?: TeamPost[];
  repeat?: boolean;             // start the next plan when this one is finished
  planHash?: string;            // the strategy and calendar the owner approved
  ref?: string;                 // imported task code
  ask?: OwnerQuestion;
  answer?: string;              // what the owner said; the brand's agents read it from then on
  createdAt: string;
  updatedAt: string;
}
export interface CompanyEvent { id: number; taskId?: string; at: string; actor: string; text: string; kind: "info" | "done" | "handoff" | "approval" | "failed"; link?: string } // link: the page with what it is about
export interface CompanyDoc { id: string; taskId?: string; brandId: string; kind: string; version: number; text: string; by: string; at: string }
export interface CompanyRun {
  id: string;
  taskId: string;
  role: RoleId;
  status: "running" | "done" | "failed" | "stopped";
  model: string;
  startedAt: string;
  endedAt?: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  summary?: string;
  error?: string;
}
/** cant = can't be done. review = built, waiting for the owner, or approved but not live yet. */
export type IdeaStatus = "new" | "building" | "review" | "live" | "cant";
export interface Idea {
  id: string;
  text: string;
  status: IdeaStatus;
  own?: boolean;                // the developer job's own improvement
  notes?: string[];             // the owner's answers and requested changes
  result?: string;              // plain summary from the job
  branch?: string;
  commit?: string;
  tested?: string;
  question?: string;            // waits for the owner's answer
  approved?: { commit: string; by: string; at: string }; // "make it live", for this commit only
  readyAt?: string;
  check?: string;               // how the owner can see it working, in plain words
  link?: string;                // the Studio screen to look at, a path inside Studio
  liveAt?: string;              // when Studio was first seen running this commit (or the owner marked it live)
  at: string;
  updatedAt: string;
}
export interface CompanyRole { id: RoleId; name: string; does: string; department: Department; status: "idle" | "working" | "queued"; taskTitle?: string }

export interface ApprovalItem {
  source: string;
  id: string;
  brandId?: string;
  brandName?: string;
  kind: "publish" | "spend" | "message" | "delete" | "deploy" | "plan";
  title: string;
  text: string;                 // exactly what gets approved
  imageUrls: string[];
  when?: string;                // ISO: when it would happen
  warning?: string;
  goesTo?: string;              // posts: the channels it goes to when approved ("Instagram, YouTube Shorts (public)")
  contentHash: string;
  createdAt: string;
  detailUrl: string;
  canSendBack: boolean;
  about?: string;               // what this answers (an email someone sent): untrusted text
  draft?: string;               // the part of text the owner may edit first
  fileUrl?: string;             // a file to look at before approving, like the e-book's PDF
  audio?: AudioReview;          // reels: the audio reviewer's verdict on this render
  why?: { ok: boolean; text: string }; // posts: the viewer desire it speaks to + payoff, or a warning when it has none (understand the WHY)
}

export interface CompanyState {
  tasks: CompanyTask[];
  events: CompanyEvent[];
  roles: CompanyRole[];
  approvals: number;
  paused: boolean;
  blocked?: string;             // why agents can't run
  runsOn?: "subscription" | "api";
  spentToday: number;
  dailyLimit: number;
  queue: number;
  usage: ClaudeUsage;
}
/** What the agents used on Claude: runs and their cost at API prices, and the subscription's last limit. */
export interface ClaudeUsage {
  today: { what: string; runs: number; usd: number }[];
  days: { day: string; runs: number; usd: number }[]; // the last 7 days, oldest first
  limit?: { hitAt: string; until?: string; waiting: boolean };
  sinceLimit?: { runs: number; usd: number }; // used since the last limit was hit
}
export interface CompanySettings {
  paused: boolean;
  dailyLimit: number;
  email: string;
  emailReady: boolean;
  emailMissing: string[];
  emailError?: string;
  reportOn: boolean;            // the daily progress email
  reportTime: string;           // HH:MM, Studio timezone
  runsOn?: "subscription" | "api"; // what pays for the agents
  githubRepo: string;
  githubTokenSet: boolean;
  model: string;
  timezone: string;
}
/** new = not sorted yet; reply = a draft waits for the owner; stop = asked not to be emailed again. */
export type MailState = "new" | "reply" | "info" | "junk" | "stop" | "failed" | "sending" | "sent" | "skipped";
export interface Mail {
  id: string;
  state: MailState;
  at: string;
  date: string;
  from: string;
  name: string;
  replyTo?: string;             // only when it isn't the sender's own address
  subject: string;
  text: string;
  files: string[];              // attachment names; never opened
  messageId?: string;
  inReplyTo?: string;
  references: string[];
  why: string;
  tries: number;
  draft?: string;
  warning?: string;
  sentAt?: string;
  cost?: number;
  edited?: boolean;             // the owner changed the draft
  standing?: string;            // where their order stood when the draft was written
  lead?: { email: string; name: string }; // answers our first email to this lead
  auto?: boolean;               // the reply went out on its own: every check passed
  later?: boolean;              // passed every check, and goes out on its own in their working hours
}
/** A business we may write to. approved = waits for its turn to be sent; out = on the do-not-email list. */
export type LeadState = "new" | "drafted" | "approved" | "sending" | "sent" | "replied" | "out";
/** Outreach in stages. found: a business with an email, not yet ready to write to. checked: passed every check before writing. written: its email is written and checked. booked: it has a send time. fixing: its email failed a check and Studio is writing it again on its own, with the owner's rewrite instructions. held: waiting for the owner. dropped: Studio won't email it, with the reason. */
export type Stage = "found" | "checked" | "written" | "booked" | "sent" | "replied" | "fixing" | "held" | "dropped";
/** Which part of outreach moved the lead. */
export type StageBy = "Finder" | "Checker" | "Writer" | "Scheduler" | "Mailbox" | "You";
export interface StageStep { at: string; stage: Stage; by: StageBy; why?: string }
export interface Lead {
  id: string;
  state: LeadState;
  at: string;
  score: number;
  consentAsk?: boolean;         // Poland (CONSENT_FIRST): the first email only asked permission; no follow-ups
  country: string;              // "UK", "US" or a code in EU_SEND: the ones with rules
  trade: string;
  name: string;
  city: string;
  website: string;
  email: string;
  phone: string;
  company: string;              // UK: how we know it's a registered company (the Companies House register has the last word)
  stage?: Stage;                // where it is in outreach, kept up to date on every save
  log?: StageStep[];            // the stages it went through, newest last
  mx?: { at: string; ok?: boolean; tries?: number }; // its email domain has a mail server that exists: checked before any Claude run
  ukCheck?: { at: string; ok?: boolean; no?: string; tries?: number; why?: string }; // UK: the register check. ok = an active ltd, plc or llp: only then emailed automatically. ok false: the owner reads it and sends it, why says what the register showed
  region?: string;              // US state, like "OH": decides the time zone
  found: string;
  offer: string;
  jobs: string;
  source?: "research";          // found by Studio
  readAt?: string;              // when research last read their website
  want?: boolean;               // the owner asked for a draft
  edited?: boolean;             // the owner changed the email
  hook?: Hook;                  // the subject's style, while it is as drafted
  signals?: Signals;            // what Studio saw in their website's code when it last wrote to them
  pitch?: Pitch;                // the one offer those signals justified, and why: the timeline shows it
  tries?: number;
  subject?: string;
  body?: string;
  approved?: string;            // hash of the exact email the owner approved, or that passed the automatic check
  auto?: boolean;               // drafted, checked and sent without the owner
  autoAt?: string;              // when automatic sending took this lead
  heldAt?: string;              // the check kept it back for the owner
  heldWhy?: string;             // Studio's own reason at that moment; the warning is cleared once the owner acts
  readyAt?: string;             // written and checked ahead of time; subject and body hold the email
  sendAt?: string;              // when the ready email goes out, inside their office hours
  forDay?: string;              // the sending day it was written for (owner's time zone), for the daily cap on tries
  skip?: string;                // why it is never emailed automatically
  bouncedAt?: string;
  hardBounce?: boolean;         // the address doesn't exist or refused for good, not a full mailbox
  warning?: string;
  triedAt?: string;             // when sending last started
  sentAt?: string;
  sentText?: string;
  messageId?: string;
  proof?: string;               // the passage of their website that the email relies on
  follow?: boolean;             // the one follow-up was written
  first?: { sentAt: string; sentText: string }; // the first email, once there is a follow-up
  touch?: 2 | 3;                // which email in the thread this is: 2 on day 3, 3 on day 7 (owner, 8 Dec 2026)
  earlier?: { sentAt: string; sentText: string; angle?: string }[]; // the emails before it in the thread, oldest first
  touchAngle?: string;          // the problem idea this follow-up used
  threadIds?: string[];         // Message-IDs of the earlier emails, so replies to any of them are found and follow-ups thread
  reply?: { at: string; from: string; text: string };
  sale?: { at: string; paid: string }; // they bought something. paid: what, in the owner's words
  versions?: LeadVersion[];     // every version of the first email the owner rewrote with a note, oldest first: Studio's own first
  rewriting?: { at: string; by: string; note: string }; // a rewrite with the owner's note is running
  rewriteError?: string;        // why the last rewrite with a note didn't give a new version
  style?: FirstStyle;           // the A/B test of the first email's second line (owner, 14 Dec 2026)
  warmUntil?: string;           // warm-up: no first email before this; the owner likes and comments on their posts meanwhile (owner, 14 Dec 2026)
  warm?: { instagram?: string; facebook?: string; tiktok?: string }; // the profiles their website links to, to warm up on
  quality?: StoreFinding;       // a quality email: written about this one gap found on their store (owner, 24 Dec 2026)
  fix?: LeadFix;                // its email failed a check: Studio writes it again on its own, from another angle (owner, 15 Dec 2026: no approvals)
}
/** A gap found on an online store by code: a product the store puts first, with photos and no video. */
export interface StoreFinding { at: string; product: string; url: string; photos: number; about: string; from: "best sellers" | "home page"; other?: string; country?: string } // other: a product of theirs that has a video
/** One quality email as the tab shows it: the whole text, the product it is about, and where it is now. */
export interface QualityEmail { id: string; name: string; country: string; website: string; product: string; productUrl: string; subject: string; body: string; at: string; sendAt?: string; sentAt?: string; reply?: string }
/** A first email that failed the fact check or the wording check, waiting to be written again by Studio itself. */
export interface LeadFix { at: string; why: string; tries: number; fact?: string; ask?: string; angle?: string }
/** One version of an email: Studio's own, or one rewritten with a note (who asked, when, and the note word for word). */
export interface LeadVersion { at: string; by: string; note?: string; subject: string; body: string; unverified?: string[]; why?: string }
/** A kind of note the owner keeps giving the writer, counted across leads. Shown, never turned into a rule on its own. */
export interface Correction { kind: string; n: number; last: { note: string; at: string; leadId: string } }

/** Leads of this type get an e-book idea. Ticked in Outreach → Sending, Studio also finds them itself. */
export const COACHES = "Business coach";
/** The first email's second line: "ask", one easy question about how they work; "offer", an offer to send something useful on the topic. Used in turn: an A/B test. */
export type FirstStyle = "ask" | "offer";
export type Hook = "question" | "idea" | "local" | "customer";
/** What a lead's website code shows, read with its pages. Absent fields: not seen on the pages Studio read. */
export interface Signals {
  at: string;
  pages: number;                // how many of their pages Studio read
  platform?: "Shopify" | "WooCommerce" | "Wix" | "Squarespace" | "WordPress";
  instagram?: string;           // the profile their site links to
  facebook?: string;
  tiktok?: string;
  pixel?: boolean;              // the Meta pixel runs on their pages
  chat?: string;                // a chat assistant, like Tidio
  booking?: string;             // an online booking tool, like Calendly
  reviews?: string;             // a reviews widget, like Judge.me
  blog?: boolean;               // a blog or news section
  newsletter?: string;          // an email signup, like Klaviyo
  // website health, from their home page's code
  https?: boolean;              // it ended up on an https address
  viewport?: boolean;           // set up for phone screens
  title?: boolean;              // a page title
  description?: boolean;        // a meta description for search results
  h1?: boolean;                 // a main heading
  schema?: boolean;             // business details marked up for search engines (schema.org)
  copyright?: number;           // the newest year in a copyright line
  contactForm?: boolean;        // a form to get in touch, on any page read
  analytics?: string;           // Google Analytics or Tag Manager
  popup?: string;               // a signup or abandoned-cart popup tool, like Privy
  metaAds?: { at: string; active: number; video: number }; // their Facebook page's ads running now in the Meta Ad Library (ai_video leads, owner 17 Dec 2026)
  hiring?: { role: string; kind: "marketing" | "web" | "ads" | "support" | "finance"; url: string; seen: string; service?: Service }; // an opening on their own careers page: the strongest signal (owner, 8 Dec 2026)
}
export type Service = "social" | "reels" | "meta_ads" | "analytics" | "shopify" | "website" | "local_seo" | "automation" | "lead_magnet" | "chat_booking" | "white_label" | "ai_partner" | "dev_partner" | "ai_video" | "video_partner" | "ebook";
export type Industry = "coach" | "salon" | "dental" | "clinic" | "trades" | "restaurant" | "ecommerce" | "agency" | "webagency" | "finance" | "charity" | "startup" | "other";
export interface PitchStat { by: "offer" | "angle" | "segment" | "email" | "style"; key: string; label: string; sent: number; replied: number }
export interface Pitch { service: Service; offer: string; why: string; industry: Industry; angle: string; kind?: "customer" | "partner"; idea?: string; role?: string } // role: the opening on their careers page the email is about // idea: the e-book idea a coach was found with
export interface LeadDetail extends Lead { blocked?: string; text?: string; contentHash?: string }
/** A remote B2B opening on a Polish job board: the owner applies on the board with the drafted note (owner, 14 Dec 2026). */
export interface JobPost { id: string; at: string; url: string; title: string; company: string; board: string; pay?: string; skills: string[]; postedAt?: string; state: "new" | "applied" | "skipped"; appliedAt?: string; note?: string }
/** An agency founder's public LinkedIn profile, for the owner to connect with by hand; message: the first message to paste once they accept. */
export interface LinkedInPerson { id: string; at: string; url: string; name: string; headline: string; about: string; country: string; kind: string; state: "new" | "invited" | "accepted" | "replied" | "skipped"; message?: string; invitedAt?: string; acceptedAt?: string; repliedAt?: string }
/** Countries Studio finds, writes and sends to on its own. */
export const SEND_COUNTRIES = ["US", "UK", "CA", "AU", "NZ", "PL", "IE", "FR", "SE", "FI", "NO", "PT", "EE", "LV", "HR", "SI", "SK", "HU", "LU"] as const;
/** European countries where a first business email needs no prior consent (Fieldfisher's EU e-marketing table, Jan 2024). Poland, Germany, Austria, the Netherlands,
 *  Spain, Italy, Denmark, Belgium, Czechia and Switzerland need consent first, so they aren't here (owner, 14 Dec 2026). Studio writes to these only at a general
 *  company address such as info@: Ireland and Sweden allow it to companies, Finland, Norway and Portugal only to addresses that aren't a person's. */
export const EU_SEND = ["IE", "FR", "SE", "FI", "NO", "PT", "EE", "LV", "HR", "SI", "SK", "HU", "LU"] as const;
/** Countries that need consent before a business email: Studio sends one fixed email there that only asks permission, with no offer and
 *  no follow-up, and pitches only to those who say yes. A Warsaw court held a one-time request like this isn't marketing (II SA/Wa 1971/24,
 *  17 Jun 2025) (owner, 14 Dec 2026). */
export const CONSENT_FIRST = ["PL"] as const;
/** Canada (CASL), Australia (Spam Act, Schedule 2) and New Zealand (Unsolicited Electronic Messages Act): a business address the business
 *  published itself may get a business email about its work, unless a "no marketing" note is next to it. Studio takes addresses from their
 *  own website and leaves sites that say no sales emails. Quebec is left out: commercial email there must be in French (owner, 14 Dec 2026). */
export const PUBLISHED_OK = ["CA", "AU", "NZ"] as const;
export const COUNTRY_NAMES: Record<string, string> = { US: "United States", UK: "United Kingdom", CA: "Canada (not Quebec)", AU: "Australia", NZ: "New Zealand", PL: "Poland", IE: "Ireland", FR: "France", SE: "Sweden", FI: "Finland", NO: "Norway", PT: "Portugal", EE: "Estonia", LV: "Latvia", HR: "Croatia", SI: "Slovenia", SK: "Slovakia", HU: "Hungary", LU: "Luxembourg" };
export interface OutreachSettings {
  address: string;
  dailyLimit: number;
  auto: boolean;                // automatic sending: written first emails are booked and go out without the owner's approval
  autoWrite?: boolean;          // automatic writing: leads are found, checked and written even while sending is off (default on; owner, 8 Dec 2026)
  autoLimit: number;            // of those, a day
  quality?: boolean;            // quality emails: only online stores, a few a day, each about a real gap found on that store; everything else waits (owner, 24 Dec 2026)
  leadTarget?: number;          // new leads to find a day, UK and US together (default 1,000). Not a sending number
  autoTrades: string[];         // the types of business that covers. A new type needs the owner's approval for every email
  sample: string;               // one sentence about a sample e-book. Empty: Studio's own sample, once there is one
  prices: string;               // what e-books cost, for drafted replies
  payment?: string;             // how clients pay: the owner's own bank transfer details. Empty: replies leave a gap for them
  stopped?: string;             // why it switched itself off
  countries?: Record<string, number>; // first emails to write a day per country, e.g. { US: 40, UK: 40 }. Empty: every country Studio can send to, no split (owner, 14 Dec 2026)
  usStates?: string[];          // US leads only from these states (two-letter codes). Empty: every state
  fixNote?: string;             // rewrite instructions: how Studio writes again an email that failed a check. Empty: FIX_NOTE
}
/** The rewrite instructions Studio uses until the owner writes their own (Outreach → Sending). */
export const FIX_NOTE = "Write it again from a different angle: open with another plain fact that is copied almost word for word from their website (a service, treatment or page they name), never something you had to guess. Keep the second line an easy question about how they work today, with no pitch and nothing assumed. Short, simple words, like one person writing to another.";
/** One page of an e-book. `text` is plain text: "- " a list, "1. " steps, "[ ] " a box to tick, "### " a small heading, "> " a coloured box, ___ a line to write on, **bold**, [1] a source. */
export interface EbookPage {
  title: string;
  look: "chapter" | "light" | "dark" | "card"; // a chapter has a picture and is listed in the contents
  art: string;                  // what the picture shows
  text: string;
}
export interface Ebook {
  id: string;
  at: string;
  status: "writing" | "ready" | "failed";
  step?: string;                // what is happening while it's being written
  error?: string;
  sample?: boolean;             // Studio's own, sent to coaches who ask
  order?: { lead: string; name: string; to: string; subject: string; messageId?: string; references: string[]; tries: number; triedOn?: string; attemptAt?: string; sentAt?: string; declined?: boolean }; // a coach said yes to it by email
  website: string;              // the coach's
  topic: string;
  colors: { main: string; accent: string };
  coach: { name: string; business: string; place: string; about: string; link: string; photo?: string }; // empty ones are shown as placeholders
  title: string;
  subtitle: string;
  place: string;
  ending: string;               // the heading over the coach's details
  pages: EbookPage[];
  sources: { title: string; url: string; quote: string }[]; // the quote was on the page when the book was written
  readAt?: string;
  check: string[];              // what the last check was unsure about
}
/** One day of outreach. found → usable → written → booked is the day's yield: where the leads found turn into emails (owner, 9 Dec 2026). */
export interface OutreachDay {
  day: string;
  found: number;   // new leads the Finder kept
  usable: number;  // of those, still fine to email (not refused by a check)
  written: number; // emails the Writer wrote that day
  dropped: number; // leads the Writer looked at that day and dropped without writing
  booked: number;  // of the written ones, booked for a send time (or already sent) by Studio
  sent: number; held: number; replies: number; sales: number;
}
/** The day's sending goal against what is booked and sent (Settings → Limits → Emails sent a day). */
export interface OutreachGoal {
  goal: number;
  sent: number;       // sent today
  booked: number;     // booked to go out later today
  ahead: { day: string; booked: number }[]; // today (sent too) and the 'Keep booked ahead' days after it
  sendCap: number;    // today's send limit (Outreach → Sending)
  leadsLeft: number;  // leads still to write to
  refillBelow: number;
  budgetEmails?: number; // about how many emails today's Claude budget still covers, when it won't reach the goal
}
/** Automatic emails written ahead of time, and when they go out. */
export interface OutreachQueue {
  day: string;
  target: number;
  drafting: number;
  step?: string;           // what writing is doing now
  idle?: { at: string; why: string }; // why nothing was written at the last turn
  ready: number;           // written and checked, no send time yet
  scheduled: number;
  scheduledToday: number;
  sentToday: number;
  held: number;
  heldWhy: { why: string; n: number }[];
  failed: number;
  bounced: number;
  next: { id: string; at: string; name: string; trade: string; country: string }[];
  written: { id: string; at: string; name: string; trade: string; country: string }[]; // written and checked, no send time: shown while sending is off
  waiting?: { why: string; until: string }; // writing more waits for a usage limit or the budget
  stopped?: string;                          // why nothing is going out right now
}
export interface OutreachView {
  leads: (Lead & { blocked?: string })[];
  total: number;                // that match the filters
  counts: Partial<Record<LeadState, number>>;
  noEmail: number;
  sales: number;
  replies: { id: string; name: string; text: string; at: string }[]; // waiting for the owner's answer
  days: OutreachDay[];
  usable: number;               // left for automatic sending
  leadsToday: { found: number; filled: number; visits: number; target: number }; // new leads found today, older ones completed, websites read
  goal: OutreachGoal;
  redo: number;                 // waiting drafts it could write again
  hooks: { hook: Hook; sent: number; replied: number }[]; // replied leaves out those who opted out
  pitches: PitchStat[];         // replies by offer, angle, kind of business and email in the thread (owner, 8 Dec 2026)
  countries: string[];
  trades: string[];
  settings: OutreachSettings;
  sentToday: number;
  problem?: string;             // why nothing can be sent
  ukManual: UkManual[];         // UK emails the register didn't confirm, written and checked, for the owner to read and send
  quality: QualityEmail[];      // quality emails, newest first: the Quality emails tab (owner, 25 Dec 2026)
  fintech: UkManual[];          // bank and fintech emails, written and checked, for the owner to read and send (owner, 15 Dec 2026)
  board: BoardColumn[];         // the pipeline board: each stage, its count and its newest leads
  health: AgentHealth[];        // how each part is doing, with its recent items and errors
  corrections: Correction[];    // what the owner keeps correcting in rewrites, most often first
}
/** A column of the board. "sent" counts today's only; the rest count every lead in that stage now. */
export interface BoardColumn { stage: Stage; n: number; top: { id: string; name: string; place: string; at?: string; note?: string }[] }
export interface AgentHealth { agent: "Finder" | "Checker" | "Writer" | "Scheduler"; state: "working" | "waiting" | "stopped"; line: string; recent: { id: string; name: string; stage: Stage; why?: string; at: string }[]; errors: { at: string; text: string; id?: string; name?: string }[]; retry?: boolean /* the Writer offers "Try again now" */ }
/** A card in "UK Manual Review and Send". */
export interface UkManual { id: string; name: string; email: string; website: string; why: string; subject: string; body: string; text: string; contentHash: string; state: LeadState; warning?: string; versions?: LeadVersion[]; rewriting?: Lead["rewriting"]; rewriteError?: string }
export interface MailSettings {
  address: string;
  name: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  signature: string;
  sites: string[];              // websites the drafts may take facts from
  brandId?: string;             // and this brand's approved knowledge base
  passwordSet: boolean;
  older: number;                // unread email from before connecting
  checkedAt?: string;
  error?: string;
}
export interface MailView { settings: MailSettings; mail: Mail[]; noEmail: { address: string; reason: string; at: string }[] }
export interface CloneHistory { repo: string; tokenSet: boolean; lastSyncAt?: string; lastError?: string; days: { day: string; count: number; uniques: number }[] }
export interface ImportPreview { tasks: { ref?: string; title: string; detail: string; section: string; exists: boolean }[]; skipped: { reason: string; count: number }[] }

declare module "./types.ts" {
  interface Post {
    companyTaskId?: string;     // made by the agent team: only publishes with the owner's approval of this exact version
    ownerApproval?: { hash: string; by: string; at: string };
  }
}
/** Every business the Finder read, lead or not, for the Market data view (owner, 8 Dec 2026). */
export interface MarketView {
  total: number;                // that match the filter
  all: number;                  // kept in all
  withEmail: number;            // matching ones with an email on their own site that aren't leads yet
  rows: { key: string; name: string; trade: string; place: string; country: string; website: string; email: boolean; platform?: string; why?: string; leadId?: string; at: string; hiring?: { role: string; url: string } }[];
  countries: { k: string; n: number }[];
  trades: { k: string; n: number }[];
  platforms: { k: string; n: number }[];
  signals: { key: string; label: string; has: number; no: number }[];
}
