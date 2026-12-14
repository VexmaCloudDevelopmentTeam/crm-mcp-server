import * as z from "zod/v4";
import { apiRequest, seg } from "../api.js";
import { CREATE, DELETE, READ, confirmDelete, dateRange, detailResult, listResult, paging, requireDateRange, responseFormat, uuid, writeResult } from "./common.js";
export function registerTicketTools(server) {
    server.registerTool("crm_list_support_tickets", {
        title: "List Support Tickets (Complaints)",
        description: `List after-sales support tickets / complaints raised against orders.
type: 'all' or a ticket status value (e.g. 'Active' - the status given to every newly raised ticket).
search matches order ID, complaint ID, UUIDs, company, client, dates, salesperson, technology.`,
        inputSchema: z.strictObject({
            type: z.string().min(1).default("all").describe("'all' or a complain_status such as 'Active'"),
            search: z.string().optional(), ...dateRange, ...paging, response_format: responseFormat
        }),
        annotations: READ
    }, async (a, ctx) => {
        requireDateRange(a.start_date, a.end_date);
        const env = await apiRequest({
            path: `orders/tickets/${seg(a.type)}`,
            query: { search: a.search, startDate: a.start_date, endDate: a.end_date, page: a.page, per_page: a.per_page },
            signal: ctx.mcpReq.signal
        });
        return listResult({
            title: "Support tickets", env, format: a.response_format,
            fields: ["complain_id", "uuid", "order_id", "order_uuid", "complain_status", "complain_type", "client_name", "company", "sales_emp_name", "remark", "complain_date", "created_at"],
            label: r => String(r.complain_id ?? r.uuid), emptyHint: "Try type='all' or widen the dates."
        });
    });
    server.registerTool("crm_get_support_ticket", {
        title: "Get Support Ticket",
        description: "Get one support ticket by UUID together with the parts of its order. Errors if the order has no parts.",
        inputSchema: z.strictObject({ ticket_uuid: uuid("Support ticket"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `orders/ticket/${seg(a.ticket_uuid)}`, signal: ctx.mcpReq.signal });
        return detailResult({ title: "Support ticket", env, format: a.response_format });
    });
    server.registerTool("crm_list_order_support_tickets", {
        title: "List Tickets of an Order",
        description: "List all support tickets raised for one order. Errors with 'Order Related Complains Not Found' when there are none.",
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `orders/order/tickets/${seg(a.order_uuid)}`, signal: ctx.mcpReq.signal });
        return listResult({
            title: "Order support tickets", env, format: a.response_format,
            fields: ["complain_id", "uuid", "complain_status", "complain_type", "remark", "created_at"],
            label: r => String(r.complain_id ?? r.uuid), emptyHint: ""
        });
    });
    server.registerTool("crm_list_order_reworks", {
        title: "List Order Rework History",
        description: "Rework history of an order (each time it was sent back with a rework reason). Errors if there is none.",
        inputSchema: z.strictObject({ order_uuid: uuid("Order"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `orders/order/reworks/${seg(a.order_uuid)}`, signal: ctx.mcpReq.signal });
        return listResult({
            title: "Order reworks", env, format: a.response_format,
            fields: ["rework_reason", "order_status_uuid", "order_status", "created_at"],
            label: r => String(r.rework_reason ?? "rework"), emptyHint: ""
        });
    });
    server.registerTool("crm_raise_support_ticket", {
        title: "Raise Support Ticket",
        description: `Raise a support ticket (complaint) against an order. The new ticket gets status 'Active' and a generated complain_id.
Required by the CRM: remark (reason), the order's salesperson_bde (UUID of the salesperson who handled the order) and at least one affected order part (existing part UUID + the fields to update, e.g. returned quantity).
Use crm_get_order / crm_get_order_parts to look the values up. File attachments are not supported by this tool.`,
        inputSchema: z.strictObject({
            order_uuid: uuid("Order"),
            remark: z.string().min(1).describe("Reason / description of the complaint"),
            salesperson_bde: uuid("Salesperson who handled the order"),
            ticket_fields: z.record(z.string(), z.unknown()).optional()
                .describe("Other ticket columns, e.g. {complain_type, non_conformation, reported_date, exp_resolution_date, delivered_qty, returned_qty, cost_impact}"),
            order_parts: z.array(z.looseObject({ uuid: z.string().describe("Existing order part UUID") })).min(1)
                .describe("Affected parts: each with its 'uuid' plus any part fields to update")
        }),
        annotations: CREATE
    }, async (a, ctx) => {
        const { order_parts, ticket_fields, ...core } = a;
        const env = await apiRequest({
            method: "POST", path: `orders/order/tickets/${seg(a.order_uuid)}`, signal: ctx.mcpReq.signal,
            form: { ...ticket_fields, ...core, order_parts }
        });
        return writeResult(env, "Support ticket raised.");
    });
    server.registerTool("crm_delete_support_ticket", {
        title: "Delete Support Ticket",
        description: "PERMANENTLY delete a support ticket. Only call when the user explicitly asked for deletion.",
        inputSchema: z.strictObject({ ticket_uuid: uuid("Support ticket"), confirm: confirmDelete }),
        annotations: DELETE
    }, async (a, ctx) => {
        const env = await apiRequest({ method: "DELETE", path: `orders/tickets/${seg(a.ticket_uuid)}`, signal: ctx.mcpReq.signal });
        return writeResult(env, "Support ticket deleted.");
    });
}
//# sourceMappingURL=tickets.js.map