// A local stand-in for the Claude Messages API, so the agent team can be tested without a key or any cost.
// It answers each role with fixed, labelled test data. Used by company.test.ts, and by hand for a local demo:
//   npx tsx test/standin-api.ts 4399    then start Studio with ANTHROPIC_BASE_URL=http://127.0.0.1:4399 ANTHROPIC_API_KEY=test-key
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface StandIn { url: string; requests: any[]; audits: any[]; ask: any[]; mail?: (prompt: string) => object; facts?: (prompt: string) => object; human?: (prompt: string) => object; any?: (system: string, prompt: string) => object | undefined; fail: (status: number) => void; delayMs: number; close: () => void }
const dates = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.now() + (5 + i * 3) * 86400_000).toISOString().slice(0, 10));
const IDEAS = [
  { pillar: "Planning", idea: "Plan the week in ten minutes", head: "Plan your week in ten minutes", text: "Test data: one list, one calendar, one reminder." },
  { pillar: "Ordering", idea: "What to check before ordering", head: "Three checks before you order", text: "Test data: size, colour and delivery date." },
  { pillar: "Questions", idea: "Answer a common question", head: "Can I change my order?", text: "Test data: yes, until it has been packed." },
];
const keysIn = (prompt: string) => [...new Set([...prompt.matchAll(/"key": "(p\d+)"/g)].map((m) => m[1]))];

export async function startStandIn(port = 0): Promise<StandIn> {
  let failNext = 0;
  let rejected = false;
  const self: StandIn = { url: "", requests: [], audits: [], ask: [], fail: (s) => void (failNext = s), delayMs: 0, close: () => srv.close() };
  const answer = (b: any): any => {
    const role = /You are the (\w+)/.exec(b.system)?.[1];
    const prompt: string = b.messages[0].content[0].text;
    const own = self.any?.(b.system, prompt);
    if (own) return own;
    if (b.system.startsWith("You sort one email")) return { order: "no", ...(self.mail?.(prompt) ?? { sort: "reply", why: "Test data: asks a question", stop: "no", reply: "Hi,\n\nYes, we do. The price is [[price]]." }) };
    if (b.system.startsWith("You draft one first email")) return self.mail?.(prompt) ?? { subject: "Test data: a question", email: "Hi Sample team,\n\nTest data: would online booking help your customers?" };
    if (b.system.startsWith("You fill in the parts of a short first email from a small agency")) return self.mail?.(prompt) ?? {};
    if (b.system.startsWith("You write one short follow-up in a thread of cold emails")) return self.mail?.(prompt) ?? {};
    if (b.system.startsWith("You read one piece of writing")) return self.human?.(prompt) ?? { verdict: "person", tells: [] };
    if (b.system.startsWith("You check a first email")) return self.facts?.(prompt) ?? { sentences: [] };
    const done = (x: object, summary: string) => ({ ...x, summary: `Test data: ${summary}`, questions: self.ask.splice(0) });
    const doc = (title: string) => `# ${title}\n\nTEST DATA, not real research or advice.\n\n${"- A sample finding with a placeholder source (unverified).\n".repeat(6)}`;
    if (role === "Researcher") return done({ document: doc("Research") }, "found what the sample audience asks about most.");
    if (role === "Strategist") {
      const n = Number(/Plan exactly (\d+) posts/.exec(prompt)?.[1] ?? 1);
      return done({ document: doc("Strategy"), calendar: dates(n).map((date, i) => ({ date, time: "18:00", pillar: IDEAS[i % 3].pillar, idea: IDEAS[i % 3].idea, goal: "Sample goal: more questions from new customers", cta: "Send us a message" })) }, `planned ${n} posts.`);
    }
    const keys = keysIn(prompt);
    const idea = (k: string) => IDEAS[(Number(k.slice(1)) - 1) % 3];
    if (role === "Copywriter")
      return done({ posts: keys.map((key) => ({ key, hook: idea(key).head, caption: `${idea(key).head}\n\n${idea(key).text} This caption is a sample written for a local test.\n\nSend us a message.`, hashtags: ["sample", "testpost"], imageHeadline: idea(key).head, imageText: idea(key).text, sources: "Test data" })) }, `wrote ${keys.length} posts.`);
    if (role === "Designer") {
      const look = [["statement", "brand"], ["split", "dark"], ["statement", "light"]];
      return done({ posts: keys.map((key) => ({ key, layout: look[(Number(key.slice(1)) - 1) % 3][0], tone: look[(Number(key.slice(1)) - 1) % 3][1], photoId: "", altText: `Text on a plain background: ${idea(key).head}` })) }, `made ${keys.length} images.`);
    }
    if (role === "Reviewer") {
      const sendBack = !rejected && keys.length > 1;
      rejected = true;
      return done({ posts: keys.map((key, i) => ({ key, verdict: sendBack && i === 1 ? "fix" : "pass", fixBy: "copywriter", notes: sendBack && i === 1 ? "Test data: say where the delivery date comes from." : "Test data: wording, image and claims checked." })) }, sendBack ? "one post needs a fix." : "all posts passed.");
    }
    return done({ document: doc("Report") }, "reported the results.");
  };
  const srv = http.createServer((req, res) => {
    if (req.method !== "POST") return void res.writeHead(404).end();
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const body = JSON.parse(raw || "{}");
      (body.system?.startsWith("You read one piece of writing") ? self.audits : self.requests).push(body); // the human-feel check is counted apart
      if (self.delayMs) await new Promise((r) => setTimeout(r, self.delayMs));
      if (failNext) {
        res.writeHead(failNext, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Test failure" } }));
        failNext = 0;
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (type: string, x: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`);
      const usage = { input_tokens: Math.round(raw.length / 4), output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
      send("message_start", { message: { id: "msg_test", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } });
      send("content_block_start", { index: 0, content_block: { type: "tool_use", id: `toolu_${self.requests.length}`, name: "save_work", input: {} } });
      const json = JSON.stringify(answer(body));
      send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: json } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: Math.round(json.length / 4) } });
      send("message_stop", {});
      res.end();
    });
  });
  await new Promise<void>((r) => srv.listen(port, "127.0.0.1", r));
  self.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return self;
}

if (process.argv[1]?.endsWith("standin-api.ts")) {
  const s = await startStandIn(Number(process.argv[2]) || 4399);
  s.delayMs = Number(process.argv[3]) || 4000;
  console.log(`Stand-in API (test data only) on ${s.url}`);
}
