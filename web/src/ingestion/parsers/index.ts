/**
 * Parser registry: maps a dataset-relative path to the parser that handles it.
 *
 * This module decides WHICH parser runs, never WHETHER a file may be indexed.
 * Eligibility is policy.ts + catalog retrieval_paths + source_manifestations.csv,
 * enforced in pipeline.ts. A path that reaches here has already been cleared.
 *
 * Pure function: no filesystem, DB, or network access.
 */

import { normalizeRelPath } from "@/config/paths";
import type { Parser } from "./types";
import { parseCnLawHtml } from "./cnLawHtml";
import { parseCnSnapshotsMd } from "./cnSnapshotsMd";
import { parseEcfrXml } from "./ecfrXml";
import { parseEuXhtml } from "./euXhtml";
import { parseFormexXml } from "./formexXml";
import { parseFtcPolicyHtml } from "./ftcPolicyHtml";
import { parseHumanitiesText } from "./humanitiesText";
import { parseNistPlaybookJson } from "./nistPlaybookJson";
import { parsePdfPages } from "./pdfPages";
import { parseUscHtml } from "./uscHtml";

export interface ParserRoute {
  name: string;
  parser: Parser;
}

/** Ordered routing rules — first match wins. */
const ROUTES: Array<{ test: (p: string) => boolean; route: ParserRoute }> = [
  // ── Chinese laws ──────────────────────────────────────────────────────────
  {
    test: (p) => p === "rules/china_laws/legal_clause_snapshots.md",
    route: { name: "cnSnapshotsMd", parser: parseCnSnapshotsMd },
  },
  {
    test: (p) => /^rules\/china_laws\/.+\.html$/.test(p),
    route: { name: "cnLawHtml", parser: parseCnLawHtml },
  },

  // ── US federal ────────────────────────────────────────────────────────────
  {
    test: (p) => p === "rules/international/ecfr_16_cfr_part_465.xml",
    route: { name: "ecfrXml", parser: parseEcfrXml },
  },
  {
    test: (p) => p === "rules/international/uscode_15_usc_45_ftc_act_section5.html",
    route: { name: "uscHtml", parser: parseUscHtml },
  },
  {
    test: (p) => p === "rules/international/ftc_advertising_substantiation_policy.html",
    route: { name: "ftcPolicyHtml", parser: parseFtcPolicyHtml },
  },

  // ── EU ────────────────────────────────────────────────────────────────────
  {
    test: (p) => /^rules\/international\/eu_ai_act_formex\/.+\.fmx\.xml$/.test(p),
    route: { name: "formexXml", parser: parseFormexXml },
  },
  {
    test: (p) =>
      /^rules\/international\/(eu_ai_act_32024R1689|eu_unfair_commercial_practices_32005L0029|gdpr_32016R0679)\.xml$/.test(
        p
      ),
    route: { name: "euXhtml", parser: parseEuXhtml },
  },

  // ── NIST ──────────────────────────────────────────────────────────────────
  {
    test: (p) => p === "rules/international/nist_ai_rmf_playbook.json",
    route: { name: "nistPlaybookJson", parser: parseNistPlaybookJson },
  },

  // ── Humanities auxiliary ──────────────────────────────────────────────────
  {
    test: (p) => /^humanities_aux\/selected\/.+\.txt$/.test(p),
    route: { name: "humanitiesText", parser: parseHumanitiesText },
  },

  // ── PDFs (EU alternates, NIST frameworks) — lowest priority ───────────────
  {
    test: (p) => /^rules\/.+\.pdf$/.test(p),
    route: { name: "pdfPages", parser: parsePdfPages },
  },
];

/**
 * Structural fallbacks for eligible files the explicit routes do not name.
 *
 * The explicit ROUTES above are keyed to the filenames currently in the dataset.
 * Without a fallback, adding a new rule file to the catalog would leave it with no
 * parser — reported as skipped, but needlessly. These rules keep the registry
 * working by shape rather than by name. `head` is the first few KB of the file; when
 * it is absent (the path-only eligibility check) the most common parser for the
 * extension is returned so the file still counts as parseable.
 */
function fallbackRoute(p: string, head?: string): ParserRoute | null {
  if (/^rules\/international\/.+\.xml$/.test(p)) {
    if (head && /<DIV[58]\b/.test(head)) {
      return { name: "ecfrXml", parser: parseEcfrXml };
    }
    if (head && /<(ACT|ANNEX|GENERAL)\b/.test(head)) {
      return { name: "formexXml", parser: parseFormexXml };
    }
    return { name: "euXhtml", parser: parseEuXhtml };
  }

  if (/^rules\/international\/.+\.html$/.test(p)) {
    if (head && /statutory-body|section-head/.test(head)) {
      return { name: "uscHtml", parser: parseUscHtml };
    }
    return { name: "ftcPolicyHtml", parser: parseFtcPolicyHtml };
  }

  return null;
}

/**
 * Resolve the parser for a dataset-relative path, or null when none applies.
 *
 * Pass `head` (the beginning of the file as text) to let the structural fallbacks
 * distinguish formats that share an extension. Explicit routes always win, so
 * supplying `head` never changes the parser chosen for a known file.
 */
export function resolveParser(relPath: string, head?: string): ParserRoute | null {
  const p = normalizeRelPath(relPath);
  for (const { test, route } of ROUTES) {
    if (test(p)) return route;
  }
  return fallbackRoute(p, head);
}

export { PARSER_VERSION } from "./types";
export type { ParsedChunk, ParsedDoc, ParserContext, Parser } from "./types";
