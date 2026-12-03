/**
 * Main retrieval orchestrator: BM25 → RRF → rerank → pack → trace.
 *
 * This is the entry point for all retrieval queries. It:
 * 1. Normalizes the query with the shared tokenizer
 * 2. Runs BM25 retrieval with hard scope filters
 * 3. Applies RRF score fusion (when multiple strategies are used)
 * 4. Reranks with explainable legal scoring
 * 5. Expands context and packs evidence within token limits
 * 6. Produces a detailed retrieval_trace
 *
 * Semantic retrieval is optional and obeys the configured fallback policy.
 */

import "server-only";
import type { EvidenceItem } from "@contracts/evidence";
import { BINDING_CLASSES, type BindingClass } from "@contracts/roles";
import { getRetrievalDbs } from "./dbLoader";
import { normalizeQuery, buildFtsMatch } from "./queryNormalizer";
import { retrieveBM25, type BM25Hit } from "./bm25";
import { planLegalQuery } from "./legalQueryPlan";
import type { ScopeFilter } from "./scopeFilter";
import { isPathDenied, isProvenancePath } from "./scopeFilter";
import { buildProvenancePathSet, buildRetrievalPathSet, parseCatalog, catalogCsvPath } from "@/ingestion/catalog";
import { resolveDataRoot } from "@/config/paths";

export interface RetrievalRequest {
  query: string;
  /** Original claim when a tool query has narrowed its wording. */
  claim_context?: string;
  layer: "legal" | "humanities";
  scope_filter?: ScopeFilter;
  limit?: number;
  /** Whether to use semantic retrieval (when available). Default: false. */
  use_semantic?: boolean;
}

export interface RetrievalTrace {
  normalized_query: {
    original: string;
    fts_query: string;
    token_count: number;
  };
  bm25: {
    total_candidates: number;
    filtered_count: number;
    top_score: number | null;
  };
  query_expansion: {
    applied: boolean;
    query_count: number;
    unique_candidates: number;
  };
  semantic?: {
    enabled: boolean;
    fallback_reason?: string;
  };
  rerank: {
    input_count: number;
    output_count: number;
    curated_boosted: number;
  };
  packing: {
    chunks_packed: number;
    total_tokens: number;
    stop_reason: "limit" | "exhausted";
  };
  denied_sources: Array<{ rel_path: string; reason: string }>;
  kb_version: string;
  built_at: string;
}

export interface RetrievalResult {
  evidence: EvidenceItem[];
  trace: RetrievalTrace;
}

/**
 * Retrieve evidence for a query.
 *
 * This is the main entry point for all retrieval operations.
 */
export async function retrieve(req: RetrievalRequest): Promise<RetrievalResult> {
  const limit = req.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError("Retrieval limit must be an integer between 1 and 100");
  }
  const dbs = getRetrievalDbs();
  const db = req.layer === "legal" ? dbs.legal : dbs.humanities;

  // Step 1: Normalize query
  const normalized = normalizeQuery(req.query, req.layer);
  const ftsQuery = buildFtsMatch(normalized);
  const plan = req.layer === "legal"
    ? planLegalQuery(req.query, req.claim_context)
    : { promotional: false, alternatives: [] };

  // Step 2: Load catalog source boundaries (for legal layer)
  const dataRoot = resolveDataRoot();
  let provenancePaths = new Set<string>();
  let retrievalPaths = new Set<string>();
  if (req.layer === "legal") {
    const catalogPath = catalogCsvPath(dataRoot);
    const catalogRows = await parseCatalog(catalogPath);
    provenancePaths = buildProvenancePathSet(catalogRows);
    retrievalPaths = buildRetrievalPathSet(catalogRows);
  }

  // Step 3: Run BM25 retrieval with scope filters
  const bm25Result = retrieveBM25(
    db.db,
    ftsQuery,
    req.scope_filter ?? {},
    plan.promotional ? Math.min(limit * 2, 40) : limit * 2,
    req.layer
  );
  const searches = [bm25Result.hits];
  if (plan.promotional) {
    const auxiliaryLimit = Math.floor((60 - Math.min(limit * 2, 40)) / plan.alternatives.length);
    for (const alternative of plan.alternatives) {
      const expression = buildFtsMatch(normalizeQuery(alternative, "legal"));
      searches.push(retrieveBM25(db.db, expression, req.scope_filter ?? {}, auxiliaryLimit, "legal").hits);
    }
  }

  // Step 4: Filter denied sources (defense-in-depth)
  const deniedSources: Array<{ rel_path: string; reason: string }> = [];
  const acceptedSearches = searches.map((hits) => hits.filter((hit) => {
    const pathCheck = isPathDenied(hit.rel_path);
    if (pathCheck.denied) {
      deniedSources.push({ rel_path: hit.rel_path ?? "<derived-document>", reason: pathCheck.reason || "unknown" });
      return false;
    }
    if (req.layer === "legal" && hit.retrieval_role &&
      !["retrieval", "alternate", "curated_support"].includes(hit.retrieval_role)) {
      deniedSources.push({ rel_path: hit.rel_path ?? "<derived-document>", reason: "ineligible document retrieval role" });
      return false;
    }
    if (!hit.rel_path && hit.retrieval_role !== "curated_support") {
      deniedSources.push({ rel_path: "<missing-document-path>", reason: "missing document carrier path" });
      return false;
    }
    if (hit.rel_path && isProvenancePath(hit.rel_path, provenancePaths)) {
      deniedSources.push({ rel_path: hit.rel_path, reason: "catalog provenance path" });
      return false;
    }
    if (req.layer === "legal" && hit.rel_path?.startsWith("rules/international/") &&
      !retrievalPaths.has(hit.rel_path)) {
      deniedSources.push({ rel_path: hit.rel_path, reason: "not in catalog retrieval paths" });
      return false;
    }
    return true;
  }));
  const filteredHits = [...new Map(acceptedSearches.flat().map((hit) => [hit.chunk_id, hit])).values()];

  // Step 5: Rerank with explainable legal scoring
  const reranked = plan.promotional
    ? rerankPromotional(acceptedSearches, limit)
    : rerankLegal(filteredHits, limit);

  // Step 6: Pack evidence within token limits
  const packed = packEvidence(reranked, 4000, req.layer); // Conservative limit for evidence context

  // Step 7: Build trace
  const trace: RetrievalTrace = {
    normalized_query: normalized,
    bm25: {
      total_candidates: bm25Result.total_candidates,
      filtered_count: bm25Result.filtered_count,
      top_score: bm25Result.hits.length > 0 ? bm25Result.hits[0]?.bm25_score ?? null : null,
    },
    query_expansion: {
      applied: plan.promotional,
      query_count: searches.length,
      unique_candidates: filteredHits.length,
    },
    semantic: {
      enabled: false,
      fallback_reason: "semantic retrieval not implemented in M3",
    },
    rerank: {
      input_count: filteredHits.length,
      output_count: reranked.length,
      curated_boosted: plan.promotional ? 0 : reranked.filter((h) => h.curated).length,
    },
    packing: {
      chunks_packed: packed.evidence.length,
      total_tokens: packed.total_tokens,
      stop_reason: packed.stop_reason,
    },
    denied_sources: deniedSources,
    kb_version: db.kb_version,
    built_at: dbs.built_at,
  };

  return { evidence: packed.evidence, trace };
}

function rerankPromotional(searches: BM25Hit[][], limit: number): BM25Hit[] {
  const ranked = new Map<string, { hit: BM25Hit; score: number }>();
  searches.forEach((hits, searchIndex) => {
    hits.forEach((hit, rank) => {
      const entry = ranked.get(hit.chunk_id) ?? { hit, score: 0 };
      entry.score += (searchIndex === 0 ? 1.1 : 1) / (30 + rank + 1);
      ranked.set(hit.chunk_id, entry);
    });
  });

  const entries = [...ranked.values()];
  const completeProvisions = new Set(entries
    .filter(({ hit }) => !hit.curated && hit.provision_key)
    .map(({ hit }) => `${hit.source_id}::${hit.provision_key}`));
  const topicalScore = ({ hit, score }: (typeof entries)[number]) => {
    const advertising = /广告|advertis/i.test(`${hit.title} ${hit.source_id}`);
    const directRule = advertising && /广告.{0,4}不得/.test(hit.text_original) &&
      /国家级|最高级|最佳/.test(hit.text_original);
    const financing = /债权|债务|抵押|保证合同/.test(hit.text_original);
    const complete = hit.curated && completeProvisions.has(`${hit.source_id}::${hit.provision_key}`);
    return score + (advertising ? 0.02 : 0) + (directRule ? 0.03 : 0) -
      (financing ? 0.015 : 0) - (complete ? 0.02 : 0);
  };
  entries.sort((a, b) => topicalScore(b) - topicalScore(a));
  return entries.slice(0, limit).map(({ hit }) => hit);
}

/**
 * Explainable legal reranking.
 *
 * Boost:
 * - Curated clauses (legal_clause_snapshots.md)
 * - Exact provision matches
 * - Higher binding classes
 *
 * Then sort by adjusted BM25 score.
 */
function rerankLegal(hits: BM25Hit[], limit: number): BM25Hit[] {
  const scored = hits.map((hit) => {
    let adjustedScore = hit.bm25_score;

    // Boost curated clauses (they are gold-standard interpretations)
    if (hit.curated) {
      adjustedScore -= 5.0; // BM25 scores are negative; lower = better
    }

    // Boost higher binding classes
    if (hit.binding_class === "constitution") adjustedScore -= 2.0;
    else if (hit.binding_class === "law") adjustedScore -= 1.0;
    else if (hit.binding_class === "regulation") adjustedScore -= 0.5;

    return { ...hit, adjustedScore };
  });

  // Sort by adjusted score, then take top limit
  scored.sort((a, b) => a.adjustedScore - b.adjustedScore);
  return scored.slice(0, limit);
}

/**
 * Pack evidence within token limits.
 *
 * Uses a conservative token estimate: ~3 chars per token for mixed Chinese/English.
 * Stops when the next chunk would exceed the limit.
 */
function packEvidence(
  hits: BM25Hit[],
  tokenLimit: number,
  requestLayer: "legal" | "humanities"
): { evidence: EvidenceItem[]; total_tokens: number; stop_reason: "limit" | "exhausted" } {
  const evidence: EvidenceItem[] = [];
  let totalTokens = 0;

  for (const hit of hits) {
    const chunkTokens = Math.ceil(hit.text_original.length / 3);
    if (totalTokens + chunkTokens > tokenLimit) {
      return { evidence, total_tokens: totalTokens, stop_reason: "limit" };
    }

    // Determine layer: humanities sources are "humanities", except compiler commentary is flagged separately
    const layer: "legal" | "humanities" = requestLayer;

    evidence.push({
      chunk_id: hit.chunk_id,
      source_id: hit.source_id,
      title: hit.title || null,
      document_id: hit.document_id,
      locator: hit.locator,
      text: hit.text_original,
      provision_key: hit.provision_key,
      official_url: hit.official_url,
      capture_date: hit.capture_date,
      manifest_hashed_at: hit.manifest_hashed_at,
      version_date: hit.version_date,
      in_force_from_iso: hit.in_force_from_iso,
      effective_date: hit.effective_date,
      jurisdiction: hit.jurisdiction,
      binding_class: toBindingClass(hit.binding_class),
      binding_level: hit.binding_level,
      territorial_scope: hit.territorial_scope,
      curated: hit.curated,
      layer,
      integrity: toIntegrity(hit.integrity),
      retrieval_role: hit.retrieval_role,
      manifestation: hit.manifestation,
      model_quote: null,
    });

    totalTokens += chunkTokens;
  }

  return { evidence, total_tokens: totalTokens, stop_reason: "exhausted" };
}

function toBindingClass(value: string | null): BindingClass | null {
  return value && (BINDING_CLASSES as readonly string[]).includes(value)
    ? (value as BindingClass)
    : null;
}

function toIntegrity(value: string | null | undefined): EvidenceItem["integrity"] {
  return value === "verified" || value === "mismatch" ? value : "unverified";
}
