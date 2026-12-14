/** Shared schemas, annotations and response formatting for all tools. */
import * as z from "zod/v4";
import { CHARACTER_LIMIT } from "../constants.js";
import type { Envelope } from "../api.js";

export type Rec = Record<string, unknown>;
export type Format = "markdown" | "json";

// ---- Annotations ----
export const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
export const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
export const UPDATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
export const DELETE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

// ---- Reusable input fragments ----
export const responseFormat = z
  .enum(["markdown", "json"])
  .default("markdown")
  .describe("'markdown' for readable text (default), 'json' for structured data");

export const paging = {
  page: z.number().int().min(1).default(1).describe("Page number, starting at 1"),
  per_page: z.number().int().min(1).max(100).default(25).describe("Items per page (1-100)")
};

export const dateRange = {
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use YYYY-MM-DD").optional()
    .describe("Created-at range start, YYYY-MM-DD. Must be paired with end_date."),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use YYYY-MM-DD").optional()
    .describe("Created-at range end, YYYY-MM-DD. The CRM compares it as midnight, so pass the NEXT day to include the whole end day.")
};

export const sortOrder = z.enum(["asc", "desc"]).default("desc").describe("Sort direction");

export const uuid = (what: string) =>
  z.string().min(8).max(64).describe(`${what} UUID (the internal 'uuid' field, not the human-readable ID like INQ-12 / ORD-7)`);

export const confirmDelete = z
  .literal(true)
  .describe("Must be true. Confirms the user explicitly asked for this irreversible deletion.");

export function requireDateRange(start?: string, end?: string): void {
  if (Boolean(start) !== Boolean(end)) {
    throw new Error("start_date and end_date must be provided together (YYYY-MM-DD).");
  }
}

// ---- Record helpers ----
export const asRec = (value: unknown): Rec =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : {};

/** Laravel returns either a plain array or a resource collection wrapped as {data: [...]}. */
export function extractItems(data: unknown): Rec[] {
  if (Array.isArray(data)) return data as Rec[];
  const inner = asRec(data).data;
  return Array.isArray(inner) ? (inner as Rec[]) : [];
}

/** Keep the preferred fields; if none exist on the record (unknown API shape), keep the whole record. */
function pick(record: Rec, keys: string[]): Rec {
  const out: Rec = {};
  for (const key of keys) if (record[key] !== undefined) out[key] = record[key];
  return Object.keys(out).length > 0 ? out : record;
}

function fmt(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "object") {
    const json = JSON.stringify(value);
    return json.length > 200 ? `${json.slice(0, 200)}…` : json;
  }
  return String(value);
}

// ---- Result builders ----
export function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

/** Paginated list result. Stays under CHARACTER_LIMIT by returning fewer items, never by cutting text. */
export function listResult(o: {
  title: string;
  env: Envelope;
  fields: string[];
  label: (record: Rec) => string;
  format: Format;
  emptyHint: string;
}) {
  const meta = asRec(o.env.meta);
  const all = extractItems(o.env.data).map(record => pick(record, o.fields));
  const current = Number(meta.current_page ?? 1);
  const last = Number(meta.last_page ?? 1);
  const total = Number(meta.total ?? all.length);
  const hasMore = current < last;
  const totals: Rec = {};
  for (const [key, value] of Object.entries(meta)) if (key.startsWith("total_")) totals[key] = value;

  const render = (items: Rec[]) => {
    const page: Rec = {
      total,
      count: items.length,
      page: current,
      per_page: Number(meta.per_page ?? items.length),
      has_more: hasMore,
      ...(hasMore ? { next_page: current + 1 } : {}),
      ...totals,
      truncated: items.length < all.length,
      items
    };
    if (o.format === "json") return { page, text: JSON.stringify(page, null, 2) };
    const lines = [`# ${o.title}`, `Showing ${items.length} of ${total} (page ${current} of ${last}).`];
    const totalLine = Object.entries(totals).map(([k, v]) => `${k.replace(/_/g, " ")}: ${fmt(v)}`).join(" | ");
    if (totalLine) lines.push(totalLine);
    lines.push("");
    for (const item of items) {
      const rest = Object.entries(item).map(([k, v]) => `${k}: ${fmt(v)}`).join("; ");
      lines.push(`- **${o.label(item)}** — ${rest}`);
    }
    if (items.length < all.length) {
      lines.push("", `Output shortened to ${items.length} of ${all.length} items on this page. Call again with per_page=${items.length} to page through them.`);
    } else if (hasMore) {
      lines.push("", `More results: call again with page=${current + 1}.`);
    }
    return { page, text: lines.join("\n") };
  };

  if (all.length === 0) return textResult(`No ${o.title.toLowerCase()} found. ${o.emptyHint}`);

  let items = all;
  let result = render(items);
  while (items.length > 1 && result.text.length > CHARACTER_LIMIT) {
    items = items.slice(0, Math.ceil(items.length / 2));
    result = render(items);
  }
  return o.format === "json"
    ? { content: [{ type: "text" as const, text: result.text }], structuredContent: result.page }
    : textResult(result.text);
}

/** Single-record result. Drops the largest fields (and says so) if the record is too big. */
export function detailResult(o: { title: string; env: Envelope; format: Format; record?: Rec }) {
  let record: Rec = { ...(o.record ?? asRec(o.env.data)) };
  const omitted: string[] = [];
  const build = () => {
    const body: Rec = { record, ...(omitted.length ? { omitted_fields: omitted } : {}) };
    if (o.format === "json") return { body, text: JSON.stringify(body, null, 2) };
    const lines = [`# ${o.title}`];
    for (const [key, value] of Object.entries(record)) {
      if (value === null || value === undefined || value === "") continue;
      lines.push(`- ${key}: ${fmt(value)}`);
    }
    if (omitted.length) lines.push("", `Omitted large fields: ${omitted.join(", ")}. Use a more specific tool (e.g. the *_parts tool) to read them.`);
    return { body, text: lines.join("\n") };
  };
  let result = build();
  while (result.text.length > CHARACTER_LIMIT && Object.keys(record).length > 1) {
    const largest = Object.entries(record).sort((a, b) => JSON.stringify(b[1] ?? "").length - JSON.stringify(a[1] ?? "").length)[0][0];
    omitted.push(largest);
    const { [largest]: _dropped, ...rest } = record;
    record = rest;
    result = build();
  }
  return o.format === "json"
    ? { content: [{ type: "text" as const, text: result.text }], structuredContent: result.body }
    : textResult(result.text);
}

/** Result of a write: the CRM's own confirmation message, plus any useful data it returned. */
export function writeResult(env: Envelope, fallback: string) {
  const message = env.message || fallback;
  const data = env.data;
  if (data === undefined || data === null || (Array.isArray(data) && data.length === 0)) return textResult(message);
  const json = JSON.stringify(data, null, 2);
  return textResult(json.length > 4000 ? `${message}\n(Returned record omitted: ${json.length} characters.)` : `${message}\n\n${json}`);
}
