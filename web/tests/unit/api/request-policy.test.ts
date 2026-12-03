import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  OPTIONS as claimOptions,
  POST as claimPost,
} from "@/app/api/claim-review/route";
import {
  OPTIONS as biasOptions,
  POST as biasPost,
} from "@/app/api/bias-review/route";
import { resetRequestPolicyState } from "@/security/requestPolicy";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  resetRequestPolicyState();
});

describe("API request policy integration", () => {
  it("answers OPTIONS without invoking a provider or retrieval", async () => {
    const claim = claimOptions(
      new NextRequest("http://localhost:3000/api/claim-review", { method: "OPTIONS" })
    );
    const bias = biasOptions(
      new NextRequest("http://localhost:3000/api/bias-review", { method: "OPTIONS" })
    );

    expect(claim.status).toBe(204);
    expect(bias.status).toBe(204);
    expect(claim.headers.get("allow")).toBe("POST, OPTIONS");
    expect(bias.headers.get("allow")).toBe("POST, OPTIONS");
  });

  it("rejects a cross-origin preflight before returning an allow response", async () => {
    process.env.PUBLIC_ORIGIN = "https://trustlens.example";
    const response = claimOptions(
      new NextRequest("https://trustlens.example/api/claim-review", {
        method: "OPTIONS",
        headers: { Origin: "https://attacker.example" },
      })
    );
    const data = await response.json();
    expect(response.status).toBe(403);
    expect(data.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("rejects a cross-origin claim review before parsing or provider work", async () => {
    process.env.PUBLIC_ORIGIN = "https://trustlens.example";
    const request = new NextRequest("https://trustlens.example/api/claim-review", {
      method: "POST",
      headers: { Origin: "https://attacker.example" },
      body: "not-json",
    });

    const response = await claimPost(request);
    const data = await response.json();
    expect(response.status).toBe(403);
    expect(data.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("rejects a cross-origin bias review before sending submitted code", async () => {
    process.env.PUBLIC_ORIGIN = "https://trustlens.example";
    const request = new NextRequest("https://trustlens.example/api/bias-review", {
      method: "POST",
      headers: { Origin: "https://attacker.example" },
      body: JSON.stringify({ code: "const secret = 'user input';" }),
    });

    const response = await biasPost(request);
    const data = await response.json();
    expect(response.status).toBe(403);
    expect(data.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("returns 413 before JSON parsing when Content-Length exceeds the claim limit", async () => {
    const request = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      headers: { "Content-Length": "1000000" },
      body: "{}",
    });

    const response = await claimPost(request);
    const data = await response.json();
    expect(response.status).toBe(413);
    expect(data.error.code).toBe("BODY_TOO_LARGE");
  });
});
