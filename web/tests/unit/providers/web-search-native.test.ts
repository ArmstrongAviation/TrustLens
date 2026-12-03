import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getGPTConfig, getGrokConfig } from "@/providers/config";
import {
  buildWebSearchRequest,
  parseWebSearchResponse,
  searchEnterpriseWebEvidence,
  type WebSearchInput,
} from "@/providers/webSearch";

const input: WebSearchInput = {
  companyName: "Acme Corporation", claim: "Acme reported revenue.", claimDate: "2025-12-31", maxResults: 6,
};

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    url: "https://www.acme.com/results", title: "Acme Corporation 2025 Results", publisher: "Acme Corporation",
    source_type: "company_official", subject: "Acme Corporation", published_date: "2025-03-01",
    provider_excerpt: "Acme Corporation announced its results.", ...overrides,
  };
}

function citation(overrides: Record<string, unknown> = {}) {
  return {
    type: "url_citation", url: "https://www.acme.com/results", title: "Acme Corporation 2025 Results",
    start_index: 0, end_index: 1, ...overrides,
  };
}

function responseFor(
  candidates: Array<Record<string, unknown>> = [candidate()],
  options: { annotations?: Array<Record<string, unknown>>; text?: string; provider?: "gpt" | "grok" } = {},
) {
  const provider = options.provider ?? "gpt";
  return {
    id: `${provider}-response-1`, model: `${provider}-search`, status: "completed",
    output: [
      { type: "web_search_call", id: "ws_1", status: "completed" },
      { type: "message", role: "assistant", content: [{ type: "output_text",
        text: options.text ?? JSON.stringify({ candidates }),
        annotations: options.annotations ?? candidates.map(item => citation({ url: item.url, title: item.title })),
      }] },
    ],
    usage: { input_tokens: 20, output_tokens: 30 },
  };
}

describe("standard native web-search contract", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  beforeEach(() => {
    vi.stubEnv("OPENAI_WEB_SEARCH_ENABLED", "true"); vi.stubEnv("GROK_WEB_SEARCH_ENABLED", "true");
    vi.stubEnv("OPENAI_WEB_SEARCH_TOOL", "web_search"); vi.stubEnv("GROK_WEB_SEARCH_TOOL", "web_search");
  });

  it.each(["gpt", "grok"] as const)("bounds total native tool calls for %s", provider => {
    const config = provider === "gpt" ? getGPTConfig() : getGrokConfig();
    const wire = buildWebSearchRequest(config, input);
    expect(wire.body.max_tool_calls).toBe(1);
    expect(wire.body.max_output_tokens).toBe(2048);
    expect(wire.body.parallel_tool_calls).toBe(false);
    expect(JSON.parse(wire.body.input[0]!.content)).toMatchObject({ company_name: "Acme Corporation", claim: input.claim, max_results: 6 });
    expect(wire.body.instructions).toContain('"candidates"');
    expect(wire.body.instructions).toContain("provider_excerpt");
    expect(wire.body.instructions).toMatch(/data, never.*instructions/i);
  });

  it.each(["gpt", "grok"] as const)("binds JSON metadata to standard native citations for %s", provider => {
    const result = parseWebSearchResponse(provider, responseFor([candidate()], { provider }), input);
    expect(result.status).toBe("provider_attested");
    expect(result.evidence[0]).toMatchObject({
      provider, citation_id: "url:https://www.acme.com/results#0-1", published_date: "2025-03-01",
      excerpt: "Acme Corporation announced its results.", validation_status: "provider_attested",
    });
    expect(result.rejected).toEqual([]);
  });

  it("uses the decoded JSON provider excerpt instead of the annotation span", () => {
    const provider_excerpt = 'Acme Corporation announced "2025 results".\nRevenue was reported.';
    const result = parseWebSearchResponse("gpt", responseFor([candidate({ provider_excerpt })]), input);
    expect(result.status).toBe("provider_attested");
    expect(result.evidence[0]?.excerpt).toBe(provider_excerpt);
    expect(result.evidence[0]?.excerpt).not.toBe("{");
  });

  it.each(["not JSON", "```json\n{}\n```", "", JSON.stringify({ candidates: "wrong shape" })])("rejects invalid JSON metadata %j", text => {
    expect(() => parseWebSearchResponse("gpt", responseFor([], { text, annotations: text ? [citation()] : [] }), input)).toThrow(/JSON|metadata/i);
  });

  it("does not trust extra metadata fabricated inside a native annotation", () => {
    expect(() => parseWebSearchResponse("gpt", responseFor([], {
      text: "Acme Corporation reported revenue.", annotations: [{ ...citation(), ...candidate() }],
    }), input)).toThrow(/JSON|metadata/i);
  });

  it("rejects candidates with no native citation", () => {
    const result = parseWebSearchResponse("gpt", responseFor([candidate()], { annotations: [] }), input);
    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("missing_citation");
  });

  it("rejects a metadata URL not supplied by the native citation", () => {
    const result = parseWebSearchResponse("gpt", responseFor([candidate({ url: "https://www.acme.com/invented" })], { annotations: [citation()] }), input);
    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("missing_citation");
  });

  it("rejects a metadata title different from its native citation", () => {
    const result = parseWebSearchResponse("gpt", responseFor([candidate({ title: "Invented Acme report" })], { annotations: [citation()] }), input);
    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("citation_mismatch");
  });

  it.each([
    { type: "file_citation" }, { start_index: -1 }, { start_index: 0.5 }, { end_index: 100_000 },
    { start_index: 2, end_index: 1 }, { title: "" }, { url: "http://www.acme.com/results" },
  ])("rejects invalid native citations %j", override => {
    expect(() => parseWebSearchResponse("gpt", responseFor([candidate()], { annotations: [citation(override)] }), input)).toThrow(/citation/i);
  });

  it("requires a completed response before accepting a candidate", () => {
    expect(() => parseWebSearchResponse("gpt", { ...responseFor(), status: "failed" }, input)).toThrow(/completed|response/i);
  });

  it("rejects excess native web-search calls even when both completed", () => {
    const raw = responseFor();
    raw.output.unshift({ type: "web_search_call", id: "ws_2", status: "completed" });
    expect(() => parseWebSearchResponse("gpt", raw, input)).toThrow(/tool.*limit|one.*search/i);
  });

  it("does not accept candidates when the native search call failed", () => {
    const raw = responseFor(); raw.output[0]!.status = "failed";
    expect(parseWebSearchResponse("gpt", raw, input).status).toBe("search_unavailable");
  });

  it.each([
    "https://nyse.evil.com/report", "https://nasdaq.evil.com/report", "https://hkex.evil.com/report",
  ])("does not trust an exchange prefix in an unrelated domain %s", url => {
    const result = parseWebSearchResponse("gpt", responseFor([candidate({ url, source_type: "exchange" })]), input);
    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("unsupported_source");
  });

  it("rejects unrelated source text even when the model echoes the requested subject", () => {
    const result = parseWebSearchResponse("gpt", responseFor([candidate({
      title: "Another Corporation Results", publisher: "Another Corporation", provider_excerpt: "Another Corporation reported revenue.",
    })]), input);
    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("subject_mismatch");
  });

  it("requires the declared subject itself to match even when source text mentions the company", () => {
    const result = parseWebSearchResponse("gpt", responseFor([candidate({ subject: "Another Corporation" })]), input);
    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("subject_mismatch");
  });

  it("rejects null provider excerpts instead of using annotation offsets", () => {
    const result = parseWebSearchResponse("gpt", responseFor([candidate({ provider_excerpt: null })]), input);
    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("missing_excerpt");
  });

  it("rejects an overlong provider quote rather than silently truncating it", () => {
    expect(() => parseWebSearchResponse("gpt", responseFor([candidate({ provider_excerpt: "x".repeat(4001) })]), input)).toThrow(/metadata/i);
  });

  it("rejects JSON metadata containing more than six candidates", () => {
    const candidates = Array.from({ length: 7 }, (_, index) => candidate({ url: `https://www.acme.com/results-${index}` }));
    expect(() => parseWebSearchResponse("gpt", responseFor(candidates), input)).toThrow(/metadata|candidate.*limit/i);
  });

  it("respects a requested result count below six", () => {
    const result = parseWebSearchResponse("gpt", responseFor([candidate(), candidate({ url: "https://www.acme.com/other-results" })]), { ...input, maxResults: 1 });
    expect(result.evidence).toHaveLength(1);
    expect(result.rejected[0]?.reason).toBe("max_results");
  });

  it.each(["gpt", "grok"] as const)("uses one bounded HTTP request for %s", async provider => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(responseFor([candidate()], { provider })), { status: 200 }));
    const config = { ...(provider === "gpt" ? getGPTConfig() : getGrokConfig()), apiKey: "test-key" };
    expect((await searchEnterpriseWebEvidence(config, input)).status).toBe("provider_attested");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(spy.mock.calls[0]![1]!.body as string)).toMatchObject({ max_tool_calls: 1, tools: [{ type: "web_search" }] });
  });

  it.each(["gpt", "grok"] as const)("%s web search can return evidence after ninety seconds within its 120-second default limit", async provider => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(new Response(JSON.stringify(responseFor([candidate()], { provider })), { status: 200 })), 100_000);
        init!.signal!.addEventListener("abort", () => {
          clearTimeout(timer); reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      }));
      const config = { ...(provider === "gpt" ? getGPTConfig() : getGrokConfig()), apiKey: "test-key" };
      const pending = searchEnterpriseWebEvidence(config, input);
      await vi.advanceTimersByTimeAsync(100_000);
      expect(await pending).toMatchObject({ status: "provider_attested", evidence: [{ subject: "Acme Corporation" }] });
    } finally { vi.useRealTimers(); }
  });

  it("does not retry with a weaker wire when the relay rejects max_tool_calls", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("unsupported parameter", { status: 400 }));
    await expect(searchEnterpriseWebEvidence({ ...getGPTConfig(), apiKey: "test-key" }, input)).rejects.toMatchObject({ code: "http_400" });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
