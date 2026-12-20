import { useEffect, useMemo, useState } from "react";
import { Clapperboard, RotateCcw, Save } from "lucide-react";
import { api, type StylesResponse } from "../lib/api";
import type { Brand } from "../lib/types";
import { useBrands } from "../state/brand";
import { useToast } from "../state/toast";
import { DEFAULT_REEL_RECIPE, REEL_FORMATS, normalizeReelRecipe, sceneSeconds, type ReelRecipe } from "../../../shared/reel-recipe.ts";
import { Button, Card, Field, Input, Select, Toggle } from "./ui";

const chip = (on: boolean) =>
  `rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition ${
    on ? "bg-violet-600 text-white ring-violet-600" : "bg-white text-zinc-700 ring-zinc-200 hover:ring-violet-400 dark:bg-zinc-950 dark:text-zinc-300 dark:ring-zinc-700"
  }`;

function Switch({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="text-sm font-medium">{label}</div>
        <div className="text-xs text-zinc-500">{hint}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

/**
 * The brand's reel recipe: how planned reels look and move (pacing, hook opener, retention effects, formats,
 * styles, captions, CTA). Saved on the brand; the weekly plan and autopilot both use it.
 */
export function ReelRecipeCard({ brand }: { brand: Brand }) {
  const { upsert } = useBrands();
  const { fail, toast } = useToast();
  const saved = useMemo(() => normalizeReelRecipe(brand.reelRecipe), [brand.reelRecipe]);
  const [r, setR] = useState<ReelRecipe>(saved);
  const [opts, setOpts] = useState<StylesResponse | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setR(saved), [saved]);
  useEffect(() => { api.styles().then(setOpts).catch(() => setOpts(null)); }, []);
  const dirty = JSON.stringify(r) !== JSON.stringify(saved);
  const set = <K extends keyof ReelRecipe>(k: K, v: ReelRecipe[K]) => setR((x) => ({ ...x, [k]: v }));
  const toggleIn = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const save = async (next: ReelRecipe | null) => {
    setBusy(true);
    try {
      upsert(await api.updateBrand(brand.id, { reelRecipe: next }));
      toast("success", next ? "Reel recipe saved" : "Reel recipe reset", "New reels use it from now on.");
    } catch (e) { fail(e, "Couldn't save the reel recipe"); } finally { setBusy(false); }
  };

  const reelStyles = (opts?.styles ?? []).filter((s) => s.supports.includes("reel"));
  return (
    <Card className="space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-300"><Clapperboard className="size-5" /></div>
          <div>
            <div className="font-semibold">Reel recipe</div>
            <div className="text-xs text-zinc-500">How every new reel for {brand.name} hooks, moves and sells. Changes apply to the next plan.</div>
          </div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={<RotateCcw className="size-4" />} disabled={busy} onClick={() => save(null)}>Defaults</Button>
          <Button size="sm" variant="primary" icon={<Save className="size-4" />} disabled={!dirty} loading={busy} onClick={() => save(r)}>Save</Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Pacing" hint={`Hook ${sceneSeconds(r.pacing, 0)} s, then a cut every ${sceneSeconds(r.pacing, 1)} s`}>
          <Select value={r.pacing} onChange={(e) => set("pacing", e.target.value as ReelRecipe["pacing"])}>
            <option value="fast">Fast (best for reach)</option>
            <option value="standard">Standard</option>
            <option value="calm">Calm</option>
          </Select>
        </Field>
        <Field label="Longest reel" hint="Seconds, opener and end card included">
          <Input type="number" min={10} max={60} value={r.maxSeconds} onChange={(e) => set("maxSeconds", Number(e.target.value) || DEFAULT_REEL_RECIPE.maxSeconds)} />
        </Field>
        <Field label="Hook opener" hint="A pattern break before scene 1">
          <Select value={r.opener} onChange={(e) => set("opener", e.target.value as ReelRecipe["opener"])}>
            <option value="auto">Auto: picked from the content (devotional: light, ink or message · AI / creator brands: prompt, before/after, real-or-AI or comment)</option>
            <option value="fakeout">Fake scroll-away, every reel</option>
            <option value="loading">Loading bar stuck at 99%, every reel</option>
            <option value="light">Crack of light, every reel</option>
            <option value="ink">Calligraphy in ink, every reel</option>
            <option value="message">Phone message, every reel</option>
            <option value="prompt">Prompt → result, every reel</option>
            <option value="beforeafter">Before / after wipe, every reel</option>
            <option value="realai">Real or AI? scan, every reel</option>
            <option value="comment">Comment reply, every reel</option>
            <option value="off">Off</option>
          </Select>
        </Field>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Switch label="Hook punch" hint="Headline on screen at once, zoom punch + flash" checked={r.hookPunch} onChange={(v) => set("hookPunch", v)} />
        <Switch label="Progress bar" hint="A bar that fills as the reel plays" checked={r.progressBar} onChange={(v) => set("progressBar", v)} />
        <Switch label="Jump-cut zooms" hint="A quick zoom on every cut" checked={r.punchZooms} onChange={(v) => set("punchZooms", v)} />
        <Switch label="Stock pictures" hint="Off: reels use only your own pictures (Brand brain), never internet stock. On: stock fills scenes none of your pictures fit." checked={r.stockPictures !== false} onChange={(v) => set("stockPictures", v)} />
        <Switch label="Tool screens" hint="A reel about an AI tool or launch gets pictures and demo clips from the tool's own site (scene 1 first) instead of stock" checked={r.toolScreens !== false} onChange={(v) => set("toolScreens", v)} />
        <Switch label="Real music" hint="Recorded tracks (CC BY / CC0, credit added to the caption) instead of Studio-made music" checked={!!r.realMusic} onChange={(v) => set("realMusic", v)} />
      </div>
      <Field label="Comment-keyword ask" hint="New accounts grow on saves and sends. Course or offer reels always ask for the keyword.">
        <Select value={String(r.keywordCtaEvery ?? 0)} onChange={(e) => set("keywordCtaEvery", Number(e.target.value) || undefined)}>
          <option value="0">Every reel ("Comment AI")</option>
          <option value="2">Every 2nd reel, the rest save / send</option>
          <option value="3">Every 3rd reel, the rest save / send</option>
          <option value="4">Every 4th reel, the rest save / send</option>
          <option value="6">Every 6th reel, the rest save / send</option>
        </Select>
      </Field>
      <Field label="Real pictures needed" hint="A reel that is mostly text cards waits outside Approvals. Studio first adds pictures to its empty scenes itself.">
        <Select value={String(r.pictureGate ?? 0)} onChange={(e) => set("pictureGate", Number(e.target.value) || undefined)}>
          <option value="0">Off</option>
          <option value="0.5">Scene 1 + half the scenes</option>
          <option value="0.75">Scene 1 + three quarters of the scenes</option>
          <option value="1">Every scene</option>
        </Select>
      </Field>
      {r.realMusic && (
        <Field label="Music sound" hint="Search words for the kind of music, e.g. epic energetic trailer. Empty = from each reel's mood.">
          <Input value={r.musicQuery ?? ""} onChange={(e) => set("musicQuery", e.target.value)} placeholder="epic energetic trailer" />
        </Field>
      )}

      <Field label="Formats to rotate" hint="None selected = all of them">
        <div className="flex flex-wrap gap-2">
          {REEL_FORMATS.map((f) => (
            <button key={f.id} type="button" title={f.description} className={chip(r.formats.includes(f.id))} onClick={() => set("formats", toggleIn(r.formats, f.id))}>{f.name}</button>
          ))}
        </div>
      </Field>

      <Field label="Visual styles" hint="None selected = the styles that fit your brand">
        <div className="flex flex-wrap gap-2">
          {reelStyles.map((s) => (
            <button key={s.id} type="button" title={s.description} className={chip(r.styles.includes(s.id))} onClick={() => set("styles", toggleIn(r.styles, s.id))}>{s.name}</button>
          ))}
          {!reelStyles.length && <span className="text-xs text-zinc-500">Styles load when the API is running.</span>}
        </div>
      </Field>

      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Captions">
          <Select value={r.captionStyle} onChange={(e) => set("captionStyle", e.target.value)}>
            <option value="auto">Auto (bold word-by-word)</option>
            {(opts?.captionStyles ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="End-card ask" hint="Empty = from your brand brain">
          <Input placeholder="Comment GUIDE and we'll DM you the link" value={r.cta?.text ?? ""} onChange={(e) => set("cta", e.target.value ? { text: e.target.value, keyword: r.cta?.keyword } : undefined)} />
        </Field>
        <Field label="Comment keyword" hint="One word people comment">
          <Input placeholder="GUIDE" value={r.cta?.keyword ?? ""} disabled={!r.cta?.text} onChange={(e) => r.cta && set("cta", { ...r.cta, keyword: e.target.value.toUpperCase() })} />
        </Field>
      </div>
    </Card>
  );
}
