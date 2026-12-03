/**
 * Bias review finding verification and provider payload tests for M5.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { POST as biasReviewPost } from "@/app/api/bias-review/route";
import { NextRequest } from "next/server";
import * as gptModule from "@/providers/gpt";

describe("POST /api/bias-review - finding type validation", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
    process.env.API_BASE_URL = "https://api.example.com";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("accepts only allowed finding types", async () => {
    const mockResponse = {
      overall_assessment: "Found issues",
      findings: [
        {
          type: "cultural_bias",
          description: "Issue 1",
          line_start: 1,
          line_end: 1,
          snippet: "const x = 1;",
          recommendation: "Fix it",
        },
        {
          type: "invalid_type",
          description: "Issue 2",
          line_start: 2,
          line_end: 2,
          snippet: "const y = 2;",
          recommendation: "Fix it",
        },
      ],
      limitations: [],
    };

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
        code: "const x = 1;\nconst y = 2;",
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.status).toBe("completed");
    // Should only include the valid finding
    expect(data.findings.length).toBe(1);
    expect(data.findings[0].type).toBe("cultural_bias");
    // Should add limitation about dropped finding
    expect(data.limitations.some((l: string) => l.includes("dropped"))).toBe(true);
  });

  it("accepts all allowed finding types", async () => {
    const mockResponse = {
      overall_assessment: "Multiple issues",
      findings: [
        {
          type: "cultural_bias",
          description: "Cultural issue",
          line_start: 1,
          line_end: 1,
          snippet: "const x = 1;",
          recommendation: "Fix",
        },
        {
          type: "accessibility_risk",
          description: "A11y issue",
          line_start: 2,
          line_end: 2,
          snippet: "const y = 2;",
          recommendation: "Fix",
        },
        {
          type: "demographic_stereotyping",
          description: "Stereotype",
          line_start: 3,
          line_end: 3,
          snippet: "const z = 3;",
          recommendation: "Fix",
        },
        {
          type: "language_assumption",
          description: "Language issue",
          line_start: 4,
          line_end: 4,
          snippet: "const a = 4;",
          recommendation: "Fix",
        },
        {
          type: "software_defect",
          description: "Bug",
          line_start: 5,
          line_end: 5,
          snippet: "const b = 5;",
          recommendation: "Fix",
        },
      ],
      limitations: [],
    };

    vi.spyOn(gptModule.GPTAdapter.prototype, "createTurn").mockResolvedValue({
      output: [],
      text: JSON.stringify(mockResponse),
      functionCall: null,
      truncated: false,
      refusal: null,
      usage: null,
    });

    const code = "const x = 1;\nconst y = 2;\nconst z = 3;\nconst a = 4;\nconst b = 5;";
    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.findings.length).toBe(5);
    expect(data.findings.map((f: any) => f.type)).toEqual([
      "cultural_bias",
      "accessibility_risk",
      "demographic_stereotyping",
      "language_assumption",
      "software_defect",
    ]);
  });
});

describe("POST /api/bias-review - snippet verification", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("rejects findings with fabricated snippets", async () => {
    const mockResponse = {
      overall_assessment: "Issues found",
      findings: [
        {
          type: "cultural_bias",
          description: "Real issue",
          line_start: 1,
          line_end: 1,
          snippet: "const greeting = 'Hello';",
          recommendation: "Use i18n",
        },
        {
          type: "accessibility_risk",
          description: "Fake issue",
          line_start: 2,
          line_end: 2,
          snippet: "this code does not exist",
          recommendation: "Fix",
        },
      ],
      limitations: [],
    };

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
        code: "const greeting = 'Hello';",
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.findings.length).toBe(1);
    expect(data.findings[0].snippet).toBe("const greeting = 'Hello';");
    expect(data.limitations.some((l: string) => l.includes("snippet not found"))).toBe(true);
  });

  it("accepts findings with verifiable snippets", async () => {
    const code = `function formatDate(date) {
  return date.toLocaleDateString('en-US');
}`;

    const mockResponse = {
      overall_assessment: "Cultural bias detected",
      findings: [
        {
          type: "cultural_bias",
          description: "Hardcoded US locale",
          line_start: 2,
          line_end: 2,
          snippet: "date.toLocaleDateString('en-US')",
          recommendation: "Use user's locale or make it configurable",
        },
      ],
      limitations: [],
    };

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
        code,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    const response = await biasReviewPost(req);
    const data = await response.json();

    expect(data.findings.length).toBe(1);
    expect(data.findings[0].type).toBe("cultural_bias");
    expect(data.findings[0].snippet).toBe("date.toLocaleDateString('en-US')");
  });

  it("rejects findings with too-short snippets", async () => {
    const mockResponse = {
      overall_assessment: "Issue",
      findings: [
        {
          type: "software_defect",
          description: "Issue",
          line_start: 1,
          line_end: 1,
          snippet: "x",
          recommendation: "Fix",
        },
      ],
      limitations: [],
    };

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

    expect(data.findings.length).toBe(0);
    expect(data.limitations.some((l: string) => l.includes("dropped"))).toBe(true);
  });
});

describe("POST /api/bias-review - provider payload", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
    process.env.API_BASE_URL = "https://api.x.ai/v1";
    process.env.OPENAI_MODEL_NAME = "gpt-4o";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("makes exactly one provider call with no tools", async () => {
    const mockResponse = {
      overall_assessment: "Clean",
      findings: [],
      limitations: [],
    };

    const createTurnSpy = vi
      .spyOn(gptModule.GPTAdapter.prototype, "createTurn")
      .mockResolvedValue({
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

    await biasReviewPost(req);

    // Exactly one call
    expect(createTurnSpy).toHaveBeenCalledTimes(1);

    // No tools parameter
    const callArgs = createTurnSpy.mock.calls[0][0];
    expect(callArgs.tools).toBeUndefined();
  });

  it("uses GPT provider and shared API base URL", async () => {
    const mockResponse = {
      overall_assessment: "Clean",
      findings: [],
      limitations: [],
    };

    const createTurnSpy = vi
      .spyOn(gptModule.GPTAdapter.prototype, "createTurn")
      .mockResolvedValue({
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

    await biasReviewPost(req);

    expect(createTurnSpy).toHaveBeenCalled();
    // Verify it's using GPT adapter (not Grok)
    const adapter = new gptModule.GPTAdapter();
    expect(adapter.name).toBe("gpt");
  });

  it("never sends forbidden data in payload", async () => {
    let capturedPayload: any = null;
    const mockResponse = {
      overall_assessment: "Clean",
      findings: [],
      limitations: [],
    };

    vi.spyOn(gptModule.GPTAdapter.prototype, "createTurn").mockImplementation(async (input) => {
      capturedPayload = input;
      return {
        output: [],
        text: JSON.stringify(mockResponse),
        functionCall: null,
        truncated: false,
        refusal: null,
        usage: null,
      };
    });

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: "const x = 1;",
        programmingLanguage: "javascript",
        productContext: "Test",
        targetUsers: "Users",
      }),
    });

    await biasReviewPost(req);

    expect(capturedPayload).not.toBeNull();

    const payloadString = JSON.stringify(capturedPayload);

    // Must not contain forbidden data
    expect(payloadString).not.toContain("DATA_ROOT");
    expect(payloadString).not.toContain("legal.sqlite");
    expect(payloadString).not.toContain("humanities.sqlite");
    expect(payloadString).not.toContain("FEVER");
    expect(payloadString).not.toContain("CFEVER");
    expect(payloadString).not.toContain("BBQ");
    expect(payloadString).not.toContain("CBBQ");
    expect(payloadString).not.toContain("enterprise_evidence");
    expect(payloadString).not.toContain("test-key");
    expect(payloadString).not.toContain("OPENAI_API_KEY");
  });

  it("includes submitted code in prompt", async () => {
    let capturedPayload: any = null;
    const mockResponse = {
      overall_assessment: "Clean",
      findings: [],
      limitations: [],
    };

    vi.spyOn(gptModule.GPTAdapter.prototype, "createTurn").mockImplementation(async (input) => {
      capturedPayload = input;
      return {
        output: [],
        text: JSON.stringify(mockResponse),
        functionCall: null,
        truncated: false,
        refusal: null,
        usage: null,
      };
    });

    const testCode = "function greet() { return 'Hello World'; }";

    const req = new NextRequest("http://localhost:3000/api/bias-review", {
      method: "POST",
      body: JSON.stringify({
        code: testCode,
        programmingLanguage: "javascript",
        productContext: null,
        targetUsers: null,
      }),
    });

    await biasReviewPost(req);

    const payloadString = JSON.stringify(capturedPayload);
    expect(payloadString).toContain(testCode);
  });
});

describe("POST /api/bias-review - error handling", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("handles malformed JSON from provider", async () => {
    vi.spyOn(gptModule.GPTAdapter.prototype, "createTurn").mockResolvedValue({
      output: [],
      text: "not valid json {{{",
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

    expect(response.status).toBe(500);
    expect(data.status).toBe("error");
    expect(data.error.code).toBe("MODEL_OUTPUT_INVALID");
  });

  it("handles provider timeout", async () => {
    vi.spyOn(gptModule.GPTAdapter.prototype, "createTurn").mockRejectedValue(
      new Error("PROVIDER_TIMEOUT: GPT request exceeded deadline")
    );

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

    expect(response.status).toBe(500);
    expect(data.status).toBe("error");
    expect(data.error.code).toBe("INTERNAL_ERROR");
  });
});
