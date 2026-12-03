import { syntheticSecretExamples } from "@/review/secretScanner";
/**
 * Bias review API tests for M5.
 * Tests request validation, secret detection, provider configuration,
 * finding verification, and payload security.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { POST as biasReviewPost } from "@/app/api/bias-review/route";
import { NextRequest } from "next/server";
import * as gptModule from "@/providers/gpt";

describe("POST /api/bias-review - request validation", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.API_BASE_URL = "https://api.example.com";
    process.env.OPENAI_MODEL_NAME = "gpt-4o";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("rejects request with missing code field", async () => {
    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        programmingLanguage: "typescript",
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.status).toBe("error");
    expect(data.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects code longer than 40,000 characters", async () => {
    const longCode = "x".repeat(40001);

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: longCode,
        programmingLanguage: "typescript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.status).toBe("error");
    expect(data.error.code).toBe("VALIDATION_ERROR");
  });

  it("accepts valid request with all fields", async () => {
    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: "function test() { return 42; }",
        programmingLanguage: "javascript",
        productContext: "E-commerce checkout",
        targetUsers: "Global users",
      }),
    });

    const response = await biasReviewPost(req);

    // Should not be 400 validation error
    expect(response.status).not.toBe(400);
  });

  it("accepts minimal valid request", async () => {
    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: "console.log('test');",
        programmingLanguage: null,
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);

    expect(response.status).not.toBe(400);
  });
});

describe("POST /api/bias-review - secret detection", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-openai-key";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("detects AWS keys and returns SECRET_DETECTED", async () => {
    const codeWithSecret = `const config = {
  awsAccessKey: "${syntheticSecretExamples.aws}"
}`;

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.status).toBe("error");
    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings).toBeDefined();
    expect(data.error.details.masked_findings[0].type).toBe("aws_access_key");
  });

  it("detects OpenAI keys and returns masked line info", async () => {
    const codeWithSecret = `const key = "${syntheticSecretExamples.openai}";`;

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].line).toBe(1);
    expect(data.error.details.masked_findings[0].masked).toContain("openai_key detected");
    // Must NOT contain the actual secret
    expect(JSON.stringify(data)).not.toContain(syntheticSecretExamples.openai);
  });

  it("detects GitHub tokens", async () => {
    const codeWithSecret = `token = "${syntheticSecretExamples.githubPersonal}"`;

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "python",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].type).toBe("github_token");
  });

  it("detects xAI keys", async () => {
    const codeWithSecret = `XAI_KEY = "${syntheticSecretExamples.xai}"`;

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].type).toBe("xai_key");
  });

  it("detects Slack tokens", async () => {
    const codeWithSecret = `SLACK = "${syntheticSecretExamples.slackBot}"`;

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].type).toBe("slack_token");
  });

  it("detects Google API keys", async () => {
    const codeWithSecret = `const key = "${syntheticSecretExamples.google}"`;

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].type).toBe("google_api_key");
  });

  it("detects JWT tokens", async () => {
    const codeWithSecret = `token = "${syntheticSecretExamples.jwt}"`;

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].type).toBe("jwt");
  });

  it("detects password assignments", async () => {
    const codeWithSecret = 'password = "SuperSecret123"';

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "python",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].type).toBe("password_assignment");
  });

  it("detects credential URLs", async () => {
    const codeWithSecret = 'url = "https://user:pass123@api.example.com"';

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "python",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].type).toBe("credential_url");
  });

  it("detects private keys", async () => {
    const codeWithSecret = "-----BEGIN RSA PRIVATE KEY-----";

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "text",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    expect(data.error.details.masked_findings[0].type).toBe("private_key");
  });

  it("never sends secret-containing code to provider", async () => {
    const codeWithSecret = `const key = "${syntheticSecretExamples.aws}";`;

    // Mock the GPT adapter to ensure it's never called
    const createTurnSpy = vi.spyOn(gptModule.GPTAdapter.prototype, "createTurn");

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: codeWithSecret,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.error.code).toBe("SECRET_DETECTED");
    // Provider should NEVER be called when secrets are detected
    expect(createTurnSpy).not.toHaveBeenCalled();
  });
});

describe("POST /api/bias-review - missing provider configuration", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns configuration_error when OpenAI key not configured", async () => {
    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: "function test() {}",
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.status).toBe("configuration_error");
    expect(data.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(data.error.message).toContain("OpenAI");
    expect(data.error.details.provider).toBe("gpt");
    expect(data.error.details.required_env).toBe("OPENAI_API_KEY");
  });

  it("never fabricates findings when provider unavailable", async () => {
    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: "const x = 1;",
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.status).toBe("configuration_error");
    // Must not have findings field
    expect(data.findings).toBeUndefined();
  });
});

describe("POST /api/bias-review - evaluation dataset notes", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("includes required evaluation dataset notes", async () => {
    const mockResponse = {
      overall_assessment: "No issues found",
      findings: [],
      limitations: [],
    };

    // Mock successful provider response
    vi.spyOn(gptModule.GPTAdapter.prototype, "createTurn").mockResolvedValue({
      output: [],
      text: JSON.stringify(mockResponse),
      functionCall: null,
      truncated: false,
      refusal: null,
      usage: null,
    });

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: "const x = 1;",
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.evaluation_dataset_notes).toBeDefined();
    expect(data.evaluation_dataset_notes).toContain("FEVER, CFEVER, BBQ, and CBBQ are offline-only evaluation datasets.");
    expect(data.evaluation_dataset_notes).toContain("They are not legal evidence.");
    expect(data.evaluation_dataset_notes).toContain("A low benchmark score does not prove that code is unbiased.");
  });
});
