/**
 * PDF page-text parser (EU alternates, NIST AI RMF 1.0 and GenAI Profile).
 *
 * PDFs have no reliable provision structure, so chunks are page-scoped:
 * provision_key = "p-<n>", locator = "p. <n>". A PDF is never the authority for a
 * provision citation — classifyManifestation() marks EU PDFs as "alternate", and the
 * GovInfo USC PDF is suppressed while its HTML is healthy (source_manifestations.csv).
 * The NIST PDFs are the only manifestation of their documents, but NIST is a
 * non-binding framework, so they can never carry a legal conclusion.
 *
 * Async because text extraction is async. Still pure: no filesystem, DB, or network.
 */

import { extractText, getDocumentProxy } from "unpdf";
import type { ParsedChunk, ParsedDoc, ParserContext } from "./types";
import { PARSER_VERSION } from "./types";
import { MAX_CHUNK_CHARS, MIN_CHUNK_CHARS, normalizeText, splitLongText } from "./text";

const PARSER_NAME = "pdfPages";

export async function parsePdfPages(
  buf: Buffer,
  ctx: ParserContext
): Promise<ParsedDoc> {
  const warnings: string[] = [];
  const chunks: ParsedChunk[] = [];

  let pages: string[];
  try {
    // A copy is required: unpdf transfers the underlying ArrayBuffer to the worker.
    const bytes = new Uint8Array(buf.byteLength);
    bytes.set(buf);
    const pdf = await getDocumentProxy(bytes);
    const result = await extractText(pdf, { mergePages: false });
    pages = Array.isArray(result.text) ? result.text : [String(result.text)];
  } catch (e) {
    return {
      rel_path: ctx.rel_path,
      title: ctx.title ?? null,
      manifestation_label: "pdf",
      chunks: [],
      warnings: [`PDF text extraction failed: ${(e as Error).message}`],
      parser: `${PARSER_NAME}@${PARSER_VERSION}`,
    };
  }

  let emptyPages = 0;

  pages.forEach((raw, i) => {
    const pageNo = i + 1;
    const text = normalizeText(dehyphenate(raw));
    if (text.length < MIN_CHUNK_CHARS) {
      emptyPages++;
      return;
    }
    for (const piece of splitLongText(text, MAX_CHUNK_CHARS)) {
      chunks.push({
        provision_key: `p-${pageNo}`,
        locator: `p. ${pageNo}`,
        text_original: piece,
      });
    }
  });

  if (chunks.length === 0) {
    warnings.push(
      "No extractable text — the PDF is likely scanned images (no OCR is performed)"
    );
  }
  if (emptyPages > 0) {
    warnings.push(`${emptyPages} of ${pages.length} page(s) had no extractable text`);
  }
  warnings.push(
    `PDF text is page-scoped (p-N); not authoritative for provision-level citation`
  );

  return {
    rel_path: ctx.rel_path,
    title: ctx.title ?? null,
    manifestation_label: "pdf",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}

/** Rejoin words split across line breaks by a trailing hyphen. */
function dehyphenate(s: string): string {
  return s.replace(/([A-Za-z])-\n([a-z])/g, "$1$2");
}
