/**
 * Direct retrieval tests — verify that BM25 retrieval works with test fixtures.
 *
 * Note: These tests use retrieveBM25 directly against the fixture DB, bypassing
 * the orchestrator which requires current.json. Integration tests will verify
 * the full orchestration flow.
 */

import { describe, it, expect } from "vitest";
import { retrieveBM25 } from "@/retrieval/bm25";
import { normalizeQuery, buildFtsMatch } from "@/retrieval/queryNormalizer";
import path from "path";

const TEST_DB_PATH = path.resolve(__dirname, "../../fixtures/.data/retrieval/kb_test.db");

describe("BM25 retrieval with fixture database", () => {
  it("returns results for 'good faith principle'", () => {
    const normalized = normalizeQuery("good faith principle", "legal");
    const ftsQuery = buildFtsMatch(normalized);

    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const { DatabaseSync } = sqlite;
    const db = new DatabaseSync(TEST_DB_PATH);

    const result = retrieveBM25(db, ftsQuery, {}, 5, "legal");

    db.close();

    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.hits[0]).toHaveProperty("chunk_id");
    expect(result.hits[0]).toHaveProperty("source_id");
    expect(result.hits[0]).toHaveProperty("text_original");
    expect(result.hits[0]).toHaveProperty("bm25_score");
  });

  it("returns results for Chinese query '诚实信用原则'", () => {
    const normalized = normalizeQuery("诚实信用原则", "legal");
    const ftsQuery = buildFtsMatch(normalized);

    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const { DatabaseSync } = sqlite;
    const db = new DatabaseSync(TEST_DB_PATH);

    const result = retrieveBM25(db, ftsQuery, {}, 5, "legal");

    db.close();

    expect(result.hits.length).toBeGreaterThan(0);
  });

  it("returns empty for non-existent content", () => {
    const normalized = normalizeQuery("xyzabc_nonexistent_query_12345", "legal");
    const ftsQuery = buildFtsMatch(normalized);

    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const { DatabaseSync } = sqlite;
    const db = new DatabaseSync(TEST_DB_PATH);

    const result = retrieveBM25(db, ftsQuery, {}, 5, "legal");

    db.close();

    expect(result.hits.length).toBe(0);
  });

  it("respects limit parameter", () => {
    const normalized = normalizeQuery("good faith principle", "legal");
    const ftsQuery = buildFtsMatch(normalized);

    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const { DatabaseSync } = sqlite;
    const db = new DatabaseSync(TEST_DB_PATH);

    const result = retrieveBM25(db, ftsQuery, {}, 2, "legal");

    db.close();

    expect(result.hits.length).toBeLessThanOrEqual(2);
  });
});
