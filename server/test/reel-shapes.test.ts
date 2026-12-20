// Creator reels rotate through shapes that change what the viewer sees, not only colours (Furqan, 20 Dec 2026:
// "hamari post q ik hai pattern per bani").
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "reel-shapes-test-"));
const db = await import("../src/db.ts");
const P = await import("../src/planner.ts");

const at = (m: number) => new Date(Date.UTC(2026, 11, 20, 10, m)).toISOString();
const brand = { id: "b1", name: "B", analysisStatus: "done", igConnected: false, createdAt: at(0), updatedAt: at(0), brain: { colors: { primary: "#1565C0", accent: "#22C3D6" } } } as any;
db.saveBrand(brand);
const reel = (id: string, m: number, spec: any) => db.savePost({ id, brandId: "b1", type: "reel", status: "ready", title: id, caption: "", hashtags: [], revision: 1, createdAt: at(m), updatedAt: at(m), spec } as any);

test("the last two reels' shapes are not offered again", () => {
  assert.deepEqual(P.allowedShapes("b1"), P.SHAPES.map((s) => s.id));
  reel("a", 1, { style: "bold", scenes: [] });
  reel("b", 2, { engine: "hyperframes", template: "news-howto" });
  assert.deepEqual(P.recentShapes("b1", 2), ["news-howto", "designed"]);
  assert.deepEqual(P.allowedShapes("b1"), ["pov-skit", "chat-skit"]);
});

test("a planned reel is rebuilt on its template with the same scenes, pictures and voice", async () => {
  const spec = { style: "bold", voice: "gemini:Algenib", cta: { text: "Save karo" }, scenes: [{ id: "s1", durationSec: 3, headline: "Instagram ka naya rule", panel: { kind: "news", label: "2 DEC" }, media: { src: "https://x/a.jpg", kind: "image" } }, { id: "s2", durationSec: 3, headline: "Label lagao" }] };
  const out = await P.asShape(spec, "news-howto", brand);
  assert.equal(out.engine, "hyperframes");
  assert.equal(out.template, "news-howto");
  assert.equal(out.voice, "gemini:Algenib");
  assert.equal(out.templateInput.scenes[0].media.src, "https://x/a.jpg");
  assert.match(out.html, /NEWS/);
  assert.equal(await P.asShape(spec, "designed", brand), spec);
  assert.equal(await P.asShape(spec, "nope", brand), spec);
});
