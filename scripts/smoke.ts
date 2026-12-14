/**
 * Self-check: starts the built server over stdio, lists tools, checks input validation and
 * (if the CRM is reachable) calls two read-only tools. Exits non-zero on failure.
 * Run: npm run build && CRM_API_BASE_URL=... CRM_API_TOKEN=... npm run smoke
 */
import { strict as assert } from "node:assert";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const client = new Client({ name: "smoke-test", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({
    command: "node",
    args: ["dist/index.js"],
    env: {
      ...getDefaultEnvironment(),
      CRM_API_BASE_URL: process.env.CRM_API_BASE_URL ?? "http://127.0.0.1:9/api",
      CRM_API_TOKEN: process.env.CRM_API_TOKEN ?? "smoke-token",
      CRM_TENANT_DB: process.env.CRM_TENANT_DB ?? ""
    }
  })
);

const { tools } = await client.listTools();
const names = tools.map(t => t.name);
console.error(`${names.length} tools registered`);
for (const expected of ["crm_list_inquiries", "crm_list_orders", "crm_list_quotes", "crm_update_order_status", "crm_delete_order"]) {
  assert.ok(names.includes(expected), `missing tool ${expected}`);
}
assert.ok(names.every(n => n.startsWith("crm_")), "every tool must carry the crm_ prefix");
for (const tool of tools) {
  assert.ok(tool.description && tool.description.length > 20, `${tool.name} needs a real description`);
  assert.ok(tool.annotations, `${tool.name} needs annotations`);
}

// Invalid input must come back as a tool error the model can read
const badDates = await client.callTool({ name: "crm_list_orders", arguments: { start_date: "2026-01-01" } });
assert.equal(badDates.isError, true, "start_date without end_date should be rejected");

const badType = await client.callTool({ name: "crm_list_orders", arguments: { type: "nonsense" } });
assert.equal(badType.isError, true, "unknown type enum should be rejected");

// Destructive tools must refuse without explicit confirmation
const noConfirm = await client.callTool({ name: "crm_delete_order", arguments: { order_uuid: "00000000-0000-0000-0000-000000000000" } });
assert.equal(noConfirm.isError, true, "delete without confirm=true should be rejected");

if (process.env.CRM_API_TOKEN) {
  const statuses = await client.callTool({ name: "crm_list_order_statuses", arguments: { response_format: "json" } });
  assert.ok(!statuses.isError, `list_order_statuses failed: ${JSON.stringify(statuses.content)}`);
  const orders = await client.callTool({ name: "crm_list_orders", arguments: { per_page: 3, response_format: "json" } });
  assert.ok(!orders.isError, `list_orders failed: ${JSON.stringify(orders.content)}`);
}

await client.close();
console.error("Smoke test passed");
