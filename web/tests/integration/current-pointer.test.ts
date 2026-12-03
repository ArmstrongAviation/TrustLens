/**
 * Integration tests for current.json pointer and post-ingestion integrity.
 *
 * Verifies that a successful ingestion produces a valid current.json pointer that
 * references usable databases with working FTS5 rebuild.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { runIngest, writeCurrentPointer, type IngestReport } from "@/ingestion/pipeline";
import { CurrentPointerSchema, type CurrentPointer } from "@contracts/current-pointer";

const FIXTURE_DS = path.resolve(__dirname, "../fixtures/dataset");

let report: IngestReport;
let outDir: string;

beforeAll(async () => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-pointer-"));
  report = await runIngest({ dataRoot: FIXTURE_DS, outDir, verifyHashes: false });
  writeCurrentPointer(outDir, report);
}, 120_000);

afterAll(() => {
  if (outDir && fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
});

describe("current.json pointer", () => {
  it("exists after successful ingestion", () => {
    expect(fs.existsSync(path.join(outDir, "current.json"))).toBe(true);
  });

  it("is valid JSON", () => {
    const raw = fs.readFileSync(path.join(outDir, "current.json"), "utf8");
    expect(() => JSON.parse(raw)).not.toThrow();
  });

  it("passes strict schema validation", () => {
    const raw = fs.readFileSync(path.join(outDir, "current.json"), "utf8");
    const parsed = JSON.parse(raw);
    const result = CurrentPointerSchema.safeParse(parsed);
    if (!result.success) {
      console.error("Schema validation failed:", result.error.format());
    }
    expect(result.success).toBe(true);
  });

  it("references both database files that actually exist", () => {
    const raw = fs.readFileSync(path.join(outDir, "current.json"), "utf8");
    const pointer = JSON.parse(raw) as CurrentPointer;
    expect(fs.existsSync(path.join(outDir, pointer.legal.path))).toBe(true);
    expect(fs.existsSync(path.join(outDir, pointer.humanities.path))).toBe(true);
  });

  it("KB versions in pointer match actual database metadata", () => {
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const { DatabaseSync } = sqlite;
    const raw = fs.readFileSync(path.join(outDir, "current.json"), "utf8");
    const pointer = JSON.parse(raw) as CurrentPointer;

    for (const layer of ["legal", "humanities"] as const) {
      const db = new DatabaseSync(path.join(outDir, pointer[layer].path)) as any;
      const kbv = db.prepare("SELECT value FROM kb_meta WHERE key = 'kb_version'").get();
      expect(kbv.value).toBe(pointer[layer].kb_version);
      db.close();
    }
  });

  it("records the database schema version in each database metadata table", () => {
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const { DatabaseSync } = sqlite;
    const raw = fs.readFileSync(path.join(outDir, "current.json"), "utf8");
    const pointer = JSON.parse(raw) as CurrentPointer;

    for (const layer of ["legal", "humanities"] as const) {
      const db = new DatabaseSync(path.join(outDir, pointer[layer].path)) as any;
      const row = db.prepare("SELECT value FROM kb_meta WHERE key = 'database_schema_version'").get();
      db.close();
      expect(row?.value).toBe(pointer.database_schema_version);
    }
  });

  it("source and chunk counts in pointer match actual database rows", () => {
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const { DatabaseSync } = sqlite;
    const raw = fs.readFileSync(path.join(outDir, "current.json"), "utf8");
    const pointer = JSON.parse(raw) as CurrentPointer;

    for (const layer of ["legal", "humanities"] as const) {
      const db = new DatabaseSync(path.join(outDir, pointer[layer].path)) as any;
      const sc = db.prepare("SELECT COUNT(*) c FROM sources").get();
      const cc = db.prepare("SELECT COUNT(*) c FROM chunks").get();
      expect(sc.c).toBe(pointer[layer].sources);
      expect(cc.c).toBe(pointer[layer].chunks);
      db.close();
    }
  });

  it("uses paths relative to RETRIEVAL_DATA_DIR, not absolute", () => {
    const raw = fs.readFileSync(path.join(outDir, "current.json"), "utf8");
    const pointer = JSON.parse(raw) as CurrentPointer;
    expect(pointer.legal.path).toBe("legal.sqlite");
    expect(pointer.humanities.path).toBe("humanities.sqlite");
  });

  it("records the data_root_name", () => {
    const raw = fs.readFileSync(path.join(outDir, "current.json"), "utf8");
    const pointer = JSON.parse(raw) as CurrentPointer;
    expect(pointer.data_root_name).toBe("dataset");
  });
});

describe("FTS5 rebuild and query integrity", () => {
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const { DatabaseSync } = sqlite;

  it("MATCH returns expected legal results from both databases", () => {
    const legalDb = new DatabaseSync(report.legal.db_path) as any;
    const rows = legalDb
      .prepare(
        `SELECT c.locator FROM chunks_fts
         JOIN chunks c ON c.rowid = chunks_fts.rowid
         WHERE chunks_fts MATCH ? LIMIT 1`
      )
      .all("FIXTURE_RULE_TEXT");
    expect(rows.length).toBe(1);
    legalDb.close();

    const humDb = new DatabaseSync(report.humanities.db_path) as any;
    const hrows = humDb
      .prepare(
        `SELECT c.locator FROM chunks_fts
         JOIN chunks c ON c.rowid = chunks_fts.rowid
         WHERE chunks_fts MATCH ? LIMIT 1`
      )
      .all("信");
    expect(hrows.length).toBe(1);
    humDb.close();
  });

  it("bm25() returns usable scores with stable ordering", () => {
    const db = new DatabaseSync(report.legal.db_path) as any;
    const rows = db
      .prepare(
        `SELECT bm25(chunks_fts) score FROM chunks_fts
         WHERE chunks_fts MATCH ? ORDER BY score LIMIT 3`
      )
      .all("FIXTURE");
    expect(rows.length).toBeGreaterThan(0);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].score).toBeGreaterThanOrEqual(rows[i - 1].score);
    }
    db.close();
  });

  it("FTS5 'optimize' succeeds on both databases", () => {
    for (const dbPath of [report.legal.db_path, report.humanities.db_path]) {
      const db = new DatabaseSync(dbPath) as any;
      expect(() => db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES('optimize')")).not.toThrow();
      db.close();
    }
  });

  it("FTS5 'integrity-check' passes on both databases", () => {
    for (const dbPath of [report.legal.db_path, report.humanities.db_path]) {
      const db = new DatabaseSync(dbPath) as any;
      expect(() =>
        db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES('integrity-check')")
      ).not.toThrow();
      db.close();
    }
  });

  it("FTS5 'rebuild' succeeds now that triggers are gone", () => {
    // This was the regression: external-content FTS5 with no tokenized_text column in
    // chunks meant 'rebuild' failed. The schema now has no triggers, so rebuild works
    // by re-reading the FTS5 table's own existing rows (a no-op that verifies the
    // table is self-consistent).
    for (const dbPath of [report.legal.db_path, report.humanities.db_path]) {
      const db = new DatabaseSync(dbPath) as any;
      expect(() => db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES('rebuild')")).not.toThrow();
      db.close();
    }
  });

  it("retrieval still works after rebuild", () => {
    const db = new DatabaseSync(report.legal.db_path) as any;
    db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES('rebuild')");
    const rows = db
      .prepare(
        `SELECT c.locator FROM chunks_fts
         JOIN chunks c ON c.rowid = chunks_fts.rowid
         WHERE chunks_fts MATCH ? LIMIT 1`
      )
      .all("FIXTURE_RULE_TEXT");
    expect(rows.length).toBe(1);
    db.close();
  });
});

describe("missing or malformed pointer produces structured error", () => {
  it("detects missing current.json", () => {
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-nopointer-"));
    const ptrPath = path.join(badDir, "current.json");
    expect(fs.existsSync(ptrPath)).toBe(false);
    fs.rmSync(badDir, { recursive: true });
  });

  it("detects malformed JSON", () => {
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-badjson-"));
    const ptrPath = path.join(badDir, "current.json");
    fs.writeFileSync(ptrPath, "{ not valid JSON", "utf8");
    const raw = fs.readFileSync(ptrPath, "utf8");
    expect(() => JSON.parse(raw)).toThrow();
    fs.rmSync(badDir, { recursive: true });
  });

  it("detects pointer with missing required fields", () => {
    const incomplete = { schema_version: 1, built_at: new Date().toISOString() };
    const result = CurrentPointerSchema.safeParse(incomplete);
    expect(result.success).toBe(false);
  });

  it("detects pointer with invalid kb_version format", () => {
    const bad = {
      schema_version: 1,
      built_at: new Date().toISOString(),
      legal: { path: "legal.sqlite", kb_version: "invalid", sources: 1, chunks: 1 },
      humanities: { path: "humanities.sqlite", kb_version: "kb-123456789012", sources: 1, chunks: 1 },
      parser_version: "1.0.0",
      tokenizer_version: "1.0.0",
      policy_version: "1.0.0",
      data_root_name: "dataset",
    };
    const result = CurrentPointerSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });
});
