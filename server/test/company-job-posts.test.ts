// Job posts in Poland: only remote B2B openings are kept, settings are checked, and the owner marks what they applied to. Made-up test data.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-jobs-test-"));
delete process.env.APIFY_TOKEN;
const db = await import("../src/db.ts");
const J = await import("../src/company/job-posts.ts");

test("only remote B2B posts with a link are kept; the owner marks them; it needs an Apify token to switch on", () => {
  const row = { url: "https://example.test/job/1", title: "WordPress Developer", company: "Sample Sp. z o.o.", source: "justjoin.it", salaryMin: 6000, salaryMax: 8000, salaryCurrency: "PLN", workModes: ["remote"], contractTypes: ["B2B"], skills: ["PHP"] };
  const p = J.toPost(row)!;
  assert.equal(p.pay, "6000–8000 PLN");
  assert.equal(J.toPost({ ...row, workModes: ["office"] }), undefined);
  assert.equal(J.toPost({ ...row, contractTypes: ["employment contract"] }), undefined);
  assert.equal(J.toPost({ ...row, url: "javascript:alert(1)" }), undefined);
  db.setSetting("jobPosts", JSON.stringify([p]));
  assert.equal(J.markJob(p.id, "applied").state, "applied");
  assert.ok(J.jobPosts()[0].appliedAt);
  assert.throws(() => J.markJob(p.id, "sent" as any), /applied, skipped or new/);
  assert.throws(() => J.saveJobSettings({ on: true }), /Apify token/);
  assert.deepEqual(J.saveJobSettings({ keywords: [" Shopify ", "shopify", ""], perDay: 20 }).keywords, ["shopify"]);
  assert.throws(() => J.saveJobSettings({ perDay: 0 }), /1 to 200/);
});
