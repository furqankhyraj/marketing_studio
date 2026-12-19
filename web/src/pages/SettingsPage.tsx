import { useEffect, useMemo, useState } from "react";
import { NavLink, Navigate, useSearchParams } from "react-router";
import { SecretField, Section } from "../components/settings-ui";
import { MySettings } from "../components/MySettings";
import { LimitsSettings } from "../components/LimitsSettings";
import { OffersSettings } from "../components/OffersSettings";
import { Settings as CompanySettings, Mailbox } from "./Company";
import { isOwner, useMe } from "../state/me";
import { cx } from "../lib/format";
import { Bot, Globe, HardDrive, Mic, Music, Save, Settings as SettingsIcon, Store, Video , Radar } from "lucide-react";
import { StorageSection } from "../components/StorageSection";
import { AccountSection } from "../components/AccountSection";
import { Instagram } from "../components/icons";
import { api, type SettingsPatch, type SettingsX } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { Badge, Button, EmptyState, Field, Input, PageHeader, Select, Skeleton, Toggle } from "../components/ui";

const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5"];

function StudioSettings({ tabs, hosted }: { tabs: React.ReactNode; hosted: boolean }) {
  const { toast, fail } = useToast();
  const q = useApi(() => api.settings(), []);
  const voices = useApi(() => api.voices(), []);
  const tracks = useApi(() => api.music(), []);
  const s = q.data;
  const [f, setF] = useState({ anthropicModel: "", igAppId: "", fbAppId: "", fbConfigId: "", publicBaseUrl: "", timezone: "", autoPublish: true, voice: "", autoVoiceover: true });
  const [mu, setMu] = useState({ autoMusic: true, musicVolume: 0.3, defaultMusicMood: "", musicTakes: 12, soundNoRepeat: 15, sfxPacks: 12, sfxTransitions: 2 });
  const [secrets, setSecrets] = useState({ anthropicApiKey: "", claudeOauthToken: "", igAppSecret: "", fbAppSecret: "", pexelsApiKey: "", pixabayApiKey: "", geminiApiKey: "", etsyApiKey: "", apifyToken: "" });
  const [provider, setProvider] = useState<"auto" | "api" | "subscription">("auto");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const zones = useMemo(() => { try { return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone"); } catch { return []; } }, []);

  const load = (x: SettingsX) => {
    setF({ anthropicModel: x.anthropicModel ?? "", igAppId: x.igAppId ?? "", fbAppId: x.fbAppId ?? "", fbConfigId: x.fbConfigId ?? "", publicBaseUrl: x.publicBaseUrl ?? "", timezone: x.timezone ?? "", autoPublish: x.autoPublish ?? true, voice: x.voice ?? "", autoVoiceover: x.autoVoiceover ?? true });
    setProvider(x.llmProvider ?? "auto");
    setMu({ autoMusic: x.autoMusic ?? true, musicVolume: x.musicVolume ?? 0.3, defaultMusicMood: x.defaultMusicMood ?? "", musicTakes: x.musicTakes ?? 12, soundNoRepeat: x.soundNoRepeat ?? 15, sfxPacks: x.sfxPacks ?? 12, sfxTransitions: x.sfxTransitions ?? 2 });
  };
  useEffect(() => { if (s) load(s); }, [s]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s) return;
    const patch: SettingsPatch = {};
    if (f.anthropicModel !== (s.anthropicModel ?? "")) patch.anthropicModel = f.anthropicModel;
    if (provider !== (s.llmProvider ?? "auto")) patch.llmProvider = provider;
    if (f.igAppId !== (s.igAppId ?? "")) patch.igAppId = f.igAppId;
    if (f.fbAppId !== (s.fbAppId ?? "")) patch.fbAppId = f.fbAppId;
    if (f.fbConfigId !== (s.fbConfigId ?? "")) patch.fbConfigId = f.fbConfigId;
    if (f.publicBaseUrl !== (s.publicBaseUrl ?? "")) patch.publicBaseUrl = f.publicBaseUrl.replace(/\/+$/, "");
    if (f.timezone !== (s.timezone ?? "")) patch.timezone = f.timezone;
    if (f.autoPublish !== s.autoPublish) patch.autoPublish = f.autoPublish;
    if (f.voice && f.voice !== (s.voice ?? "")) patch.voice = f.voice;
    if (f.autoVoiceover !== (s.autoVoiceover ?? true)) patch.autoVoiceover = f.autoVoiceover;
    if (mu.autoMusic !== (s.autoMusic ?? true)) patch.autoMusic = mu.autoMusic;
    if (mu.musicVolume !== (s.musicVolume ?? 0.3)) patch.musicVolume = mu.musicVolume;
    if (mu.defaultMusicMood !== (s.defaultMusicMood ?? "")) patch.defaultMusicMood = mu.defaultMusicMood;
    if (mu.musicTakes !== (s.musicTakes ?? 12)) patch.musicTakes = mu.musicTakes;
    if (mu.soundNoRepeat !== (s.soundNoRepeat ?? 15)) patch.soundNoRepeat = mu.soundNoRepeat;
    if (mu.sfxPacks !== (s.sfxPacks ?? 12)) patch.sfxPacks = mu.sfxPacks;
    if (mu.sfxTransitions !== (s.sfxTransitions ?? 2)) patch.sfxTransitions = mu.sfxTransitions;
    for (const [k, v] of Object.entries(secrets)) if (v.trim()) (patch as Record<string, string>)[k] = v.trim();
    if (!Object.keys(patch).length) return toast("info", "Nothing to save");
    setSaving(true);
    try {
      const next = await api.updateSettings(patch);
      q.setData(next);
      setSecrets({ anthropicApiKey: "", claudeOauthToken: "", igAppSecret: "", fbAppSecret: "", pexelsApiKey: "", pixabayApiKey: "", geminiApiKey: "", etsyApiKey: "", apifyToken: "" });
      toast("success", "Settings saved");
    } catch (err) { fail(err, "Couldn't save settings"); } finally { setSaving(false); }
  };

  const removeKey = async () => {
    setSaving(true);
    try {
      q.setData(await api.updateSettings({ anthropicApiKey: "" }));
      toast("success", "Key removed");
    } catch (err) { fail(err, "Couldn't remove the key"); } finally { setSaving(false); }
  };

  if (q.loading) return <div className="space-y-4"><Skeleton className="h-10 w-48" /><Skeleton className="h-56" /><Skeleton className="h-56" /></div>;
  if (!s)
    return (
      <EmptyState icon={<SettingsIcon className="size-6" />} title="Couldn't load settings" action={<Button onClick={() => q.reload()}>Retry</Button>}>
        Start the server: <code className="font-mono">npm run dev</code> in <code className="font-mono">server/</code>.
      </EmptyState>
    );

  const voiceList = voices.data ?? [];
  return (
    <>
    <form onSubmit={save}>
      <PageHeader
        icon={<SettingsIcon className="size-5" />}
        title="Settings"
        actions={<Button type="submit" variant="primary" loading={saving} icon={<Save className="size-4" />}>Save settings</Button>}
      />
      {tabs}
      <p className="my-5 text-sm text-zinc-600 dark:text-zinc-400">{hosted ? "Shared by everyone on this Studio. Anyone's own key or default under My settings is used first." : "Keys are stored on this computer and never shown again after saving."}</p>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section icon={<Bot className="size-5" />} title="AI" desc="Without a key, the app still works using built-in templates — or let Claude Desktop do the writing via MCP.">
          <SecretField label="Claude subscription token (Pro/Max)" isSet={!!s.claudeSubscriptionSet} value={secrets.claudeOauthToken} onChange={(v) => setSecrets({ ...secrets, claudeOauthToken: v })} placeholder="sk-ant-oat01-…" />
          <p className="-mt-2 text-xs text-zinc-500">Uses your Claude subscription instead of API billing. In a terminal run <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono dark:bg-zinc-800">claude setup-token</code>, sign in, and paste the token here. Needs Claude Code installed on this PC.</p>
          <SecretField label="Anthropic API key (pay as you go)" isSet={s.anthropicApiKeySet} value={secrets.anthropicApiKey} onChange={(v) => setSecrets({ ...secrets, anthropicApiKey: v })} placeholder="sk-ant-…" />
          {s.anthropicApiKeySet && (
            <button type="button" className="-mt-2 block text-xs text-zinc-500 underline" disabled={saving} onClick={() => confirm("Remove the saved Anthropic API key from Studio? It stays in the Claude Console.") && void removeKey()}>
              Remove this key
            </button>
          )}
          <Field label="Use">
            <Select value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
              <option value="auto">Automatic — subscription if set, otherwise API key</option>
              <option value="subscription">Claude subscription only</option>
              <option value="api">API key only</option>
            </Select>
          </Field>
          <div className="flex items-center gap-2">
            <Button size="sm" loading={testing} onClick={async () => {
              setTesting(true);
              try {
                const r = await api.testLlm();
                if (r.ok) toast("success", `Claude works (${r.mode === "subscription" ? "subscription" : "API key"}, ${Math.round((r.ms ?? 0) / 100) / 10}s)`, typeof r.sample === "string" ? r.sample : undefined);
                else toast("error", "Claude isn't working", r.message);
              } catch (err) { fail(err, "Test failed"); } finally { setTesting(false); }
            }}>Test Claude</Button>
            <span className="text-xs text-zinc-500">Save first, then test.</span>
          </div>
          <Field label="Model">
            <Input list="models" value={f.anthropicModel} onChange={(e) => setF({ ...f, anthropicModel: e.target.value })} placeholder="claude-sonnet-5-5" />
            <datalist id="models">{MODELS.map((m) => <option key={m} value={m} />)}</datalist>
          </Field>
        </Section>

        <Section icon={<Radar className="size-5" />} title="Research" desc="Market research reads Google results, competitors' Instagram profiles and the Meta / Google / TikTok ad libraries through Apify.">
          <SecretField label="Apify API token" isSet={!!s.apifyTokenSet} value={secrets.apifyToken} onChange={(v) => setSecrets({ ...secrets, apifyToken: v })} placeholder="apify_api_…" />
          <p className="-mt-2 text-xs text-zinc-500">Free account at apify.com → Settings → API &amp; Integrations → Personal API tokens. The free tier's $5/month credit covers a few full research runs (≈ $1 each).</p>
        </Section>

        <Section icon={<Instagram className="size-5" />} title="Instagram app" desc="From your Meta developer app. Older apps use Instagram Login; apps created since Meta switched to Unified login use the second block.">
          <div className="text-sm font-medium">API setup with Instagram login</div>
          <Field label="Instagram App ID"><Input value={f.igAppId} onChange={(e) => setF({ ...f, igAppId: e.target.value })} /></Field>
          <SecretField label="Instagram App Secret" isSet={s.igAppSecretSet} value={secrets.igAppSecret} onChange={(v) => setSecrets({ ...secrets, igAppSecret: v })} />
          <div className="border-t border-zinc-200 pt-4 text-sm font-medium dark:border-zinc-800">API setup with Unified login (Facebook Login for Business)</div>
          <Field label="Meta App ID" hint="App Dashboard → App settings → Basic"><Input value={f.fbAppId} onChange={(e) => setF({ ...f, fbAppId: e.target.value })} /></Field>
          <SecretField label="Meta App Secret" isSet={!!s.fbAppSecretSet} value={secrets.fbAppSecret} onChange={(v) => setSecrets({ ...secrets, fbAppSecret: v })} />
          <Field label="Configuration ID" hint="Optional. Facebook Login for Business → Configurations (System-user access token). Not a secret."><Input value={f.fbConfigId} onChange={(e) => setF({ ...f, fbConfigId: e.target.value })} /></Field>
          <p className="text-xs text-zinc-500">No login link needed if you connect with a system-user token pasted on the Instagram page.</p>
          <p className="text-xs text-zinc-500">OAuth redirect URL (add it to both setups in Meta): <code className="break-all rounded bg-zinc-100 px-1 py-0.5 font-mono dark:bg-zinc-800">{s.igRedirectUri ?? "(update the server to show it)"}</code></p>
        </Section>

        <Section icon={<Mic className="size-5" />} title="Voiceover" desc="Local text-to-speech narration for reels.">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">Auto voiceover</div>
              <div className="text-xs text-zinc-500">Narrate scenes that have voiceover lines and add word-timed captions</div>
            </div>
            <Toggle checked={f.autoVoiceover} onChange={(v) => setF({ ...f, autoVoiceover: v })} label="Auto voiceover" />
          </div>
          <Field label="Voice" hint={voices.error ? "Voice list unavailable — update the server to enable voices." : undefined}>
            <Select value={f.voice} onChange={(e) => setF({ ...f, voice: e.target.value })} disabled={!voiceList.length && !f.voice}>
              {!f.voice && <option value="">Default voice</option>}
              {f.voice && !voiceList.some((v) => v.id === f.voice) && <option value={f.voice}>{f.voice}</option>}
              {voiceList.map((v) => <option key={v.id} value={v.id}>{v.name} — {v.gender}, {v.accent}</option>)}
            </Select>
          </Field>
        </Section>

        <Section icon={<Music className="size-5" />} title="Music & audio" desc="Royalty-free background music, mixed under the voice and loudness-matched for Instagram.">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">Auto music</div>
              <div className="text-xs text-zinc-500">Add a track that fits the brand and post to every reel and story (unless you remove it on a post)</div>
            </div>
            <Toggle checked={mu.autoMusic} onChange={(v) => setMu({ ...mu, autoMusic: v })} label="Auto music" />
          </div>
          <Field label={`Music volume — ${Math.round(mu.musicVolume * 100)}%`} hint="Level of the music next to the voice. It dips further while someone is speaking. 30% suits most reels.">
            <input type="range" min={0} max={1} step={0.05} value={mu.musicVolume} onChange={(e) => setMu({ ...mu, musicVolume: Number(e.target.value) })} className="w-full accent-violet-600" aria-label="Music volume" />
          </Field>
          <Field label="Mood" hint="Automatic picks a mood from the brand and each post. Pick one to use it for every post.">
            <Select value={mu.defaultMusicMood} onChange={(e) => setMu({ ...mu, defaultMusicMood: e.target.value })}>
              <option value="">Automatic (recommended)</option>
              {(tracks.data ?? []).filter((t) => t.source === "builtin" && !t.id.includes("@")).map((t) => <option key={t.id} value={t.mood}>{t.name}</option>)}
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Takes per mood" hint="Each built-in mood comes in this many versions (other key, tempo, chords, instrument).">
              <Input type="number" min={1} max={60} value={mu.musicTakes} onChange={(e) => setMu({ ...mu, musicTakes: Math.max(1, Math.min(60, Math.round(Number(e.target.value) || 1))) })} />
            </Field>
            <Field label="Don't repeat for" hint="A new video skips the music and sound pack used by the brand's last this-many videos. 0 = off.">
              <Input type="number" min={0} max={200} value={mu.soundNoRepeat} onChange={(e) => setMu({ ...mu, soundNoRepeat: Math.max(0, Math.min(200, Math.round(Number(e.target.value) || 0))) })} />
            </Field>
            <Field label="Sound-effect packs" hint="Whoosh, pop, chime and tick sounds come in this many packs; each video gets one.">
              <Input type="number" min={1} max={60} value={mu.sfxPacks} onChange={(e) => setMu({ ...mu, sfxPacks: Math.max(1, Math.min(60, Math.round(Number(e.target.value) || 1))) })} />
            </Field>
            <Field label="Whooshes per reel" hint="How many scene changes get a whoosh/swipe sound. Fewer is calmer; 0 = none.">
              <Input type="number" min={0} max={20} value={mu.sfxTransitions} onChange={(e) => setMu({ ...mu, sfxTransitions: Math.max(0, Math.min(20, Math.round(Number(e.target.value) || 0))) })} />
            </Field>
          </div>
          {!!tracks.data?.length && (
            <details className="text-sm">
              <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">Listen to the tracks ({tracks.data.length})</summary>
              <ul className="mt-3 space-y-3">
                {tracks.data.map((t) => (
                  <li key={t.id}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{t.name}</span>
                      <Badge tone="gray">{t.source === "builtin" ? "built-in" : t.source}</Badge>
                    </div>
                    {t.description && <p className="text-xs text-zinc-500">{t.description}</p>}
                    <audio controls preload="none" src={t.url} className="mt-1 h-8 w-full" />
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-zinc-500">Add your own tracks by uploading audio files to a brand, or by putting files in <code className="font-mono">data/music/library/</code>.</p>
            </details>
          )}
        </Section>

        <Section icon={<HardDrive className="size-5" />} title="Storage" desc="Rendered videos are only needed until Instagram has them. Old ones can be removed to get disk space back.">
          <StorageSection />
        </Section>

        <Section icon={<Store className="size-5" />} title="Etsy" desc="Reads your shop's listings, photos and reviews to make product reels (Etsy page).">
          <SecretField label="Etsy API key" isSet={s.etsyApiKeySet} value={secrets.etsyApiKey} onChange={(v) => setSecrets({ ...secrets, etsyApiKey: v })} placeholder="keystring:shared_secret"
            hint={<>Paste <b>keystring:shared secret</b> from <a className="underline" href="https://www.etsy.com/developers/your-apps" target="_blank" rel="noreferrer">etsy.com/developers/your-apps</a>. Without a key, the 10 newest listings come from your shop's RSS feed.</>} />
        </Section>

        <Section icon={<Video className="size-5" />} title="Stock media" desc="Free b-roll when a brand has no uploaded media.">
          <SecretField label="Pexels API key" isSet={s.pexelsApiKeySet} value={secrets.pexelsApiKey} onChange={(v) => setSecrets({ ...secrets, pexelsApiKey: v })} />
          <SecretField label="Pixabay API key" isSet={s.pixabayApiKeySet} value={secrets.pixabayApiKey} onChange={(v) => setSecrets({ ...secrets, pixabayApiKey: v })} />
        </Section>

        <Section icon={<Video className="size-5" />} title="Voice-over" desc="All narration (Urdu, English, Arabic) comes from Google AI Studio. Without a working key, voiced reels fail with the reason; no other voice is used.">
          <SecretField label="Google AI Studio (Gemini) API key" isSet={!!s.geminiApiKeySet} value={secrets.geminiApiKey} onChange={(v) => setSecrets({ ...secrets, geminiApiKey: v })} />
        </Section>

        <Section icon={<Globe className="size-5" />} title="Publishing" desc="When and how approved posts go out.">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium">Auto-publish</div>
              <div className="text-xs text-zinc-500">Post approved content automatically at its scheduled time</div>
            </div>
            <Toggle checked={f.autoPublish} onChange={(v) => setF({ ...f, autoPublish: v })} label="Auto-publish" />
          </div>
          <Field label="Timezone">
            <Input list="zones" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} placeholder="Asia/Karachi" />
            <datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
          </Field>
          <Field label="Public base URL" hint="Optional tunnel URL (e.g. cloudflared) so Instagram can fetch carousel images.">
            <Input value={f.publicBaseUrl} onChange={(e) => setF({ ...f, publicBaseUrl: e.target.value })} placeholder="https://your-tunnel.trycloudflare.com" inputMode="url" />
          </Field>
        </Section>
      </div>
      <div className="mt-6 flex justify-end sm:hidden">
        <Button type="submit" variant="primary" loading={saving} className="w-full" icon={<Save className="size-4" />}>Save settings</Button>
      </div>
    </form>
    </>
  );
}

type Tab = "mine" | "studio" | "company" | "offers" | "limits";
const LABEL: Record<Tab, string> = { mine: "My settings", studio: "Studio", company: "Company", offers: "Offers & angles", limits: "Limits" };

function Tabs({ tabs, current }: { tabs: Tab[]; current: Tab }) {
  if (tabs.length < 2) return null;
  return (
    <nav className="-mt-2 flex gap-1 overflow-x-auto border-b border-zinc-200 dark:border-zinc-800" aria-label="Settings">
      {tabs.map((t) => (
        <NavLink key={t} to={`/settings?tab=${t}`} className={cx("shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium", t === current ? "border-violet-600 text-violet-700 dark:text-violet-300" : "border-transparent text-zinc-600 dark:text-zinc-400")}>
          {LABEL[t]}
        </NavLink>
      ))}
    </nav>
  );
}

/** One Settings page. On a hosted Studio everyone has My settings; the owner also sets what the whole Studio shares
 * (Studio) and the company's own setup (Company: agents' spend limit, approvals, reports, GitHub, the mailbox). */
export default function SettingsPage() {
  const me = useMe();
  const [params] = useSearchParams();
  if (!me) return <div className="space-y-4"><Skeleton className="h-10 w-48" /><Skeleton className="h-56" /></div>;
  const account = me.hosted && me.user ? me : undefined;
  const tabs: Tab[] = [...(account ? (["mine"] as Tab[]) : []), ...(isOwner(me) ? (["studio", "company", "offers"] as Tab[]) : []), "limits"];
  const asked = params.get("tab") as Tab | null;
  if (asked && !tabs.includes(asked)) return <Navigate to="/settings" replace />;
  const tab = asked ?? tabs[0];
  const nav = <Tabs tabs={tabs} current={tab} />;
  if (tab === "studio") return <StudioSettings tabs={nav} hosted={!!account} />;
  return (
    <>
      <PageHeader icon={<SettingsIcon className="size-5" />} title="Settings" />
      {nav}
      <div className="mt-5">
        {tab === "mine" && (
          <div className="space-y-6">
            <MySettings />
            <AccountSection me={account!} />
          </div>
        )}
        {tab === "limits" && <LimitsSettings canEdit={isOwner(me)} />}
        {tab === "offers" && <OffersSettings />}
        {tab === "company" && (
          <div className="space-y-8">
            <CompanySettings onChange={() => undefined} />
            <Mailbox />
          </div>
        )}
      </div>
    </>
  );
}
