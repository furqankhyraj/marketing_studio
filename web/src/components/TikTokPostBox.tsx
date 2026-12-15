// The TikTok part of a reel's review screen, for brands that post to TikTok directly (Direct Post).
// Follows TikTok's content sharing guidelines (https://developers.tiktok.com/doc/content-sharing-guidelines):
// the account's nickname from creator_info, privacy picked by hand from the account's options with no default,
// comments/Duet/Stitch off by default and greyed out when the account turned them off, the commercial content
// disclosure with its labels, the consent line before the button, and nothing is sent until the owner saves it.
import { useEffect, useState, type ReactNode } from "react";
import { request } from "../lib/api";
import type { Post, TikTokChannelSettings, TikTokPrivacy } from "../lib/types";
import { useToast } from "../state/toast";
import { Button, Field, Select, Toggle } from "./ui";

export type TikTokCreator =
  | { directPostAllowed: false }
  | { directPostAllowed: true; nickname: string; username: string; privacyOptions: TikTokPrivacy[]; commentDisabled: boolean; duetDisabled: boolean; stitchDisabled: boolean; maxDurationSec?: number };

export const PRIVACY_LABEL: Record<TikTokPrivacy, string> = {
  PUBLIC_TO_EVERYONE: "Everyone",
  MUTUAL_FOLLOW_FRIENDS: "Friends (followers you follow back)",
  FOLLOWER_OF_CREATOR: "Followers",
  SELF_ONLY: "Only me",
};

const MUSIC = <a className="underline" href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer">Music Usage Confirmation</a>;
const BRANDED = <a className="underline" href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noreferrer">Branded Content Policy</a>;

/** What the owner has picked so far; the rules TikTok sets for the form (also checked on the server). */
export interface TikTokForm {
  privacyLevel: TikTokPrivacy | "";
  allowComments: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercial: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
}
export function formProblem(f: TikTokForm): string | undefined {
  if (!f.privacyLevel) return "Choose who can see this post";
  if (f.commercial && !f.yourBrand && !f.brandedContent) return "Choose Your brand, Branded content or both";
  if (f.brandedContent && f.privacyLevel === "SELF_ONLY") return "Branded content can't be private (Only me)";
  return undefined;
}
/** The label TikTok shows on the post for the chosen disclosure. */
export function labelFor(f: Pick<TikTokForm, "commercial" | "yourBrand" | "brandedContent">): string | undefined {
  if (!f.commercial) return undefined;
  if (f.brandedContent) return "Paid partnership";
  if (f.yourBrand) return "Promotional content";
  return undefined;
}

const pick = (c: NonNullable<Post["tiktok"]>) => ({ privacyLevel: c.privacyLevel, allowComments: c.allowComments, allowDuet: c.allowDuet, allowStitch: c.allowStitch, yourBrand: c.yourBrand, brandedContent: c.brandedContent });
const empty: TikTokForm = { privacyLevel: "", allowComments: false, allowDuet: false, allowStitch: false, commercial: false, yourBrand: false, brandedContent: false };

const fromBrand = (b: TikTokChannelSettings): TikTokForm => {
  const branded = !!b.brandedContent && b.privacyLevel !== "SELF_ONLY";
  return { privacyLevel: b.privacyLevel ?? "", allowComments: b.allowComments, allowDuet: b.allowDuet, allowStitch: b.allowStitch, commercial: b.yourBrand || branded, yourBrand: b.yourBrand, brandedContent: branded };
};

/** A reel's TikTok review: filled in from the brand's TikTok settings, changeable for this reel only. */
export function TikTokPostBox({ post, brand, onSaved }: { post: Post; brand: TikTokChannelSettings; onSaved: (p: Post) => void }) {
  const { toast, fail } = useToast();
  const [creator, setCreator] = useState<TikTokCreator | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const saved = post.tiktok;
  const base: TikTokForm = saved ? { ...empty, ...pick(saved), commercial: saved.yourBrand || saved.brandedContent } : fromBrand(brand);
  const [f, setF] = useState<TikTokForm>(base);
  useEffect(() => setF(base), [post.id, JSON.stringify(base)]); // eslint-disable-line react-hooks/exhaustive-deps

  // TikTok wants creator_info read fresh whenever the post screen opens
  useEffect(() => {
    setCreator(null);
    setError(undefined);
    request<TikTokCreator>("GET", `/api/brands/${post.brandId}/video-channels/tiktok/creator`).then(setCreator).catch((e) => setError(String(e?.message ?? e)));
  }, [post.brandId, post.id]);

  if (error) return <Box><p className="text-amber-700 dark:text-amber-300">Couldn't read the TikTok account, so TikTok can't take a post right now: {error}. Try again later; until then this reel goes to the TikTok inbox as a draft.</p></Box>;
  if (!creator) return <Box><p className="text-zinc-500">Reading the TikTok account…</p></Box>;
  if (!creator.directPostAllowed) return null;

  const set = (x: Partial<TikTokForm>) => setF((cur) => ({ ...cur, ...x }));
  const problem = formProblem(f);
  const label = labelFor(f);
  const changed = JSON.stringify(base) !== JSON.stringify(f);
  const reset = async () => {
    setBusy(true);
    try { onSaved(await request<Post>("PUT", `/api/posts/${post.id}/tiktok`, { clear: true })); toast("success", "Back to the brand's TikTok settings"); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const { commercial, ...rest } = f;
      const p = await request<Post>("PUT", `/api/posts/${post.id}/tiktok`, { ...rest, yourBrand: commercial && f.yourBrand, brandedContent: commercial && f.brandedContent, commercial, consent: true });
      onSaved(p);
      toast("success", "TikTok settings saved", "This reel will post to TikTok with them.");
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  return (
    <Box>
      <div>Posting to <b>{creator.nickname}</b> <span className="text-zinc-500">(@{creator.username})</span></div>
      <p className="text-xs text-zinc-500">{saved ? "This reel has its own TikTok settings." : "Filled in from the brand's TikTok settings. Change anything here for this reel only."}</p>
      <Field label="Who can see this post">
        <Select value={f.privacyLevel} onChange={(e) => set({ privacyLevel: e.target.value as TikTokPrivacy | "" })}>
          <option value="">Choose…</option>
          {creator.privacyOptions.map((o) => {
            const off = o === "SELF_ONLY" && f.brandedContent;
            return <option key={o} value={o} disabled={off} title={off ? "Branded content can't be private" : undefined}>{PRIVACY_LABEL[o]}{off ? " (not for branded content)" : ""}</option>;
          })}
        </Select>
      </Field>
      <div className="space-y-1.5">
        {([["allowComments", "Allow comments", creator.commentDisabled], ["allowDuet", "Allow Duet", creator.duetDisabled], ["allowStitch", "Allow Stitch", creator.stitchDisabled]] as const).map(([k, text, off]) => (
          <label key={k} className={`flex items-center gap-2 ${off ? "opacity-50" : ""}`} title={off ? "Turned off in the TikTok account's settings" : undefined}>
            <input type="checkbox" checked={!off && f[k]} disabled={off} onChange={(e) => set({ [k]: e.target.checked })} />
            {text}{off ? " (turned off in the TikTok account)" : ""}
          </label>
        ))}
      </div>
      <div className="space-y-1.5 rounded-lg border border-zinc-200 p-2 dark:border-zinc-700">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-medium">Disclose post content</div>
            <div className="text-xs text-zinc-500">Turn on if this video promotes yourself, a third party, or both.</div>
          </div>
          <Toggle checked={f.commercial} label="Disclose post content" onChange={(x) => set({ commercial: x, ...(x ? {} : { yourBrand: false, brandedContent: false }) })} />
        </div>
        {f.commercial && (
          <>
            <label className="flex items-start gap-2" title="You are promoting yourself or your own business. The video will be labelled 'Promotional content'.">
              <input type="checkbox" className="mt-1" checked={f.yourBrand} onChange={(e) => set({ yourBrand: e.target.checked })} />
              <span><b>Your brand</b><br /><span className="text-xs text-zinc-500">You are promoting yourself or your own business.</span></span>
            </label>
            <label className="flex items-start gap-2" title="You are promoting another brand or a third party. The video will be labelled 'Paid partnership'.">
              <input type="checkbox" className="mt-1" checked={f.brandedContent} onChange={(e) => set({ brandedContent: e.target.checked, ...(e.target.checked && f.privacyLevel === "SELF_ONLY" ? { privacyLevel: "" } : {}) })} />
              <span><b>Branded content</b><br /><span className="text-xs text-zinc-500">You are promoting another brand or a third party.</span></span>
            </label>
            {label && <p className="text-xs text-zinc-600 dark:text-zinc-300">Your video will be labelled "{label}".</p>}
          </>
        )}
      </div>
      {creator.maxDurationSec ? <p className="text-xs text-zinc-500">This account can post videos up to {creator.maxDurationSec} seconds.</p> : null}
      <p className="text-xs text-zinc-500">
        By approving this reel for TikTok, you agree to TikTok's {f.brandedContent ? <>{BRANDED} and </> : null}{MUSIC}. Nothing is sent to TikTok before the reel's posting time; it goes with the caption and hashtags above (edit them first if you like). After it posts, it can take a few minutes to show on the profile.
      </p>
      <div className="flex items-center gap-2">
        {changed && <Button size="sm" variant="secondary" loading={busy} disabled={!!problem} title={problem} onClick={save}>Use for this reel</Button>}
        {saved && !changed && <Button size="sm" variant="ghost" loading={busy} onClick={reset}>Use the brand's settings</Button>}
        {problem ? <span className="text-xs text-amber-700 dark:text-amber-300">{problem}{!changed && !saved ? ": until then this reel goes to the TikTok inbox as a draft" : ""}</span> : !changed ? <span className="text-xs text-emerald-700 dark:text-emerald-300">Posts as {PRIVACY_LABEL[f.privacyLevel as TikTokPrivacy]}</span> : null}
      </div>
    </Box>
  );
}

function Box({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-2 rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-700">
      <div className="text-xs font-semibold text-zinc-600 dark:text-zinc-300">TikTok</div>
      {children}
    </div>
  );
}
