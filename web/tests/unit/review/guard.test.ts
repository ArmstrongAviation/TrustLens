/**
 * Deterministic verdict guard tests.
 * Verifies guard behavior is consistent and predictable.
 */

import { describe, it, expect } from "vitest";
import type { ModelCitation, HydratedCitation } from "@/contracts/modelOutput";
import type { EvidenceItem } from "@/contracts/evidence";
import type { ClaimType } from "@/review/classification";
import { applyVerdictGuard, filterApplicableRules } from "@/review/verdictGuard";

describe("Verdict guard deterministic behavior", () => {
  const mockLegalEvidence: EvidenceItem[] = [
    {
      chunk_id: "chunk_001",
      document_id: "doc_001",
      source_id: "src_001",
      provision_key: "art_1",
      locator: "Article 1",
      text: "This is the legal text that supports the claim.",
      official_url: "https://example.gov/law",
      capture_date: "2024-01-01",
      manifest_hashed_at: null,
      version_date: "2023-01-01",
      in_force_from_iso: "2024-01-01",
      effective_date: "2024-01-01",
      jurisdiction: "CN",
      binding_class: "binding_law",
      binding_level: "national",
      territorial_scope: "nationwide",
      curated: false,
      layer: "legal",
      integrity: "verified",
      model_quote: null,
    },
    {
      chunk_id: "chunk_002",
      document_id: "doc_002",
      source_id: "src_002",
      provision_key: "art_2",
      locator: "Article 2",
      text: "This text conflicts with the claim.",
      official_url: "https://example.gov/law2",
      capture_date: "2024-01-01",
      manifest_hashed_at: null,
      version_date: "2023-01-01",
      in_force_from_iso: "2024-01-01",
      effective_date: "2024-01-01",
      jurisdiction: "CN",
      binding_class: "binding_law",
      binding_level: "national",
      territorial_scope: "nationwide",
      curated: false,
      layer: "legal",
      integrity: "verified",
      model_quote: null,
    },
  ];

  describe("Invalid citation dropping", () => {
    it("should drop citations with no matching evidence", () => {
      const modelOutput = {
        status: "supported" as const,
        risk_level: "low" as const,
        requires_enterprise_facts: false,
        summary: "Test",
        legal_layer: { status: "evidence_found" as const, notes: "", missing_evidence: [], limitations: [] },
        enterprise_layer: { status: "unavailable" as const, notes: "", missing_evidence: [], limitations: [] },
        humanities_layer: { status: "no_evidence" as const, notes: "", missing_evidence: [], limitations: [] },
        missing_evidence: [],
        human_review_actions: [],
        citations: [
          { chunk_id: "nonexistent_chunk", quote: "fake quote", role: "supporting" as const },
        ],
        reasoning: "Test reasoning",
      };

      const result = applyVerdictGuard(
        modelOutput,
        modelOutput.citations,
        mockLegalEvidence,
        "regulatory_compliance",
        false
      );

      expect(result.valid_citations).toHaveLength(0);
    });

    it("should drop citations with mismatched quotes", () => {
      const modelOutput = {
        status: "supported" as const,
        risk_level: "low" as const,
        requires_enterprise_facts: false,
        summary: "Test",
        legal_layer: { status: "evidence_found" as const, notes: "", missing_evidence: [], limitations: [] },
        enterprise_layer: { status: "unavailable" as const, notes: "", missing_evidence: [], limitations: [] },
        humanities_layer: { status: "no_evidence" as const, notes: "", missing_evidence: [], limitations: [] },
        missing_evidence: [],
        human_review_actions: [],
        citations: [
          { chunk_id: "chunk_001", quote: "completely different text", role: "supporting" as const },
        ],
        reasoning: "Test reasoning",
      };

      const result = applyVerdictGuard(
        modelOutput,
        modelOutput.citations,
        mockLegalEvidence,
        "regulatory_compliance",
        false
      );

      // Citation should be dropped or have low confidence
      const validCitations = result.valid_citations.filter(c => c.matchConfidence === "high" || c.matchConfidence === "medium");
      expect(validCitations.length).toBe(0);
    });

    it("should keep citations with matching evidence and quotes", () => {
      const modelOutput = {
        status: "supported" as const,
        risk_level: "low" as const,
        requires_enterprise_facts: false,
        summary: "Test",
        legal_layer: { status: "evidence_found" as const, notes: "", missing_evidence: [], limitations: [] },
        enterprise_layer: { status: "unavailable" as const, notes: "", missing_evidence: [], limitations: [] },
        humanities_layer: { status: "no_evidence" as const, notes: "", missing_evidence: [], limitations: [] },
        missing_evidence: [],
        human_review_actions: [],
        citations: [
          { chunk_id: "chunk_001", quote: "legal text that supports", role: "supporting" as const },
        ],
        reasoning: "Test reasoning",
      };

      const result = applyVerdictGuard(
        modelOutput,
        modelOutput.citations,
        mockLegalEvidence,
        "regulatory_compliance",
        false
      );

      expect(result.valid_citations.length).toBeGreaterThan(0);
    });
  });

  describe("Verdict determination", () => {
    it("should return insufficient_evidence when no valid legal evidence exists", () => {
      const modelOutput = {
        status: "supported" as const,
        risk_level: "low" as const,
        requires_enterprise_facts: false,
        summary: "Test",
        legal_layer: { status: "evidence_found" as const, notes: "", missing_evidence: [], limitations: [] },
        enterprise_layer: { status: "unavailable" as const, notes: "", missing_evidence: [], limitations: [] },
        humanities_layer: { status: "no_evidence" as const, notes: "", missing_evidence: [], limitations: [] },
        missing_evidence: [],
        human_review_actions: [],
        citations: [],
        reasoning: "Test reasoning",
      };

      const result = applyVerdictGuard(
        modelOutput,
        [],
        [],
        "regulatory_compliance",
        false
      );

      expect(result.final_verdict).toBe("insufficient_evidence");
    });

    it("should handle conflicting evidence correctly", () => {
      const modelOutput = {
        status: "conflicting_evidence" as const,
        risk_level: "medium" as const,
        requires_enterprise_facts: false,
        summary: "Test",
        legal_layer: { status: "evidence_found" as const, notes: "", missing_evidence: [], limitations: [] },
        enterprise_layer: { status: "unavailable" as const, notes: "", missing_evidence: [], limitations: [] },
        humanities_layer: { status: "no_evidence" as const, notes: "", missing_evidence: [], limitations: [] },
        missing_evidence: [],
        human_review_actions: [],
        citations: [
          { chunk_id: "chunk_001", quote: "supports", role: "supporting" as const },
          { chunk_id: "chunk_002", quote: "conflicts", role: "conflicting" as const },
        ],
        reasoning: "Test reasoning",
      };

      const result = applyVerdictGuard(
        modelOutput,
        modelOutput.citations,
        mockLegalEvidence,
        "regulatory_compliance",
        false
      );

      expect(result.final_verdict).toBe("conflicting_evidence");
    });
  });

  describe("Applicable rules filtering", () => {
    it("should only include rules with valid citations", () => {
      const mockCitations: HydratedCitation[] = [
        {
          chunk_id: "chunk_001",
          evidence: mockLegalEvidence[0]!,
          quote: "test quote",
          role: "supporting",
          matchConfidence: "high",
        },
      ];

      const applicableRules = ["src_001", "src_002", "src_999"];
      const filtered = filterApplicableRules(applicableRules, mockCitations);

      expect(filtered).toContain("src_001");
      expect(filtered).not.toContain("src_002");
      expect(filtered).not.toContain("src_999");
    });

    it("should return empty array when no rules have valid citations", () => {
      const mockCitations: HydratedCitation[] = [];
      const applicableRules = ["src_001", "src_002"];
      const filtered = filterApplicableRules(applicableRules, mockCitations);

      expect(filtered).toHaveLength(0);
    });
  });

  describe("Humanities evidence separation", () => {
    it("should not allow humanities evidence to affect legal verdict", () => {
      const humanitiesEvidence: EvidenceItem = {
        chunk_id: "hum_001",
        document_id: "hum_doc_001",
        source_id: "analects_1",
        provision_key: null,
        locator: "Book 1",
        text: "Confucius said about 信",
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

      const modelOutput = {
        status: "supported" as const,
        risk_level: "low" as const,
        requires_enterprise_facts: false,
        summary: "Test",
        legal_layer: { status: "evidence_found" as const, notes: "", missing_evidence: [], limitations: [] },
        enterprise_layer: { status: "unavailable" as const, notes: "", missing_evidence: [], limitations: [] },
        humanities_layer: { status: "evidence_found" as const, notes: "", missing_evidence: [], limitations: [] },
        missing_evidence: [],
        human_review_actions: [],
        citations: [
          { chunk_id: "hum_001", quote: "about 信", role: "supporting" as const },
        ],
        reasoning: "Test reasoning",
      };

      // Guard should only validate against legal evidence
      const result = applyVerdictGuard(
        modelOutput,
        modelOutput.citations,
        mockLegalEvidence, // Only legal evidence passed
        "regulatory_compliance",
        false
      );

      // Humanities citation should not validate against legal evidence
      expect(result.valid_citations.length).toBe(0);
    });
  });

  describe("Enterprise facts guard", () => {
    it("should not fabricate enterprise facts in M4", () => {
      const modelOutput = {
        status: "supported" as const,
        risk_level: "medium" as const,
        requires_enterprise_facts: true,
        summary: "Test",
        legal_layer: { status: "evidence_found" as const, notes: "", missing_evidence: [], limitations: [] },
        enterprise_layer: { status: "unavailable" as const, notes: "", missing_evidence: ["Enterprise data required"], limitations: [] },
        humanities_layer: { status: "no_evidence" as const, notes: "", missing_evidence: [], limitations: [] },
        missing_evidence: ["Company financial data"],
        human_review_actions: [],
        citations: [],
        reasoning: "Test reasoning",
      };

      const result = applyVerdictGuard(
        modelOutput,
        [],
        mockLegalEvidence,
        "enterprise_claim",
        false // No enterprise data available
      );

      // Should require human review when enterprise facts are needed but unavailable
      expect(result.final_verdict).toBe("insufficient_evidence");
    });
  });
});
