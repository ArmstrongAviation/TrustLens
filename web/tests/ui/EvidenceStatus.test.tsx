import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { ClaimReviewResult } from "@/components/ClaimReviewResult";
import type { ClaimReviewResponse } from "@/contracts/api";
import type { EvidenceItem } from "@/contracts/evidence";
import { UiPreferencesProvider } from "@/components/UiPreferences";

describe("Evidence Status Determination", () => {
  const createLegalEvidence = (chunk_id: string): EvidenceItem => ({
    chunk_id,
    document_id: "test_doc_1",
    source_id: "cn_civil_code_2020",
    provision_key: "art_7",
    locator: "Article 7",
    text: "Legal text...",
    official_url: "https://example.com/law",
    capture_date: "2024-01-01",
    manifest_hashed_at: "2024-01-01",
    version_date: "2020-05-28",
    in_force_from_iso: "2021-01-01",
    effective_date: "2021-01-01",
    jurisdiction: "CN",
    binding_class: "binding_law",
    binding_level: "national",
    territorial_scope: "mainland_china",
    curated: false,
    layer: "legal",
    integrity: "verified",
    model_quote: null,
  });

  const createBaseResponse = (): ClaimReviewResponse => ({
    model_used: "grok-test",
    status: "insufficient_evidence",
    risk_level: "informational",
    claim_type: "unknown",
    claim: "Test claim",
    jurisdiction: "CN",
    as_of_date: null,
    summary: "Test summary",
    layers: {
      legal: {
        status: "no_evidence",
        evidence: [],
        missing_evidence: [],
        limitations: [],
      },
      enterprise: {
        status: "unavailable_not_ready",
        evidence: [],
        missing_evidence: [],
        limitations: [],
      },
      humanities: {
        status: "no_evidence",
        evidence: [],
        missing_evidence: [],
        limitations: [],
      },
    },
    supporting_evidence: [],
    conflicting_evidence: [],
    missing_evidence: [],
    applicable_rules: [],
    human_review_actions: [],
    limitations: [],
    knowledge_base_version: "test-v1",
    retrieval_trace: {
      rounds: 1,
      normalized_queries: [],
      tool_calls: [],
      filtered_counts: {},
      citation_validation: {
        total_cited: 0,
        valid: 0,
        dropped_not_returned: 0,
        dropped_quote_mismatch: 0,
        dropped_length: 0,
      },
      stop_reason: "complete",
      provider_usage: null,
    },
  });

  it("displays 'No relevant evidence found' when no evidence exists", () => {
    const response = createBaseResponse();

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    const legal = within(screen.getByText("Legal Layer").closest("section")!);
    expect(legal.getByText("Status: No relevant evidence found")).toBeInTheDocument();
  });

  it("displays 'Supporting evidence found' when only supporting citations exist", () => {
    const evidence1 = createLegalEvidence("chunk_1");
    const evidence2 = createLegalEvidence("chunk_2");

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "evidence_found" as const,
          evidence: [evidence1, evidence2],
          missing_evidence: [],
          limitations: [],
        },
      },
      supporting_evidence: [evidence1, evidence2],
      conflicting_evidence: [],
    };

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText(/Status: Supporting evidence found/i)).toBeInTheDocument();
  });

  it("displays 'Opposing evidence found' when only conflicting citations exist", () => {
    const evidence1 = createLegalEvidence("chunk_1");
    const evidence2 = createLegalEvidence("chunk_2");

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "evidence_found" as const,
          evidence: [evidence1, evidence2],
          missing_evidence: [],
          limitations: [],
        },
      },
      supporting_evidence: [],
      conflicting_evidence: [evidence1, evidence2],
    };

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText(/Status: Opposing evidence found/i)).toBeInTheDocument();
  });

  it("displays 'Supporting and opposing evidence found' when both exist", () => {
    const evidence1 = createLegalEvidence("chunk_1");
    const evidence2 = createLegalEvidence("chunk_2");
    const evidence3 = createLegalEvidence("chunk_3");

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "evidence_found" as const,
          evidence: [evidence1, evidence2, evidence3],
          missing_evidence: [],
          limitations: [],
        },
      },
      supporting_evidence: [evidence1],
      conflicting_evidence: [evidence2, evidence3],
    };

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText(/Status: Supporting and opposing evidence found/i)).toBeInTheDocument();
  });

  it("displays 'Provisions retrieved; relevance unconfirmed' when evidence exists but no validated citations", () => {
    const evidence1 = createLegalEvidence("chunk_1");
    const evidence2 = createLegalEvidence("chunk_2");

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "evidence_found" as const,
          evidence: [evidence1, evidence2],
          missing_evidence: [],
          limitations: [],
        },
      },
      supporting_evidence: [],
      conflicting_evidence: [],
    };

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText(/Status: Provisions retrieved; relevance unconfirmed/i)).toBeInTheDocument();
  });

  it("displays 'Humanities references found' for humanities layer with evidence", () => {
    const humanitiesEvidence: EvidenceItem = {
      chunk_id: "hum_1",
      document_id: "hum_doc_1",
      source_id: "analects",
      provision_key: null,
      locator: "1.7",
      text: "Humanities text...",
      official_url: null,
      capture_date: null,
      manifest_hashed_at: null,
      version_date: null,
      in_force_from_iso: null,
      effective_date: null,
      jurisdiction: null,
      binding_class: null,
      binding_level: null,
      territorial_scope: null,
      curated: true,
      layer: "humanities",
      integrity: "verified",
      model_quote: null,
    };

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        humanities: {
          status: "evidence_found" as const,
          evidence: [humanitiesEvidence],
          missing_evidence: [],
          limitations: [],
        },
      },
    };

    const { container } = render(<ClaimReviewResult result={response} isConfigError={false} />);

    // Find the Humanities Layer section and verify it has evidence
    const humanitiesHeading = screen.getByText(/Humanities Layer/i);
    const humanitiesSection = humanitiesHeading.closest("section");
    expect(humanitiesSection).toBeInTheDocument();

    // Within humanities section, there should be a status
    const humanitiesWithin = within(humanitiesSection!);
    expect(humanitiesWithin.getByText("Status: Humanities references found")).toBeInTheDocument();

    // And the evidence text should be present
    expect(humanitiesWithin.getByText("Humanities text...")).toBeInTheDocument();
  });

  it("applies correct color for supporting evidence status", () => {
    const evidence = createLegalEvidence("chunk_1");

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "evidence_found" as const,
          evidence: [evidence],
          missing_evidence: [],
          limitations: [],
        },
      },
      supporting_evidence: [evidence],
      conflicting_evidence: [],
    };

    const { container } = render(<ClaimReviewResult result={response} isConfigError={false} />);

    // Find the status text element and check its color
    const statusElement = screen.getByText(/Status: Supporting evidence found/i);

    // Green color should be applied
    expect(statusElement).toHaveStyle({ color: "var(--evidence-supporting)" });
  });

  it("applies correct color for opposing evidence status", () => {
    const evidence = createLegalEvidence("chunk_1");

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "evidence_found" as const,
          evidence: [evidence],
          missing_evidence: [],
          limitations: [],
        },
      },
      supporting_evidence: [],
      conflicting_evidence: [evidence],
    };

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    // Red color should be applied
    const statusElement = screen.getByText(/Status: Opposing evidence found/i);
    expect(statusElement).toHaveStyle({ color: "var(--evidence-opposing)" });
  });

  it("applies correct color for mixed evidence status", () => {
    const evidence1 = createLegalEvidence("chunk_1");
    const evidence2 = createLegalEvidence("chunk_2");

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "evidence_found" as const,
          evidence: [evidence1, evidence2],
          missing_evidence: [],
          limitations: [],
        },
      },
      supporting_evidence: [evidence1],
      conflicting_evidence: [evidence2],
    };

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    // Orange color should be applied
    const statusElement = screen.getByText(/Status: Supporting and opposing evidence found/i);
    expect(statusElement).toHaveStyle({ color: "var(--evidence-mixed)" });
  });

  it("does not conflate retrieval errors with successful empty results", () => {
    const errorResponse = {
      ...createBaseResponse(),
      retrieval_trace: {
        ...createBaseResponse().retrieval_trace,
        tool_calls: [{ round: 1, reason: "initial_search", query_summary: "test", status: "error" as const, new_evidence_count: 0, stage_metrics: [] }],
      },
      status: "insufficient_evidence" as const,
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "no_evidence" as const,
          evidence: [],
          missing_evidence: ["Retrieval service unavailable"],
          limitations: ["Could not connect to database"],
        },
      },
    };

    render(<ClaimReviewResult result={errorResponse} isConfigError={false} />);

    const legal = within(screen.getByText("Legal Layer").closest("section")!);
    expect(legal.queryByText("Status: No relevant evidence found")).not.toBeInTheDocument();
    expect(screen.getByText("Status: Retrieval incomplete")).toBeInTheDocument();
    expect(screen.getByText(/Could not connect to database/i)).toBeInTheDocument();
  });

  it("excludes rejected citations from status aggregation", () => {
    const evidence1 = createLegalEvidence("chunk_1");
    const evidence2 = createLegalEvidence("chunk_2");
    const evidence3 = createLegalEvidence("chunk_3");

    const response = {
      ...createBaseResponse(),
      layers: {
        ...createBaseResponse().layers,
        legal: {
          status: "evidence_found" as const,
          evidence: [evidence1, evidence2, evidence3],
          missing_evidence: [],
          limitations: [],
        },
      },
      supporting_evidence: [evidence1], // Only one citation validated
      conflicting_evidence: [],
      retrieval_trace: {
        ...createBaseResponse().retrieval_trace,
        citation_validation: {
          total_cited: 3,
          valid: 1,
          dropped_not_returned: 1,
          dropped_quote_mismatch: 1,
          dropped_length: 0,
        },
      },
    };

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    // Should show supporting status based only on the one valid citation
    expect(screen.getByText(/Status: Supporting evidence found/i)).toBeInTheDocument();
  });

  it.each(["not_applicable", "not_requested", "unavailable_not_ready"] as const)("preserves %s instead of reporting an empty search", status => {
    const response = createBaseResponse();
    response.layers.legal.status = status;
    render(<ClaimReviewResult result={response} isConfigError={false} />);
    const section = screen.getByText("Legal Layer").closest("section")!;
    expect(section.textContent).not.toContain("No relevant evidence found");
  });

  it.each([
    ["search_unavailable", "状态：联网搜索不可用"],
    ["validation_failed", "状态：联网证据未通过校验"],
    ["provider_attested", "状态：已找到服务商声称的联网证据"],
  ] as const)("localizes enterprise %s without changing the legal verdict", async (status, label) => {
    localStorage.setItem("trustlens_locale", '"zh"');
    const response = createBaseResponse();
    response.layers.enterprise.status = status;
    render(<UiPreferencesProvider><ClaimReviewResult result={response} /></UiPreferencesProvider>);
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /证据不足/ })).toBeInTheDocument();
  });

  it("shows Chinese diagnostic counts and rejection reasons from the API, not a generic network failure", async () => {
    localStorage.setItem("trustlens_locale", '"zh"');
    const response = createBaseResponse();
    response.layers.enterprise.status = "validation_failed";
    response.enterprise_web_evidence = { provider:"gpt", search_backend:"bocha", query:"小米集团: 本产品是最好的产品",
      status:"validation_failed", evidence:[], rejected:[
        {citation_id:"1",url:"https://www.toutiao.com/1",reason:"unsupported_source"},
        {citation_id:"2",url:"http://bbs.example.com/1",reason:"non_https_url"},
      ],warnings:["Bocha results failed enterprise evidence validation."],usage:null,model:"bocha-web-search"};
    response.layers.enterprise.limitations = ["Results were returned by the Bocha Search API; TrustLens did not fetch the original webpage."];
    render(<UiPreferencesProvider><ClaimReviewResult result={response} isConfigError={false} /></UiPreferencesProvider>);
    const section = within((await screen.findByText("企业层面")).closest("section")!);
    expect(section.getByText("返回候选：2；通过校验：0；模型选择：0")).toBeInTheDocument();
    expect(section.getByText("非允许的一手来源：1")).toBeInTheDocument();
    expect(section.getByText("非 HTTPS 地址或尚未核查的 HTTP 地址：1")).toBeInTheDocument();
    expect(section.getByText(/结果由博查搜索 API 返回；TrustLens 未抓取原网页。/)).toBeInTheDocument();
    expect(screen.getByRole("heading",{name:/证据不足/})).toBeInTheDocument();
  });

  it("localizes opposing status while keeping an inconclusive verdict and original quotation", () => {
    localStorage.setItem("trustlens_locale", '"zh"');
    const response = createBaseResponse();
    const evidence = createLegalEvidence("chunk_1");
    response.layers.legal.evidence = [evidence];
    response.conflicting_evidence = [evidence];
    render(<UiPreferencesProvider><ClaimReviewResult result={response} isConfigError={false} /></UiPreferencesProvider>);
    expect(screen.getByText("状态：已找到反对证据")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /证据不足/ })).toBeInTheDocument();
    expect(screen.getByText(evidence.text)).toBeInTheDocument();
  });
});
