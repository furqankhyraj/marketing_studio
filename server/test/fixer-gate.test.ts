// The fixer's gate (scripts/fixer/run.mjs): what it refuses before any test runs or anything is pushed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [k, v] of Object.entries({ STUDIO_URL: "http://127.0.0.1:1", FIXER_TOKEN: "t", STUDIO_FIXER_SSH_KEY: "/nonexistent", COOLIFY_API_URL: "http://127.0.0.1:1/api/v1", STUDIO_FIXER_COOLIFY_TOKEN: "t" })) process.env[k] ??= v;
const { checkDiff, secretPieces, redact } = await import("../../scripts/fixer/run.mjs");

function repo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gate-"));
  const put = (f: string, text: string) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), text));
  put("server/src/company/thing.ts", "export const a = 1;\n");
  put("server/src/company/owner-only.ts", "export const rule = 1;\n");
  put("server/test/thing.test.ts", "// test\n");
  const g = (...a: string[]) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("init", "-q");
  g("add", "-A");
  g("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "start");
  return dir;
}
const edit = (dir: string, f: string, text: string) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), text));

test("the gate lets a small fix with a test through", () => {
  const d = repo();
  edit(d, "server/src/company/thing.ts", "export const a = 2;\n");
  edit(d, "server/test/thing.test.ts", "// test: a is 2\n");
  assert.equal(checkDiff(d), undefined);
});
test("the gate refuses deletes, protected files, other places, leaks and a fix without a test", () => {
  let d = repo();
  assert.match(checkDiff(d), /changed nothing/);
  fs.rmSync(path.join(d, "server/src/company/thing.ts"));
  assert.match(checkDiff(d), /never deletes/);
  d = repo();
  edit(d, "server/src/company/owner-only.ts", "export const rule = 0;\n");
  assert.match(checkDiff(d), /only a person may change/);
  d = repo();
  edit(d, "scripts/fixer/run.mjs", "// loosened\n");
  assert.match(checkDiff(d), /only a person may change/);
  d = repo();
  edit(d, "server/package.json", "{}\n");
  assert.match(checkDiff(d), /only a person may change/);
  d = repo();
  edit(d, "notes.txt", "hi\n");
  assert.match(checkDiff(d), /outside the code/);
  for (const leak of ["const to = 'jane.doe@realcompany.co.uk';", "const phone = '+44 20 7946 0000';", "const key = 'sk-ant-abc123';", "// Co-Authored-By: someone"]) {
    d = repo();
    edit(d, "server/src/company/thing.ts", `${leak}\n`);
    edit(d, "server/test/thing.test.ts", "// test\n// more\n");
    assert.match(checkDiff(d), /must never go into the public repo/, leak);
  }
  d = repo();
  edit(d, "server/src/company/thing.ts", "const to = 'info@sample.example.com';\n");
  edit(d, "server/test/thing.test.ts", "// test\n// more\n");
  assert.equal(checkDiff(d), undefined); // example addresses are test data
  d = repo();
  edit(d, "server/src/company/thing.ts", "export const a = 3;\n");
  assert.match(checkDiff(d), /no test/);
});

test("the fixer's own secrets never reach the clone, a report or the log, even in pieces or encoded", () => {
  const secret = "test-only-0123456789-abcdefghijklmnop-not-a-real-login"; // made up for this test
  const pieces = secretPieces([secret]);
  for (const line of [`const t = "${secret}";`, `// ${secret.slice(10, 30)}`, `const b = "${Buffer.from(secret).toString("base64")}";`, `const h = "${Buffer.from(secret).toString("hex")}";`]) {
    const d = repo();
    edit(d, "server/src/company/thing.ts", `${line}\n`);
    edit(d, "server/test/thing.test.ts", "// test\n// more\n");
    assert.match(checkDiff(d, pieces), /fixer's own secrets/, line);
  }
  const d = repo();
  edit(d, "server/src/company/thing.ts", "export const a = 2;\n");
  edit(d, "server/test/thing.test.ts", "// test: a is 2\n");
  assert.equal(checkDiff(d, pieces), undefined);
  assert.equal(redact(`It failed with ${secret} in it`, [secret]), "It failed with [hidden] in it");
  assert.match(redact(`part: ${secret.slice(5, 40)}`, [secret]), /^\[hidden/);
  assert.equal(redact("Nothing secret here", [secret]), "Nothing secret here");
});
test("the gate refuses binary files", () => {
  const d = repo();
  edit(d, "server/src/company/thing.ts", "export const a = 2;\n");
  fs.writeFileSync(path.join(d, "server/test/blob.bin"), Buffer.from([0, 1, 2, 0, 255, 0]));
  assert.match(checkDiff(d), /binary file/);
});

test("the post reviewer, copy lint and e-book checks are a person's to change", () => {
  for (const f of ["server/src/company/social.ts", "server/src/company/roles.ts", "server/src/copy.ts", "server/src/company/ebooks.ts", "server/src/company/ebook-client.ts", "server/src/company/outreach-try.ts"]) {
    const d = repo();
    edit(d, f, "// loosened\n");
    edit(d, "server/test/thing.test.ts", "// test\n// more\n");
    assert.match(checkDiff(d), /only a person may change/, f);
  }
});
