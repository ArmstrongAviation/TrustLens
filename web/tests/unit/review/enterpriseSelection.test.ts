import { afterEach, describe, expect, it, vi } from "vitest";
import { getGPTConfig } from "@/providers/config";
import { selectEnterpriseEvidence } from "@/review/enterpriseSelection";

const evidence = [{
  evidence_id: "bocha:url:https://www.mi.com/investor/results",
  provider: "gpt" as const,
  search_backend: "bocha" as const,
  citation_id: "bocha:url:https://www.mi.com/investor/results",
  url: "https://www.mi.com/investor/results",
  title: "Xiaomi Corporation 2025 Results",
  publisher: "Xiaomi Corporation",
  source_type: "company_official" as const,
  subject: "小米",
  published_date: "2025-03-01",
  excerpt: "小米集团公布 2025 年度业绩。",
  provider_excerpt: "小米集团公布 2025 年度业绩。",
  raw_excerpt: "小米集团公布 2025 年度业绩。",
  validation_status: "search_api_attested" as const,
  validation_reasons: [],
  retrieved_at: "2026-10-08T00:00:00.000Z",
}];

describe("enterprise evidence model selection", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("selects only returned evidence IDs and never invents a citation", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const raw = {
      id: "resp_1", model: "gpt-6.1-sol", status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
        selected_evidence_ids: [evidence[0]!.evidence_id, "invented-id"],
        summary: "小米官网发布了年度业绩信息。",
        uncertainty: "Search API excerpt was not independently verified.",
      }) }] }],
      usage: { input_tokens: 20, output_tokens: 30 },
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(raw), { status: 200 }));

    const result = await selectEnterpriseEvidence(getGPTConfig(), {
      claim: "小米公布 2025 年度业绩。", companyName: "小米", evidence,
      deadlineMs: Date.now() + 30_000,
    });

    expect(result.status).toBe("selected");
    expect(result.selected_evidence_ids).toEqual([evidence[0]!.evidence_id]);
    expect(result.summary).toContain("年度业绩");
  });

  it("allows an explicit no-selection result", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const raw = {
      id: "resp_2", model: "gpt-6.1-sol", status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
        selected_evidence_ids: [], summary: null, uncertainty: "No relevant result selected.",
      }) }] }],
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(raw), { status: 200 }));

    await expect(selectEnterpriseEvidence(getGPTConfig(), {
      claim: "小米公布 2025 年度业绩。", companyName: "小米", evidence,
      deadlineMs: Date.now() + 30_000,
    })).resolves.toMatchObject({ status: "no_selection", selected_evidence_ids: [] });
  });
});
