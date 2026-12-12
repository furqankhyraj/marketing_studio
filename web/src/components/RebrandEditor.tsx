// Translate & rebrand editor (server/src/rebrand.ts): the new lines with their times, the areas to paint out (drawn
// on the video), the look and the brand end card. Saved with the post; Re-render makes the video.
import { useRef, useState } from "react";
import { Languages, Plus, Trash2 } from "lucide-react";
import type { Asset, ClipLine, ClipReelSpec, HideBox } from "../lib/types";
import { mediaUrl } from "../lib/format";
import { Button, Field, Input, Select } from "./ui";

const sec = (ms?: number) => (ms === undefined ? "" : String(Math.round(ms / 100) / 10));
const ms = (v: string) => (v.trim() === "" ? undefined : Math.max(0, Math.round(Number(v) * 1000)));

export function RebrandEditor({ spec, assets, onChange, onTranslate, translating }: {
  spec: ClipReelSpec;
  assets: Asset[];
  onChange: (s: ClipReelSpec) => void;
  onTranslate: () => void;
  translating?: boolean;
}) {
  const lines = spec.lines ?? [];
  const boxes = spec.hide ?? [];
  const src = assets.find((a) => a.id === spec.source.assetId)?.url;
  const durMs = spec.endMs - spec.startMs;
  const setLine = (i: number, p: Partial<ClipLine>) => onChange({ ...spec, lines: lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const setBox = (i: number, p: Partial<HideBox>) => onChange({ ...spec, hide: boxes.map((b, j) => (j === i ? { ...b, ...p } : b)) });

  // draw a box on the paused video: press, drag, release
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number }>();
  const at = (e: React.PointerEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const endDrag = () => {
    if (drag) {
      const b = { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) };
      if (b.w > 0.01 && b.h > 0.01) onChange({ ...spec, hide: [...boxes, b] });
    }
    setDrag(undefined);
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Look">
          <Select value={spec.lineLook ?? "card"} onChange={(e) => onChange({ ...spec, lineLook: e.target.value as "card" | "glow" })}>
            <option value="card">Card: centred lines on a dark band, key line in gold</option>
            <option value="glow">Glow: short blue glowing lines low down</option>
          </Select>
        </Field>
        <Field label="End card from (s)" hint="The brand's closing card covers the video from here">
          <Input type="number" step="0.1" value={sec(spec.endCard?.atMs)} onChange={(e) => onChange({ ...spec, endCard: ms(e.target.value) === undefined ? undefined : { ...spec.endCard, atMs: ms(e.target.value)! } })} />
        </Field>
        <Field label="End card line" hint="e.g. the dhikr, in the brand's Arabic font" className="sm:col-span-2">
          <Input dir="auto" value={spec.endCard?.line ?? ""} onChange={(e) => onChange({ ...spec, endCard: { atMs: spec.endCard?.atMs ?? Math.max(0, durMs - 3500), line: e.target.value || undefined } })} />
        </Field>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="text-sm font-semibold">Lines ({lines.length})</div>
          <div className="flex gap-2">
            <Button size="sm" icon={<Languages className="size-4" />} loading={translating} disabled={!lines.length} onClick={onTranslate} title="Rewrite every line in the brand's language (AI writer); the original stays under each line">Translate</Button>
            <Button size="sm" icon={<Plus className="size-4" />} onClick={() => { const last = lines[lines.length - 1]; const s0 = last ? last.endMs : 0; onChange({ ...spec, lines: [...lines, { text: "", startMs: s0, endMs: Math.min(durMs, s0 + 3000) }] }); }}>Add line</Button>
          </div>
        </div>
        {!lines.length && <p className="text-xs text-zinc-500">No lines yet. Add them here, or run this video through Clips first so its speech is transcribed.</p>}
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="rounded-lg border border-zinc-200 p-2 dark:border-zinc-700">
              <div className="flex items-center gap-2">
                <Input type="number" step="0.1" className="w-20" title="Start (s)" value={sec(l.startMs)} onChange={(e) => setLine(i, { startMs: ms(e.target.value) ?? 0 })} />
                <Input type="number" step="0.1" className="w-20" title="End (s)" value={sec(l.endMs)} onChange={(e) => setLine(i, { endMs: ms(e.target.value) ?? 0 })} />
                <Input dir="auto" value={l.text} onChange={(e) => setLine(i, { text: e.target.value })} />
                <label className="flex shrink-0 items-center gap-1 text-xs" title="Show this line in gold (the key line)"><input type="checkbox" checked={!!l.gold} onChange={(e) => setLine(i, { gold: e.target.checked || undefined })} />Gold</label>
                <Button size="sm" variant="ghost" aria-label="Remove line" onClick={() => onChange({ ...spec, lines: lines.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></Button>
              </div>
              {l.original && l.original !== l.text && <div dir="auto" className="mt-1 truncate px-1 text-xs text-zinc-500">Original: {l.original}</div>}
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1 text-sm font-semibold">Paint out ({boxes.length})</div>
        <p className="mb-2 text-xs text-zinc-500">Pause where another creator's handle or watermark shows, then drag a box over it. Set the seconds if it only shows for part of the video.</p>
        {src ? (
          <div ref={wrap} className="relative w-full touch-none select-none overflow-hidden rounded-lg bg-black" style={{ aspectRatio: `${spec.width} / ${spec.height}` }}
            onPointerDown={(e) => { if (!video.current?.paused) return; const p = at(e); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); (e.target as Element).setPointerCapture?.(e.pointerId); }}
            onPointerMove={(e) => { if (drag) { const p = at(e); setDrag({ ...drag, x1: p.x, y1: p.y }); } }}
            onPointerUp={endDrag}
          >
            <video ref={video} src={mediaUrl(src)} controls className="pointer-events-auto h-full w-full" />
            {[...boxes, ...(drag ? [{ x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) }] : [])].map((b, i) => (
              <div key={i} className="pointer-events-none absolute border-2 border-rose-500 bg-rose-500/25" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />
            ))}
          </div>
        ) : <p className="text-xs text-zinc-500">The source video isn't in the library any more.</p>}
        <div className="mt-2 space-y-1.5">
          {boxes.map((b, i) => (
            <div key={i} className="flex items-center gap-2 text-xs">
              <span className="w-14 shrink-0">Box {i + 1}</span>
              <Input type="number" step="0.1" className="w-24" placeholder="from s" value={sec(b.fromMs)} onChange={(e) => setBox(i, { fromMs: ms(e.target.value) })} />
              <Input type="number" step="0.1" className="w-24" placeholder="to s" value={sec(b.toMs)} onChange={(e) => setBox(i, { toMs: ms(e.target.value) })} />
              <span className="text-zinc-500">{b.fromMs === undefined && b.toMs === undefined ? "whole video" : ""}</span>
              <Button size="sm" variant="ghost" aria-label="Remove box" onClick={() => onChange({ ...spec, hide: boxes.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
