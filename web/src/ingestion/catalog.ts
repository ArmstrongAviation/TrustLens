/**
 * Parses the international rule catalog (international_rule_catalog.csv).
 *
 * The catalog is the authoritative allowlist for all international retrieval paths.
 * Provenance paths must never enter the retrieval index.
 */

import fs from "fs";
import path from "path";
import { normalizeRelPath } from "@/config/paths";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CatalogRow {
  rule_id: string;
  jurisdiction: string;
  instrument_type: string;
  title: string;
  cited_provisions: string;
  /** Verbatim string — may not be ISO. */
  effective_date: string;
  /** ISO date or null when effective_date cannot be parsed. */
  in_force_from_iso: string | null;
  territorial_scope: string;
  /** Verbatim string. */
  binding_level: string;
  official_url: string;
  source_format: string;
  /** Verbatim string — may not be ISO. */
  version_date: string;
  /** POSIX-relative paths eligible for retrieval. */
  retrieval_paths: string[];
  /** POSIX-relative paths that are provenance-only and must NEVER be retrieved. */
  provenance_paths: string[];
  retrieval_role: string;
  retrieval_status: string;
}

// ─── Date parsing (verbatim → ISO) ────────────────────────────────────────────

/** Extract an ISO date from a catalog date string.
 *
 *  Rules:
 *  - A plain YYYY-MM-DD is returned as-is.
 *  - "2026-08-02 for Article 50 obligations" → "2026-08-02" (but only for Art. 50 chunks;
 *    the caller must enforce the provision restriction).
 *  - "2025-06-01 manifestation", "2024-12-11 manifestation" → null (manifestation date,
 *    not an in-force date).
 *  - "USCODE-2024; FTC page captured 2026-09-25" → null (multiple dates / not an in-force date).
 *  - "1914 (as amended)", "2023/2024" → null.
 *  - Everything else that can't be parsed unambiguously → null.
 *
 *  Never invent a date — return null and let the caller add a limitation.
 */
export function parseInForceIso(raw: string): string | null {
  if (!raw || raw.trim() === "") return null;
  const s = raw.trim();

  // Plain ISO date
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // "2026-08-02 for Article 50 obligations" — return the date portion but flag qualified
  const qualified = s.match(/^(\d{4}-\d{2}-\d{2}) for /);
  if (qualified) return qualified[1]!;

  // "2025-06-01 manifestation" or "2024-12-11 manifestation" — NOT an in-force date
  if (/^\d{4}-\d{2}-\d{2} manifestation/.test(s)) return null;

  // "USCODE-2024; ..." — not a single date
  if (s.includes(";")) return null;

  // "2023/2024" — ambiguous range
  if (/^\d{4}\/\d{4}$/.test(s)) return null;

  // "1914 (as amended)" — historical, no ISO derivation
  if (/^\d{4} \(as amended\)/.test(s)) return null;

  return null;
}

// ─── CSV parser (handles quoted fields) ───────────────────────────────────────

function parseCsvRow(line: string): string[] {
  const cols: string[] = [];
  let inQuote = false;
  let cur = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuote && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuote = !inQuote;
    } else if (ch === ',' && !inQuote) {
      cols.push(cur); cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

// ─── Column indices ───────────────────────────────────────────────────────────

const COL = {
  rule_id: 0, jurisdiction: 1, instrument_type: 2, title: 3,
  cited_provisions: 4, effective_date: 5, territorial_scope: 6,
  binding_level: 7, official_url: 8, source_format: 9, version_date: 10,
  retrieval_paths: 11, provenance_paths: 12, retrieval_role: 13, retrieval_status: 14,
} as const;

// ─── Public API ───────────────────────────────────────────────────────────────

/** Parse the international rule catalog CSV and return all rows. */
export function parseCatalog(csvPath: string): CatalogRow[] {
  const raw = fs.readFileSync(csvPath, "utf8").replace(/^﻿/, ""); // strip BOM
  const lines = raw.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  return lines.slice(1).map((line) => {
    const cols = parseCsvRow(line);
    const get = (i: number) => (cols[i] ?? "").trim();

    const retrieval_paths = get(COL.retrieval_paths)
      .split("|")
      .map((p) => normalizeRelPath(p.trim()))
      .filter(Boolean);

    const provenance_paths = get(COL.provenance_paths)
      .split("|")
      .map((p) => normalizeRelPath(p.trim()))
      .filter(Boolean);

    const effective_date = get(COL.effective_date);

    return {
      rule_id: get(COL.rule_id),
      jurisdiction: get(COL.jurisdiction),
      instrument_type: get(COL.instrument_type),
      title: get(COL.title),
      cited_provisions: get(COL.cited_provisions),
      effective_date,
      in_force_from_iso: parseInForceIso(effective_date),
      territorial_scope: get(COL.territorial_scope),
      binding_level: get(COL.binding_level),
      official_url: get(COL.official_url),
      source_format: get(COL.source_format),
      version_date: get(COL.version_date),
      retrieval_paths,
      provenance_paths,
      retrieval_role: get(COL.retrieval_role),
      retrieval_status: get(COL.retrieval_status),
    } satisfies CatalogRow;
  });
}

/** Build a Set<string> of all retrieval_paths (POSIX-relative) from catalog rows. */
export function buildRetrievalPathSet(rows: CatalogRow[]): Set<string> {
  const set = new Set<string>();
  for (const row of rows) {
    for (const p of row.retrieval_paths) set.add(p);
  }
  return set;
}

/** Build a Set<string> of all provenance_paths (POSIX-relative) from catalog rows. */
export function buildProvenancePathSet(rows: CatalogRow[]): Set<string> {
  const set = new Set<string>();
  for (const row of rows) {
    for (const p of row.provenance_paths) set.add(p);
  }
  return set;
}

/** Look up the CatalogRow for a given retrieval path (POSIX-relative). */
export function findRowByPath(rows: CatalogRow[], relPath: string): CatalogRow | null {
  const p = normalizeRelPath(relPath);
  return rows.find((r) => r.retrieval_paths.includes(p)) ?? null;
}

/** Look up a CatalogRow by rule_id. */
export function findRowById(rows: CatalogRow[], ruleId: string): CatalogRow | null {
  return rows.find((r) => r.rule_id === ruleId) ?? null;
}

/** Standard path to the catalog CSV inside the dataset. */
export function catalogCsvPath(dataRoot: string): string {
  return path.join(dataRoot, "rules/international/international_rule_catalog.csv");
}
