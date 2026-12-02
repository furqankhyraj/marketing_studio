// Per-brand knowledge base for automatic answers (answers.ts).
//  - Site facts come from the brand's website. Shopify stores expose public JSON: /meta.json (name, city, currency,
//    money format, ships-to countries) and /products.json (titles, prices, compare-at prices, sizes, variants,
//    availability, descriptions), plus policy pages (/policies/{refund,shipping,terms-of-service,privacy,contact
//    information}-policy) and the pages in /sitemap.xml. Other sites: the home page and up to 5 internal pages.
//  - Owner facts / FAQ are typed by the owner.
//  - Nothing is used until the owner approves this exact content in the dashboard (contentHash over facts + guidance);
//    any edit needs approval again.
//  - A scheduled re-scrape never changes approved facts silently: differences are kept as `pending`, and approved
//    facts that changed or disappeared on the site are not used until the owner reviews them.
import { nanoid } from "nanoid";
import type { KbFact, KnowledgeBase } from "../../shared/types.ts";
import { nowIso } from "./config.ts";
import * as db from "./db.ts";
import { textsHash, normalizeText } from "./engage-core.ts";
import { diffFacts, factsHash, htmlToText, productFact, storeFact, textFacts, type ShopifyMeta, type ShopifyProduct } from "./answer-core.ts";
import { normalizeUrl, scrapeSite } from "./scrape.ts";

const httpErr = (status: number, msg: string) => Object.assign(new Error(msg), { status });

db.db.exec("CREATE TABLE IF NOT EXISTS knowledge_base (brand_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT)");

export function getKb(brandId: string): KnowledgeBase {
  const r = db.canSeeBrand(brandId) ? (db.db.prepare("SELECT data FROM knowledge_base WHERE brand_id = ?").get(brandId) as { data: string } | undefined) : undefined;
  return r ? (JSON.parse(r.data) as KnowledgeBase) : { brandId, facts: [], updatedAt: nowIso() };
}
function saveKb(kb: KnowledgeBase): KnowledgeBase {
  kb.updatedAt = nowIso();
  db.db.prepare("INSERT OR REPLACE INTO knowledge_base(brand_id, data, updated_at) VALUES(?, ?, ?)").run(kb.brandId, JSON.stringify(kb), kb.updatedAt);
  return kb;
}

const guidanceOf = (brandId: string) => db.getBrand(brandId)?.engage?.answers?.guidance ?? "";
// Learned FAQ entries (answers the owner gave, or found on the website at question time) are approved one by one, so
// a new entry never takes the rest of the knowledge base offline; they're left out of the knowledge base's own hash.
// Shopify facts are left out too: they're the store's own data and update without re-approval (owner, 2026-12-02);
// approving the knowledge base approves using them.
const core = (kb: KnowledgeBase) => kb.facts.filter((f) => !f.learned && f.source !== "shopify");
const shopFacts = (kb: KnowledgeBase) => kb.facts.filter((f) => f.source === "shopify");
export const kbHash = (kb: KnowledgeBase) => factsHash(core(kb), guidanceOf(kb.brandId) + (shopFacts(kb).length ? "\u0000shopify" : ""));
export const kbApproved = (kb: KnowledgeBase) => !!kb.approval && (core(kb).length > 0 || shopFacts(kb).length > 0) && kb.approval.contentHash === kbHash(kb);
export const factHash = (f: KbFact) => textsHash([f.title, f.text, f.url ?? ""]);
export const factApproved = (f: KbFact) => !!f.learned && !!f.approval && f.approval.contentHash === factHash(f);

/** Facts the answerer may use right now: the approved knowledge base minus anything a re-scrape found changed or gone, plus approved FAQ entries. */
export function usableFacts(kb: KnowledgeBase): KbFact[] {
  const blocked = new Set([...(kb.pending?.changed ?? []), ...(kb.pending?.removed ?? [])]);
  const base = kbApproved(kb) ? [...core(kb).filter((f) => !blocked.has(f.id)), ...shopFacts(kb)] : [];
  return [...base, ...kb.facts.filter(factApproved)];
}

const clipQ = (q: string, n: number) => (q.length > n ? `${q.slice(0, n - 1)}…` : q);
/**
 * Save a question and its answer as a FAQ entry, so the same question in any wording is answered next time. `by` set
 * = approved now (the owner answered in the dashboard, or the website clearly said it); unset = waits for approval.
 * The same question (normalized) updates the existing entry.
 */
export function addLearned(brandId: string, o: { question: string; answer: string; from: "owner" | "website"; urls?: string[]; by?: string }): KbFact {
  const kb = getKb(brandId);
  const question = o.question.trim().slice(0, 500);
  const fact: KbFact = {
    id: `faq:${nanoid(8)}`,
    kind: "faq",
    source: "owner",
    title: `Q: ${clipQ(question.replace(/\s+/g, " "), 150)}`,
    text: `Question: ${question}\nAnswer: ${o.answer.trim().slice(0, 1500)}`,
    url: o.urls?.[0],
    learned: { from: o.from, question, at: nowIso(), ...(o.urls?.length ? { urls: o.urls.slice(0, 5) } : {}) },
  };
  const same = kb.facts.findIndex((f) => f.learned && normalizeText(f.learned.question) === normalizeText(question));
  if (same >= 0) fact.id = kb.facts[same].id;
  if (o.by) fact.approval = { by: o.by, at: nowIso(), contentHash: factHash(fact) };
  if (same >= 0) kb.facts[same] = fact;
  else kb.facts.push(fact);
  saveKb(kb);
  db.logEvent({ brandId, action: "kb_faq_learned", actor: o.from === "website" ? "system" : undefined, detail: { factId: fact.id, from: o.from, approved: !!o.by, question: clipQ(question, 200) } });
  return fact;
}
export function approveFact(brandId: string, factId: string, by: string): KnowledgeBase {
  const kb = getKb(brandId);
  const f = kb.facts.find((x) => x.id === factId);
  if (!f?.learned) throw httpErr(404, "FAQ entry not found");
  f.approval = { by, at: nowIso(), contentHash: factHash(f) };
  db.logEvent({ brandId, action: "kb_faq_approved", detail: { factId, by } });
  return saveKb(kb);
}

// ---------- live read of the website at question time ----------
const LIVE_TTL_MS = 30 * 60_000;
const liveCache = new Map<string, { at: number; facts: KbFact[] }>();
/** The website's facts right now (cached 30 minutes per site), ids prefixed "live:". Never approved, never stored. */
export async function liveFacts(brandId: string): Promise<KbFact[]> {
  const b = db.getBrand(brandId);
  const site = getKb(brandId).siteUrl || b?.website || (b?.shopify?.primaryDomain ?? "");
  if (!site) return [];
  const key = `${brandId}|${normalizeUrl(site)}`;
  const hit = liveCache.get(key);
  if (hit && Date.now() - hit.at < LIVE_TTL_MS) return hit.facts;
  const { shopifyConnected, shopifyFacts } = await import("./shopify.ts");
  const fromShop = b && shopifyConnected(b);
  const facts = (fromShop ? await shopifyFacts(brandId) : await scrapeFacts(site)).map((f) => ({ ...f, id: `live:${f.id}` }));
  liveCache.set(key, { at: Date.now(), facts });
  return facts;
}
export const clearLiveCache = () => liveCache.clear();

// ---------- scraping ----------
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"; // as scrape.ts
async function getText(url: string, timeoutMs = 15_000): Promise<{ status: number; text: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: "follow", headers: { "User-Agent": UA, Accept: "application/json,text/html;q=0.9,*/*;q=0.8" } });
    return { status: r.status, text: r.ok ? (await r.text()).slice(0, 5_000_000) : "" };
  } finally {
    clearTimeout(t);
  }
}
async function getJson<T>(url: string): Promise<{ status: number; data?: T }> {
  try {
    const r = await getText(url);
    return { status: r.status, data: r.text ? (JSON.parse(r.text) as T) : undefined };
  } catch {
    return { status: 0 };
  }
}
const pageMain = (html: string) => {
  const m = html.match(/<main[\s\S]*?<\/main>/i) ?? html.match(/<body[\s\S]*?<\/body>/i);
  return htmlToText((m?.[0] ?? html).replace(/<(header|footer|nav|form)[\s\S]*?<\/\1>/gi, " "));
};
const titleOf = (html: string, fallback: string) => htmlToText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? fallback).split("\n")[0].slice(0, 120);

const POLICIES = ["refund-policy", "shipping-policy", "terms-of-service", "privacy-policy", "contact-information"];
const SKIP_POLICY_TEXT = new Set(["privacy-policy"]); // long legal text that answers nothing customers ask

/** Read the site and return its facts. Throws when nothing could be read. */
export async function scrapeFacts(site: string): Promise<KbFact[]> {
  const base = normalizeUrl(site).replace(/\/+$/, "");
  const metaRes = await getJson<ShopifyMeta & { myshopify_domain?: string }>(`${base}/meta.json`);
  const isShopify = !!metaRes.data?.myshopify_domain;
  const productsRes = await getJson<{ products: ShopifyProduct[] }>(`${base}/products.json?limit=250`);
  const products = productsRes.data;
  // a Shopify store whose product feed is blocked (bot protection / rate limit): fail, keep the KB as it is, rather
  // than fall back to a thin home-page scrape that would look like every product disappeared
  if (isShopify && !products?.products) throw new Error(`The store's product feed didn't load (HTTP ${productsRes.status || "error"}${productsRes.status === 403 || productsRes.status === 429 ? ": bot protection or rate limit, try again later" : ""})`);
  if (products?.products) {
    const meta: ShopifyMeta = metaRes.data ?? {};
    const facts: KbFact[] = [];
    const s = storeFact(meta, base);
    if (s) facts.push(s);
    for (const p of products.products.slice(0, 250)) facts.push(productFact(p, meta, base));
    for (const h of POLICIES) {
      if (SKIP_POLICY_TEXT.has(h)) continue;
      try {
        const r = await getText(`${base}/policies/${h}`);
        const text = r.text ? pageMain(r.text) : "";
        if (text.length > 40) facts.push(...textFacts(`policy:${h}`, h === "contact-information" ? "contact" : "policy", titleOf(r.text, h), text, `${base}/policies/${h}`));
      } catch {
        /* missing policy */
      }
    }
    const sitemap = await getText(`${base}/sitemap.xml`).catch(() => ({ text: "" }));
    const pagesMap = sitemap.text.match(/<loc>([^<]*sitemap_pages[^<]*)<\/loc>/)?.[1]?.replace(/&amp;/g, "&");
    const pageUrls = pagesMap ? [...(await getText(pagesMap).catch(() => ({ text: "" }))).text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).slice(0, 15) : [];
    if (!pageUrls.some((u) => /\/pages\/contact\b/.test(u))) pageUrls.push(`${base}/pages/contact`);
    for (const u of pageUrls) {
      try {
        const r = await getText(u);
        const text = r.text ? pageMain(r.text) : "";
        const handle = u.split("/pages/")[1]?.replace(/[?#].*/, "") || u;
        if (text.length > 40) facts.push(...textFacts(`page:${handle}`, /contact/i.test(handle) ? "contact" : "page", titleOf(r.text, handle), text, u));
      } catch {
        /* skip page */
      }
    }
    return facts;
  }
  const s = await scrapeSite(base);
  if (!s.ok) throw new Error(s.error ?? "Couldn't read the website");
  const facts: KbFact[] = [];
  if (s.description || s.title) facts.push({ id: "store", kind: "store", source: "site", title: s.siteName ?? s.title ?? base, text: [s.title, s.description, `Website: ${base}`].filter(Boolean).join("\n"), url: base });
  facts.push(...textFacts("page:site", "page", s.title ?? base, s.text, base).slice(0, 10));
  return facts;
}

/**
 * Re-read the website. A KB that was never approved just takes the new facts (it's a draft). An approved KB keeps
 * its facts; differences go to `pending` and changed/removed facts stop being used until the owner reviews them.
 */
export async function refreshKb(brandId: string, site?: string): Promise<KnowledgeBase> {
  const b = db.getBrand(brandId);
  if (!b) throw httpErr(404, "Brand not found");
  const { shopifyConnected, syncShopify } = await import("./shopify.ts");
  if (shopifyConnected(b) && !site) {
    await syncShopify(brandId).catch((e) => {
      const kb = getKb(brandId);
      kb.scrapeError = `Shopify: ${String(e?.message ?? e).slice(0, 280)}`;
      saveKb(kb);
    });
    return getKb(brandId);
  }
  const kb = getKb(brandId);
  const url = site?.trim() || kb.siteUrl || b.website;
  if (!url) throw httpErr(400, "The brand has no website: add it on the brand first");
  kb.siteUrl = normalizeUrl(url).replace(/\/+$/, "");
  let fresh: KbFact[];
  try {
    fresh = await scrapeFacts(kb.siteUrl);
  } catch (e: any) {
    kb.scrapeError = String(e?.message ?? e).slice(0, 300);
    kb.scrapedAt = nowIso();
    return saveKb(kb);
  }
  kb.scrapeError = undefined;
  const at = nowIso();
  const owner = kb.facts.filter((f) => f.source === "owner");
  if (!kb.approval) {
    kb.facts = [...fresh, ...owner];
    kb.pending = undefined;
  } else {
    const d = diffFacts(kb.facts, fresh);
    if (d.added.length || d.changed.length || d.removed.length) {
      kb.pending = { facts: fresh, scrapedAt: at, ...d };
      db.logEvent({ brandId, action: "kb_changes_found", actor: "system", detail: { added: d.added.length, changed: d.changed.length, removed: d.removed.length } });
    } else kb.pending = undefined;
  }
  kb.scrapedAt = at;
  return saveKb(kb);
}

/** The owner takes the re-scraped facts. The KB then needs approval again (its content changed). */
export function acceptPending(brandId: string): KnowledgeBase {
  const kb = getKb(brandId);
  if (!kb.pending) throw httpErr(409, "No website changes to review");
  kb.facts = [...kb.pending.facts, ...kb.facts.filter((f) => f.source === "owner")];
  kb.pending = undefined;
  db.logEvent({ brandId, action: "kb_changes_accepted" });
  return saveKb(kb);
}
export function discardPending(brandId: string): KnowledgeBase {
  const kb = getKb(brandId);
  kb.pending = undefined; // the old approved facts are used again in full
  db.logEvent({ brandId, action: "kb_changes_discarded" });
  return saveKb(kb);
}

const KINDS = new Set(["product", "policy", "page", "contact", "store", "faq"]);
/** Add or edit an owner fact (FAQ answer, sale terms, delivery times…), or edit/remove any fact. */
export function upsertFact(brandId: string, body: any): KnowledgeBase {
  const kb = getKb(brandId);
  const title = String(body?.title ?? "").trim().slice(0, 160);
  const text = String(body?.text ?? "").trim().slice(0, 3000);
  if (!title || !text) throw httpErr(400, "title and text are required");
  const kind = KINDS.has(body?.kind) ? body.kind : "faq";
  const url = typeof body?.url === "string" && /^https?:\/\//.test(body.url.trim()) ? body.url.trim().slice(0, 500) : undefined;
  const id = typeof body?.id === "string" && body.id ? body.id : undefined;
  if (id) {
    const i = kb.facts.findIndex((f) => f.id === id);
    if (i < 0) throw httpErr(404, "Fact not found");
    // an edited site fact becomes the owner's: a re-scrape won't overwrite it; an edited FAQ entry needs approval again
    kb.facts[i] = { ...kb.facts[i], title, text, url, kind, ...(kb.facts[i].source !== "owner" ? { id: `owner:${nanoid(8)}`, source: "owner" as const } : {}), ...(kb.facts[i].learned ? { approval: undefined } : {}) };
  } else kb.facts.push({ id: `owner:${nanoid(8)}`, kind, source: "owner", title, text, url });
  if (kb.facts.length > 400) throw httpErr(400, "Too many facts");
  db.logEvent({ brandId, action: id ? "kb_fact_edited" : "kb_fact_added", detail: { title } });
  return saveKb(kb);
}
export function removeFact(brandId: string, factId: string): KnowledgeBase {
  const kb = getKb(brandId);
  const before = kb.facts.length;
  kb.facts = kb.facts.filter((f) => f.id !== factId);
  if (kb.facts.length === before) throw httpErr(404, "Fact not found");
  db.logEvent({ brandId, action: "kb_fact_removed", detail: { factId } });
  return saveKb(kb);
}

/**
 * Replace the website facts with Shopify's (source of truth when connected). Owner facts and learned FAQ entries are
 * kept. Changes apply at once and are logged; returns how many facts were added, changed or removed.
 */
export function applyShopifyFacts(brandId: string, fresh: KbFact[]): number {
  const kb = getKb(brandId);
  const before = new Map(kb.facts.filter((f) => f.source === "shopify").map((f) => [f.id, `${f.title}\n${f.text}\n${f.url ?? ""}`]));
  const after = new Map(fresh.map((f) => [f.id, `${f.title}\n${f.text}\n${f.url ?? ""}`]));
  const changed = [...after].filter(([id, t]) => before.get(id) !== t).map(([id]) => id);
  const removed = [...before.keys()].filter((id) => !after.has(id));
  kb.facts = [...fresh, ...kb.facts.filter((f) => f.source === "owner")];
  kb.pending = undefined; // website re-scrape differences no longer apply
  kb.scrapedAt = nowIso();
  kb.scrapeError = undefined;
  saveKb(kb);
  if (changed.length || removed.length) db.logEvent({ brandId, action: "kb_shopify_synced", actor: "system", detail: { changed: changed.slice(0, 50), removed: removed.slice(0, 50), total: fresh.length } });
  return changed.length + removed.length;
}

export function approveKb(brandId: string, by: string): KnowledgeBase {
  const kb = getKb(brandId);
  if (!core(kb).length && !shopFacts(kb).length) throw httpErr(400, "The knowledge base is empty: read the website, connect Shopify or add facts first");
  kb.approval = { by, at: nowIso(), contentHash: kbHash(kb) };
  db.logEvent({ brandId, action: "kb_approved", detail: { by, facts: core(kb).length } });
  return saveKb(kb);
}

export function kbView(brandId: string) {
  const kb = getKb(brandId);
  return { ...kb, facts: kb.facts.map((f) => (f.learned ? { ...f, approved: factApproved(f) } : f)), approved: kbApproved(kb), usable: usableFacts(kb).length, hash: kbHash(kb) };
}
