/**
 * BM25 retrieval against FTS5.
 *
 * Uses SQLite's built-in bm25() scoring function. Results are ordered by BM25 score
 * (lower is better; SQLite returns negative scores).
 */

import "server-only";
import type { DocumentManifestation, DocumentRetrievalRole } from "@contracts/evidence";
import type { ScopeFilter } from "./scopeFilter";
import { buildScopeWhere } from "./scopeFilter";

export interface BM25Hit {
  chunk_id: string;
  source_id: string;
  document_id: string;
  locator: string;
  text_original: string;
  provision_key: string | null;
  bm25_score: number;
  curated: boolean;
  is_compiler_commentary: boolean;
  // Source metadata
  rule_id: string | null;
  jurisdiction: string | null;
  binding_class: string | null;
  title: string;
  official_url: string | null;
  capture_date: string | null;
  manifest_hashed_at: string | null;
  effective_date: string | null;
  in_force_from_iso: string | null;
  version_date: string | null;
  binding_level: string | null;
  territorial_scope: string | null;
  source_class: string | null;
  integrity: string;
  retrieval_role: DocumentRetrievalRole | null;
  manifestation: DocumentManifestation | null;
  /** Server-only routing input. Never place it in EvidenceItem or provider payloads. */
  rel_path: string | null;
}

export interface BM25Result {
  hits: BM25Hit[];
  total_candidates: number;
  filtered_count: number;
  query_tokens: string;
}

function hasDocumentMetadata(db: any): boolean {
  return Boolean(db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'document_metadata'"
  ).get());
}

/**
 * Run BM25 retrieval against a database.
 *
 * @param db - DatabaseSync connection
 * @param ftsQuery - Space-joined tokens for FTS5 MATCH
 * @param filter - Scope filters (applied before scoring)
 * @param limit - Max hits to return
 * @param layer - "legal" or "humanities"
 */
export function retrieveBM25(
  db: any,
  ftsQuery: string,
  filter: ScopeFilter,
  limit: number,
  layer: "legal" | "humanities"
): BM25Result {
  const documentMetadataAvailable = hasDocumentMetadata(db);
  const { where, params } = buildScopeWhere(filter, layer, { documentMetadataAvailable });
  const sourceColumns = new Set<string>(
    db.prepare("PRAGMA table_info(sources)").all().map((row: any) => String(row.name))
  );
  const sourceField = (name: string): string =>
    sourceColumns.has(name) ? `s.${name}` : `NULL`;
  const documentColumns = documentMetadataAvailable
    ? new Set<string>(db.prepare("PRAGMA table_info(document_metadata)").all().map((row: any) => String(row.name)))
    : new Set<string>();
  const carrierField = (name: string, legacySourceName = name): string => {
    if (documentMetadataAvailable && documentColumns.has(name)) return `dm.${name}`;
    // Source-level roles in legacy indexes are catalog topics, not carrier facts.
    if (name === "retrieval_role" || name === "manifestation") return "NULL";
    return sourceField(legacySourceName);
  };
  const documentJoin = documentMetadataAvailable
    ? "LEFT JOIN document_metadata dm ON dm.document_id = c.document_id AND dm.source_id = c.source_id"
    : "";

  // Query: FTS5 MATCH with bm25() scoring, joined to chunks and sources
  const sql = `
    SELECT
      c.chunk_id,
      c.source_id,
      c.document_id,
      c.locator,
      c.text_original,
      c.provision_key,
      bm25(chunks_fts) AS bm25_score,
      c.curated,
      c.is_compiler_commentary,
      ${sourceField("rule_id")} AS rule_id,
      ${sourceField("jurisdiction")} AS jurisdiction,
      ${sourceField("binding_class")} AS binding_class,
      ${sourceField("title")} AS title,
       ${carrierField("official_url")} AS official_url,
       ${carrierField("capture_date")} AS capture_date,
       ${carrierField("manifest_hashed_at")} AS manifest_hashed_at,
      ${sourceField("effective_date")} AS effective_date,
      ${sourceField("in_force_from_iso")} AS in_force_from_iso,
      ${sourceField("version_date")} AS version_date,
      ${sourceField("binding_level")} AS binding_level,
      ${sourceField("territorial_scope")} AS territorial_scope,
      ${sourceField("source_class")} AS source_class,
       ${carrierField("integrity")} AS integrity,
       ${carrierField("retrieval_role")} AS retrieval_role,
       ${carrierField("manifestation")} AS manifestation,
       ${carrierField("rel_path")} AS rel_path
    FROM chunks_fts
    JOIN chunks c ON c.rowid = chunks_fts.rowid
    JOIN sources s ON s.source_id = c.source_id
    ${documentJoin}
    WHERE chunks_fts MATCH ?${where}
    ORDER BY bm25_score
    LIMIT ?
  `;

  const allParams = [ftsQuery, ...params, limit];
  const stmt = db.prepare(sql);
  const rows = stmt.all(...allParams);

  // Count total candidates (before LIMIT)
  const countSql = `
    SELECT COUNT(*) AS c
    FROM chunks_fts
    JOIN chunks c ON c.rowid = chunks_fts.rowid
    JOIN sources s ON s.source_id = c.source_id
    ${documentJoin}
    WHERE chunks_fts MATCH ?${where}
  `;
  const countParams = [ftsQuery, ...params];
  const totalCandidates = db.prepare(countSql).get(...countParams).c;

  const hits: BM25Hit[] = rows.map((row: any) => ({
    chunk_id: row.chunk_id,
    source_id: row.source_id,
    document_id: row.document_id,
    locator: row.locator ?? "",
    text_original: row.text_original,
    provision_key: row.provision_key,
    bm25_score: row.bm25_score,
    curated: Boolean(row.curated),
    is_compiler_commentary: Boolean(row.is_compiler_commentary),
    rule_id: row.rule_id,
    jurisdiction: row.jurisdiction,
    binding_class: row.binding_class,
    title: row.title,
    official_url: row.official_url,
    capture_date: row.capture_date,
    manifest_hashed_at: row.manifest_hashed_at,
    effective_date: row.effective_date,
    in_force_from_iso: row.in_force_from_iso,
    version_date: row.version_date,
    binding_level: row.binding_level,
    territorial_scope: row.territorial_scope,
    source_class: row.source_class,
    integrity: row.integrity,
    retrieval_role: row.retrieval_role as DocumentRetrievalRole | null,
    manifestation: row.manifestation as DocumentManifestation | null,
    rel_path: row.rel_path,
  }));

  return {
    hits,
    total_candidates: totalCandidates,
    filtered_count: totalCandidates,
    query_tokens: ftsQuery,
  };
}
