/**
 * Load active retrieval databases through the validated current.json pointer.
 *
 * This is the only module that reads current.json. All retrieval calls go through
 * getRetrievalDbs(), which validates the pointer and returns live database connections.
 */

import "server-only";
import fs from "fs";
import path from "path";
import { CurrentPointerSchema, type CurrentPointer } from "@contracts/current-pointer";
import { resolveRetrievalDataDir } from "@/config/paths";

/** Live database connection with metadata. */
export interface RetrievalDb {
  db: any; // DatabaseSync
  kb_version: string;
  sources: number;
  chunks: number;
  layer: "legal" | "humanities";
}

export interface RetrievalDbs {
  legal: RetrievalDb;
  humanities: RetrievalDb;
  built_at: string;
  data_root_name: string;
}

let cachedDbs: RetrievalDbs | null = null;

/**
 * Load and validate current.json, then open both databases.
 *
 * Throws if:
 * - current.json missing or malformed
 * - pointer fails schema validation
 * - referenced database files don't exist
 * - database metadata doesn't match pointer
 *
 * Connections are cached for the lifetime of the process. Call closeDbs() in tests.
 */
export function getRetrievalDbs(): RetrievalDbs {
  if (cachedDbs) return cachedDbs;

  const dataDir = resolveRetrievalDataDir();
  const ptrPath = path.join(dataDir, "current.json");

  if (!fs.existsSync(ptrPath)) {
    throw new Error(
      `current.json not found at ${ptrPath}. Run 'npm run data:ingest' to build databases.`
    );
  }

  const raw = fs.readFileSync(ptrPath, "utf8");
  let pointer: CurrentPointer;
  try {
    pointer = JSON.parse(raw);
  } catch (e) {
    throw new Error(`current.json is not valid JSON: ${e}`);
  }

  const validated = CurrentPointerSchema.safeParse(pointer);
  if (!validated.success) {
    throw new Error(
      `current.json schema validation failed: ${JSON.stringify(validated.error.format())}`
    );
  }
  pointer = validated.data;

  // Load both databases and verify their metadata matches the pointer
  const legal = loadLayer(dataDir, pointer.legal, "legal", pointer.database_schema_version);
  try {
    const humanities = loadLayer(dataDir, pointer.humanities, "humanities", pointer.database_schema_version);
    cachedDbs = {
      legal,
      humanities,
      built_at: pointer.built_at,
      data_root_name: pointer.data_root_name,
    };
  } catch (error) {
    // Failed staged validation must not leave the successfully opened first
    // layer locked. No partial connection set is cached.
    legal.db.close();
    throw error;
  }

  return cachedDbs;
}

function loadLayer(
  dataDir: string,
  ptr: CurrentPointer["legal"],
  layer: "legal" | "humanities",
  expectedDatabaseSchemaVersion: string
): RetrievalDb {
  const dbPath = path.join(dataDir, ptr.path);
  if (!fs.existsSync(dbPath)) {
    throw new Error(`${layer} database not found: ${dbPath}`);
  }

  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const { DatabaseSync } = sqlite;
  const db = new DatabaseSync(dbPath, { readOnly: true }) as any;

  try {

  // Verify kb_version matches
  const kbvRow = db.prepare("SELECT value FROM kb_meta WHERE key = 'kb_version'").get();
  if (!kbvRow || kbvRow.value !== ptr.kb_version) {
    throw new Error(
      `${layer} kb_version mismatch: pointer says ${ptr.kb_version}, db says ${kbvRow?.value || "missing"}`
    );
  }

  // Pre-1.1.0 indexes did not persist this metadata key. Continue to read the
  // active 1.0.0 index, but require exact proof for every newer schema.
  const schemaRow = db.prepare(
    "SELECT value FROM kb_meta WHERE key = 'database_schema_version'"
  ).get() as { value: string } | undefined;
  if (schemaRow && schemaRow.value !== expectedDatabaseSchemaVersion) {
    throw new Error(
      `${layer} database schema mismatch: pointer says ${expectedDatabaseSchemaVersion}, db says ${schemaRow.value}`
    );
  }
  if (!schemaRow && expectedDatabaseSchemaVersion !== "1.0.0") {
    throw new Error(`${layer} database does not record schema version ${expectedDatabaseSchemaVersion}`);
  }
  if (expectedDatabaseSchemaVersion !== "1.0.0") {
    const metadataTable = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'document_metadata'"
    ).get();
    if (!metadataTable) {
      throw new Error(`${layer} database is missing document_metadata for schema ${expectedDatabaseSchemaVersion}`);
    }
    const columns = new Set<string>(db.prepare("PRAGMA table_info(document_metadata)").all()
      .map((row: any) => String(row.name)));
    for (const required of ["document_id", "source_id", "rel_path", "integrity", "manifestation", "retrieval_role"]) {
      if (!columns.has(required)) {
        throw new Error(`${layer} document_metadata is missing required column ${required}`);
      }
    }
    const missingDocument = db.prepare(`
      SELECT c.document_id, c.source_id
      FROM chunks c
      LEFT JOIN document_metadata dm
        ON dm.document_id = c.document_id AND dm.source_id = c.source_id
      WHERE dm.document_id IS NULL
      LIMIT 1
    `).get();
    if (missingDocument) {
      throw new Error(
        `${layer} document_metadata coverage missing for ${missingDocument.source_id}/${missingDocument.document_id}`
      );
    }
  }

  // Active production indexes must never contain the retired local enterprise
  // tree, even if a stale or manually replaced pointer bypassed data:validate.
  const sourceColumns = new Set<string>(db.prepare("PRAGMA table_info(sources)").all()
    .map((row: any) => String(row.name)));
  const sourceChecks = ["lower(COALESCE(source_id, '')) LIKE '%enterprise%'" ];
  if (sourceColumns.has("rel_path")) sourceChecks.push("lower(COALESCE(rel_path, '')) LIKE '%enterprise_evidence%'");
  const enterpriseSource = db.prepare(`
    SELECT source_id${sourceColumns.has("rel_path") ? ", rel_path" : ""} FROM sources
    WHERE ${sourceChecks.join(" OR ")}
    LIMIT 1
  `).get();
  if (enterpriseSource) {
    throw new Error(`${layer} database contains excluded enterprise source ${enterpriseSource.source_id}`);
  }
  const chunkColumns = new Set<string>(db.prepare("PRAGMA table_info(chunks)").all()
    .map((row: any) => String(row.name)));
  const chunkChecks = ["lower(COALESCE(c.source_id, '')) LIKE '%enterprise%'" ];
  if (sourceColumns.has("rel_path")) chunkChecks.push("lower(COALESCE(s.rel_path, '')) LIKE '%enterprise_evidence%'");
  if (chunkColumns.has("text_original")) chunkChecks.push("lower(COALESCE(c.text_original, '')) LIKE '%enterprise_canary%'");
  if (chunkColumns.has("chunk_id")) chunkChecks.push("lower(COALESCE(c.chunk_id, '')) LIKE '%enterprise%'");
  const enterpriseChunk = db.prepare(`
    SELECT ${chunkColumns.has("chunk_id") ? "c.chunk_id" : "c.source_id AS chunk_id"}
    FROM chunks c JOIN sources s ON s.source_id = c.source_id
    WHERE ${chunkChecks.join(" OR ")}
    LIMIT 1
  `).get();
  if (enterpriseChunk) {
    throw new Error(`${layer} database contains excluded enterprise chunk ${enterpriseChunk.chunk_id}`);
  }
  const metadataTable = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'document_metadata'"
  ).get();
  if (metadataTable) {
    const enterpriseMetadata = db.prepare(`
      SELECT document_id, rel_path FROM document_metadata
      WHERE lower(COALESCE(rel_path, '')) LIKE '%enterprise_evidence%'
      LIMIT 1
    `).get();
    if (enterpriseMetadata) {
      throw new Error(`${layer} database contains excluded enterprise metadata ${enterpriseMetadata.document_id}`);
    }
  }

  // Verify row counts match
  const srcCount = db.prepare("SELECT COUNT(*) c FROM sources").get().c;
  const chunkCount = db.prepare("SELECT COUNT(*) c FROM chunks").get().c;
  if (srcCount !== ptr.sources || chunkCount !== ptr.chunks) {
    throw new Error(
      `${layer} row count mismatch: pointer says ${ptr.sources} sources/${ptr.chunks} chunks, ` +
        `db has ${srcCount}/${chunkCount}`
    );
  }

    return { db, kb_version: ptr.kb_version, sources: srcCount, chunks: chunkCount, layer };
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * Close cached database connections. Call this in test teardown.
 * Not needed in production (connections live for the process lifetime).
 */
export function closeDbs(): void {
  if (cachedDbs) {
    cachedDbs.legal.db.close();
    cachedDbs.humanities.db.close();
    cachedDbs = null;
  }
}

/**
 * Get the active knowledge base version from the legal database.
 * Returns the kb_version from kb_meta table, or null if not available.
 */
export function getKbVersion(): string | null {
  try {
    const dbs = getRetrievalDbs();
    const row = dbs.legal.db
      .prepare("SELECT value FROM kb_meta WHERE key = ?")
      .get("kb_version") as { value: string } | undefined;
    return row?.value || null;
  } catch {
    return null;
  }
}
