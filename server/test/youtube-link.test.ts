// One-time YouTube upload link (youtube-link.ts): private only, key needed, right size and order, resume, expiry.
// YouTube is stubbed. Run: cd server && npx tsx --test test/youtube-link.test.ts
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import express from "express";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "ytlink-test-"));
process.env.DATA_DIR = DATA;
const db = await import("../src/db.ts");
const vc = await import("../src/video-channels.ts");
const { PART_BYTES, createLink, registerYouTubeLinkRoutes } = await import("../src/youtube-link.ts");

const realFetch = globalThis.fetch;
let got = Buffer.alloc(0);
let started: any;
let auths: string[] = [];
let dropNext = false; // YouTube takes the part, the answer is lost
let thumb: any;
let base = "";
const app = express();
app.use(express.json());
registerYouTubeLinkRoutes(app);
app.use((e: any, _q: any, r: any, _n: any) => r.status(e.status ?? 500).json({ error: e.message }));
const srv = app.listen(0);
before(async () => {
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const u = String(input);
    if (u.startsWith(base)) return realFetch(input, init);
    auths.push(init.headers.Authorization);
    if (u.includes("/thumbnails/set")) { thumb = { url: u, type: init.headers["Content-Type"], bytes: init.body.length }; return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }); }
    if (init.method === "POST") {
      started = JSON.parse(init.body);
      got = Buffer.alloc(0);
      return new Response(null, { status: 200, headers: { Location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=s1" } });
    }
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(init.headers["Content-Range"]);
    if (m) got = Buffer.concat([got, Buffer.from(init.body)]);
    if (m && dropNext) { dropNext = false; throw new Error("socket closed"); }
    const size = Number(String(init.headers["Content-Range"]).split("/")[1]);
    if (got.length === size) return new Response(JSON.stringify({ id: "VID1" }), { status: 201 });
    return new Response(null, { status: 308, headers: got.length ? { Range: `bytes=0-${got.length - 1}` } : {} });
  }) as typeof fetch;
  const now = new Date().toISOString();
  db.saveBrand({ id: "b1", name: "Test", analysisStatus: "done", igConnected: false, videoChannels: { youtube: { enabled: true, privacy: "public", madeForKids: false, accountId: "UC1" } }, createdAt: now, updatedAt: now } as any);
  vc.saveTokens("b1", "youtube", { accessToken: "ya29.t", expiresAt: new Date(Date.now() + 3600_000).toISOString(), refreshToken: "r", scopes: [] });
});
after(() => {
  globalThis.fetch = realFetch;
  srv.close();
  try { db.db.close(); } catch { /* ignore */ }
  fs.rmSync(DATA, { recursive: true, force: true });
});
const at = (id: string) => `${base}/api/youtube-link/${id}`;
const put = (l: { id: string }, key: string, part: Buffer, from: number, size: number) =>
  realFetch(at(l.id), { method: "PUT", headers: { "X-Upload-Key": key, "Content-Type": "application/octet-stream", "Content-Range": `bytes ${from}-${from + part.length - 1}/${size}` }, body: new Uint8Array(part) });

test("the file arrives whole and private through the upload script, also when an answer gets lost", async () => {
  const file = path.join(DATA, "film.mp4");
  const bytes = crypto.randomBytes(PART_BYTES * 2 + 12345);
  fs.writeFileSync(file, bytes);
  const l = await createLink("b1", { size: bytes.length, title: "Wudu", description: "Hawale", tags: ["wudu"], privacy: "public" });
  assert.equal(started.status.privacyStatus, "private");
  assert.ok(!JSON.stringify(l).includes("googleapis") && !JSON.stringify(l).includes("ya29"));
  dropNext = true;
  const { stdout } = await promisify(execFile)("python3", [path.resolve("../scripts/youtube-link-upload.py"), at(l.id), file], { env: { ...process.env, UPLOAD_KEY: l.key, no_proxy: "127.0.0.1" } });
  assert.match(stdout, /retry[\s\S]*Done/);
  assert.ok(got.equals(bytes));
  assert.ok(auths.every((a) => a === "Bearer ya29.t"));
  const list = (await (await realFetch(`${base}/api/brands/b1/youtube-links`)).json()) as any[];
  assert.equal(list[0].videoId, "VID1");
  const used = await put(l, l.key, bytes.subarray(0, PART_BYTES), 0, bytes.length); // a finished link sends nothing more
  assert.equal(((await used.json()) as any).done, true);
  assert.equal(got.length, bytes.length);
  // the thumbnail goes on that video, with the same key only, and must be a picture
  const pic = (key: string, b: Buffer) => realFetch(`${at(l.id)}/thumbnail`, { method: "PUT", headers: { "X-Upload-Key": key }, body: new Uint8Array(b) });
  assert.equal((await pic("nope", Buffer.from("ffd8ffe0", "hex"))).status, 404);
  assert.equal((await pic(l.key, Buffer.from("hello"))).status, 400);
  assert.equal(thumb, undefined);
  assert.equal((await pic(l.key, Buffer.from("ffd8ffe0", "hex"))).status, 200);
  assert.ok(thumb.url.includes("videoId=VID1") && thumb.type === "image/jpeg" && thumb.bytes === 4);
});

test("a wrong key, size, order or part, and an old link, are refused before anything reaches YouTube", async () => {
  const size = PART_BYTES + 10;
  const l = await createLink("b1", { size, title: "T" });
  const part = Buffer.alloc(PART_BYTES);
  assert.equal((await realFetch(`${at(l.id)}/thumbnail`, { method: "PUT", headers: { "X-Upload-Key": l.key }, body: "x" })).status, 409); // no video yet
  assert.equal((await put(l, "nope", part, 0, size)).status, 404);
  assert.equal((await realFetch(at(l.id))).status, 404);
  assert.equal((await put(l, l.key, part, 0, size + 1)).status, 400);
  assert.equal((await put(l, l.key, Buffer.alloc(10), PART_BYTES, size)).status, 409);
  assert.equal((await put(l, l.key, Buffer.alloc(100), 0, size)).status, 400);
  assert.equal((await put(l, l.key, Buffer.alloc(PART_BYTES + 1), 0, size)).status, 413);
  assert.equal(got.length, 0);
  db.db.prepare("UPDATE youtube_links SET expires_at = 1 WHERE id = ?").run(l.id);
  assert.equal((await put(l, l.key, part, 0, size)).status, 404);
  await assert.rejects(createLink("b1", { title: "T" }), /size/);
});
