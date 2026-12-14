import * as z from "zod/v4";
import { apiRequest, seg } from "../api.js";
import { CREATE, DELETE, READ, UPDATE, confirmDelete, dateRange, detailResult, listResult, paging, requireDateRange, responseFormat, sortOrder, uuid, writeResult } from "./common.js";
const LIST_FIELDS = [
    "inquiry_id", "uuid", "status", "company", "client_name", "technology_name", "material_name",
    "value", "exp_close_date", "days_left_to_close", "salesperson_bde", "quotation_uuid", "order_uuid", "created_at"
];
const PartSchema = z.looseObject({
    part_name: z.string().min(1).describe("Part name"),
    technology_uuid: z.string().describe("Technology UUID"),
    inventory_uuid: z.string().optional().describe("Material UUID. REQUIRED when the technology has materials; must belong to that technology."),
    qty: z.number().int().min(1).describe("Quantity (integer)"),
    unit_category: z.string().describe("Unit of measure, e.g. 'Nos', 'Kg'"),
    cost_per_part: z.number().describe("Cost per part"),
    cost_per_uom: z.number().describe("Cost per unit of measure")
}).describe("Inquiry part. Extra part columns are passed through unchanged.");
const IncoTerms = z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional()
    .describe("Incoterms / commercial terms object or array, exactly as the web app stores it");
/** Fields the CRM's ValidationService::inquiry() requires on both create and update. */
const inquiryCore = {
    client_name: z.string().min(1), company: z.string().min(1), email: z.string().min(3),
    mobile: z.string().min(5), address: z.string().min(1),
    client_type: z.string().min(1).describe("Client type as configured in the CRM (e.g. 'New', 'Existing')"),
    industry_type: z.string().min(1),
    status: z.string().min(1).describe("Inquiry status, e.g. 'production_cost_pending'. See crm_update_inquiry_status."),
    quantity_of_parts: z.number().int().min(1).describe("Total quantity of parts across the inquiry"),
    salesperson_bde: uuid("Salesperson / BDE user"),
    user_uuid: z.string().optional().describe("Customer (client user) UUID. Defaults to the API user if omitted."),
    value: z.number().optional().describe("Inquiry/quote value"),
    extra_fields: z.record(z.string(), z.unknown()).optional()
        .describe("Any other inquiry/quotation columns, e.g. {exp_close_date, tax, discount, packing, value_without_tax, id_syntax}")
};
export function registerInquiryTools(server) {
    server.registerTool("crm_list_inquiries", {
        title: "List Inquiries",
        description: `List sales inquiries (leads) with filters, sorting and pagination.

type: 'running' = open inquiries (not won/lost); 'all' = everything; 'shared' = shared-request inquiries.
filter: running -> 'new' (created today) | 'soon' (closing within 3 days) | 'overdue'; all -> 'active' or any status value (e.g. 'won', 'lost'); shared -> a status value.
search matches inquiry ID (suffix), exact UUID, company, client, email, mobile, value, material, technology and salesperson.
Client-role API users only see their own inquiries.

Examples:
  - "Which inquiries are overdue?" -> type='running', filter='overdue'
  - "Find the Acme inquiry" -> search='Acme'
Use crm_get_inquiry when you already have the UUID.`,
        inputSchema: z.strictObject({
            type: z.enum(["running", "all", "shared"]).default("running"),
            filter: z.string().optional().describe("Status/quick filter, see description"),
            search: z.string().optional().describe("Free-text search"),
            ...dateRange,
            technology: z.string().optional().describe("Technology name (partial match)"),
            material: z.string().optional().describe("Material name (partial match)"),
            bde_uuid: z.string().optional().describe("Only inquiries of this salesperson/BDE user UUID"),
            sort_col: z.enum(["created_at", "value", "days_left_to_close", "exp_close_date", "inquiry_id", "company", "status"]).optional(),
            sort_order: sortOrder,
            ...paging,
            response_format: responseFormat
        }),
        annotations: READ
    }, async (a, ctx) => {
        requireDateRange(a.start_date, a.end_date);
        const env = await apiRequest({
            path: `inquiries/inquiry/get/${seg(a.type)}`,
            query: {
                filter: a.filter, search: a.search, startDate: a.start_date, endDate: a.end_date,
                technology: a.technology, material: a.material, bde: a.bde_uuid,
                "sort-col": a.sort_col, "sort-order": a.sort_order, page: a.page, per_page: a.per_page
            },
            signal: ctx.mcpReq.signal
        });
        return listResult({
            title: "Inquiries", env, fields: LIST_FIELDS, format: a.response_format,
            label: r => String(r.inquiry_id ?? r.uuid),
            emptyHint: "Try a different type, drop the filter, or widen the dates."
        });
    });
    server.registerTool("crm_get_inquiry", {
        title: "Get Inquiry",
        description: "Get one inquiry by UUID, including its linked order_id, quotation_no, discount, packing, tax and inco_terms. Use crm_list_inquiries to find the UUID; use crm_get_inquiry_parts for its parts.",
        inputSchema: z.strictObject({ inquiry_uuid: uuid("Inquiry"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `inquiries/inquiry/inquiry_id/${seg(a.inquiry_uuid)}/`, signal: ctx.mcpReq.signal });
        return detailResult({ title: "Inquiry", env, format: a.response_format });
    });
    server.registerTool("crm_get_inquiry_parts", {
        title: "Get Inquiry Parts",
        description: "List the parts (line items) of an inquiry with quantities, costs, technology and material.",
        inputSchema: z.strictObject({ inquiry_uuid: uuid("Inquiry"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `inquiries/inquiry/parts/${seg(a.inquiry_uuid)}`, signal: ctx.mcpReq.signal });
        return listResult({
            title: "Inquiry parts", env, format: a.response_format,
            fields: ["uuid", "part_name", "technology_name", "material_name", "inventory_uuid", "technology_uuid", "qty", "unit_category", "cost_per_part", "cost_per_uom", "production_cost", "volume_cc", "total_price"],
            label: r => String(r.part_name ?? r.uuid), emptyHint: "This inquiry has no parts."
        });
    });
    server.registerTool("crm_get_inquiry_history", {
        title: "Get Inquiry Status History",
        description: "Status-change timeline of an inquiry (who changed it to what, and when). Errors if the inquiry has no history.",
        inputSchema: z.strictObject({ inquiry_uuid: uuid("Inquiry"), response_format: responseFormat }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `inquiries/history/${seg(a.inquiry_uuid)}/`, signal: ctx.mcpReq.signal });
        return listResult({
            title: "Inquiry history", env, format: a.response_format,
            fields: ["status", "updated_by_name", "created_at"],
            label: r => String(r.status), emptyHint: ""
        });
    });
    server.registerTool("crm_list_inquiries_awaiting_production_cost", {
        title: "List Inquiries Awaiting Production Cost",
        description: "List inquiries in status 'production_cost_pending' - the work queue of the production/estimation team. Then use crm_set_inquiry_part_production_cost per part.",
        inputSchema: z.strictObject({
            search: z.string().optional().describe("Matches salesperson, company, technology (prefix) or inquiry ID (suffix)"),
            ...dateRange, ...paging, response_format: responseFormat
        }),
        annotations: READ
    }, async (a, ctx) => {
        requireDateRange(a.start_date, a.end_date);
        const env = await apiRequest({
            path: "inquiries/inquiry/production/get/",
            query: { search: a.search, startDate: a.start_date, endDate: a.end_date, page: a.page, per_page: a.per_page },
            signal: ctx.mcpReq.signal
        });
        return listResult({
            title: "Inquiries awaiting production cost", env, format: a.response_format,
            fields: ["inquiry_id", "uuid", "status", "company", "technology_name", "sales_person_name", "created_at"],
            label: r => String(r.inquiry_id ?? r.uuid), emptyHint: "The production-cost queue is empty."
        });
    });
    server.registerTool("crm_check_discount_code", {
        title: "Check Discount Code",
        description: "Check whether a deal/coupon code is currently valid for a price and how much discount it gives (best applicable deal wins; respects each deal's minimum order value). Read-only: does not apply the discount.",
        inputSchema: z.strictObject({
            discount_code: z.string().min(1).describe("Coupon code"),
            price: z.number().positive().describe("Final price to apply the discount to")
        }),
        annotations: READ
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `inquiries/deals/check/discount_code/${seg(a.discount_code)}`, query: { p: a.price }, signal: ctx.mcpReq.signal });
        return writeResult({ ...env, data: { discount: env.discount, applied_deal: env.applied_deal } }, "Discount checked.");
    });
    server.registerTool("crm_create_inquiry", {
        title: "Create Inquiry (and its Quotation)",
        description: `Create a new inquiry. The CRM automatically creates the linked quotation in the same transaction.

Requires at least one part. The CRM returns only the new human-readable inquiry ID in its message - call crm_list_inquiries with search=<that ID> to get the UUID.
Look up salesperson/customer UUIDs from existing records first (e.g. an existing inquiry's salesperson_bde / user_uuid); never invent UUIDs.
File uploads (part images / related files) are not supported by this tool.`,
        inputSchema: z.strictObject({
            ...inquiryCore,
            inquiry_parts: z.array(PartSchema).min(1).describe("At least one part"),
            inco_terms: IncoTerms,
            order_check_list: z.unknown().optional().describe("Order checklist structure, if used"),
            check_list_properties: z.unknown().optional().describe("Checklist properties structure, if used")
        }),
        annotations: CREATE
    }, async (a, ctx) => {
        const { inquiry_parts, inco_terms, order_check_list, check_list_properties, extra_fields, ...core } = a;
        const env = await apiRequest({
            method: "POST", path: "inquiries/inquiry/add", signal: ctx.mcpReq.signal,
            form: {
                id_syntax: "", // the PHP services read $data['id_syntax'] unconditionally
                ...extra_fields, ...core,
                inquiry_parts, inco_terms, order_check_list, check_list_properties
            }
        });
        return writeResult(env, "Inquiry created.");
    });
    server.registerTool("crm_update_inquiry", {
        title: "Update Inquiry (full payload)",
        description: `Update an inquiry and its parts. The CRM endpoint replaces the whole form, so this is NOT a partial patch:
1) call crm_get_inquiry and crm_get_inquiry_parts, 2) change what is needed, 3) send ALL required fields and ALL parts back.
Each part needs is_new: false plus its 'uuid' (existing part) or is_new: true (new part). Parts you omit are left untouched, but at least one part must be sent.
For a single-field change prefer the dedicated tools: crm_update_inquiry_status, crm_update_inquiry_rating, crm_set_inquiry_part_production_cost.`,
        inputSchema: z.strictObject({
            inquiry_uuid: uuid("Inquiry"),
            ...inquiryCore,
            inquiry_parts: z.array(PartSchema.extend({
                is_new: z.boolean().describe("true = add this part; false = update existing part (then 'uuid' is required)"),
                uuid: z.string().optional().describe("Existing part UUID (required when is_new is false)")
            })).min(1),
            inco_terms: IncoTerms,
            order_check_list: z.unknown().optional(),
            check_list_properties: z.unknown().optional()
        }),
        annotations: UPDATE
    }, async (a, ctx) => {
        const { inquiry_uuid, inquiry_parts, inco_terms, order_check_list, check_list_properties, extra_fields, ...core } = a;
        const missing = inquiry_parts.filter(p => !p.is_new && !p.uuid);
        if (missing.length)
            throw new Error(`Parts with is_new=false need their 'uuid' (missing on: ${missing.map(p => p.part_name).join(", ")}). Get them from crm_get_inquiry_parts.`);
        const env = await apiRequest({
            method: "POST", path: `inquiries/inquiry/update/${seg(inquiry_uuid)}`, signal: ctx.mcpReq.signal,
            form: { id_syntax: "", ...extra_fields, ...core, uuid: inquiry_uuid, inquiry_parts, inco_terms, order_check_list, check_list_properties }
        });
        return writeResult(env, "Inquiry updated.");
    });
    server.registerTool("crm_update_inquiry_status", {
        title: "Update Inquiry Status",
        description: `Change an inquiry's status and record it in its history. Status 'lost' REQUIRES lost_reason. Moving away from 'lost' clears the old reason. 'approve_request' is mapped to 'production_cost_pending'.
Known statuses: production_cost_pending, production_cost_given, won, lost (others may exist in your CRM configuration). Setting 'won' here does NOT create an order - use crm_create_order with inquiry_uuid for that.`,
        inputSchema: z.strictObject({
            inquiry_uuid: uuid("Inquiry"),
            status: z.string().min(1).describe("New status value, e.g. 'production_cost_given', 'lost'"),
            lost_reason: z.string().optional().describe("Required when status is 'lost'")
        }),
        annotations: UPDATE
    }, async (a, ctx) => {
        if (a.status === "lost" && !a.lost_reason?.trim())
            throw new Error("lost_reason is required when marking an inquiry as lost. Ask the user for the reason.");
        const env = await apiRequest({
            method: "PUT", path: `inquiries/inquiry/status/${seg(a.inquiry_uuid)}`, signal: ctx.mcpReq.signal,
            json: { status: a.status, ...(a.lost_reason ? { lost_reason: a.lost_reason } : {}) }
        });
        return writeResult({ ...env, data: undefined }, "Inquiry status updated.");
    });
    server.registerTool("crm_update_inquiry_rating", {
        title: "Update Inquiry Rating",
        description: "Set the star rating (lead quality) of an inquiry.",
        inputSchema: z.strictObject({ inquiry_uuid: uuid("Inquiry"), rating: z.number().int().min(0).max(5).describe("0-5 stars") }),
        annotations: UPDATE
    }, async (a, ctx) => {
        const env = await apiRequest({ method: "POST", path: `inquiries/inquiry/rating/${seg(a.inquiry_uuid)}`, json: { rating: a.rating }, signal: ctx.mcpReq.signal });
        return writeResult({ ...env, data: undefined }, "Rating updated.");
    });
    server.registerTool("crm_approve_inquiry", {
        title: "Approve Shared Inquiry Request",
        description: "Mark a shared inquiry request as approved (sets is_approved=1). Note: the CRM implements this as a GET request that changes data.",
        inputSchema: z.strictObject({ inquiry_uuid: uuid("Inquiry") }),
        annotations: UPDATE
    }, async (a, ctx) => {
        const env = await apiRequest({ path: `inquiries/inquiry/approve/${seg(a.inquiry_uuid)}`, signal: ctx.mcpReq.signal });
        return writeResult(env, "Inquiry approved.");
    });
    server.registerTool("crm_set_inquiry_part_production_cost", {
        title: "Set Part Production Cost",
        description: "Record the production cost and UOM/item volume for one inquiry part (used by the production team to price an inquiry in 'production_cost_pending'). Both values are required by the CRM. Afterwards move the inquiry on with crm_update_inquiry_status ('production_cost_given').",
        inputSchema: z.strictObject({
            inquiry_uuid: uuid("Inquiry"), part_uuid: uuid("Inquiry part"),
            production_cost: z.number().min(0).describe("Production cost"),
            volume_cc: z.number().min(0).describe("UOM/item (volume) value stored in volume_cc")
        }),
        annotations: UPDATE
    }, async (a, ctx) => {
        const env = await apiRequest({
            method: "POST", signal: ctx.mcpReq.signal,
            path: `inquiries/inquiry/production/cost/update/${seg(a.inquiry_uuid)}/${seg(a.part_uuid)}`,
            json: { production_cost: a.production_cost, volume_cc: a.volume_cc }
        });
        return writeResult({ ...env, data: undefined }, "Production cost saved.");
    });
    server.registerTool("crm_delete_inquiry", {
        title: "Delete Inquiry",
        description: "PERMANENTLY delete an inquiry, its parts and its history. The CRM refuses if a quotation is still linked: delete the quotation with crm_delete_quote instead (which removes its parts). Only call when the user explicitly asked for deletion.",
        inputSchema: z.strictObject({ inquiry_uuid: uuid("Inquiry"), confirm: confirmDelete }),
        annotations: DELETE
    }, async (a, ctx) => {
        const env = await apiRequest({ method: "DELETE", path: `inquiries/inquiry/delete/${seg(a.inquiry_uuid)}`, signal: ctx.mcpReq.signal });
        return writeResult(env, "Inquiry deleted.");
    });
}
//# sourceMappingURL=inquiries.js.map