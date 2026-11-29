// One-time move of this machine's Studio to a hosted Studio: the database, every upload, the music library and
// the rendered media that posts still point at.
//
//   1. On the server set STUDIO_ALLOW_IMPORT=1 and redeploy.
//   2. Stop the local Studio (so the database is not being written).
//   3. CLOUD_URL=https://studio.example.com CLOUD_WORKER_TOKEN=... node scripts/push-to-cloud.mjs
//   4. Remove STUDIO_ALLOW_IMPORT on the server and redeploy.
//
// Add --dry-run to list what would be sent. Nothing on this machine is changed or deleted.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.resolve(process.env.DATA_DIR || path.join(root, "data"));
const CLOUD = (process.env.CLOUD_URL || "").trim().replace(/\/+$/, "");
const TOKEN = (process.env.CLOUD_WORKER_TOKEN || "").trim();
const LOCAL_BASE = (process.env.SERVER_URL || "http://localhost:4300").replace(/\/$/, "");
const dry = process.argv.includes("--dry-run");

if (!/^https?:\/\//.test(CLOUD) || !TOKEN) {
  console.error("Set CLOUD_URL (https://…) and CLOUD_WORKER_TOKEN first.");
  process.exit(1);
}
const dbFile = path.join(DATA, "db.sqlite");
if (!fs.existsSync(dbFile)) {
  console.error(`No database at ${dbFile}`);
  process.exit(1);
}

const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);
const rel = (abs) => path.relative(DATA, abs).split(path.sep).join("/");
const mb = (n) => (n / 1048576).toFixed(1) + " MB";

// a consistent copy of the database (folds the write-ahead log in), taken without touching the original
const snapshot = path.join(DATA, `db.push-${Date.now()}.sqlite`);
const db = new DatabaseSync(dbFile);
db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);

// rendered media that posts still point at (old revisions and intermediate files stay behind)
const wanted = new Set();
const prefix = LOCAL_BASE + "/files/";
for (const table of ["posts", "brands", "assets"]) {
  let rows = [];
  try {
    rows = db.prepare(`SELECT data FROM ${table}`).all();
  } catch {
    continue;
  }
  for (const r of rows) {
    const text = String(r.data ?? "");
    let i = 0;
    while ((i = text.indexOf(prefix, i)) >= 0) {
      let j = i + prefix.length;
      while (j < text.length && !'"\\ \n)'.includes(text[j])) j++;
      wanted.add(decodeURIComponent(text.slice(i + prefix.length, j).split(/[?#]/)[0]));
      i = j;
    }
  }
}
db.close();

const files = [
  ...walk(path.join(DATA, "uploads")),
  ...walk(path.join(DATA, "music", "library")),
  ...[...wanted].filter((r) => r.startsWith("renders/")).map((r) => path.join(DATA, r)).filter((f) => fs.existsSync(f)),
];
const unique = [...new Set(files)];
const total = unique.reduce((n, f) => n + fs.statSync(f).size, 0) + fs.statSync(snapshot).size;
console.log(`${unique.length} files + the database, ${mb(total)} → ${CLOUD}`);

// sent in 4 MB parts: a reverse proxy cuts any single request that takes longer than its read timeout
const PART = Math.max(1, Number(process.env.UPLOAD_PART_MB) || 4) * 1024 * 1024;
async function put(relPath, abs) {
  const blob = await fs.openAsBlob(abs);
  const parts = Math.max(1, Math.ceil(blob.size / PART));
  for (let i = 0; i < parts; i++) {
    let err = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`${CLOUD}/api/worker/import/file?path=${encodeURIComponent(relPath)}&parts=${parts}&part=${i}`, {
          method: "PUT",
          headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/octet-stream" },
          body: blob.slice(i * PART, (i + 1) * PART),
          signal: AbortSignal.timeout(50_000),
        });
        if (res.ok) {
          err = "";
          break;
        }
        err = `${res.status} ${(await res.text()).slice(0, 200)}`;
        if (res.status < 500) break;
      } catch (e) {
        err = e.message;
      }
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    if (err) throw new Error(`${relPath} (part ${i + 1}/${parts}): ${err}`);
  }
}

try {
  if (dry) {
    for (const f of unique) console.log("  " + rel(f));
  } else {
    const open = await fetch(`${CLOUD}/api/worker/import`, { headers: { authorization: `Bearer ${TOKEN}` } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`server answered ${r.status}`))));
    if (!open.open) throw new Error("Import is closed on the server. Set STUDIO_ALLOW_IMPORT=1 there and redeploy.");
    let sent = 0;
    for (const [i, f] of unique.entries()) {
      await put(rel(f), f);
      sent += fs.statSync(f).size;
      if (i % 20 === 0 || i === unique.length - 1) console.log(`  ${i + 1}/${unique.length}  ${mb(sent)}`);
    }
    await put("db.sqlite", snapshot);
    const r = await fetch(`${CLOUD}/api/worker/import/apply`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` } });
    if (!r.ok) throw new Error(`apply: ${r.status} ${(await r.text()).slice(0, 200)}`);
    console.log("Done. The server is restarting with your data. Now remove STUDIO_ALLOW_IMPORT there.");
  }
} catch (e) {
  console.error("Failed:", e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(snapshot, { force: true });
}
