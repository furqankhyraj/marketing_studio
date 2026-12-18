// Sound variety: every music mood has many takes, and a brand's new video skips the music and sound-effect pack its
// last videos used (Settings → Music & audio). Run: cd server && npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "sound-variety-test-"));
process.env.DATA_DIR = DATA;

const db = await import("../src/db.ts");
const { autoMusicFor, listTracks, pickFresh, isRetiredMusic } = await import("../src/music.ts");
const { attachAutoMusic } = await import("../src/audio.ts");
const { moodVariant, getMood, getMoodTake, renderMood } = await import("../src/musicgen.ts");
const { sfxPack, sfxEventsFor, renderSfx } = await import("../src/sfx.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const brandId = "brand-sound-test";
db.saveBrand({ id: brandId, name: "Dhikr daily (test)", description: "Islamic dhikr and dua reminders", createdAt: new Date().toISOString() } as any);
let n = 0;
function makeReel(id: string, extra: Record<string, unknown> = {}) {
  const at = new Date(Date.UTC(2026, 11, 1) + n++ * 3600_000).toISOString();
  db.savePost({
    id, brandId, type: "reel", status: "ready", title: `Dhikr reel ${id}`, hook: "SubhanAllah", caption: "", hashtags: [], mediaUrls: [], revision: 1,
    changeRequests: [], createdAt: at, updatedAt: at,
    spec: { style: "noor", scenes: [{ durationSec: 3 }, { durationSec: 3 }, { durationSec: 3 }], ...extra },
  } as any);
}

test("each mood has takes that differ from take 1, and take 1 is unchanged", () => {
  const base = getMood("islamic-calm")!;
  assert.equal(moodVariant(base, 0), base);
  const takes = Array.from({ length: 12 }, (_, v) => getMoodTake(v ? `islamic-calm@${v}` : "islamic-calm")!);
  const shapes = new Set(takes.map((t) => `${t.root}|${t.bpm}|${t.prog.join()}|${t.keys}|${t.scale?.join()}`));
  assert.ok(shapes.size >= 10, `only ${shapes.size} distinct takes`);
  for (const t of takes) assert.equal(t.drums, "none", "Islamic beds never get drums");
  const audio = renderMood(takes[3]);
  assert.ok(audio.L.length > 44100 && audio.L.some((x) => Math.abs(x) > 0.01), "a take renders to real audio");
});

test("the track list has every take; the banned Focus bed is never offered", async () => {
  const all = await listTracks();
  assert.equal(all.filter((t) => t.mood === "islamic-hope").length, 12);
  assert.ok(!all.some((t) => isRetiredMusic({ trackId: t.id, src: t.url })));
});

test("a brand's new reels don't reuse the music or sound pack of its recent reels", async () => {
  const music: string[] = [];
  const packs: number[] = [];
  for (let i = 0; i < 10; i++) {
    makeReel(`r${i}`);
    await attachAutoMusic(`r${i}`);
    const p = db.getPost(`r${i}`)!;
    music.push((p.spec as any).music.trackId);
    packs.push((p.spec as any).sfxPack);
  }
  assert.equal(new Set(music).size, 10, `music repeated: ${music.join(", ")}`);
  assert.equal(new Set(packs).size, 10, `sound packs repeated: ${packs.join(", ")}`);
  // picked once, kept: a re-render keeps the same sounds
  await attachAutoMusic("r3");
  assert.equal((db.getPost("r3")!.spec as any).sfxPack, packs[3]);
});

test("when every option was used lately, the one used longest ago wins", () => {
  assert.equal(pickFresh(["a", "b", "c"], String, ["c", "a", "b"], "x"), "b");
  assert.equal(pickFresh(["a", "b", "c"], String, ["c", "a"], "x"), "b");
});

test("sound packs change the timbre and the scene-change sound; pack 0 is the original", () => {
  assert.equal(sfxPack(0).transition, "whoosh");
  const kinds = new Set(Array.from({ length: 12 }, (_, i) => `${sfxPack(i + 1).transition}/${sfxPack(i + 1).endCard}`));
  assert.ok(kinds.size >= 4, `packs too alike: ${[...kinds].join(" ")}`);
  const spec = { scenes: [{ durationSec: 2 }, { durationSec: 2 }] } as any;
  const a = renderSfx(sfxEventsFor({ ...spec, sfxPack: 0 }), 5, 0).L;
  const b = renderSfx(sfxEventsFor({ ...spec, sfxPack: 5 }), 5, 5).L;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
  assert.ok(diff > 1, "two packs sound different");
});

test("a mood with no tracks still yields no crash", async () => {
  makeReel("lonely");
  assert.ok(await autoMusicFor(db.getPost("lonely")!));
});

test("scenes get a sound that fits what they say, never the same one twice in a row", async () => {
  const { contentCue } = await import("../src/sfx.ts");
  assert.equal(contentCue({ headline: "Pehli kamai: Rs 50,000" }), "cash");
  assert.equal(contentCue({ headline: "Comments mein likho AI" }), "notify");
  assert.equal(contentCue({ headline: "Ye prompt copy karo" }), "typing");
  assert.equal(contentCue({ headline: "Subah ka sukoon" }), undefined);
  const ev = sfxEventsFor({ scenes: [{ durationSec: 2, headline: "Income 1 lakh" }, { durationSec: 2, headline: "Paisa kahan se?" }, { durationSec: 2, headline: "100 comments" }] } as any);
  const cues = ev.filter((e) => ["cash", "notify"].includes(e.kind)).map((e) => e.kind);
  assert.deepEqual(cues, ["cash", "notify"]);
});

test("real recordings replace the synthesized sounds; without them the stand-ins still play", () => {
  const spec = { sfxPack: 3, scenes: [{ durationSec: 2, headline: "Rs 5000 kamao" }, { durationSec: 2 }] } as any;
  const events = sfxEventsFor(spec);
  const rec = new Float32Array(4410).fill(0.5);
  const withRec = renderSfx(events, 5, 3, { cash: rec, whoosh: rec, swipe: rec, pop: rec, sparkle: rec, click: rec }).L;
  const synth = renderSfx(events, 5, 3).L;
  assert.ok(synth.some((x) => Math.abs(x) > 0.01), "stand-in sounds play");
  let diff = 0;
  for (let i = 0; i < synth.length; i++) diff += Math.abs(synth[i] - withRec[i]);
  assert.ok(diff > 1, "recordings are used when present");
});

test("Real music brands get a recorded track with its credit, a different one from their last reels", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (u: any) => {
    const url = String(u);
    if (url.includes("api.openverse.org")) {
      return new Response(JSON.stringify({ results: [1, 2, 3].map((i) => ({ id: `t${i}`, title: `Song ${i}`, creator: `Artist ${i}`, license: "by", license_version: "4.0", url: `https://example.test/s${i}.mp3`, duration: 120000, source: "jamendo" })) }));
    }
    return new Response(new Uint8Array(80_000));
  }) as any;
  try {
    db.saveBrand({ id: "brand-real", name: "Creator (test)", description: "AI creator income tips", reelRecipe: { realMusic: true }, createdAt: new Date().toISOString() } as any);
    const picks: string[] = [];
    for (let i = 0; i < 3; i++) {
      const at = new Date(Date.UTC(2026, 11, 2) + i * 3600_000).toISOString();
      db.savePost({ id: `real${i}`, brandId: "brand-real", type: "reel", status: "ready", title: "Launch sale energy", hook: "", caption: "", hashtags: [], mediaUrls: [], revision: 1, changeRequests: [], createdAt: at, updatedAt: at, spec: { scenes: [] } } as any);
      await attachAutoMusic(`real${i}`);
      const m = (db.getPost(`real${i}`)!.spec as any).music;
      assert.match(m.trackId, /^library:ov-t\d\.mp3$/);
      assert.match(m.credit, /^"Song \d" by Artist \d \(CC BY 4\.0\) via Jamendo$/);
      picks.push(m.trackId);
    }
    assert.equal(new Set(picks).size, 3);
    // brands without Real music never get the recorded tracks
    const other = await autoMusicFor(db.getPost("r0")!);
    assert.ok(!other!.trackId!.startsWith("library:ov-"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a brand's 'music-…' uploads come first (never its voice-overs); 'sfx-<kind>' uploads become its sound effects", async () => {
  const { getAssetsSfx } = await import("../src/sfx-library.ts");
  const mk = (id: string, name: string) => db.saveAsset({ id, brandId: "brand-own", kind: "audio", url: `http://localhost/files/uploads/brand-own/${id}.mp3`, path: `/tmp/${id}.mp3`, originalName: name, mime: "audio/mpeg", size: 1, createdAt: new Date().toISOString() } as any);
  db.saveBrand({ id: "brand-own", name: "Own (test)", createdAt: new Date().toISOString() } as any);
  mk("m1", "music-epic-drive.mp3");
  mk("v1", "vo-client.mp3");
  mk("m2", "music-dark-pulse.mp3");
  mk("s1", "sfx-whoosh-1.mp3");
  mk("s2", "sfx-cash.mp3");
  const picks = [];
  for (let i = 0; i < 2; i++) {
    const at = new Date(Date.UTC(2026, 11, 3) + i * 3600_000).toISOString();
    db.savePost({ id: `own${i}`, brandId: "brand-own", type: "reel", status: "ready", title: "x", hook: "", caption: "", hashtags: [], mediaUrls: [], revision: 1, changeRequests: [], createdAt: at, updatedAt: at, spec: { scenes: [] } } as any);
    await attachAutoMusic(`own${i}`);
    const sp = db.getPost(`own${i}`)!.spec as any;
    picks.push(sp.music.trackId);
    assert.deepEqual(Object.keys(sp.sfxFiles).sort(), ["cash", "whoosh"]);
  }
  assert.deepEqual(picks.sort(), ["asset:m1", "asset:m2"]);
  assert.deepEqual(Object.keys(getAssetsSfx("brand-own", 0)).sort(), ["cash", "whoosh"]);
});

test("only a few scene cuts get a whoosh, spread out and not on cue scenes", () => {
  const scenes = Array.from({ length: 8 }, (_, i) => ({ headline: i === 3 ? "Paisa kamao, income double" : `Step ${i}`, durationSec: 3 }));
  const base: any = { scenes, sfxPack: 0, endCardOff: true };
  const tr = (spec: any) => sfxEventsFor(spec).filter((e) => e.kind === "whoosh" || e.kind === "swipe");
  const two = tr(base);
  assert.equal(two.length, 2);
  assert.notEqual(two[0].kind, two[1].kind); // whoosh then swipe
  assert.ok(two.every((e) => Math.round(e.atMs / 3000) !== 3)); // not on the money scene (it has its own cash sound)
  assert.equal(tr({ ...base, sfxTransitions: 0 }).length, 0);
  assert.equal(tr({ ...base, sfxTransitions: 20 }).length, 6); // 7 cuts minus the cue scene
});
