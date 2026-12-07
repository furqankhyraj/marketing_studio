// Whether outreach email is likely to land in the inbox: once a day, free DNS checks of the sending domain (SPF, DKIM, DMARC)
// and of public blocklists for the domain and the sending server. Problems go to the owner; nothing here stops sending.
import { promises as dnsp } from "node:dns";
import { alertOwner } from "../approvals.ts";
import * as db from "../db.ts";
import { mailSettings } from "./mailbox.ts";
import { say, today } from "./store.ts";

export interface Check { what: string; ok: boolean | undefined; note: string } // ok undefined: couldn't tell
const WHO = "Outreach";
const SELECTORS = ["default", "google", "selector1", "selector2", "s1", "s2", "k1", "mail", "dkim", "hostingermail1", "hostingermail2"]; // common ones: the real one isn't public

/** DNS, replaceable in tests. */
export const dns = {
  txt: async (name: string): Promise<string[] | undefined> => {
    try {
      return (await dnsp.resolveTxt(name)).map((r) => r.join(""));
    } catch (e: any) {
      return ["ENOTFOUND", "ENODATA"].includes(e?.code) ? [] : undefined;
    }
  },
  a: async (name: string): Promise<string[] | undefined> => {
    try {
      return await dnsp.resolve4(name);
    } catch (e: any) {
      return ["ENOTFOUND", "ENODATA"].includes(e?.code) ? [] : undefined;
    }
  },
};

/** A blocklist answer: listed, clean, or couldn't tell (Spamhaus answers 127.255.255.x to public resolvers it won't serve). */
async function listed(name: string): Promise<boolean | undefined> {
  const a = await dns.a(name);
  if (!a) return undefined;
  if (!a.length) return false;
  if (a.every((x) => x.startsWith("127.255.255."))) return undefined;
  return a.some((x) => x.startsWith("127."));
}

export async function checkDomain(domain: string, smtpHost?: string): Promise<Check[]> {
  const out: Check[] = [];
  const txt = await dns.txt(domain);
  const spf = txt?.filter((t) => /^v=spf1\b/i.test(t)) ?? [];
  out.push(txt === undefined ? { what: "SPF", ok: undefined, note: "Couldn't look it up" } : spf.length === 1 ? { what: "SPF", ok: true, note: spf[0].slice(0, 200) } : { what: "SPF", ok: false, note: spf.length ? "more than one record. Mail servers treat that as none." : "no record. Mail servers can't tell your emails really come from you." });
  const dm = await dns.txt(`_dmarc.${domain}`);
  const dmarc = dm?.find((t) => /^v=DMARC1\b/i.test(t));
  out.push(dm === undefined ? { what: "DMARC", ok: undefined, note: "Couldn't look it up" } : dmarc ? { what: "DMARC", ok: true, note: `Policy: ${/\bp=(\w+)/i.exec(dmarc)?.[1] ?? "not set"}` } : { what: "DMARC", ok: false, note: "no record. Without it, mail servers have less to go on when deciding whether to trust your emails." });
  let dkim: string | undefined;
  for (const s of SELECTORS) if ((await dns.txt(`${s}._domainkey.${domain}`))?.some((t) => /\bp=/.test(t))) (dkim ??= s);
  out.push(dkim ? { what: "DKIM", ok: true, note: `Found under the "${dkim}" selector` } : { what: "DKIM", ok: undefined, note: "Studio couldn't find one. Your mail provider may use a different name for it, so it's worth asking whoever looks after your email setup to check." });
  for (const [what, zone] of [["Spamhaus domain blocklist", "dbl.spamhaus.org"], ["SURBL domain blocklist", "multi.surbl.org"]] as const) {
    const r = await listed(`${domain}.${zone}`);
    out.push({ what, ok: r === undefined ? undefined : !r, note: r === undefined ? "Couldn't check from this server" : r ? `${domain} is listed` : "Not listed" });
  }
  const ips = smtpHost ? ((await dns.a(smtpHost)) ?? []) : [];
  for (const ip of ips.slice(0, 2)) {
    const rev = ip.split(".").reverse().join(".");
    for (const [what, zone] of [["Spamhaus server blocklist", "zen.spamhaus.org"], ["SpamCop", "bl.spamcop.net"], ["Barracuda", "b.barracudacentral.org"]] as const) {
      const r = await listed(`${rev}.${zone}`);
      out.push({ what: `${what} (${smtpHost} ${ip})`, ok: r === undefined ? undefined : !r, note: r === undefined ? "Couldn't check from this server" : r ? "The sending server is listed" : "Not listed" });
    }
  }
  return out;
}

/** Once a day: runs the checks, keeps them for the daily email, and tells the owner about any problem. */
export async function deliverabilityTick() {
  if (db.getSetting("companyDeliverabilityDay") === today()) return;
  const m = mailSettings();
  const domain = m.address?.split("@")[1]?.toLowerCase();
  if (!domain) return;
  db.setSetting("companyDeliverabilityDay", today());
  const list = await checkDomain(domain, m.smtpHost || undefined);
  db.setSetting("companyDeliverability", JSON.stringify({ at: new Date().toISOString(), domain, list }));
  const bad = list.filter((c) => c.ok === false);
  if (!bad.length) return;
  const text = bad.map((c) => `${c.what}: ${c.note}`).join("\n");
  say(undefined, WHO, `Email delivery check for ${domain} found ${bad.length} problem${bad.length === 1 ? "" : "s"}: ${bad.map((c) => c.what).join(", ")}`, "approval");
  void alertOwner(`Your outreach emails may land in spam (${domain})`, `Today's check of ${domain} found:\n\n${text}\n\nSending carries on. Whoever looks after your email setup can fix these in the domain's DNS settings.`);
}
/** The last check, for the daily email. */
export const lastDeliverability = (): { at: string; domain: string; list: Check[] } | undefined => {
  try {
    return JSON.parse(db.getSetting("companyDeliverability") ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
};
