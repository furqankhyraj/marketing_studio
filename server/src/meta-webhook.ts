// Instagram messaging webhook (one per Studio / Meta app): DMs, story replies and story mentions reach the offers
// feature (offers.ts, channel (b)). Meta docs checked 2026-12-02
// (https://developers.facebook.com/documentation/instagram-platform/webhooks/setup, …/webhooks/examples):
//  - verification: GET ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=… → answer with the challenge;
//  - deliveries: POST with X-Hub-Signature-256: sha256=<HMAC-SHA256 of the payload with the App Secret>; answer 200;
//    retries for up to 36 h, so events are deduped by message id;
//  - object "instagram", entry[].id = the business's Instagram account id, entry[].messaging[] { sender.id (IGSID),
//    recipient.id, timestamp, message { mid, text, is_echo, reply_to { story }, attachments [{ type: "story_mention" }] } };
//  - the account is subscribed with POST /{ig-user-id}/subscribed_apps subscribed_fields=messages (Unified login).
// Replies use POST /{ig-user-id}/messages { recipient: { id: IGSID }, message: { text } } (≤ 1000 bytes), only after
// the person wrote first, inside the standard messaging window (24 h for most actions).
import crypto from "node:crypto";
import express from "express";
import type { Express, Request } from "express";
import { HOSTED, nowIso, SERVER_URL } from "./config.ts";
import * as db from "./db.ts";

db.db.exec("CREATE TABLE IF NOT EXISTS meta_webhook_seen (id TEXT PRIMARY KEY, at TEXT NOT NULL)");

export const callbackUrl = () => `${SERVER_URL}/api/meta/webhook`;
/** The verify token the owner pastes into the Meta app's Webhooks settings (created once, kept in settings). */
export function verifyToken(): string {
  let t = db.getSetting("metaWebhookVerifyToken");
  if (!t) {
    t = crypto.randomBytes(18).toString("base64url");
    db.setSetting("metaWebhookVerifyToken", t);
  }
  return t;
}

export function verifySignature(raw: Buffer, header: string | undefined, secret: string): boolean {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header ?? "");
  if (!m) return false;
  const expected = crypto.createHmac("sha256", secret).update(raw).digest();
  const given = Buffer.from(m[1], "hex");
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export async function sendDirectMessage(brandId: string, recipientId: string, text: string) {
  const { sendDm } = await import("./instagram.ts");
  return sendDm(brandId, recipientId, Buffer.byteLength(text) > 1000 ? text.slice(0, 900) : text);
}

export interface InboundMessage {
  brandId: string;
  senderId: string;
  mid: string;
  text: string;
  kind: "dm" | "story_reply" | "story_mention";
  at: string;
}
/** Pull the inbound (non-echo) messages out of one webhook payload, mapped to the brand that owns the account. */
export function parseMessages(body: any): InboundMessage[] {
  if (body?.object !== "instagram" || !Array.isArray(body.entry)) return [];
  const brands = db.listBrands();
  const out: InboundMessage[] = [];
  for (const e of body.entry) {
    const brand = brands.find((b) => b.igUserId && String(b.igUserId) === String(e?.id));
    if (!brand) continue;
    for (const m of Array.isArray(e?.messaging) ? e.messaging : []) {
      const msg = m?.message;
      if (!msg?.mid || msg.is_echo || !m?.sender?.id || String(m.sender.id) === String(e.id)) continue;
      const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
      const kind = atts.some((a: any) => a?.type === "story_mention") ? "story_mention" : msg.reply_to?.story ? "story_reply" : "dm";
      out.push({ brandId: brand.id, senderId: String(m.sender.id), mid: String(msg.mid), text: String(msg.text ?? ""), kind, at: m.timestamp ? new Date(Number(m.timestamp)).toISOString() : nowIso() });
    }
  }
  return out;
}

export async function handleInbound(m: InboundMessage): Promise<void> {
  const fresh = db.db.prepare("INSERT OR IGNORE INTO meta_webhook_seen(id, at) VALUES(?, ?)").run(m.mid, nowIso());
  if (!fresh.changes) return; // Meta retries for up to 36 hours
  db.db.prepare("DELETE FROM meta_webhook_seen WHERE at < ?").run(new Date(Date.now() - 3 * 86400_000).toISOString());
  const brand = db.getBrand(m.brandId);
  if (!brand) return;
  if (Date.now() - Date.parse(m.at) > 23 * 3600_000) return; // outside the messaging window
  const { makeOffer } = await import("./offers.ts");
  await makeOffer(brand, { channel: m.kind, recipient: m.senderId, recipientId: m.senderId, inbound: m.text || (m.kind === "story_mention" ? "(mentioned the brand in their story)" : ""), at: m.at });
}

/** Registered BEFORE the JSON parser (the signature is over the raw body). Public path (hosted.ts). */
export function registerMetaWebhook(app: Express) {
  app.get("/api/meta/webhook", (req: Request, res) => {
    const mode = String(req.query["hub.mode"] ?? "");
    const token = String(req.query["hub.verify_token"] ?? "");
    const challenge = String(req.query["hub.challenge"] ?? "");
    const want = db.getSetting("metaWebhookVerifyToken");
    if (mode === "subscribe" && want && token.length === want.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(want))) return void res.type("text/plain").send(challenge);
    res.status(403).send("forbidden");
  });
  app.post("/api/meta/webhook", express.raw({ type: "*/*", limit: "1mb" }), (req: Request, res) => {
    const secret = db.secrets.fbAppSecret();
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    if (!secret || !verifySignature(raw, req.get("x-hub-signature-256"), secret)) return void res.status(401).json({ error: "invalid signature" });
    let body: any;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      return void res.status(400).json({ error: "bad json" });
    }
    res.json({ ok: true }); // answer fast; handle afterwards
    for (const m of parseMessages(body)) void db.outsideUser(() => handleInbound(m)).catch((e) => console.warn(`[meta-webhook] ${m.brandId}: ${e?.message ?? e}`));
  });
}

/** Owner-facing setup info + subscribing a brand's account. */
export function registerMetaWebhookRoutes(app: Express, dashboardOnly: (req: Request) => string) {
  app.get("/api/meta/webhook/setup", (req, res) => {
    dashboardOnly(req); // the verify token is shown only in the dashboard
    res.json({ callbackUrl: callbackUrl(), verifyToken: verifyToken(), appSecretSaved: !!db.secrets.fbAppSecret(), hosted: HOSTED, fields: ["messages"] });
  });
  app.post("/api/brands/:id/meta/subscribe", async (req, res) => {
    const id = String(req.params.id);
    if (!db.getBrand(id)) throw Object.assign(new Error("Brand not found"), { status: 404 });
    const { subscribeWebhooks } = await import("./instagram.ts");
    try {
      await subscribeWebhooks(id, ["messages"]);
    } catch (e: any) {
      throw Object.assign(new Error(`Meta didn't subscribe the account: ${e?.message ?? e}`), { status: 502 });
    }
    db.logEvent({ brandId: id, action: "meta_webhook_subscribed", detail: { fields: ["messages"] } });
    res.json({ ok: true });
  });
}
