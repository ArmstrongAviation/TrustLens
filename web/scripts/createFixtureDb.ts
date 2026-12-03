#!/usr/bin/env tsx
/**
 * Create a minimal fixture database for retrieval tests.
 * Inserts a few test chunks with pre-tokenized content.
 */

import fs from "fs";
import path from "path";

const DB_PATH = path.resolve(__dirname, "../tests/fixtures/.data/retrieval/kb_test.db");

// Ensure directory exists
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

// Remove existing DB
if (fs.existsSync(DB_PATH)) {
  fs.unlinkSync(DB_PATH);
}

const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
const { DatabaseSync } = sqlite;
const db = new DatabaseSync(DB_PATH);

// Schema
db.exec(`
  CREATE TABLE sources (
    source_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT,
    capture_date TEXT,
    path_role TEXT NOT NULL,
    rule_id TEXT,
    jurisdiction TEXT,
    binding_class TEXT,
    official_url TEXT,
    retrieval_role TEXT NOT NULL,
    rel_path TEXT NOT NULL
  );

  CREATE TABLE chunks (
    chunk_id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    locator TEXT NOT NULL,
    text_original TEXT NOT NULL,
    tokens TEXT NOT NULL,
    provision_key TEXT,
    chunk_index INTEGER NOT NULL,
    curated INTEGER NOT NULL DEFAULT 0,
    is_compiler_commentary INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (source_id) REFERENCES sources(source_id)
  );

  CREATE VIRTUAL TABLE chunks_fts USING fts5(
    chunk_id UNINDEXED,
    tokens,
    content='chunks',
    content_rowid='rowid'
  );

  CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
    INSERT INTO chunks_fts(rowid, chunk_id, tokens)
    VALUES (new.rowid, new.chunk_id, new.tokens);
  END;

  CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
    DELETE FROM chunks_fts WHERE rowid = old.rowid;
  END;

  CREATE TRIGGER chunks_au AFTER UPDATE ON chunks BEGIN
    DELETE FROM chunks_fts WHERE rowid = old.rowid;
    INSERT INTO chunks_fts(rowid, chunk_id, tokens)
    VALUES (new.rowid, new.chunk_id, new.tokens);
  END;
`);

// Insert fixture source
const insertSource = db.prepare(`
  INSERT INTO sources (source_id, title, url, capture_date, path_role, rule_id, jurisdiction, binding_class, official_url, retrieval_role, rel_path)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

insertSource.run(
  "test_source_civil_code",
  "Test Civil Code Extract",
  "https://example.com/civil-code",
  "2026-01-01",
  "LEGAL_RULE",
  "civil_code_art_7",
  "CN",
  "statute",
  "https://example.com/civil-code",
  "retrieval",
  "test/civil_code.html"
);

// Insert fixture chunks with pre-tokenized content
const insertChunk = db.prepare(`
  INSERT INTO chunks (chunk_id, source_id, document_id, locator, text_original, tokens, provision_key, chunk_index, curated, is_compiler_commentary)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

// Chunk 1: English legal text
const text1 = "The good faith principle requires parties to act honestly and fairly in contractual relations.";
const tokens1 = "The good faith principle requires parties to act honestly and fairly in contractual relations";
insertChunk.run(
  "chunk_civil_001",
  "test_source_civil_code",
  "civil_code_art_7",
  "Article 7",
  text1,
  tokens1,
  "art_7",
  0,
  0,
  0
);

// Chunk 2: Chinese legal text (with CJK bigrams for index mode)
const text2 = "诚实信用原则是民法的基本原则，要求民事主体从事民事活动应当遵循诚实信用原则。";
const tokens2 = "诚实 实信 信用 用原 原则 则是 是民 民法 法的 的基 基本 本原 原则 则， ，要 要求 求民 民事 事主 主体 体从 从事 事民 民事 事活 活动 动应 应当 当遵 遵循 循诚 诚实 实信 信用 用原 原则 则。";
insertChunk.run(
  "chunk_civil_002",
  "test_source_civil_code",
  "civil_code_art_7",
  "第七条",
  text2,
  tokens2,
  "art_7",
  1,
  0,
  0
);

// Chunk 3: Mixed content
const text3 = "Contract formation requires offer and acceptance. The parties must reach consensus ad idem.";
const tokens3 = "Contract formation requires offer and acceptance The parties must reach consensus ad idem";
insertChunk.run(
  "chunk_civil_003",
  "test_source_civil_code",
  "civil_code_art_12",
  "Article 12",
  text3,
  tokens3,
  "art_12",
  2,
  0,
  0
);

db.close();

console.log(`✓ Fixture database created at ${DB_PATH}`);
console.log("  3 chunks inserted");
