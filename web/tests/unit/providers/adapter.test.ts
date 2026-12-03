/**
 * Tests for provider adapter and API interactions.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { callProvider, buildLocalRetrievalTool, ProviderError } from "@/providers/adapter";
import { ProviderConfigurationError } from "@/providers/config";
import type { ProviderConfig } from "@/providers/config";

describe("Provider adapter", () => {
  const mockConfig: ProviderConfig = {
    name: "grok",
    apiKey: "test-key-123",
    modelName: "grok-beta",
    apiBaseUrl: "https://api.test.com/v1",
    capabilities: {
      structured_output: true,
      tool_calls: true,
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => vi.restoreAllMocks());

  describe("buildLocalRetrievalTool", () => {
    it("returns exactly one tool with correct structure", () => {
      const tool = buildLocalRetrievalTool();

      expect(tool.type).toBe("function");
      expect(tool.function.name).toBe("search_local_legal_knowledge_base");
      expect(tool.function.description).toBeTruthy();
      expect(tool.function.parameters).toHaveProperty("type", "object");
      expect(tool.function.parameters).toHaveProperty("properties");
    });

    it("tool has query parameter", () => {
      const tool = buildLocalRetrievalTool();
      const params = tool.function.parameters as any;

      expect(params.properties).toHaveProperty("query");
      expect(params.properties.query.type).toBe("string");
      expect(params.required).toContain("query");
    });

    it("tool has required nullable jurisdiction parameter", () => {
      const tool = buildLocalRetrievalTool();
      const params = tool.function.parameters as any;

      expect(params.properties).toHaveProperty("jurisdiction");
      expect(params.properties.jurisdiction.type).toEqual(["string", "null"]);
      expect(params.required).toContain("jurisdiction");
    });

    it("tool does not have web search or search_parameters", () => {
      const tool = buildLocalRetrievalTool();
      const params = tool.function.parameters as any;

      expect(params.properties).not.toHaveProperty("web_search");
      expect(params.properties).not.toHaveProperty("search_parameters");
    });

    it("uses the strict frozen search schema", () => {
      const tool = buildLocalRetrievalTool();
      const params = tool.function.parameters as any;

      expect(params.additionalProperties).toBe(false);
      expect(params.required).toEqual([
        "query",
        "jurisdiction",
        "claim_date",
        "source_ids",
        "document_types",
        "max_results",
        "search_mode",
        "search_reason",
      ]);
    });
  });

  describe("callProvider - configuration errors", () => {
    it("throws ProviderConfigurationError when apiKey is null", async () => {
      const config = { ...mockConfig, apiKey: null };

      await expect(
        callProvider(config, {
          model: "grok-beta",
          messages: [{ role: "user", content: "test" }],
        })
      ).rejects.toThrow(ProviderConfigurationError);
    });

    it("throws ProviderConfigurationError with correct provider name", async () => {
      const config = { ...mockConfig, apiKey: null };

      try {
        await callProvider(config, {
          model: "grok-beta",
          messages: [{ role: "user", content: "test" }],
        });
        expect.fail("Should have thrown");
      } catch (e: any) {
        expect(e.provider).toBe("grok");
        expect(e.reason).toContain("API key");
      }
    });
  });

  describe("callProvider - request payload", () => {
    it("uses store:false when specified", async () => {
      const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            id: "test-1",
            model: "grok-beta",
            status: "completed",
            output: [{ type: "message", content: [{ type: "output_text", text: "test response" }] }],
          }),
          { status: 200 }
        )
      );

      await callProvider(
        mockConfig,
        {
          model: "grok-beta",
          messages: [{ role: "user", content: "test" }],
          store: false,
        },
        5000
      );

      const callArgs = fetchSpy.mock.calls[0];
      const body = JSON.parse(callArgs[1]?.body as string);
      expect(body.store).toBe(false);
    });

    it("sends correct Authorization header", async () => {
      const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            id: "test-1",
            model: "grok-beta",
            status: "completed",
            output: [{ type: "message", content: [{ type: "output_text", text: "test" }] }],
          }),
          { status: 200 }
        )
      );

      await callProvider(
        mockConfig,
        {
          model: "grok-beta",
          messages: [{ role: "user", content: "test" }],
        },
        5000
      );

      const callArgs = fetchSpy.mock.calls[0];
      const headers = callArgs[1]?.headers as any;
      expect(headers.Authorization).toBe("Bearer test-key-123");
    });

    it("posts to correct endpoint", async () => {
      const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            id: "test-1",
            model: "grok-beta",
            status: "completed",
            output: [{ type: "message", content: [{ type: "output_text", text: "test" }] }],
          }),
          { status: 200 }
        )
      );

      await callProvider(
        mockConfig,
        {
          model: "grok-beta",
          messages: [{ role: "user", content: "test" }],
        },
        5000
      );

      const callArgs = fetchSpy.mock.calls[0];
      expect(callArgs[0]).toBe("https://api.test.com/v1/responses");
    });
  });

  describe("callProvider - error handling", () => {
    it("throws ProviderError on timeout", async () => {
      const abortError = new Error("This operation was aborted");
      abortError.name = "AbortError";

      vi.spyOn(global, "fetch").mockRejectedValue(abortError);

      await expect(
        callProvider(
          mockConfig,
          {
            model: "grok-beta",
            messages: [{ role: "user", content: "test" }],
          },
          100
        )
      ).rejects.toThrow(ProviderError);
    });

    it("throws ProviderError with timeout code", async () => {
      const abortError = new Error("This operation was aborted");
      abortError.name = "AbortError";

      vi.spyOn(global, "fetch").mockRejectedValue(abortError);

      try {
        await callProvider(
          mockConfig,
          {
            model: "grok-beta",
            messages: [{ role: "user", content: "test" }],
          },
          100
        );
        expect.fail("Should have thrown");
      } catch (e: any) {
        expect(e.code).toBe("timeout");
        expect(e.provider).toBe("grok");
      }
    });

    it("throws ProviderError on malformed JSON response", async () => {
      vi.spyOn(global, "fetch").mockResolvedValue(new Response("not json", { status: 200 }));

      await expect(
        callProvider(mockConfig, {
          model: "grok-beta",
          messages: [{ role: "user", content: "test" }],
        })
      ).rejects.toThrow();
    });

    it("throws ProviderError when output array is empty", async () => {
      vi.spyOn(global, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            id: "test-1",
            model: "grok-beta",
            status: "completed",
            output: [],
          }),
          { status: 200 }
        )
      );

      try {
        await callProvider(mockConfig, {
          model: "grok-beta",
          messages: [{ role: "user", content: "test" }],
        });
        expect.fail("Should have thrown");
      } catch (e: any) {
        expect(e).toBeInstanceOf(ProviderError);
        expect(e.code).toBe("malformed_response");
      }
    });

    it("throws ProviderError on HTTP error status", async () => {
      vi.spyOn(global, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), { status: 429 })
      );

      try {
        await callProvider(mockConfig, {
          model: "grok-beta",
          messages: [{ role: "user", content: "test" }],
        });
        expect.fail("Should have thrown");
      } catch (e: any) {
        expect(e).toBeInstanceOf(ProviderError);
        expect(e.code).toBe("http_429");
      }
    });
  });

  describe("callProvider - successful responses", () => {
    it("returns parsed response on success", async () => {
      vi.spyOn(global, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            id: "test-1",
            model: "grok-beta",
            status: "completed",
            output: [{ type: "message", content: [{ type: "output_text", text: "Hello!" }] }],
            usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
          }),
          { status: 200 }
        )
      );

      const result = await callProvider(mockConfig, {
        model: "grok-beta",
        messages: [{ role: "user", content: "Hi" }],
      });

      expect(result.id).toBe("test-1");
      expect(result.choices[0].message.content).toBe("Hello!");
      expect(result.usage?.total_tokens).toBe(15);
    });

    it("handles tool_calls in response", async () => {
      vi.spyOn(global, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            id: "test-1",
            model: "grok-beta",
            status: "completed",
            output: [{
              type: "function_call", id: "fc_1", call_id: "call_1",
              name: "search_local_legal_knowledge_base", arguments: '{"query":"test"}',
            }],
          }),
          { status: 200 }
        )
      );

      const result = await callProvider(mockConfig, {
        model: "grok-beta",
        messages: [{ role: "user", content: "search test" }],
        tools: [buildLocalRetrievalTool()],
      });

      expect(result.choices[0].finish_reason).toBe("tool_calls");
      expect(result.choices[0].message.tool_calls).toBeDefined();
      expect(result.choices[0].message.tool_calls![0].function.name).toBe("search_local_legal_knowledge_base");
    });
  });
});
