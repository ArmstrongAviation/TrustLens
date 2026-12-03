import type { LayerResult } from "@/contracts/evidence";

export type EvidenceLayer = "legal" | "enterprise" | "humanities";
export interface CitationRoleCounts { supporting: number; conflicting: number }

/** Presentation only: roles come from server-validated citations, never the verdict. */
export function getEvidenceStatus(
  kind: EvidenceLayer,
  layer: LayerResult,
  roles: CitationRoleCounts = { supporting: 0, conflicting: 0 },
  retrievalFailed = false,
) {
  const state = (statusLabel: string, tone = "neutral") => ({
    statusLabel, statusColor: `var(--evidence-${tone})`,
  });
  // Lifecycle states take precedence over candidate counts.
  if (layer.status === "not_applicable") return state("Status: Not applicable");
  if (layer.status === "not_requested") return state("Status: Not requested");
  if (layer.status === "unavailable_not_ready") return state("Status: Unavailable — not ready");
  if (layer.status === "search_unavailable") return state("Status: Web search unavailable", "mixed");
  if (layer.status === "validation_failed") return state("Status: Web evidence failed validation", "mixed");
  if (layer.status === "search_api_attested") return state("Status: Search API evidence found", "reference");
  if (layer.status === "provider_attested") return state("Status: Provider-attested web evidence found", "reference");
  if (retrievalFailed) return state("Status: Retrieval incomplete", "mixed");
  if (layer.evidence.length === 0 && !(layer.remote_evidence?.length)) return state("Status: No relevant evidence found");
  if (kind === "humanities") return state("Status: Humanities references found", "reference");
  if (kind === "enterprise") return state("Status: Evidence found", "reference");
  if (roles.supporting && roles.conflicting) return state("Status: Supporting and opposing evidence found", "mixed");
  if (roles.conflicting) return state("Status: Opposing evidence found", "opposing");
  if (roles.supporting) return state("Status: Supporting evidence found", "supporting");
  return state("Status: Provisions retrieved; relevance unconfirmed", "reference");
}
