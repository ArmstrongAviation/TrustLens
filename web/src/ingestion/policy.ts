/**
 * Data governance policy for the TrustLens ingestion and retrieval layers.
 *
 * Every dataset-relative path is assigned exactly one Role. This module is the
 * single source of truth used at BOTH ingest time (deciding what to index) AND
 * query time (verifying that a candidate chunk is from an allowed source).
 *
 * Rules are applied in priority order; the first matching rule wins.
 */

import type { Role } from "@contracts/roles";
import { normalizeRelPath } from "@/config/paths";

// ─── Rule engine ─────────────────────────────────────────────────────────────

type RulePredicate = (posixRel: string) => boolean;

interface PolicyRule {
  role: Role;
  test: RulePredicate;
  description: string;
}

function prefix(pfx: string): RulePredicate {
  return (p) => p.startsWith(pfx);
}

function exact(path: string): RulePredicate {
  return (p) => p === path;
}

function glob(pattern: RegExp): RulePredicate {
  return (p) => pattern.test(p);
}

// ─── Policy rules (ordered: first match wins) ────────────────────────────────
//
// EVAL_ONLY and ENTERPRISE_NOT_READY are listed first because they are
// hard exclusions that must never be overridden by a later LEGAL_RULE rule.
//
const POLICY_RULES: PolicyRule[] = [
  // ── Hard exclusions ────────────────────────────────────────────────────────
  {
    role: "EVAL_ONLY",
    test: prefix("test/fact_claim/fever"),
    description: "FEVER evaluation dataset — offline eval only",
  },
  {
    role: "EVAL_ONLY",
    test: prefix("test/fact_claim/cfever"),
    description: "C-FEVER evaluation dataset — offline eval only",
  },
  {
    role: "EVAL_ONLY",
    test: prefix("test/prejudice/bbq"),
    description: "BBQ bias benchmark — offline eval only",
  },
  {
    role: "EVAL_ONLY",
    test: prefix("test/prejudice/cbbq"),
    description: "CBBQ Chinese bias benchmark — offline eval only",
  },
  {
    role: "ENTERPRISE_NOT_READY",
    test: prefix("enterprise_evidence/"),
    description: "Enterprise evidence — not ready for retrieval indexing",
  },

  // ── Provenance-only (metadata, zips, toc/doc Formex files) ────────────────
  {
    role: "PROVENANCE_ONLY",
    test: prefix("rules/international/metadata/"),
    description: "Cellar/Formex provenance RDF metadata — not legal text",
  },
  {
    role: "PROVENANCE_ONLY",
    test: exact("rules/international/eu_ai_act_32024R1689.fmx.zip"),
    description: "Formex zip — provenance only; use the unpacked XMLs instead",
  },
  {
    role: "PROVENANCE_ONLY",
    test: exact("rules/international/eu_ai_act_formex/L_202401689EN.toc.fmx.xml"),
    description: "Formex table-of-contents file — provenance only",
  },
  {
    role: "PROVENANCE_ONLY",
    test: exact("rules/international/eu_ai_act_formex/L_202401689EN.doc.fmx.xml"),
    description: "Formex doc file — provenance only",
  },
  // FTC act full page/PDFs are provenance; Section 5 GovInfo text is canonical
  {
    role: "PROVENANCE_ONLY",
    test: exact("rules/international/ftc_federal_trade_commission_act.html"),
    description: "FTC Act unofficial reference page — provenance only; use GovInfo HTML (retrieval_role=provenance in source_manifestations.csv)",
  },
  {
    role: "PROVENANCE_ONLY",
    test: exact("rules/international/ftc_act_incorporatingus_safe_web_act.pdf"),
    description: "FTC Act linked attachment — provenance only; authority_status=unverified_attachment (retrieval_role=provenance in source_manifestations.csv)",
  },
  // eCFR HTML is a Federal Register access/CAPTCHA page — no legal text
  {
    role: "PROVENANCE_ONLY",
    test: exact("rules/international/ecfr_16_cfr_part_465.html"),
    description: "eCFR HTML — access page (Federal Register :: Request Access); no legal text; retrieval_role=excluded_access_page in source_manifestations.csv",
  },
  // Advertising law PDF duplicates the HTML
  {
    role: "PROVENANCE_ONLY",
    test: exact("rules/china_laws/advertising_law_2021.pdf"),
    description: "Advertising law PDF — duplicate of HTML; provenance only",
  },

  // ── Legal metadata (retrieval hints, not authoritative text) ─────────────
  {
    role: "LEGAL_METADATA",
    test: exact("rules/china_laws/legal_clause_snapshots.md"),
    description: "Curated clause snapshot — retrieval aid and thematic metadata only",
  },
  {
    role: "LEGAL_METADATA",
    test: exact("rules/international/international_rule_catalog.csv"),
    description: "International rule catalog — metadata registry",
  },
  {
    role: "LEGAL_METADATA",
    test: exact("rules/international/RETRIEVAL_SCOPE.md"),
    description: "Retrieval scope policy document",
  },

  // ── Humanities auxiliary ──────────────────────────────────────────────────
  {
    role: "HUMANITIES_AUX",
    test: prefix("humanities_aux/selected/"),
    description: "Classical humanities texts for the 信-theme layer",
  },
  {
    role: "HUMANITIES_AUX",
    test: exact("humanities_aux/source_index.csv"),
    description: "Humanities source index — metadata for the 信-theme layer",
  },
  {
    role: "HUMANITIES_AUX",
    test: exact("humanities_aux/cross_civilization_refs.json"),
    description: "Cross-civilization reference excerpts — hint index only, not indexed as RAG",
  },
  {
    role: "HUMANITIES_AUX",
    test: exact("humanities_aux/README.md"),
    description: "Humanities README — informational",
  },

  // ── Control/registry files ────────────────────────────────────────────────
  {
    role: "CONTROL_OR_REGISTRY",
    test: prefix("manifests/"),
    description: "Hash manifest and source registry files",
  },
  {
    role: "CONTROL_OR_REGISTRY",
    test: exact("docs/DOWNLOAD_NOTES.md"),
    description: "Dataset download notes",
  },
  {
    role: "CONTROL_OR_REGISTRY",
    test: exact("enterprise_evidence/cn_manual_snapshots/README.md"),
    description: "CN snapshot README — control file",
  },
  {
    role: "CONTROL_OR_REGISTRY",
    test: exact("enterprise_evidence/cn_manual_snapshots/collection_status.md"),
    description: "CN snapshot collection status — control file",
  },
  {
    role: "CONTROL_OR_REGISTRY",
    test: exact("enterprise_evidence/cn_manual_snapshots/case_index.csv"),
    description: "CN snapshot case index — control file",
  },
  {
    role: "CONTROL_OR_REGISTRY",
    test: exact("enterprise_evidence/cn_manual_snapshots/QUERY_CHECKLIST.md"),
    description: "CN snapshot query checklist — control file",
  },
  {
    role: "CONTROL_OR_REGISTRY",
    test: exact("enterprise_evidence/cn_manual_snapshots/数据说明.md"),
    description: "CN snapshot data notes — control file",
  },
  {
    role: "CONTROL_OR_REGISTRY",
    test: exact("enterprise_evidence/ftc/README.md"),
    description: "FTC evidence README — control file",
  },
  {
    role: "CONTROL_OR_REGISTRY",
    test: exact("enterprise_evidence/sec/README.md"),
    description: "SEC evidence README — control file",
  },

  // ── Legal rules: Chinese laws ─────────────────────────────────────────────
  {
    role: "LEGAL_RULE",
    test: glob(/^rules\/china_laws\/.+\.html$/),
    description: "Chinese law official HTML — canonical legal text",
  },

  // ── Legal rules: international (catalog retrieval_paths) ─────────────────
  // IMPORTANT: provenance paths like fixture_eu_prov.html must have been
  // caught by an earlier PROVENANCE_ONLY rule before reaching this rule.
  // The catalog's retrieval_path allowlist is enforced during ingest via
  // catalog.ts; this policy rule governs which path patterns are structurally
  // eligible. Files listed only in provenance_paths of the catalog must have
  // an explicit PROVENANCE_ONLY rule above.
  {
    role: "LEGAL_RULE",
    test: (p) => {
      // Exclude known provenance-only subtrees already handled above
      if (p.startsWith("rules/international/metadata/")) return false;
      if (p.includes("eu_ai_act_formex/L_202401689EN.toc")) return false;
      if (p.includes("eu_ai_act_formex/L_202401689EN.doc")) return false;
      if (p === "rules/international/ftc_federal_trade_commission_act.html") return false;
      if (p === "rules/international/ftc_act_incorporatingus_safe_web_act.pdf") return false;
      // Catalog provenance paths that are HTML/XML but NOT retrieval-eligible
      // must be listed explicitly in PROVENANCE_ONLY rules above.
      // Any remaining rules/international/*.{html,xml,pdf,json} are LEGAL_RULE.
      return /^rules\/international\/.+\.(html|xml|pdf|json)$/.test(p);
    },
    description: "International legal rule — indexed per catalog retrieval_paths",
  },

  // Default: anything not matched is UNLISTED (denied).
];

// ─── Public API ───────────────────────────────────────────────────────────────

/** Assign a governance Role to a dataset-relative path (POSIX or Windows). */
export function classifyPath(relPath: string): Role {
  const posix = normalizeRelPath(relPath);
  for (const rule of POLICY_RULES) {
    if (rule.test(posix)) return rule.role;
  }
  return "UNLISTED";
}

/** Returns true if the path is allowed to enter the legal retrieval index. */
export function isLegalRetrievalEligible(relPath: string): boolean {
  return classifyPath(relPath) === "LEGAL_RULE";
}

/** Returns true if the path is allowed to enter the humanities retrieval index. */
export function isHumanitiesRetrievalEligible(relPath: string): boolean {
  const role = classifyPath(relPath);
  if (role !== "HUMANITIES_AUX") return false;
  // cross_civilization_refs.json is labeled HUMANITIES_AUX but is used only
  // as a curated-excerpt hint table, not indexed as retrievable text.
  const posix = normalizeRelPath(relPath);
  if (posix === "humanities_aux/cross_civilization_refs.json") return false;
  if (posix === "humanities_aux/source_index.csv") return false;
  if (posix === "humanities_aux/README.md") return false;
  return true;
}

/** Returns the human-readable description for a path's policy rule. */
export function getPolicyDescription(relPath: string): string {
  const posix = normalizeRelPath(relPath);
  for (const rule of POLICY_RULES) {
    if (rule.test(posix)) return rule.description;
  }
  return "No matching policy rule — path is UNLISTED and denied";
}

/** The set of Roles that must never reach the retrieval index or a model payload. */
export const FORBIDDEN_ROLES = new Set<Role>([
  "EVAL_ONLY",
  "ENTERPRISE_NOT_READY",
  "PROVENANCE_ONLY",
  "UNLISTED",
]);

/** The set of Role values that are legal for production retrieval. */
export const RETRIEVAL_ELIGIBLE_ROLES = new Set<Role>(["LEGAL_RULE", "HUMANITIES_AUX"]);
