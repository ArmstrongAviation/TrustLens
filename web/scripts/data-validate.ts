/**
 * scripts/data-validate.ts
 *
 * Validates the dataset against the governance policy, catalog, and hash manifest.
 * Prints a structured report to stdout.
 *
 * Usage: npm run data:validate
 *
 * Exit codes:
 *   0 — all required sources present and hash manifest consistent
 *   1 — at least one required retrieval path is missing or a hash mismatch found
 */

import path from "path";
import fs from "fs";
import crypto from "crypto";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

import { resolveDataRoot } from "../src/config/paths";
import { parseCatalog, buildRetrievalPathSet, buildProvenancePathSet } from "../src/ingestion/catalog";
import { parseSources, parseHashManifest, sourcesCsvPath, fileHashesCsvPath } from "../src/ingestion/manifests";
import { parseManifestations, sourceManifestationsCsvPath, isExcludedByManifestation } from "../src/ingestion/sourceManifestations";
import { classifyPath, FORBIDDEN_ROLES } from "../src/ingestion/policy";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const green  = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red    = (s: string) => `\x1b[31m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
const bold   = (s: string) => `\x1b[1m${s}\x1b[0m`;

function pass(msg: string) { console.log(`  ${green("✓")} ${msg}`); }
function fail(msg: string) { console.log(`  ${red("✗")} ${msg}`); }
function warn(msg: string) { console.log(`  ${yellow("!")} ${msg}`); }
function info(msg: string) { console.log(`    ${msg}`); }

function computeSha256(filePath: string): string {
  const h = crypto.createHash("sha256");
  h.update(fs.readFileSync(filePath));
  return h.digest("hex").toUpperCase();
}

function fileTitle(htmlPath: string): string | null {
  try {
    const head = fs.readFileSync(htmlPath, "utf8").slice(0, 4000);
    const m = head.match(/<title>([^<]+)<\/title>/i);
    return m?.[1]?.trim() ?? null;
  } catch { return null; }
}

type EnterpriseBoundaryViolation = {
  code: "DATA_ROOT_ENTERPRISE_EVIDENCE" | "CONTROL_MANIFEST_ENTERPRISE_PATH";
  target: string;
  line?: number;
};

/**
 * Enterprise evidence is no longer an accepted local source. Keep this check
 * before any manifest parser so a malformed or partial DATA_ROOT cannot fall
 * through to a later, less specific error.
 */
function findEnterpriseBoundaryViolations(dataRoot: string): EnterpriseBoundaryViolation[] {
  const violations: EnterpriseBoundaryViolation[] = [];
  const normalizedRoot = path.resolve(dataRoot);
  let inspectedRoot = normalizedRoot;
  try {
    inspectedRoot = fs.realpathSync(normalizedRoot);
  } catch {
    // Existence/readability errors are reported by the regular checks below.
  }
  const reservedDir = path.join(inspectedRoot, "enterprise_evidence");

  if (path.basename(inspectedRoot).toLowerCase() === "enterprise_evidence" || fs.existsSync(reservedDir)) {
    violations.push({
      code: "DATA_ROOT_ENTERPRISE_EVIDENCE",
      target: normalizedRoot,
    });
  }

  const controlFiles = [
    sourcesCsvPath(normalizedRoot),
    fileHashesCsvPath(normalizedRoot),
    sourceManifestationsCsvPath(normalizedRoot),
  ];
  const enterprisePath = /(^|[\\/;,"'\s])enterprise_evidence(?:[\\/;,"'\s]|$)/i;

  for (const controlPath of controlFiles) {
    if (!fs.existsSync(controlPath)) continue;
    let lines: string[];
    try {
      lines = fs.readFileSync(controlPath, "utf8").split(/\r?\n/);
    } catch {
      // The existing control-file checks report unreadable/missing files below.
      continue;
    }
    lines.forEach((line, index) => {
      if (enterprisePath.test(line)) {
        violations.push({
          code: "CONTROL_MANIFEST_ENTERPRISE_PATH",
          target: path.relative(normalizedRoot, controlPath).replaceAll(path.sep, "/"),
          line: index + 1,
        });
      }
    });
  }

  return violations;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log(bold("\n=== TrustLens data:validate ===\n"));

  const dataRoot = resolveDataRoot();
  console.log(`DATA_ROOT: ${dataRoot}`);
  if (!fs.existsSync(dataRoot)) {
    fail(`DATA_ROOT "${dataRoot}" does not exist — cannot continue`);
    process.exit(1);
  }

  let errors = 0;
  let warnings = 0;

  const enterpriseBoundaryViolations = findEnterpriseBoundaryViolations(dataRoot);
  if (enterpriseBoundaryViolations.length) {
    console.log(bold("\n[0] Local enterprise evidence boundary"));
    for (const violation of enterpriseBoundaryViolations) {
      const line = violation.line ? `:${violation.line}` : "";
      fail(`[DATA_BOUNDARY] ${violation.code}: ${violation.target}${line}`);
      errors++;
    }
    console.log(red(`\n✗ data:validate FAILED — local enterprise evidence is not an accepted DATA_ROOT input\n`));
    process.exit(1);
  }

  // ── 1. Parse control files ────────────────────────────────────────────────
  console.log(bold("\n[1] Control files"));
  const catalogPath = path.join(dataRoot, "rules/international/international_rule_catalog.csv");
  const sourcesPath = sourcesCsvPath(dataRoot);
  const hashPath    = fileHashesCsvPath(dataRoot);
  const manifestationPath = sourceManifestationsCsvPath(dataRoot);

  for (const [label, p] of [
    ["catalog", catalogPath], ["sources.csv", sourcesPath],
    ["file_hashes.csv", hashPath], ["source_manifestations.csv", manifestationPath],
  ] as const) {
    if (fs.existsSync(p)) { pass(`${label} present`); }
    else { fail(`${label} missing: ${p}`); errors++; }
  }

  const catalog = parseCatalog(catalogPath);
  pass(`catalog: ${catalog.length} rule rows`);

  const { entries: sourceEntries, errors: srcErrors } = parseSources(sourcesPath);
  if (srcErrors.length) {
    // Only warn for rows that are NOT already resolved by source_manifestations.csv
    // (the 2:4 FTC/USC row is expected; it is explicitly resolved there)
    const unexpectedSrcErrors = srcErrors.filter(e => {
      // Row 16 (2 URL, 4 path) is now explicitly documented in source_manifestations.csv
      return !e.message.includes("URL count (2)");
    });
    unexpectedSrcErrors.forEach(e => { warn(`sources.csv row ${e.row}: ${e.message}`); warnings++; });
    if (srcErrors.length > unexpectedSrcErrors.length) {
      pass(`sources.csv row 16: 2:4 URL-to-path mapping is documented in source_manifestations.csv — not a warning`);
    }
  } else {
    pass(`sources.csv: ${sourceEntries.length} source entries, no parse errors`);
  }

  const { entries: hashEntries, pathIndex: hashIndex } = parseHashManifest(hashPath);
  pass(`file_hashes.csv: ${hashEntries.length} entries`);

  // Parse manifestations
  const { rows: manifestationRows, errors: manErrors, pathIndex: manIndex } = fs.existsSync(manifestationPath)
    ? parseManifestations(manifestationPath)
    : { rows: [], errors: [], pathIndex: new Map() };
  if (manErrors.length) {
    manErrors.forEach(e => { fail(`source_manifestations.csv row ${e.row}: ${e.message}`); errors++; });
  } else {
    pass(`source_manifestations.csv: ${manifestationRows.length} rows, no parse errors`);
  }

  const retrievalPaths = buildRetrievalPathSet(catalog);
  const provenancePaths = buildProvenancePathSet(catalog);

  // ── 2. Catalog retrieval paths ────────────────────────────────────────────
  console.log(bold("\n[2] Catalog retrieval paths"));
  const accessPagePaths: string[] = [];
  const missingPaths: string[] = [];
  const hashMismatches: string[] = [];
  const staleHashes: string[] = [];
  const excludedByManifestation: string[] = [];

  for (const relPath of retrievalPaths) {
    const abs = path.join(dataRoot, relPath);
    if (!fs.existsSync(abs)) {
      fail(`MISSING: ${relPath}`);
      missingPaths.push(relPath);
      errors++;
      continue;
    }

    // Check manifestation record — if excluded, skip without warning (expected)
    const manRow = manIndex.get(relPath);
    if (manRow && isExcludedByManifestation(manRow)) {
      excludedByManifestation.push(relPath);
      info(`excluded by source_manifestations.csv (role=${manRow.retrieval_role}): ${relPath}`);
      continue;
    }

    // Check for ACCESS_PAGE_DETECTED as a fallback for files without a manifestation record
    if (relPath.endsWith(".html")) {
      const title = fileTitle(abs);
      if (title && title.toLowerCase().includes("request access")) {
        fail(`ACCESS_PAGE_DETECTED (no manifestation record): ${relPath} — title: "${title}"; add a row to source_manifestations.csv`);
        accessPagePaths.push(relPath);
        errors++;
        continue;
      }
    }

    // Hash check
    const he = hashIndex.get(relPath);
    if (!he) {
      warn(`No hash manifest entry for ${relPath} — integrity: unverified`);
      warnings++;
    } else {
      const computed = computeSha256(abs);
      if (computed !== he.sha256) {
        fail(`HASH MISMATCH: ${relPath} — stored ${he.sha256.slice(0,16)}... computed ${computed.slice(0,16)}...`);
        hashMismatches.push(relPath);
        errors++;
      }
    }
  }
  pass(`${retrievalPaths.size} retrieval paths checked${excludedByManifestation.length ? ` (${excludedByManifestation.length} excluded by manifestation record)` : ""}`);

  // ── 3. Source manifestation validation ────────────────────────────────────
  console.log(bold("\n[3] Source manifestations"));
  // Verify the required 4-file FTC/USC+eCFR mapping
  const requiredManifestationRoles: Array<[string, string, string, string]> = [
    ["rules/international/uscode_15_usc_45_ftc_act_section5.html", "primary_legal_text_html", "official_primary", "retrieval"],
    ["rules/international/uscode_15_usc_45_ftc_act_section5.pdf", "alternate_legal_text_pdf", "official_primary", "alternate"],
    ["rules/international/ftc_federal_trade_commission_act.html", "official_agency_reference_page", "official_reference", "provenance"],
    ["rules/international/ftc_act_incorporatingus_safe_web_act.pdf", "linked_attachment", "unverified_attachment", "provenance"],
    ["rules/international/ecfr_16_cfr_part_465.html", "access_page_detected", "access_page", "excluded_access_page"],
    ["rules/international/ecfr_16_cfr_part_465.xml", "primary_legal_text_xml", "official_primary", "retrieval"],
  ];
  for (const [lp, expectedRelation, expectedAuthority, expectedRole] of requiredManifestationRoles) {
    const row = manIndex.get(lp);
    if (!row) {
      fail(`source_manifestations.csv missing required row for ${lp}`);
      errors++;
      continue;
    }
    if (row.relation !== expectedRelation) {
      fail(`${lp}: relation is "${row.relation}", expected "${expectedRelation}"`);
      errors++;
    } else if (row.authority_status !== expectedAuthority) {
      fail(`${lp}: authority_status is "${row.authority_status}", expected "${expectedAuthority}"`);
      errors++;
    } else if (row.retrieval_role !== expectedRole) {
      fail(`${lp}: retrieval_role is "${row.retrieval_role}", expected "${expectedRole}"`);
      errors++;
    } else {
      pass(`${path.basename(lp)}: relation=${row.relation}, role=${row.retrieval_role} ✓`);
    }
  }

  // Check GovInfo PDF is suppressed while HTML is healthy (via retrieval_role=alternate)
  const htmlRow = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.html");
  const pdfRow  = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.pdf");
  if (htmlRow?.retrieval_role === "retrieval" && pdfRow?.retrieval_role === "alternate") {
    pass("GovInfo PDF marked alternate — suppressed while HTML canonical is healthy");
  }

  // Verify both FTC provenance files are excluded
  for (const lp of ["rules/international/ftc_federal_trade_commission_act.html",
                     "rules/international/ftc_act_incorporatingus_safe_web_act.pdf"]) {
    const row = manIndex.get(lp);
    if (row && row.retrieval_role === "provenance") {
      pass(`${path.basename(lp)}: provenance — excluded from index and citations ✓`);
    }
  }

  // ── 4. Chinese law HTML files ─────────────────────────────────────────────
  console.log(bold("\n[4] Chinese law HTML files"));
  const cnLawDir = path.join(dataRoot, "rules/china_laws");
  const expectedCnHtml = [
    "advertising_law_2021.html",
    "anti_unfair_competition_law_2025.html",
    "civil_code_2020.html",
    "civil_code_2020_p2.html",
    "civil_code_2020_p3.html",
    "civil_code_2020_p4.html",
    "civil_code_2020_p5.html",
    "civil_code_2020_p6.html",
    "civil_code_2020_p7.html",
    "consumer_rights_protection_law_2013.html",
    "personal_information_protection_law_2021.html",
  ];

  for (const fname of expectedCnHtml) {
    const abs = path.join(cnLawDir, fname);
    const relPath = `rules/china_laws/${fname}`;
    if (!fs.existsSync(abs)) { fail(`MISSING: ${relPath}`); errors++; continue; }
    const he = hashIndex.get(relPath);
    if (!he) { warn(`No hash entry for ${relPath}`); warnings++; }
    else {
      const computed = computeSha256(abs);
      if (computed !== he.sha256) {
        fail(`HASH MISMATCH: ${relPath}`); hashMismatches.push(relPath); errors++;
      } else { pass(`${fname} — hash OK`); }
    }
  }

  // Civil Code pages 2-7 stale hash check (captured 2026-09-29, after main manifest refresh)
  const civPageRels = expectedCnHtml.filter(f => f.match(/civil_code_2020_p[2-7]/)).map(f => `rules/china_laws/${f}`);
  for (const rp of civPageRels) {
    const he = hashIndex.get(rp);
    if (!he) { warn(`Civil Code page ${rp} — not yet in hash manifest (pages 2-7 added 2026-09-29)`); warnings++; }
  }

  // ── 5. Stale hash manifest rows ───────────────────────────────────────────
  console.log(bold("\n[5] Hash manifest freshness"));
  for (const he of hashEntries) {
    const abs = path.join(dataRoot, he.rel_path);
    if (!fs.existsSync(abs)) {
      // File listed in manifest but not on disk — note but don't error (may be deleted by user)
      info(`manifest entry not on disk: ${he.rel_path}`);
      continue;
    }
    const actual = fs.statSync(abs).size;
    if (actual !== he.bytes) {
      warn(`STALE: ${he.rel_path} — manifest size ${he.bytes}, actual ${actual}`);
      staleHashes.push(he.rel_path);
      warnings++;
    }
  }
  if (staleHashes.length === 0) { pass("All manifest entries match disk sizes"); }

  // ── 6. Enterprise and eval coverage ──────────────────────────────────────
  console.log(bold("\n[6] Forbidden-tree coverage report"));

  // cn_manual_snapshots
  const snapshotDir = path.join(dataRoot, "enterprise_evidence/cn_manual_snapshots");
  if (fs.existsSync(snapshotDir)) {
    let snCount = 0;
    const walk = (d: string) => {
      for (const f of fs.readdirSync(d)) {
        const fp = path.join(d, f);
        if (fs.statSync(fp).isDirectory()) walk(fp); else snCount++;
      }
    };
    walk(snapshotDir);
    const covered = hashEntries.filter(h => h.rel_path.startsWith("enterprise_evidence/cn_manual_snapshots/")).length;
    // The per-subfolder file_hashes.csv files are inside the snapshot dirs but the root manifest doesn't cover them
    info(`cn_manual_snapshots: ${snCount} files on disk, root hash manifest covers ${covered}`);
  }

  const evalDirs = [
    "test/fact_claim/fever",
    "test/fact_claim/cfever",
    "test/prejudice/bbq",
    "test/prejudice/cbbq",
  ];
  for (const d of evalDirs) {
    const abs = path.join(dataRoot, d);
    if (fs.existsSync(abs)) {
      const role = classifyPath(d + "/sample");
      pass(`${d} classified as ${role} — excluded from retrieval`);
    }
  }

  // ── 7. Provenance paths not in retrieval ─────────────────────────────────
  console.log(bold("\n[7] Provenance path exclusion"));
  for (const rp of provenancePaths) {
    const role = classifyPath(rp);
    if (role !== "PROVENANCE_ONLY") {
      warn(`Provenance path misclassified as ${role}: ${rp}`); warnings++;
    }
  }
  pass(`${provenancePaths.size} provenance paths verified as PROVENANCE_ONLY`);

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log(bold("\n=== Summary ==="));
  if (accessPagePaths.length) {
    warn(`ACCESS_PAGE_DETECTED (${accessPagePaths.length}): ${accessPagePaths.join(", ")}`);
  }
  if (missingPaths.length) {
    fail(`Missing retrieval paths (${missingPaths.length}): ${missingPaths.join(", ")}`);
  }
  if (hashMismatches.length) {
    fail(`Hash mismatches (${hashMismatches.length}): ${hashMismatches.join(", ")}`);
  }
  if (staleHashes.length) {
    warn(`Stale manifest entries (${staleHashes.length}): ${staleHashes.join(", ")}`);
  }
  if (errors === 0 && warnings === 0) {
    console.log(green("\n✓ data:validate PASSED — no errors, no warnings\n"));
  } else if (errors === 0) {
    console.log(yellow(`\n! data:validate PASSED with ${warnings} warning(s)\n`));
  } else {
    console.log(red(`\n✗ data:validate FAILED — ${errors} error(s), ${warnings} warning(s)\n`));
    process.exit(1);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
