// How many automatic emails would pass the check? Writes and checks some on a copy of the database, and never sends any.
// The copy stays in the temporary folder.
//   cd server && node --import tsx src/company/outreach-try.ts 20
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const live = path.join(path.resolve(process.env.DATA_DIR || "../data"), "db.sqlite");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outreach-try-"));
new DatabaseSync(live, { readOnly: true }).exec(`VACUUM INTO '${dir}/db.sqlite'`);
process.env.DATA_DIR = dir;
const { prepare } = await import("./outreach-auto.ts");
const { all, usable } = await import("./outreach.ts");
const { bookIdea } = await import("./outreach-books.ts");
const { WaitError } = await import("./store.ts");
const { db } = await import("../db.ts");
const spent = (): number => (db.prepare("SELECT COALESCE(SUM(usd), 0) AS s FROM company_spend").get() as any).s;
const before = spent();

const n = { tried: 0, first: 0, passed: 0 };
const leads = all("new").filter((l) => usable.is(l) && !bookIdea(l)).sort(() => Math.random() - 0.5).slice(0, Number(process.argv[2]) || 10);
for (const l of leads) {
  const who = `${l.trade} ${l.country}`;
  try {
    const r = await prepare(l);
    if ("skip" in r || "warm" in r) {
      console.log("skip" in r ? `skip  ${who}: ${r.skip}` : `warm  ${who}: warming up on social first`);
      continue;
    }
    n.tried++;
    if (!r.why) n.passed++;
    if (!r.why && !r.first) n.first++;
    console.log(r.why ? `held  ${who}: ${r.why}` : `pass  ${who}${r.first ? ` after a rewrite. First: ${r.first}` : ""}`);
  } catch (e: any) {
    console.log(`error ${who}: ${e?.message ?? e}`);
    if (e instanceof WaitError) break;
  }
}
console.log(`${n.passed} of ${n.tried} would be sent, ${n.first} of them without a rewrite`);
const cost = spent() - before;
const each = (k: number) => (k ? `$${(cost / k).toFixed(3)}` : "none");
console.log(`Cost: $${cost.toFixed(2)} in all, ${each(n.tried)} per email written, ${each(n.passed)} per email that would go out`);
process.exit();
