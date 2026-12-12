// Personal settings on a hosted Studio: your own Claude token and keys, which AI to use, and your voice and music
// defaults. Anything left empty uses the Studio's shared setting. Saved keys are never shown again, only their last 4.
import { useEffect, useState } from "react";
import { Bot, Mic, Radar, Save, Store, Video } from "lucide-react";
import { api, request } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useToast } from "../state/toast";
import { Button, Field, Input, Select, Skeleton } from "./ui";
import { SecretField, Section } from "./settings-ui";
import { isOwner, useMe } from "../state/me";

type Secret = { set: boolean; last4?: string };
const SECRETS = ["claudeOauthToken", "anthropicApiKey", "apifyToken", "pexelsApiKey", "pixabayApiKey", "geminiApiKey", "upliftApiKey", "etsyApiKey"] as const;
const PLAIN = ["llmProvider", "anthropicModel", "voice", "autoVoiceover", "autoMusic", "musicVolume", "defaultMusicMood"] as const;
type SecretKey = (typeof SECRETS)[number];
type PlainKey = (typeof PLAIN)[number];
export type MySettingsView = Record<SecretKey, Secret> & Partial<Record<PlainKey, string>>;

const blankSecrets = () => Object.fromEntries(SECRETS.map((k) => [k, ""])) as Record<SecretKey, string>;
const plainOf = (v: MySettingsView) => Object.fromEntries(PLAIN.map((k) => [k, v[k] ?? ""])) as Record<PlainKey, string>;
const SAME = "Same as the Studio";

export function MySettings() {
  const { toast, fail } = useToast();
  const q = useApi(() => request<MySettingsView>("GET", "/api/me/settings"), []);
  const voices = useApi(() => api.voices(), []);
  const tracks = useApi(() => api.music(), []);
  const [p, setP] = useState<Record<PlainKey, string>>(() => plainOf({} as MySettingsView));
  const [sec, setSec] = useState(blankSecrets);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const me = useMe();
  useEffect(() => void (q.data && setP(plainOf(q.data))), [q.data]);
  if (!q.data) return q.error ? <p className="text-sm text-zinc-500">Couldn't load your settings: {(q.error as Error).message}</p> : <Skeleton className="h-64" />;
  const v = q.data;

  const send = async (patch: Record<string, string>, ok: string) => {
    setSaving(true);
    try {
      q.setData(await request<MySettingsView>("PATCH", "/api/me/settings", patch));
      setSec(blankSecrets());
      toast("success", ok);
    } catch (err) {
      fail(err, "Couldn't save");
    } finally {
      setSaving(false);
    }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const patch: Record<string, string> = {};
    for (const k of PLAIN) if (p[k] !== (v[k] ?? "")) patch[k] = p[k];
    for (const k of SECRETS) if (sec[k].trim()) patch[k] = sec[k].trim();
    if (!Object.keys(patch).length) return toast("info", "Nothing to save");
    void send(patch, "Saved");
  };
  const secret = (k: SecretKey, label: string, placeholder?: string, hint?: React.ReactNode) => (
    <div>
      <SecretField label={label} isSet={v[k].set} last4={v[k].last4} value={sec[k]} onChange={(x) => setSec({ ...sec, [k]: x })} placeholder={placeholder} hint={hint} />
      {v[k].set && (
        <button type="button" className="mt-1 text-xs text-zinc-500 underline" disabled={saving} onClick={() => void send({ [k]: "" }, "Removed. The Studio's shared one applies again")}>
          Remove mine
        </button>
      )}
    </div>
  );
  const onOff = (k: "autoVoiceover" | "autoMusic", label: string) => (
    <Field label={label}>
      <Select value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value })}>
        <option value="">{SAME}</option>
        <option value="true">On</option>
        <option value="false">Off</option>
      </Select>
    </Field>
  );

  return (
    <form onSubmit={save} className="space-y-6">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        These apply to you and to the brands you own. Leave a field empty to use the Studio's shared setting. Saved keys are stored encrypted and never shown again, only their last 4 characters.
      </p>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section icon={<Bot className="size-5" />} title="Claude account" desc="Studio writes your captions, scripts and replies with this. Your brands' daily jobs use it too.">
          {me && isOwner(me) ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">Your Claude token goes in one place, Settings → Studio → AI. Studio uses it for everything.</p>
          ) : (
            <>
              {secret("claudeOauthToken", "Claude subscription token (Pro/Max)", "sk-ant-oat01-…", <>Run <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono dark:bg-zinc-800">claude setup-token</code> in a terminal, sign in, and paste what it prints.</>)}
              {secret("anthropicApiKey", "Anthropic API key (pay as you go)", "sk-ant-…")}
            </>
          )}
          <Field label="Use">
            <Select value={p.llmProvider} onChange={(e) => setP({ ...p, llmProvider: e.target.value })}>
              <option value="">Automatic: subscription if set, otherwise API key</option>
              <option value="subscription">Claude subscription only</option>
              <option value="api">API key only</option>
            </Select>
          </Field>
          <Field label="Model" hint="Empty uses the Studio's model.">
            <Input list="my-models" value={p.anthropicModel} onChange={(e) => setP({ ...p, anthropicModel: e.target.value })} placeholder="claude-sonnet-5-5" />
            <datalist id="my-models"><option value="claude-sonnet-5-5" /><option value="claude-opus-5-5" /></datalist>
          </Field>
          <div className="flex items-center gap-2">
            <Button size="sm" loading={testing} onClick={async () => {
              setTesting(true);
              try {
                const r = await request<{ ok: boolean; mode: string | null; ms?: number; message?: string }>("POST", "/api/me/settings/test-llm", {});
                if (r.ok) toast("success", `Claude works (${r.mode === "subscription" ? "subscription" : "API key"}, ${Math.round((r.ms ?? 0) / 100) / 10}s)`);
                else toast("error", "Claude isn't working", r.message);
              } catch (err) { fail(err, "Test failed"); } finally { setTesting(false); }
            }}>Test Claude</Button>
            <span className="text-xs text-zinc-500">Save first, then test.</span>
          </div>
        </Section>

        <Section icon={<Mic className="size-5" />} title="Voice and music" desc="Used when your reels are made.">
          {onOff("autoVoiceover", "Narrate scenes that have voiceover lines")}
          <Field label="Voice">
            <Select value={p.voice} onChange={(e) => setP({ ...p, voice: e.target.value })}>
              <option value="">{SAME}</option>
              {p.voice && !(voices.data ?? []).some((x) => x.id === p.voice) && <option value={p.voice}>{p.voice}</option>}
              {(voices.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name} · {x.gender}, {x.accent}</option>)}
            </Select>
          </Field>
          {onOff("autoMusic", "Add background music")}
          <Field label="Music volume">
            <Select value={p.musicVolume} onChange={(e) => setP({ ...p, musicVolume: e.target.value })}>
              <option value="">{SAME}</option>
              {[0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((n) => <option key={n} value={String(n)}>{Math.round(n * 100)}%</option>)}
            </Select>
          </Field>
          <Field label="Music mood">
            <Select value={p.defaultMusicMood} onChange={(e) => setP({ ...p, defaultMusicMood: e.target.value })}>
              <option value="">{SAME}</option>
              {(tracks.data ?? []).filter((t) => t.source === "builtin").map((t) => <option key={t.id} value={t.mood}>{t.name}</option>)}
            </Select>
          </Field>
        </Section>

        <Section icon={<Radar className="size-5" />} title="Market research" desc="Your own Apify account for research runs on your brands.">
          {secret("apifyToken", "Apify API token", "apify_api_…")}
        </Section>

        <Section icon={<Video className="size-5" />} title="Stock video and photos" desc="Your own keys for free b-roll.">
          {secret("pexelsApiKey", "Pexels API key")}
          {secret("pixabayApiKey", "Pixabay API key")}
        </Section>

        <Section icon={<Video className="size-5" />} title="Voice-over" desc="Urdu narration from Uplift AI; Urdu and English from Google AI Studio.">
          {secret("upliftApiKey", "Uplift AI API key", "sk_api_…")}
          {secret("geminiApiKey", "Google AI Studio (Gemini) API key", "AIza…")}
        </Section>

        <Section icon={<Store className="size-5" />} title="Etsy" desc="Reads your shop's listings for product reels.">
          {secret("etsyApiKey", "Etsy API key", "keystring:shared_secret")}
        </Section>
      </div>
      {me && !isOwner(me) && (
        <p className="text-sm text-zinc-500">The daily spend limit, outreach and the company mailbox are set by the owner, so you can't change them here.</p>
      )}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={saving} icon={<Save className="size-4" />}>Save my settings</Button>
      </div>
    </form>
  );
}
