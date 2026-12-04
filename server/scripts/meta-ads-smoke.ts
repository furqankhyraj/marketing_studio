// Read-only smoke test against a REAL Meta ad account. It only ever sends GET requests: no writes, no budget
// or status changes. The token is read from the environment / the studio's .env and is never printed.
//
// Usage (from server/):
//   npm run meta:smoke                       uses META_AD_ACCOUNT_ID from .env
//   npm run meta:smoke -- --brand <brandId>  uses that brand's saved ad account (and its own token, if any)
//   npm run meta:smoke -- --account act_123  a specific ad account
import "../src/config.ts"; // loads <studio>/.env
import { MetaGraph, graphVersion, SDK_GRAPH_VERSION, type Transport } from "../src/meta-ads/graph.ts";
import { getAdAccount, getAdCreatives, getPerformance, listAdAccounts, listAdSets, listAds, listCampaigns, normalizeAccountId } from "../src/meta-ads/read.ts";

const args = process.argv.slice(2);
const flag = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};

let graph: MetaGraph;
let accountId: string | undefined;
const brand = flag("--brand");
if (brand) {
  const store = await import("../src/meta-ads/store.ts");
  graph = store.graphFor(brand);
  accountId = store.brandConfig(brand).adAccountId;
} else {
  const token = (process.env.META_ACCESS_TOKEN ?? "").trim();
  if (!token) {
    console.error("META_ACCESS_TOKEN is not set (add it to the .env file in the studio folder).");
    process.exit(2);
  }
  const { sdkTransport } = await import("../src/meta-ads/graph.ts");
  graph = new MetaGraph(sdkTransport(token));
  accountId = normalizeAccountId(flag("--account") ?? process.env.META_AD_ACCOUNT_ID);
}

// Belt and braces: refuse anything that is not a GET, whatever the code above does.
const inner = (graph as unknown as { transport: Transport }).transport;
(graph as unknown as { transport: Transport }).transport = (method, path, params) => {
  if (method !== "GET") throw new Error(`smoke test refused a ${method} request`);
  return inner(method, path, params);
};

let failures = 0;
async function step<T>(label: string, fn: () => Promise<T>, show: (r: T) => string): Promise<T | undefined> {
  const t = Date.now();
  try {
    const r = await fn();
    console.log(`PASS ${label} (${Date.now() - t} ms)\n     ${show(r).split("\n").join("\n     ")}`);
    return r;
  } catch (e) {
    failures++;
    console.log(`FAIL ${label}: ${(e as Error).message}`);
    return undefined;
  }
}

console.log(`Meta Ads smoke test · Graph ${graphVersion()} (SDK default ${SDK_GRAPH_VERSION}) · read-only\n`);
await step("list ad accounts", () => listAdAccounts(graph), (r) => r.map((a) => `${a.id} "${a.name}" ${a.currency} ${a.status}`).join("\n") || "(none visible to this token)");
if (!accountId) {
  console.log("\nNo ad account selected: set META_AD_ACCOUNT_ID in .env, or pass --account act_… / --brand <id>.");
  process.exit(failures ? 1 : 0);
}
const acct = await step("ad account", () => getAdAccount(graph, accountId!), (a) => `${a.id} "${a.name}" · ${a.currency} · ${a.status} · ${a.timezone ?? ""}`);
if (acct) {
  const cur = acct.currency;
  await step("performance last_7d (account)", () => getPerformance(graph, accountId!, { datePreset: "last_7d" }), (p) => `spend ${p.totals.spend} ${cur} · impr ${p.totals.impressions} · CTR ${p.totals.ctr}% · purchases ${p.totals.purchases} · ROAS ${p.totals.roas}`);
  await step("performance last_30d (campaign)", () => getPerformance(graph, accountId!, { datePreset: "last_30d", level: "campaign", limit: 10 }), (p) => p.rows.map((r) => `${r.name}: ${r.spend} ${cur} · ROAS ${r.roas}`).join("\n") || "(no delivery)");
  const camps = await step("campaigns", () => listCampaigns(graph, accountId!, { limit: 10 }), (r) => r.map((c) => `${c.id} "${c.name}" ${c.effectiveStatus} ${c.objective ?? ""} ${c.dailyBudget !== undefined ? `daily ${c.dailyBudget} ${cur}` : ""}`).join("\n") || "(none)");
  await step("ad sets", () => listAdSets(graph, accountId!, { campaignId: camps?.[0]?.id, limit: 10 }), (r) => r.map((s) => `${s.id} "${s.name}" ${s.effectiveStatus} · ${s.targetingSummary ?? ""}`).join("\n") || "(none)");
  const ads = await step("ads", () => listAds(graph, accountId!, { limit: 10 }), (r) => r.map((a) => `${a.id} "${a.name}" ${a.effectiveStatus}`).join("\n") || "(none)");
  if (ads?.[0]) await step("creative of first ad", () => getAdCreatives(graph, accountId!, { adId: ads[0].id }), (r) => r.map((c) => `headline: ${c.headline ?? "—"} · text: ${(c.primaryText ?? "—").slice(0, 80)} · ${c.imageUrls.length} image(s), ${c.videoIds.length} video(s)`).join("\n"));
}
console.log(`\n${failures ? `${failures} step(s) failed` : "All read-only checks passed."}`);
process.exit(failures ? 1 : 0);
