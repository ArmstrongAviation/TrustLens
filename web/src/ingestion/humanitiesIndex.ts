/**
 * Reads humanities_aux/source_index.csv — the authoritative metadata for the
 * 信-theme auxiliary layer.
 *
 * Without this, humanities sources reach the index with a NULL title (there is no
 * catalog row and no CN law table entry for them), so citations would have nothing
 * to display. The CSV also carries the text tier (evidence_level) and the per-text
 * reuse limitations, both of which must travel with any quotation.
 *
 * local_path in the CSV is relative to humanities_aux/, e.g. "selected/china/A04_礼记.txt".
 */

import fs from "fs";
import path from "path";
import { normalizeRelPath } from "@/config/paths";

export interface HumanitiesIndexRow {
  /** Dataset-relative POSIX path, e.g. humanities_aux/selected/china/A04_礼记.txt */
  rel_path: string;
  title: string;
  author: string;
  civilization: string;
  era: string;
  language: string;
  source: string;
  source_url: string;
  license_hint: string;
  /** Text tier: primary edited text, converted text, translation, or compiler excerpt. */
  evidence_level: string;
  /** Always humanities_aux_only. */
  role: string;
  limitations: string;
}

/** Parse one CSV line, honouring double-quoted fields with escaped quotes. */
function parseCsvRow(line: string): string[] {
  const cols: string[] = [];
  let inQuote = false;
  let cur = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuote && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuote = !inQuote;
      }
    } else if (ch === "," && !inQuote) {
      cols.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

/**
 * Parse source_index.csv into a path-keyed map.
 * Returns an empty map when the file is absent — the caller then falls back to the
 * parser-detected title and records the gap.
 */
export function parseHumanitiesIndex(
  csvPath: string
): Map<string, HumanitiesIndexRow> {
  const out = new Map<string, HumanitiesIndexRow>();
  if (!fs.existsSync(csvPath)) return out;

  const raw = fs.readFileSync(csvPath, "utf8").replace(/^﻿/, "");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return out;

  const header = parseCsvRow(lines[0]!).map((h) => h.trim().replace(/^"|"$/g, ""));
  const idx = (name: string) => header.indexOf(name);

  const COL = {
    title: idx("title"),
    author: idx("author"),
    civilization: idx("civilization"),
    era: idx("era"),
    language: idx("language"),
    source: idx("source"),
    source_url: idx("source_url"),
    license_hint: idx("license_hint"),
    local_path: idx("local_path"),
    evidence_level: idx("evidence_level"),
    role: idx("role"),
    limitations: idx("limitations"),
  };

  for (const line of lines.slice(1)) {
    const cols = parseCsvRow(line);
    const get = (i: number) => (i >= 0 ? (cols[i] ?? "").trim() : "");

    const localPath = get(COL.local_path);
    if (!localPath) continue;

    const rel = normalizeRelPath(path.posix.join("humanities_aux", localPath));
    out.set(rel, {
      rel_path: rel,
      title: get(COL.title),
      author: get(COL.author),
      civilization: get(COL.civilization),
      era: get(COL.era),
      language: get(COL.language),
      source: get(COL.source),
      source_url: get(COL.source_url),
      license_hint: get(COL.license_hint),
      evidence_level: get(COL.evidence_level),
      role: get(COL.role),
      limitations: get(COL.limitations),
    });
  }
  return out;
}

/** Standard path to source_index.csv inside the dataset. */
export function humanitiesIndexCsvPath(dataRoot: string): string {
  return path.join(dataRoot, "humanities_aux/source_index.csv");
}
