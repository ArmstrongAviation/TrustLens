import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/claim-review/route";
import { retrieve } from "@/retrieval/orchestrator";
import { callProvider, ProviderError } from "@/providers/adapter";
import { requestResponses } from "@/providers/responses";
import { resetRequestPolicyState } from "@/security/requestPolicy";
import type { EvidenceItem } from "@/contracts/evidence";

vi.mock("@/retrieval/orchestrator", () => ({ retrieve: vi.fn() }));
vi.mock("@/providers/responses", () => ({ requestResponses: vi.fn() }));
vi.mock("@/providers/adapter", async (original) => ({ ...await original<object>(), callProvider: vi.fn() }));
const { dbGet } = vi.hoisted(() => ({ dbGet: vi.fn() }));
vi.mock("@/retrieval/dbLoader", () => ({
  getKbVersion: () => "test-kb", getRetrievalDbs: () => ({ legal: { db: { prepare: () => ({ get: dbGet }) } } }),
}));

const item: EvidenceItem = {
  chunk_id: "law:art-9", document_id: "law", source_id: "law", title: "广告法", provision_key: "art-9", locator: "第九条",
  text: "广告不得含有虚假内容。", official_url: "https://example.gov/law", capture_date: "2026-01-01",
  manifest_hashed_at: null, version_date: "2025-01-01", in_force_from_iso: "2025-01-01", effective_date: "2025-01-01",
  jurisdiction: "CN", binding_class: "binding_law", binding_level: "binding law", territorial_scope: "CN",
  curated: false, layer: "legal", integrity: "verified", model_quote: null,
  retrieval_role: "retrieval", manifestation: "canonical",
};
const carrierItem = {
  ...item,
  retrieval_role: "retrieval",
  manifestation: "canonical",
  rel_path: "rules/china_laws/internal-only.html",
} as EvidenceItem & { rel_path: string };
const toolResponse = (args = { query: "广告内容", jurisdiction: "CN", claim_date: null as string | null }) => ({
  id: "r1", model: "grok-4.7", response_output: [],
  choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: {
    name: "search_local_legal_knowledge_base", arguments: JSON.stringify(args),
  } }] }, finish_reason: "tool_calls" }],
});
const modelAnswer = (language = "en") => ({
  status: "insufficient_evidence", risk_level: "low", requires_enterprise_facts: false,
  citations: [{ chunk_id: item.chunk_id, quote: item.text, role: "conflicting" }],
  reasoning: "unused legacy text",
  explanation: { assessment: language === "zh" ? "这项表述可能误导读者。" : "The wording may mislead readers.",
    legal_basis: [{ chunk_id: item.chunk_id, explanation: language === "zh" ? "无条件承诺需要事实支撑。" : "The unqualified promise needs substantiation." }],
    correction: language === "zh" ? "删除无法证实的承诺，说明适用条件。" : "Remove unsupported promises and describe applicable conditions.",
    suggested_revision: language === "zh" ? "请核实适用条件。" : "Check applicable conditions." },
});
const finalResponse = (value = modelAnswer()) => ({ id: "r2", model: "grok-4.7", response_output: [],
  choices: [{ message: { role: "assistant", content: JSON.stringify(value) }, finish_reason: "stop" }],
});
async function request(responseLanguage?: string, claimDate: string | null = null, humanities = false, signal?: AbortSignal) {
  return POST(new NextRequest("http://localhost/api/claim-review", { method: "POST", body: JSON.stringify({
    claim: "宣传信息真实", jurisdiction: "CN", claimDate, companyName: "PRIVATE-COMPANY", language: "zh",
    includeHumanitiesContext: humanities, provider: "grok", ...(responseLanguage ? { responseLanguage } : {}),
  }), signal }));
}
beforeEach(() => {
  vi.stubEnv("GROK_API_KEY", "test-only-key"); vi.stubEnv("GROK_MODEL", "grok-4.7");
  vi.mocked(retrieve).mockImplementation(async req => ({ evidence: req.layer === "legal" ? [item] : [], trace: {} }) as never);
  dbGet.mockImplementation(id => id === item.chunk_id ? { title: "广告法", locator: item.locator,
    source_id: item.source_id, document_id: item.document_id, text: item.text, integrity: "verified",
    retrieval_role: "retrieval", manifestation: "canonical", curated: 0 } : null);
  resetRequestPolicyState();
});
afterEach(() => vi.unstubAllEnvs());

describe("claim explanation through production review loop", () => {
  it("requires a company name when enterprise web evidence is explicitly enabled", async () => {
    const response = await POST(new NextRequest("http://localhost/api/claim-review", {
      method: "POST",
      body: JSON.stringify({
        claim: "宣传信息真实", jurisdiction: "CN", claimDate: null, companyName: null,
        language: "zh", includeHumanitiesContext: false, includeEnterpriseWebEvidence: true,
        provider: "grok",
      }),
    }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "COMPANY_NAME_REQUIRED_FOR_WEB_EVIDENCE" } });
  });

  it("runs independent humanities selection without passing it or company metadata to legal calls", async () => {
    const humanities = { ...item, chunk_id: "humanities:1", layer: "humanities", text: "HUMANITIES_ONLY Trust matters.", binding_class: null } as EvidenceItem;
    vi.mocked(retrieve).mockImplementation(async req => ({ evidence: req.layer === "legal" ? [item] : [humanities], trace: {} }) as never);
    let resolveSelection!: (value: Awaited<ReturnType<typeof requestResponses>>) => void;
    vi.mocked(requestResponses).mockImplementation(() => new Promise(resolve => { resolveSelection = resolve; }));
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockImplementationOnce(async () => {
      // Legal review reaches its final round while the extraction request is still pending.
      resolveSelection({ id: "h", model: "selected-model", output: [], text: '{"selections":[["0:0"]]}',
        functionCall: null, truncated: false, refusal: null, usage: null });
      return finalResponse() as never;
    });
    const data = await (await request("en", null, true)).json();
    expect(data.layers.humanities.excerpt_selection).toMatchObject({ status: "selected", model_used: "selected-model",
      excerpts: [{ text: humanities.text, chunk_id: humanities.chunk_id }] });
    expect(data.layers.humanities.evidence[0].text).toBe(humanities.text);
    for (const [, payload] of vi.mocked(callProvider).mock.calls) expect(JSON.stringify(payload)).not.toContain("HUMANITIES_ONLY");
    const extraction = JSON.stringify(vi.mocked(requestResponses).mock.calls[0]![1]);
    expect(extraction).not.toContain("PRIVATE-COMPANY");
    expect(extraction).not.toContain(item.text);
    expect(data.review_explanation.origin).toBe("model");
  });
  it("keeps a valid legal result if humanities extraction fails", async () => {
    vi.mocked(retrieve).mockImplementation(async req => ({ evidence: req.layer === "legal" ? [item] : [{ ...item, layer: "humanities" }], trace: {} }) as never);
    vi.mocked(requestResponses).mockRejectedValueOnce(new Error("private provider error"));
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse() as never);
    const data = await (await request("en", null, true)).json();
    expect(data.review_explanation.origin).toBe("model");
    expect(data.layers.humanities.excerpt_selection).toMatchObject({ status: "failed", reason: "provider_error" });
    expect(JSON.stringify(data)).not.toContain("private provider error");
  });
  it("returns cancellation rather than a legal verdict when humanities aborts after legal review completed", async () => {
    const humanities = { ...item, chunk_id: "humanities:1", layer: "humanities", text: "Trust matters.", binding_class: null } as EvidenceItem;
    vi.mocked(retrieve).mockImplementation(async req => ({ evidence: req.layer === "legal" ? [item] : [humanities], trace: {} }) as never);
    vi.mocked(requestResponses).mockImplementation(async (_config, input) => new Promise((_resolve, reject) => {
      input.signal!.addEventListener("abort", () => reject(new ProviderError("grok", "aborted", "Request cancelled")), { once: true });
    }));
    let legalCompleted = false;
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockImplementationOnce(async () => {
      legalCompleted = true; return finalResponse() as never;
    });
    const caller = new AbortController(); const pending = request("en", null, true, caller.signal);
    for (let index = 0; index < 40; index++) await Promise.resolve();
    const completedBeforeCancellation = legalCompleted;
    caller.abort(); const response = await pending; const data = await response.json();
    expect(completedBeforeCancellation).toBe(true);
    expect(response.status).toBe(499);
    expect(data).toMatchObject({ error: { code: "REQUEST_ABORTED" } });
    expect(data.layers).toBeUndefined(); expect(data.status).toBeUndefined();
  });
  it.each(["en", "zh"])("uses the existing tool loop, hydrated law metadata and %s prose", async language => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse(modelAnswer(language)) as never);
    const response = await request(language);
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.review_explanation).toMatchObject({ origin: "model", language });
    expect(data.summary).toBe(data.review_explanation.text);
    expect(data.summary).toContain("广告法 — 第九条");
    expect(data.layers.legal.evidence[0].title).toBe("广告法");
    expect(data.conflicting_evidence.map((e: EvidenceItem) => e.chunk_id)).toEqual([item.chunk_id]);
    expect(data.supporting_evidence).toEqual([]);
    expect(data.summary).toContain(modelAnswer(language).explanation.correction);
    expect(callProvider).toHaveBeenCalledTimes(2);
    expect(requestResponses).not.toHaveBeenCalled();
    expect(data.layers.humanities.excerpt_selection.status).toBe("not_requested");
    const first = vi.mocked(callProvider).mock.calls[0]![1];
    expect(first.tool_choice).toBe("required");
    expect(first.tools).toHaveLength(1);
    expect(first.messages[0]!.content).toContain(language === "zh" ? "Simplified Chinese" : "English");
    expect(JSON.stringify(first)).not.toContain("PRIVATE-COMPANY");
    const second = vi.mocked(callProvider).mock.calls[1]![1];
    expect(second.messages.find(m => m.role === "tool")?.content).toContain('"title": "广告法"');
  });
  it("sends carrier metadata through the real tool loop without exposing its path", async () => {
    vi.mocked(retrieve).mockImplementation(async req => ({
      evidence: req.layer === "legal" ? [carrierItem] : [], trace: {},
    }) as never);
    dbGet.mockImplementation(id => id === carrierItem.chunk_id ? {
      title: "广告法", locator: carrierItem.locator, source_id: carrierItem.source_id,
      document_id: carrierItem.document_id, text: carrierItem.text, integrity: "verified",
      retrieval_role: "retrieval", manifestation: "canonical", curated: false,
    } : null);
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse() as never);

    expect((await request()).status).toBe(200);
    const toolContent = vi.mocked(callProvider).mock.calls[1]![1].messages.find(m => m.role === "tool")!.content;
    const payload = JSON.parse(toolContent) as Array<Record<string, unknown>>;

    expect(payload).toHaveLength(1);
    expect(payload[0]).toMatchObject({ retrieval_role: "retrieval", manifestation: "canonical" });
    expect(payload[0]).not.toHaveProperty("rel_path");
    expect(toolContent).not.toContain(carrierItem.rel_path);
  });
  it("does not cite guessed IDs from the initial retrieval before a tool result is sent", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(finalResponse() as never);
    const data = await (await request()).json();
    expect(data.review_explanation.origin).toBe("guard");
    expect(data.status).toBe("insufficient_evidence");
    expect(data.summary).not.toContain("广告法");
  });
  it("sends at most twelve full legal candidates from one tool call", async () => {
    const longText = `${"条款原文。".repeat(180)}但以下条件不适用。`;
    const candidates = Array.from({ length: 20 }, (_, index) => ({
      ...item, chunk_id: `law:art-${index + 1}`, provision_key: `art-${index + 1}`,
      locator: `第${index + 1}条`, text: longText,
    }));
    vi.mocked(retrieve).mockImplementation(async req => ({
      evidence: req.layer === "legal" ? candidates.slice(0, req.limit) : [], trace: {},
    }) as never);
    dbGet.mockImplementation(id => {
      const candidate = candidates.find(c => c.chunk_id === id);
      return candidate && { title: "广告法", locator: candidate.locator,
        source_id: candidate.source_id, text: candidate.text };
    });
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({
      query: "广告 最佳", jurisdiction: "CN", claim_date: null,
      max_results: 20,
    } as never) as never).mockResolvedValueOnce(finalResponse({
      ...modelAnswer(), status: "insufficient_evidence", citations: [],
      explanation: { ...modelAnswer().explanation, legal_basis: [] },
    }) as never);

    const data = await (await request()).json();
    expect(data.layers.legal.evidence).toEqual([]);
    expect(data.status).toBe("insufficient_evidence");
    expect(data.retrieval_trace.filtered_counts.legal_candidates).toBe(12);
    const toolContent = vi.mocked(callProvider).mock.calls[1]![1].messages.find(m => m.role === "tool")!.content;
    const sent = JSON.parse(toolContent) as Array<{ chunk_id: string; text: string }>;
    expect(sent).toHaveLength(12);
    expect(sent[0]).toMatchObject({ chunk_id: "law:art-1", text: longText });
    expect(sent[11]).toMatchObject({ chunk_id: "law:art-12", text: longText });
    expect(toolContent).not.toContain("law:art-13");
  });
  it("requests ten candidates by default and preserves the original claim for topical retrieval", async () => {
    const candidates = Array.from({ length: 15 }, (_, index) => ({
      ...item, chunk_id: `law:art-${index + 1}`,
    }));
    vi.mocked(retrieve).mockImplementation(async req => ({
      evidence: req.layer === "legal" ? candidates.slice(0, req.limit) : [], trace: {},
    }) as never);
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({
      query: "广告 最佳", jurisdiction: "CN", claim_date: null,
    }) as never).mockResolvedValueOnce(finalResponse({
      ...modelAnswer(), status: "insufficient_evidence", citations: [],
    }) as never);

    const data = await (await request()).json();
    expect(data.layers.legal.evidence).toEqual([]);
    expect(data.retrieval_trace.filtered_counts.legal_candidates).toBe(10);
    expect(retrieve).toHaveBeenCalledWith({
      query: "广告 最佳", claim_context: "宣传信息真实", layer: "legal",
      scope_filter: { jurisdictions: ["CN"], claim_date: undefined, source_ids: undefined },
      limit: 10,
    });
  });
  it.each(["binding_law", "regulation", "directive", "official_guidance", "technical_framework"])(
    "passes the requested %s type to the hard legal scope filter", async documentType => {
      vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({
        query: "type-filtered", jurisdiction: "CN", claim_date: null,
        document_types: [documentType],
      } as never) as never).mockResolvedValueOnce(finalResponse() as never);

      expect((await request()).status).toBe(200);
      expect(retrieve).toHaveBeenCalledWith(expect.objectContaining({
        query: "type-filtered",
        scope_filter: expect.objectContaining({ binding_classes: [documentType] }),
      }));
    }
  );
  it.each([
    ["enterprise_self_report"], ["enforcement_case"], ["entity_matching_record"],
    ["binding_law", "enterprise_self_report"],
  ])("reports reserved document types as unavailable: %j", async (...documentTypes) => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({
      query: "unavailable-type", jurisdiction: "CN", claim_date: null,
      document_types: documentTypes,
    } as never) as never).mockResolvedValueOnce(finalResponse() as never);

    const data = await (await request()).json();
    expect(data.layers.legal.evidence).toEqual([]);
    expect(data.status).toBe("insufficient_evidence");
    expect(retrieve).toHaveBeenCalledTimes(2);
    const sent = vi.mocked(callProvider).mock.calls[1]![1].messages.find(m => m.role === "tool")!.content;
    expect(sent).toContain("unavailable_not_ready");
  });
  it("rejects an unknown document type before executing the tool search", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({
      query: "invalid-type", jurisdiction: "CN", claim_date: null,
      document_types: ["invented_type"],
    } as never) as never).mockResolvedValueOnce(finalResponse() as never);
    const data = await (await request()).json();
    expect(retrieve).toHaveBeenCalledTimes(2);
    expect(data.layers.legal.evidence).toEqual([]);
  });
  it("labels a requested hybrid search as unavailable with BM25 fallback", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({
      query: "hybrid-query", jurisdiction: "CN", claim_date: null, search_mode: "hybrid",
    } as never) as never).mockResolvedValueOnce(finalResponse() as never);
    const data = await (await request()).json();
    const sent = vi.mocked(callProvider).mock.calls[1]![1].messages.find(m => m.role === "tool")!.content;
    expect(JSON.parse(sent)).toMatchObject({
      retrieval_mode: "hybrid_unavailable", fallback_mode: "BM25 fallback",
      evidence: [{ chunk_id: item.chunk_id, text: item.text }],
    });
    expect(data.layers.legal.evidence.map((e: EvidenceItem) => e.chunk_id)).toEqual([item.chunk_id]);
  });
  it("does not expand a later definition or exception search with the original claim", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({
      query: "广告 最佳", jurisdiction: "CN", claim_date: null,
      search_reason: "initial_search",
    } as never) as never).mockResolvedValueOnce(toolResponse({
      query: "定义 例外", jurisdiction: "CN", claim_date: null,
      search_reason: "definition_or_exception",
    } as never) as never).mockResolvedValueOnce(finalResponse() as never);

    await request("en", "2026-01-01");
    expect(retrieve).toHaveBeenCalledWith({
      query: "广告 最佳", claim_context: "宣传信息真实", layer: "legal",
      scope_filter: { jurisdictions: ["CN"], claim_date: "2026-01-01", source_ids: undefined },
      limit: 10,
    });
    expect(retrieve).toHaveBeenCalledWith({
      query: "定义 例外", layer: "legal",
      scope_filter: { jurisdictions: ["CN"], claim_date: "2026-01-01", source_ids: undefined },
      limit: 10,
    });
  });
  it("accepts an exact quote from the full sent provision after character 800", async () => {
    const text = `${"广告条件。".repeat(180)}例外条件须单独核实。`;
    const provision = { ...item, text };
    vi.mocked(retrieve).mockImplementation(async req => ({ evidence: req.layer === "legal" ? [provision] : [], trace: {} }) as never);
    dbGet.mockReturnValue({ title: "广告法", locator: provision.locator, source_id: provision.source_id,
      document_id: provision.document_id, text, integrity: "verified", retrieval_role: "retrieval",
      manifestation: "canonical", curated: 0 });
    const answer = modelAnswer();
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse({
      ...answer, citations: [{ chunk_id: item.chunk_id, quote: "例外条件须单独核实。", role: "conflicting" }],
    }) as never);

    const data = await (await request()).json();
    expect(data.review_explanation.origin).toBe("model");
    expect(data.conflicting_evidence.map((e: EvidenceItem) => e.chunk_id)).toEqual([item.chunk_id]);
    const toolContent = vi.mocked(callProvider).mock.calls[1]![1].messages.find(m => m.role === "tool")!.content;
    expect(JSON.parse(toolContent)[0].text).toBe(text);
  });
  it("does not promote unselected candidates into supporting evidence", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse({
      ...modelAnswer(), status: "insufficient_evidence", citations: [],
      explanation: { ...modelAnswer().explanation, legal_basis: [] },
    }) as never);

    const data = await (await request()).json();
    expect(data.layers.legal.evidence).toEqual([]);
    expect(data.status).toBe("insufficient_evidence");
    expect(data.supporting_evidence).toEqual([]);
    expect(data.conflicting_evidence).toEqual([]);
    expect(data.review_explanation.origin).toBe("guard");
    expect(data.layers.legal.limitations.length).toBeGreaterThan(0);
    expect(data.retrieval_trace.filtered_counts.legal_candidates).toBe(1);
    expect(callProvider).toHaveBeenCalledTimes(2);
  });
  it("shows only validated selected provisions when other candidates were returned", async () => {
    const offTopic = { ...item, chunk_id: "civil-code:mortgage", source_id: "civil-code", text: "最高额抵押权。" };
    vi.mocked(retrieve).mockImplementation(async req => ({ evidence: req.layer === "legal" ? [item, offTopic] : [], trace: {} }) as never);
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse() as never);

    const data = await (await request()).json();
    expect(data.layers.legal.evidence.map((e: EvidenceItem) => e.chunk_id)).toEqual([item.chunk_id]);
    expect(data.conflicting_evidence.map((e: EvidenceItem) => e.chunk_id)).toEqual([item.chunk_id]);
    expect(data.retrieval_trace.filtered_counts.legal_candidates).toBe(2);
  });
  it("rejects a stitched quote in a real returned candidate before assigning a legal role", async () => {
    const provision = { ...item, text: "Advertisers must disclose all material terms and conditions clearly." };
    vi.mocked(retrieve).mockImplementation(async req => ({ evidence: req.layer === "legal" ? [provision] : [], trace: {} }) as never);
    dbGet.mockReturnValue({ title: "广告法", locator: provision.locator, source_id: provision.source_id,
      document_id: provision.document_id, text: provision.text, integrity: "verified",
      retrieval_role: "retrieval", manifestation: "canonical", curated: 0 });
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse({
      ...modelAnswer(), citations: [{ chunk_id: item.chunk_id, quote: "advertisers disclose material conditions", role: "conflicting" }],
    }) as never);

    const data = await (await request()).json();
    expect(data.status).toBe("insufficient_evidence");
    expect(data.conflicting_evidence).toEqual([]);
    expect(data.review_explanation.origin).toBe("guard");
  });
  it("uses guarded text when the model acknowledges unavailable enterprise facts", async () => {
    const value = { ...modelAnswer(), status: "supported", requires_enterprise_facts: true };
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse(value) as never);
    const data = await (await request("zh")).json();
    expect(data.status).toBe("insufficient_evidence");
    expect(data.review_explanation.origin).toBe("guard");
    expect(data.review_explanation.suggested_revision).toBeNull();
    expect(data.conflicting_evidence.map((e: EvidenceItem) => e.chunk_id)).toEqual([item.chunk_id]);
  });
  it("does not promote a rejected quote into opposing evidence", async () => {
    const value = { ...modelAnswer(), citations: [{ chunk_id: item.chunk_id, quote: "不存在的法律原文", role: "conflicting" }] };
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse(value) as never);
    const data = await (await request()).json();
    expect(data.layers.legal.evidence).toEqual([]);
    expect(data.conflicting_evidence).toEqual([]);
    expect(data.supporting_evidence).toEqual([]);
    expect(data.retrieval_trace.citation_validation).toMatchObject({
      total_cited: 1, valid: 0, dropped_not_returned: 0, dropped_quote_mismatch: 1,
    });
  });
  it("does not confirm support when every selected citation is conflicting", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse({
      ...modelAnswer(), status: "supported",
    }) as never);

    const data = await (await request()).json();
    expect(data.status).toBe("human_legal_review_required");
    expect(data.review_explanation.origin).toBe("guard");
    expect(data.conflicting_evidence.map((e: EvidenceItem) => e.chunk_id)).toEqual([item.chunk_id]);
  });
  it("counts a fabricated chunk ID as not returned rather than a quote mismatch", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never).mockResolvedValueOnce(finalResponse({
      ...modelAnswer(), citations: [{ chunk_id: "not-sent", quote: item.text, role: "conflicting" }],
    }) as never);

    const data = await (await request()).json();
    expect(data.retrieval_trace.citation_validation).toMatchObject({
      total_cited: 1, valid: 0, dropped_not_returned: 1, dropped_quote_mismatch: 0,
    });
  });
  it("reports a second legal retrieval failure as an error rather than a model verdict", async () => {
    let legalCalls = 0;
    vi.mocked(retrieve).mockImplementation(async req => {
      if (req.layer === "humanities") return { evidence: [], trace: {} } as never;
      if (++legalCalls === 2) throw new Error("private database failure");
      return { evidence: [item], trace: {} } as never;
    });
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse() as never)
      .mockResolvedValueOnce(finalResponse() as never);

    const response = await request();
    const data = await response.json();
    expect(response.status).toBe(500);
    expect(data.error.code).toBe("INTERNAL_ERROR");
    expect(data.layers).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain("private database failure");
    expect(callProvider).toHaveBeenCalledTimes(1);
  });
  it("caps cumulative original evidence text across tool rounds without partial clauses", async () => {
    const first = { ...item, chunk_id: "law:first", text: "甲".repeat(9000) };
    const next = { ...item, chunk_id: "law:next", text: "乙".repeat(4000) };
    vi.mocked(retrieve).mockImplementation(async req => ({
      evidence: req.layer === "humanities" ? [] : req.query === "second" ? [next] : [first], trace: {},
    }) as never);
    dbGet.mockImplementation(id => {
      const candidate = [first, next].find(c => c.chunk_id === id);
      return candidate && { title: "广告法", locator: candidate.locator, source_id: candidate.source_id, text: candidate.text };
    });
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({
      query: "first", jurisdiction: "CN", claim_date: null,
    }) as never).mockResolvedValueOnce(toolResponse({
      query: "second", jurisdiction: "CN", claim_date: null,
    }) as never).mockResolvedValueOnce(finalResponse({ ...modelAnswer(), citations: [
      { chunk_id: next.chunk_id, quote: "乙乙乙", role: "conflicting" },
    ] }) as never);

    const data = await (await request()).json();
    const secondCall = vi.mocked(callProvider).mock.calls[2]![1];
    const toolMessages = secondCall.messages.filter(m => m.role === "tool");
    expect(JSON.parse(toolMessages[0]!.content)[0].text).toBe(first.text);
    expect(toolMessages[1]!.content).toContain("Evidence context budget exhausted");
    expect(toolMessages[1]!.content).not.toContain(next.text);
    expect(data.layers.legal.evidence).toEqual([]);
    expect(data.retrieval_trace.filtered_counts.legal_candidates).toBe(1);
    expect(data.retrieval_trace.citation_validation.dropped_not_returned).toBe(1);
  });
  it("does not run a later search after the evidence text budget is fully spent", async () => {
    const complete = { ...item, text: "甲".repeat(12_000) };
    vi.mocked(retrieve).mockImplementation(async req => ({
      evidence: req.layer === "legal" ? [complete] : [], trace: {},
    }) as never);
    dbGet.mockReturnValue({ title: "广告法", locator: item.locator, source_id: item.source_id,
      document_id: complete.document_id, text: complete.text, integrity: "verified",
      retrieval_role: "retrieval", manifestation: "canonical", curated: 0 });
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({ query: "first", jurisdiction: "CN", claim_date: null }) as never)
      .mockResolvedValueOnce(toolResponse({ query: "second", jurisdiction: "CN", claim_date: null }) as never)
      .mockResolvedValueOnce(finalResponse({ ...modelAnswer(), citations: [] }) as never);

    const response = await request();
    expect(response.status).toBe(200);
    const sent = vi.mocked(callProvider).mock.calls[2]![1].messages.filter(m => m.role === "tool");
    expect(sent[1]!.content).toContain("Evidence context budget exhausted");
    expect(retrieve).toHaveBeenCalledTimes(3); // Initial legal, humanities and first tool search.
  });
  it("reserves the final provider round for an answer after two bounded searches", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({ query: "first", jurisdiction: "CN", claim_date: null }) as never)
      .mockResolvedValueOnce(toolResponse({ query: "second", jurisdiction: "CN", claim_date: null }) as never)
      .mockResolvedValueOnce(finalResponse() as never);

    const data = await (await request()).json();
    const finalCall = vi.mocked(callProvider).mock.calls[2]![1];
    expect(finalCall.tool_choice).toBe("none");
    expect(data.retrieval_trace.rounds).toBe(3);
    expect(data.retrieval_trace.stop_reason).toBe("complete");
    expect(data.conflicting_evidence.map((e: EvidenceItem) => e.chunk_id)).toEqual([item.chunk_id]);
  });
  it("ignores a tool call returned despite the final-round ban and records the stop reason", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({ query: "first", jurisdiction: "CN", claim_date: null }) as never)
      .mockResolvedValueOnce(toolResponse({ query: "second", jurisdiction: "CN", claim_date: null }) as never)
      .mockResolvedValueOnce(toolResponse({ query: "forbidden-third", jurisdiction: "CN", claim_date: null }) as never);

    const data = await (await request()).json();
    expect(data.status).toBe("insufficient_evidence");
    expect(data.retrieval_trace.stop_reason).toBe("max_rounds");
    expect(data.layers.legal.evidence).toEqual([]);
    expect(retrieve).toHaveBeenCalledTimes(4); // Initial legal, humanities, two consumed tool results.
    expect(vi.mocked(retrieve).mock.calls.some(([req]) => req.query === "forbidden-third")).toBe(false);
    expect(vi.mocked(callProvider).mock.calls[2]![1].tool_choice).toBe("none");
  });
  it("keeps invalid tool arguments out of retrieval and provider-visible diagnostics", async () => {
    const response = toolResponse();
    response.choices[0]!.message.tool_calls![0]!.function.arguments = "{not-json PRIVATE_MARKER";
    vi.mocked(callProvider).mockResolvedValueOnce(response as never).mockResolvedValueOnce(finalResponse() as never);

    const data = await (await request()).json();
    const sent = vi.mocked(callProvider).mock.calls[1]![1].messages.find(m => m.role === "tool")!.content;
    expect(sent).toBe("Tool execution error: invalid search arguments");
    expect(retrieve).toHaveBeenCalledTimes(2);
    expect(data.status).toBe("insufficient_evidence");
    expect(JSON.stringify(data)).not.toContain("PRIVATE_MARKER");
  });
  it("returns an error rather than successful empty evidence when retrieval fails", async () => {
    vi.mocked(retrieve).mockRejectedValueOnce(new Error("test retrieval unavailable"));
    const response = await request();
    const data = await response.json();
    expect(response.status).toBe(500);
    expect(data.error.code).toBe("INTERNAL_ERROR");
    expect(data.layers).toBeUndefined();
    expect(callProvider).not.toHaveBeenCalled();
  });
  it("does not allow the model to change an explicit as-of date", async () => {
    vi.mocked(callProvider).mockResolvedValueOnce(toolResponse({ query: "广告", jurisdiction: "CN", claim_date: "2030-01-01" }) as never)
      .mockResolvedValueOnce(finalResponse() as never);
    const data = await (await request("en", "2026-01-01")).json();
    expect(retrieve).toHaveBeenCalledTimes(2); // Initial legal + humanities only; rejected tool call.
    expect(data.review_explanation.origin).toBe("guard");
  });
  it("rejects multiple tool calls in one provider round before executing either", async () => {
    const response = toolResponse();
    const first = response.choices[0]!.message.tool_calls![0]!;
    response.choices[0]!.message.tool_calls!.push({ ...first, id: "call-2" });
    vi.mocked(callProvider).mockResolvedValueOnce(response as never);

    const result = await request();
    const data = await result.json();
    expect(result.status).toBe(500);
    expect(data.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(data)).not.toContain("call-2");
    expect(data.layers).toBeUndefined();
    expect(retrieve).toHaveBeenCalledTimes(2); // Initial legal and humanities only.
    expect(callProvider).toHaveBeenCalledTimes(1);
  });
  it("rejects a provider tool name other than the sole local legal search", async () => {
    const response = toolResponse();
    response.choices[0]!.message.tool_calls![0]!.function.name = "web_search";
    vi.mocked(callProvider).mockResolvedValueOnce(response as never);

    const result = await request();
    const data = await result.json();
    expect(result.status).toBe(500);
    expect(data.error.code).toBe("INTERNAL_ERROR");
    expect(data.layers).toBeUndefined();
    expect(retrieve).toHaveBeenCalledTimes(2);
    expect(callProvider).toHaveBeenCalledTimes(1);
  });
  it("validates response language before any retrieval or model call", async () => {
    expect((await request("fr")).status).toBe(400);
    expect(retrieve).not.toHaveBeenCalled(); expect(callProvider).not.toHaveBeenCalled();
  });
});
