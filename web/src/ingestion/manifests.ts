/**
 * Parses manifests/sources.csv and manifests/file_hashes.csv.
 *
 * sources.csv: one row per data source, with official_url, local_path,
 *   access_method, license note and status_as_of.
 *   Multi-value rows (semicolon-separated URLs/paths) are expanded per the
 *   Civil Code pairing contract: URL[i] pairs with local_path[i].
 *
 * file_hashes.csv: per-file sha256, bytes and captured_at. Paths use
 *   backslashes; hashes are uppercase hex.
 */

import fs from "fs";
import path from "path";
import { normalizeRelPath } from "@/config/paths";

// ─── Sources ──────────────────────────────────────────────────────────────────

export interface SourceEntry {
  layer: string;
  source: string;
  /** Paired official URL for this specific local path. */
  official_url: string;
  /** POSIX-relative local path (single file, not a directory). */
  local_path: string;
  access_method: string;
  license_or_reuse_note: string;
  status_as_of: string;
  /** Index in the original multi-value list (0 for single-value rows). */
  pair_index: number;
}

export interface SourcesParseResult {
  entries: SourceEntry[];
  errors: Array<{ row: number; message: string }>;
}

function parseCsvRowSources(line: string): string[] {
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

/** Parse sources.csv and expand multi-value rows into individual entries. */
export function parseSources(csvPath: string): SourcesParseResult {
  const raw = fs.readFileSync(csvPath, "utf8").replace(/^﻿/, "");
  const lines = raw.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return { entries: [], errors: [] };

  // Expected header: layer,source,official_url,local_path,access_method,license_or_reuse_note,status_as_of
  const entries: SourceEntry[] = [];
  const errors: Array<{ row: number; message: string }> = [];

  lines.slice(1).forEach((line, idx) => {
    const rowNum = idx + 2;
    const cols = parseCsvRowSources(line);
    if (cols.length < 7) {
      errors.push({ row: rowNum, message: `Expected 7 columns, got ${cols.length}` });
      return;
    }

    const [layer, source, official_url_raw, local_path_raw, access_method, license_or_reuse_note, status_as_of] = cols as [string,string,string,string,string,string,string];

    // Split multi-value fields on ';', trim each
    const urls = official_url_raw.split(";").map(s => s.trim()).filter(Boolean);
    const paths = local_path_raw.split(";").map(s => normalizeRelPath(s.trim())).filter(Boolean);

    // Pairing semantics:
    // - If URLs and paths have the same count: pair 1:1 by position (Civil Code pages 1-7).
    // - If there is exactly 1 URL and multiple paths: that URL is the base URL for all paths
    //   (e.g. EU AI Act XHTML + PDF + Formex all from the same EUR-Lex landing page).
    // - Any other count mismatch is a structural error.
    if (urls.length !== paths.length && urls.length !== 1) {
      errors.push({
        row: rowNum,
        message: `URL count (${urls.length}) does not match local_path count (${paths.length}) — ` +
          `URLs: ${official_url_raw.slice(0, 80)} | paths: ${local_path_raw.slice(0, 80)}`,
      });
      return;
    }

    const getUrl = (i: number) => urls.length === 1 ? urls[0]! : urls[i]!;

    // Expand into one entry per path
    paths.forEach((lp, i) => {
      // Skip entries where local_path is a bare directory (no extension and no trailing slash)
      if (!path.extname(lp) && !lp.endsWith('/')) {
        return;
      }
      entries.push({
        layer,
        source,
        official_url: getUrl(i),
        local_path: lp,
        access_method,
        license_or_reuse_note,
        status_as_of,
        pair_index: i,
      });
    });
  });

  return { entries, errors };
}

/** Look up a SourceEntry by local_path (POSIX-relative). Returns most specific match. */
export function findSourceEntry(entries: SourceEntry[], relPath: string): SourceEntry | null {
  const p = normalizeRelPath(relPath);
  // Exact match first
  const exact = entries.find(e => e.local_path === p);
  if (exact) return exact;
  // Directory-prefix match (for files in a multi-entry source directory)
  let best: SourceEntry | null = null;
  let bestLen = 0;
  for (const e of entries) {
    if (p.startsWith(e.local_path) && e.local_path.length > bestLen) {
      best = e;
      bestLen = e.local_path.length;
    }
  }
  return best;
}

// ─── File hashes ──────────────────────────────────────────────────────────────

export interface HashEntry {
  /** POSIX-relative path (normalised from backslash). */
  rel_path: string;
  bytes: number;
  /** Uppercase hex SHA-256. */
  sha256: string;
  captured_at: string;
}

export interface HashManifestParseResult {
  entries: HashEntry[];
  pathIndex: Map<string, HashEntry>;
}

/** Parse file_hashes.csv. Paths in the file use backslashes; we normalise them. */
export function parseHashManifest(csvPath: string): HashManifestParseResult {
  const raw = fs.readFileSync(csvPath, "utf8").replace(/^﻿/, "");
  const lines = raw.split(/\r?\n/).filter(Boolean).slice(1); // skip header

  const entries: HashEntry[] = [];
  const pathIndex = new Map<string, HashEntry>();

  for (const line of lines) {
    const parts = parseCsvRowSources(line);
    if (parts.length < 4) continue;
    const rel_path = normalizeRelPath(parts[0]!.trim());
    const bytes = parseInt(parts[1]!.trim(), 10);
    const sha256 = parts[2]!.trim().toUpperCase();
    const captured_at = parts[3]!.trim();
    const entry: HashEntry = { rel_path, bytes, sha256, captured_at };
    entries.push(entry);
    pathIndex.set(rel_path, entry);
  }

  return { entries, pathIndex };
}

/** Standard paths for the manifest files inside the dataset. */
export function sourcesCsvPath(dataRoot: string): string {
  return path.join(dataRoot, "manifests/sources.csv");
}

export function fileHashesCsvPath(dataRoot: string): string {
  return path.join(dataRoot, "manifests/file_hashes.csv");
}
