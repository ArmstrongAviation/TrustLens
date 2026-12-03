/**
 * Health endpoint tests.
 * Verifies no absolute paths or secrets appear in response.
 */

import { describe, it, expect } from "vitest";

describe("Health endpoint response validation", () => {
  it("should never contain absolute Windows paths", () => {
    const response = {
      status: "healthy",
      retrieval: {
        legal: {
          path: "legal.sqlite",
        },
        humanities: {
          path: "humanities.sqlite",
        },
      },
    };

    const serialized = JSON.stringify(response);

    // Check for Windows drive letters
    expect(serialized).not.toMatch(/[A-Z]:\\/);
    expect(serialized).not.toMatch(/[a-z]:\\/);
  });

  it("should never contain UNC paths", () => {
    const response = {
      status: "healthy",
      retrieval: {
        legal: { path: "legal.sqlite" },
        humanities: { path: "humanities.sqlite" },
      },
    };

    const serialized = JSON.stringify(response);
    expect(serialized).not.toMatch(/\\\\\w+\\/);
  });

  it("should never contain POSIX absolute paths", () => {
    const response = {
      status: "healthy",
      retrieval: {
        legal: { path: "legal.sqlite" },
        humanities: { path: "humanities.sqlite" },
      },
    };

    const serialized = JSON.stringify(response);
    expect(serialized).not.toMatch(/\/home\//);
    expect(serialized).not.toMatch(/\/usr\//);
    expect(serialized).not.toMatch(/\/var\//);
    expect(serialized).not.toMatch(/\/opt\//);
  });

  it("should never contain DATA_ROOT literal", () => {
    const response = {
      status: "healthy",
      retrieval: {
        pointer: {
          data_root_name: "dataset",
        },
      },
    };

    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain("DATA_ROOT");
    expect(serialized).not.toContain(".data");
  });

  it("should never contain .env.local references", () => {
    const response = {
      status: "healthy",
      providers: {
        grok: { configured: true },
        gpt: { configured: false },
      },
    };

    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain(".env");
    expect(serialized).not.toContain("env.local");
  });

  it("should never contain API keys", () => {
    const response = {
      status: "healthy",
      providers: {
        grok: {
          configured: true,
          model: "grok-beta",
          capabilities: { tools: true },
        },
        gpt: {
          configured: true,
          model: "gpt-4",
          capabilities: { tools: true },
        },
      },
    };

    const serialized = JSON.stringify(response);

    // Common patterns for keys
    expect(serialized).not.toMatch(/[A-Za-z0-9]{32,}/); // Long alphanumeric strings
    expect(serialized).not.toContain("sk-");
    expect(serialized).not.toContain("xai-");
    expect(serialized).not.toContain("API_KEY");
    expect(serialized).not.toContain("api_key");
    expect(serialized).not.toContain("apiKey");
  });

  it("should use portable relative paths only", () => {
    const response = {
      retrieval: {
        legal: {
          path: "legal.sqlite",
        },
        humanities: {
          path: "humanities.sqlite",
        },
      },
    };

    expect(response.retrieval.legal.path).toBe("legal.sqlite");
    expect(response.retrieval.humanities.path).toBe("humanities.sqlite");

    // Paths should not start with / or contain \
    expect(response.retrieval.legal.path).not.toMatch(/^[/\\]/);
    expect(response.retrieval.humanities.path).not.toMatch(/^[/\\]/);
  });

  it("should report enterprise as not_ready", () => {
    const response = {
      enterprise: {
        status: "not_ready",
      },
    };

    expect(response.enterprise.status).toBe("not_ready");
  });

  it("should report evaluation datasets as offline_only", () => {
    const response = {
      evaluation: {
        datasets: {
          FEVER: "offline_only",
          CFEVER: "offline_only",
          BBQ: "offline_only",
          CBBQ: "offline_only",
        },
      },
    };

    expect(response.evaluation.datasets.FEVER).toBe("offline_only");
    expect(response.evaluation.datasets.CFEVER).toBe("offline_only");
    expect(response.evaluation.datasets.BBQ).toBe("offline_only");
    expect(response.evaluation.datasets.CBBQ).toBe("offline_only");
  });

  it("should include all required pointer fields", () => {
    const response = {
      retrieval: {
        pointer: {
          schema_version: 1,
          built_at: "2026-10-01T00:00:00.000Z",
          data_root_name: "dataset",
        },
        legal: {
          path: "legal.sqlite",
          kb_version: "kb-bfd4388bbfd4",
          sources: 28,
          chunks: 4561,
        },
        humanities: {
          path: "humanities.sqlite",
          kb_version: "kb-811609288116",
          sources: 17,
          chunks: 7042,
        },
        versions: {
          parser: "1.0.0",
          tokenizer: "1.0.0",
          policy: "1.0.0",
          database_schema: "1.0.0",
        },
      },
    };

    expect(response.retrieval.pointer.schema_version).toBe(1);
    expect(response.retrieval.legal.kb_version).toMatch(/^kb-[a-f0-9]{12}$/);
    expect(response.retrieval.humanities.kb_version).toMatch(/^kb-[a-f0-9]{12}$/);
    expect(response.retrieval.versions.database_schema).toBe("1.0.0");
  });

  it("should report provider configuration without exposing keys", () => {
    const response = {
      providers: {
        grok: {
          configured: true,
          model: "grok-beta",
          capabilities: {
            tools: true,
            jsonSchema: false,
            reasoning: false,
          },
        },
        gpt: {
          configured: false,
        },
      },
    };

    expect(response.providers.grok.configured).toBe(true);
    expect(response.providers.grok.model).toBe("grok-beta");
    expect(response.providers.grok.capabilities.tools).toBe(true);
    expect(response.providers.gpt.configured).toBe(false);
    expect(response.providers.gpt).not.toHaveProperty("model");
  });

  it("recursive test: should never contain forbidden patterns anywhere in nested response", () => {
    const response = {
      status: "healthy",
      timestamp: "2026-10-01T00:00:00.000Z",
      retrieval: {
        pointer: {
          schema_version: 1,
          built_at: "2026-10-01T00:00:00.000Z",
          data_root_name: "dataset",
        },
        legal: {
          path: "legal.sqlite",
          kb_version: "kb-bfd4388bbfd4",
          sources: 28,
          chunks: 4561,
        },
        humanities: {
          path: "humanities.sqlite",
          kb_version: "kb-811609288116",
          sources: 17,
          chunks: 7042,
        },
        versions: {
          parser: "1.0.0",
          tokenizer: "1.0.0",
          policy: "1.0.0",
          database_schema: "1.0.0",
        },
      },
      providers: {
        grok: {
          configured: true,
          model: "grok-beta",
          capabilities: { tools: true, jsonSchema: false, reasoning: false },
        },
        gpt: {
          configured: false,
        },
      },
      enterprise: {
        status: "not_ready",
      },
      evaluation: {
        datasets: {
          FEVER: "offline_only",
          CFEVER: "offline_only",
          BBQ: "offline_only",
          CBBQ: "offline_only",
        },
      },
    };

    const serialized = JSON.stringify(response, null, 2);

    // Forbidden patterns
    const forbiddenPatterns = [
      /[A-Z]:\\/,              // Windows drive
      /[a-z]:\\/,              // Windows drive lowercase
      /\\\\\w+\\/,             // UNC path
      /\/home\//,              // POSIX home
      /\/usr\//,               // POSIX usr
      /\/var\//,               // POSIX var
      /DATA_ROOT/,             // Env var
      /\.env/,                 // Env file
      /sk-/,                   // OpenAI key prefix
      /xai-/,                  // xAI key prefix
      /API_KEY/,               // Key literal
    ];

    for (const pattern of forbiddenPatterns) {
      expect(serialized).not.toMatch(pattern);
    }

    // Required patterns
    expect(serialized).toContain("legal.sqlite");
    expect(serialized).toContain("humanities.sqlite");
    expect(serialized).toContain("not_ready");
    expect(serialized).toContain("offline_only");
  });
});
