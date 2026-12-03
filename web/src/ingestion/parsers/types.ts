/**
 * Shared parser contract for the M2 ingestion layer.
 *
 * Every parser is a PURE function of (Buffer, ParserContext) → ParsedDoc.
 * Parsers must NOT touch the filesystem, the database, the network, or process.env.
 * All policy decisions (what may be indexed) happen in pipeline.ts, never here.
 *
 * IMPORTANT: changing PARSER_VERSION invalidates existing retrieval databases
 * (it feeds kbVersion()). Bump it and re-run npm run data:ingest.
 */

export const PARSER_VERSION = "1.0.0";

/** A single retrievable unit of text. */
export interface ParsedChunk {
  /** Normalised provision locator (art-9, sec-465.1, rct-42) or null. */
  provision_key: string | null;
  /** Human-readable locator shown in citations (第九条, § 465.1, p. 12). */
  locator: string | null;
  /** The authoritative text the server displays. Never model-rewritten. */
  text_original: string;
  /** 1 when the chunk comes from the curated legal_clause_snapshots.md layer. */
  curated?: boolean;
  /** 1 for humanities material that is a compiler's excerpt, not a primary text. */
  is_compiler_commentary?: boolean;
}

/** The result of parsing one file. */
export interface ParsedDoc {
  /** Dataset-relative POSIX path of the parsed file. */
  rel_path: string;
  /** Title detected inside the document, or null when none is present. */
  title: string | null;
  /** Manifestation label used to build document_id (html, xml, pdf, json, md, txt). */
  manifestation_label: string;
  /** Extracted chunks in document order. */
  chunks: ParsedChunk[];
  /** Non-fatal parse notes surfaced by the pipeline and the iteration log. */
  warnings: string[];
  /** Name of the parser that produced this document. */
  parser: string;
}

/** Read-only metadata a parser may consult. Never includes secrets or absolute paths. */
export interface ParserContext {
  /** Dataset-relative POSIX path. */
  rel_path: string;
  /** Title from the catalog or the CN law table, when known. */
  title?: string | null;
  jurisdiction?: string | null;
  rule_id?: string | null;
}

/** PDF parsers are async; text parsers are sync. Both satisfy this type. */
export type Parser = (
  buf: Buffer,
  ctx: ParserContext
) => ParsedDoc | Promise<ParsedDoc>;

/** Build an empty ParsedDoc, used by parsers that find no indexable text. */
export function emptyDoc(
  ctx: ParserContext,
  parser: string,
  manifestationLabel: string,
  warning: string
): ParsedDoc {
  return {
    rel_path: ctx.rel_path,
    title: ctx.title ?? null,
    manifestation_label: manifestationLabel,
    chunks: [],
    warnings: [warning],
    parser,
  };
}
