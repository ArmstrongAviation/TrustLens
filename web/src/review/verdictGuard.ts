import "server-only";
import type { ClaimStatus, RiskLevel, ClaimType } from "@/contracts/roles";
import type { ModelCitation, ModelClaimOutput } from "@/contracts/modelOutput";
import type { EvidenceItem } from "@/contracts/evidence";
import { requiresEnterpriseFacts } from "./classification";

/**
 * Citation hydration result - maps model citation to actual evidence.
 */
export interface HydratedCitation {
  chunk_id: string;
  evidence: EvidenceItem;
  quote: string;
  role: "supporting" | "conflicting" | "contextual";
  matchConfidence: "exact" | "partial" | "none";
}

/**
 * Decide whether server-provided evidence can independently support a legal
 * citation. Null carrier fields are permitted only for a legacy source-only
 * index; fresh indexes must provide a verified eligible carrier record.
 */
export function isLegalCitationEligible(evidence: EvidenceItem): boolean {
  if (evidence.layer !== "legal" || evidence.integrity !== "verified" || evidence.curated) {
    return false;
  }

  const retrievalRole = evidence.retrieval_role ?? null;
  const manifestation = evidence.manifestation ?? null;
  if (retrievalRole === null && manifestation === null) return true;

  return (retrievalRole === "retrieval" || retrievalRole === "alternate") &&
    (manifestation === "canonical" || manifestation === "alternate");
}

/**
 * Hydrate a model citation against local evidence.
 * Returns null if citation is invalid or unverifiable.
 */
export function hydrateCitation(
  citation: ModelCitation,
  evidence: EvidenceItem[]
): HydratedCitation | null {
  // Only legal chunks actually supplied to this review may support a citation.
  const match = evidence.find((e) => e.chunk_id === citation.chunk_id);

  if (!match || !isLegalCitationEligible(match)) {
    return null;
  }

  const quote = citation.quote.trim();
  if (!quote || !match.text.includes(quote)) {
    return null;
  }

  return {
    chunk_id: match.chunk_id,
    evidence: match,
    quote,
    role: citation.role,
    matchConfidence: "exact",
  };
}

/**
 * Validate and hydrate all citations from model output.
 */
export function validateAndHydrateCitations(
  modelOutput: ModelClaimOutput,
  evidence: EvidenceItem[]
): HydratedCitation[] {
  return assessCitations(modelOutput, evidence).hydrated;
}

function assessCitations(modelOutput: ModelClaimOutput, evidence: EvidenceItem[]) {
  const hydrated: HydratedCitation[] = [];
  const dropped = { dropped_not_returned: 0, dropped_quote_mismatch: 0,
    dropped_length: 0, dropped_duplicate: 0, dropped_ineligible: 0 };
  const idCounts = new Map<string, number>();
  for (const citation of modelOutput.citations) {
    idCounts.set(citation.chunk_id, (idCounts.get(citation.chunk_id) ?? 0) + 1);
  }

  for (const citation of modelOutput.citations) {
    if (idCounts.get(citation.chunk_id) !== 1) {
      dropped.dropped_duplicate++;
      continue;
    }
    const match = evidence.find(item => item.chunk_id === citation.chunk_id);
    if (!match) {
      dropped.dropped_not_returned++;
      continue;
    }
    if (!isLegalCitationEligible(match)) {
      dropped.dropped_ineligible++;
      continue;
    }
    if (!citation.quote.trim() || citation.quote.length > 4000) {
      dropped.dropped_length++;
      continue;
    }
    const result = hydrateCitation(citation, evidence);
    if (result) {
      hydrated.push(result);
    } else {
      dropped.dropped_quote_mismatch++;
    }
  }

  return { hydrated, dropped };
}

/**
 * Determine final verdict based on hydrated citations and claim type.
 */
export function determineVerdict(
  claimType: ClaimType,
  hydratedCitations: HydratedCitation[],
  modelVerdict: ClaimStatus,
  hasUnresolvedEnterpriseFacts: boolean
): {
  finalVerdict: ClaimStatus;
  reason: string;
} {
  // Rule 1: No valid citations → insufficient_evidence
  if (hydratedCitations.length === 0) {
    return {
      finalVerdict: "insufficient_evidence",
      reason: "No valid legal evidence found to support the claim",
    };
  }

  // Rule 2: Claims requiring enterprise facts remain insufficient
  if (requiresEnterpriseFacts(claimType) || hasUnresolvedEnterpriseFacts) {
    return {
      finalVerdict: "insufficient_evidence",
      reason: `${claimType} claims require enterprise facts, which are not available in this version`,
    };
  }

  // Directional outcomes require a directional citation and binding law.
  const supportingCitations = hydratedCitations.filter((c) => c.role === "supporting");
  const conflictingCitations = hydratedCitations.filter((c) => c.role === "conflicting");
  const directionalCitations = [...supportingCitations, ...conflictingCitations];
  const isBindingCitation = (c: HydratedCitation) =>
    c.evidence.binding_class === "binding_law" ||
    c.evidence.binding_class === "regulation" ||
    c.evidence.binding_class === "directive";
  // Contextual citations cannot supply the binding authority for a direction.
  // Every directional citation must be binding so a nonbinding source cannot
  // be presented as part of a binding conflict or directional outcome.
  const hasBindingEvidence = directionalCitations.length > 0 &&
    directionalCitations.every(isBindingCitation);
  const directionalVerdict = modelVerdict === "supported" ||
    modelVerdict === "partially_supported" || modelVerdict === "conflicting_evidence";
  if (directionalVerdict && !supportingCitations.length && !conflictingCitations.length) {
    return {
      finalVerdict: "human_legal_review_required",
      reason: "Contextual citations alone cannot establish a legal direction",
    };
  }
  if (!hasBindingEvidence && (directionalVerdict || directionalCitations.length > 1)) {
    return {
      finalVerdict: "human_legal_review_required",
      reason: "Nonbinding sources alone cannot establish a legal direction",
    };
  }

  if ((conflictingCitations.length > 0 &&
      (modelVerdict === "supported" || modelVerdict === "partially_supported")) ||
    (supportingCitations.length > 0 && conflictingCitations.length === 0 &&
      modelVerdict === "conflicting_evidence")) {
    return {
      finalVerdict: "human_legal_review_required",
      reason: "The model verdict does not match the verified citation roles",
    };
  }

  // Rule 3: Check for conflicting evidence
  if (supportingCitations.length > 0 && conflictingCitations.length > 0) {
    return {
      finalVerdict: "conflicting_evidence",
      reason: "Both supporting and conflicting evidence found",
    };
  }

  // Rule 4: Check if all cited sources are in force
  const hasExpiredSources = hydratedCitations.some((c) => {
    const inForce = c.evidence.in_force_from_iso;
    return inForce !== null && new Date(inForce) > new Date();
  });

  if (hasExpiredSources) {
    return {
      finalVerdict: "human_legal_review_required",
      reason: "One or more cited legal sources may not be in force",
    };
  }

  // Rule 5: Medium/high risk requires binding sources
  if (
    (claimType === "absolute_advertising" || claimType === "certification_qualification") &&
    !hasBindingEvidence
  ) {
    return {
      finalVerdict: "human_legal_review_required",
      reason: `${claimType} claims require binding legal sources for verification`,
    };
  }

  // Rule 6: Accept model verdict if all guards pass
  return {
    finalVerdict: modelVerdict,
    reason: "Model verdict validated against local evidence",
  };
}

/**
 * Determine risk level based on claim type and verdict.
 */
/**
 * Determine risk level based on claim type and verdict.
 */
export function determineRiskLevel(
  claimType: ClaimType,
  verdict: ClaimStatus,
  hydratedCitations: HydratedCitation[]
): RiskLevel {
  // High risk: absolute/certification claims with conflicting evidence
  if (
    (claimType === "absolute_advertising" || claimType === "certification_qualification") &&
    verdict === "conflicting_evidence"
  ) {
    return "high";
  }

  // Medium risk: quantitative claims with issues, or insufficient evidence
  if (
    (claimType === "quantitative_performance" && verdict === "conflicting_evidence") ||
    verdict === "insufficient_evidence" ||
    verdict === "conflicting_evidence"
  ) {
    return "medium";
  }

  // Medium risk: supported claims without binding evidence
  if (verdict === "supported" || verdict === "partially_supported") {
    const hasBinding = hydratedCitations.some(
      (c) =>
        c.evidence.binding_class === "binding_law" ||
        c.evidence.binding_class === "regulation" ||
        c.evidence.binding_class === "directive"
    );

    if (!hasBinding) {
      return "medium";
    }
  }

  // Low risk: supported claims with valid evidence
  if (verdict === "supported" || verdict === "partially_supported") {
    return "low";
  }

  // Default informational
  return "informational";
}

/**
 * Filter applicable rules to only those with valid hydrated citations.
 */
export function filterApplicableRules(
  applicableRules: string[],
  hydratedCitations: HydratedCitation[]
): string[] {
  const validSourceIds = new Set(
    hydratedCitations.map((c) => c.evidence.source_id)
  );

  return applicableRules.filter((sourceId) => validSourceIds.has(sourceId));
}

export type VerdictStatus = ClaimStatus;

/**
 * Apply verdict guard - orchestrates citation validation and verdict determination.
 */
export function applyVerdictGuard(
  modelOutput: ModelClaimOutput,
  modelCitations: ModelCitation[],
  evidence: EvidenceItem[],
  claimType: ClaimType,
  hasEnterpriseData: boolean
): {
  final_verdict: ClaimStatus;
  risk_level: RiskLevel;
  valid_citations: HydratedCitation[];
  citation_validation: { dropped_not_returned: number; dropped_quote_mismatch: number;
    dropped_length: number; dropped_duplicate: number; dropped_ineligible: number };
  filtered_rules: string[];
  reasoning: string;
} {
  // Hydrate and validate citations
  const { hydrated: hydratedCitations, dropped } = assessCitations(modelOutput, evidence);

  // Determine verdict with guards
  const verdictResult = determineVerdict(
    claimType,
    hydratedCitations,
    modelOutput.status,
    !hasEnterpriseData && (requiresEnterpriseFacts(claimType) || modelOutput.requires_enterprise_facts)
  );

  // Determine risk level
  const riskLevel = determineRiskLevel(claimType, verdictResult.finalVerdict, hydratedCitations);

  // Extract rule identifiers from applicable_rules field if available
  const applicableRuleIds = (modelOutput.applicable_rules || []).map((r: any) => r.rule_identifier || r);

  // Filter applicable rules to only those with valid citations
  const filteredRules = filterApplicableRules(
    applicableRuleIds,
    hydratedCitations
  );

  return {
    final_verdict: verdictResult.finalVerdict,
    risk_level: riskLevel,
    valid_citations: hydratedCitations,
    citation_validation: dropped,
    filtered_rules: filteredRules,
    reasoning: verdictResult.reason,
  };
}
