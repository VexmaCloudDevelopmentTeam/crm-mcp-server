/** Configuration and CRM business constants (taken from the Laravel services). */
export const CHARACTER_LIMIT = 25_000;
export const REQUEST_TIMEOUT_MS = 30_000;
export const CONFIG = {
    baseUrl: (process.env.CRM_API_BASE_URL ?? "").replace(/\/+$/, ""),
    token: process.env.CRM_API_TOKEN ?? "",
    tenantDb: process.env.CRM_TENANT_DB ?? ""
};
/** Hard-coded order-status UUIDs used by OrderController / OrderService. */
export const ORDER_STATUS = {
    CANCEL: "65d8bf8f-d2e8-4dd7-ac9a-297a35ae9939",
    HOLD: "a81bc81b-dead-4e5d-abff-90865d1e13b1",
    CLOSE: "6d1cba00-4a18-4ed8-a0db-fd1bf7bbffb5",
    SHIPPED: "7c579bc1-b6bb-43ec-82fb-c61f3426a276"
};
export const PAYMENT_STATUSES = ["Payment Pending", "Partial Payment Received", "Payment Received"];
//# sourceMappingURL=constants.js.map