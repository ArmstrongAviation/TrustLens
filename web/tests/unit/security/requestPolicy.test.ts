import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  RequestPolicyError,
  assertSameOrigin,
  beginRequest,
  readJsonBody,
  resetRequestPolicyState,
  requestPolicyResponse,
  withRequestTimeout,
} from "@/security/requestPolicy";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  resetRequestPolicyState();
});

describe("request policy", () => {
  it("rejects an explicit foreign Origin", () => {
    process.env.PUBLIC_ORIGIN = "https://trustlens.example";
    const request = new NextRequest("https://trustlens.example/api/claim-review", {
      method: "POST",
      headers: { Origin: "https://attacker.example" },
    });

    expect(() => assertSameOrigin(request)).toThrowError(
      expect.objectContaining({ code: "ORIGIN_NOT_ALLOWED", status: 403 })
    );
  });

  it("accepts the configured Origin and does not require browser-only headers", () => {
    process.env.PUBLIC_ORIGIN = "https://trustlens.example/";
    const request = new NextRequest("https://trustlens.example/api/claim-review", {
      method: "POST",
      headers: { Origin: "https://trustlens.example" },
    });

    expect(() => assertSameOrigin(request)).not.toThrow();
  });

  it("rejects a body whose declared byte length exceeds the limit", async () => {
    const request = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      headers: { "Content-Length": "101" },
      body: "{}",
    });

    await expect(readJsonBody(request, 100)).rejects.toMatchObject({
      code: "BODY_TOO_LARGE",
      status: 413,
    });
  });

  it("rejects malformed JSON with a client error", async () => {
    const request = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: "not-json",
    });

    await expect(readJsonBody(request, 100)).rejects.toMatchObject({
      code: "INVALID_JSON",
      status: 400,
    });
  });

  it("returns a retryable rate-limit error after the configured request count", () => {
    const request = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
    });

    beginRequest(request, {
      scope: "test-rate",
      rateLimitMax: 1,
      rateLimitWindowMs: 60_000,
    }).release();

    expect(() => beginRequest(request, {
      scope: "test-rate",
      rateLimitMax: 1,
      rateLimitWindowMs: 60_000,
    })).toThrowError(expect.objectContaining({
      code: "RATE_LIMITED",
      status: 429,
      retryAfterSeconds: expect.any(Number),
    }));
  });

  it("enforces the in-flight concurrency limit and releases a lease", () => {
    const request = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
    });
    const first = beginRequest(request, {
      scope: "test-concurrency",
      concurrencyLimit: 1,
    });

    expect(() => beginRequest(request, {
      scope: "test-concurrency",
      concurrencyLimit: 1,
    })).toThrowError(expect.objectContaining({
      code: "CONCURRENCY_LIMIT",
      status: 429,
    }));

    first.release();
    expect(() => beginRequest(request, {
      scope: "test-concurrency",
      concurrencyLimit: 1,
    })).not.toThrow();
  });

  it("turns a slow operation into a request timeout", async () => {
    const slow = new Promise<string>((resolve) => {
      setTimeout(() => resolve("late"), 25);
    });

    await expect(withRequestTimeout(slow, 1)).rejects.toBeInstanceOf(RequestPolicyError);
    await expect(withRequestTimeout(slow, 1)).rejects.toMatchObject({
      code: "REQUEST_TIMEOUT",
      status: 504,
    });
  });

  it("serializes queue depth and retry details for a full audit queue", async () => {
    const response = requestPolicyResponse(
      new RequestPolicyError("QUEUE_FULL", {
        queueDepth: 6,
        retryAfterSeconds: 4,
      })
    );
    const data = await response.json();

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("4");
    expect(data.error).toMatchObject({
      code: "QUEUE_FULL",
      queue_depth: 6,
      retry_after_seconds: 4,
    });
  });
});
