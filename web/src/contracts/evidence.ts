/**
 * Evidence types shared across retrieval, review, and API layers.
 * Frozen at M0.
 */
import type {
  BindingClass,
  LayerStatus,
  RemoteEnterpriseEvidenceStatus,
} from "./roles";
export type { RemoteEnterpriseEvidenceStatus } from "./roles";

/**
 * File/carrier eligibility recorded for a document, never a topical catalog label.
 * `curated_support` is a synthetic retrieval aid and cannot independently support a
 * legal citation.
 */
export const DOCUMENT_RETRIEVAL_ROLES = [
  "retrieval",
  "alternate",
  "provenance",
  "excluded_access_page",
  "curated_support",
] as const;
export type DocumentRetrievalRole = (typeof DOCUMENT_RETRIEVAL_ROLES)[number];

/** How this document relates to the authoritative carrier. */
export const DOCUMENT_MANIFESTATIONS = [
  "canonical",
  "alternate",
  "curated_excerpt",
] as const;
export type DocumentManifestation = (typeof DOCUMENT_MANIFESTATIONS)[number];

export interface EvidenceItem {
  chunk_id: string;
  document_id: string;
  source_id: string;
  /** Authoritative source title; optional for compatibility with older responses. */
  title?: string | null;
  provision_key: string | null;
  locator: string;
  /** Server's authoritative text — always displayed instead of the model's quote. */
  text: string;
  official_url: string | null;
  capture_date: string | null;
  manifest_hashed_at: string | null;
  version_date: string | null;
  in_force_from_iso: string | null;
  effective_date: string | null;
  jurisdiction: string | null;
  binding_class: BindingClass | null;
  binding_level: string | null;
  territorial_scope: string | null;
  curated: boolean;
  layer: "legal" | "humanities";
  integrity: "verified" | "unverified" | "mismatch";
  /**
   * File-level carrier metadata. Fresh indexes always populate both; null or
   * undefined indicates a legacy source-only index and must not be presented as
   * a verified carrier claim.
   */
  retrieval_role?: DocumentRetrievalRole | null;
  manifestation?: DocumentManifestation | null;
  /** The model's raw quote, for reference only; display text instead. */
  model_quote: string | null;
}

/**
 * A remote enterprise result returned by the configured web-search backend.
 * This is deliberately not an EvidenceItem: it has no local chunk/document ID,
 * is never inserted into the legal retrieval index, and is never a verified
 * legal citation. `provider_attested` and `search_api_attested` mean only that
 * the configured provider/search API supplied the URL and excerpt; they do not
 * mean TrustLens fetched or independently verified the source.
 */
export const REMOTE_ENTERPRISE_SOURCE_TYPES = [
  "company_official",
  "regulator",
  "exchange",
  "government_registry",
  "court",
] as const;
export type RemoteEnterpriseSourceType = (typeof REMOTE_ENTERPRISE_SOURCE_TYPES)[number];
export type RemoteEnterpriseSearchBackend = "native" | "bocha";

export interface EnterpriseEvidenceSelection {
  status: "selected" | "no_selection" | "unavailable";
  selected_evidence_ids: string[];
  summary: string | null;
  uncertainty: string | null;
  model: string | null;
  usage: { input_tokens?: number; output_tokens?: number } | null;
  error_code?: string;
}

export interface RemoteEnterpriseEvidence {
  evidence_id: string;
  provider: "grok" | "gpt";
  search_backend?: RemoteEnterpriseSearchBackend;
  citation_id: string;
  url: string;
  /** Retained only when a reviewed, exact URL redirect mapping was applied. */
  original_url?: string;
  url_normalization?: "operator_checked_https_mapping";
  title: string;
  publisher: string | null;
  source_type: RemoteEnterpriseSourceType;
  subject: string;
  published_date: string | null;
  /** Provider-returned excerpt; no URL fetch is performed by this lane. */
  excerpt: string;
  /** Explicit alias for consumers that need to distinguish provider text. */
  provider_excerpt?: string;
  /** Explicit alias retained for wire/provenance consumers. */
  raw_excerpt?: string;
  validation_status: RemoteEnterpriseEvidenceStatus;
  validation_reasons: string[];
  retrieved_at: string;
}

export interface RemoteEnterpriseEvidenceRejection {
  citation_id: string | null;
  url: string | null;
  reason:
    | "missing_citation"
    | "citation_mismatch"
    | "non_https_url"
    | "invalid_url"
    | "unsupported_source"
    | "subject_mismatch"
    | "missing_date"
    | "invalid_date"
    | "date_after_claim"
    | "missing_title"
    | "missing_excerpt"
    | "excerpt_mismatch"
    | "duplicate_url"
    | "max_results";
}

export interface EnterpriseWebEvidenceResult {
  provider: "grok" | "gpt";
  search_backend?: RemoteEnterpriseSearchBackend;
  query: string;
  received_count?: number;
  accepted_count?: number;
  search_scope?: { mode: "official_domains"; domains: string[] };
  status: RemoteEnterpriseEvidenceStatus | "not_requested";
  evidence: RemoteEnterpriseEvidence[];
  rejected: RemoteEnterpriseEvidenceRejection[];
  warnings: string[];
  usage: { input_tokens?: number; output_tokens?: number } | null;
  model: string | null;
  error_code?: string;
  enrichment?: EnterpriseEvidenceSelection;
}

export interface LayerResult {
  /** Display-only selection; original evidence and retrieval status remain authoritative. */
  excerpt_selection?: HumanitiesSelection;
  status: LayerStatus;
  evidence: EvidenceItem[];
  /** Isolated remote enterprise lane; never mixed into local legal evidence. */
  remote_evidence?: RemoteEnterpriseEvidence[];
  enterprise_selection?: EnterpriseEvidenceSelection;
  missing_evidence: string[];
  limitations: string[];
}

export interface HumanitiesSelection {
  status: "not_requested" | "no_candidates" | "no_selection" | "selected" | "failed";
  reason?: "timeout" | "refusal" | "truncated" | "invalid_selection" | "provider_error" | "input_budget" | "retrieval_error";
  model_used: string | null;
  excerpts: Array<{ chunk_id: string; start: number; end: number; text: string }>;
}

export interface StageMetric {
  stage: string;
  duration_ms: number;
  input_count: number;
  output_count: number;
  filtered_count: number;
  filter_reasons: Record<string, number>;
  error?: string;
}

export interface ToolCallRecord {
  round: number;
  reason: string;
  /** Normalised query only — never the raw claim. */
  query_summary: string;
  status: "ok" | "no_new_evidence" | "error";
  new_evidence_count: number;
  stage_metrics: StageMetric[];
}

export interface RetrievalTrace {
  rounds: number;
  normalized_queries: string[];
  tool_calls: ToolCallRecord[];
  filtered_counts: Record<string, number>;
  citation_validation: {
    total_cited: number;
    valid: number;
    dropped_not_returned: number;
    dropped_quote_mismatch: number;
    dropped_length: number;
  };
  stop_reason: string;
  provider_usage: { input_tokens?: number; output_tokens?: number } | null;
  enterprise_web_search?: {
    status: "not_requested" | "provider_attested" | "search_api_attested" | "search_unavailable" | "validation_failed";
    provider: "grok" | "gpt";
    candidate_count: number;
    /** Separate raw search count from accepted evidence; candidate_count is legacy accepted count. */
    received_count?: number;
    accepted_count?: number;
    rejected_count: number;
    cache_hit: boolean;
    deduplicated: boolean;
    usage: { input_tokens?: number; output_tokens?: number } | null;
    source_call_usage: { input_tokens?: number; output_tokens?: number } | null;
    provider_calls: 0 | 1;
    enrichment_calls?: 0 | 1;
    search_backend?: RemoteEnterpriseSearchBackend;
    enrichment?: EnterpriseEvidenceSelection;
  };
}

export interface EvidencePack {
  items: EvidenceItem[];
  total_tokens_estimate: number;
  dedup_count: number;
  suppressed_alternate_count: number;
}
