/** Shared schemas, annotations and response formatting for all tools. */
import * as z from "zod/v4";
import type { Envelope } from "../api.js";
export type Rec = Record<string, unknown>;
export type Format = "markdown" | "json";
export declare const READ: {
    readonly readOnlyHint: true;
    readonly destructiveHint: false;
    readonly idempotentHint: true;
    readonly openWorldHint: true;
};
export declare const CREATE: {
    readonly readOnlyHint: false;
    readonly destructiveHint: false;
    readonly idempotentHint: false;
    readonly openWorldHint: true;
};
export declare const UPDATE: {
    readonly readOnlyHint: false;
    readonly destructiveHint: false;
    readonly idempotentHint: true;
    readonly openWorldHint: true;
};
export declare const DELETE: {
    readonly readOnlyHint: false;
    readonly destructiveHint: true;
    readonly idempotentHint: false;
    readonly openWorldHint: true;
};
export declare const responseFormat: z.ZodDefault<z.ZodEnum<{
    markdown: "markdown";
    json: "json";
}>>;
export declare const paging: {
    page: z.ZodDefault<z.ZodNumber>;
    per_page: z.ZodDefault<z.ZodNumber>;
};
export declare const dateRange: {
    start_date: z.ZodOptional<z.ZodString>;
    end_date: z.ZodOptional<z.ZodString>;
};
export declare const sortOrder: z.ZodDefault<z.ZodEnum<{
    asc: "asc";
    desc: "desc";
}>>;
export declare const uuid: (what: string) => z.ZodString;
export declare const confirmDelete: z.ZodLiteral<true>;
export declare function requireDateRange(start?: string, end?: string): void;
export declare const asRec: (value: unknown) => Rec;
/** Laravel returns either a plain array or a resource collection wrapped as {data: [...]}. */
export declare function extractItems(data: unknown): Rec[];
export declare function textResult(text: string): {
    content: {
        type: "text";
        text: string;
    }[];
};
/** Paginated list result. Stays under CHARACTER_LIMIT by returning fewer items, never by cutting text. */
export declare function listResult(o: {
    title: string;
    env: Envelope;
    fields: string[];
    label: (record: Rec) => string;
    format: Format;
    emptyHint: string;
}): {
    content: {
        type: "text";
        text: string;
    }[];
} | {
    content: {
        type: "text";
        text: string;
    }[];
    structuredContent: Rec;
};
/** Single-record result. Drops the largest fields (and says so) if the record is too big. */
export declare function detailResult(o: {
    title: string;
    env: Envelope;
    format: Format;
    record?: Rec;
}): {
    content: {
        type: "text";
        text: string;
    }[];
} | {
    content: {
        type: "text";
        text: string;
    }[];
    structuredContent: Rec;
};
/** Result of a write: the CRM's own confirmation message, plus any useful data it returned. */
export declare function writeResult(env: Envelope, fallback: string): {
    content: {
        type: "text";
        text: string;
    }[];
};
