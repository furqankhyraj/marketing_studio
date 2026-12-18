// New businesses to look at, from Overture Maps Places: open data, published for download (overturemaps.org, CDLA Permissive 2.0,
// some of it CC0). Records with a Foursquare source have other terms and are left out.
// The files are huge, so only small random parts of them are read.
import { zstdDecompressSync } from "node:zlib";
import { parquetMetadataAsync, parquetReadObjects } from "hyparquet";

export interface Place { name: string; website: string; city: string; region?: string; country: string; trade: string; id?: string; category?: string; address?: string; phone?: string; facebook?: string }
const CATALOG = "https://stac.overturemaps.org";
const HOSTS = /^https:\/\/(?:stac\.overturemaps\.org|overturemapswestus2\.blob\.core\.windows\.net|overturemaps-us-west-2\.s3\.(?:us-west-2\.)?amazonaws\.com)\//;
const BOX: Record<string, number[]> = {
  UK: [-8.2, 49.8, 1.8, 59], US: [-124, 25, -67, 49], CA: [-141, 41.7, -52.6, 62], AU: [113, -44, 154, -10], NZ: [166, -47.5, 179, -34], PL: [14.1, 49.0, 24.2, 54.9], IE: [-10.7, 51.3, -5.9, 55.5], FR: [-5.2, 41.3, 9.6, 51.2], SE: [10.9, 55.3, 24.2, 69.1], FI: [20.5, 59.7, 31.6, 70.1],
  NO: [4.5, 57.9, 31.2, 71.2], PT: [-9.6, 36.9, -6.1, 42.2], EE: [21.7, 57.5, 28.3, 59.7], LV: [20.9, 55.6, 28.3, 58.1], HR: [13.4, 42.3, 19.5, 46.6], SI: [13.3, 45.4, 16.7, 46.9],
  SK: [16.8, 47.7, 22.6, 49.7], HU: [16.1, 45.7, 22.9, 48.6], LU: [5.7, 49.4, 6.6, 50.2],
};
/** Overture's country code: ISO 3166, so the UK is GB. */
const code = (country: string) => (country === "UK" ? "GB" : country);
/** Their kinds of business, and the words an imported list uses for them. */
const KINDS: [RegExp, RegExp][] = [
  [/^(?:eyewear_store|optometry|optometrist|optician)$/, /optic|optom|eye/], [/^(?:dental_clinic|.*_dentistry|dentist|orthodontist)$/, /dent/], [/^chiropract/, /chiro/], [/^(?:physical_therapy|physiotherap\w*)$/, /physio|physical/],
  [/^podiatr/, /podiat|chiropod/], [/^(?:audiolog|hearing)/, /audio|hearing/], [/^dermatolog/, /derma/],
  // partners and growth-only firms, and small online stores (master, 8 Dec 2026). Ids checked against Overture's taxonomy (2026-10-21.0)
  [/^(?:marketing_agency|advertising_agency|social_media_agency)$/, /^marketing agency$/], [/^(?:web_designer|software_development|it_consultant)$/, /^web design agency$/],
  [/^(?:accountant|bookkeeper|payroll_service)$/, /^accountant$/], [/^b2b_human_resource_service$/, /^hr services$/],
  [/^(?:clothing_store|fashion_boutique|womens_clothing_store|mens_clothing_store|childrens_clothing_store|jewelry_store|gift_shop|beauty_supply_store|cosmetics_and_fragrance_store)$/, /^online store$/],
];
/** Trades the Finder looks for even before any lead has them: agencies and web firms get a partner offer, accountants and HR firms growth offers only. */
export const FINDER_TRADES = ["Marketing agency", "Web design agency", "Accountant", "HR services", "Online store"];
/** An online store lead is kept only when its website runs Shopify or WooCommerce: a shop with no online store isn't one. */
export const ONLINE_STORE = /^online store$/i;
export const tradeOf = (kind: string, trades: string[]) => trades.find((t) => t.toLowerCase().replace(/\s+/g, "_") === kind || KINDS.some(([theirs, ours]) => theirs.test(kind) && ours.test(t.toLowerCase())));

async function get(url: string, range?: string): Promise<ArrayBuffer> {
  if (!HOSTS.test(url)) throw new Error("The open places data moved to an address Studio doesn't know");
  const res = await fetch(url, { headers: range ? { Range: range } : {}, redirect: "error", signal: AbortSignal.timeout(180_000) });
  if (res.status !== (range ? 206 : 200)) throw new Error(`The open places data couldn't be read (HTTP ${res.status})`);
  return res.arrayBuffer();
}
const json = async (url: string): Promise<any> => JSON.parse(Buffer.from(await get(url)).toString());
const any = <T>(list: T[]): T | undefined => list[Math.floor(Math.random() * list.length)];

/** Which row becomes a business to look at, or undefined. */
export function toPlace(r: any, country: string, trades: string[]): Place | undefined {
  const a = r.addresses?.[0];
  const trade = tradeOf(r.taxonomy?.primary ?? "", trades);
  const website = r.websites?.[0];
  if (!trade || !website || !r.names?.primary || a?.country !== code(country) || /closed/.test(r.operating_status ?? "") || r.confidence < 0.6) return;
  if (r.brand?.names?.primary || r.brand?.wikidata || (r.sources ?? []).some((s: any) => /foursquare/i.test(s.dataset) || !/^(?:CDLA-Permissive-2\.0|CC0-1\.0)$/i.test(s.license ?? ""))) return;
  return { name: String(r.names.primary).slice(0, 300), website: String(website).slice(0, 500), city: String(a.locality ?? "").slice(0, 100), region: ["US", "CA", "AU"].includes(country) ? new RegExp(`^${country}-([A-Z]{2,3})$`).exec(a.region ?? "")?.[1] : undefined, country, trade, id: r.id ? String(r.id).slice(0, 100) : undefined, category: r.taxonomy?.primary ? String(r.taxonomy.primary).slice(0, 100) : undefined, address: a.freeform ? String(a.freeform).slice(0, 300) : undefined, phone: r.phones?.[0] ? String(r.phones[0]).slice(0, 40) : undefined };
}
/** Businesses in these trades from a random part of the country. */
async function read(country: string, trades: string[]): Promise<Place[]> {
  const root = await json(`${CATALOG}/catalog.json`);
  const base = `${CATALOG}/${root.latest}/places/place/`;
  const links = (await json(`${base}collection.json`)).links.filter((l: any) => l.rel === "item");
  if (!BOX[country]) return [];
  const [w, s, e, n] = BOX[country];
  const items = (await Promise.all(links.map((l: any) => json(new URL(l.href, `${base}collection.json`).href)))).filter((i: any) => i.bbox[0] < e && i.bbox[2] > w && i.bbox[1] < n && i.bbox[3] > s);
  // US: two reads in three come from west of the Eastern states, so the evening hours here (Central, Mountain and Pacific
  // offices still open) have leads to write (8 Dec 2026). Where the files aren't split by area, this changes nothing.
  const west = country === "US" && Math.random() < 2 / 3 ? items.filter((i: any) => (i.bbox[0] + i.bbox[2]) / 2 < -87) : [];
  const pool = west.length ? west : items;
  for (let left = 4; pool.length && left; left--) {
    const item: any = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    const url: string = (item.assets.azure ?? item.assets.aws).href;
    const head = await fetchSize(url);
    const file = { byteLength: head, slice: (a: number, b = head) => get(url, `bytes=${a}-${b - 1}`) };
    const metadata = await parquetMetadataAsync(file, { initialFetchSize: 3_400_000 });
    let at = 0;
    const groups = metadata.row_groups.map((g) => {
      const c = g.columns.find((x) => x.meta_data?.path_in_schema.join(".") === "addresses.list.element.country")?.meta_data?.statistics;
      const start = at;
      at += Number(g.num_rows);
      // the big countries have parts of a file that are theirs alone; a small one shares them with its neighbours, and toPlace() keeps only its own rows
      const big = country === "UK" || country === "US";
      return { start, end: at, only: big ? c?.min_value === code(country) && c?.max_value === code(country) : !!c && String(c.min_value) <= code(country) && String(c.max_value) >= code(country) };
    }).filter((g) => g.only);
    const g = any(groups);
    if (!g) continue;
    const rows = await parquetReadObjects({ file, metadata, rowStart: g.start, rowEnd: g.end, columns: ["id", "names", "phones", "taxonomy", "websites", "addresses", "operating_status", "sources", "brand", "confidence"], compressors: { ZSTD: (x) => new Uint8Array(zstdDecompressSync(x)) } });
    return rows.map((r) => toPlace(r, country, trades)).filter((p) => !!p);
  }
  return [];
}
async function fetchSize(url: string): Promise<number> {
  if (!HOSTS.test(url)) throw new Error("The open places data moved to an address Studio doesn't know");
  const res = await fetch(url, { method: "HEAD", redirect: "error", signal: AbortSignal.timeout(60_000) });
  const n = Number(res.headers.get("content-length"));
  if (!res.ok || !n) throw new Error(`The open places data couldn't be read (HTTP ${res.status})`);
  return n;
}
/** Swappable in tests. */
export const places = { read };
