/**
 * Single HTTP client for the Laravel CRM API.
 *
 * Laravel specifics handled here:
 *  - Sanctum bearer token + optional X-Tenant-DB header
 *  - Accept: application/json (otherwise Sanctum redirects to a login page instead of returning 401)
 *  - Many endpoints answer HTTP 200 with {"success": false, "message": "..."} on validation errors
 *  - 500 messages append " file: ... code line: N" (internal detail) which we strip
 *  - Complex write endpoints expect multipart/form-data with JSON-encoded string fields
 */
import { CONFIG, REQUEST_TIMEOUT_MS } from "./constants.js";

export interface Envelope {
  success?: boolean;
  message?: string;
  data?: unknown;
  meta?: Record<string, unknown>;
  [key: string]: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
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
export function toFormData(fields: Record<string, unknown>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "object") form.append(key, JSON.stringify(value));
    else form.append(key, String(value)); // booleans become "true"/"false", as the PHP code compares against strings
  }
  return form;
}

function cleanServerMessage(message: string): string {
  return message.replace(/\s*file:\s.*?code line:\s*\d+/s, "").trim();
}

function httpErrorMessage(status: number, serverMessage: string): string {
  const detail = serverMessage ? ` Server said: ${serverMessage}` : "";
  switch (status) {
    case 401:
      return "The CRM rejected the API token (401). Check CRM_API_TOKEN is a valid, non-expired Sanctum token.";
    case 403:
      return `Permission denied (403): this CRM user's role cannot perform that action.${detail}`;
    case 404:
      return `Not found (404). Check the UUID (use the matching crm_list_* tool to find it) and CRM_API_BASE_URL.${detail}`;
    case 419:
    case 422:
      return `The CRM rejected the request data (${status}).${detail}`;
    case 429:
      return "Rate limit exceeded (429). Wait a minute before making more requests.";
    default:
      return `The CRM returned HTTP ${status}.${detail}`;
  }
}

export async function apiRequest(opts: RequestOptions): Promise<Envelope> {
  if (!CONFIG.baseUrl || !CONFIG.token) {
    throw new Error("CRM_API_BASE_URL and CRM_API_TOKEN must be set in the server environment.");
  }
  const url = new URL(`${CONFIG.baseUrl}/${opts.path.replace(/^\/+/, "")}`);
  for (const [key, value] of Object.entries(opts.query ?? {})) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${CONFIG.token}`
  };
  if (CONFIG.tenantDb) headers["X-Tenant-DB"] = CONFIG.tenantDb;

  let body: string | FormData | undefined;
  if (opts.form) {
    body = toFormData(opts.form); // fetch sets the multipart boundary itself
  } else if (opts.json) {
    body = JSON.stringify(opts.json);
    headers["Content-Type"] = "application/json";
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: opts.method ?? "GET",
      headers,
      body,
      signal: AbortSignal.any([opts.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new Error("The CRM did not respond within 30 seconds. Try again, or narrow the query (filters, smaller per_page).");
    }
    throw new Error(`Could not reach the CRM at ${CONFIG.baseUrl}. Check CRM_API_BASE_URL and network access.`);
  }

  const text = await response.text();
  let parsed: Envelope;
  try {
    parsed = JSON.parse(text) as Envelope;
  } catch {
    throw new ApiError(
      response.status,
      `The CRM returned a non-JSON response (HTTP ${response.status}). CRM_API_BASE_URL probably points at the wrong path (is the /api prefix missing?).`
    );
  }

  const serverMessage = cleanServerMessage(typeof parsed.message === "string" ? parsed.message : "");
  if (!response.ok) throw new ApiError(response.status, httpErrorMessage(response.status, serverMessage));
  // The Laravel controllers return HTTP 200 + success:false for validation failures.
  if (parsed.success === false) {
    throw new ApiError(response.status, serverMessage || "The CRM reported a failure without a message.");
  }
  parsed.message = serverMessage;
  return parsed;
}

/** URL path segment encoder. */
export const seg = (value: string): string => encodeURIComponent(value);
