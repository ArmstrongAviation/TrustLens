/**
 * Ingestion pipeline: decides what may be indexed, then builds the two databases.
 *
 * ── Eligibility (all gates must pass) ────────────────────────────────────────
 *   1. policy.ts classifyPath() must return LEGAL_RULE or HUMANITIES_AUX.
 *      EVAL_ONLY, ENTERPRISE_NOT_READY, PROVENANCE_ONLY and UNLISTED are refused,
 *      so test/fact_claim/fever, test/fact_claim/cfever,
 *      test/prejudice/bbq, test/prejudice/cbbq and
 *      enterprise_evidence can never be reached.
 *   2. For rules/international/**: the path must appear in a catalog retrieval_paths
 *      entry, and must NOT appear in any provenance_paths entry. The catalog is
 *      authoritative.
 *   3. source_manifestations.csv must not exclude the file
 *      (retrieval_role=provenance or excluded_access_page).
 *   4. A parser must exist for the path.
 *
 * Every refusal is recorded with its reason and reported by data:ingest. Silence is
 * never an acceptable outcome for a skipped file.
 */

import "server-only";
import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import type { Role } from "@contracts/roles";
import { chunkId, cnSourceId, documentId, kbVersion } from "@contracts/ids";
import { TOKENIZER_VERSION } from "@contracts/tokenize";
import { normalizeRelPath } from "@/config/paths";
import {
  buildProvenancePathSet,
  buildRetrievalPathSet,
  catalogCsvPath,
  findRowByPath,
  parseCatalog,
  type CatalogRow,
} from "./catalog";
import {
  fileHashesCsvPath,
  parseHashManifest,
  parseSources,
  sourcesCsvPath,
  type HashEntry,
  type SourceEntry,
} from "./manifests";
import { assembleMetadata, getCnLawMeta, type FileMetadata } from "./metadata";
import {
  humanitiesIndexCsvPath,
  parseHumanitiesIndex,
  type HumanitiesIndexRow,
} from "./humanitiesIndex";
import type { CurrentPointer } from "@contracts/current-pointer";
import { PARSER_VERSION, resolveParser, type ParsedDoc } from "./parsers";
import {
  RetrievalDbWriter,
  loadSchemaSql,
  type ChunkRow,
  type DocumentMetadataRow,
  type SourceRow,
} from "./db";
import { DATABASE_SCHEMA_VERSION, POLICY_VERSION } from "./versions";
import { classifyPath, FORBIDDEN_ROLES, isHumanitiesRetrievalEligible } from "./policy";
import {
  parseManifestations,
  sourceManifestationsCsvPath,
  type ManifestationRow,
} from "./sourceManifestations";
import { parseCuratedClauses } from "./parsers/cnSnapshotsMd";

// ─── Reporting types ──────────────────────────────────────────────────────────

export interface SkippedFile {
  rel_path: string;
  role: Role;
  reason: string;
}

export interface IndexedFile {
  rel_path: string;
  layer: "legal" | "humanities";
  source_id: string;
  chunks: number;
  integrity: string;
  warnings: string[];
}

export interface IngestReport {
  legal: { db_path: string; kb_version: string; sources: number; chunks: number };
  humanities: { db_path: string; kb_version: string; sources: number; chunks: number };
  indexed: IndexedFile[];
  skipped: SkippedFile[];
  curated_clauses: number;
  exclusion_proof: {
    forbidden_tree_files_seen: number;
    forbidden_tree_files_indexed: number;
    provenance_paths_indexed: number;
    metadata_paths_indexed: number;
    excluded_by_manifestation: string[];
  };
  warnings: string[];
  data_root_name: string;
}

// ─── File walking ─────────────────────────────────────────────────────────────

/** Trees we never even enumerate: large, forbidden, and irrelevant to retrieval. */
const SKIP_WALK_DIRS = new Set([".git", "node_modules"]);

function walkDataset(dataRoot: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (SKIP_WALK_DIRS.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(abs);
      } else if (e.isFile()) {
        const rel = normalizeRelPath(path.relative(dataRoot, abs));
        out.push(rel);
      }
    }
  };
  walk(dataRoot);
  return out.sort();
}

// ─── Eligibility ──────────────────────────────────────────────────────────────

interface Gates {
  catalogRetrieval: Set<string>;
  catalogProvenance: Set<string>;
  manifestations: Map<string, ManifestationRow>;
}

/** Decide whether a path may be indexed. Returns null when eligible. */
function refusalReason(relPath: string, role: Role, gates: Gates): string | null {
  if (FORBIDDEN_ROLES.has(role)) {
    return `policy role ${role}`;
  }
  if (role !== "LEGAL_RULE" && role !== "HUMANITIES_AUX") {
    return `policy role ${role} is not retrieval-eligible`;
  }

  // Catalog is authoritative for international rules.
  if (relPath.startsWith("rules/international/")) {
    if (gates.catalogProvenance.has(relPath)) {
      return "listed in catalog provenance_paths";
    }
    if (!gates.catalogRetrieval.has(relPath)) {
      return "not listed in catalog retrieval_paths";
    }
  }

  const man = gates.manifestations.get(relPath);
  if (man && (man.retrieval_role === "provenance" || man.retrieval_role === "excluded_access_page")) {
    return `source_manifestations.csv retrieval_role=${man.retrieval_role}`;
  }

  // Humanities metadata/index files are HUMANITIES_AUX by policy but are explicitly
  // not retrievable text (isHumanitiesRetrievalEligible encodes that distinction:
  // cross_civilization_refs.json is a citation-hint table, not indexed material).
  if (role === "HUMANITIES_AUX" && !isHumanitiesRetrievalEligible(relPath)) {
    return "humanities metadata/hint file — not retrievable text by policy";
  }

  if (!resolveParser(relPath)) {
    return "no parser registered for this path";
  }
  return null;
}

/**
 * GovInfo USC PDF is an alternate manifestation: suppressed while the HTML sibling
 * is present and parses. Keeping both would duplicate Section 5 in the index.
 */
function isSuppressedAlternate(
  relPath: string,
  gates: Gates,
  healthyPaths: Set<string>
): string | null {
  const man = gates.manifestations.get(relPath);
  if (man?.retrieval_role !== "alternate") return null;
  // The dataset currently has a verified paired-PDF convention. Do not derive a
  // same-path primary for XML (or other formats): an alternate XML file would
  // otherwise resolve to itself and silently suppress its only carrier.
  if (!relPath.toLowerCase().endsWith(".pdf")) return null;
  const stem = relPath.slice(0, -4);
  const primary = [`${stem}.html`, `${stem}.xml`].find(candidate => healthyPaths.has(candidate));
  if (primary) return `alternate manifestation suppressed — primary ${primary} is healthy`;
  return null;
}

// ─── Source identity ──────────────────────────────────────────────────────────

/**
 * Build the manifestation label that distinguishes one FILE within a source.
 *
 * Most sources are a single file, so the parser's label ("html", "xml", "pdf") is
 * already unique. Two cases need a discriminator appended:
 *   - Civil Code pages 1..7 share one source_id → html, html_p2 … html_p7
 *   - Formex annex files share the EU AI Act rule → fmx_<instance id>
 */
function manifestationLabelFor(relPath: string, parserLabel: string): string {
  const page = relPath.match(/_p(\d+)\.html$/)?.[1];
  if (page) return `${parserLabel}_p${page}`;

  const fmx = relPath.match(/L_202401689EN\.(\d+)\.fmx\.xml$/)?.[1];
  if (fmx) return `${parserLabel}_${fmx}`;

  return parserLabel;
}

/** Build a stable source_id for a dataset path. */
function buildSourceId(relPath: string, catalogRow: CatalogRow | null): string {
  const cnMeta = getCnLawMeta(relPath);
  if (cnMeta) {
    // All Civil Code pages share one source_id: they are one law, split across pages.
    const stem = relPath
      .replace(/^rules\/china_laws\//, "")
      .replace(/(?:_p\d+)?\.html$/, "");
    const year = stem.match(/_(\d{4})$/)?.[1] ?? "unknown";
    return cnSourceId(stem.replace(/_\d{4}$/, ""), year);
  }
  if (relPath.startsWith("humanities_aux/selected/")) {
    const base = path.basename(relPath, ".txt");
    return `hum_${base.replace(/[^A-Za-z0-9]+/g, "_").toLowerCase()}`;
  }
  if (catalogRow) {
    const base = path.basename(relPath).replace(/\.[^.]+$/, "");
    return `${catalogRow.rule_id}__${base.replace(/[^A-Za-z0-9]+/g, "_").toLowerCase()}`;
  }
  return path.basename(relPath).replace(/[^A-Za-z0-9]+/g, "_").toLowerCase();
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export interface IngestOptions {
  dataRoot: string;
  outDir: string;
  /** Verify every file's sha256 against the manifest (slower). Default true. */
  verifyHashes?: boolean;
}

export async function runIngest(opts: IngestOptions): Promise<IngestReport> {
  const { dataRoot, outDir } = opts;
  const verifyHashes = opts.verifyHashes ?? true;
  const warnings: string[] = [];

  // ── Load control files ────────────────────────────────────────────────────
  const catalog = parseCatalog(catalogCsvPath(dataRoot));
  const gates: Gates = {
    catalogRetrieval: buildRetrievalPathSet(catalog),
    catalogProvenance: buildProvenancePathSet(catalog),
    manifestations: new Map(),
  };

  const manResult = parseManifestations(sourceManifestationsCsvPath(dataRoot));
  for (const e of manResult.errors) {
    warnings.push(`source_manifestations.csv row ${e.row}: ${e.message}`);
  }
  for (const row of manResult.rows) gates.manifestations.set(row.local_path, row);

  const sourcesResult = parseSources(sourcesCsvPath(dataRoot));
  for (const e of sourcesResult.errors) {
    // The FTC/USC row maps 2 base URLs to 4 local files. That ambiguity is resolved
    // file-by-file in source_manifestations.csv, so it is not an open warning here.
    if (e.message.includes("URL count (2)")) continue;
    warnings.push(`sources.csv row ${e.row}: ${e.message}`);
  }
  const sourceByPath = new Map<string, SourceEntry>();
  for (const e of sourcesResult.entries) sourceByPath.set(e.local_path, e);

  const hashResult = parseHashManifest(fileHashesCsvPath(dataRoot));
  const hashByPath = new Map<string, HashEntry>();
  for (const e of hashResult.entries) hashByPath.set(e.rel_path, e);

  // Humanities texts have no catalog row, so their title, text tier and reuse terms
  // come from source_index.csv. Without it, citations would have no title to show.
  const humIndex = parseHumanitiesIndex(humanitiesIndexCsvPath(dataRoot));
  if (humIndex.size === 0) {
    warnings.push(
      "humanities_aux/source_index.csv not found or empty — humanities titles fall back to parser detection"
    );
  }

  // ── Classify every file ───────────────────────────────────────────────────
  const allFiles = walkDataset(dataRoot);
  const roles = new Map<string, Role>();
  for (const f of allFiles) roles.set(f, classifyPath(f));

  const eligible: string[] = [];
  const skipped: SkippedFile[] = [];

  for (const relPath of allFiles) {
    const role = roles.get(relPath)!;
    const reason = refusalReason(relPath, role, gates);
    if (reason) {
      skipped.push({ rel_path: relPath, role, reason });
    } else {
      eligible.push(relPath);
    }
  }

  // Suppress alternates whose primary manifestation is present and eligible.
  const healthy = new Set(eligible);
  const finalEligible: string[] = [];
  for (const relPath of eligible) {
    const suppression = isSuppressedAlternate(relPath, gates, healthy);
    if (suppression) {
      skipped.push({ rel_path: relPath, role: roles.get(relPath)!, reason: suppression });
    } else {
      finalEligible.push(relPath);
    }
  }

  // ── Parse and collect ─────────────────────────────────────────────────────
  interface Prepared {
    relPath: string;
    layer: "legal" | "humanities";
    meta: FileMetadata;
    doc: ParsedDoc;
    sourceId: string;
    docId: string;
    catalogRow: CatalogRow | null;
    manifestationRow: ManifestationRow | null;
  }
  const prepared: Prepared[] = [];

  for (const relPath of finalEligible) {
    const abs = path.join(dataRoot, relPath);
    const buf = fs.readFileSync(abs);

    const hashEntry = hashByPath.get(relPath) ?? null;
    let computedSha: string | null = null;
    let mismatch = false;
    if (verifyHashes) {
      computedSha = createHash("sha256").update(buf).digest("hex");
      if (hashEntry && hashEntry.sha256.toLowerCase() !== computedSha) mismatch = true;
    }

    const catalogRow = findRowByPath(catalog, relPath);
    const meta = assembleMetadata({
      relPath,
      hashEntry,
      hashEntryMismatch: mismatch,
      sourceEntry: sourceByPath.get(relPath) ?? null,
      catalogRow,
      computedSha256: computedSha,
    });

    if (mismatch) {
      warnings.push(`${relPath}: sha256 mismatch — indexed with integrity=mismatch`);
    }

    // Humanities texts get their identity from source_index.csv: there is no catalog
    // row for them, so without this the source row would carry a NULL title and a
    // citation would have nothing to display. The text tier and reuse terms are
    // recorded alongside, since any quotation has to travel with them.
    const humRow = humIndex.get(relPath);
    if (humRow) applyHumanitiesMetadata(meta, humRow);

    // The head lets the registry's structural fallbacks tell apart formats that
    // share an extension (eCFR DIV5 vs Formex ACT vs EUR-Lex XHTML).
    const head = buf.subarray(0, 4096).toString("utf8");
    const route = resolveParser(relPath, head)!;
    const ctx = {
      rel_path: relPath,
      title: meta.title,
      jurisdiction: meta.jurisdiction,
      rule_id: meta.rule_id,
    };

    let doc: ParsedDoc;
    try {
      doc = await route.parser(buf, ctx);
    } catch (e) {
      skipped.push({
        rel_path: relPath,
        role: roles.get(relPath)!,
        reason: `parser ${route.name} threw: ${(e as Error).message}`,
      });
      continue;
    }

    if (doc.chunks.length === 0) {
      skipped.push({
        rel_path: relPath,
        role: roles.get(relPath)!,
        reason: `parser ${route.name} produced no chunks (${doc.warnings.join("; ") || "no detail"})`,
      });
      continue;
    }

    const layer: "legal" | "humanities" = relPath.startsWith("humanities_aux/")
      ? "humanities"
      : "legal";
    const sourceId = buildSourceId(relPath, catalogRow);
    // source_id identifies the LAW; document_id identifies the FILE. The Civil Code
    // is one source spread over seven pages, so the page suffix must reach the
    // document_id or chunk_ids would collide across pages.
    const docId = documentId(sourceId, manifestationLabelFor(relPath, doc.manifestation_label));

    prepared.push({
      relPath,
      layer,
      meta,
      doc,
      sourceId,
      docId,
      catalogRow,
      manifestationRow: gates.manifestations.get(relPath) ?? null,
    });
  }

  // ── Curated clause layer ──────────────────────────────────────────────────
  // legal_clause_snapshots.md is LEGAL_METADATA: a retrieval aid, not authority.
  // Its clauses attach to the law they quote, flagged curated=1.
  let curatedCount = 0;
  const snapshotsPath = "rules/china_laws/legal_clause_snapshots.md";
  const snapshotsAbs = path.join(dataRoot, snapshotsPath);
  const curatedByLaw = new Map<string, Array<{ locator: string; key: string; text: string }>>();

  if (fs.existsSync(snapshotsAbs)) {
    const { clauses, warnings: cw } = parseCuratedClauses(
      fs.readFileSync(snapshotsAbs, "utf8")
    );
    for (const w of cw) warnings.push(`legal_clause_snapshots.md: ${w}`);
    for (const c of clauses) {
      const list = curatedByLaw.get(c.law_title) ?? [];
      list.push({ locator: c.locator, key: c.provision_key, text: c.text_original });
      curatedByLaw.set(c.law_title, list);
    }
  } else {
    warnings.push("legal_clause_snapshots.md not found — curated layer is empty");
  }

  // ── Build databases ───────────────────────────────────────────────────────
  const schemaSql = loadSchemaSql();
  const indexed: IndexedFile[] = [];

  const byLayer = {
    legal: prepared.filter((p) => p.layer === "legal"),
    humanities: prepared.filter((p) => p.layer === "humanities"),
  };

  const results: Record<"legal" | "humanities", {
    db_path: string; kb_version: string; sources: number; chunks: number;
  }> = {
    legal: { db_path: "", kb_version: "", sources: 0, chunks: 0 },
    humanities: { db_path: "", kb_version: "", sources: 0, chunks: 0 },
  };

  const builtAt = new Date().toISOString();

  for (const layer of ["legal", "humanities"] as const) {
    const items = byLayer[layer];
    const dbPath = path.join(outDir, `${layer}.sqlite`);
    const versionEntries = items.map((p) => ({
      path: p.relPath,
      sha256: p.meta.sha256 ?? "",
      metadata: JSON.stringify({ file: p.meta, manifestation: p.manifestationRow }),
    }));
    if (layer === "legal") {
      // The catalog is also the live query allowlist, so changes must version
      // the index even when the extracted paragraphs happen to be unchanged.
      const catalogJson = JSON.stringify(catalog);
      versionEntries.push({
        path: "__trustlens_metadata__/international_catalog",
        sha256: createHash("sha256").update(catalogJson, "utf8").digest("hex"),
        metadata: "catalog-routing-contract",
      });

      // Curated clauses are generated chunks, not physical paths. Include their
      // exact parsed text in the KB version so a clause edit cannot reuse a stale
      // semantic version while physical file hashes stay constant.
      for (const [lawTitle, clauses] of curatedByLaw) {
        const target = items.find((p) => p.meta.title === lawTitle);
        if (!target) continue;
        const curatedJson = JSON.stringify(clauses);
        versionEntries.push({
          path: `__trustlens_metadata__/curated/${target.sourceId}`,
          sha256: createHash("sha256").update(curatedJson, "utf8").digest("hex"),
          metadata: lawTitle,
        });
      }
    }

    const kbv = kbVersion(
      versionEntries,
      {
        parser: PARSER_VERSION,
        tokenizer: TOKENIZER_VERSION,
        policy: POLICY_VERSION,
        database_schema: DATABASE_SCHEMA_VERSION,
      }
    );

    const writer = new RetrievalDbWriter(dbPath, schemaSql);
    let chunkTotal = 0;
    const seenSources = new Set<string>();
    const seenDocuments = new Set<string>();

    writer.begin();
    for (const p of items) {
      // Several files may share one source_id (Civil Code pages 1..7).
      if (!seenSources.has(p.sourceId)) {
        writer.insertSource(toSourceRow(p.sourceId, p.docId, p.meta, layer, builtAt));
        seenSources.add(p.sourceId);
      }
      writer.insertDocumentMetadata(
        toDocumentMetadataRow(p.docId, p.sourceId, p.relPath, p.meta, p.manifestationRow)
      );
      seenDocuments.add(p.docId);

      const keyCounts = new Map<string, number>();
      p.doc.chunks.forEach((c, i) => {
        const pk = c.provision_key ?? `seq-${i}`;
        const n = keyCounts.get(pk) ?? 0;
        keyCounts.set(pk, n + 1);
        const row: ChunkRow = {
          chunk_id: chunkId(p.docId, pk, n),
          document_id: p.docId,
          source_id: p.sourceId,
          provision_key: c.provision_key,
          locator: c.locator,
          text_original: c.text_original,
          curated: c.curated ?? false,
          is_compiler_commentary: c.is_compiler_commentary ?? false,
          chunk_index: i,
        };
        writer.insertChunk(row, layer);
        chunkTotal++;
      });

      indexed.push({
        rel_path: p.relPath,
        layer,
        source_id: p.sourceId,
        chunks: p.doc.chunks.length,
        integrity: p.meta.integrity,
        warnings: p.doc.warnings,
      });
    }

    // Curated clauses go into the legal index, attached to their law's source.
    if (layer === "legal") {
      for (const [lawTitle, clauses] of curatedByLaw) {
        const target = items.find((p) => p.meta.title === lawTitle);
        if (!target) {
          warnings.push(
            `Curated clauses for "${lawTitle}" have no indexed source — skipped`
          );
          continue;
        }
        const curatedDocId = documentId(target.sourceId, "curated");
        writer.insertDocumentMetadata(toCuratedDocumentMetadataRow(curatedDocId, target.sourceId));
        seenDocuments.add(curatedDocId);
        const keyCounts = new Map<string, number>();
        clauses.forEach((c, i) => {
          const n = keyCounts.get(c.key) ?? 0;
          keyCounts.set(c.key, n + 1);
          writer.insertChunk(
            {
              chunk_id: chunkId(curatedDocId, c.key, n),
              document_id: curatedDocId,
              source_id: target.sourceId,
              provision_key: c.key,
              locator: c.locator,
              text_original: c.text,
              curated: true,
              is_compiler_commentary: false,
              chunk_index: i,
            },
            layer
          );
          chunkTotal++;
          curatedCount++;
        });
      }
    }

    writer.writeMeta({
      kb_version: kbv,
      built_at: builtAt,
      source_count: seenSources.size,
      chunk_count: chunkTotal,
      extra: {
        layer,
        data_root_name: path.basename(dataRoot),
        curated_chunk_count: layer === "legal" ? String(curatedCount) : "0",
        document_count: String(seenDocuments.size),
      },
    });
    writer.commit();
    writer.finalize();
    writer.close();

    results[layer] = {
      db_path: dbPath,
      kb_version: kbv,
      sources: seenSources.size,
      chunks: chunkTotal,
    };
  }

  // ── Exclusion proof ───────────────────────────────────────────────────────
  const indexedSet = new Set(indexed.map((i) => i.rel_path));
  const forbiddenSeen = allFiles.filter((f) => FORBIDDEN_ROLES.has(roles.get(f)!));
  const exclusion_proof = {
    forbidden_tree_files_seen: forbiddenSeen.length,
    forbidden_tree_files_indexed: forbiddenSeen.filter((f) => indexedSet.has(f)).length,
    provenance_paths_indexed: [...gates.catalogProvenance].filter((p) =>
      indexedSet.has(p)
    ).length,
    metadata_paths_indexed: allFiles.filter(
      (f) => f.startsWith("rules/international/metadata/") && indexedSet.has(f)
    ).length,
    excluded_by_manifestation: manResult.rows
      .filter(
        (r) =>
          r.retrieval_role === "provenance" || r.retrieval_role === "excluded_access_page"
      )
      .map((r) => `${r.local_path} (${r.retrieval_role})`),
  };

  return {
    legal: results.legal,
    humanities: results.humanities,
    indexed,
    skipped,
    curated_clauses: curatedCount,
    exclusion_proof,
    warnings,
    data_root_name: path.basename(dataRoot),
  };
}

/**
 * Write current.json atomically to signal a successful build.
 *
 * The pointer is written through a temporary file followed by a rename, so it never
 * appears partially written. Paths are relative to RETRIEVAL_DATA_DIR.
 */
export function writeCurrentPointer(outDir: string, report: IngestReport): void {
  const pointer: CurrentPointer = {
    schema_version: 1,
    built_at: new Date().toISOString(),
    legal: {
      path: path.basename(report.legal.db_path),
      kb_version: report.legal.kb_version,
      sources: report.legal.sources,
      chunks: report.legal.chunks,
    },
    humanities: {
      path: path.basename(report.humanities.db_path),
      kb_version: report.humanities.kb_version,
      sources: report.humanities.sources,
      chunks: report.humanities.chunks,
    },
    parser_version: PARSER_VERSION,
    tokenizer_version: TOKENIZER_VERSION,
    policy_version: POLICY_VERSION,
    database_schema_version: DATABASE_SCHEMA_VERSION,
    data_root_name: report.data_root_name,
  };

  const tmpPath = path.join(outDir, `current.${Date.now()}.tmp.json`);
  const finalPath = path.join(outDir, "current.json");
  fs.writeFileSync(tmpPath, JSON.stringify(pointer, null, 2), "utf8");
  fs.renameSync(tmpPath, finalPath);
}

/**
 * Fill a humanities file's identity from source_index.csv.
 *
 * These texts have no catalog row, so title/url/licence would otherwise be null.
 * binding_class is pinned to "humanities_aux_only": this layer is never a legal
 * basis, and the text tier (evidence_level) plus the per-text limitations are kept as
 * limitations so any quotation carries them.
 */
function applyHumanitiesMetadata(meta: FileMetadata, row: HumanitiesIndexRow): void {
  if (row.title) meta.title = row.title;
  if (row.source_url) meta.official_url ??= row.source_url;
  if (row.license_hint) meta.license_or_reuse_note ??= row.license_hint;

  meta.binding_class = "humanities_aux_only";
  meta.binding_level = row.evidence_level || meta.binding_level;
  meta.jurisdiction ??= null;
  meta.catalog_retrieval_topic ??= row.role || "humanities_aux_only";

  // Drop the generic "no catalog row" complaints; this CSV is the real source.
  meta.limitations = meta.limitations.filter(
    (l) => !l.startsWith("official_url not found") && !l.startsWith("capture_date not found")
  );
  if (row.evidence_level) meta.limitations.push(`Text tier: ${row.evidence_level}`);
  if (row.limitations) meta.limitations.push(row.limitations);
  meta.limitations.push(
    "Humanities auxiliary layer — never a legal basis, interpretation, or conclusion"
  );
}

function toSourceRow(
  sourceId: string,
  docId: string,
  meta: FileMetadata,
  layer: "legal" | "humanities",
  indexedAt: string
): SourceRow {
  return {
    source_id: sourceId,
    document_id: docId,
    rule_id: meta.rule_id,
    jurisdiction: meta.jurisdiction,
    binding_class: meta.binding_class,
    binding_level: meta.binding_level,
    territorial_scope: meta.territorial_scope,
    instrument_type: meta.instrument_type,
    title: meta.title,
    official_url: meta.official_url,
    capture_date: meta.capture_date,
    manifest_hashed_at: meta.manifest_hashed_at,
    effective_date: meta.effective_date,
    in_force_from_iso: meta.in_force_from_iso,
    version_date: meta.version_date,
    manifestation: meta.manifestation,
    // Legacy source-level field: catalog topical description, never carrier eligibility.
    retrieval_role: meta.catalog_retrieval_topic,
    source_class: meta.layer || null,
    layer,
    rel_path: meta.rel_path,
    sha256: meta.sha256,
    integrity: meta.integrity,
    indexed_at: indexedAt,
  };
}

function toDocumentMetadataRow(
  docId: string,
  sourceId: string,
  relPath: string,
  meta: FileMetadata,
  manifestationRow: ManifestationRow | null
): DocumentMetadataRow {
  return {
    document_id: docId,
    source_id: sourceId,
    rel_path: relPath,
    official_url: manifestationRow?.public_official_url ?? meta.official_url,
    capture_date: manifestationRow?.capture_date || meta.capture_date,
    manifest_hashed_at: meta.manifest_hashed_at,
    sha256: meta.sha256,
    integrity: meta.integrity,
    manifestation: manifestationRow?.retrieval_role === "alternate"
      ? "alternate"
      : meta.manifestation,
    // A missing manifest row is not an exclusion: the file already passed the
    // allowlist, policy, catalog, and parser gates, so it is retrieval eligible.
    retrieval_role: manifestationRow?.retrieval_role ?? "retrieval",
    manifest_source_id: manifestationRow?.source_id ?? null,
    manifest_relation: manifestationRow?.relation ?? null,
    manifest_authority_status: manifestationRow?.authority_status ?? null,
    artifact_url: manifestationRow?.artifact_url ?? null,
  };
}

/** Curated excerpts are synthetic retrieval aids, not independent legal carriers. */
function toCuratedDocumentMetadataRow(
  docId: string,
  sourceId: string
): DocumentMetadataRow {
  return {
    document_id: docId,
    source_id: sourceId,
    rel_path: null,
    official_url: null,
    capture_date: null,
    manifest_hashed_at: null,
    sha256: null,
    integrity: "unverified",
    manifestation: "curated_excerpt",
    retrieval_role: "curated_support",
    manifest_source_id: null,
    manifest_relation: null,
    manifest_authority_status: null,
    artifact_url: null,
  };
}
