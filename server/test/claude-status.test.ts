// The Claude status badge: what real calls report becomes the stored state; reset times come only from Claude's own
// words or the API's headers; the owner's test runs at most once a minute. No real Claude call is made here.
// Run: cd server && npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "claude-status-test-"));
process.env.DATA_DIR = DATA;
process.env.CLAUDE_CLI = path.join(DATA, "no-such-claude-cli"); // the test button must never reach a real CLI here

const S = await import("../src/claude-status.ts");
const db = await import("../src/db.ts");
after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test("nothing reported yet: unknown, with no made-up reset time", () => {
  const s = S.claudeStatus();
  assert.equal(s.state, "unknown");
  assert.equal(s.resetAt, undefined);
});

test("a limit message with a reset time sets limited and that time; one without leaves it unknown", () => {
  S.noteClaudeLimited("You've hit your usage limit · resets 11pm (Asia/Karachi)", "call", "subscription");
  const s = S.claudeStatus();
  assert.equal(s.state, "limited");
  assert.ok(s.resetAt && Date.parse(s.resetAt) > Date.now());
  assert.equal(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(s.resetAt!)), "23:00");

  S.noteClaudeLimited("Claude AI usage limit reached", "call", "subscription");
  assert.equal(S.claudeStatus().resetAt, undefined);
  assert.ok(S.isLimitMessage("Claude AI usage limit reached"));
  assert.ok(!S.isLimitMessage("Invalid API key"));
});

test("a later success clears the limit; a limit the company agents noted after that shows again", async () => {
  S.noteClaudeOk("call", "subscription");
  assert.equal(S.claudeStatus().state, "ok");
  await new Promise((r) => setTimeout(r, 5));
  db.setSetting("claudeLimit", JSON.stringify({ hitAt: new Date().toISOString(), until: new Date(Date.now() + 3600_000).toISOString() }));
  const s = S.claudeStatus();
  assert.equal(s.state, "limited");
  assert.ok(s.resetAt);
});

test("API rate-limit headers: the earliest future reset, or retry-after", () => {
  const soon = new Date(Date.now() + 60_000).toISOString();
  const later = new Date(Date.now() + 600_000).toISOString();
  const h = new Headers({ "anthropic-ratelimit-requests-reset": later, "anthropic-ratelimit-tokens-reset": soon });
  assert.equal(S.resetFromHeaders(h), Date.parse(soon));
  const r = S.resetFromHeaders(new Headers({ "retry-after": "30" }))!;
  assert.ok(Math.abs(r - (Date.now() + 30_000)) < 2000);
  assert.equal(S.resetFromHeaders(new Headers()), undefined);
});

test("Test now: needs a token or key, then runs at most once a minute", async () => {
  await assert.rejects(S.testClaude(undefined), /No Claude subscription or API key/);
  const s = await S.testClaude("subscription"); // the CLI path points nowhere: an error, reported as such
  assert.equal(s.state, "error");
  assert.match(s.detail ?? "", /isn't installed/i);
  assert.ok(s.lastTestAt);
  await assert.rejects(S.testClaude("subscription"), (e: any) => e.status === 429 && /less than a minute ago/.test(e.message));
});

test("a refused token says where the agents' token is; the status reads the company token, not a person's own", () => {
  S.noteClaudeError("Failed to authenticate. API Error: 401 OAuth token revoked", "call", "subscription");
  const s = S.claudeStatus();
  assert.equal(s.state, "error");
  assert.match(s.hint ?? "", /Settings → Studio → AI/);
  S.noteClaudeError("Something else went wrong", "call", "subscription");
  assert.equal(S.claudeStatus().hint, undefined); // only for a refused token
  db.setSetting("claudeOauthToken", "test-company-value");
  db.setUserValueResolver((k) => (k === "claudeOauthToken" ? "test-personal-value" : undefined));
  assert.equal(db.secrets.claudeOauth(), "test-personal-value"); // a request by someone with their own token
  assert.equal(db.companyView(() => db.secrets.claudeOauth()), "test-company-value"); // what Outreach, the agent team and the status test use
  db.setUserValueResolver(() => undefined);
  db.setSetting("claudeOauthToken", "");
});
