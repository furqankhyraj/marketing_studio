// The only way out for the browser: a proxy that connects to public addresses on port 443 and nothing else. It looks the
// name up itself and connects to the address it checked, so redirects, scripts and changing DNS can't lead inside.
import dns from "node:dns";
import http from "node:http";
import net from "node:net";

const MAX_BYTES = 15 * 1024 * 1024; // per connection

/** Same rules as server/src/fetch-asset.ts. */
export function isPrivateAddress(ip) {
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b, c] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19));
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    return !/^[23][0-9a-f]{3}:/.test(x) || /^(2002:|2001:(:|0{1,4}:|0?db8:))/.test(x);
  }
  return true;
}

/** More addresses to refuse, such as the server's own public ones: "203.0.113.5, 2001:db8::/64". A mistake stops the start. */
export function blockList(text = "") {
  const list = new net.BlockList();
  for (const item of text.split(/[\s,]+/).filter(Boolean)) {
    const [ip, bits] = item.split("/");
    const v = net.isIP(ip);
    if (!v) throw new Error(`Not an address: ${item}`);
    if (bits === undefined) list.addAddress(ip, `ipv${v}`);
    else list.addSubnet(ip, Number(bits), `ipv${v}`);
  }
  return (ip) => list.check(ip, `ipv${net.isIP(ip)}`);
}

/** `lookup` is swappable in tests. Returns the proxy's port. */
export async function startGate({ lookup = (h) => dns.promises.lookup(h, { all: true }), connect = net.connect, blocked = () => false, host: on = "127.0.0.1", port = 0 } = {}) {
  const refuse = (s) => s.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  const gate = http.createServer((req) => req.socket.destroy()); // plain http gets no answer
  gate.on("connect", async (req, client, head) => {
    client.on("error", () => {});
    try {
      const m = /^(\[[0-9a-f:.]+\]|[^:[\]]+):(\d+)$/i.exec(req.url ?? "");
      if (!m || m[2] !== "443") return refuse(client);
      const host = m[1].replace(/^\[|\]$/g, "");
      const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host);
      if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address) || blocked(a.address))) return refuse(client);
      const up = connect({ host: addrs[0].address, port: 443 });
      let bytes = 0;
      up.on("error", () => client.destroy());
      up.on("data", (d) => (bytes += d.length) > MAX_BYTES && up.destroy());
      up.on("close", () => client.destroy());
      client.on("close", () => up.destroy());
      up.once("connect", () => {
        client.write("HTTP/1.1 200 OK\r\n\r\n");
        if (head.length) up.write(head);
        up.pipe(client);
        client.pipe(up);
      });
    } catch {
      refuse(client);
    }
  });
  await new Promise((ok) => gate.listen(port, on, ok));
  return { port: gate.address().port, close: () => gate.close() };
}
