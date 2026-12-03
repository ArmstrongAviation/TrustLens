import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDbs, getRetrievalDbs } from "@/retrieval/dbLoader";

const state = vi.hoisted(() => ({ root: "" }));
vi.mock("@/config/paths", () => ({ resolveRetrievalDataDir: () => state.root }));

beforeEach(() => {
  state.root = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-loader-metadata-"));
});
afterEach(() => {
  closeDbs();
  // The exact directory comes from mkdtemp; never target an active retrieval directory.
  fs.rmSync(state.root, { recursive: true, force: true });
});

function fixture(version = "1.1.0", broken?: "missing_table" | "missing_row" | "wrong_source") {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  for (const layer of ["legal", "humanities"] as const) {
    const db = new DatabaseSync(path.join(state.root, `${layer}.sqlite`));
    try {
      db.exec(`
        CREATE TABLE kb_meta (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE sources (source_id TEXT PRIMARY KEY);
        CREATE TABLE chunks (document_id TEXT, source_id TEXT);
        CREATE TABLE document_metadata (document_id TEXT PRIMARY KEY, source_id TEXT,
          rel_path TEXT, official_url TEXT, capture_date TEXT, manifest_hashed_at TEXT,
          integrity TEXT, manifestation TEXT, retrieval_role TEXT);
        INSERT INTO sources VALUES ('law');
        INSERT INTO chunks VALUES ('law__html', 'law');
        INSERT INTO document_metadata VALUES ('law__html', 'law', 'rules/china_laws/law.html',
          NULL, NULL, NULL, 'verified', 'canonical', 'retrieval');
        INSERT INTO kb_meta VALUES ('kb_version', 'kb-123456789012');
      `);
      if (version !== "1.0.0") db.prepare("INSERT INTO kb_meta VALUES (?, ?)")
        .run("database_schema_version", version);
      if (version === "1.0.0" || (layer === "humanities" && broken === "missing_table")) {
        db.exec("DROP TABLE document_metadata");
      }
      if (layer === "humanities" && broken === "missing_row") db.exec("DELETE FROM document_metadata");
      if (layer === "humanities" && broken === "wrong_source") {
        db.exec("UPDATE document_metadata SET source_id = 'another-law'");
      }
    } finally { db.close(); }
  }
  fs.writeFileSync(path.join(state.root, "current.json"), JSON.stringify({
    schema_version: 1, built_at: "2026-10-07T00:00:00.000Z",
    legal: { path: "legal.sqlite", kb_version: "kb-123456789012", sources: 1, chunks: 1 },
    humanities: { path: "humanities.sqlite", kb_version: "kb-123456789012", sources: 1, chunks: 1 },
    parser_version: "1.0.0", tokenizer_version: "1.0.0", policy_version: "1.1.0",
    database_schema_version: version, data_root_name: "fixture",
  }));
}

describe("new and legacy metadata index loading", () => {
  it("opens active retrieval connections read-only", () => {
    fixture();
    const loaded = getRetrievalDbs();
    expect(() => loaded.legal.db.exec("INSERT INTO kb_meta VALUES ('unexpected', 'mutation')"))
      .toThrow(/readonly|read-only/i);
  });

  it("keeps a 1.0.0 source-only index readable", () => {
    fixture("1.0.0");
    expect(getRetrievalDbs().legal.chunks).toBe(1);
  });

  it.each(["source", "chunk", "metadata"] as const)(
    "refuses an active index containing excluded enterprise %s metadata", kind => {
      fixture();
      const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
      const db = new DatabaseSync(path.join(state.root, "legal.sqlite"));
      try {
        if (kind === "source") {
          db.exec("ALTER TABLE sources ADD COLUMN rel_path TEXT");
          db.prepare("UPDATE sources SET rel_path=?").run("enterprise_evidence/sec/report.json");
        } else if (kind === "chunk") {
          db.exec("ALTER TABLE chunks ADD COLUMN text_original TEXT");
          db.prepare("UPDATE chunks SET text_original=?").run("ENTERPRISE_CANARY_PRIVATE");
        } else {
          db.prepare("UPDATE document_metadata SET rel_path=?").run("enterprise_evidence/company/original.html");
        }
      } finally { db.close(); }
      expect(() => getRetrievalDbs()).toThrow(/excluded enterprise/);
      expect(() => fs.unlinkSync(path.join(state.root, "legal.sqlite"))).not.toThrow();
    },
  );

  it.each(["missing_table", "missing_row", "wrong_source"] as const)(
    "refuses a new index with %s instead of falling back to legacy metadata", broken => {
      fixture("1.1.0", broken);
      expect(() => getRetrievalDbs()).toThrow(/document_metadata/);
      // No cached handle exists on failure. Both already-opened layers must be
      // closed by the loader so an invalid staged build remains recoverable.
      expect(() => fs.unlinkSync(path.join(state.root, "legal.sqlite"))).not.toThrow();
      expect(() => fs.unlinkSync(path.join(state.root, "humanities.sqlite"))).not.toThrow();
    }
  );
});
