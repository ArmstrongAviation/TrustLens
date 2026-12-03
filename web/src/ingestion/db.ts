/**
 * SQLite retrieval database writer.
 *
 * Builds legal.sqlite and humanities.sqlite from the schema in
 * contracts/db-schema.sql. Uses node:sqlite via process.getBuiltinModule so the
 * module graph stays clean under Next's bundler.
 *
 * The FTS5 column holds PRE-TOKENIZED text (tokenize.ts "index" mode), not raw text.
 * The row is written explicitly after inserting chunks so the shared tokenizer is
 * authoritative; the stored chunks.tokenized_text column also makes FTS5 rebuild safe.
 */

import "server-only";
import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import { TOKENIZER_VERSION, tokenize } from "@contracts/tokenize";
import type { DocumentManifestation, DocumentRetrievalRole } from "@contracts/evidence";
import { PARSER_VERSION } from "./parsers";
import { DATABASE_SCHEMA_VERSION, POLICY_VERSION } from "./versions";

type SqliteModule = typeof import("node:sqlite");

function loadSqlite(): SqliteModule {
  const mod = process.getBuiltinModule?.("node:sqlite") as SqliteModule | undefined;
  if (!mod) {
    throw new Error(
      "node:sqlite is unavailable. Node 24+ is required (see engines in package.json)."
    );
  }
  return mod;
}

// ─── Row shapes ───────────────────────────────────────────────────────────────

export interface SourceRow {
  source_id: string;
  document_id: string;
  rule_id: string | null;
  jurisdiction: string | null;
  binding_class: string | null;
  binding_level: string | null;
  territorial_scope: string | null;
  instrument_type: string | null;
  title: string | null;
  official_url: string | null;
  capture_date: string | null;
  manifest_hashed_at: string | null;
  effective_date: string | null;
  in_force_from_iso: string | null;
  version_date: string | null;
  manifestation: string;
  retrieval_role: string | null;
  source_class: string | null;
  layer: "legal" | "humanities";
  rel_path: string;
  sha256: string | null;
  integrity: string;
  indexed_at: string;
}

export interface ChunkRow {
  chunk_id: string;
  document_id: string;
  source_id: string;
  provision_key: string | null;
  locator: string | null;
  text_original: string;
  curated: boolean;
  is_compiler_commentary: boolean;
  chunk_index: number;
}

/** File/carrier facts keyed by document_id, independent from law-level sources. */
export interface DocumentMetadataRow {
  document_id: string;
  source_id: string;
  rel_path: string | null;
  official_url: string | null;
  capture_date: string | null;
  manifest_hashed_at: string | null;
  sha256: string | null;
  integrity: "verified" | "unverified" | "mismatch";
  manifestation: DocumentManifestation;
  retrieval_role: DocumentRetrievalRole;
  manifest_source_id: string | null;
  manifest_relation: string | null;
  manifest_authority_status: string | null;
  artifact_url: string | null;
}

export interface KbMeta {
  kb_version: string;
  built_at: string;
  source_count: number;
  chunk_count: number;
  /** Extra provenance rows written verbatim into kb_meta. */
  extra?: Record<string, string>;
}

// ─── Writer ───────────────────────────────────────────────────────────────────

export class RetrievalDbWriter {
  readonly dbPath: string;
  // node:sqlite has no published types in this Node line; the surface we use is tiny.
  private db: {
    exec(sql: string): void;
    prepare(sql: string): { run(...args: unknown[]): unknown };
    close(): void;
  };

  constructor(dbPath: string, schemaSql: string) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    // A fresh build every time: never mix two knowledge-base versions in one file.
    for (const suffix of ["", "-wal", "-shm"]) {
      const f = dbPath + suffix;
      if (fs.existsSync(f)) fs.rmSync(f);
    }

    const { DatabaseSync } = loadSqlite();
    this.db = new DatabaseSync(dbPath) as unknown as typeof this.db;
    this.db.exec(schemaSql);
  }

  begin(): void {
    this.db.exec("BEGIN");
  }

  commit(): void {
    this.db.exec("COMMIT");
  }

  insertSource(row: SourceRow): void {
    const stmt = this.db.prepare(`
      INSERT INTO sources (
        source_id, document_id, rule_id, jurisdiction, binding_class, binding_level,
        territorial_scope, instrument_type, title, official_url, capture_date,
        manifest_hashed_at, effective_date, in_force_from_iso, version_date,
        manifestation, retrieval_role, source_class, layer, rel_path, sha256,
        integrity, indexed_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    stmt.run(
      row.source_id, row.document_id, row.rule_id, row.jurisdiction,
      row.binding_class, row.binding_level, row.territorial_scope,
      row.instrument_type, row.title, row.official_url, row.capture_date,
      row.manifest_hashed_at, row.effective_date, row.in_force_from_iso,
      row.version_date, row.manifestation, row.retrieval_role, row.source_class,
      row.layer, row.rel_path, row.sha256, row.integrity, row.indexed_at
    );
  }

  insertDocumentMetadata(row: DocumentMetadataRow): void {
    const stmt = this.db.prepare(`
      INSERT INTO document_metadata (
        document_id, source_id, rel_path, official_url, capture_date,
        manifest_hashed_at, sha256, integrity, manifestation, retrieval_role,
        manifest_source_id, manifest_relation, manifest_authority_status, artifact_url
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    stmt.run(
      row.document_id, row.source_id, row.rel_path, row.official_url,
      row.capture_date, row.manifest_hashed_at, row.sha256, row.integrity,
      row.manifestation, row.retrieval_role, row.manifest_source_id,
      row.manifest_relation, row.manifest_authority_status, row.artifact_url
    );
  }

  /** Insert a chunk and its tokenized FTS row. Returns the chunk's sha256. */
  insertChunk(row: ChunkRow, layer: "legal" | "humanities"): string {
    const chunkSha = createHash("sha256").update(row.text_original, "utf8").digest("hex");

    const mode = layer === "humanities" ? "humanities" : "index";
    const tokens = tokenize(row.text_original, mode).join(" ");

    const stmt = this.db.prepare(`
      INSERT INTO chunks (
        chunk_id, document_id, source_id, provision_key, locator, text_original,
        tokenized_text, curated, is_compiler_commentary, chunk_sha256, chunk_index
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    `);
    stmt.run(
      row.chunk_id, row.document_id, row.source_id, row.provision_key, row.locator,
      row.text_original, tokens, row.curated ? 1 : 0, row.is_compiler_commentary ? 1 : 0,
      chunkSha, row.chunk_index
    );

    this.db
      .prepare(
        `INSERT INTO chunks_fts (rowid, tokenized_text)
         VALUES ((SELECT rowid FROM chunks WHERE chunk_id = ?), ?)`
      )
      .run(row.chunk_id, tokens);

    return chunkSha;
  }

  writeMeta(meta: KbMeta): void {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO kb_meta (key, value) VALUES (?, ?)`
    );
    const rows: Record<string, string> = {
      kb_version: meta.kb_version,
      tokenizer_version: TOKENIZER_VERSION,
      parser_version: PARSER_VERSION,
      policy_version: POLICY_VERSION,
      database_schema_version: DATABASE_SCHEMA_VERSION,
      built_at: meta.built_at,
      source_count: String(meta.source_count),
      chunk_count: String(meta.chunk_count),
      ...(meta.extra ?? {}),
    };
    for (const [k, v] of Object.entries(rows)) stmt.run(k, v);
  }

  /** Rebuild FTS internals and compact the file. */
  finalize(): void {
    this.db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES('optimize')");
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    this.db.exec("VACUUM");
  }

  close(): void {
    this.db.close();
  }
}

/** Read the frozen schema from contracts/db-schema.sql. */
export function loadSchemaSql(): string {
  const p = path.join(process.cwd(), "src/contracts/db-schema.sql");
  return fs.readFileSync(p, "utf8");
}
