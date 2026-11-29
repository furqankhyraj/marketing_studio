#!/usr/bin/env node
// Social MCP Studio — MCP stdio server.
// stdout is reserved for the MCP protocol: all logging goes to stderr.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { API_BASE, log } from "./api.ts";
import { buildServer } from "./server.ts";

// Safety net: anything that accidentally calls console.log must not corrupt the protocol stream.
console.log = (...args: unknown[]) => console.error(...args);
console.info = (...args: unknown[]) => console.error(...args);

const server = await buildServer();

process.on("unhandledRejection", (e) => log("unhandledRejection", e));
process.on("uncaughtException", (e) => log("uncaughtException", e));

const transport = new StdioServerTransport();
await server.connect(transport);
log(`ready (API: ${API_BASE})`);
