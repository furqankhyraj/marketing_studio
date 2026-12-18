// Real sound effects for reels: short CC0 recordings (Freesound, found through the Openverse API, no key needed),
// downloaded once per sound kind into data/sfx/library/<kind>/ on the machine that renders, then decoded and reused.
// CC0 = no credit needed and commercial use is fine. When a kind has no recording (offline, nothing found), sfx.ts
// falls back to its synthesized sound.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type { SceneSfxKind } from "../../shared/types.ts";
import { DATA_DIR, localPathForUrl } from "./config.ts";
import * as db from "./db.ts";

export const SFX_LIBRARY_DIR = path.join(DATA_DIR, "sfx", "library");
const SR = 44100;

/** What to search for each kind, and how long a usable recording may be (ms). Beds (drone/wind/heartbeat) stay synthesized. */
export const SFX_QUERIES: Partial<Record<SceneSfxKind, { q: string[]; maxMs: number; keepMs: number }>> = {
  whoosh: { q: ["cinematic whoosh", "whoosh transition", "air whoosh"], maxMs: 2500, keepMs: 1100 },
  swipe: { q: ["swipe transition", "fast swish"], maxMs: 1500, keepMs: 600 },
  pop: { q: ["ui pop", "soft click pop"], maxMs: 1200, keepMs: 400 },
  click: { q: ["mouse click", "button click ui"], maxMs: 1000, keepMs: 300 },
  tick: { q: ["clock tick", "tick"], maxMs: 800, keepMs: 200 },
  typing: { q: ["keyboard typing", "typing laptop keyboard"], maxMs: 6000, keepMs: 1600 },
  notify: { q: ["notification sound", "message notification", "phone notification"], maxMs: 2000, keepMs: 1200 },
  cash: { q: ["cash register", "coins drop", "cha ching"], maxMs: 3000, keepMs: 1500 },
  shutter: { q: ["camera shutter"], maxMs: 1500, keepMs: 800 },
  sparkle: { q: ["magic sparkle", "shimmer chime", "twinkle"], maxMs: 3000, keepMs: 1800 },
  chime: { q: ["chime ding", "bell ding", "success chime"], maxMs: 3000, keepMs: 1800 },
  impact: { q: ["cinematic impact hit", "impact boom"], maxMs: 4000, keepMs: 1800 },
  boom: { q: ["cinematic boom", "deep boom"], maxMs: 5000, keepMs: 2600 },
  riser: { q: ["riser whoosh build", "riser"], maxMs: 5000, keepMs: 3000 },
  blip: { q: ["scanner beep", "ui beep short"], maxMs: 600, keepMs: 200 },
};
const PER_KIND = 6; // recordings kept per kind
/** Recordings whose title says they're comic, childish or game-like: never used (they sound like a cartoon on a serious reel). */
export const SILLY = /cartoon|toon|comic|funny|silly|cute|kid|child|toy|boing|fart|burp|squeak|zap|laser|8.?bit|chiptune|retro game|arcade|game|slide whistle|kazoo|clown|horn|duck|meme|scream|voice|vocal|speech|talk|music|song|loop/i;
/** Bump to throw away recordings fetched under older rules. */
const LIB_VERSION = 2;

interface Meta { id: string; title?: string; creator?: string; license: string; landing?: string; file: string }
const kindDir = (k: string) => path.join(SFX_LIBRARY_DIR, k);
const listOf = (k: string): Meta[] => {
  try {
    return JSON.parse(fs.readFileSync(path.join(kindDir(k), "index.json"), "utf8")) as Meta[];
  } catch {
    return [];
  }
};

let ffmpegBin: string | undefined;
async function ffmpeg(): Promise<string> {
  if (!ffmpegBin) ffmpegBin = (await import("./audio.ts")).FFMPEG ?? "ffmpeg";
  return ffmpegBin!;
}

const tried = new Map<string, number>(); // kind → last fetch attempt (don't hammer Openverse when offline)

/** Download up to PER_KIND CC0 recordings for a kind (once). Returns how many the kind has. */
export async function ensureKind(kind: SceneSfxKind): Promise<number> {
  const have = listOf(kind).filter((m) => (m as any).v === LIB_VERSION && fs.existsSync(path.join(kindDir(kind), m.file)) && !SILLY.test(m.title ?? ""));
  const spec = SFX_QUERIES[kind];
  if (!spec || have.length >= PER_KIND) return have.length;
  if (Date.now() - (tried.get(kind) ?? 0) < 6 * 3600_000) return have.length;
  tried.set(kind, Date.now());
  fs.mkdirSync(kindDir(kind), { recursive: true });
  const out = [...have];
  for (const q of spec.q) {
    if (out.length >= PER_KIND) break;
    try {
      const u = `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(q)}&license=cc0&page_size=20&mature=false`;
      const res = await fetch(u, { signal: AbortSignal.timeout(20_000), headers: { "user-agent": "social-mcp-studio (reel sound effects)" } });
      if (!res.ok) throw new Error(`Openverse ${res.status}`);
      const j = (await res.json()) as { results?: any[] };
      for (const r of j.results ?? []) {
        if (out.length >= PER_KIND) break;
        if (r.license !== "cc0" || !r.url || out.some((m) => m.id === r.id) || SILLY.test(`${r.title ?? ""} ${(r.tags ?? []).map((t: any) => t?.name).join(" ")}`)) continue;
        if (typeof r.duration === "number" && (r.duration > spec.maxMs || r.duration < 80)) continue;
        try {
          const a = await fetch(r.url, { signal: AbortSignal.timeout(30_000), redirect: "follow" });
          if (!a.ok) continue;
          const buf = Buffer.from(await a.arrayBuffer());
          if (buf.length < 800 || buf.length > 3_000_000) continue;
          const file = `${String(r.id).replace(/[^a-z0-9-]/gi, "")}.${/^(mp3|wav|ogg|flac)$/.test(r.filetype) ? r.filetype : "mp3"}`;
          fs.writeFileSync(path.join(kindDir(kind), file), buf);
          out.push({ id: r.id, title: r.title, creator: r.creator, license: "cc0", landing: r.foreign_landing_url, file, v: LIB_VERSION } as Meta);
        } catch {
          /* next one */
        }
      }
    } catch (e: any) {
      console.warn(`[sfx] couldn't fetch "${q}" sounds:`, e?.message ?? e);
      break;
    }
  }
  fs.writeFileSync(path.join(kindDir(kind), "index.json"), JSON.stringify(out, null, 1));
  return out.length;
}

const decoded = new Map<string, Float32Array | null>();

/** A recording as mono samples at 44.1 kHz: leading silence cut, peak-normalised, at most `keepMs` long with a fade-out. */
async function decode(file: string, keepMs: number): Promise<Float32Array | null> {
  const key = `${file}|${keepMs}`;
  if (decoded.has(key)) return decoded.get(key)!;
  let out: Float32Array | null = null;
  try {
    const raw = execFileSync(
      await ffmpeg(),
      ["-v", "error", "-i", file, "-ac", "1", "-ar", String(SR), "-af", `silenceremove=start_periods=1:start_threshold=-45dB,atrim=0:${(keepMs / 1000).toFixed(2)}`, "-f", "f32le", "-"],
      { maxBuffer: 64 * 1024 * 1024, timeout: 20_000 },
    );
    const s = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength - (raw.byteLength % 4)));
    let peak = 0;
    for (const x of s) peak = Math.max(peak, Math.abs(x));
    if (s.length > SR * 0.03 && peak > 0.01) {
      const fade = Math.min(s.length, Math.round(SR * 0.08));
      for (let i = 0; i < s.length; i++) {
        s[i] = (s[i] / peak) * 0.9;
        const left = s.length - i;
        if (left < fade) s[i] *= left / fade;
      }
      out = s;
    }
  } catch (e: any) {
    console.warn(`[sfx] couldn't read ${path.basename(file)}:`, e?.message ?? e);
  }
  decoded.set(key, out);
  return out;
}

export type SfxSamples = Partial<Record<SceneSfxKind, Float32Array>>;

/**
 * The brand's own sound effects: audio files uploaded to the brand named "sfx-<kind>…" (sfx-whoosh-1.mp3,
 * sfx-cash.wav…). One per kind, chosen by the reel's pack, as URLs that travel with the job to the render PC.
 */
export function getAssetsSfx(brandId: string, pack: number): Partial<Record<SceneSfxKind, string>> {
  const by = new Map<SceneSfxKind, string[]>();
  for (const a of db.listAssets(brandId)) {
    const m = a.kind === "audio" ? a.originalName.toLowerCase().match(/^sfx[-_ ]([a-z]+)/) : null;
    const kind = m?.[1] as SceneSfxKind | undefined;
    if (!kind || !(kind in SFX_QUERIES)) continue;
    by.set(kind, [...(by.get(kind) ?? []), a.url]);
  }
  const out: Partial<Record<SceneSfxKind, string>> = {};
  for (const [k, urls] of by) out[k] = urls.sort()[Math.max(0, pack) % urls.length];
  return out;
}

/**
 * One recording per kind for this reel: `pack` chooses which of the kind's recordings, so reels of one brand sound
 * different from each other while one reel stays consistent. Fetches missing kinds first (render machine only).
 */
export async function samplesFor(kinds: Iterable<SceneSfxKind>, pack: number, own: Partial<Record<SceneSfxKind, string>> = {}): Promise<SfxSamples> {
  const res: SfxSamples = {};
  for (const kind of new Set(kinds)) {
    const spec = SFX_QUERIES[kind];
    if (!spec) continue;
    const mine = own[kind] && localPathForUrl(own[kind]!);
    if (mine && fs.existsSync(mine)) {
      const s = await decode(mine, spec.keepMs);
      if (s) {
        res[kind] = s;
        continue;
      }
    }
    await ensureKind(kind).catch(() => 0);
    const list = listOf(kind).filter((m) => (m as any).v === LIB_VERSION && fs.existsSync(path.join(kindDir(kind), m.file)) && !SILLY.test(m.title ?? ""));
    if (!list.length) continue;
    const salt = [...kind].reduce((a, c) => a + c.charCodeAt(0), 0);
    for (let k = 0; k < list.length; k++) {
      const m = list[(Math.max(0, pack) * 5 + salt + k) % list.length];
      const s = await decode(path.join(kindDir(kind), m.file), spec.keepMs);
      if (s) {
        res[kind] = s;
        break;
      }
    }
  }
  return res;
}
