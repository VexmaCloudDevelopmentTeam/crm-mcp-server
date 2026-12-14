export interface Envelope {
    success?: boolean;
    message?: string;
    data?: unknown;
    meta?: Record<string, unknown>;
    [key: string]: unknown;
}
export declare class ApiError extends Error {
    readonly status: number;
    constructor(status: number, message: string);
}
type QueryValue = string | number | boolean | undefined | null | Array<string | number>;
export interface RequestOptions {
    method?: "GET" | "POST" | "PUT" | "DELETE";
    path: string;
    query?: Record<string, QueryValue>;
    /** JSON body: use for simple PUT/POST endpoints. */
    json?: Record<string, unknown>;
    /** multipart/form-data body: use for the add/update endpoints that json_decode() string fields. */
    form?: Record<string, unknown>;
    signal: AbortSignal;
}
/** Encode values the way the Vue front-end's FormData does: objects/arrays become JSON strings. */
export declare function toFormData(fields: Record<string, unknown>): FormData;
export declare function apiRequest(opts: RequestOptions): Promise<Envelope>;
/** URL path segment encoder. */
export declare const seg: (value: string) => string;
export {};
