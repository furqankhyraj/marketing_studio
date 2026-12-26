// Minimal MP4 / MOV reader (no ffmpeg needed, so it runs on the hosted Studio): duration, picture size, frame rate,
// codecs, audio sample rate / channels, whether the moov atom is at the front, and edit lists. Reads only box headers
// and the moov box, never the media data.
//
// Instagram Reels specs (IG User Media reference, "Reels Specifications", checked 2026-12-01,
// https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media):
//   MOV or MP4, moov atom at the front, no edit lists · HEVC or H264, progressive, closed GOP, 4:2:0 · AAC, 48 kHz max,
//   1 or 2 channels · 23–60 FPS · max 1920 columns · aspect 0.01:1–10:1 (9:16 recommended) · VBR 25 Mbps max ·
//   3 s – 15 min · 300 MB max.
// Facebook Page Reels (https://developers.facebook.com/docs/video-api/guides/reels-publishing):
//   9:16 · min 540×960 · 24–60 fps · 3–90 s · H.264/H.265/VP9/AV1 · AAC-LC 48 kHz stereo recommended.
import fs from "node:fs";

export interface Mp4Info {
  brand?: string; // ftyp major brand
  durationSec: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string; // avc1, avc3, hvc1, hev1, …
  audioCodec?: string; // mp4a, …
  sampleRate?: number;
  channels?: number;
  moovFirst: boolean; // moov before mdat ("faststart")
  editLists: boolean;
  bytes: number;
  bitrateKbps?: number;
}

interface Box {
  type: string;
  start: number; // offset of the box
  size: number;
  header: number; // 8 or 16
}

function boxes(buf: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  let p = from;
  while (p + 8 <= to) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString("latin1", p + 4, p + 8);
    let header = 8;
    if (size === 1) {
      if (p + 16 > to) break;
      size = Number(buf.readBigUInt64BE(p + 8));
      header = 16;
    } else if (size === 0) size = to - p;
    if (size < header || p + size > to) break;
    out.push({ type, start: p, size, header });
    p += size;
  }
  return out;
}
const child = (buf: Buffer, b: Box, type: string, skip = 0) => boxes(buf, b.start + b.header + skip, b.start + b.size).find((x) => x.type === type);
const path = (buf: Buffer, b: Box | undefined, ...types: string[]) => types.reduce<Box | undefined>((cur, t) => (cur ? child(buf, cur, t) : undefined), b);

/** Top-level boxes of a file without reading it all: [type, offset, size]. */
function topLevel(fd: number, fileSize: number): Box[] {
  const out: Box[] = [];
  let p = 0;
  const h = Buffer.alloc(16);
  while (p + 8 <= fileSize && out.length < 1000) {
    fs.readSync(fd, h, 0, 16, p);
    let size = h.readUInt32BE(0);
    const type = h.toString("latin1", 4, 8);
    let header = 8;
    if (size === 1) {
      size = Number(h.readBigUInt64BE(8));
      header = 16;
    } else if (size === 0) size = fileSize - p;
    if (size < header) break;
    out.push({ type, start: p, size, header });
    p += size;
  }
  return out;
}

/** Parse a moov box (buffer holds just the moov box at offset 0). */
export function parseMoov(moov: Buffer): Omit<Mp4Info, "moovFirst" | "bytes" | "bitrateKbps" | "brand"> {
  const root: Box = { type: "moov", start: 0, size: moov.length, header: 8 };
  const info: Omit<Mp4Info, "moovFirst" | "bytes" | "bitrateKbps" | "brand"> = { durationSec: 0, editLists: false };
  const mvhd = child(moov, root, "mvhd");
  if (mvhd) {
    const v = moov[mvhd.start + 8];
    const o = mvhd.start + 12;
    const timescale = v === 1 ? moov.readUInt32BE(o + 16) : moov.readUInt32BE(o + 8);
    const duration = v === 1 ? Number(moov.readBigUInt64BE(o + 20)) : moov.readUInt32BE(o + 12);
    if (timescale) info.durationSec = duration / timescale;
  }
  for (const trak of boxes(moov, root.start + root.header, root.size).filter((b) => b.type === "trak")) {
    if (path(moov, trak, "edts", "elst")) info.editLists = true;
    const mdia = child(moov, trak, "mdia");
    const hdlr = mdia && child(moov, mdia, "hdlr");
    const handler = hdlr ? moov.toString("latin1", hdlr.start + 16, hdlr.start + 20) : "";
    const mdhd = mdia && child(moov, mdia, "mdhd");
    let tscale = 0;
    let tdur = 0;
    if (mdhd) {
      const v = moov[mdhd.start + 8];
      const o = mdhd.start + 12;
      tscale = v === 1 ? moov.readUInt32BE(o + 16) : moov.readUInt32BE(o + 8);
      tdur = v === 1 ? Number(moov.readBigUInt64BE(o + 20)) : moov.readUInt32BE(o + 12);
    }
    const stbl = path(moov, mdia, "minf", "stbl");
    const stsd = stbl && child(moov, stbl, "stsd");
    // stsd: full box (4) + entry count (4), then sample entries
    const entry = stsd ? boxes(moov, stsd.start + stsd.header + 8, stsd.start + stsd.size)[0] : undefined;
    if (handler === "vide" && !info.videoCodec) {
      info.videoCodec = entry?.type;
      const tkhd = child(moov, trak, "tkhd");
      if (tkhd) {
        const v = moov[tkhd.start + 8];
        const end = tkhd.start + tkhd.size;
        info.width = Math.round(moov.readUInt32BE(end - 8) / 65536);
        info.height = Math.round(moov.readUInt32BE(end - 4) / 65536);
        void v;
      }
      const stts = stbl && child(moov, stbl, "stts");
      if (stts && tscale && tdur) {
        const n = moov.readUInt32BE(stts.start + 12);
        let samples = 0;
        for (let i = 0; i < n; i++) samples += moov.readUInt32BE(stts.start + 16 + i * 8);
        info.fps = Math.round((samples / (tdur / tscale)) * 100) / 100;
      }
    } else if (handler === "soun" && !info.audioCodec && entry) {
      info.audioCodec = entry.type;
      // AudioSampleEntry: 6 reserved + 2 dref idx + 8 reserved, then channelcount(2) samplesize(2) predefined(2) reserved(2) samplerate(16.16)
      const o = entry.start + entry.header;
      info.channels = moov.readUInt16BE(o + 16);
      info.sampleRate = moov.readUInt32BE(o + 24) >>> 16;
    }
  }
  return info;
}

export function probeMp4(file: string): Mp4Info {
  const bytes = fs.statSync(file).size;
  const fd = fs.openSync(file, "r");
  try {
    const top = topLevel(fd, bytes);
    const moov = top.find((b) => b.type === "moov");
    if (!moov) throw new Error("not an MP4/MOV file (no moov box)");
    if (moov.size > 64 * 1024 * 1024) throw new Error("moov box too large");
    const buf = Buffer.alloc(moov.size);
    fs.readSync(fd, buf, 0, moov.size, moov.start);
    const mdat = top.find((b) => b.type === "mdat");
    const ftyp = top.find((b) => b.type === "ftyp");
    let brand: string | undefined;
    if (ftyp) {
      const h = Buffer.alloc(4);
      fs.readSync(fd, h, 0, 4, ftyp.start + ftyp.header);
      brand = h.toString("latin1");
    }
    const info = parseMoov(buf);
    return {
      ...info,
      brand,
      moovFirst: !mdat || moov.start < mdat.start,
      bytes,
      bitrateKbps: info.durationSec ? Math.round((bytes * 8) / info.durationSec / 1000) : undefined,
    };
  } finally {
    fs.closeSync(fd);
  }
}

const H264 = ["avc1", "avc3"];
const HEVC = ["hvc1", "hev1"];

/** What stops Instagram from taking this file as a reel (empty = fine). */
export function igReelProblems(i: Mp4Info): string[] {
  const p: string[] = [];
  if (!i.videoCodec) p.push("no video track");
  else if (![...H264, ...HEVC].includes(i.videoCodec)) p.push(`video codec ${i.videoCodec} (Instagram needs H.264 or HEVC)`);
  if (i.audioCodec && i.audioCodec !== "mp4a") p.push(`audio codec ${i.audioCodec} (Instagram needs AAC)`);
  if (i.sampleRate && i.sampleRate > 48000) p.push(`audio ${i.sampleRate} Hz (48 kHz max)`);
  if (i.channels && i.channels > 2) p.push(`${i.channels} audio channels (mono or stereo only)`);
  if (i.fps && (i.fps < 23 || i.fps > 60.5)) p.push(`${i.fps} fps (23–60)`);
  if (i.width && i.width > 1920) p.push(`${i.width} px wide (1920 max)`);
  if (i.durationSec < 3) p.push(`${i.durationSec.toFixed(1)} s long (3 s minimum)`);
  if (i.durationSec > 900) p.push(`${Math.round(i.durationSec)} s long (15 min maximum)`);
  if (i.bytes > 300 * 1024 * 1024) p.push(`${Math.round(i.bytes / 1048576)} MB (300 MB maximum)`);
  if (i.bitrateKbps && i.bitrateKbps > 25_000) p.push(`${Math.round(i.bitrateKbps / 1000)} Mbps (25 Mbps max)`);
  if (!i.moovFirst) p.push("moov atom at the end of the file (Instagram needs it at the front: re-export with 'fast start' / web optimised)");
  return p;
}

export const FB_REEL_MAX_SEC = 90;
/** Facebook Page reel limits (empty = fine). */
export function fbReelProblems(i: Mp4Info): string[] {
  const p: string[] = [];
  if (!i.videoCodec || ![...H264, ...HEVC, "vp09", "av01"].includes(i.videoCodec)) p.push(`video codec ${i.videoCodec ?? "none"}`);
  if (i.durationSec < 3 || i.durationSec > FB_REEL_MAX_SEC) p.push(`${Math.round(i.durationSec)} s (Facebook reels: 3–90 s)`);
  if (i.fps && (i.fps < 24 || i.fps > 60.5)) p.push(`${i.fps} fps (Facebook reels: 24–60)`);
  if (i.width && i.height) {
    if (Math.min(i.width, i.height) < 540 || Math.max(i.width, i.height) < 960) p.push(`${i.width}×${i.height} (Facebook reels: at least 540×960)`);
    const r = i.width / i.height;
    if (r > 16 / 9 + 0.01 || r < 9 / 16 - 0.01) p.push(`aspect ${i.width}:${i.height} (Facebook reels: between 16:9 and 9:16)`);
  }
  return p;
}
