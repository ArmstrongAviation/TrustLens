/**
 * API endpoint tests - claim-review and health.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { POST as claimReviewPost } from "@/app/api/claim-review/route";
import { GET as healthGet } from "@/app/api/health/route";
import { NextRequest } from "next/server";
import { _resetEnvCache } from "@/config/env";
import { PARSER_VERSION } from "@/ingestion/parsers";
import { POLICY_VERSION, SCHEMA_VERSION, TOKENIZER_VERSION } from "@/ingestion/versions";

describe("POST /api/claim-review - request validation", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.GROK_API_KEY = "test-grok-key";
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.API_BASE_URL = "https://api.example.com";
    process.env.GROK_MODEL = "grok-4-latest";
    process.env.OPENAI_MODEL = "gpt-5-latest";
    _resetEnvCache();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    _resetEnvCache();
  });

  it("rejects request with missing claim field", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        provider: "grok",
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error.code).toBe("VALIDATION_ERROR");
    expect(data.error.details).toBeDefined();
  });

  it("rejects claim longer than 2000 characters", async () => {
    const longClaim = "a".repeat(2001);

    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: longClaim,
        provider: "grok",
        jurisdiction: "CN",
        claimDate: "2024-01-01",
        companyName: "Test",
        language: "en",
        includeHumanitiesContext: false,
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error.code).toBe("VALIDATION_ERROR");
    expect(data.error.details.some((d: any) => d.path.includes("claim"))).toBe(true);
  });

  it("rejects invalid provider", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "Test claim",
        provider: "invalid_provider",
        jurisdiction: "CN",
        claimDate: "2024-01-01",
        companyName: "Test",
        language: "en",
        includeHumanitiesContext: false,
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error.code).toBe("VALIDATION_ERROR");
    expect(data.error.details.some((d: any) => d.path.includes("provider"))).toBe(true);
  });

  it("rejects invalid jurisdiction", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "Test claim",
        provider: "grok",
        jurisdiction: "INVALID",
        claimDate: "2024-01-01",
        companyName: "Test",
        language: "en",
        includeHumanitiesContext: false,
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error.code).toBe("VALIDATION_ERROR");
    expect(data.error.details.some((d: any) => d.path.includes("jurisdiction"))).toBe(true);
  });

  it("rejects a non-ISO claim date", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "Test claim",
        provider: "grok",
        jurisdiction: "CN",
        claimDate: "not-a-date",
        companyName: "Test",
        language: "en",
        includeHumanitiesContext: false,
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error.code).toBe("VALIDATION_ERROR");
    expect(data.error.details.some((d: any) => d.path.includes("claimDate"))).toBe(true);
  });

  it("accepts valid request with all required fields", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "Products must disclose ingredients",
        jurisdiction: "CN",
        claimDate: "2024-01-15",
        companyName: "Test Company",
        language: "en",
        includeHumanitiesContext: false,
        provider: "grok",
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    // Since we can't make real network calls in tests, we expect it to fail at provider call
    // but the validation should pass (not 400)
    expect(response.status).not.toBe(400);
    // Will be 500 due to network error, which is expected in unit tests
    if (response.status === 500) {
      expect(data.error.code).toBe("INTERNAL_ERROR");
    }
  });
});

describe("POST /api/claim-review - missing provider configuration", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.GROK_API_KEY;
    delete process.env.OPENAI_API_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns 503 with config error when Grok is not configured", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "Test claim",
        jurisdiction: "CN",
        claimDate: "2024-01-01",
        companyName: "Test",
        language: "en",
        includeHumanitiesContext: false,
        provider: "grok",
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(data.error.message).toContain("Grok");
    expect(data.preview).toBeDefined();
    expect(data.mockFixturesAvailable).toBe(true);
  });

  it("returns 503 with config error when GPT is not configured", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "Test claim",
        jurisdiction: "CN",
        claimDate: "2024-01-01",
        companyName: "Test",
        language: "en",
        includeHumanitiesContext: false,
        provider: "openai_codex_compatible",
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(data.error.message).toContain("OpenAI");
  });

  it("includes preview when provider not configured", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "Test claim",
        jurisdiction: "CN",
        claimDate: "2024-01-01",
        companyName: "Test",
        language: "en",
        includeHumanitiesContext: false,
        provider: "grok",
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.preview).toBeDefined();
    expect(data.preview.label).toBe("retrieval preview — no model judgment");
    expect(data.preview.claim_type).toBeDefined();
  });

  it("indicates mock fixtures are available", async () => {
    const req = new NextRequest("http://localhost:3000/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "Test claim",
        jurisdiction: "CN",
        claimDate: "2024-01-01",
        companyName: "Test",
        language: "en",
        includeHumanitiesContext: false,
        provider: "grok",
      }),
    });

    const response = await claimReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.mockFixturesAvailable).toBe(true);
  });
});

describe("GET /api/health", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.GROK_API_KEY = "test-grok-key";
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.API_BASE_URL = "https://api.example.com";
    process.env.GROK_MODEL_NAME = "grok-beta";
    process.env.OPENAI_MODEL_NAME = "gpt-4o";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns 200 with health status", async () => {
    const response = await healthGet();
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.status).toBe("healthy");
  });

  it("reports provider configuration status", async () => {
    const response = await healthGet();
    const data = await response.json();

    expect(data.providers.grok).toBeDefined();
    expect(data.providers.grok.configured).toBe(true);
    expect(data.providers.grok.model).toBe("grok-beta");

    expect(data.providers.gpt).toBeDefined();
    expect(data.providers.gpt.configured).toBe(true);
    expect(data.providers.gpt.model).toBe("gpt-4o");
  });

  it("reports provider capabilities", async () => {
    const response = await healthGet();
    const data = await response.json();

    expect(data.providers.grok.capabilities).toBeDefined();
    expect(data.providers.grok.capabilities.structured_output).toBe(true);
    expect(data.providers.grok.capabilities.tools).toBe(true);

    expect(data.providers.gpt.capabilities).toBeDefined();
    expect(data.providers.gpt.capabilities.structured_output).toBe(true);
    expect(data.providers.gpt.capabilities.tools).toBe(true);
  });

  it("reports each provider's independently configured native-search state", async () => {
    process.env.GROK_WEB_SEARCH_ENABLED = "false";
    process.env.OPENAI_WEB_SEARCH_ENABLED = "true";
    process.env.OPENAI_WEB_SEARCH_TOOL = "web_search";
    process.env.SCITRACE_WEB_SEARCH_ENABLED = "true";
    process.env.SCITRACE_WEB_SEARCH_TOOL = "web_search";
    const data = await (await healthGet()).json();
    expect(data.providers.grok.capabilities.web_search).toBe("disabled");
    expect(data.providers.gpt.capabilities.web_search).toBe("configured");
    expect(data.providers.gpt.backup.capabilities.web_search).toBe("configured");
    process.env.GROK_WEB_SEARCH_ENABLED = "true";
    process.env.GROK_WEB_SEARCH_TOOL = "unknown-tool";
    const unknown = await (await healthGet()).json();
    expect(unknown.providers.grok.capabilities.web_search).toBe("unknown");
  });

  it("reports the selected Bocha search backend separately from model capabilities", async () => {
    process.env.WEB_SEARCH_BACKEND = "bocha";
    process.env.BOCHA_API_KEY = "test-bocha-key";
    process.env.BOCHA_MAX_RESULTS = "6";
    const data = await (await healthGet()).json();
    expect(data.enterprise_search).toMatchObject({ backend: "bocha", configured: true, max_results: 6 });
  });

  it("reports database status", async () => {
    const response = await healthGet();
    const data = await response.json();

    expect(data.retrieval).toBeDefined();
    expect(data.retrieval.legal).toBeDefined();
    expect(data.retrieval.legal.path).toBe("legal.sqlite");
    expect(data.retrieval.humanities).toBeDefined();
    expect(data.retrieval.humanities.path).toBe("humanities.sqlite");
  });

  it("reports retrieval versions", async () => {
    const response = await healthGet();
    const data = await response.json();

    expect(data.retrieval.versions).toBeDefined();
    expect(data.retrieval.versions.parser).toBe(PARSER_VERSION);
    expect(data.retrieval.versions.tokenizer).toBe(TOKENIZER_VERSION);
    expect(data.retrieval.versions.policy).toBe(POLICY_VERSION);
    expect(data.retrieval.versions.database_schema).toBe(SCHEMA_VERSION);
  });

  it("reports evaluation datasets status", async () => {
    const response = await healthGet();
    const data = await response.json();

    expect(data.evaluation).toBeDefined();
    expect(data.evaluation.datasets).toBeDefined();
    expect(data.evaluation.datasets.FEVER).toBe("offline_only");
    expect(data.evaluation.datasets.CFEVER).toBe("offline_only");
    expect(data.evaluation.datasets.BBQ).toBe("offline_only");
    expect(data.evaluation.datasets.CBBQ).toBe("offline_only");
  });

  it("reports enterprise status as not_ready", async () => {
    const response = await healthGet();
    const data = await response.json();

    expect(data.enterprise).toBeDefined();
    expect(data.enterprise.status).toBe("not_ready");
  });

  it("never exposes absolute paths", async () => {
    const response = await healthGet();
    const data = await response.json();
    const jsonString = JSON.stringify(data);

    // Check for Windows drive letters
    expect(jsonString).not.toMatch(/[A-Z]:\\/);
    // Check for UNC paths
    expect(jsonString).not.toMatch(/\\\\\\/);
    // Check for POSIX absolute paths
    expect(jsonString).not.toMatch(/\/[a-z]+\//);
    // Check for forbidden env vars or secrets
    expect(jsonString).not.toContain("DATA_ROOT");
    expect(jsonString).not.toContain(".env");
    expect(jsonString).not.toContain("API_KEY");
  });
});

describe("GET /api/health - missing configuration", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.GROK_API_KEY;
    delete process.env.OPENAI_API_KEY;
    _resetEnvCache();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    _resetEnvCache();
  });

  it("reports providers as not configured", async () => {
    const response = await healthGet();
    const data = await response.json();

    expect(data.providers.grok.configured).toBe(false);
    expect(data.providers.gpt.configured).toBe(false);
  });

  it("still reports native-search states when no provider key is configured", async () => {
    process.env.GROK_WEB_SEARCH_ENABLED = "false";
    process.env.OPENAI_WEB_SEARCH_ENABLED = "false";
    process.env.SCITRACE_WEB_SEARCH_ENABLED = "false";
    const data = await (await healthGet()).json();
    expect(data.providers.grok.configured).toBe(false);
    expect(data.providers.gpt.configured).toBe(false);
    expect(data.providers.grok.capabilities.web_search).toBe("disabled");
    expect(data.providers.gpt.capabilities.web_search).toBe("disabled");
    expect(data.providers.gpt.backup.capabilities.web_search).toBe("disabled");
  });
});
