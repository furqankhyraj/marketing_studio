// Outreach's every-few-seconds work stays fast with thousands of leads: finding send times and the next lead to write
// once blocked the live server (8 Dec 2026). Made-up test data only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-speed-test-"));
const db = await import("../src/db.ts");
const O = await import("../src/company/outreach.ts");
const A = await import("../src/company/outreach-auto.ts");
after(() => setTimeout(() => process.exit(), 200).unref());

const REGIONS = ["NY", "OH", "FL", "IL", "TX", "KS", "CO", "AZ", "CA", "WA", "ID", undefined];
test("with 3,000 leads, the 5-second send-time check and picking the next lead each take under 200 ms", () => {
  db.setSetting("timezone", "Asia/Karachi");
  O.saveOutreach({ autoTrades: ["optical"], autoLimit: 100 });
  const now = Date.parse("2027-01-20T13:00:00Z"); // a Wednesday, before US offices open
  for (let i = 0; i < 3000; i++) {
    const uk = i % 4 === 0;
    const ready = i < 120;
    O.put({
      id: `s${i}`, state: "new", at: new Date(now - i * 60_000).toISOString(), score: (i * 7) % 100, country: uk ? "UK" : "US", region: uk ? undefined : REGIONS[i % REGIONS.length],
      trade: "optical", city: "Testville", phone: "", company: "", found: "", offer: "Website chat", jobs: "", name: `Test Lead ${i}`, website: `https://lead${i}.example`, email: `info@lead${i}.example`,
      ukCheck: uk ? { at: new Date(now).toISOString(), ok: i % 8 === 0 } : undefined,
      ...(ready ? { readyAt: new Date(now - 3600_000).toISOString(), subject: "Test data", body: "Test data" } : {}),
    } as any);
  }
  const time = (fn: () => unknown) => {
    const t0 = performance.now();
    fn();
    return performance.now() - t0;
  };
  const first = time(() => A.forTests.schedule(now)); // books the 120 written emails
  const again = time(() => A.forTests.schedule(now + 5_000)); // the 5-second check: everything is booked already
  const next = time(() => A.forTests.nextToWrite(now + 5_000));
  assert.ok(O.all("new").filter((l) => l.sendAt).length > 50, "send times were given");
  console.log(`booking ${first.toFixed(0)} ms, 5-second check ${again.toFixed(0)} ms, next lead ${next.toFixed(0)} ms`);
  // the checks that run every few seconds stay under 200 ms, even with the other test files running at the same time;
  // booking 120 emails at once (after a restart, say) writes each of them, and gets a second
  for (const [what, ms, max] of [["booking", first, 1000], ["5-second check", again, 200], ["next lead", next, 200]] as const) assert.ok(ms < max, `${what} took ${ms.toFixed(0)} ms`);
});
