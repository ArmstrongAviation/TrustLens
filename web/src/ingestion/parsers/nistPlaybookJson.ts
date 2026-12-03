/**
 * NIST AI RMF Playbook JSON parser.
 *
 * The playbook is a flat array of control entries:
 *   { "type": "Govern", "title": "GOVERN 1.1", "category": "GOVERN-1",
 *     "description": "...", "section_about": "...", "section_actions": "...",
 *     "section_doc": "...", "section_ref": "...",
 *     "AI Actors": [...], "Topic": [...] }
 *
 * NIST is a NON-BINDING framework (catalog: binding_level="non-binding framework",
 * retrieval_role="technical risk controls and evaluation vocabulary; never a legal
 * conclusion"). The pipeline propagates that binding class to every chunk.
 *
 * section_ref is a bibliography of external URLs. It is dropped: it adds no
 * retrievable guidance and would inject third-party links into model context.
 *
 * Pure function: no filesystem, DB, or network access.
 */

import type { ParsedChunk, ParsedDoc, ParserContext } from "./types";
import { PARSER_VERSION } from "./types";
import { MAX_CHUNK_CHARS, MIN_CHUNK_CHARS, normalizeText, splitLongText } from "./text";

const PARSER_NAME = "nistPlaybookJson";

interface PlaybookEntry {
  type?: unknown;
  title?: unknown;
  category?: unknown;
  description?: unknown;
  section_about?: unknown;
  section_actions?: unknown;
  section_doc?: unknown;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export function parseNistPlaybookJson(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const warnings: string[] = [];
  let data: unknown;
  try {
    data = JSON.parse(buf.toString("utf8"));
  } catch (e) {
    return {
      rel_path: ctx.rel_path,
      title: ctx.title ?? "NIST AI RMF Playbook",
      manifestation_label: "json",
      chunks: [],
      warnings: [`JSON parse failed: ${(e as Error).message}`],
      parser: `${PARSER_NAME}@${PARSER_VERSION}`,
    };
  }

  if (!Array.isArray(data)) {
    return {
      rel_path: ctx.rel_path,
      title: ctx.title ?? "NIST AI RMF Playbook",
      manifestation_label: "json",
      chunks: [],
      warnings: ["Playbook JSON root is not an array"],
      parser: `${PARSER_NAME}@${PARSER_VERSION}`,
    };
  }

  const chunks: ParsedChunk[] = [];
  let skipped = 0;

  for (const raw of data as PlaybookEntry[]) {
    const title = normalizeText(str(raw.title));
    if (title.length === 0) {
      skipped++;
      continue;
    }

    // "GOVERN 1.1" → govern-1.1 — stable, lowercase, dot-preserving.
    const key = title.toLowerCase().replace(/\s+/g, "-");

    const sections: Array<[string, string]> = [
      ["", str(raw.description)],
      ["About", str(raw.section_about)],
      ["Suggested actions", str(raw.section_actions)],
      ["Documentation", str(raw.section_doc)],
    ];

    const body = normalizeText(
      sections
        .filter(([, v]) => normalizeText(v).length > 0)
        .map(([label, v]) => (label ? `${label}: ${normalizeText(v)}` : normalizeText(v)))
        .join("\n\n")
    );

    if (body.length < MIN_CHUNK_CHARS) {
      skipped++;
      continue;
    }

    const category = normalizeText(str(raw.category));
    const locator = category ? `${title} (${category})` : title;

    for (const piece of splitLongText(body, MAX_CHUNK_CHARS)) {
      chunks.push({ provision_key: key, locator, text_original: piece });
    }
  }

  if (chunks.length === 0) warnings.push("No playbook entries extracted");
  if (skipped > 0) warnings.push(`Skipped ${skipped} entr(ies) with no title or body`);
  warnings.push("section_ref bibliography dropped — external links are not indexed");

  return {
    rel_path: ctx.rel_path,
    title: ctx.title ?? "NIST AI RMF Playbook",
    manifestation_label: "json",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}
