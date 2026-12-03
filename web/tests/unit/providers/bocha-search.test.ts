import { afterEach, describe, expect, it, vi } from "vitest";
import { getGPTConfig } from "@/providers/config";
import {
  buildBochaSearchRequest,
  parseBochaSearchResponse,
  searchBochaEnterpriseWebEvidence,
  type BochaSearchInput,
} from "@/providers/bochaSearch";

const input: BochaSearchInput = {
  companyName: "小米",
  claim: "小米公布 2025 年度业绩。",
  claimDate: "2025-12-31",
  maxResults: 6,
  deadlineMs: Date.now() + 30_000,
};

function bochaResponse(overrides: Record<string, unknown> = {}) {
  return {
    code: 200,
    data: {
      webPages: {
        value: [{
          name: "Xiaomi Corporation 2025 Results",
          url: "https://www.mi.com/investor/results",
          snippet: "小米集团（Xiaomi Corporation）公布 2025 年度业绩。",
          summary: "小米集团（Xiaomi Corporation）公布 2025 年度业绩。",
          siteName: "Xiaomi Corporation",
          datePublished: "2025-03-01",
          ...overrides,
        }],
      },
    },
  };
}

describe("Bocha enterprise web search", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("builds one bounded Bocha web-search request", () => {
    const request = buildBochaSearchRequest({
      apiBaseUrl: "https://api.bocha.cn/v1", apiKey: "test-key", maxResults: 6,
    }, input);

    expect(request.url).toBe("https://api.bocha.cn/v1/web-search");
    expect(request.body).toMatchObject({
      query: "小米: 小米公布 2025 年度业绩。",
      freshness: "noLimit",
      count: 6,
      summary: true,
      stream: false,
    });
  });

  it("normalizes first-party results as search_api_attested evidence", () => {
    const result = parseBochaSearchResponse("gpt", bochaResponse(), input);

    expect(result.status).toBe("search_api_attested");
    expect(result.search_backend).toBe("bocha");
    expect(result.evidence[0]).toMatchObject({
      provider: "gpt",
      search_backend: "bocha",
      url: "https://www.mi.com/investor/results",
      title: "Xiaomi Corporation 2025 Results",
      subject: "小米",
      published_date: "2025-03-01",
      validation_status: "search_api_attested",
    });
  });

  it("restricts the single search request to vetted first-party domains", () => {
    const request = buildBochaSearchRequest({ apiBaseUrl: "https://api.bocha.cn/v1", maxResults: 6 }, input);
    expect(request.body.include.split("|")).toEqual(expect.arrayContaining(["mi.com", "xiaomi.com", "hkexnews.hk"]));
    expect(request.body.include).not.toMatch(/toutiao|laohu8|hupu/);
    expect(request.body.count).toBe(6);
  });

  it("honors the lower configured result limit and never invents an unknown company's official domain", () => {
    const request = buildBochaSearchRequest({apiBaseUrl:"https://api.bocha.cn/v1",maxResults:2}, {...input,companyName:"Unknown Corp"});
    expect(request.body.count).toBe(2);
    expect(request.body.include.split("|")).toContain("sec.gov");
    expect(request.body.include).not.toMatch(/unknown|mi\.com|xiaomi\.com/);
  });

  it("deduplicates the canonical HTTPS target against its original HTTP alias", () => {
    const raw = bochaResponse();
    raw.data.webPages.value = [
      {...raw.data.webPages.value[0],url:"http://www.xiaomi.com/about/"},
      {...raw.data.webPages.value[0],url:"https://www.mi.com/about"},
    ];
    const output = parseBochaSearchResponse("gpt",raw,input);
    expect(output).toMatchObject({received_count:2,accepted_count:1});
    expect(output.rejected[0]?.reason).toBe("duplicate_url");
  });

  it("still rejects a mapped official URL if its date is after the claim date", () => {
    const output = parseBochaSearchResponse("gpt",bochaResponse({url:"http://www.xiaomi.com/about/",datePublished:"2026-01-01"}),input);
    expect(output.evidence).toHaveLength(0);
    expect(output.rejected[0]?.reason).toBe("date_after_claim");
  });

  it("accepts a recorded Xiaomi HTTP-to-HTTPS mapping while preserving the original URL", () => {
    const output = parseBochaSearchResponse("gpt", bochaResponse({ url: "http://www.xiaomi.com/about/" }), input);
    expect(output.evidence[0]).toMatchObject({
      url: "https://www.mi.com/about", original_url: "http://www.xiaomi.com/about/",
      url_normalization: "operator_checked_https_mapping", validation_status: "search_api_attested",
    });
    expect(output.evidence[0]?.validation_reasons).toContain("Original HTTP URL mapped using an operator-checked HTTPS redirect; page contents were not independently verified.");
  });

  it.each(["http://www.mi.com/unreviewed", "http://www.xiaomi.com:80/about/", "http://www.xiaomi.com/about/?q=changed", "http://www.xiaomi.com/about.evil", "http://www.xiaomi.com.evil.net/about/"])("does not silently upgrade unreviewed HTTP URLs: %s", url => {
    const output = parseBochaSearchResponse("gpt", bochaResponse({ url }), input);
    expect(output.evidence).toHaveLength(0);
    expect(output.rejected[0]?.reason).toBe("non_https_url");
  });

  it("counts all six returned candidates separately from accepted evidence", () => {
    const urls = ["https://www.laohu8.com/post/408041285468624", "https://www.toutiao.com/article/7328230241800143411/",
      "http://m.hm.cn/sns/article/detail?id=example", "http://gubaf10.eastmoney.com/news,hk01810,1479222546.html",
      "https://bbs.hupu.com/642152752-4.html", "http://www.xiaomi.com/unreviewed"];
    const raw = bochaResponse();
    raw.data.webPages.value = urls.map(url => ({ ...raw.data.webPages.value[0], url }));
    const output = parseBochaSearchResponse("gpt", raw, input);
    expect(output).toMatchObject({ received_count: 6, accepted_count: 0, status: "validation_failed" });
    expect(output.rejected.map(item => item.reason)).toEqual([
      "unsupported_source", "unsupported_source", "non_https_url", "non_https_url", "unsupported_source", "non_https_url",
    ]);
  });

  it("does not substitute crawl dates for missing publication dates even on a mapped official URL", () => {
    const output = parseBochaSearchResponse("gpt", bochaResponse({url:"http://www.xiaomi.com/about/", datePublished:null, dateLastCrawled:"2025-03-01"}), input);
    expect(output.evidence).toHaveLength(0);
    expect(output.rejected[0]?.reason).toBe("missing_date");
  });

  it("rejects unsupported, duplicate, missing-date, and non-HTTPS results", () => {
    const raw = bochaResponse();
    const pages = [
      raw.data.webPages.value[0],
      { ...raw.data.webPages.value[0] },
      { ...raw.data.webPages.value[0], url: "https://news.example.com/acme", datePublished: "2025-03-01", siteName: "Acme" },
      { ...raw.data.webPages.value[0], url: "https://www.mi.com/investor/missing-date", datePublished: null },
      { ...raw.data.webPages.value[0], url: "http://www.mi.com/investor/results" },
    ];
    raw.data.webPages.value = pages;
    const result = parseBochaSearchResponse("gpt", raw, input);

    expect(result.status).toBe("search_api_attested");
    expect(result.evidence).toHaveLength(1);
    expect(result.rejected.map(item => item.reason)).toEqual(expect.arrayContaining([
      "duplicate_url", "unsupported_source", "missing_date", "non_https_url",
    ]));
  });

  it("uses the Bocha endpoint and Bearer key without calling native web_search", async () => {
    vi.stubEnv("BOCHA_API_KEY", "test-key");
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(bochaResponse()), { status: 200 }));
    const result = await searchBochaEnterpriseWebEvidence(getGPTConfig(), input);

    expect(result.status).toBe("search_api_attested");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toBe("https://api.bocha.cn/v1/web-search");
    expect((spy.mock.calls[0]?.[1]?.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
  });
});
