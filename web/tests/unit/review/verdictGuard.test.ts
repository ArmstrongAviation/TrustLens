/**
 * Verdict guard tests - citation hydration, verdict determination, risk assessment.
 */

import { describe, it, expect } from "vitest";
import {
  hydrateCitation,
  determineVerdict,
  determineRiskLevel,
  validateAndHydrateCitations,
  type HydratedCitation,
} from "@/review/verdictGuard";
import type { ModelCitation } from "@/contracts/modelOutput";
import type { EvidenceItem } from "@/contracts/evidence";

describe("Citation hydration", () => {
  const mockEvidence: EvidenceItem[] = [
    {
      source_id: "test_source_1",
      chunk_id: "chunk_1",
      document_id: "doc_1",
      provision_key: "art_1",
      locator: "Article 1",
      text: "Advertisers must disclose all material terms and conditions clearly and conspicuously.",
      official_url: "https://example.com/law/art1",
      capture_date: "2024-01-01",
      manifest_hashed_at: "2024-01-01T00:00:00Z",
      version_date: "2023-01-01",
      in_force_from_iso: "2023-01-01",
      effective_date: "2023-01-01",
      jurisdiction: "CN",
      binding_class: "binding_law",
      binding_level: "national",
      territorial_scope: "CN",
      curated: false,
      layer: "legal",
      integrity: "verified",
      model_quote: null,
    },
    {
      source_id: "test_source_2",
      chunk_id: "chunk_2",
      document_id: "doc_2",
      provision_key: null,
      locator: "Section 1",
      text: "Companies should follow best practices for consumer protection.",
      official_url: "https://example.com/guidance",
      capture_date: "2024-01-01",
      manifest_hashed_at: "2024-01-01T00:00:00Z",
      version_date: "2023-06-01",
      in_force_from_iso: "2023-06-01",
      effective_date: "2023-06-01",
      jurisdiction: "CN",
      binding_class: "official_guidance",
      binding_level: "guideline",
      territorial_scope: "CN",
      curated: false,
      layer: "legal",
      integrity: "verified",
      model_quote: null,
    },
  ];

  it("hydrates exact quote match", () => {
    const citation: ModelCitation = {
      chunk_id: "chunk_1",
      quote: "must disclose all material terms",
      role: "supporting",
    };

    const hydrated = hydrateCitation(citation, mockEvidence);

    expect(hydrated).not.toBeNull();
    expect(hydrated!.chunk_id).toBe("chunk_1");
    expect(hydrated!.matchConfidence).toBe("exact");
  });

  it("rejects a stitched quotation even when most words appear in the chunk", () => {
    const citation: ModelCitation = {
      chunk_id: "chunk_1",
      quote: "advertisers disclose material conditions",
      role: "supporting",
    };

    expect(hydrateCitation(citation, mockEvidence)).toBeNull();
  });

  it("rejects an empty quotation even when its chunk ID is real", () => {
    expect(hydrateCitation({ chunk_id: "chunk_1", quote: "   ", role: "supporting" }, mockEvidence)).toBeNull();
  });

  it("rejects a quotation from an unverified legal candidate", () => {
    const candidate = { ...mockEvidence[0]!, integrity: "unverified" as const };
    expect(hydrateCitation({ chunk_id: candidate.chunk_id, quote: "material terms", role: "supporting" }, [candidate])).toBeNull();
  });

  it.each([
    ["provenance", "canonical", false],
    ["curated_support", "curated_excerpt", true],
  ] as const)("rejects an exact quotation from a %s carrier", (retrieval_role, manifestation, curated) => {
    const candidate = {
      ...mockEvidence[0]!,
      retrieval_role,
      manifestation,
      curated,
    } as EvidenceItem;
    expect(hydrateCitation({ chunk_id: candidate.chunk_id, quote: "material terms", role: "supporting" }, [candidate]))
      .toBeNull();
  });

  it("rejects quote with no match", () => {
    const citation: ModelCitation = {
      chunk_id: "chunk_1",
      quote: "completely unrelated text that does not appear",
      role: "supporting",
    };

    const hydrated = hydrateCitation(citation, mockEvidence);

    expect(hydrated).toBeNull();
  });

  it("rejects citation with invalid chunk_id", () => {
    const citation: ModelCitation = {
      chunk_id: "nonexistent_chunk",
      quote: "some text",
      role: "supporting",
    };

    const hydrated = hydrateCitation(citation, mockEvidence);

    expect(hydrated).toBeNull();
  });

  it("includes metadata in hydrated citation", () => {
    const citation: ModelCitation = {
      chunk_id: "chunk_1",
      quote: "material terms",
      role: "supporting",
    };

    const hydrated = hydrateCitation(citation, mockEvidence);

    expect(hydrated!.evidence.source_id).toBe("test_source_1");
    expect(hydrated!.evidence.binding_class).toBe("binding_law");
    expect(hydrated!.evidence.in_force_from_iso).toBe("2023-01-01");
    expect(hydrated!.evidence.locator).toBe("Article 1");
  });
});

describe("Verdict determination", () => {
  const mockHydratedCitations: HydratedCitation[] = [
    {
      chunk_id: "chunk_1",
      evidence: {
        source_id: "test_source_1",
        chunk_id: "chunk_1",
        document_id: "doc_1",
        provision_key: "art_1",
        locator: "Article 1",
        text: "Advertisers must disclose all material terms.",
        official_url: "https://example.com/law/art1",
        capture_date: "2024-01-01",
        manifest_hashed_at: "2024-01-01T00:00:00Z",
        version_date: "2023-01-01",
        in_force_from_iso: "2023-01-01",
        effective_date: "2023-01-01",
        jurisdiction: "CN",
        binding_class: "binding_law",
        binding_level: "national",
        territorial_scope: "CN",
        curated: true,
        layer: "legal",
        integrity: "verified",
        model_quote: null,
      },
      quote: "must disclose",
      role: "supporting",
      matchConfidence: "exact",
    },
  ];

  it("returns insufficient_evidence when no citations", () => {
    const { finalVerdict, reason } = determineVerdict("legal_compliance", [], "supported", false);

    expect(finalVerdict).toBe("insufficient_evidence");
    expect(reason).toContain("No valid legal evidence");
  });

  it("returns insufficient_evidence for absolute_advertising claims (require enterprise facts)", () => {
    const { finalVerdict, reason } = determineVerdict(
      "absolute_advertising",
      mockHydratedCitations,
      "supported",
      true
    );

    expect(finalVerdict).toBe("insufficient_evidence");
    expect(reason).toContain("require enterprise facts");
  });

  it("returns insufficient_evidence for quantitative_performance claims", () => {
    const { finalVerdict, reason } = determineVerdict(
      "quantitative_performance",
      mockHydratedCitations,
      "supported",
      true
    );

    expect(finalVerdict).toBe("insufficient_evidence");
    expect(reason).toContain("require enterprise facts");
  });

  it("returns insufficient_evidence for certification_qualification claims", () => {
    const { finalVerdict, reason } = determineVerdict(
      "certification_qualification",
      mockHydratedCitations,
      "supported",
      true
    );

    expect(finalVerdict).toBe("insufficient_evidence");
    expect(reason).toContain("require enterprise facts");
  });

  it("accepts model verdict for legal_compliance claims with binding evidence", () => {
    const { finalVerdict } = determineVerdict(
      "legal_compliance",
      mockHydratedCitations,
      "supported",
      false
    );

    expect(finalVerdict).toBe("supported");
  });

  it.each(["supported", "partially_supported"] as const)(
    "does not accept %s from conflicting-only citations", modelVerdict => {
      const citations = [{ ...mockHydratedCitations[0]!, role: "conflicting" as const }];
      expect(determineVerdict("legal_compliance", citations, modelVerdict, false).finalVerdict)
        .toBe("human_legal_review_required");
    }
  );

  it("does not report conflicting evidence when the only citation is supporting", () => {
    expect(determineVerdict("legal_compliance", mockHydratedCitations,
      "conflicting_evidence", false).finalVerdict).toBe("human_legal_review_required");
  });

  it.each(["supported", "partially_supported", "conflicting_evidence"] as const)(
    "does not accept %s from contextual-only citations", modelVerdict => {
      const contextual = [{ ...mockHydratedCitations[0]!, role: "contextual" as const }];
      expect(determineVerdict("legal_compliance", contextual, modelVerdict, false).finalVerdict)
        .toBe("human_legal_review_required");
    }
  );

  it.each([
    ["supported", "supporting"], ["partially_supported", "supporting"],
    ["conflicting_evidence", "conflicting"],
  ] as const)("does not accept %s based only on nonbinding guidance", (modelVerdict, role) => {
    const guidance = [{ ...mockHydratedCitations[0]!, role,
      evidence: { ...mockHydratedCitations[0]!.evidence, binding_class: "official_guidance" as const } }];
    expect(determineVerdict("legal_compliance", guidance, modelVerdict, false).finalVerdict)
      .toBe("human_legal_review_required");
  });

  it.each(["supported", "partially_supported", "conflicting_evidence"] as const)(
    "does not accept %s when binding law is contextual but directional citation is nonbinding", modelVerdict => {
      const bindingContext = { ...mockHydratedCitations[0]!, role: "contextual" as const };
      const guidanceDirection = { ...mockHydratedCitations[0]!, chunk_id: "guidance",
        role: modelVerdict === "conflicting_evidence" ? "conflicting" as const : "supporting" as const,
        evidence: { ...mockHydratedCitations[0]!.evidence, chunk_id: "guidance",
          binding_class: "official_guidance" as const } };
      expect(determineVerdict("legal_compliance", [bindingContext, guidanceDirection], modelVerdict, false).finalVerdict)
        .toBe("human_legal_review_required");
    }
  );

  it.each(["supported", "partially_supported"] as const)(
    "requires human review when %s conflicts with both supporting and conflicting binding citations",
    modelVerdict => {
      const bindingConflict = { ...mockHydratedCitations[0]!, chunk_id: "binding-conflict",
        role: "conflicting" as const,
        evidence: { ...mockHydratedCitations[0]!.evidence, chunk_id: "binding-conflict",
          binding_class: "binding_law" as const } };
      expect(determineVerdict("legal_compliance", [mockHydratedCitations[0]!, bindingConflict],
        modelVerdict, false).finalVerdict).toBe("human_legal_review_required");
    }
  );

  it("does not report a binding-law conflict from two nonbinding directional citations and binding context", () => {
    const bindingContext = { ...mockHydratedCitations[0]!, role: "contextual" as const };
    const guidanceSupport = { ...mockHydratedCitations[0]!, chunk_id: "guidance-support", role: "supporting" as const,
      evidence: { ...mockHydratedCitations[0]!.evidence, chunk_id: "guidance-support",
        binding_class: "official_guidance" as const } };
    const guidanceConflict = { ...guidanceSupport, chunk_id: "guidance-conflict", role: "conflicting" as const,
      evidence: { ...guidanceSupport.evidence, chunk_id: "guidance-conflict" } };
    expect(determineVerdict("legal_compliance", [bindingContext, guidanceSupport, guidanceConflict],
      "conflicting_evidence", false).finalVerdict).toBe("human_legal_review_required");
  });

  it("does not report a binding-law conflict when only one direction is binding", () => {
    const guidanceConflict = { ...mockHydratedCitations[0]!, chunk_id: "guidance-conflict", role: "conflicting" as const,
      evidence: { ...mockHydratedCitations[0]!.evidence, chunk_id: "guidance-conflict",
        binding_class: "official_guidance" as const } };
    expect(determineVerdict("legal_compliance", [mockHydratedCitations[0]!, guidanceConflict],
      "conflicting_evidence", false).finalVerdict).toBe("human_legal_review_required");
  });

  it("requires human review when guidance-only for absolute_advertising claims", () => {
    const guidanceOnlyCitations: HydratedCitation[] = [
      {
        chunk_id: "chunk_2",
        evidence: {
          source_id: "test_source_2",
          chunk_id: "chunk_2",
          document_id: "doc_2",
          provision_key: null,
          locator: "Section 1",
          text: "Companies should follow best practices.",
          official_url: "https://example.com/guidance",
          capture_date: "2024-01-01",
          manifest_hashed_at: "2024-01-01T00:00:00Z",
          version_date: "2023-06-01",
          in_force_from_iso: "2023-06-01",
          effective_date: "2023-06-01",
          jurisdiction: "CN",
          binding_class: "official_guidance",
          binding_level: "guideline",
          territorial_scope: "CN",
          curated: true,
          layer: "legal",
          integrity: "verified",
          model_quote: null,
        },
        quote: "should follow",
        role: "supporting",
        matchConfidence: "exact",
      },
    ];

    const { finalVerdict } = determineVerdict(
      "absolute_advertising",
      guidanceOnlyCitations,
      "supported",
      false
    );

    // Absolute claims require enterprise facts anyway
    expect(finalVerdict).toBe("insufficient_evidence");
  });

  it("requires human review when cited source is not yet in force", () => {
    const futureCitations: HydratedCitation[] = [
      {
        chunk_id: "chunk_1",
        evidence: {
          source_id: "test_source_1",
          chunk_id: "chunk_1",
          document_id: "doc_1",
          provision_key: "art_1",
          locator: "Article 1",
          text: "Future rule text.",
          official_url: "https://example.com/law/art1",
          capture_date: "2024-01-01",
          manifest_hashed_at: "2024-01-01T00:00:00Z",
          version_date: "2025-01-01",
          in_force_from_iso: "2099-01-01", // Future date
          effective_date: "2099-01-01",
          jurisdiction: "CN",
          binding_class: "binding_law",
          binding_level: "national",
          territorial_scope: "CN",
          curated: true,
          layer: "legal",
          integrity: "verified",
          model_quote: null,
        },
        quote: "future rule",
        role: "supporting",
        matchConfidence: "exact",
      },
    ];

    const { finalVerdict, reason } = determineVerdict(
      "legal_compliance",
      futureCitations,
      "supported",
      false
    );

    expect(finalVerdict).toBe("human_legal_review_required");
    expect(reason).toContain("not be in force");
  });
});

describe("Risk level determination", () => {
  const mockHydratedCitations: HydratedCitation[] = [
    {
      chunk_id: "chunk_1",
      evidence: {
        source_id: "test_source_1",
        chunk_id: "chunk_1",
        document_id: "doc_1",
        provision_key: "art_1",
        locator: "Article 1",
        text: "Test law text.",
        official_url: "https://example.com/law/art1",
        capture_date: "2024-01-01",
        manifest_hashed_at: "2024-01-01T00:00:00Z",
        version_date: "2023-01-01",
        in_force_from_iso: "2023-01-01",
        effective_date: "2023-01-01",
        jurisdiction: "CN",
        binding_class: "binding_law",
        binding_level: "national",
        territorial_scope: "CN",
        curated: true,
        layer: "legal",
        integrity: "verified",
        model_quote: null,
      },
      quote: "test",
      role: "supporting",
      matchConfidence: "exact",
    },
  ];

  it("returns high risk for contradicted absolute_advertising claims", () => {
    const risk = determineRiskLevel("absolute_advertising", "conflicting_evidence", mockHydratedCitations);
    expect(risk).toBe("high");
  });

  it("returns high risk for contradicted certification_qualification claims", () => {
    const risk = determineRiskLevel("certification_qualification", "conflicting_evidence", mockHydratedCitations);
    expect(risk).toBe("high");
  });

  it("returns medium risk for contradicted quantitative_performance claims", () => {
    const risk = determineRiskLevel("quantitative_performance", "conflicting_evidence", mockHydratedCitations);
    expect(risk).toBe("medium");
  });

  it("returns medium risk for insufficient_evidence", () => {
    const risk = determineRiskLevel("legal_compliance", "insufficient_evidence", mockHydratedCitations);
    expect(risk).toBe("medium");
  });

  it("returns medium risk for conflicting_evidence", () => {
    const risk = determineRiskLevel("legal_compliance", "conflicting_evidence", mockHydratedCitations);
    expect(risk).toBe("medium");
  });

  it("returns medium risk for supported claims without binding evidence", () => {
    const guidanceCitations: HydratedCitation[] = [
      {
        chunk_id: "chunk_2",
        evidence: {
          source_id: "test_source_2",
          chunk_id: "chunk_2",
          document_id: "doc_2",
          provision_key: null,
          locator: "Section 1",
          text: "Guidance text.",
          official_url: "https://example.com/guidance",
          capture_date: "2024-01-01",
          manifest_hashed_at: "2024-01-01T00:00:00Z",
          version_date: "2023-06-01",
          in_force_from_iso: "2023-06-01",
          effective_date: "2023-06-01",
          jurisdiction: "CN",
          binding_class: "official_guidance",
          binding_level: "guideline",
          territorial_scope: "CN",
          curated: true,
          layer: "legal",
          integrity: "verified",
          model_quote: null,
        },
        quote: "test",
        role: "supporting",
        matchConfidence: "exact",
      },
    ];

    const risk = determineRiskLevel("legal_compliance", "supported", guidanceCitations);
    expect(risk).toBe("medium");
  });

  it("returns low risk for supported legal_compliance claims with binding evidence", () => {
    const risk = determineRiskLevel("legal_compliance", "supported", mockHydratedCitations);
    expect(risk).toBe("low");
  });
});

describe("Validate and hydrate citations", () => {
  const mockEvidence: EvidenceItem[] = [
    {
      source_id: "valid_source",
      chunk_id: "chunk_1",
      document_id: "doc_1",
      provision_key: "art_1",
      locator: "Article 1",
      text: "This is the valid text that appears in the source.",
      official_url: "https://example.com/law/art1",
      capture_date: "2024-01-01",
      manifest_hashed_at: "2024-01-01T00:00:00Z",
      version_date: "2023-01-01",
      in_force_from_iso: "2023-01-01",
      effective_date: "2023-01-01",
      jurisdiction: "CN",
      binding_class: "binding_law",
      binding_level: "national",
      territorial_scope: "CN",
      curated: false,
      layer: "legal",
      integrity: "verified",
      model_quote: null,
    },
  ];

  const mockModelOutput = {
    status: "supported" as const,
    risk_level: "low" as const,
    requires_enterprise_facts: false,
    summary: "Test summary",
    legal_layer: { status: "evidence_found", notes: "", missing_evidence: [], limitations: [] },
    enterprise_layer: { status: "not_requested", notes: "", missing_evidence: [], limitations: [] },
    humanities_layer: { status: "not_requested", notes: "", missing_evidence: [], limitations: [] },
    missing_evidence: [],
    human_review_actions: [],
    citations: [] as ModelCitation[],
  };

  it("filters out invalid citations", () => {
    const citations: ModelCitation[] = [
      {
        chunk_id: "chunk_1",
        quote: "valid text that appears",
        role: "supporting",
      },
      {
        chunk_id: "invalid_chunk",
        quote: "nonexistent",
        role: "supporting",
      },
    ];

    const output = { ...mockModelOutput, citations };
    const hydrated = validateAndHydrateCitations(output, mockEvidence);

    expect(hydrated.length).toBe(1);
    expect(hydrated[0]!.chunk_id).toBe("chunk_1");
  });

  it("returns empty array when all citations are invalid", () => {
    const citations: ModelCitation[] = [
      {
        chunk_id: "invalid_1",
        quote: "nonexistent",
        role: "supporting",
      },
      {
        chunk_id: "invalid_2",
        quote: "also nonexistent",
        role: "supporting",
      },
    ];

    const output = { ...mockModelOutput, citations };
    const hydrated = validateAndHydrateCitations(output, mockEvidence);

    expect(hydrated.length).toBe(0);
  });

  it("rejects every citation for a duplicated chunk ID with conflicting roles", () => {
    const output = { ...mockModelOutput, citations: [
      { chunk_id: "chunk_1", quote: "valid text that appears", role: "supporting" as const },
      { chunk_id: "chunk_1", quote: "valid text that appears", role: "conflicting" as const },
    ] };

    expect(validateAndHydrateCitations(output, mockEvidence)).toEqual([]);
  });
});
