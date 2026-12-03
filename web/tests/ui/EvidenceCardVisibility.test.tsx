import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ClaimReviewResult } from "@/components/ClaimReviewResult";
import type { ClaimReviewResponse } from "@/contracts/api";
import type { EvidenceItem } from "@/contracts/evidence";

describe("Evidence Card Visibility - Legal Evidence", () => {
  const createLegalEvidence = (overrides?: Partial<EvidenceItem>): EvidenceItem => ({
    chunk_id: "test_chunk_1",
    document_id: "test_doc_1",
    source_id: "cn_civil_code_2020",
    provision_key: "art_7",
    locator: "Article 7",
    text: "Civil subjects engaging in civil activities shall follow the principle of good faith...",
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
    ...overrides,
  });

  const createMockResponse = (evidence: EvidenceItem[]): ClaimReviewResponse => ({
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
        status: "evidence_found",
        evidence,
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

  it("displays Source ID for legal evidence", () => {
    const evidence = createLegalEvidence({ source_id: "cn_civil_code_2020" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText("Source ID:")).toBeInTheDocument();
    expect(screen.getByText("cn_civil_code_2020")).toBeInTheDocument();
  });

  it("displays Locator for legal evidence", () => {
    const evidence = createLegalEvidence({ locator: "Article 7" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    // Locator appears twice: once as prominent heading, once in metadata
    expect(screen.getByText("Locator:")).toBeInTheDocument();
    expect(screen.getAllByText("Article 7").length).toBeGreaterThanOrEqual(1);
  });

  it("displays Official URL for legal evidence", () => {
    const evidence = createLegalEvidence({ official_url: "https://example.com/law" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText("Official URL:")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /example\.com\/law/i })).toBeInTheDocument();
  });

  it("displays Jurisdiction for legal evidence", () => {
    const evidence = createLegalEvidence({ jurisdiction: "CN" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText("Jurisdiction:")).toBeInTheDocument();
    expect(screen.getByText("CN")).toBeInTheDocument();
  });

  it("displays Integrity for legal evidence", () => {
    const evidence = createLegalEvidence({ integrity: "verified" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText("Integrity:")).toBeInTheDocument();
    expect(screen.getByText("verified")).toBeInTheDocument();
  });

  it("hides Chunk ID for legal evidence", () => {
    const evidence = createLegalEvidence({ chunk_id: "test_chunk_1" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    // Chunk ID should not appear in legal evidence cards
    expect(screen.queryByText("Chunk ID:")).not.toBeInTheDocument();
  });

  it("hides Binding Class for legal evidence", () => {
    const evidence = createLegalEvidence({ binding_class: "binding_law" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.queryByText("Binding Class:")).not.toBeInTheDocument();
    expect(screen.queryByText("binding_law")).not.toBeInTheDocument();
  });

  it("hides Binding Level for legal evidence", () => {
    const evidence = createLegalEvidence({ binding_level: "national" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.queryByText("Binding Level:")).not.toBeInTheDocument();
  });

  it("hides Territorial Scope for legal evidence", () => {
    const evidence = createLegalEvidence({ territorial_scope: "mainland_china" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.queryByText("Territorial Scope:")).not.toBeInTheDocument();
  });

  it("hides Capture Date for legal evidence", () => {
    const evidence = createLegalEvidence({ capture_date: "2024-01-01" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.queryByText("Capture Date:")).not.toBeInTheDocument();
  });

  it("hides Version Date for legal evidence", () => {
    const evidence = createLegalEvidence({ version_date: "2020-05-28" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.queryByText("Version Date:")).not.toBeInTheDocument();
  });

  it("hides Effective Date for legal evidence", () => {
    const evidence = createLegalEvidence({ effective_date: "2021-01-01" });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.queryByText("Effective Date:")).not.toBeInTheDocument();
  });

  it("displays the authoritative law name separately from its article locator", () => {
    const evidence = createLegalEvidence({ title: "中华人民共和国民法典", locator: "第七条" });
    render(<ClaimReviewResult result={createMockResponse([evidence])} isConfigError={false} />);
    expect(screen.getByRole("heading", { name: "中华人民共和国民法典 — 第七条" })).toBeInTheDocument();
  });

  it("reports missing metadata without inventing a law name from the source ID", () => {
    const evidence = createLegalEvidence({ locator: "", official_url: null, jurisdiction: null });
    render(<ClaimReviewResult result={createMockResponse([evidence])} isConfigError={false} />);
    expect(screen.getByText("Law name unavailable")).toBeInTheDocument();
    expect(screen.getByText("Official URL:")).toBeInTheDocument();
    expect(screen.getByText("Jurisdiction:")).toBeInTheDocument();
    expect(screen.queryByText("中华人民共和国民法典")).not.toBeInTheDocument();
    expect(screen.getAllByText("Not provided").length).toBeGreaterThanOrEqual(3);
  });

  it("displays original legal text above metadata", () => {
    const legalText = "Civil subjects engaging in civil activities shall follow the principle of good faith...";
    const evidence = createLegalEvidence({ text: legalText });
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText(legalText)).toBeInTheDocument();
  });
});

describe("Evidence Card Visibility - Humanities Evidence", () => {
  const createHumanitiesEvidence = (): EvidenceItem => ({
    chunk_id: "hum_chunk_1",
    document_id: "hum_doc_1",
    source_id: "confucian_classics",
    provision_key: null,
    locator: "Analects 1.7",
    text: "The Master said: A gentleman learns in order to reach the Way...",
    official_url: "https://example.com/analects",
    capture_date: "2024-01-01",
    manifest_hashed_at: "2024-01-01",
    version_date: "2023-01-01",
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
  });

  const createMockResponse = (evidence: EvidenceItem[]): ClaimReviewResponse => ({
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
        status: "evidence_found",
        evidence,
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

  it("displays Chunk ID for humanities evidence", () => {
    const evidence = createHumanitiesEvidence();
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText("Chunk ID:")).toBeInTheDocument();
    expect(screen.getByText("hum_chunk_1")).toBeInTheDocument();
  });

  it("displays all metadata fields for humanities evidence", () => {
    const evidence = createHumanitiesEvidence();
    const response = createMockResponse([evidence]);

    render(<ClaimReviewResult result={response} isConfigError={false} />);

    expect(screen.getByText("Chunk ID:")).toBeInTheDocument();
    expect(screen.getByText("Source ID:")).toBeInTheDocument();
    expect(screen.getByText("Locator:")).toBeInTheDocument();
    expect(screen.getByText("Official URL:")).toBeInTheDocument();
    expect(screen.getByText("Integrity:")).toBeInTheDocument();
  });
});
