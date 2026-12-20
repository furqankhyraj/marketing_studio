// A template reel whose scenes changed after it was built (tool screens, picture gate) renders the new scenes (20 Dec 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "tplsync-"));
const { syncTemplateHtml } = await import("../src/audio.ts");
const sha = (s: string) => createHash("sha1").update(s).digest("hex");
const h: any = { buildFromTemplate: (_t: string, ti: any) => { const html = ti.scenes.map((s: any) => s.media?.src ?? "card").join("|"); return { html, htmlHash: sha(html), assets: [], durationSec: 6 }; } };

test("the template's own html is rebuilt when a scene got a picture", () => {
  const spec: any = { engine: "hyperframes", template: "news-howto", html: "card|card", htmlHash: sha("card|card"), templateInput: { scenes: [{ media: { src: "a.jpg" } }, {}] } };
  assert.equal(syncTemplateHtml("x", spec, h).html, "a.jpg|card");
});

test("hand-edited html is left alone", () => {
  const spec: any = { engine: "hyperframes", template: "news-howto", html: "my own", htmlHash: sha("card|card"), templateInput: { scenes: [{ media: { src: "a.jpg" } }] } };
  assert.equal(syncTemplateHtml("x", spec, h).html, "my own");
});
