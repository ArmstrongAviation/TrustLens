/**
 * Data governance roles, binding classes, document types and error codes.
 * Frozen at M0 — all agents read this, the main loop writes it.
 */

export const ROLES = [
  "LEGAL_RULE",
  "LEGAL_METADATA",
  "HUMANITIES_AUX",
  "PROVENANCE_ONLY",
  "CONTROL_OR_REGISTRY",
  "ENTERPRISE_NOT_READY",
  "EVAL_ONLY",
  "UNLISTED",
] as const;
export type Role = (typeof ROLES)[number];

export const BINDING_CLASSES = [
  "binding_law",
  "regulation",
  "directive",
  "official_guidance",
  "technical_framework",
  // Reserved enterprise classes — always return unavailable_not_ready at query time.
  "enterprise_self_report",
  "enforcement_case",
  "entity_matching_record",
] as const;
export type BindingClass = (typeof BINDING_CLASSES)[number];

export const ENTERPRISE_DOCUMENT_TYPES = new Set<BindingClass>([
  "enterprise_self_report",
  "enforcement_case",
  "entity_matching_record",
]);

export const DOCUMENT_TYPES = BINDING_CLASSES;
export type DocumentType = BindingClass;

export const JURISDICTIONS = ["CN", "US", "EU"] as const;
export type Jurisdiction = (typeof JURISDICTIONS)[number];

export const CLAIM_STATUSES = [
  "supported",
  "partially_supported",
  "insufficient_evidence",
  "conflicting_evidence",
  "human_legal_review_required",
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const RISK_LEVELS = ["informational", "low", "medium", "high"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const CLAIM_TYPES = [
  "absolute_advertising",
  "quantitative_performance",
  "certification_qualification",
  "legal_compliance",
  "unknown",
] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

export const LAYER_STATUSES = [
  "evidence_found",
  "no_evidence",
  "unavailable_not_ready",
  "not_requested",
  "not_applicable",
  // Remote enterprise evidence is provider-attested, not locally verified law.
  "provider_attested",
  "search_api_attested",
  "search_unavailable",
  "validation_failed",
] as const;
export type LayerStatus = (typeof LAYER_STATUSES)[number];

/** Statuses for the isolated remote enterprise-evidence lane. */
export const REMOTE_ENTERPRISE_EVIDENCE_STATUSES = [
  "provider_attested",
  "search_api_attested",
  "search_unavailable",
  "validation_failed",
] as const;
export type RemoteEnterpriseEvidenceStatus = (typeof REMOTE_ENTERPRISE_EVIDENCE_STATUSES)[number];

export const BIAS_FINDING_TYPES = [
  "cultural_bias",
  "accessibility_risk",
  "demographic_stereotyping",
  "language_assumption",
  "software_defect",
] as const;
export type BiasFindingType = (typeof BIAS_FINDING_TYPES)[number];

export const SEARCH_MODES = ["keyword", "hybrid"] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];

export const SEARCH_REASONS = [
  "initial_search",
  "insufficient_evidence",
  "conflicting_evidence",
  "definition_or_exception",
  "cross_reference",
] as const;
export type SearchReason = (typeof SEARCH_REASONS)[number];

export const STOP_REASONS = [
  "final_answer",
  "no_new_evidence",
  "max_rounds",
  "token_budget",
  "time_budget",
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const ERROR_CODES = [
  "PROVIDER_NOT_CONFIGURED",
  "PROVIDER_CAPABILITY",
  "PROVIDER_POLICY_VIOLATION",
  "PROVIDER_TIMEOUT",
  "PROVIDER_ERROR",
  "MODEL_OUTPUT_INVALID",
  "MODEL_OUTPUT_TRUNCATED",
  "VALIDATION_ERROR",
  "RATE_LIMIT",
  "SECRET_DETECTED",
  "DATA_GOVERNANCE_VIOLATION",
  "COMPANY_NAME_REQUIRED_FOR_WEB_EVIDENCE",
  "INTERNAL_ERROR",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const INTEGRITY_STATES = ["verified", "unverified", "mismatch"] as const;
export type IntegrityState = (typeof INTEGRITY_STATES)[number];
