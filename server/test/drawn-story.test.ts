// Drawn stories: every devotional reel gets its own drawn world, the source on screen and a share card (owner, 25 Dec 2026).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "drawn-test-"));
process.env.DATA_DIR = DATA;
const { normalizeWorld, safeSvg, stillSvg, cameraAt } = await import("../../shared/drawn-world.ts");
const { normalizeReelRecipe } = await import("../../shared/reel-recipe.ts");
const ds = await import("../src/drawn-story.ts");
const db = await import("../src/db.ts");
const { newPost } = await import("../src/posts.ts");
const { toLibraryItem, reelSized, shownText, bareText } = await import("../src/library.ts");
const { feedRenderQueue } = await import("../src/autopilot.ts");
const { enqueueRender } = await import("../src/render.ts");
const { misfitTracks } = await import("../src/music.ts");
const { heuristicBrain } = await import("../src/brain.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const AR = "صِلُوا أَرْحَامَكُمْ وَلَوْ بِالتَّسْلِيمِ";
const REF = "Al-Kāfī, vol. 2, Bāb Ṣilat al-Raḥim — al-Kulaynī";
const item = toLibraryItem({ id: "56", title: "Keep ties with relatives", titleUr: "صلۂ رحمی", arabicText: AR, translationUr: "رشتے جوڑے رکھو", benefits: [{ textAr: AR, textUr: "رشتے", reference: REF }, { textAr: "x", textUr: "گھر آباد ہوتے ہیں", reference: "Al-Kāfī" }] })!;
const long = "گاؤں میں دو گھر آمنے سامنے ہیں مگر برسوں سے ان کے بیچ کا پل ٹوٹا ہوا ہے";
const draft = (over: any = {}) => ({
  title: "پل", hook: "پل ٹوٹ گیا", caption: "رشتہ",
  scenes: [
    { headline: "پل *کب* ٹوٹا؟", voiceoverText: long, see: "a broken bridge" },
    { headline: "دو گھر، ایک خاموشی", voiceoverText: "ایک رسی آج، ایک کل۔" },
    { headline: "صِلُوا أَرْحَامَكُمْ | وَلَوْ بِالتَّسْلِيمِ", subtext: "رشتے جوڑے رکھو", bullets: ["الکافی، ج 2"], voiceoverText: `${AR}۔` },
    { headline: "ایک سلام، ایک تختہ", voiceoverText: "رسول اللہ ﷺ" },
    { headline: "آج ایک سلام بھیجیں", voiceoverText: "آج کسی ایک کو سلام بھیجیں۔" },
  ],
  share: { text: "جس سے بات نہیں ہوئی، | *اسے بھیجیں*", says: "یہ اسے بھیجیں" },
  ...over,
});
const brain = heuristicBrain({ name: "Azkaar", website: "" } as any);
const script = (over: any = {}) => ds.toScript(draft(over), brain);
const world = {
  name: "bridge", device: "planks return", defs: "<linearGradient id='sky'><stop offset='0' stop-color='#fff'/></linearGradient>",
  layers: [
    { id: "sky", svg: "<rect width='1080' height='1920' fill='url(#sky)'/>" },
    { id: "Rope 1", origin: [330, 1130], start: { draw: 0 }, idle: "sway", svg: "<path class='draw' d='M0 0 L9 9' stroke='#000'/>" },
  ],
  moves: [1, 2, 3, 4, 5].map((scene) => ({ scene, layer: "Rope 1", to: { draw: scene / 5, x: scene } })),
  text: { look: "paper", ink: "#33241A", panel: "#FFF6E2", accent: "#A3432F" },
};

test("the library keeps the source written on the text's own benefit line", () => {
  assert.equal(item.reference, REF);
  assert.match(item.virtue!, /گھر آباد/);
  assert.ok(reelSized(item));
  assert.ok(!reelSized({ ...item, reference: undefined }));
  assert.ok(shownText({ spec: { templateInput: { scenes: [{ headline: "صلوا ارحامکم | ولو بالتسلیم" }] } } }).includes(bareText(AR)));
});

test("a script that follows the rules passes, with honorifics written out and a share card", () => {
  const s = script();
  assert.deepEqual(ds.scriptProblems(s, item), []);
  assert.match(s.scenes[3].voiceoverText!, /صلی اللہ علیہ و آلہ وسلم/);
  assert.equal(s.cta.share, true);
  assert.equal(s.cta.keyword, undefined);
});

test("changed Arabic, invented sources, Sunni books and comment asks are sent back", () => {
  const change = (i: number, x: any) => ({ scenes: draft().scenes.map((sc: any, k: number) => (k === i ? { ...sc, ...x } : sc)) });
  assert.match(ds.scriptProblems(script(change(2, { headline: "صَلُوا أَرْحَامَكُمْ وَلَوْ بِالتَّسْلِيمِ" })), item).join(), /vowel marks/);
  assert.match(ds.scriptProblems(script(change(2, { headline: "سلام کریں" })), item).join(), /given Arabic text/);
  assert.match(ds.scriptProblems(script(change(2, { bullets: ["الکافی، ج ۵"] })), item).join(), /number/);
  assert.match(ds.scriptProblems(script(change(2, { bullets: [] })), item).join(), /source must be on screen/);
  assert.match(ds.scriptProblems(script(change(3, { headline: "صحیح بخاری" })), item).join(), /outside/);
  assert.match(ds.scriptProblems(script(change(4, { voiceoverText: "SILAH کمنٹ کریں" })), item).join(), /comment/);
  assert.match(ds.scriptProblems(script(), undefined).join(), /no verified text/);
});

test("only drawing survives in a layer", () => {
  const s = safeSvg(`<g onclick="x()"><script>alert(1)</script><image href="http://x/y.png"/><path id="a" style="x" fill="url(#a)" d="M0 0"/><rect fill="url(http://x)" width="5"/><text>hi</text>`);
  assert.equal(s, `<g><path id="dw-a" fill="url(#dw-a)" d="M0 0"/><rect width="5"/></g>`);
  assert.ok(!/script|onclick|href|style/.test(s));
});

test("a world is checked, stands as a still picture, and the camera never shows past the edge", () => {
  const w = normalizeWorld({ ...world, moves: [...world.moves, { scene: 9, layer: "sky", to: { x: 1 } }, { scene: 1, layer: "ghost", to: { x: 1 } }] }, 5)!;
  assert.equal(w.moves.length, 5);
  assert.deepEqual(ds.stillScenes(w, 5), []);
  assert.deepEqual(ds.stillScenes(normalizeWorld({ ...world, moves: world.moves.slice(1) }, 5)!, 5), [1]);
  assert.match(stillSvg(w, 1), /class="draw"|display="none"/);
  assert.equal(normalizeWorld({ layers: [] }, 5), undefined);
  const c = cameraAt({ x: 0, y: 1920, zoom: 2 });
  assert.deepEqual(c, { x: 0, y: -1920, scale: 2 });
});

test("corrections replace, add and remove layers", () => {
  const r = ds.patchWorld(world, { remove: ["Rope 1"], layers: [{ id: "sky", svg: "<g/>" }, { id: "sun", svg: "<circle r='4'/>", after: "sky" }], text: { look: "glass" } });
  assert.deepEqual(r.layers.map((l: any) => l.id), ["sky", "sun"]);
  assert.equal(r.text.look, "glass");
  assert.equal(r.text.ink, "#33241A");
});

test("the reel is built from its world, keeps it when it is rebuilt, and waits for its drawing before it renders", async () => {
  const brand = db.saveBrand({ id: "b1", name: "Azkaar", createdAt: new Date().toISOString(), autopilot: { enabled: true }, reelRecipe: normalizeReelRecipe({ drawnStories: true, musicVolume: 0.6 }), brain } as any);
  assert.equal(brand.reelRecipe!.musicVolume, 0.6);
  assert.ok(ds.drawsStories(brand.reelRecipe!, "reel") && !ds.drawsStories(brand.reelRecipe!, "carousel"));
  const s = script();
  const post = db.savePost({ ...newPost({ brandId: "b1", type: "reel", title: s.title, hook: s.hook, caption: s.caption, hashtags: [], spec: await ds.buildDrawnSpec(brand, s.scenes, s.cta), scheduledAt: new Date(Date.now() + 9e7).toISOString() }), autopilot: true, drawing: { tries: 0 } });
  assert.equal(feedRenderQueue(), 0);
  enqueueRender(post.id);
  assert.equal(db.getPost(post.id)!.status, "draft");
  assert.equal(db.getPost(post.id)!.drawing!.render, true);
  db.updatePost(post.id, (x) => void delete x.drawing!.render);
  // a failed drawing is tried again, then the post says why
  await ds.drawWaiting(async () => { throw new Error("no"); });
  assert.equal(db.getPost(post.id)!.drawing!.tries, 1);
  await ds.drawWaiting(async () => ({ world: normalizeWorld(world, 5)!, score: 8 }));
  const done = db.getPost(post.id)!;
  assert.equal(done.drawing, undefined);
  const spec = done.spec as any;
  assert.equal(spec.runningText, true);
  assert.equal(spec.templateInput.world.name, "bridge");
  assert.match(spec.html, /dwl-rope-1/);
  assert.match(spec.html, /شیئر کریں/);
  assert.match(ds.usedWorlds("b1")[0], /bridge \(planks return\)/);
});

test("an attribute written twice, or a hidden line with its own opacity, doesn't break the picture", async () => {
  const w = normalizeWorld({ layers: [{ id: "bg", svg: "<rect width='1080' height='1920' fill='#123' fill='#456'/>" }, { id: "thread", start: { draw: 0 }, svg: "<path class='draw' opacity='.8' d='M0 0 L900 900' stroke='#fff'/>" }], moves: [] }, 1)!;
  assert.equal(w.layers[0].svg.match(/fill=/g)!.length, 1);
  await assert.doesNotReject(ds.worldSheet(w, [{}], path.join(os.tmpdir(), "dup.jpg")));
});

test("a track the sound check heard as a poor fit is not picked for that mood again", () => {
  const p = db.listPosts({ brandId: "b1" })[0];
  db.updatePost(p.id, (x) => void (x.audioReview = { revision: 1, checkedAt: "", status: "warn", reasons: [], warnings: [], levels: {}, music: { status: "warn", trackId: "asset:a", targetMood: "islamic-calm", fit: "weak" } } as any));
  assert.deepEqual([...misfitTracks("b1", "islamic-calm")], ["asset:a"]);
  assert.equal(misfitTracks("b1", "islamic-hope").size, 0);
});

test("a drawing wrapped in another object, or with its layers by id, is still read", () => {
  const layer = { svg: "<rect width='10' height='10'/>" };
  assert.deepEqual(ds.asDrawing({ drawing: { name: "a", layers: [{ id: "x", ...layer }] } }).layers, [{ id: "x", ...layer }]);
  assert.deepEqual(ds.asDrawing({ layers: { sky: layer.svg, sun: layer } }).layers, [{ id: "sky", ...layer }, { id: "sun", ...layer }]);
  assert.deepEqual(ds.asDrawing({ score: 1 }), { score: 1 });
});

test("brackets in a sentence before the JSON are not the answer", async () => {
  const { answerJson } = await import("../src/llm.ts");
  assert.deepEqual(answerJson('Subject around [540, 1000]. {"layers":[1]}'), { layers: [1] });
  assert.deepEqual(answerJson('["a","b"]'), ["a", "b"]);
  assert.deepEqual(answerJson('Here: [{"a":1}]'), [{ a: 1 }]);
});
