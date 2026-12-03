/**
 * Query normalization for retrieval.
 *
 * Uses the same tokenizer as ingestion to ensure query tokens match index tokens.
 * Produces space-joined token strings for FTS5 MATCH queries.
 */

import "server-only";
import { tokenize, buildFts5Match } from "@contracts/tokenize";

export interface NormalizedQuery {
  /** Original query text */
  original: string;
  /** Space-joined tokens for FTS5 MATCH (same tokenization as index) */
  fts_query: string;
  /** Token count */
  token_count: number;
}

/**
 * Normalize a query string for FTS5 retrieval.
 *
 * Uses the "index" tokenization mode (same as legal layer ingestion):
 * - Chinese: CJK bigrams + unigrams for single-character terms
 * - Latin: lowercased words
 * - Numbers preserved
 * - Article references (第X条, art-N, sec-N) preserved
 *
 * Returns a space-joined token string ready for FTS5 MATCH.
 */
export function normalizeQuery(query: string, layer: "legal" | "humanities"): NormalizedQuery {
  const mode = layer === "humanities" ? "humanities" : "query";
  const tokens = tokenize(query, mode);

  return {
    original: query,
    fts_query: buildFts5Match(tokens),
    token_count: tokens.length,
  };
}

/**
 * Build an FTS5 MATCH expression from normalized tokens.
 *
 * Delegates to buildFts5Match() from contracts/tokenize.ts, which:
 * - Wraps each token in double quotes for exact matching
 * - Joins with OR for better recall
 * - Escapes internal quotes to prevent injection
 */
export function buildFtsMatch(normalized: NormalizedQuery): string {
  return normalized.fts_query;
}
