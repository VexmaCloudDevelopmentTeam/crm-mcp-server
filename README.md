# crm-mcp-server

MCP server that lets an AI assistant **read and write** your Laravel CRM/ERP/MES data (inquiries, quotations, orders, payments, support tickets, customers) through your existing REST API. It reuses the API's own validation and side effects (status history, shipped dates, reasons), so nothing bypasses your business rules.

TypeScript, MCP SDK v2 (`@modelcontextprotocol/server`), Zod 4. stdio by default, Streamable HTTP optional.

## Setup

```bash
npm install
cp .env.example .env      # then export the variables (or put them in your MCP client config)
npm run build
npm run smoke             # self-check: tools, validation, and 2 live read calls if a token is set
```

| Variable | Required | Meaning |
|---|---|---|
| `CRM_API_BASE_URL` | yes | e.g. `https://crm.example.com/api` (include `/api` if your routes live under it) |
| `CRM_API_TOKEN` | yes | Sanctum personal access token |
| `CRM_TENANT_DB` | no | Sent as `X-Tenant-DB` (multi-tenant) |
| `TRANSPORT` | no | `http` to serve `127.0.0.1:$PORT/mcp`; default stdio |
| `MCP_HTTP_TOKEN` | no | Shared secret required as `Authorization: Bearer ...` in HTTP mode |

**Claude Desktop / any stdio client**

```json
{
  "mcpServers": {
    "crm": {
      "command": "node",
      "args": ["/absolute/path/crm-mcp-server/dist/index.js"],
      "env": {
        "CRM_API_BASE_URL": "https://crm.example.com/api",
        "CRM_API_TOKEN": "1|xxxx",
        "CRM_TENANT_DB": "your_tenant_db"
      }
    }
  }
}
```

**Claude Code:** `claude mcp add crm --env CRM_API_BASE_URL=... --env CRM_API_TOKEN=... -- node /absolute/path/dist/index.js`

## Security model

* The server acts as **one CRM user** (the token owner). Create a **dedicated, least-privilege user** for it; the CRM's own role checks (e.g. `Client` users only see their own inquiries/orders) keep applying.
* Every delete tool needs `confirm: true`; MCP clients also receive `destructiveHint` annotations and should ask the human.
* `crm_send_quote` and `crm_update_order_status` (with `notify_emails`) send **real emails** to external people.
* Never expose HTTP mode beyond localhost without TLS + a real auth layer in front.

## Tools (44)

| Area | Read | Write |
|---|---|---|
| Inquiries | `crm_list_inquiries`, `crm_get_inquiry`, `crm_get_inquiry_parts`, `crm_get_inquiry_history`, `crm_list_inquiries_awaiting_production_cost`, `crm_check_discount_code` | `crm_create_inquiry`, `crm_update_inquiry`, `crm_update_inquiry_status`, `crm_update_inquiry_rating`, `crm_approve_inquiry`, `crm_set_inquiry_part_production_cost`, `crm_delete_inquiry` |
| Quotations | `crm_list_quotes`, `crm_get_quote`, `crm_get_quote_parts` | `crm_update_quote`, `crm_send_quote`, `crm_delete_quote` |
| Orders | `crm_list_orders`, `crm_get_order`, `crm_search_orders`, `crm_list_running_order_ids`, `crm_list_order_statuses`, `crm_get_order_parts`, `crm_get_order_history`, `crm_list_order_invoices`, `crm_get_order_files`, `crm_list_outsourced_orders` | `crm_create_order`, `crm_update_order`, `crm_update_order_status`, `crm_update_payment_status`, `crm_toggle_order_part_visibility`, `crm_delete_order_part`, `crm_delete_order` |
| Support | `crm_list_support_tickets`, `crm_get_support_ticket`, `crm_list_order_support_tickets`, `crm_list_order_reworks` | `crm_raise_support_ticket`, `crm_delete_support_ticket` |
| Customers | - | `crm_create_customer`, `crm_update_customer` |

All list tools: `page` / `per_page` (max 100), `response_format` = `markdown` (default) or `json` (+ `structuredContent`), output capped at 25,000 characters by returning fewer items.

### Design decisions

* **Partial-update tools use the dedicated endpoints** (status, payment, rating, production cost). The `crm_update_inquiry/quote/order` endpoints replace the whole form and re-validate everything, so those tools are explicitly *full payload*: read first (`crm_get_*`), then send everything back. A one-field "patch" would fail your validation or silently drop parts.
* Writes are sent as **multipart/form-data with JSON-encoded string fields** (`inquiry_parts`, `order_parts`, `inco_terms`, ...), exactly like the Vue app, because the controllers call `json_decode($request->input(...))`.
* `success:false` bodies that arrive with **HTTP 200** are turned into tool errors; the ` file: ... code line: N` suffix your controllers append to 500 messages is stripped before it reaches the model.
* Every write that needs it automatically sends the keys the PHP reads unconditionally (`id_syntax`, `notify_confirmation`, `receiver_mails`, ...); see findings below.

## Assumptions to verify (sources I did not have)

1. `PartService`, the Eloquent models, the `*Resource` classes, `MailService` and `UserController` were not provided. List-tool field selections come from the controller/service queries; if a resource renames a field the tool falls back to showing the whole record.
2. Part payloads are passed through as the web app sends them (`part_name, technology_uuid, inventory_uuid, qty, unit_category, cost_per_part, cost_per_uom`, ...). Add your extra mandatory part columns to the schemas in `src/tools/*.ts` if any.
3. Customer tools follow `ValidationService::customer()` and the two routes only.
4. Order-status UUIDs for Cancel/Hold/Close/Shipped are copied from your code into `src/constants.ts`. If different tenants seed different UUIDs, make them configurable.
5. Not covered (binary/streamed or very form-specific): file uploads, CSV/PDF exports, invoice creation, `updateSupportTicket`, employee creation, MO/WO/QC/inventory modules (their controllers were not part of the input).

## Findings in the PHP code (worth fixing independently of the MCP)

* `InquiryController::updateQuote`: `...->value('inquiry_id')||'INQ-not-found'` uses `||`, which yields `true`, not the ID or fallback. Use `??`.
* `OrderController::UpdateOrder` reads `$notifyData['notify_confirmation']` without `isset`; a request that omits it raises an undefined-key error (the MCP always sends it).
* `addInquiry` / `addOrder` / `addQuote` read `$data['id_syntax']` unconditionally (same pattern).
* `InquiryController::approveInquiry` changes data via **GET**, so link prefetchers or cross-site requests can trigger it. Use POST/PUT.
* Controller catch blocks return `getFile()` and `getLine()` to API clients (information disclosure). Log them instead.
* `ValidationService::raiseSupportTicket`: the `$updateForm` rules are overwritten by the unconditional `$rules = [...]` that follows, so they never apply; `updateSupportTicket` also calls it with `false`.
* `InquiryService::getInquiryQuery`: inside `when($filter, ...)`, the `else` branch after `if ($filter)` is unreachable (so `column=value` filters never work for inquiries, though they do for orders).
