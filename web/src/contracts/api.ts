/**
 * API request and response shapes.
 * Frozen at M0.
 */
import type { ClaimStatus, RiskLevel, ClaimType, LayerStatus, ErrorCode } from "./roles";
import type {
  EvidenceItem,
  EnterpriseWebEvidenceResult,
  LayerResult,
  RemoteEnterpriseEvidence,
  RetrievalTrace,
} from "./evidence";

// ─── Claim Review ─────────────────────────────────────────────────────────────

export interface ReviewExplanation {
  /** Server-validated sections; absent only on legacy responses. */
  sections?: {
    conclusion: string;
    evidence: ExplanationEvidence[];
    correction: string;
    caveat: string;
  };
  /** A readable paragraph assembled only after evidence/finding validation. */
  text: string;
  suggested_revision: string | null;
  language: "zh" | "en";
  /** Guard explanations must not be presented as model-generated analysis. */
  origin: "model" | "guard";
}

export type ExplanationEvidence = {
  number: number;
  title: string;
  explanation: string;
  quote: string;
} & ({ kind: "legal"; chunk_id: string } | {
  kind: "finding"; finding_index: number; line_start: number | null; line_end: number | null;
});

export interface ClaimReviewRequest {
  /** Max 2000 characters. */
  claim: string;
  jurisdiction: "CN" | "US" | "EU";
  /** ISO date or null. */
  claimDate: string | null;
  /**
   * Not sent to model. Echoed into enterprise.missing_evidence as
   * "no entity-matching record available in this version."
   */
  companyName: string | null;
  /** Input language hint for segmenter and tokenizer. */
  language: "zh" | "en";
  /** Language of the explanation, independent of the input-language hint. */
  responseLanguage?: "zh" | "en";
  includeHumanitiesContext: boolean | null;
  /** Explicit opt-in for the isolated provider web-search enterprise lane. */
  includeEnterpriseWebEvidence?: boolean;
  provider: "grok" | "openai_codex_compatible";
}

export interface ApplicableRule {
  source_id: string;
  locator: string;
  title: string;
  jurisdiction: string | null;
  binding_class: string | null;
  official_url: string | null;
}

export interface ClaimReviewResponse {
  /** Model from this completed provider request; absent on legacy/fixture results. */
  model_used?: string | null;
  status: ClaimStatus;
  risk_level: RiskLevel;
  claim_type: ClaimType;
  claim: string;
  jurisdiction: "CN" | "US" | "EU";
  as_of_date: string | null;
  summary: string;
  review_explanation?: ReviewExplanation;
  layers: {
    legal: LayerResult;
    enterprise: LayerResult;
    humanities: LayerResult;
  };
  /** Remote evidence is display-only and does not alter the legal verdict. */
  enterprise_web_evidence?: EnterpriseWebEvidenceResult;
  remote_enterprise_evidence?: RemoteEnterpriseEvidence[];
  supporting_evidence: EvidenceItem[];
  conflicting_evidence: EvidenceItem[];
  missing_evidence: string[];
  applicable_rules: ApplicableRule[];
  human_review_actions: string[];
  limitations: string[];
  knowledge_base_version: string;
  retrieval_trace: RetrievalTrace;
}

/**
 * Returned (HTTP 503) when the provider is not configured.
 * The preview shows a local BM25 retrieval result — it is explicitly
 * labelled "retrieval preview — no model judgment" and must never be
 * presented as an AI verdict.
 */
export interface ClaimConfigErrorResponse {
  error: { code: ErrorCode; message: string; request_id: string };
  preview: {
    type: "retrieval_preview_no_model_judgment";
    label: "retrieval preview — no model judgment";
    claim_type: ClaimType;
    results: Array<{
      chunk_id: string;
      locator: string;
      text: string;
      source_id: string;
    }>;
  } | null;
  /** Always true — MOCK fixtures are accessible via explicit user action. */
  mockFixturesAvailable: true;
}

// ─── Bias Review ──────────────────────────────────────────────────────────────

export interface BiasReviewRequest {
  responseLanguage?: "zh" | "en";
  /** Max 40 000 characters. */
  code: string;
  programmingLanguage: string | null;
  productContext: string | null;
  targetUsers: string | null;
  /** Provider for code review; defaults to the existing OpenAI-compatible path. */
  provider?: "openai_codex_compatible" | "claude";
}

export interface BiasReviewResponse {
  /** Provider-reported model, or the requested model if the provider omits it. */
  model_used?: string | null;
  status: "completed" | "configuration_error" | "error";
  overall_assessment: string;
  review_explanation?: ReviewExplanation;
  findings: Array<{
    type: string;
    description: string;
    line_start: number | null;
    line_end: number | null;
    snippet: string;
    recommendation: string;
  }>;
  limitations: string[];
  evaluation_dataset_notes: string[];
}

// ─── Health ───────────────────────────────────────────────────────────────────

export interface HealthResponse {
  status: "healthy" | "degraded" | "unavailable" | "error";
  timestamp?: string;
  retrieval?: {
    pointer: { schema_version: number; built_at: string; data_root_name: string };
    legal: { path: string; kb_version: string; sources: number; chunks: number };
    humanities: { path: string; kb_version: string; sources: number; chunks: number };
    versions: { parser: string; tokenizer: string; policy: string; database_schema: string };
  } | null;
  pointer_error?: { code: string; message: string } | null;
  providers: {
    grok: HealthProviderStatus;
    gpt: HealthProviderStatus & {
      provider?: "aizex" | "scitrace";
      backup?: {
        provider: "scitrace";
        configured: boolean;
        capabilities?: Pick<NonNullable<HealthProviderStatus["capabilities"]>, "web_search">;
      };
    };
  };
  enterprise_search?: {
    backend: "native" | "bocha";
    configured: boolean;
    max_results: number;
  };
  enterprise?: { status: "not_ready" };
  evaluation?: { datasets: Record<string, "offline_only"> };
}

interface HealthProviderStatus {
  configured: boolean;
  model?: string;
  capabilities?: {
    tools?: boolean;
    web_search: "configured" | "disabled" | "unknown";
    structured_output?: boolean;
  };
}

// ─── Shared error envelope ────────────────────────────────────────────────────

export interface ApiError {
  error: {
    code: ErrorCode;
    message: string;
    request_id: string;
    details?: unknown;
  };
}

// ─── MOCK fixture envelope ────────────────────────────────────────────────────

export interface MockFixtureEnvelope<T> {
  mock: true;
  label: "MOCK FIXTURE";
  data: T;
}
