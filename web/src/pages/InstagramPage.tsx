import { useState } from "react";
import { Link } from "react-router";
import { ExternalLink, Heart, KeyRound, LogOut, MessageCircle, Users } from "lucide-react";
import { Instagram } from "../components/icons";
import { api, request, type IgAuthMode } from "../lib/api";
import type { TrialTwinSettings } from "../lib/types";
import { fmtDate } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useBrands } from "../state/brand";
import { useToast } from "../state/toast";
import { NeedBrand } from "../components/media";
import { Badge, Button, Card, Field, Input, PageHeader, Select, Skeleton, Toggle } from "../components/ui";

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value?: number }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 text-sm text-zinc-500">{icon}{label}</div>
      <div className="mt-1 text-3xl font-bold tabular-nums">{value === undefined ? "—" : value.toLocaleString()}</div>
    </Card>
  );
}

function InstagramInner({ brandId }: { brandId: string }) {
  const { brand, upsert } = useBrands();
  const { fail, toast } = useToast();
  const connected = !!brand?.igConnected;
  const insights = useApi(() => api.igInsights(brandId), [brandId, connected], { enabled: connected });
  const [token, setToken] = useState("");
  const [igUserId, setIgUserId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // Unified login is opt-in: the brand's current method, else Instagram Login until the owner picks the other one.
  const [modePick, setModePick] = useState<IgAuthMode | null>(null);
  const mode: IgAuthMode = modePick ?? brand?.igAuthMode ?? "instagram_login";
  const unified = mode === "facebook_login";
  const [steps, setSteps] = useState<string | null>(null);
  const fbPage = useApi(() => api.facebookPage(brandId), [brandId]);
  const [pageIdInput, setPageIdInput] = useState<string | null>(null);
  const savePage = async (b: { enabled?: boolean; pageId?: string }) => {
    setBusy("fb");
    try { fbPage.setData(await api.setFacebookPage(brandId, b)); setPageIdInput(null); toast("success", "Saved"); } catch (e) { fail(e, "Couldn't save"); } finally { setBusy(null); }
  };

  const [fbToken, setFbToken] = useState("");
  const [fbPageId, setFbPageId] = useState("");
  const pastePage = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("fbtoken");
    try { fbPage.setData(await api.facebookPageToken(brandId, { accessToken: fbToken.trim(), pageId: fbPageId.trim() || undefined })); setFbToken(""); setFbPageId(""); toast("success", "Facebook Page connected"); } catch (err) { fail(err, "Token was not accepted"); } finally { setBusy(null); }
  };
  const disconnectPage = async () => {
    if (!confirm(`Disconnect the Facebook Page from ${brand?.name}? Posts won't go to it until you connect it again.`)) return;
    setBusy("fbdisconnect");
    try { fbPage.setData(await api.facebookPageDisconnect(brandId)); toast("success", "Facebook Page disconnected"); } catch (e) { fail(e); } finally { setBusy(null); }
  };

  const twin = { enabled: !!brand?.trialTwin?.enabled, leadHours: brand?.trialTwin?.leadHours ?? 3, graduation: brand?.trialTwin?.graduation ?? "MANUAL" };
  const saveTwin = async (b: Partial<TrialTwinSettings>) => {
    setBusy("twin");
    try { upsert(await api.updateBrand(brandId, { trialTwin: b })); toast("success", "Saved"); } catch (e) { fail(e, "Couldn't save"); } finally { setBusy(null); }
  };

  const oauth = async () => {
    setBusy("oauth");
    setSteps(null);
    try {
      const r = await api.igAuthUrl(brandId, mode);
      if (r.url) { window.location.href = r.url; return; }
      setSteps(r.instructions ?? "Set up the app in Settings first.");
      setBusy(null);
    } catch (e) { fail(e, "Couldn't start the login"); setBusy(null); }
  };
  const paste = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("token");
    try { upsert(await api.igToken(brandId, token.trim(), igUserId.trim(), mode)); setToken(""); setIgUserId(""); toast("success", "Instagram connected"); } catch (err) { fail(err, "Token was not accepted"); } finally { setBusy(null); }
  };
  const disconnect = async () => {
    if (!confirm(`Disconnect Instagram from ${brand?.name}? Scheduled posts won't publish until you reconnect.`)) return;
    setBusy("disconnect");
    try { upsert(await api.igDisconnect(brandId)); toast("success", "Instagram disconnected"); } catch (e) { fail(e); } finally { setBusy(null); }
  };

  return (
    <div>
      <PageHeader icon={<Instagram className="size-5" />} title="Instagram" subtitle={`Connect ${brand?.name ?? "this brand"}'s Instagram professional account to auto-post and auto-reply.`} />
      {connected ? (
        <div className="space-y-6">
          <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 via-pink-500 to-violet-600 text-white"><Instagram className="size-6" /></div>
            <div className="flex-1">
              <div className="flex items-center gap-2 font-semibold">{brand?.instagramHandle ? `@${brand.instagramHandle.replace(/^@/, "")}` : "Instagram account"}<Badge tone="green">Connected</Badge></div>
              {brand?.igUserId && <div className="text-xs text-zinc-500">IG user id {brand.igUserId} · {brand.igAuthMode === "facebook_login" ? "Unified login (graph.facebook.com)" : "Instagram Login (graph.instagram.com)"}</div>}
            </div>
            <Button variant="secondary" icon={<LogOut className="size-4" />} loading={busy === "disconnect"} onClick={disconnect}>Disconnect</Button>
          </Card>
          {fbPage.data && (
            <Card className="space-y-3 p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold">Also post to the Facebook Page</div>
                  <div className="text-xs text-zinc-500">After Instagram confirms a post, the same image, carousel or reel and caption go to the linked Page. Stories aren't copied. A Facebook problem never affects the Instagram post.{brand?.igAuthMode !== "facebook_login" ? " Needs the Unified login connection." : ""}</div>
                </div>
                <Toggle checked={fbPage.data.enabled} disabled={busy !== null || !fbPage.data.pageId} label="Also post to the Facebook Page" onChange={(v) => savePage({ enabled: v })} />
              </div>
              <Field label="Facebook Page id" hint="The Page's numeric id">
                <div className="flex gap-2">
                  <Input inputMode="numeric" value={pageIdInput ?? fbPage.data.pageId ?? ""} onChange={(e) => setPageIdInput(e.target.value.replace(/\D/g, ""))} className="max-w-60" />
                  <Button size="sm" variant="secondary" disabled={pageIdInput === null || busy !== null} onClick={() => savePage({ pageId: pageIdInput ?? "" })}>Save</Button>
                </div>
              </Field>
            </Card>
          )}
          <Card className="space-y-3 p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold">Also post every reel as a trial reel</div>
                <div className="text-xs text-zinc-500">When you approve a reel, Studio makes a copy with the best other hook and posts it as a trial reel (shown to non-followers first) before the normal reel, so you see which hook works better. Your approval of the reel covers its trial copy. The copy goes to Instagram only, without collaborators. Instagram allows trial reels on public professional accounts with 200+ followers.</div>
              </div>
              <Toggle checked={twin.enabled} disabled={busy !== null} label="Also post every reel as a trial reel" onChange={(v) => saveTwin({ enabled: v })} />
            </div>
            {twin.enabled && (
              <div className="flex flex-wrap gap-4">
                <Field label="Trial goes out" hint="Instagram gives a trial less reach if it has already seen the same video">
                  <Select value={String(twin.leadHours)} disabled={busy !== null} onChange={(e) => saveTwin({ leadHours: Number(e.target.value) })}>
                    {[1, 2, 3, 6, 12, 24].map((h) => <option key={h} value={h}>{h} hour{h === 1 ? "" : "s"} before the reel</option>)}
                  </Select>
                </Field>
                <Field label="After the trial" hint="Sharing it to followers puts it on your grid next to the normal reel">
                  <Select value={twin.graduation} disabled={busy !== null} onChange={(e) => saveTwin({ graduation: e.target.value as TrialTwinSettings["graduation"] })}>
                    <option value="MANUAL">I share it myself in the Instagram app</option>
                    <option value="SS_PERFORMANCE">Instagram shares it if it does well</option>
                  </Select>
                </Field>
              </div>
            )}
          </Card>
          <div className="grid gap-4 sm:grid-cols-2">
            {insights.loading ? <><Skeleton className="h-24" /><Skeleton className="h-24" /></> : (
              <>
                <Stat icon={<Users className="size-4" />} label="Followers" value={insights.data?.followers} />
                <Stat icon={<Instagram className="size-4" />} label="Posts" value={insights.data?.mediaCount} />
              </>
            )}
          </div>
          {insights.error ? (
            <Card className="p-4 text-sm text-zinc-500">Couldn't load insights: {insights.error instanceof Error ? insights.error.message : "unknown error"}</Card>
          ) : null}
          {(insights.data?.recent?.length ?? 0) > 0 && (
            <Card className="overflow-hidden">
              <div className="border-b border-zinc-200 px-5 py-3 font-semibold dark:border-zinc-800">Recent posts</div>
              {insights.data?.metricsError ? (
                <div className="border-b border-zinc-200 bg-amber-50 px-5 py-2 text-xs text-amber-800 dark:border-zinc-800 dark:bg-amber-950/40 dark:text-amber-200">
                  Views, reach, sends and saves need the insights permission: reconnect Instagram above to see them. ({insights.data.metricsError})
                </div>
              ) : null}
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {insights.data!.recent.map((r) => (
                  <li key={r.id} className="flex items-center gap-4 px-5 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{r.caption || <span className="text-zinc-400">No caption</span>}</div>
                      <div className="text-xs text-zinc-500">{fmtDate(r.timestamp)}</div>
                    </div>
                    {r.views !== undefined && <span className="tabular-nums text-zinc-600 dark:text-zinc-400" title="Views">{r.views} views</span>}
                    {r.reach !== undefined && <span className="hidden tabular-nums text-zinc-500 sm:inline" title="Accounts reached">{r.reach} reach</span>}
                    {r.shares !== undefined && <span className="tabular-nums text-zinc-500" title="Shares (sends)">{r.shares} sends</span>}
                    {r.saves !== undefined && <span className="hidden tabular-nums text-zinc-500 sm:inline" title="Saves">{r.saves} saves</span>}
                    {r.avgWatchSec !== undefined && <span className="tabular-nums text-zinc-500" title="Average watch time">{r.avgWatchSec}s avg</span>}
                    <span className="flex items-center gap-1 tabular-nums text-zinc-600 dark:text-zinc-400"><Heart className="size-4" />{r.likeCount}</span>
                    <span className="flex items-center gap-1 tabular-nums text-zinc-600 dark:text-zinc-400"><MessageCircle className="size-4" />{r.commentsCount}</span>
                    {fbPage.data?.pageId && (
                      <button
                        className="text-xs font-medium text-zinc-500 hover:text-violet-600 disabled:opacity-50"
                        disabled={busy !== null}
                        title="Post this to the Facebook Page (the Instagram post isn't changed)"
                        onClick={async () => {
                          if (!confirm("Post this Instagram post to the Facebook Page now? It goes public.")) return;
                          setBusy(`fb-${r.id}`);
                          try { const x = await request<{ fbPostId: string }>("POST", `/api/brands/${brandId}/facebook-repost`, { igMediaId: r.id }); toast("success", "Posted to the Facebook Page", x.fbPostId); }
                          catch (e) { fail(e, "Couldn't post to Facebook"); } finally { setBusy(null); }
                        }}
                      >{busy === `fb-${r.id}` ? "Posting…" : "To Facebook"}</button>
                    )}
                    <a href={r.permalink} target="_blank" rel="noreferrer" className="text-zinc-400 hover:text-violet-600" aria-label="Open on Instagram"><ExternalLink className="size-4" /></a>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      ) : (
        <div className="space-y-6">
        {fbPage.data && (
          <Card className="space-y-3 p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 font-semibold">Facebook Page without Instagram{fbPage.data.login && <Badge tone={fbPage.data.direct ? "green" : "gray"}>{fbPage.data.direct ? "Connected" : "Off"}</Badge>}</div>
                <div className="text-xs text-zinc-500">For a brand with no Instagram account: approved images, carousels and reels go straight to the Page (stories aren't). Connecting Instagram later puts Instagram first again and the Page gets a copy.</div>
              </div>
              {fbPage.data.login && <Toggle checked={fbPage.data.enabled} disabled={busy !== null} label="Post to the Facebook Page" onChange={(v) => savePage({ enabled: v })} />}
            </div>
            {fbPage.data.login ? (
              <div className="flex items-center justify-between gap-3 text-sm">
                <span>{fbPage.data.login.pageName ?? "Page"} <span className="text-xs text-zinc-500">(id {fbPage.data.login.pageId})</span></span>
                <Button size="sm" variant="secondary" icon={<LogOut className="size-4" />} loading={busy === "fbdisconnect"} onClick={disconnectPage}>Disconnect</Button>
              </div>
            ) : (
              <form onSubmit={pastePage} className="space-y-3">
                <p className="text-xs text-zinc-500">Meta Business settings → Users → System users: give the system user the Page (content permission), then Generate token with pages_show_list, pages_read_engagement and pages_manage_posts. A Page access token works too. Stored on the server, never shown again.</p>
                <Field label="Access token"><Input type="password" autoComplete="off" value={fbToken} onChange={(e) => setFbToken(e.target.value)} placeholder="EAA…" /></Field>
                <Field label="Page id" hint="Optional. Needed only if the token reaches several Pages"><Input inputMode="numeric" value={fbPageId} onChange={(e) => setFbPageId(e.target.value.replace(/\D/g, ""))} className="max-w-60" /></Field>
                <Button type="submit" disabled={!fbToken.trim()} loading={busy === "fbtoken"}>Connect the Page</Button>
              </form>
            )}
          </Card>
        )}
        <Card className="p-5">
          <Field label="Connection method" hint="Match the API setup tab of your Meta app. New Meta apps only offer Unified login.">
            <Select value={mode} onChange={(e) => { setModePick(e.target.value as IgAuthMode); setSteps(null); }}>
              <option value="instagram_login">Instagram Login (API setup with Instagram login)</option>
              <option value="facebook_login">Unified login (Facebook): API setup with Unified login</option>
            </Select>
          </Field>
        </Card>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="flex flex-col p-6">
            <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 via-pink-500 to-violet-600 text-white"><Instagram className="size-6" /></div>
            <h2 className="text-lg font-semibold">{unified ? "Connect with Facebook Login for Business" : "Connect with Instagram"}</h2>
            <p className="mt-1 flex-1 text-sm text-zinc-600 dark:text-zinc-400">
              {unified
                ? <>Log in with Facebook or Instagram and choose the business and Instagram account. Needs the Meta App ID, App Secret and (for a never-expiring token) Configuration ID in <Link to="/settings" className="font-medium text-violet-600 dark:text-violet-300">Settings</Link>.</>
                : <>Log in with Instagram and allow publishing, comments and messages. Needs a Business or Creator account and your Instagram App ID & secret in <Link to="/settings" className="font-medium text-violet-600 dark:text-violet-300">Settings</Link>.</>}
            </p>
            {steps && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{steps}</p>}
            <Button variant="primary" size="lg" className="mt-5" loading={busy === "oauth"} icon={<Instagram className="size-4" />} onClick={oauth}>{unified ? "Log in with Facebook" : "Connect with Instagram"}</Button>
          </Card>
          <Card className="p-6">
            <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"><KeyRound className="size-6" /></div>
            <h2 className="text-lg font-semibold">{unified ? "Or paste a system-user token" : "Or paste a long-lived token"}</h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              {unified
                ? "Meta Business settings → Users → System users → Generate token (this app; instagram_basic, instagram_content_publish, instagram_manage_comments, instagram_manage_messages). Stored on the server, never shown again."
                : "Generated in the Meta developer dashboard. Stored on the server and never shown again."}
            </p>
            <form onSubmit={paste} className="mt-4 space-y-3">
              <Field label="Access token"><Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={unified ? "EAA…" : "IGAA…"} /></Field>
              <Field label="IG user id" hint={unified ? "Optional. Needed only if the token reaches several accounts" : "Optional. We'll look it up"}><Input value={igUserId} onChange={(e) => setIgUserId(e.target.value)} /></Field>
              <Button type="submit" disabled={!token.trim()} loading={busy === "token"}>Save token</Button>
            </form>
          </Card>
        </div>
        </div>
      )}
    </div>
  );
}

export default function InstagramPage() {
  return <NeedBrand>{(id) => <InstagramInner key={id} brandId={id} />}</NeedBrand>;
}
