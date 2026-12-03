/**
 * Parses dataset/manifests/source_manifestations.csv.
 *
 * This is the file-level provenance and manifestation manifest. Each row maps
 * exactly one local file to its source identity, official URLs, relation type,
 * authority status, and retrieval role.
 *
 * Retrieval roles (strictly defined):
 *   "retrieval"             — production-indexable legal text; may be sent to model
 *   "alternate"             — official alternate; suppressed while canonical is healthy
 *   "provenance"            — never indexed, never in model context, never cited
 *   "excluded_access_page"  — structurally invalid; excluded at all layers
 */

import fs from "fs";
import path from "path";
import { normalizeRelPath } from "@/config/paths";

// ─── Types ────────────────────────────────────────────────────────────────────

export type ManifestationRetrievalRole =
  | "retrieval"
  | "alternate"
  | "provenance"
  | "excluded_access_page";

export type ManifestationRelation =
  | "primary_legal_text_html"
  | "primary_legal_text_xml"
  | "alternate_legal_text_pdf"
  | "official_agency_reference_page"
  | "linked_attachment"
  | "access_page_detected"
  | string; // extensible

export type ManifestationAuthorityStatus =
  | "official_primary"
  | "official_reference"
  | "unverified_attachment"
  | "access_page"
  | string;

export interface ManifestationRow {
  /** POSIX-relative path inside the dataset. */
  local_path: string;
  source_id: string;
  /** Human-facing official page URL (may differ from the artifact download URL). */
  public_official_url: string;
  /** Direct URL of this specific file artifact, or null if unverified. */
  artifact_url: string | null;
  relation: ManifestationRelation;
  authority_status: ManifestationAuthorityStatus;
  capture_date: string;
  retrieval_role: ManifestationRetrievalRole;
  notes: string;
}

export interface ManifestationParseResult {
  rows: ManifestationRow[];
  errors: Array<{ row: number; message: string }>;
  /** Index by local_path (POSIX-relative) for O(1) lookup. */
  pathIndex: Map<string, ManifestationRow>;
}

// ─── CSV parser ───────────────────────────────────────────────────────────────

// Header: local_path,source_id,public_official_url,artifact_url,relation,
//         authority_status,capture_date,retrieval_role,notes

function parseRow(line: string): string[] {
  const cols: string[] = [];
  let inq = false, cur = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inq && line[i + 1] === '"') { cur += '"'; i++; }
      else inq = !inq;
    } else if (ch === ',' && !inq) { cols.push(cur); cur = ""; }
    else cur += ch;
  }
  cols.push(cur);
  return cols.map(c => c.trim());
}

/** Parse source_manifestations.csv. */
export function parseManifestations(csvPath: string): ManifestationParseResult {
  const raw = fs.readFileSync(csvPath, "utf8").replace(/^﻿/, ""); // strip BOM
  const lines = raw.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return { rows: [], errors: [], pathIndex: new Map() };

  const rows: ManifestationRow[] = [];
  const errors: Array<{ row: number; message: string }> = [];
  const pathIndex = new Map<string, ManifestationRow>();
  const seenPaths = new Set<string>();

  lines.slice(1).forEach((line, idx) => {
    const rowNum = idx + 2;
    const cols = parseRow(line);
    if (cols.length < 8) {
      errors.push({ row: rowNum, message: `Expected 8+ columns, got ${cols.length}` });
      return;
    }

    const [local_path_raw, source_id, public_official_url, artifact_url_raw,
      relation, authority_status, capture_date, retrieval_role, ...rest] = cols as string[];

    const local_path = normalizeRelPath(local_path_raw!);

    // Reject missing required fields
    if (!local_path) { errors.push({ row: rowNum, message: "local_path is empty" }); return; }
    if (!source_id) { errors.push({ row: rowNum, message: `source_id is empty for ${local_path}` }); return; }
    if (!public_official_url) { errors.push({ row: rowNum, message: `public_official_url is empty for ${local_path}` }); return; }
    if (!relation) { errors.push({ row: rowNum, message: `relation is empty for ${local_path}` }); return; }
    if (!authority_status) { errors.push({ row: rowNum, message: `authority_status is empty for ${local_path}` }); return; }
    if (!retrieval_role) { errors.push({ row: rowNum, message: `retrieval_role is empty for ${local_path}` }); return; }

    // Reject duplicate paths
    if (seenPaths.has(local_path)) {
      errors.push({ row: rowNum, message: `Duplicate local_path: ${local_path}` });
      return;
    }
    seenPaths.add(local_path);

    // Validate retrieval_role
    const validRoles: ManifestationRetrievalRole[] = ["retrieval", "alternate", "provenance", "excluded_access_page"];
    if (!validRoles.includes(retrieval_role as ManifestationRetrievalRole)) {
      errors.push({ row: rowNum, message: `Invalid retrieval_role "${retrieval_role}" for ${local_path}` });
      return;
    }

    const artifact_url = artifact_url_raw === "" || artifact_url_raw === "null" ? null : artifact_url_raw ?? null;

    const row: ManifestationRow = {
      local_path,
      source_id: source_id!,
      public_official_url: public_official_url!,
      artifact_url,
      relation: relation!,
      authority_status: authority_status!,
      capture_date: capture_date ?? "",
      retrieval_role: retrieval_role as ManifestationRetrievalRole,
      notes: rest.join(","),
    };

    rows.push(row);
    pathIndex.set(local_path, row);
  });

  return { rows, errors, pathIndex };
}

/** Returns true if a file is excluded from all retrieval by its manifestation record. */
export function isExcludedByManifestation(row: ManifestationRow): boolean {
  return row.retrieval_role === "provenance" || row.retrieval_role === "excluded_access_page";
}

/** Returns true if a file is the canonical retrieval text (not an alternate or provenance). */
export function isCanonicalRetrieval(row: ManifestationRow): boolean {
  return row.retrieval_role === "retrieval";
}

/** Standard path to source_manifestations.csv inside the dataset. */
export function sourceManifestationsCsvPath(dataRoot: string): string {
  return path.join(dataRoot, "manifests/source_manifestations.csv");
}
