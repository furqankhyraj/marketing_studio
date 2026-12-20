import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "topic-scout-test-"));
process.env.DATA_DIR = DATA;
const { accountLeads, youtubeLeads, usedTopics, topicBrief } = await import("../src/topic-scout.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const now = Date.parse("2026-12-20T12:00:00Z");
const post = (likes: number, comments: number, caption: string, day = "2026-12-18") => ({ source: "@a", likes, comments, format: "REELS", captionStart: caption, timestamp: `${day}T10:00:00+0000`, permalink: `https://x/${likes}` });

test("watched creators: only fresh posts that beat their account, comment-bait stripped", () => {
  const leads = accountLeads({
    accounts: [{
      username: "mavgpt",
      posts: [
        post(2000, 2700, 'Comment "Home" and I\u2019ll send you 100 more codes \ud83d\udc47 Upload a photo of your house to ChatGPT and type one of these'),
        post(100, 20, "A normal post about prompts that did about as well as usual here"),
        post(90, 10, "Another ordinary post that did about as well as the usual one"),
        post(9000, 900, "An old viral post from last month about something else entirely", "2026-11-01"),
      ],
    }],
  } as any, now);
  assert.equal(leads.length, 1);
  assert.equal(leads[0].source, "@mavgpt");
  assert.match(leads[0].text, /^Upload a photo of your house/);
  assert.ok((leads[0].score ?? 0) > 10);
});

test("YouTube outliers under 3x are left out", () => {
  const l = youtubeLeads({ youtube: { top: [{ title: "Free AI video apps", channel: "c", url: "u", views: 1, multiple: 19.7 }, { title: "meh", channel: "c", url: "u2", views: 1, multiple: 2 }] } } as any);
  assert.deepEqual(l.map((x) => x.text), ["Free AI video apps"]);
});

test("used topics: the scout's own topic wins over the title, older than 30 days drop out", () => {
  const u = usedTopics([
    { title: "Portfolio khali hai?", createdAt: "2026-12-10T00:00:00Z" },
    { title: "Room makeover", createdAt: "2026-12-19T00:00:00Z", topic: { text: "ChatGPT redesigns a room from one photo", source: "@mavgpt" } },
    { title: "Old", createdAt: "2026-10-01T00:00:00Z" },
  ] as any, now);
  assert.deepEqual(u, ["Portfolio khali hai?", "ChatGPT redesigns a room from one photo"]);
});

test("the brief keeps the pillar name first and names the topic and its lead", () => {
  const b = topicBrief("Tips and tricks\nnote", { topic: "Label AI posts on Instagram", angle: "news then what to do", lead: { text: "Instagram hides unlabeled AI", source: "web", url: "https://t" } });
  assert.equal(b.split("\n")[0], "Tips and tricks");
  assert.match(b, /TOPIC \(required[^\n]*Label AI posts on Instagram/);
  assert.match(b, /Why now: web: Instagram hides unlabeled AI/);
});
