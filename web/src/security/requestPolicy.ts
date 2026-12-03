import "server-only";
import { NextResponse } from "next/server";

/**
 * Request policy shared by the API route handlers.
 *
 * The API is intentionally local-first: a configured PUBLIC_ORIGIN is the
 * only browser origin accepted. With no configured origin (the classroom
 * default), the origin in the request URL is used, which keeps localhost
 * fetches working while still rejecting an explicit foreign Origin header.
 */

export const CLAIM_BODY_LIMIT_BYTES = 64 * 1024;
export const BIAS_BODY_LIMIT_BYTES = 256 * 1024;
export const API_RATE_LIMIT_MAX = 60;
export const API_RATE_LIMIT_WINDOW_MS = 60_000;
export const API_CONCURRENCY_LIMIT = 8;
export const CLAIM_ROUTE_TIMEOUT_MS = 120_000;
export const BIAS_ROUTE_TIMEOUT_MS = 120_000;

export type RequestPolicyErrorCode =
  | "ORIGIN_NOT_ALLOWED"
  | "BODY_TOO_LARGE"
  | "INVALID_JSON"
  | "RATE_LIMITED"
  | "CONCURRENCY_LIMIT"
  | "QUEUE_FULL"
  | "REQUEST_ABORTED"
  | "REQUEST_TIMEOUT";

const STATUS_BY_CODE: Record<RequestPolicyErrorCode, number> = {
  ORIGIN_NOT_ALLOWED: 403,
  BODY_TOO_LARGE: 413,
  INVALID_JSON: 400,
  RATE_LIMITED: 429,
  CONCURRENCY_LIMIT: 429,
  QUEUE_FULL: 429,
  REQUEST_ABORTED: 499,
  REQUEST_TIMEOUT: 504,
};

const MESSAGE_BY_CODE: Record<RequestPolicyErrorCode, string> = {
  ORIGIN_NOT_ALLOWED: "Request origin is not allowed",
  BODY_TOO_LARGE: "Request body exceeds the configured size limit",
  INVALID_JSON: "Request body must be valid JSON",
  RATE_LIMITED: "Too many requests",
  CONCURRENCY_LIMIT: "Too many requests are being processed",
  QUEUE_FULL: "The audit queue is full",
  REQUEST_ABORTED: "The request was cancelled",
  REQUEST_TIMEOUT: "Request timed out",
};

export class RequestPolicyError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly queueDepth?: number;

  constructor(
    readonly code: RequestPolicyErrorCode,
    options: { retryAfterSeconds?: number; queueDepth?: number } = {}
  ) {
    super(MESSAGE_BY_CODE[code]);
    this.name = "RequestPolicyError";
    this.status = STATUS_BY_CODE[code];
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.queueDepth = options.queueDepth;
  }
}

/** Route bundles may share a scheduler but evaluate distinct error constructors. */
export function isRequestPolicyError(error: unknown): error is RequestPolicyError {
  if (error instanceof RequestPolicyError) return true;
  if (!error || typeof error !== "object") return false;
  const candidate = error as Record<string, unknown>;
  return candidate.name === "RequestPolicyError" && typeof candidate.code === "string" &&
    Object.hasOwn(STATUS_BY_CODE, candidate.code) &&
    candidate.status === STATUS_BY_CODE[candidate.code as RequestPolicyErrorCode] &&
    (candidate.retryAfterSeconds === undefined || (Number.isInteger(candidate.retryAfterSeconds) && Number(candidate.retryAfterSeconds) > 0)) &&
    (candidate.queueDepth === undefined || (Number.isInteger(candidate.queueDepth) && Number(candidate.queueDepth) >= 0));
}

/** Return a non-sensitive category suitable for server logs. */
export function safeErrorCategory(error: unknown): string {
  if (error instanceof RequestPolicyError) return error.code;
  if (error && typeof error === "object") {
    const value = error as { code?: unknown; name?: unknown };
    if (typeof value.code === "string" && /^[A-Z0-9_:-]+$/.test(value.code)) return value.code;
    if (typeof value.name === "string" && value.name === "ZodError") return "VALIDATION_ERROR";
    if (typeof value.name === "string" && value.name === "ProviderError") return "PROVIDER_ERROR";
  }
  return "INTERNAL_ERROR";
}

type RateBucket = { count: number; resetAt: number };
const rateBuckets = new Map<string, RateBucket>();
const inFlight = new Map<string, number>();

function envBoolean(name: string): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  return value === "true" || value === "1";
}

function normaliseOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function forwardedOrigin(request: Request): string | null {
  const requestUrl = new URL(request.url);
  if (!envBoolean("TRUST_PROXY")) return requestUrl.origin;

  const proto = request.headers.get("x-forwarded-proto")?.split(",", 1)[0]?.trim();
  const host = request.headers.get("x-forwarded-host")?.split(",", 1)[0]?.trim();
  if (!proto || !host || !/^https?$/.test(proto)) return requestUrl.origin;
  return normaliseOrigin(`${proto}://${host}`) ?? requestUrl.origin;
}

/** Return the origin expected by this deployment. */
export function expectedOrigin(request: Request): string | null {
  const configured = process.env.PUBLIC_ORIGIN?.trim();
  if (configured) return normaliseOrigin(configured);
  return forwardedOrigin(request);
}

/**
 * Validate an explicit browser Origin header. Requests without Origin are
 * allowed for same-origin server-to-server smoke checks and simple form posts.
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return;

  const actual = normaliseOrigin(origin);
  const expected = expectedOrigin(request);
  if (!actual || !expected || actual !== expected) {
    throw new RequestPolicyError("ORIGIN_NOT_ALLOWED");
  }
}

function requestKey(request: Request, scope: string): string {
  // Forwarded client identity is trusted only when TRUST_PROXY is explicitly
  // enabled. Otherwise all local callers share a bounded local bucket.
  const forwarded = envBoolean("TRUST_PROXY")
    ? request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim()
    : null;
  return `${scope}:${forwarded || "local"}`;
}

function checkRateLimit(
  key: string,
  max = API_RATE_LIMIT_MAX,
  windowMs = API_RATE_LIMIT_WINDOW_MS
): number | null {
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  if (current.count >= max) {
    return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
  }
  current.count += 1;
  return null;
}

function acquireConcurrency(key: string, max = API_CONCURRENCY_LIMIT): boolean {
  const current = inFlight.get(key) ?? 0;
  if (current >= max) return false;
  inFlight.set(key, current + 1);
  return true;
}

export interface RequestLease {
  release(): void;
}

export interface RequestPolicyOptions {
  scope: string;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  concurrencyLimit?: number;
}

/** Apply origin, rate and concurrency gates before reading a request body. */
export function beginRequest(
  request: Request,
  options: RequestPolicyOptions
): RequestLease {
  assertSameOrigin(request);

  const key = requestKey(request, options.scope);
  const retryAfter = checkRateLimit(
    key,
    options.rateLimitMax,
    options.rateLimitWindowMs
  );
  if (retryAfter !== null) {
    throw new RequestPolicyError("RATE_LIMITED", { retryAfterSeconds: retryAfter });
  }

  if (!acquireConcurrency(key, options.concurrencyLimit)) {
    throw new RequestPolicyError("CONCURRENCY_LIMIT", { retryAfterSeconds: 1 });
  }

  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      const current = inFlight.get(key) ?? 0;
      if (current <= 1) inFlight.delete(key);
      else inFlight.set(key, current - 1);
    },
  };
}

/** Read and parse JSON while enforcing a byte limit before JSON parsing. */
export async function readJsonBody<T>(request: Request, maxBytes: number): Promise<T> {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new RequestPolicyError("BODY_TOO_LARGE");
    }
  }

  const reader = request.body?.getReader();
  if (!reader) throw new RequestPolicyError("INVALID_JSON");

  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        text += decoder.decode();
        break;
      }
      total += chunk.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RequestPolicyError("BODY_TOO_LARGE");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new RequestPolicyError("INVALID_JSON");
  }
}

export async function withRequestTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RequestPolicyError("REQUEST_TIMEOUT")), timeoutMs);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function requestPolicyResponse(error: RequestPolicyError): NextResponse {
  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const headers = new Headers({
    "Cache-Control": "no-store",
    Vary: "Origin",
  });
  if (error.retryAfterSeconds !== undefined) {
    headers.set("Retry-After", String(error.retryAfterSeconds));
  }
  const body: {
    error: {
      code: RequestPolicyErrorCode;
      message: string;
      request_id: string;
      retry_after_seconds?: number;
      queue_depth?: number;
    };
  } = {
    error: {
      code: error.code,
      message: MESSAGE_BY_CODE[error.code],
      request_id: requestId,
    },
  };
  if (error.retryAfterSeconds !== undefined) {
    body.error.retry_after_seconds = error.retryAfterSeconds;
  }
  if (error.queueDepth !== undefined) {
    body.error.queue_depth = error.queueDepth;
  }
  return NextResponse.json(
    body,
    { status: error.status, headers }
  );
}

export function optionsResponse(request?: Request): NextResponse {
  if (request) {
    try {
      assertSameOrigin(request);
    } catch (error) {
      if (error instanceof RequestPolicyError) return requestPolicyResponse(error);
      throw error;
    }
  }
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "POST, OPTIONS",
      "Cache-Control": "no-store",
      Vary: "Origin",
    },
  });
}

/** Test-only reset; production has no caller. */
export function resetRequestPolicyState(): void {
  rateBuckets.clear();
  inFlight.clear();
}
