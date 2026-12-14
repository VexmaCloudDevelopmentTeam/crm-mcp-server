#!/usr/bin/env node
/**
 * MCP server for the Laravel CRM/ERP/MES API.
 * Serves stdio by default (TRANSPORT unset), Streamable HTTP when TRANSPORT=http.
 */
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { NextFunction, Request, Response } from "express";
import { CONFIG } from "./constants.js";
import { registerCustomerTools } from "./tools/customers.js";
import { registerInquiryTools } from "./tools/inquiries.js";
import { registerOrderTools } from "./tools/orders.js";
import { registerQuoteTools } from "./tools/quotes.js";
import { registerTicketTools } from "./tools/tickets.js";

if (!CONFIG.baseUrl || !CONFIG.token) {
  console.error("CRM_API_BASE_URL and CRM_API_TOKEN environment variables are required (see .env.example).");
  process.exit(1);
}

/** A fresh McpServer per connection (stdio) or per HTTP request; shared state lives at module scope. */
function createServer(): McpServer {
  const server = new McpServer({ name: "crm-mcp-server", version: "1.0.0" });
  registerInquiryTools(server);
  registerQuoteTools(server);
  registerOrderTools(server);
  registerTicketTools(server);
  registerCustomerTools(server);
  return server;
}

if (process.env.TRANSPORT === "http") {
  const handler = createMcpHandler(createServer);
  const app = createMcpExpressApp(); // JSON body parsing + Host/Origin checks (DNS-rebinding protection)
  const nodeHandler = toNodeHandler(handler);

  // This server acts with ONE CRM identity, so never expose it unauthenticated beyond localhost.
  const secret = process.env.MCP_HTTP_TOKEN;
  const guard = (req: Request, res: Response, next: NextFunction): void => {
    if (secret && req.headers.authorization !== `Bearer ${secret}`) {
      res.status(401).json({ error: "Missing or invalid bearer token" });
      return;
    }
    next();
  };

  app.all("/mcp", guard, (req, res) => void nodeHandler(req, res, req.body));

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, "127.0.0.1", () => {
    console.error(`crm-mcp-server listening on http://127.0.0.1:${port}/mcp`);
  });
} else {
  serveStdio(createServer);
  console.error("crm-mcp-server running on stdio"); // stderr only: stdout carries the protocol
}
