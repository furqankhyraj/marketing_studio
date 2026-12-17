// Daily email "What's missing" checks and the CTA keyword lock (a reel's "Comment X" must have an automatic reply).
// Run: cd server && npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brand-running-test-"));
const { missingChecks } = await import("../src/digest-missing.ts");
const { lockCta } = await import("../src/planner.ts");

const now = new Date("2026-12-17T12:00:00Z");
const at = (h: number) => new Date(now.getTime() + h * 3600_000).toISOString();
const post = (o: any) => ({ id: o.id ?? Math.random().toString(36).slice(2), brandId: "b", type: "reel", status: "approved", title: "t", updatedAt: now.toISOString(), spec: {}, ...o });
const base = {
  now,
  posts: [] as any[],
  automations: [] as any[],
  channels: { instagram: true, facebook: true, youtube: true, tiktok: true },
  autopilot: { enabled: true, reelsPerWeek: 2 },
  formatLab: { enabled: true, lastRunAt: now.toISOString() },
};

test("a brand with nothing set up lists every gap", () => {
  const m = missingChecks({ ...base, channels: { instagram: true, facebook: false, youtube: false, tiktok: false }, autopilot: { enabled: false, reelsPerWeek: 0 }, formatLab: { enabled: false }, workerOnline: false });
  assert.ok(m.some((x) => x === "Not connected: Facebook, Youtube, Tiktok"));
  assert.ok(m.some((x) => x.startsWith("Autopilot is off")));
  assert.ok(m.some((x) => x.startsWith("Format lab is off")));
  assert.ok(m.some((x) => x.startsWith("The render PC is offline")));
  assert.ok(m.some((x) => x.startsWith("Nothing scheduled for")));
  assert.ok(m.some((x) => x.startsWith("No comment keyword works on every post")));
});

test("a brand on target with answered CTAs has nothing missing", () => {
  const posts = [0, 1, 2].map((d) => post({ scheduledAt: at(d * 24 + 6), spec: { cta: { keyword: "COURSE" } } }));
  const m = missingChecks({ ...base, posts, automations: [{ id: "a", brandId: "b", keyword: "course", enabled: true, replyText: "", dmText: "x", createdAt: "" }] });
  assert.deepEqual(m, []);
});

test("below the reel target, stale approvals and dead CTA keywords are reported", () => {
  const posts = [
    post({ scheduledAt: at(6), status: "ready", updatedAt: at(-30), spec: { cta: { keyword: "PLAN" } } }),
    post({ id: "p2", scheduledAt: at(30), spec: { cta: { keyword: "AD" } } }),
  ];
  const automations = [
    { id: "a", brandId: "b", keyword: "AD", enabled: true, replyText: "", dmText: "x", postId: "other", createdAt: "" },
    { id: "c", brandId: "b", keyword: "COURSE", enabled: true, replyText: "", dmText: "x", createdAt: "" },
  ];
  const m = missingChecks({ ...base, posts, automations, autopilot: { enabled: true, reelsPerWeek: 7 } });
  assert.ok(m.includes("Only 2 reels in the next 7 days (target 7)"));
  assert.ok(m.includes("1 of the next 7 days' reels still need your approval"));
  assert.ok(m.includes("1 post waiting for your approval for more than a day"));
  assert.ok(m.some((x) => x.includes("comment keyword with no automatic reply: PLAN, AD")));
});

test("lockCta swaps an unknown keyword for a live one in the CTA and caption", () => {
  const idea = { caption: "Seekho AI video.\nComment PLAN and get the plan. PLANNER stays.", cta: { text: "Comment PLAN 👇", keyword: "plan" } };
  const out = lockCta(idea, ["COURSE", "AD"]);
  assert.equal(out.cta.keyword, "COURSE");
  assert.equal(out.cta.text, "Comment COURSE 👇");
  assert.equal(out.caption, "Seekho AI video.\nComment COURSE and get the plan. PLANNER stays.");
  assert.deepEqual(lockCta({ cta: { text: "Comment AD", keyword: "AD" } }, ["COURSE", "AD"]).cta, { text: "Comment AD", keyword: "AD" });
  assert.equal(lockCta(idea, []), idea);
  assert.deepEqual(lockCta({ caption: "x" } as any, ["COURSE"]).cta, { text: "Comment COURSE 👇", keyword: "COURSE" });
});

test("patternOf: posts per week, format mix, days/hours in the brand's zone, winners vs the account's own median", async () => {
  const { patternOf } = await import("../src/profile-pattern.ts");
  // 8 posts, one every 2 days, at 14:00Z = 19:00 PKT
  const posts = Array.from({ length: 8 }, (_, i) => ({
    permalink: `https://instagram.com/p/${i}`,
    likes: i === 3 ? 500 : 100,
    comments: i === 3 ? 20 : 10,
    format: i % 4 === 0 ? "CAROUSEL_ALBUM" : "REELS",
    captionStart: i === 3 ? "Yeh galti sab karte hain. Aur phir..." : `post ${i}`,
    timestamp: new Date(Date.UTC(2026, 11, 1 + i * 2, 14)).toISOString(),
  }));
  const p = patternOf(posts, "Asia/Karachi");
  assert.equal(p.posts, 8);
  assert.equal(p.postsPerWeek, 3.5);
  assert.deepEqual(p.mix.map((m) => [m.format, m.share]), [["REELS", 75], ["CAROUSEL_ALBUM", 25]]);
  assert.equal(p.hours[0].hour, "19:00");
  assert.equal(p.medianEngagement, 110);
  assert.equal(p.winners.length, 1);
  assert.equal(p.winners[0].hook, "Yeh galti sab karte hain");
  assert.equal(p.winners[0].multiple, 4.7);
  assert.equal(patternOf([], "Asia/Karachi").postsPerWeek, undefined);
});

test("combined daily email: one summary row per brand, status pills, YouTube column, plan strip; no images or scripts", async () => {
  const E = await import("../src/digest-email.ts");
  const base = { date: "2026-12-17", postedToday: [], engagement: { comments: 2, thanks: 1, quizDms: 0, queue: 1 }, approvals: [{ label: "Reels", count: 3 }], occasions: [], warnings: [] };
  const plan = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${String(17 + i).padStart(2, "0")}`, items: i === 2 ? [] : i === 1 ? ["10:00 Reel (needs approval)"] : ["10:00 Reel"] }));
  const a = { ...base, brand: "Saqqa Academy", followers: { ig: 120, igYesterday: 100, yt: 50, ytYesterday: 52, ytViews: 900 }, plan, missing: ["Not connected: Youtube"],
    postedToday: [{ title: "Prompt reel", type: "reel", permalink: "https://instagram.com/p/x", fb: false, reach: 400, likes: 30, yt: { url: "https://www.youtube.com/shorts/y", views: 812, likes: 9, comments: 1 } }] };
  const b = { ...base, brand: "Azkaar", followers: { ig: 5000, igYesterday: 5000 }, plan, missing: [] };
  const m = E.renderCombined([a as any, b as any], "https://studio.example.test");
  assert.equal(m.subject, "Studio daily report: 2 brands, 1 things to fix (2026-12-17)");
  assert.match(m.html, /Saqqa Academy/);
  assert.match(m.html, /1 to fix/);
  assert.match(m.html, /On track/);
  assert.match(m.html, /&#9650; \+20/);
  assert.match(m.html, /&#9660; -2/);
  assert.match(m.html, /YouTube subscribers/);
  assert.match(m.html, /href="https:\/\/www\.youtube\.com\/shorts\/y"[^>]*>812</);
  assert.match(m.html, /empty/);
  assert.match(m.html, /href="https:\/\/studio\.example\.test\/approve"/);
  assert.ok(!/<img|<script/i.test(m.html));
  assert.ok(m.html.length < 100_000, "Gmail clips emails over ~102 KB");
  assert.match(m.text, /Saqqa Academy[\s\S]*----------[\s\S]*Azkaar/);
});
