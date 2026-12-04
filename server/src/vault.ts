// Encrypts secrets kept in the database (AES-256-GCM). On a hosted Studio the key comes from the server's environment, so a
// copy of the database alone can't open them. Locally it is a file only this user can read.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";

function key(): Buffer {
  const e = process.env;
  let from = e.STUDIO_SESSION_SECRET || (e.STUDIO_PASSWORD ? `${e.STUDIO_PASSWORD}:${e.STUDIO_API_TOKEN ?? ""}` : "");
  if (!from) {
    const file = path.join(DATA_DIR, "vault.key");
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
    from = fs.readFileSync(file, "utf8");
  }
  return Buffer.from(crypto.hkdfSync("sha256", from, "", "studio-vault", 32));
}
export function seal(text: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
/** Throws when the key changed since it was sealed. */
export function unseal(sealed: string): string {
  const b = Buffer.from(sealed, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
