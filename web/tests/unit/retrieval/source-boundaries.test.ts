import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { tokenize } from "@contracts/tokenize";
import { retrieve } from "@/retrieval/orchestrator";

const state = vi.hoisted(() => ({ db: undefined as DatabaseSync | undefined }));
vi.mock("@/retrieval/dbLoader", () => ({
  getRetrievalDbs: () => ({
    legal: { db: state.db, kb_version: "test-legal" },
    humanities: { db: state.db, kb_version: "test-humanities" },
    built_at: "2026-01-01",
  }),
}));
vi.mock("@/config/paths", async (original) => ({
  ...await original<object>(),
  resolveDataRoot: () => path.resolve("tests/fixtures/dataset"),
}));

beforeEach(() => {
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  state.db = new sqlite.DatabaseSync(":memory:");
  state.db.exec(
    "CREATE TABLE sources (source_id TEXT PRIMARY KEY, rel_path TEXT, title TEXT, " +
    "jurisdiction TEXT, binding_class TEXT, integrity TEXT, retrieval_role TEXT);" +
    "CREATE TABLE chunks (chunk_id TEXT, source_id TEXT, document_id TEXT, locator TEXT, " +
    "text_original TEXT, provision_key TEXT, curated INTEGER, is_compiler_commentary INTEGER);" +
    "CREATE VIRTUAL TABLE chunks_fts USING fts5(tokenized_text);"
  );
});
afterEach(() => { state.db?.close(); state.db = undefined; });

function insertSource(id: string, relPath: string, jurisdiction = "US") {
  const text = "Advertising 商品宣传不得使用最高级、最佳。本产品是最好的产品。";
  state.db!.prepare("INSERT INTO sources VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id, relPath, "Advertising rule", jurisdiction, "binding_law", "verified", "canonical"
  );
  const inserted = state.db!.prepare("INSERT INTO chunks VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id + "::art-1", id, id, "Article 1", text, "art-1", 0, 0
  );
  state.db!.prepare("INSERT INTO chunks_fts (rowid, tokenized_text) VALUES (?, ?)").run(
    inserted.lastInsertRowid, tokenize(text, "index").join(" ")
  );
}

function insertDocumentMetadata(
  documentId: string,
  sourceId: string,
  relPath: string,
  retrievalRole: string,
  manifestation = "canonical"
) {
  state.db!.prepare(`
    INSERT INTO document_metadata (
      document_id, source_id, rel_path, official_url, capture_date,
      manifest_hashed_at, sha256, integrity, manifestation, retrieval_role
    ) VALUES (?, ?, ?, NULL, NULL, NULL, NULL, 'verified', ?, ?)
  `).run(documentId, sourceId, relPath, manifestation, retrievalRole);
}

describe("query-time catalog source boundary", () => {
  it.each(["advertising", "本产品是最好的产品"])(
    "rejects unlisted international sources for %s while retaining an allowed source",
    async query => {
      insertSource("unlisted", "rules/international/not-in-catalog.html");
      insertSource("allowed", "rules/international/fixture_rule.xml");
      const result = await retrieve({ query, layer: "legal",
        scope_filter: { jurisdictions: ["US"] }, limit: 10 });

      expect(result.evidence.map(item => item.source_id)).toEqual(["allowed"]);
      expect(result.trace.denied_sources).toContainEqual({
        rel_path: "rules/international/not-in-catalog.html",
        reason: "not in catalog retrieval paths",
      });
    }
  );

  it("does not apply the international catalog to an allowed Chinese law", async () => {
    insertSource("chinese-law", "rules/china_laws/advertising_law_2021.html", "CN");
    const result = await retrieve({ query: "本产品是最好的产品", layer: "legal",
      scope_filter: { jurisdictions: ["CN"] }, limit: 10 });
    expect(result.evidence.map(item => item.source_id)).toEqual(["chinese-law"]);
  });

  it("continues to read a legacy source-only index without inventing carrier roles", async () => {
    insertSource("legacy-law", "rules/china_laws/advertising_law_2021.html", "CN");
    const result = await retrieve({ query: "本产品是最好的产品", layer: "legal",
      scope_filter: { jurisdictions: ["CN"] }, limit: 10 });

    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject({
      source_id: "legacy-law",
      retrieval_role: null,
      manifestation: null,
    });
  });

  it("uses document-level roles to reject an ineligible carrier before packing evidence", async () => {
    state.db!.exec(
      "CREATE TABLE document_metadata (document_id TEXT PRIMARY KEY, source_id TEXT, rel_path TEXT, " +
      "official_url TEXT, capture_date TEXT, manifest_hashed_at TEXT, sha256 TEXT, integrity TEXT, " +
      "manifestation TEXT, retrieval_role TEXT);"
    );
    insertSource("allowed", "rules/international/fixture_rule.xml");
    insertSource("provenance", "rules/international/fixture_rule.xml");
    insertDocumentMetadata("allowed", "allowed", "rules/international/fixture_rule.xml", "retrieval");
    insertDocumentMetadata("provenance", "provenance", "rules/international/fixture_rule.xml", "provenance");

    const result = await retrieve({ query: "advertising", layer: "legal",
      scope_filter: { jurisdictions: ["US"] }, limit: 10 });

    expect(result.evidence).toMatchObject([{
      source_id: "allowed",
      document_id: "allowed",
      retrieval_role: "retrieval",
      manifestation: "canonical",
    }]);
    expect(result.evidence.map(item => item.source_id)).not.toContain("provenance");
  });
});
