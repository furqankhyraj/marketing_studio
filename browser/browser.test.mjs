// CHROME=/path/to/chrome node --test    also opens real pages from a local test site (no internet needed)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { blockList, startGate } from "./gate.mjs";

const ask = (port, target) =>
  new Promise((ok) => {
    const r = http.request({ host: "127.0.0.1", port, method: "CONNECT", path: target });
    r.on("connect", (res, s) => (s.destroy(), ok(res.statusCode))).on("response", (res) => ok(res.statusCode)).on("error", () => ok(0)).end();
  });

test("the gate only lets the browser reach public addresses on port 443", async () => {
  const dialled = [];
  const site = net.createServer((s) => s.on("error", () => {})).listen(0, "127.0.0.1");
  const gate = await startGate({
    lookup: async (h) => ({ "ok.test": [{ address: "93.184.216.34" }], "inside.test": [{ address: "10.0.0.5" }], "own.test": [{ address: "203.0.114.5" }], "own6.test": [{ address: "2600:1:2:3::9" }], "mixed.test": [{ address: "93.184.216.34" }, { address: "127.0.0.1" }] })[h] ?? [],
    blocked: blockList("203.0.114.5, 2600:1:2:3::/64"),
    connect: (o) => (dialled.push(o.host), net.connect(site.address().port, "127.0.0.1")),
  });
  try {
    assert.equal(await ask(gate.port, "ok.test:443"), 200);
    for (const t of ["inside.test:443", "mixed.test:443", "own.test:443", "203.0.114.5:443", "own6.test:443", "[2600:1:2:3:0:0:0:9]:443", "ok.test:80", "ok.test:5432", "127.0.0.1:443", "169.254.169.254:443", "[::1]:443", "[::ffff:7f00:1]:443", "nowhere.test:443", "localhost:443"]) assert.equal(await ask(gate.port, t), 403, t);
    assert.deepEqual(dialled, ["93.184.216.34"], "it connects to the address it checked");
    await assert.rejects(fetch(`http://127.0.0.1:${gate.port}/`));
  } finally {
    gate.close();
    site.close();
  }
});

test("Chromium opens a page that needs JavaScript, and can't reach inside, post, or keep cookies", { skip: !process.env.CHROME }, async () => {
  const { startBrowser } = await import("./server.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-test-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${dir}/k.pem`, "-out", `${dir}/c.pem`, "-days", "2", "-subj", "/CN=site.test"], { stdio: "ignore" });
  const asked = [];
  const site = https.createServer({ key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) }, (q, r) => {
    asked.push(`${q.method} ${q.headers.host}${q.url} ${q.headers.cookie ?? ""}`.trim());
    if (q.url === "/go") return void r.writeHead(302, { Location: "https://inside.test/secret" }).end();
    r.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": "seen=1" }).end(`<div id=a></div><img src=/pic.png><script>
      const tell = (t) => document.body.append(Object.assign(document.createElement("p"), { textContent: t }));
      tell("made by a script");
      for (const u of ["https://inside.test/secret", "https://127.0.0.1/secret", "http://169.254.169.254/latest"]) fetch(u, { mode: "no-cors" }).then(() => tell("REACHED " + u), () => tell("refused"));
      fetch("/post", { method: "POST" }).then(() => tell("POSTED"), () => tell("no post"));
      window.open("/popup");
      document.body.insertAdjacentHTML("beforeend", '<iframe id=f></iframe><a id=l href=/popup target=_blank></a><form id=o method=post action=/post target=_blank></form><form id=p method=post action=/post></form>');
      for (const go of [() => f.contentWindow.open("/popup"), () => l.click(), () => o.submit(), () => f.contentWindow.eval('open("/popup")'), () => p.submit()]) try { go(); } catch {}
    </script>`);
  }).listen(0, "127.0.0.1");
  const gate = await startGate({ lookup: async (h) => [{ address: h === "site.test" ? "93.184.216.34" : "10.0.0.5" }], connect: () => net.connect(site.address().port, "127.0.0.1") });
  const token = "test-token-test-token-test-token";
  const b = await startBrowser({ token, gate, host: "127.0.0.1", launch: { executablePath: process.env.CHROME, args: ["--ignore-certificate-errors"] } });
  const read = async (url, t = token) => {
    const r = await fetch(`http://127.0.0.1:${b.port}/read`, { method: "POST", headers: { Authorization: `Bearer ${t}` }, body: JSON.stringify({ url }) });
    return { code: r.status, ...(await r.json()) };
  };
  try {
    assert.equal((await read("https://site.test/", "wrong")).code, 401);
    const p = await read("https://site.test/");
    assert.equal(p.status, 200, p.error);
    assert.match(p.html, /<p>made by a script/);
    assert.equal(p.html.match(/<p>refused/g).length, 3, p.html.replace(/<script[^]*?<\/script>/g, ""));
    assert.match(p.html, /<p>no post/);
    await read("https://site.test/again");
    assert.ok(!asked.some((a) => /POST|popup|secret|pic\.png|seen=1/.test(a)), asked.join("\n"));
    assert.equal((await read("https://site.test/go")).code, 422, "a redirect can't lead inside");
    for (const u of ["http://site.test/", "file:///etc/passwd", "https://127.0.0.1/"]) assert.equal((await read(u)).code, 422, u);
  } finally {
    await b.close();
    site.close();
    site.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
