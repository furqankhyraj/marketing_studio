// MCP over HTTP (Streamable HTTP, stateless): a hosted Studio mounts this at /mcp behind its bearer token, so
// Claude on any machine can use the same tools without a local process. One server + transport per request.
import type { IncomingMessage, ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "./server.ts";
import { requestToken } from "./api.ts";

const refuse = (res: ServerResponse, status: number, message: string) => {
  res.writeHead(status, { "content-type": "application/json", allow: "POST" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
};

export async function handleMcp(req: IncomingMessage, res: ServerResponse, body?: unknown, token?: string): Promise<void> {
  // stateless: there is no session to resume (GET) or end (DELETE)
  if (req.method !== "POST") return refuse(res, 405, "Method not allowed.");
  try {
    const server = await buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    // every API call these tools make while handling this request is made as the caller
    await requestToken.run(token ?? "", () => transport.handleRequest(req, res, body));
  } catch (e) {
    console.error("[mcp-http]", e);
    if (!res.headersSent) refuse(res, 500, "Internal server error");
  }
}
