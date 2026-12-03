/**
 * Curated Chinese clause snapshot parser (legal_clause_snapshots.md).
 *
 * This file is LEGAL_METADATA, not authoritative legal text. Every chunk it
 * produces is marked curated=true so the retrieval layer and the UI can label it
 * as a curated thematic layer rather than the official text. The official HTML
 * remains the authority for article wording.
 *
 * Structure:
 *   ## 1. 中华人民共和国广告法        ← law section
 *   - 版本记录 / 官方 HTML / SHA-256  ← metadata bullets (not indexed)
 *   ### 第三条                        ← provision heading
 *   > quoted clause text              ← indexed body
 *
 * Pure function: no filesystem, DB, or network access.
 */

import { provisionKey } from "@contracts/ids";
import type { ParsedChunk, ParsedDoc, ParserContext } from "./types";
import { PARSER_VERSION } from "./types";
import { MIN_CHUNK_CHARS, normalizeText } from "./text";

const PARSER_NAME = "cnSnapshotsMd";

/** One curated clause, tagged with the law section it belongs to. */
export interface CuratedClause {
  /** Law heading text, e.g. 中华人民共和国广告法 */
  law_title: string;
  /** Provision heading text, e.g. 第九条第三项 */
  locator: string;
  provision_key: string;
  text_original: string;
}

/**
 * Extract curated clauses grouped by law. Exposed separately so the pipeline can
 * attach each clause to the right source_id rather than to the .md file itself.
 */
export function parseCuratedClauses(md: string): {
  clauses: CuratedClause[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const clauses: CuratedClause[] = [];
  const lines = normalizeText(md).split("\n");

  let lawTitle = "";
  let locator: string | null = null;
  let body: string[] = [];

  const flush = () => {
    if (!locator) return;
    const text = normalizeText(body.join("\n"));
    body = [];
    if (text.length < MIN_CHUNK_CHARS) {
      warnings.push(`Curated clause "${locator}" has no quoted body — skipped`);
      locator = null;
      return;
    }
    clauses.push({
      law_title: lawTitle,
      locator,
      provision_key: provisionKey(locator),
      text_original: text,
    });
    locator = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    // Law section: "## 1. 中华人民共和国广告法"
    const h2 = line.match(/^##\s+(?:\d+\.\s*)?(.+)$/);
    if (h2 && !line.startsWith("###")) {
      flush();
      lawTitle = h2[1]!.trim();
      continue;
    }

    // Provision heading: "### 第三条"
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      flush();
      locator = h3[1]!.trim();
      continue;
    }

    // Quoted body line: "> text"
    if (locator && line.startsWith(">")) {
      const t = line.replace(/^>\s?/, "");
      // A bare ">" marks a paragraph break inside the quote.
      body.push(t.length === 0 ? "" : t);
      continue;
    }

    // Metadata bullets and blank lines between quote paragraphs are ignored.
  }
  flush();

  if (clauses.length === 0) {
    warnings.push("No curated clauses found — check heading structure");
  }
  return { clauses, warnings };
}

/**
 * Parse the snapshot file as a standalone ParsedDoc.
 * The pipeline normally uses parseCuratedClauses instead, so that each clause is
 * attributed to its own law source. This exists for completeness and tests.
 */
export function parseCnSnapshotsMd(buf: Buffer, ctx: ParserContext): ParsedDoc {
  const { clauses, warnings } = parseCuratedClauses(buf.toString("utf8"));

  const chunks: ParsedChunk[] = clauses.map((c) => ({
    provision_key: c.provision_key,
    locator: `${c.law_title} ${c.locator}`,
    text_original: c.text_original,
    curated: true,
  }));

  return {
    rel_path: ctx.rel_path,
    title: ctx.title ?? "企业宣传与合规规则快照",
    manifestation_label: "md",
    chunks,
    warnings,
    parser: `${PARSER_NAME}@${PARSER_VERSION}`,
  };
}
