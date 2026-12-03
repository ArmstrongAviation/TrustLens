import { afterEach, describe, expect, it, vi } from "vitest";
import type { RemoteEnterpriseEvidence } from "@/contracts/evidence";
import { getGPTConfig, getGrokConfig } from "@/providers/config";
import {
  buildWebSearchBody,
  buildWebSearchRequest,
  parseWebSearchResponse,
  searchEnterpriseWebEvidence,
  type WebSearchInput,
} from "@/providers/webSearch";
import { MAX_PROVIDER_RESPONSE_BYTES, postProviderJson, ProviderError } from "@/providers/transport";

const input: WebSearchInput = {
  companyName: "Acme Corporation",
  claim: "Acme Corporation reported 2025 revenue of 10 billion dollars.",
  claimDate: "2025-12-31",
  maxResults: 20,
  deadlineMs: Date.now() + 30_000,
};

function responseFor(
  candidates: Array<Record<string, unknown>>,
  text = "Acme Corporation reported its 2025 results.",
  provider: "gpt" | "grok" = "gpt",
) {
  const metadata = candidates.map(item => ({
    url: item.url ?? "https://www.acme.com/missing-citation",
    title: item.title,
    publisher: item.publisher ?? null,
    source_type: item.source_type,
    subject: item.subject,
    published_date: item.published_date ?? item.published_at ?? null,
    provider_excerpt: item.provider_excerpt === null ? null : item.excerpt ?? text,
  }));
  const annotations = candidates.filter(item => item.url).map(item => ({
    type: "url_citation",
    url: String(item.url).replace(/^http:/u, "https:"),
    title: item.title,
    start_index: 0,
    end_index: 1,
  }));
  return {
    id: `${provider}-response-1`,
    model: provider === "gpt" ? "gpt-search" : "grok-search",
    status: "completed",
    output: [
      { type: "web_search_call", id: "ws_1", status: "completed" },
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: JSON.stringify({ candidates: metadata }), annotations }],
      },
    ],
    usage: { input_tokens: 20, output_tokens: 30 },
  };
}

function citation(overrides: Record<string, unknown> = {}) {
  return {
    url: "https://www.acme.com/investors/2025-results",
    title: "Acme Corporation 2025 Results",
    publisher: "Acme Corporation",
    source_type: "company_official",
    subject: "Acme Corporation",
    published_date: "2025-03-01",
    start_index: 0,
    end_index: 43,
    ...overrides,
  };
}

describe("native provider web search", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  beforeEach(() => {
    vi.stubEnv("OPENAI_WEB_SEARCH_ENABLED", "true");
    vi.stubEnv("GROK_WEB_SEARCH_ENABLED", "true");
  });

  it("builds one provider-specific Responses web_search request without local tools", () => {
    const gpt = buildWebSearchRequest(getGPTConfig(), input);
    const grok = buildWebSearchRequest(getGrokConfig(), { ...input, maxResults: 6 });

    expect(gpt.url).toBe(`${getGPTConfig().apiBaseUrl}/responses`);
    expect(grok.url).toBe(`${getGrokConfig().apiBaseUrl}/responses`);
    expect(gpt.body.model).toBe(getGPTConfig().modelName);
    expect(grok.body.model).toBe(getGrokConfig().modelName);
    expect(gpt.body.tools).toEqual([{ type: "web_search" }]);
    expect(grok.body.tools).toEqual([{ type: "web_search" }]);
    expect(gpt.body.input).toHaveLength(1);
    expect(JSON.stringify(gpt.body.input)).toContain(input.companyName);
    expect(JSON.stringify(gpt.body.input)).toContain(input.claim);
    expect(gpt.body.store).toBe(false);
    expect(gpt.body.parallel_tool_calls).toBe(false);
    expect(gpt.body).not.toHaveProperty("search_local_legal_knowledge_base");
    expect(buildWebSearchBody(getGPTConfig(), input).tools).toEqual([{ type: "web_search" }]);
  });

  it("fails closed when a provider advertises an unknown native web-search tool", () => {
    expect(() => buildWebSearchRequest({
      ...getGPTConfig(),
      webSearchTool: "unknown_tool" as never,
    }, input)).toThrow(/web-search capability/i);
  });

  it("normalizes a cited first-party result as provider_attested remote evidence", () => {
    const result = parseWebSearchResponse("gpt", responseFor([citation()]), input);

    expect(result.status).toBe("provider_attested");
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject<Partial<RemoteEnterpriseEvidence>>({
      evidence_id: "gpt:url:https://www.acme.com/investors/2025-results#0-1",
      provider: "gpt",
      citation_id: "url:https://www.acme.com/investors/2025-results#0-1",
      url: "https://www.acme.com/investors/2025-results",
      title: "Acme Corporation 2025 Results",
      publisher: "Acme Corporation",
      source_type: "company_official",
      subject: "Acme Corporation",
      published_date: "2025-03-01",
      validation_status: "provider_attested",
    });
    expect(result.evidence[0]?.excerpt).toContain("Acme Corporation");
    expect(result.rejected).toHaveLength(0);
  });

  it("derives a stable internal citation ID from a native annotation without citation_id", () => {
    const raw = responseFor([citation({ citation_id: undefined })], "Acme Corporation reported its 2025 results.");
    const result = parseWebSearchResponse("gpt", raw, { ...input, claimDate: null });

    expect(result.status).toBe("provider_attested");
    expect(result.evidence[0]?.citation_id).toMatch(/^url:https:\/\/www\.acme\.com\//);
  });

  it("matches two-character CJK company names without treating them as empty subjects", () => {
    vi.stubEnv("WEB_SEARCH_OFFICIAL_DOMAINS", "baidu.com");
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({
        citation_id: "cn_1",
        url: "https://registry.gov/entities/baidu",
        title: "百度 2025 年度业绩",
        publisher: "百度",
        source_type: "government_registry",
        subject: "百度",
        published_date: "2025-03-01",
        excerpt: "百度公布 2025 年度业绩。",
      }),
    ], "百度公布 2025 年度业绩。"), { ...input, companyName: "百度", claim: "百度公布 2025 年度业绩。" });

    expect(result.status).toBe("provider_attested");
    expect(result.evidence).toHaveLength(1);
  });

  it("matches the controlled Xiaomi aliases and official mi.com domain", () => {
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({
        url: "https://www.mi.com/investor/results",
        title: "Xiaomi Corporation 2025 Results",
        publisher: "Xiaomi Corporation",
        source_type: "company_official",
        subject: "小米集团",
        published_date: "2025-03-01",
        excerpt: "小米集团（Xiaomi Corporation）公布 2025 年度业绩。",
      }),
    ], "小米集团（Xiaomi Corporation）公布 2025 年度业绩。"), {
      ...input,
      companyName: "小米",
      claim: "小米公布 2025 年度业绩。",
    });

    expect(result.status).toBe("provider_attested");
    expect(result.evidence).toHaveLength(1);
  });

  it("does not let an unrelated company borrow Xiaomi's official domain", () => {
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({
        url: "https://www.mi.com/investor/results",
        title: "Acme Corporation 2025 Results",
        publisher: "Acme Corporation",
        subject: "Acme Corporation",
        excerpt: "Acme Corporation reported its 2025 results.",
      }),
    ]), input);

    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("unsupported_source");
  });

  it("accepts regulator, exchange, government registry and court originals", () => {
    const urls = [
      ["https://www.sec.gov/Archives/edgar/data/1/report.html", "regulator"],
      ["https://www.nyse.com/quote/XNYS:ACM", "exchange"],
      ["https://registry.gov/entities/acme", "government_registry"],
      ["https://court.gov/opinions/acme", "court"],
    ] as const;
    const annotations = urls.map(([url, source_type], index) => citation({
      citation_id: `cite_${index + 1}`,
      url,
      title: `Acme Corporation filing ${index + 1}`,
      publisher: source_type,
      source_type,
    }));
    const result = parseWebSearchResponse("grok", responseFor(annotations, undefined, "grok"), input);

    expect(result.status).toBe("provider_attested");
    expect(result.evidence.map(item => item.source_type)).toEqual([
      "regulator", "exchange", "government_registry", "court",
    ]);
  });

  it("rejects missing citations, unsupported sources, subject mismatches, bad dates, and non-HTTPS URLs", () => {
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({ citation_id: undefined, url: undefined, published_date: undefined }),
      citation({ citation_id: "bad-source", url: "https://random.example.net/article", title: "Unrelated company" }),
      citation({ citation_id: "bad-subject", title: "Another Corporation 2025 Results", publisher: "Another Corporation", excerpt: "Another Corporation reported its 2025 results." }),
      citation({ citation_id: "bad-date", url: "https://www.acme.com/future-results", published_date: "2026-01-01" }),
      citation({ citation_id: "bad-scheme", url: "http://www.acme.com/results" }),
    ]), input);

    expect(result.status).toBe("validation_failed");
    expect(result.evidence).toHaveLength(0);
    expect(result.rejected).toHaveLength(5);
    expect(result.rejected.map(item => item.reason)).toEqual(expect.arrayContaining([
      "missing_citation",
      "unsupported_source",
      "subject_mismatch",
      "date_after_claim",
      "non_https_url",
    ]));
  });

  it("rejects a missing JSON source excerpt without falling back to annotation text", () => {
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({ provider_excerpt: null }),
    ]), input);

    expect(result.status).toBe("validation_failed");
    expect(result.evidence).toHaveLength(0);
    expect(result.rejected[0]?.reason).toBe("missing_excerpt");
  });

  it("rejects spoofed registry, court, and company subdomains", () => {
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({ citation_id: "spoof-registry", url: "https://evilregistry.com/acme", title: "Acme filing" }),
      citation({ citation_id: "spoof-court", url: "https://courtwatch.example/acme", title: "Acme judgment" }),
      citation({ citation_id: "spoof-company", url: "https://acme.evil.com/results", title: "Acme results" }),
    ]), input);

    expect(result.status).toBe("validation_failed");
    expect(result.evidence).toHaveLength(0);
    expect(result.rejected.map(item => item.reason)).toEqual([
      "unsupported_source", "unsupported_source", "unsupported_source",
    ]);
  });

  it("rejects impossible publication dates instead of comparing strings", () => {
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({ citation_id: "bad-month", published_date: "2025-99-99" }),
      citation({ citation_id: "bad-day", published_date: "2025-02-31" }),
      citation({ citation_id: "garbage", published_date: "2025-01-01garbage" }),
    ]), input);

    expect(result.status).toBe("validation_failed");
    expect(result.rejected.map(item => item.reason)).toEqual([
      "invalid_date", "invalid_date", "invalid_date",
    ]);
  });

  it("normalizes a valid provider publication timestamp to a calendar date", () => {
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({ published_date: undefined, published_at: "2025-03-01T12:30:00Z" }),
    ]), { ...input, claimDate: null });

    expect(result.status).toBe("provider_attested");
    expect(result.evidence[0]?.published_date).toBe("2025-03-01");
  });

  it("rejects a citation with no publication date even when no claim date was supplied", () => {
    const result = parseWebSearchResponse("gpt", responseFor([
      citation({ published_date: undefined }),
    ]), { ...input, claimDate: null });

    expect(result.status).toBe("validation_failed");
    expect(result.rejected[0]?.reason).toBe("missing_date");
  });

  it("deduplicates URLs and never returns more than six candidates", () => {
    const annotations = Array.from({ length: 6 }, (_, index) => citation({
      citation_id: `cite_${index + 1}`,
      url: index === 0 || index === 1 ? "https://www.acme.com/investors/2025-results" :
        `https://www.acme.com/investors/2025-results-${index}`,
    }));
    const result = parseWebSearchResponse("gpt", responseFor(annotations), input);

    expect(result.evidence).toHaveLength(5);
    expect(new Set(result.evidence.map(item => item.url)).size).toBe(5);
    expect(result.rejected.some(item => item.reason === "duplicate_url")).toBe(true);
  });

  it("makes at most one provider request and returns provider usage", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      JSON.stringify(responseFor([citation()])),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    const result = await searchEnterpriseWebEvidence({ ...getGPTConfig(), apiKey: "test-key" }, input);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("provider_attested");
    expect(result.usage).toEqual({ input_tokens: 20, output_tokens: 30 });
    const body = JSON.parse(spy.mock.calls[0]?.[1]?.body as string);
    expect(body.tools).toEqual([{ type: "web_search" }]);
  });

  it("propagates a caller AbortSignal through provider transport", async () => {
    const controller = new AbortController();
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    }));
    const pending = postProviderJson(
      { ...getGPTConfig(), apiKey: "test-key" },
      "https://sub.scitrace.cc/responses",
      { model: "test", input: [], tools: [{ type: "web_search" }] },
      Date.now() + 30_000,
      controller.signal,
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject<Partial<ProviderError>>({ code: "aborted" });
  });

  it("rejects oversized provider responses before parsing the body", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      JSON.stringify({ payload: "x" }),
      { status: 200, headers: { "content-length": String(MAX_PROVIDER_RESPONSE_BYTES + 1) } },
    ));

    await expect(postProviderJson(
      { ...getGPTConfig(), apiKey: "test-key" },
      "https://sub.scitrace.cc/responses",
      { model: "test" },
      Date.now() + 30_000,
    )).rejects.toMatchObject<Partial<ProviderError>>({ code: "response_too_large" });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("bounds chunked provider responses and preserves the size error", async () => {
    const oversized = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_PROVIDER_RESPONSE_BYTES));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(oversized, { status: 200 }));

    await expect(postProviderJson(
      { ...getGPTConfig(), apiKey: "test-key" },
      "https://sub.scitrace.cc/responses",
      { model: "test" },
      Date.now() + 30_000,
    )).rejects.toMatchObject<Partial<ProviderError>>({ code: "response_too_large" });
  });

  it.each(["gpt", "grok"] as const)("rejects unknown native output types for %s", (provider) => {
    expect(() => parseWebSearchResponse(provider, {
      ...responseFor([citation()], undefined, provider),
      output: [{ type: "unknown_provider_output", value: "opaque" }],
    }, input)).toThrow(/Unexpected provider output|malformed/i);
  });

  it("rejects a relay response with too many output items", () => {
    const raw = responseFor([citation()]);
    raw.output = Array.from({ length: 33 }, () => ({ type: "reasoning" }));

    expect(() => parseWebSearchResponse("gpt", raw, input)).toThrow(/output item limit/i);
  });

  it("rejects a relay response with too many citations", () => {
    const annotations = Array.from({ length: 129 }, (_, index) => citation({
      citation_id: `cite_${index + 1}`,
      url: `https://www.acme.com/investors/2025-results-${index + 1}`,
    }));

    expect(() => parseWebSearchResponse("gpt", responseFor(annotations), input))
      .toThrow(/citation limit/i);
  });
});
