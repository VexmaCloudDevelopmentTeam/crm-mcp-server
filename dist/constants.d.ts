/** Configuration and CRM business constants (taken from the Laravel services). */
export declare const CHARACTER_LIMIT = 25000;
export declare const REQUEST_TIMEOUT_MS = 30000;
export declare const CONFIG: {
    baseUrl: string;
    token: string;
    tenantDb: string;
};
/** Hard-coded order-status UUIDs used by OrderController / OrderService. */
export declare const ORDER_STATUS: {
    readonly CANCEL: "65d8bf8f-d2e8-4dd7-ac9a-297a35ae9939";
    readonly HOLD: "a81bc81b-dead-4e5d-abff-90865d1e13b1";
    readonly CLOSE: "6d1cba00-4a18-4ed8-a0db-fd1bf7bbffb5";
    readonly SHIPPED: "7c579bc1-b6bb-43ec-82fb-c61f3426a276";
};
export declare const PAYMENT_STATUSES: readonly ["Payment Pending", "Partial Payment Received", "Payment Received"];
