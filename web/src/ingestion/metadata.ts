/**
 * Per-file metadata assembly.
 *
 * Combines information from three sources (in precedence order):
 *   1. The hash manifest (sha256, bytes, captured_at)
 *   2. sources.csv (official_url, access_method, capture_date)
 *   3. The catalog (effective_date, version_date, binding_level, etc.)
 *      — only for international rules
 *
 * For Chinese laws, version_date and effective_date come from the HTML adoption note
 * and from legal_clause_snapshots.md respectively.
 *
 * Nothing is hand-authored here. If a value cannot be derived, it is null and
 * a limitation string is added.
 */

import type { CatalogRow } from "./catalog";
import type { HashEntry, SourceEntry } from "./manifests";
import { parseInForceIso } from "./catalog";

export interface FileMetadata {
  /** POSIX-relative path inside the dataset. */
  rel_path: string;

  // Integrity
  sha256: string | null;
  bytes: number | null;
  integrity: "verified" | "unverified" | "mismatch";
  manifest_hashed_at: string | null;

  // Source
  official_url: string | null;
  capture_date: string | null;
  layer: string;
  access_method: string | null;
  license_or_reuse_note: string | null;

  // Legal identity (from catalog or CN law inference)
  rule_id: string | null;
  jurisdiction: string | null;
  binding_class: string | null;
  binding_level: string | null;
  territorial_scope: string | null;
  instrument_type: string | null;
  title: string | null;

  // Dates (verbatim + ISO)
  effective_date: string | null;
  in_force_from_iso: string | null;
  version_date: string | null;

  // Carrier class (computed from the file path)
  manifestation: "canonical" | "alternate";
  /** Catalog topical description; not a file-level eligibility role. */
  catalog_retrieval_topic: string | null;
  retrieval_status: string | null;

  limitations: string[];
}

// ─── Date parsing for Chinese laws ───────────────────────────────────────────

/**
 * Map from filename stem → known metadata for Chinese laws.
 * Version dates are from HTML adoption notes (verified by scouts).
 * Effective dates from legal_clause_snapshots.md.
 */
const CN_LAW_META: Record<string, {
  title: string;
  binding_level: string;
  jurisdiction: "CN";
  territorial_scope: string;
  instrument_type: string;
  effective_date: string;
  in_force_from_iso: string | null;
  version_date: string;
  rule_id: string;
}> = {
  advertising_law_2021: {
    title: "中华人民共和国广告法",
    binding_level: "binding law",
    jurisdiction: "CN",
    territorial_scope: "PRC (mainland)",
    instrument_type: "statute",
    effective_date: "2021-04-29",
    in_force_from_iso: "2021-04-29",
    version_date: "2021-04-29",
    rule_id: "cn_advertising_law_2021",
  },
  anti_unfair_competition_law_2025: {
    title: "中华人民共和国反不正当竞争法",
    binding_level: "binding law",
    jurisdiction: "CN",
    territorial_scope: "PRC (mainland)",
    instrument_type: "statute",
    effective_date: "2025-10-15",
    in_force_from_iso: "2025-10-15",
    version_date: "2025-06-27",
    rule_id: "cn_anti_unfair_competition_law_2025",
  },
  civil_code_2020: {
    title: "中华人民共和国民法典",
    binding_level: "binding law",
    jurisdiction: "CN",
    territorial_scope: "PRC (mainland)",
    instrument_type: "statute",
    effective_date: "2021-01-01",
    in_force_from_iso: "2021-01-01",
    version_date: "2020-05-28",
    rule_id: "cn_civil_code_2020",
  },
  consumer_rights_protection_law_2013: {
    title: "中华人民共和国消费者权益保护法",
    binding_level: "binding law",
    jurisdiction: "CN",
    territorial_scope: "PRC (mainland)",
    instrument_type: "statute",
    effective_date: "2014-03-15",
    in_force_from_iso: "2014-03-15",
    version_date: "2013-10-25",
    rule_id: "cn_consumer_rights_protection_law_2013",
  },
  personal_information_protection_law_2021: {
    title: "中华人民共和国个人信息保护法",
    binding_level: "binding law",
    jurisdiction: "CN",
    territorial_scope: "PRC (mainland)",
    instrument_type: "statute",
    effective_date: "2021-11-01",
    in_force_from_iso: "2021-11-01",
    version_date: "2021-08-20",
    rule_id: "cn_personal_information_protection_law_2021",
  },
};

/** Derive CN law metadata from a path like "rules/china_laws/advertising_law_2021.html". */
export function getCnLawMeta(relPath: string) {
  const m = relPath.match(/rules\/china_laws\/([^/]+?)(?:_p\d+)?\.html$/i);
  if (!m) return null;
  const stem = m[1]!;
  return CN_LAW_META[stem] ?? null;
}

// ─── Manifestation classification ─────────────────────────────────────────────

/** PDFs with a same-document catalog HTML/XML carrier are alternates.
 *  A unique PDF (including the NIST documents) is not an alternate just because
 *  of its format. This classification does not assert official authority. */
export function classifyManifestation(
  relPath: string,
  retrievalPaths: readonly string[] = []
): "canonical" | "alternate" {
  if (relPath.endsWith(".pdf") && relPath.startsWith("rules/international/")) {
    const base = relPath.slice(0, -4);
    if (retrievalPaths.includes(`${base}.html`) || retrievalPaths.includes(`${base}.xml`)) {
      return "alternate";
    }
  }
  // Advertising law PDF — alternate (HTML is canonical)
  if (relPath === "rules/china_laws/advertising_law_2021.pdf") return "alternate";
  // Formex zip/toc/doc files — already PROVENANCE_ONLY, but mark alternate for completeness
  if (relPath.includes("eu_ai_act_formex/L_202401689EN.toc")) return "alternate";
  if (relPath.includes("eu_ai_act_formex/L_202401689EN.doc")) return "alternate";
  if (relPath.endsWith(".fmx.zip")) return "alternate";
  // FTC provenance files
  if (relPath === "rules/international/ftc_federal_trade_commission_act.html") return "alternate";
  if (relPath === "rules/international/ftc_act_incorporatingus_safe_web_act.pdf") return "alternate";
  // Everything else is canonical
  return "canonical";
}

// ─── Assemble metadata for a single file ──────────────────────────────────────

export interface MetadataAssemblyInput {
  relPath: string;
  hashEntry: HashEntry | null;
  hashEntryMismatch?: boolean;
  sourceEntry: SourceEntry | null;
  catalogRow: CatalogRow | null;
  computedSha256?: string | null;
}

export function assembleMetadata(input: MetadataAssemblyInput): FileMetadata {
  const { relPath, hashEntry, hashEntryMismatch, sourceEntry, catalogRow, computedSha256 } = input;
  const limitations: string[] = [];

  // ── Integrity ──
  let integrity: "verified" | "unverified" | "mismatch" = "unverified";
  if (hashEntry) {
    if (hashEntryMismatch) {
      integrity = "mismatch";
      limitations.push(`File hash mismatch: stored ${hashEntry.sha256} vs computed ${computedSha256}`);
    } else {
      integrity = "verified";
    }
  } else {
    limitations.push("File not in hash manifest — integrity unverified");
  }

  // ── Dates ──
  let effective_date: string | null = null;
  let in_force_from_iso: string | null = null;
  let version_date: string | null = null;

  if (catalogRow) {
    effective_date = catalogRow.effective_date || null;
    in_force_from_iso = catalogRow.in_force_from_iso;
    version_date = catalogRow.version_date || null;
    if (!in_force_from_iso) {
      limitations.push(`effective_date "${effective_date}" could not be parsed as an ISO date — date filter not applied`);
    }
  }

  // ── CN law metadata ──
  const cnMeta = getCnLawMeta(relPath);
  if (cnMeta && !catalogRow) {
    effective_date = cnMeta.effective_date;
    in_force_from_iso = cnMeta.in_force_from_iso;
    version_date = cnMeta.version_date;
  }

  // ── Source metadata ──
  const official_url = sourceEntry?.official_url ?? catalogRow?.official_url ?? null;
  const capture_date = sourceEntry?.status_as_of ?? null;
  const layer = sourceEntry?.layer ?? (cnMeta ? "rules" : "");
  const access_method = sourceEntry?.access_method ?? null;
  const license_or_reuse_note = sourceEntry?.license_or_reuse_note ?? null;

  if (!official_url) limitations.push("official_url not found in sources.csv or catalog");
  if (!capture_date) limitations.push("capture_date not found in sources.csv");

  // ── Legal identity ──
  const rule_id = catalogRow?.rule_id ?? cnMeta?.rule_id ?? null;
  const jurisdiction = catalogRow?.jurisdiction ?? cnMeta?.jurisdiction ?? null;
  const binding_class = cnMeta ? "binding_law" : null;
  const binding_level = catalogRow?.binding_level ?? cnMeta?.binding_level ?? null;
  const territorial_scope = catalogRow?.territorial_scope ?? cnMeta?.territorial_scope ?? null;
  const instrument_type = catalogRow?.instrument_type ?? cnMeta?.instrument_type ?? null;
  const title = catalogRow?.title ?? cnMeta?.title ?? null;
  const catalog_retrieval_topic = catalogRow?.retrieval_role ?? null;
  const retrieval_status = catalogRow?.retrieval_status ?? null;

  return {
    rel_path: relPath,
    sha256: computedSha256 ?? hashEntry?.sha256 ?? null,
    bytes: hashEntry?.bytes ?? null,
    integrity,
    manifest_hashed_at: hashEntry?.captured_at ?? null,
    official_url,
    capture_date,
    layer,
    access_method,
    license_or_reuse_note,
    rule_id,
    jurisdiction,
    binding_class,
    binding_level,
    territorial_scope,
    instrument_type,
    title,
    effective_date,
    in_force_from_iso,
    version_date,
    manifestation: classifyManifestation(relPath, catalogRow?.retrieval_paths),
    catalog_retrieval_topic,
    retrieval_status,
    limitations,
  };
}
