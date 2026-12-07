// The daily email-delivery check: SPF, DKIM, DMARC and blocklists, from DNS stand-ins. Made-up domains.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "company-deliverability-test-"));
const D = await import("../src/company/deliverability.ts");

test("a domain with SPF, DKIM and DMARC and on no blocklist passes; a missing record or a listing is a problem; an unanswered lookup is only unknown", async () => {
  const txt: Record<string, string[]> = {
    "good.example": ["v=spf1 include:_spf.mail.example ~all"],
    "_dmarc.good.example": ["v=DMARC1; p=quarantine"],
    "selector1._domainkey.good.example": ["v=DKIM1; k=rsa; p=TESTKEY"],
    "bad.example": [],
  };
  const a: Record<string, string[] | undefined> = { "smtp.mail.example": ["192.0.2.10"], "bad.example.dbl.spamhaus.org": ["127.0.1.2"], "10.2.0.192.zen.spamhaus.org": ["127.255.255.254"] };
  D.dns.txt = async (n) => txt[n] ?? [];
  D.dns.a = async (n) => (n in a ? a[n] : []);
  const good = await D.checkDomain("good.example", "smtp.mail.example");
  assert.deepEqual(good.filter((c) => c.ok === false), []);
  assert.equal(good.find((c) => c.what === "DKIM")?.ok, true);
  assert.equal(good.find((c) => c.what.startsWith("Spamhaus server"))?.ok, undefined); // a public resolver Spamhaus won't answer
  const bad = await D.checkDomain("bad.example");
  assert.deepEqual(bad.filter((c) => c.ok === false).map((c) => c.what), ["SPF", "DMARC", "Spamhaus domain blocklist"]);
  assert.equal(bad.find((c) => c.what === "DKIM")?.ok, undefined); // its selector may just be another one
});
