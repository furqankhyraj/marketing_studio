// Emails the owner always sees and approves first, whatever else passed: anything to or about banks, fintech, Finastra or
// Temenos/T24. The owner's standing rule. Nothing automatic may send these, and no automatic fix may loosen this file.
const WORDS = /\b(?:finastra|temenos|t24|fin-?tech|core[ -]banking|bank(?:s|ing|er|ers)?)\b/i;
const NOT = /\bbank[ -](?:holidays?|transfers?|details|account)\b/gi; // a UK day off, or how a client pays us: not a bank contact
const DOMAIN = /(?:bank|finastra|temenos|fintech|\bt24)[^@]*$|\.bank$/i;

/** Why this email needs the owner's approval before it goes, or undefined. `to` is the address it goes to. */
export function ownerOnly(x: { to?: string; trade?: string; texts: (string | undefined)[] }): string | undefined {
  const domain = (x.to ?? "").toLowerCase().split("@")[1] ?? "";
  if (domain && DOMAIN.test(domain)) return "It's going to a bank or fintech, so you check it yourself";
  if (x.trade && /bank|fin-?tech|financ|finastra|temenos|t24/i.test(x.trade)) return "It's for a bank or fintech lead, so you check it yourself";
  if (x.texts.some((t) => t && WORDS.test(t.replace(NOT, "")))) return "It talks about banks or banking software like Finastra or T24, so you check it yourself";
}
