// A post goes out only on its own brand's accounts (owner, 9 Dec 2026). Every publish already takes the brand from the
// stored post (never from the request or a filter on screen) and that brand's own ids and token. This is the last check,
// right before anything is sent to Instagram or Facebook: the account must be the one saved on the post's brand, and no
// other brand may have the same account saved (a pasted id or token that belongs to another brand). Otherwise nothing is
// published: the post is held, the refusal is logged and the owner gets an email.
import type { Brand } from "../../../shared/types.ts";
import * as db from "../db.ts";

export type Channel = "instagram" | "facebook" | "youtube" | "tiktok";
const LABEL: Record<Channel, string> = { instagram: "Instagram account", facebook: "Facebook Page", youtube: "YouTube channel", tiktok: "TikTok account" };
const accountOf = (b: Brand | undefined, ch: Channel) =>
  ch === "instagram" ? b?.igUserId : ch === "facebook" ? b?.facebookPage?.pageId : b?.videoChannels?.[ch]?.accountId;

/** Every brand on this Studio, whoever owns it: a clash with another user's brand counts too. */
function everyBrand(): Brand[] {
  return (db.db.prepare("SELECT data FROM brands").all() as { data: string }[]).map((r) => JSON.parse(r.data) as Brand);
}

/** Why `accountId` may not be used for a post of `brandId`, or undefined when it's that brand's own. */
export function accountProblem(brandId: string, ch: Channel, accountId: string | undefined): string | undefined {
  const brands = everyBrand();
  const own = brands.find((b) => b.id === brandId);
  if (!own) return "the post's brand doesn't exist";
  if (!accountId || String(accountOf(own, ch) ?? "") !== String(accountId)) return `this post was set to go to ${ch === "instagram" ? "an" : "a"} ${LABEL[ch]} that isn't the one saved for ${own.name}`;
  const other = brands.find((b) => b.id !== brandId && String(accountOf(b, ch) ?? "") === String(accountId));
  if (other) return `the same ${LABEL[ch]} is also saved for ${other.name}, so Studio can't be sure it belongs to ${own.name}`;
  return undefined;
}

export class WrongAccountError extends Error {
  status = 409;
}
/** Owner alerts, set by index.ts (approvals.ts imports half of Studio, so it isn't imported here). */
let alert: (subject: string, text: string) => unknown = () => undefined;
export const onWrongAccount = (fn: typeof alert) => void (alert = fn);

/** Throws, logs and alerts when the account isn't the post's brand's own. Call it right before each publish call. */
export function guardAccount(brandId: string, ch: Channel, accountId: string | undefined, postId?: string): void {
  const why = accountProblem(brandId, ch, accountId);
  if (!why) return;
  const brand = everyBrand().find((b) => b.id === brandId)?.name ?? brandId;
  const msg = `Not published: ${why}`;
  console.error(`[account-guard] blocked ${ch} publish of post ${postId ?? "-"} for brand ${brandId} to ${accountId ?? "no account"}: ${why}`);
  db.logEvent({ postId, brandId, action: "wrong_account_blocked", detail: { channel: ch, accountId, why }, actor: "system" });
  try {
    void Promise.resolve(alert(`${brand} post held back: Studio isn't sure which account it's for`, `${msg}.\n\nCheck the ${LABEL[ch]} saved for each brand, then approve the post again.`)).catch(() => undefined);
  } catch {
    /* the refusal stands even if the email can't go */
  }
  throw new WrongAccountError(msg);
}
