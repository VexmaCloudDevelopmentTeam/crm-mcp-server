import * as z from "zod/v4";
import { apiRequest, seg } from "../api.js";
import { ORDER_STATUS, PAYMENT_STATUSES } from "../constants.js";
import { CREATE, DELETE, READ, UPDATE, confirmDelete, dateRange, detailResult, listResult, paging, requireDateRange, responseFormat, sortOrder, uuid, writeResult } from "./common.js";
const OrderList = [
    "order_id", "uuid", "client_company", "client_name", "order_status_uuid", "payment_status", "value",
    "partial_payment_value", "expected_delivery_date", "days_left_sales", "days_left_production",
    "technology_name", "material_name", "salesperson_bde", "created_at"
];
const IncoTerms = z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional();
const OrderPart = z.looseObject({
    is_new: z.boolean().default(true).describe("true = add this part; false = update an existing part (then 'uuid' is required)"),
    uuid: z.string().optional().describe("Existing part UUID (required when is_new is false)"),
    part_name: z.string().min(1),
    technology_uuid: z.string(),
    inventory_uuid: z.string().optional().describe("Material UUID. REQUIRED when the technology has materials."),
    qty: z.number().int().min(1),
    unit_category: z.string().describe("Unit of measure, e.g. 'Nos'"),
    cost_per_part: z.number()
}).describe("Order part. Extra part columns are passed through unchanged.");
/** For updates, is_new must be explicit: an omitted flag would re-add an existing part as a new one. */
const OrderPartForUpdate = OrderPart.extend({ is_new: z.boolean().describe("true = add a new part; false = update the existing part (then 'uuid' is required)") });
/** Fields ValidationService::order() requires on both create and update. */
const orderCore = {
    user_uuid: uuid("Customer (client user)"),
    technology_uuid: uuid("Technology"),
    industry_type: z.string().min(1),
    order_status_uuid: uuid("Order status"),
    confirmation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}/).describe("Order confirmation date, YYYY-MM-DD"),
    value: z.number().min(0).describe("Order value"),
    quantity_of_parts: z.number().int().min(1),
    payment_status: z.enum(PAYMENT_STATUSES),
    salesperson_bde: uuid("Salesperson / BDE user"),
    expected_delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional().describe("YYYY-MM-DD. Changing it on update increments the CRM's delivery-date-change counter."),
    extra_fields: z.record(z.string(), z.unknown()).optional().describe("Any other order columns, e.g. {tax, discount, packing, inquiry_date, id_syntax}"),
    inco_terms: IncoTerms,
    order_check_list: z.unknown().optional(),
    check_list_properties: z.unknown().optional()
};
function assertPartUuids(parts) {
    const missing = parts.filter(p => !p.is_new && !p.uuid);
    if (missing.length)
        throw new Error(`Parts with is_new=false need their 'uuid' (missing on: ${missing.map(p => p.part_name).join(", ")}). Get them from crm_get_order_parts.`);
}
export function registerOrderTools(server) {
    server.registerTool("crm_list_orders", {
        title: "List Orders",
        description: `List customer orders with filters, sorting and pagination. The result carries total_value (sum over ALL matches; for filter 'partial_received' it is the sum of partial payments) and, for 'running', total_cc.

type + filter:
  - running (excludes hold/cancel/close): 'new' (today) | 'overdue' | 'deliverySoon' (next 3 days) | 'deliveryChange'
  - close: 'early' | 'ontime' | 'delayed' (shipped vs expected delivery)
  - all: 'hold' | 'rework' | 'cancelled' | 'shipped'
  - payment_overview: 'pending' | 'partial_received' | 'received'
order_status takes comma-separated status UUIDs (see crm_list_order_statuses). Client-role API users only see their own orders.

Examples: "overdue orders for BDE X" -> type='running', filter='overdue', bde_uuid=X; "unpaid orders" -> type='payment_overview', filter='pending'.`,
        inputSchema: z.strictObject({
            type: z.enum(["running", "close", "all", "payment_overview"]).default("running"),
            filter: z.string().optional().describe("Quick filter, see description"),
            search: z.string().optional().describe("Matches order ID (suffix), UUID, company, client, email, value, dates, salesperson, technology, material"),
            ...dateRange,
            technology: z.string().optional(), material: z.string().optional(),
            order_status: z.string().optional().describe("Comma-separated order-status UUIDs"),
            payment_status: z.enum(PAYMENT_STATUSES).optional(),
            bde_uuid: z.string().optional().describe("Salesperson/BDE user UUID"),
            sort_col: z.enum(["created_at", "value", "expected_delivery_date", "confirmation_date", "order_id", "days_left_sales", "days_left_production"]).optional(),
            sort_order: sortOrder, ...paging, response_format: responseFormat
        }),
        annotations: READ
    }, async (a, ctx) => {
        requireDateRange(a.start_date, a.end_date);
        const env = await apiRequest({
            path: `orders/get/${seg(a.type)}`,
            query: {
                filter: a.filter, search: a.search, startDate: a.start_date, endDate: a.end_date, technology: a.technology,
                material: a.material, order_status: a.order_status, payment_status: a.payment_status, bde: a.bde_uuid,
                "sort-col": a.sort_col, "sort-order": a.sort_order, page: a.page, per_page: a.per_page
            },
            signal: ctx.mcpReq.signal
        });
        return listResult({
            title: "Orders", env, fields: OrderList, format: a.response_format,
            label: r => String(r.order_id ?? r.uuid), emptyHint: "Try another type, drop the filter, or widen the dates."
        });
    });
    server.registerTool("crm_get_order", {
        title: "Get Order",
        description: "Get one order by UUID. Use crm_list_orders or crm_search_orders to find the UUID; crm_get_order_parts for its parts, crm_get_order_history for the status timeline.",
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `orders/order/order_id/${seg(a.order_uuid)}/`, signal: ctx.mcpReq.signal });
        return detailResult({ title: "Order", env, format: a.response_format });
    });
    server.registerTool("crm_search_orders", {
        title: "Search Orders (quick lookup)",
        description: "Fast lightweight lookup of orders by order ID (suffix) or company name; returns uuid, order_id, client and company only. Use this to resolve a human order ID to a UUID. For filtering/analysis use crm_list_orders.",
        inputSchema: z.strictObject({
            search: z.string().min(1).describe("Order ID suffix (e.g. '0042') or company name"),
            limit: z.number().int().min(1).max(50).default(10), response_format: responseFormat
        }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: "orders/search", query: { search: a.search, limit: a.limit }, signal: ctx.mcpReq.signal });
        return listResult({
            title: "Orders", env, format: a.response_format, fields: ["order_id", "uuid", "client_name", "company", "user_uuid"],
            label: r => String(r.order_id ?? r.uuid), emptyHint: "Try a shorter search."
        });
    });
    server.registerTool("crm_list_running_order_ids", {
        title: "List Running Order IDs",
        description: "Compact list of ALL running orders (not hold/cancel/close): uuid, order_id, client, company. Can be long; prefer crm_list_orders with filters/pagination for large tenants.",
        inputSchema: z.strictObject({ response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: "orders/running-order-ids", signal: ctx.mcpReq.signal });
        return listResult({
            title: "Running orders", env, format: a.response_format, fields: ["order_id", "uuid", "client_name", "company", "user_uuid"],
            label: r => String(r.order_id ?? r.uuid), emptyHint: ""
        });
    });
    server.registerTool("crm_list_order_statuses", {
        title: "List Order Statuses",
        description: "List all configured order statuses with their UUIDs (needed by crm_update_order_status, crm_create_order and the order_status filter). Well-known: Cancel, Hold, Close, Shipped, Ready To Ship.",
        inputSchema: z.strictObject({ response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: "orders/status", signal: ctx.mcpReq.signal });
        return listResult({
            title: "Order statuses", env, format: a.response_format,
            fields: ["uuid", "name", "color", "created_at"], label: r => String(r.name ?? r.uuid), emptyHint: ""
        });
    });
    server.registerTool("crm_get_order_parts", {
        title: "Get Order Parts",
        description: "List the parts of an order (quantities, costs, technology, material, visibility).",
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `orders/parts/order_id/${seg(a.order_uuid)}/`, signal: ctx.mcpReq.signal });
        return listResult({
            title: "Order parts", env, format: a.response_format,
            fields: ["uuid", "part_name", "technology_name", "material_name", "qty", "unit_category", "cost_per_part", "total_price", "visibility"],
            label: r => String(r.part_name ?? r.uuid), emptyHint: "This order has no parts."
        });
    });
    server.registerTool("crm_get_order_history", {
        title: "Get Order Status History",
        description: "Status-change timeline of an order.",
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `orders/history/${seg(a.order_uuid)}/`, signal: ctx.mcpReq.signal });
        return listResult({
            title: "Order history", env, format: a.response_format,
            fields: ["order_status", "order_status_name", "status", "updated_by", "updated_by_name", "created_at"],
            label: r => String(r.order_status_name ?? r.status ?? "status"), emptyHint: ""
        });
    });
    server.registerTool("crm_list_order_invoices", {
        title: "List Order Invoices",
        description: "List invoices generated for an order.",
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `orders/order/invoice/${seg(a.order_uuid)}`, signal: ctx.mcpReq.signal });
        return listResult({
            title: "Order invoices", env, format: a.response_format,
            fields: ["invoice_id", "uuid", "value", "client_name", "company", "shipping_type", "created_at"],
            label: r => String(r.invoice_id ?? r.uuid), emptyHint: "No invoices for this order."
        });
    });
    server.registerTool("crm_get_order_files", {
        title: "Get Order Files",
        description: "List file records (name, category, size, link) attached to an order. type: 'all' | 'order-form' (order files + visible parts) | 'logistics-form' | 'complain-form' | 'parts' | or a raw category such as 'technical_files' or 'photos'. Returns metadata only; file contents are not downloaded.",
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), type: z.string().min(1).default("all"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `orders/files/${seg(a.order_uuid)}/${seg(a.type)}`, signal: ctx.mcpReq.signal });
        return detailResult({ title: "Order files", env, format: a.response_format });
    });
    server.registerTool("crm_list_outsourced_orders", {
        title: "List Outsourced Orders (Purchase Orders)",
        description: "List purchase orders raised to vendors for outsourced work, with total_order_value. filter = purchase-order status (po_status).",
        inputSchema: z.strictObject({
            filter: z.string().optional().describe("po_status value"), search: z.string().optional().describe("Vendor name (prefix), PO number, UUIDs"),
            ...dateRange, ...paging, response_format: responseFormat
        }),
        annotations: READ
    }, async (a, ctx) => {
        requireDateRange(a.start_date, a.end_date);
        const env = await apiRequest({
            path: "orders/outsourcing/",
            query: { filter: a.filter, search: a.search, startDate: a.start_date, endDate: a.end_date, page: a.page, per_page: a.per_page },
            signal: ctx.mcpReq.signal
        });
        return listResult({
            title: "Outsourced orders", env, format: a.response_format,
            fields: ["purchaseorder_id", "uuid", "po_status", "total_po_cost", "total_qty", "vendor_name", "order_id", "order_uuid", "company", "expected_delivery_date"],
            label: r => String(r.purchaseorder_id ?? r.uuid), emptyHint: "No purchase orders match."
        });
    });
    server.registerTool("crm_create_order", {
        title: "Create Order",
        description: `Create a customer order with its parts. Pass inquiry_uuid to convert an inquiry: the CRM then marks the inquiry 'won' and links the inquiry and quotation to the order.
Requires at least one part. The CRM returns only the new order ID in its message - call crm_search_orders with it to get the UUID. No customer notifications are sent by this tool.
Resolve UUIDs (customer, technology, status, salesperson) from existing records first; never invent them. File uploads are not supported by this tool.`,
        inputSchema: z.strictObject({
            ...orderCore,
            inquiry_uuid: z.string().optional().describe("Inquiry being converted into this order (sets from='inquiry_to_order')"),
            order_parts: z.array(OrderPart).min(1)
        }),
        annotations: CREATE
    }, async (a, ctx) => {
        const { order_parts, inquiry_uuid, extra_fields, ...core } = a;
        assertPartUuids(order_parts);
        const env = await apiRequest({
            method: "POST", path: "orders/order/add/", signal: ctx.mcpReq.signal,
            form: {
                id_syntax: "", ...extra_fields, ...core,
                order_parts,
                ...(inquiry_uuid ? { from: "inquiry_to_order", inquiry_uuid } : {}),
                // the PHP code reads these keys unconditionally; "false" = send no mail/WhatsApp
                notify_confirmation: false, whatsapp_client_notify_confirmation: false, receiver_mails: [], receiver_whatsapp_numbers: []
            }
        });
        return writeResult(env, "Order created.");
    });
    server.registerTool("crm_update_order", {
        title: "Update Order (full payload)",
        description: `Update an order and its parts. NOT a partial patch: the CRM re-validates the whole form. Call crm_get_order + crm_get_order_parts first, change what is needed, then send ALL required fields and every part to keep (is_new=false + 'uuid' for existing parts). At least one part is required. No notifications are sent.
For status or payment changes use crm_update_order_status / crm_update_payment_status - they apply the CRM's side effects (shipped dates, history, reasons).`,
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), ...orderCore, order_parts: z.array(OrderPartForUpdate).min(1) }),
        annotations: UPDATE
    }, async (a, ctx) => {
        const { order_uuid, order_parts, extra_fields, ...core } = a;
        assertPartUuids(order_parts);
        const env = await apiRequest({
            method: "POST", path: `orders/order/update/${seg(order_uuid)}`, signal: ctx.mcpReq.signal,
            form: {
                ...extra_fields, ...core, order_parts,
                notify_confirmation: false, whatsapp_client_notify_confirmation: false, receiver_mails: [], receiver_whatsapp_numbers: []
            }
        });
        return writeResult(env, "Order updated.");
    });
    server.registerTool("crm_update_order_status", {
        title: "Update Order Status",
        description: `Move an order to another status (get status UUIDs from crm_list_order_statuses). The CRM then sets side-effect fields: Shipped/Ready To Ship/Close stamp dates, and writes order history.
Cancel REQUIRES cancel_reason, Hold REQUIRES hold_reason, Close REQUIRES closing_confirmation. Moving out of Cancel/Hold clears the old reason.
notify_emails (optional): if given, the CRM EMAILS an order update to those addresses - external side effect, only use when the user asked for it.`,
        inputSchema: z.strictObject({
            order_uuid: uuid("Order"),
            order_status_uuid: uuid("Target order status"),
            cancel_reason: z.string().optional(), hold_reason: z.string().optional(),
            closing_confirmation: z.boolean().optional().describe("Required (true) when closing an order"),
            notify_emails: z.array(z.email()).max(10).optional().describe("Send an order-update email to these addresses")
        }),
        annotations: UPDATE
    }, async (a, ctx) => {
        if (a.order_status_uuid === ORDER_STATUS.CANCEL && !a.cancel_reason?.trim())
            throw new Error("cancel_reason is required to cancel an order. Ask the user for it.");
        if (a.order_status_uuid === ORDER_STATUS.HOLD && !a.hold_reason?.trim())
            throw new Error("hold_reason is required to put an order on hold. Ask the user for it.");
        if (a.order_status_uuid === ORDER_STATUS.CLOSE && a.closing_confirmation === undefined)
            throw new Error("closing_confirmation is required to close an order (pass true once the user confirmed).");
        const notify = Boolean(a.notify_emails?.length);
        const env = await apiRequest({
            method: "PUT", path: `orders/status/${seg(a.order_uuid)}`, signal: ctx.mcpReq.signal,
            query: { confirmation: notify ? "true" : undefined },
            json: {
                order_status_uuid: a.order_status_uuid, cancel_reason: a.cancel_reason, hold_reason: a.hold_reason,
                closing_confirmation: a.closing_confirmation, ...(notify ? { receiver_mails: a.notify_emails } : {})
            }
        });
        return writeResult({ ...env, data: undefined }, "Order status updated.");
    });
    server.registerTool("crm_update_payment_status", {
        title: "Update Order Payment Status",
        description: "Set an order's payment status. 'Partial Payment Received' REQUIRES partial_payment_value (amount received so far). 'Payment Received' sets the received amount to the full order value; 'Payment Pending' resets it to 0.",
        inputSchema: z.strictObject({
            order_uuid: uuid("Order"), payment_status: z.enum(PAYMENT_STATUSES),
            partial_payment_value: z.number().min(0).optional().describe("Amount received so far; required for 'Partial Payment Received'")
        }),
        annotations: UPDATE
    }, async (a, ctx) => {
        if (a.payment_status === "Partial Payment Received" && a.partial_payment_value === undefined) {
            throw new Error("partial_payment_value is required when payment_status is 'Partial Payment Received'.");
        }
        const env = await apiRequest({
            method: "PUT", path: `orders/payment/status/${seg(a.order_uuid)}`, signal: ctx.mcpReq.signal,
            json: { payment_status: a.payment_status, ...(a.partial_payment_value !== undefined ? { partial_payment_value: a.partial_payment_value } : {}) }
        });
        return writeResult({ ...env, data: undefined }, "Payment status updated.");
    });
    server.registerTool("crm_toggle_order_part_visibility", {
        title: "Toggle Order Part Visibility",
        description: "Hide a visible order part, or show a hidden one (flips the current state). Hidden parts are excluded from customer-facing order-form files.",
        inputSchema: z.strictObject({ part_uuid: uuid("Order part") }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
    }, async (a, ctx) => {
        const env = await apiRequest({ method: "PUT", path: `orders/parts/hide/${seg(a.part_uuid)}`, signal: ctx.mcpReq.signal });
        return writeResult({ ...env, data: undefined }, "Part visibility toggled.");
    });
    server.registerTool("crm_delete_order_part", {
        title: "Delete Order Part",
        description: "Delete one part from an order. Without permanent=true the CRM only unlinks the part from the order when it is still referenced elsewhere; permanent=true removes it for good if no link remains. Only call when the user explicitly asked.",
        inputSchema: z.strictObject({
            part_uuid: uuid("Order part"), permanent: z.boolean().default(false).describe("Maps to the CRM's confirm=true flag"), confirm: confirmDelete
        }),
        annotations: DELETE
    }, async (a, ctx) => {
        const env = await apiRequest({
            method: "DELETE", path: `orders/parts/${seg(a.part_uuid)}`, query: { confirm: a.permanent ? "true" : undefined }, signal: ctx.mcpReq.signal
        });
        return writeResult(env, "Order part deleted.");
    });
    server.registerTool("crm_delete_order", {
        title: "Delete Order",
        description: "PERMANENTLY delete an order, its parts and history. The CRM refuses if manufacturing orders, logistics, invoices or purchases are linked and tells which. Prefer crm_update_order_status (Cancel) for normal cancellations. Only call when the user explicitly asked for deletion.",
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), confirm: confirmDelete }),
        annotations: DELETE
    }, async (a, ctx) => {
        const env = await apiRequest({ method: "DELETE", path: `orders/order/delete/${seg(a.order_uuid)}`, signal: ctx.mcpReq.signal });
        return writeResult(env, "Order deleted.");
    });
}
//# sourceMappingURL=orders.js.map