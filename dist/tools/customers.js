import * as z from "zod/v4";
import { apiRequest, seg } from "../api.js";
import { CREATE, UPDATE, uuid, writeResult } from "./common.js";
/**
 * NOTE: UserController was not part of the analysed sources. These tools follow
 * ValidationService::customer() and the two routes only - verify them against your UserController.
 */
const customerCore = {
    name: z.string().min(1).describe("Customer contact name"),
    company: z.string().min(1), email: z.email(), mobile: z.string().min(5), address: z.string().min(1),
    gst: z.string().min(1).describe("GST number (required by the CRM)"),
    salesperson_bde: uuid("Responsible salesperson / BDE user"),
    extra_fields: z.record(z.string(), z.unknown()).optional().describe("Any other customer columns")
};
export function registerCustomerTools(server) {
    server.registerTool("crm_create_customer", {
        title: "Create Customer",
        description: "Create a customer (client) record. With create_login=true the CRM also creates a login account and then requires a password. Check first that the customer does not already exist (e.g. crm_list_inquiries search=<company or email>).",
        inputSchema: z.strictObject({
            ...customerCore,
            create_login: z.boolean().default(false).describe("Create a portal login for this customer"),
            password: z.string().min(8).optional().describe("Required when create_login is true")
        }),
        annotations: CREATE
    }, async (a, ctx) => {
        if (a.create_login && !a.password)
            throw new Error("password is required when create_login is true.");
        const { extra_fields, create_login, ...rest } = a;
        const env = await apiRequest({
            method: "POST", path: "users/customer/add", signal: ctx.mcpReq.signal,
            form: { ...extra_fields, ...rest, create_account: create_login }
        });
        return writeResult(env, "Customer created.");
    });
    server.registerTool("crm_update_customer", {
        title: "Update Customer (full payload)",
        description: "Update a customer record. The CRM re-validates the whole form, so send all required fields (name, company, email, mobile, address, gst, salesperson_bde), not just the changed ones.",
        inputSchema: z.strictObject({ user_uuid: uuid("Customer (user)"), ...customerCore }),
        annotations: UPDATE
    }, async (a, ctx) => {
        const { user_uuid, extra_fields, ...rest } = a;
        const env = await apiRequest({
            method: "POST", path: `users/customer/update/${seg(user_uuid)}`, signal: ctx.mcpReq.signal,
            form: { ...extra_fields, ...rest, create_account: false }
        });
        return writeResult(env, "Customer updated.");
    });
}
//# sourceMappingURL=customers.js.map