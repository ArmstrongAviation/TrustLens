/**
 * Humanities auxiliary plain-text parser (humanities_aux/selected/**).
 *
 * This layer is for the 信 (xin) theme: classical reading, concept comparison and
 * citation location. It goes into humanities.sqlite, NEVER into the legal index, and
 * can never be a legal basis or conclusion (humanities_aux/README.md).
 *
 * Two text tiers need different handling:
 *   - Primary/edited classics (A04, A08, C02, …): chunked by paragraph runs.
 *   - Compiler excerpts (C21 Ubuntu, C23 Hadith): hand-assembled excerpt files that
 *     mix quotation, paraphrase and the compiler's own comparison. These are marked
 *     is_compiler_commentary=true so the UI can label them as secondary material.
 *
 * Pure function: no filesystem, DB, or network access.
 */

import type { ParsedChunk, ParsedDoc, ParserContext } from "./types";
import { PARSER_VERSION } from "./types";
import { MIN_CHUNK_CHARS, normalizeText, splitLongText } from "./text";

const PARSER_NAME = "humanitiesText";

/** Humanities chunks are smaller than legal ones: passages, not provisions. */
export const HUMANITIES_CHUNK_CHARS = 900;

/**
 * Files that are compiler excerpts rather than primary texts.
 * Derived from humanities_aux/source_index.csv evidence_level="人工摘录/..." rows.
 */
const COMPILER_EXCERPT_IDS = new Set(["C21", "C23"]);

/** Project Gutenberg boilerplate boundaries, when present. */
const PG_START = /\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^*]*\*\*\*/i;
const PG_END = /\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^*]*\*\*\*/i;

/** Extract the leading catalogue id from a filename, e.g. "C21_非洲_…txt" → "C21". */
export function textIdFromPath(relPath: string): string | null {
  const base = relPath.split("/").pop() ?? "";
  return base.match(/^([A-Z]\d{2})_/)?.[1] ?? null;
}

export function isCompilerExcerpt(relPath: string): boolean {
  const id = textIdFromPath(relPath);
  return id != null && COMPILER_EXCERPT_IDS.has(id);
}

export function parseHumanitiesText(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const warnings: string[] = [];
  const raw = buf.toString("utf8");
  const id = textIdFromPath(ctx.rel_path);
  const commentary = isCompilerExcerpt(ctx.rel_path);

  // Strip Project Gutenberg headers/footers when the markers survive.
  let text = raw;
  const startM = text.match(PG_START);
  if (startM?.index != null) {
    text = text.slice(startM.index + startM[0].length);
    warnings.push("Stripped Project Gutenberg header");
  }
  const endM = text.match(PG_END);
  if (endM?.index != null) {
    text = text.slice(0, endM.index);
    warnings.push("Stripped Project Gutenberg footer");
  }

  const normalised = normalizeText(text);
  if (normalised.length < MIN_CHUNK_CHARS) {
    return {
      rel_path: ctx.rel_path,
      title: ctx.title ?? id,
      manifestation_label: "txt",
      chunks: [],
      warnings: [...warnings, "File has no extractable text"],
      parser: `${PARSER_NAME}@${PARSER_VERSION}`,
    };
  }

  // Title: first non-trivial line, falling back to the catalogue id.
  const firstLine = normalised.split("\n").find((l) => l.trim().length > 1) ?? "";
  const title = ctx.title ?? (firstLine.length <= 80 ? firstLine.trim() : id);

  const chunks: ParsedChunk[] = [];
  const pieces = splitLongText(normalised, HUMANITIES_CHUNK_CHARS);

  pieces.forEach((piece, i) => {
    if (piece.length < MIN_CHUNK_CHARS) return;
    chunks.push({
      provision_key: `seg-${i + 1}`,
      locator: id ? `${id} §${i + 1}` : `§${i + 1}`,
      text_original: piece,
      is_compiler_commentary: commentary,
    });
  });

  if (commentary) {
    warnings.push(
      "Compiler excerpt (not a primary text) — chunks marked is_compiler_commentary"
    );
  }
  if (chunks.length === 0) warnings.push("No chunks produced after normalisation");

  return {
    rel_path: ctx.rel_path,
    title,
    manifestation_label: "txt",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}
