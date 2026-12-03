/**
 * npm run data:ingest — build the versioned retrieval databases from allowed paths.
 *
 * Usage:
 *   DATA_ROOT=../dataset npm run data:ingest
 *   npm run data:ingest -- --no-verify-hashes     (faster; integrity reported unverified)
 *
 * Writes legal.sqlite and humanities.sqlite into RETRIEVAL_DATA_DIR (default
 * ./.data/retrieval) and prints the full ingestion report: indexed counts, every
 * skipped file with its reason, and the governance exclusion proof.
 *
 * Exits non-zero when any forbidden path reached the index.
 */

import path from "path";
import { runIngest, writeCurrentPointer, type IngestReport } from "../src/ingestion/pipeline";
import { resolveDataRoot, resolveRetrievalDataDir } from "../src/config/paths";

function section(title: string): void {
  console.log(`\n${"─".repeat(74)}`);
  console.log(title);
  console.log("─".repeat(74));
}

/** Group skipped files by reason so the output stays readable at ~400 files. */
function summariseSkipped(report: IngestReport): void {
  const groups = new Map<string, string[]>();
  for (const s of report.skipped) {
    const key = `${s.role} — ${s.reason}`;
    const list = groups.get(key) ?? [];
    list.push(s.rel_path);
    groups.set(key, list);
  }

  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  for (const [reason, paths] of sorted) {
    console.log(`\n  [${paths.length}] ${reason}`);
    const show = paths.slice(0, 6);
    for (const p of show) console.log(`        ${p}`);
    if (paths.length > show.length) {
      console.log(`        … and ${paths.length - show.length} more`);
    }
  }
}

async function main(): Promise<void> {
  const verifyHashes = !process.argv.includes("--no-verify-hashes");
  const dataRoot = resolveDataRoot();
  const outDir = resolveRetrievalDataDir();

  console.log("TrustLens data:ingest");
  console.log(`  DATA_ROOT            ${dataRoot}`);
  console.log(`  RETRIEVAL_DATA_DIR   ${outDir}`);
  console.log(`  verify hashes        ${verifyHashes}`);

  const started = Date.now();
  const report = await runIngest({ dataRoot, outDir, verifyHashes });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);

  // ── Databases ─────────────────────────────────────────────────────────────
  section("[1] Databases built");
  for (const layer of ["legal", "humanities"] as const) {
    const r = report[layer];
    console.log(
      `  ${layer.padEnd(11)} ${path.basename(r.db_path)}  ` +
        `kb_version=${r.kb_version}  sources=${r.sources}  chunks=${r.chunks}`
    );
  }

  // ── Indexed files ─────────────────────────────────────────────────────────
  section(`[2] Indexed files (${report.indexed.length})`);
  const legal = report.indexed.filter((i) => i.layer === "legal");
  const hum = report.indexed.filter((i) => i.layer === "humanities");

  for (const [label, items] of [
    ["legal", legal],
    ["humanities", hum],
  ] as const) {
    console.log(`\n  ${label} layer — ${items.length} file(s)`);
    for (const i of items) {
      const flag = i.integrity === "verified" ? "✓" : i.integrity === "mismatch" ? "✗" : "?";
      console.log(
        `    ${flag} ${i.rel_path.padEnd(62)} ${String(i.chunks).padStart(5)} chunk(s)`
      );
    }
  }
  if (report.curated_clauses > 0) {
    console.log(
      `\n  curated layer — ${report.curated_clauses} clause chunk(s) from ` +
        `legal_clause_snapshots.md (curated=1, attached to their law)`
    );
  }

  // ── Skipped files ─────────────────────────────────────────────────────────
  section(`[3] Skipped files (${report.skipped.length}) — grouped by reason`);
  summariseSkipped(report);

  // ── Exclusion proof ──────────────────────────────────────────────────────
  section("[4] Governance exclusion proof");
  const p = report.exclusion_proof;
  const checks: Array<[string, number, string]> = [
    ["forbidden-role files indexed", p.forbidden_tree_files_indexed, "must be 0"],
    ["catalog provenance_paths indexed", p.provenance_paths_indexed, "must be 0"],
    ["international/metadata/** indexed", p.metadata_paths_indexed, "must be 0"],
  ];
  console.log(
    `  forbidden-role files seen in dataset: ${p.forbidden_tree_files_seen} ` +
      `(EVAL_ONLY, ENTERPRISE_NOT_READY, PROVENANCE_ONLY, UNLISTED)`
  );
  let failed = false;
  for (const [label, value, expect] of checks) {
    const ok = value === 0;
    if (!ok) failed = true;
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(40)} ${value}  (${expect})`);
  }
  console.log("\n  Excluded by source_manifestations.csv:");
  for (const e of p.excluded_by_manifestation) console.log(`        ${e}`);

  // ── Warnings ─────────────────────────────────────────────────────────────
  if (report.warnings.length > 0) {
    section(`[5] Warnings (${report.warnings.length})`);
    for (const w of report.warnings) console.log(`  • ${w}`);
  }

  // Parser notes worth surfacing (empty pages, stripped boilerplate, …).
  const parserNotes = report.indexed.filter((i) => i.warnings.length > 0);
  if (parserNotes.length > 0) {
    section(`[6] Parser notes (${parserNotes.length} file(s))`);
    for (const i of parserNotes) {
      console.log(`  ${i.rel_path}`);
      for (const w of i.warnings) console.log(`      – ${w}`);
    }
  }

  section(failed ? "RESULT: FAILED" : "RESULT: PASSED");
  console.log(
    `  ${report.indexed.length} file(s) indexed, ` +
      `${report.legal.chunks + report.humanities.chunks} chunk(s) total, ` +
      `${report.skipped.length} skipped, in ${elapsed}s`
  );

  if (failed) {
    console.error("\nA forbidden path reached the index. The databases are not usable.");
    process.exit(1);
  }

  // Write the current.json pointer atomically now that the build succeeded.
  writeCurrentPointer(outDir, report);
  console.log(`\n✓ current.json pointer written to ${outDir}`);
}

main().catch((e) => {
  console.error("\ndata:ingest failed:");
  console.error(e);
  process.exit(1);
});
