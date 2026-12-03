/**
 * The schema for what the model is expected to return.
 * The server composes the full API response; the model only returns this subset.
 * Frozen at M0.
 */

/** A citation from the model — validated and hydrated server-side. */
export interface ModelCitation {
  chunk_id: string;
  /** The model's quote. Server verifies this against the actual chunk text. */
  quote: string;
  /** "supporting" | "conflicting" | "contextual" */
  role: "supporting" | "conflicting" | "contextual";
}

/** A display-only remote citation; never hydrated as a legal chunk citation. */
export interface ModelRemoteCitation {
  evidence_id: string;
  quote: string;
  role: "supporting" | "conflicting" | "contextual";
}

export interface ModelLayerNote {
  status: string;
  notes: string;
  missing_evidence: string[];
  limitations: string[];
}

/** What the model returns for claim review. */
export interface ModelClaimOutput {
  explanation?: {
    assessment: string;
    legal_basis: Array<{ chunk_id: string; explanation: string }>;
    correction: string;
    suggested_revision: string | null;
  };
  status:
    | "supported"
    | "partially_supported"
    | "insufficient_evidence"
    | "conflicting_evidence"
    | "human_legal_review_required";
  risk_level: "informational" | "low" | "medium" | "high";
  /**
   * When true, the verdict guard downgrades status to insufficient_evidence
   * because the claim type depends on enterprise facts that are unavailable.
   */
  requires_enterprise_facts: boolean;
  summary: string;
  legal_layer: ModelLayerNote;
  enterprise_layer: ModelLayerNote;
  humanities_layer: ModelLayerNote;
  missing_evidence: string[];
  human_review_actions: string[];
  citations: ModelCitation[];
  /** Kept separate from local legal citations and ignored by verdict guards. */
  remote_citations?: ModelRemoteCitation[];
  reasoning?: string;
  applicable_rules?: Array<{ rule_identifier: string; status: string }>;
}

/** What the model returns for bias review. */
export interface ModelBiasOutput {
  explanation?: {
    assessment: string;
    /** Zero-based indices into the model's findings, checked before filtering. */
    finding_indices: number[];
    correction: string;
    suggested_revision: string | null;
  };
  overall_assessment: string;
  findings: Array<{
    type: string;
    description: string;
    line_start: number | null;
    line_end: number | null;
    snippet: string;
    recommendation: string;
  }>;
  limitations: string[];
}
