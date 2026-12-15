import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Clapperboard, LogOut } from "lucide-react";
import type { TikTokChannelSettings, YouTubeChannelSettings } from "../lib/types";
import { labelFor, PRIVACY_LABEL, type TikTokCreator } from "../components/TikTokPostBox";
import { request } from "../lib/api";
import { useBrands } from "../state/brand";
import { useToast } from "../state/toast";
import { NeedBrand } from "../components/media";
import { Badge, Button, Card, CopyButton, Field, PageHeader, Select, Skeleton, Toggle } from "../components/ui";

interface Channel<S> {
  configured: boolean;
  missing: string[];
  redirectUri: string;
  connected: boolean;
  account: { id?: string; name?: string; directPostAllowed?: boolean; loginExpiresAt?: string } | null;
  settings: S;
}
interface View {
  youtube: Channel<YouTubeChannelSettings>;
  tiktok: Channel<TikTokChannelSettings>;
}
type Creator = TikTokCreator;

function NotSetUp({ c, name }: { c: Channel<unknown>; name: string }) {
  return (
    <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
      <p>{name} isn't set up on this Studio yet. The server needs <b>{c.missing.join(" and ")}</b> in its environment. The steps are in the README, under "YouTube Shorts and TikTok setup".</p>
      <p className="flex flex-wrap items-center gap-2">Redirect URL to register: <code className="break-all">{c.redirectUri}</code> <CopyButton text={c.redirectUri} /></p>
    </div>
  );
}

function Inner({ brandId }: { brandId: string }) {
  const { brand } = useBrands();
  const { toast, fail } = useToast();
  const [params, setParams] = useSearchParams();
  const [v, setV] = useState<View | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [creator, setCreator] = useState<Creator | null>(null);
  const [discloseOn, setDisclose] = useState(false); // the "Disclose post content" switch, open with nothing picked yet
  const base = `/api/brands/${brandId}/video-channels`;
  const load = () => request<View>("GET", base).then(setV).catch((e) => fail(e, "Couldn't load the channels"));
  useEffect(() => { void load(); }, [brandId]);

  // back from Google / TikTok
  useEffect(() => {
    const p = params.get("platform");
    if (!p) return;
    const name = p === "youtube" ? "YouTube" : "TikTok";
    if (params.get("connected")) toast("success", `${name} connected`);
    else if (params.get("error")) toast("error", `${name} didn't connect`, params.get("error") ?? undefined);
    setParams({}, { replace: true });
  }, []);

  const tiktokDirect = v?.tiktok.connected && v.tiktok.settings.mode === "direct";
  useEffect(() => {
    if (!tiktokDirect) return setCreator(null);
    request<Creator>("GET", `${base}/tiktok/creator`).then(setCreator).catch((e) => fail(e, "Couldn't read the TikTok account"));
  }, [tiktokDirect, brandId]);

  const save = async (platform: "youtube" | "tiktok", body: Record<string, unknown>) => {
    setBusy(platform);
    try { setV(await request<View>("PATCH", `${base}/${platform}`, body)); toast("success", "Saved"); } catch (e) { fail(e, "Couldn't save"); } finally { setBusy(null); }
  };
  const connect = async (platform: "youtube" | "tiktok", directPost?: boolean) => {
    setBusy(`connect-${platform}`);
    try { window.location.href = (await request<{ url: string }>("POST", `${base}/${platform}/connect`, { directPost })).url; }
    catch (e) { fail(e, "Couldn't start the sign-in"); setBusy(null); }
  };
  const disconnect = async (platform: "youtube" | "tiktok") => {
    if (!confirm(`Disconnect ${platform === "youtube" ? "YouTube" : "TikTok"} from ${brand?.name}? Reels stop going there until you connect again.`)) return;
    setBusy(`disconnect-${platform}`);
    try { setV(await request<View>("DELETE", `${base}/${platform}`)); toast("success", "Disconnected"); } catch (e) { fail(e); } finally { setBusy(null); }
  };

  if (!v) return <div className="grid gap-6 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div>;
  const yt = v.youtube;
  const tt = v.tiktok;
  const ys = yt.settings;
  const ts = tt.settings;
  const disclose = discloseOn || ts.yourBrand || !!ts.brandedContent;

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">
        Reels can go to YouTube Shorts and TikTok as well as Instagram. Where a reel goes is set when you approve it, from the switches below. Turning a channel on later doesn't change reels you've already approved. If one channel fails, the others still go out.
      </p>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        {/* ---------- YouTube ---------- */}
        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold">YouTube Shorts {yt.connected ? <Badge tone="green">Connected</Badge> : <Badge>Not connected</Badge>}</div>
            {yt.connected && <Button size="sm" variant="secondary" icon={<LogOut className="size-4" />} loading={busy === "disconnect-youtube"} onClick={() => disconnect("youtube")}>Disconnect</Button>}
          </div>
          {!yt.configured ? <NotSetUp c={yt} name="YouTube" /> : !yt.connected ? (
            <>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">Sign in with the Google account that owns the channel. Studio asks to upload videos and to read the channel name.</p>
              <Button variant="primary" loading={busy === "connect-youtube"} onClick={() => connect("youtube")}>Connect YouTube</Button>
            </>
          ) : (
            <>
              <div className="text-sm">Channel: <b>{yt.account?.name || yt.account?.id}</b></div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium">Send reels to YouTube</div>
                  <div className="text-xs text-zinc-500">Vertical reels up to 3 minutes go up as Shorts. The title is the hook, the description is the caption with hashtags.</div>
                </div>
                <Toggle checked={ys.enabled} disabled={busy !== null} label="Send reels to YouTube" onChange={(x) => save("youtube", { enabled: x })} />
              </div>
              <Field label="Who can watch" hint="Google stopped forcing uploads from unverified API projects to private on 2 Nov 2026.">
                <Select value={ys.privacy} disabled={busy !== null} onChange={(e) => save("youtube", { privacy: e.target.value })}>
                  <option value="public">Public</option>
                  <option value="unlisted">Unlisted (only people with the link)</option>
                  <option value="private">Private (only you)</option>
                </Select>
              </Field>
              <Field label="Made for kids?" hint="YouTube asks this for every video (COPPA). Made-for-kids videos lose comments and personalised ads.">
                <Select value={ys.madeForKids ? "yes" : "no"} disabled={busy !== null} onChange={(e) => save("youtube", { madeForKids: e.target.value === "yes" })}>
                  <option value="no">No, it's not made for kids</option>
                  <option value="yes">Yes, it's made for kids</option>
                </Select>
              </Field>
            </>
          )}
        </Card>

        {/* ---------- TikTok ---------- */}
        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold">TikTok {tt.connected ? <Badge tone="green">Connected</Badge> : <Badge>Not connected</Badge>}</div>
            {tt.connected && <Button size="sm" variant="secondary" icon={<LogOut className="size-4" />} loading={busy === "disconnect-tiktok"} onClick={() => disconnect("tiktok")}>Disconnect</Button>}
          </div>
          {!tt.configured ? <NotSetUp c={tt} name="TikTok" /> : !tt.connected ? (
            <>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">Sign in with the TikTok account the reels should go to.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" loading={busy === "connect-tiktok"} onClick={() => connect("tiktok")}>Connect TikTok</Button>
              </div>
            </>
          ) : (
            <>
              <div className="text-sm">Account: <b>{creator && creator.directPostAllowed ? `${creator.nickname} (@${creator.username})` : tt.account?.name || tt.account?.id}</b></div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium">Send reels to TikTok</div>
                  <div className="text-xs text-zinc-500">{ts.mode === "draft" ? "Each reel lands in your TikTok inbox. Open the notification in the TikTok app to add sounds and post it." : "Each reel is posted to the profile straight away."}</div>
                </div>
                <Toggle checked={ts.enabled} disabled={busy !== null || (ts.mode === "direct" && !ts.privacyLevel)} label="Send reels to TikTok" onChange={(x) => save("tiktok", { enabled: x })} />
              </div>
              <Field label="How reels arrive">
                <Select value={ts.mode} disabled={busy !== null} onChange={(e) => save("tiktok", { mode: e.target.value, ...(e.target.value === "direct" ? { enabled: false } : {}) })}>
                  <option value="draft">As a draft in the TikTok inbox (you post it from the app)</option>
                  <option value="direct">Posted directly</option>
                </Select>
              </Field>
              {ts.mode === "direct" && (
                creator === null ? <Skeleton className="h-24" /> : !creator.directPostAllowed ? (
                  <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    <p>This login can only send drafts. To post directly, sign in again and allow posting (the TikTok app needs Direct Post switched on).</p>
                    <Button size="sm" variant="secondary" loading={busy === "connect-tiktok"} onClick={() => connect("tiktok", true)}>Sign in again</Button>
                  </div>
                ) : (
                  <>
                    <Field label="Who can see these posts" hint="TikTok only allows 'Only me' until it has audited the Studio app.">
                      <Select value={ts.privacyLevel ?? ""} disabled={busy !== null} onChange={(e) => save("tiktok", { privacyLevel: e.target.value || null })}>
                        <option value="">Choose…</option>
                        {creator.privacyOptions.map((o) => <option key={o} value={o} disabled={o === "SELF_ONLY" && !!ts.brandedContent}>{PRIVACY_LABEL[o]}{o === "SELF_ONLY" && ts.brandedContent ? " (not for branded content)" : ""}</option>)}
                      </Select>
                    </Field>
                    <div className="space-y-2 text-sm">
                      {([["allowComments", "Allow comments", creator.commentDisabled], ["allowDuet", "Allow Duet", creator.duetDisabled], ["allowStitch", "Allow Stitch", creator.stitchDisabled]] as const).map(([k, label, off]) => (
                        <label key={k} className={`flex items-center gap-2 ${off ? "opacity-50" : ""}`}>
                          <input type="checkbox" checked={!off && ts[k]} disabled={off || busy !== null} onChange={(e) => save("tiktok", { [k]: e.target.checked })} />
                          {label}{off ? " (turned off in the TikTok account)" : ""}
                        </label>
                      ))}
                    </div>
                    <div className="space-y-1.5 rounded-lg border border-zinc-200 p-2 text-sm dark:border-zinc-700">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium">Disclose post content</div>
                          <div className="text-xs text-zinc-500">Turn on if these videos promote yourself, a third party, or both.</div>
                        </div>
                        <Toggle checked={disclose} disabled={busy !== null} label="Disclose post content" onChange={(x) => { setDisclose(x); if (!x && (ts.yourBrand || ts.brandedContent)) save("tiktok", { yourBrand: false, brandedContent: false }); }} />
                      </div>
                      {disclose && (
                        <>
                          <label className="flex items-start gap-2" title="The video will be labelled 'Promotional content'.">
                            <input type="checkbox" className="mt-1" checked={ts.yourBrand} disabled={busy !== null} onChange={(e) => save("tiktok", { yourBrand: e.target.checked })} />
                            <span><b>Your brand</b><br /><span className="text-xs text-zinc-500">You are promoting yourself or your own business.</span></span>
                          </label>
                          <label className={`flex items-start gap-2 ${ts.privacyLevel === "SELF_ONLY" ? "opacity-50" : ""}`} title={ts.privacyLevel === "SELF_ONLY" ? "Branded content can't be private (Only me)" : "The video will be labelled 'Paid partnership'."}>
                            <input type="checkbox" className="mt-1" checked={!!ts.brandedContent} disabled={busy !== null || ts.privacyLevel === "SELF_ONLY"} onChange={(e) => save("tiktok", { brandedContent: e.target.checked })} />
                            <span><b>Branded content</b><br /><span className="text-xs text-zinc-500">You are promoting another brand or a third party.{ts.privacyLevel === "SELF_ONLY" ? " Not with Only me." : ""}</span></span>
                          </label>
                          {labelFor({ commercial: true, yourBrand: ts.yourBrand, brandedContent: !!ts.brandedContent })
                            ? <p className="text-xs text-zinc-600 dark:text-zinc-300">Videos will be labelled "{labelFor({ commercial: true, yourBrand: ts.yourBrand, brandedContent: !!ts.brandedContent })}".</p>
                            : <p className="text-xs text-amber-700 dark:text-amber-300">Choose Your brand, Branded content or both.</p>}
                        </>
                      )}
                    </div>
                    {creator.maxDurationSec ? <p className="text-xs text-zinc-500">This account can post videos up to {creator.maxDurationSec} seconds.</p> : null}
                    <p className="text-xs text-zinc-500">
                      Each reel you approve posts to TikTok with these settings, its caption and hashtags; you can change them for one reel on that reel's screen. By approving a reel for TikTok, you agree to TikTok's {ts.brandedContent ? <><a className="underline" href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noreferrer">Branded Content Policy</a> and </> : null}<a className="underline" href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer">Music Usage Confirmation</a>. Videos can take a few minutes to show on the profile.
                    </p>
                  </>
                )
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function VideoChannelsPage() {
  const { brandId, setBrandId, brands, brand } = useBrands();
  const [params] = useSearchParams();
  const asked = params.get("brand");
  useEffect(() => { if (asked && asked !== brandId && brands.some((b) => b.id === asked)) setBrandId(asked); }, [asked, brands.length]);
  return (
    <div>
      <PageHeader icon={<Clapperboard className="size-5" />} title="YouTube & TikTok" subtitle={`Where ${brand?.name ?? "this brand"}'s reels go besides Instagram.`} />
      <NeedBrand>{(id) => <Inner key={id} brandId={id} />}</NeedBrand>
    </div>
  );
}
