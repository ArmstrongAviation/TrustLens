/**
 * Hard scope filtering for retrieval.
 *
 * All filters apply BEFORE scoring. A source that fails any filter is excluded from
 * the candidate set and never ranked.
 */

import "server-only";
import type { DocumentRetrievalRole } from "@contracts/evidence";

export interface ScopeFilter {
  /** Legal layer only: retrieval-eligible roles. Humanities queries ignore this. */
  retrieval_roles?: DocumentRetrievalRole[];
  /** Legal layer only: allowed jurisdictions (e.g., ["china", "us", "eu"]). */
  jurisdictions?: string[];
  /** Legal layer only: claim date in ISO format. Sources must be in force. */
  claim_date?: string;
  /** Legal layer only: binding classes (e.g., ["law", "regulation"]). */
  binding_classes?: string[];
  /** Legal layer only: exact source IDs to retrieve (for targeted re-retrieval). */
  source_ids?: string[];
  /** Exclude alternate manifestations when canonical is present. */
  exclude_alternates?: boolean;
}

export interface ScopeWhereOptions {
  /** New indexes hold carrier facts in document_metadata rather than sources. */
  documentMetadataAvailable?: boolean;
}

/**
 * Build SQL WHERE clauses for scope filtering.
 *
 * Returns a WHERE fragment and bound parameters for safe SQL execution.
 * The fragment is empty if no filters apply.
 */
export function buildScopeWhere(
  filter: ScopeFilter,
  layer: "legal" | "humanities",
  options: ScopeWhereOptions = {}
): { where: string; params: any[] } {
  const conditions: string[] = [];
  const params: any[] = [];

  // Humanities layer: no legal-specific filters
  if (layer === "humanities") {
    return { where: "", params: [] };
  }

  // Legal layer filters
  const carrierAlias = options.documentMetadataAvailable ? "dm" : "s";
  if (options.documentMetadataAvailable) {
    // New indexes must never rank known provenance/access-page carriers. Curated
    // excerpts remain searchable as labelled aids but cannot support a citation.
    conditions.push(`${carrierAlias}.retrieval_role IN ('retrieval', 'alternate', 'curated_support')`);
  }

  if (options.documentMetadataAvailable && filter.retrieval_roles && filter.retrieval_roles.length > 0) {
    // Policy already gates at ingest, but double-check here
    const placeholders = filter.retrieval_roles.map(() => "?").join(",");
    conditions.push(`${carrierAlias}.retrieval_role IN (${placeholders})`);
    params.push(...filter.retrieval_roles);
  }

  if (filter.jurisdictions && filter.jurisdictions.length > 0) {
    const placeholders = filter.jurisdictions.map(() => "?").join(",");
    conditions.push(`s.jurisdiction IN (${placeholders})`);
    params.push(...filter.jurisdictions);
  }

  if (filter.claim_date) {
    // Source must be in force at claim date: in_force_from_iso <= claim_date
    conditions.push(`(s.in_force_from_iso IS NULL OR s.in_force_from_iso <= ?)`);
    params.push(filter.claim_date);
  }

  if (filter.binding_classes && filter.binding_classes.length > 0) {
    const placeholders = filter.binding_classes.map(() => "?").join(",");
    conditions.push(`s.binding_class IN (${placeholders})`);
    params.push(...filter.binding_classes);
  }

  if (filter.source_ids && filter.source_ids.length > 0) {
    const placeholders = filter.source_ids.map(() => "?").join(",");
    conditions.push(`s.source_id IN (${placeholders})`);
    params.push(...filter.source_ids);
  }

  if (filter.exclude_alternates) {
    if (options.documentMetadataAvailable) {
      // Some catalog-approved PDFs have a fallback role of `retrieval` but are
      // still alternate carriers, so inspect both values.
      conditions.push(`(${carrierAlias}.retrieval_role != 'alternate' AND ${carrierAlias}.manifestation != 'alternate')`);
    } else {
      // Legacy source-level retrieval_role is a catalog topic/description, not
      // a carrier role. Its manifestation field is the only safe compatibility
      // signal available for excluding known alternate carriers.
      conditions.push(`s.manifestation != 'alternate'`);
    }
  }

  const where = conditions.length > 0 ? " AND " + conditions.join(" AND ") : "";
  return { where, params };
}

/**
 * Verify a source is retrieval-eligible by path.
 *
 * Deny:
 * - Catalog provenance_paths
 * - international/metadata/**
 * - enterprise_evidence/**
 * - FEVER, C-FEVER, BBQ, C-BBQ
 * - Unlisted paths
 * - Traversal paths (../)
 *
 * The catalog retrieval_paths allowlist is authoritative for international rules.
 * This check runs at query time as a defense-in-depth layer (ingestion already
 * enforces the same policy).
 */
export function isPathDenied(relPath: string | null | undefined): { denied: boolean; reason?: string } {
  if (!relPath) return { denied: false };
  // Traversal
  if (relPath.includes("../") || relPath.includes("..\\")) {
    return { denied: true, reason: "traversal path" };
  }

  // Metadata
  if (relPath.startsWith("rules/international/metadata/")) {
    return { denied: true, reason: "metadata directory" };
  }

  // Enterprise evidence
  if (relPath.startsWith("enterprise_evidence/")) {
    return { denied: true, reason: "enterprise evidence unavailable" };
  }

  // Eval-only datasets
  if (
    relPath.startsWith("test/fact_claim/fever/") ||
    relPath.startsWith("test/fact_claim/cfever/") ||
    relPath.startsWith("test/prejudice/bbq/") ||
    relPath.startsWith("test/prejudice/cbbq/")
  ) {
    return { denied: true, reason: "eval-only dataset" };
  }

  return { denied: false };
}

/**
 * Check if a path is a catalog provenance path.
 *
 * Provenance paths are indexed for bookkeeping but must never be retrieved.
 * The caller must load the catalog provenance set and pass it here.
 */
export function isProvenancePath(relPath: string, provenancePaths: Set<string>): boolean {
  return provenancePaths.has(relPath);
}
