-- TrustLens retrieval database schema
-- legal.sqlite: legal rules index
-- humanities.sqlite: humanities auxiliary index
-- Both files are created by npm run data:ingest and stored in RETRIEVAL_DATA_DIR.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ─── Metadata ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS kb_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Rows populated at ingest: kb_version, tokenizer_version, parser_version,
--                           policy_version, built_at, source_count, chunk_count

-- ─── Sources (one row per law/source identity) ────────────────────────────────
--
-- `document_id`, `rel_path`, `manifestation`, and `retrieval_role` remain for
-- backward compatibility with pre-1.1.0 indexes. New code must read carrier
-- facts from document_metadata because one source can have many documents.

CREATE TABLE IF NOT EXISTS sources (
  source_id          TEXT PRIMARY KEY,
  document_id        TEXT NOT NULL,
  rule_id            TEXT,           -- catalog rule_id for international rules
  jurisdiction       TEXT,           -- CN | US | EU | null
  binding_class      TEXT,           -- see BindingClass in roles.ts
  binding_level      TEXT,           -- verbatim from catalog or HTML
  territorial_scope  TEXT,
  instrument_type    TEXT,
  title              TEXT,
  official_url       TEXT,
  capture_date       TEXT,           -- ISO date from sources.csv
  manifest_hashed_at TEXT,           -- ISO date from file_hashes.csv captured_at
  effective_date     TEXT,           -- verbatim string (may be non-ISO)
  in_force_from_iso  TEXT,           -- ISO date derived from effective_date, or NULL
  version_date       TEXT,           -- verbatim string
  manifestation      TEXT,           -- "canonical" | "alternate"
  retrieval_role     TEXT,
  source_class       TEXT,
  layer              TEXT NOT NULL,  -- "legal" | "humanities"
  rel_path           TEXT NOT NULL,
  sha256             TEXT,
  integrity          TEXT NOT NULL DEFAULT 'unverified', -- verified | unverified | mismatch
  indexed_at         TEXT NOT NULL
);

-- ─── Document carrier metadata (one row per physical or derived document) ────

CREATE TABLE IF NOT EXISTS document_metadata (
  document_id               TEXT PRIMARY KEY,
  source_id                 TEXT NOT NULL,
  rel_path                  TEXT,           -- dataset-relative; never provider payload
  official_url              TEXT,
  capture_date              TEXT,
  manifest_hashed_at        TEXT,
  sha256                    TEXT,
  integrity                 TEXT NOT NULL,  -- verified | unverified | mismatch
  manifestation             TEXT NOT NULL,  -- canonical | alternate | curated_excerpt
  retrieval_role            TEXT NOT NULL,  -- retrieval | alternate | provenance | excluded_access_page | curated_support
  manifest_source_id        TEXT,
  manifest_relation         TEXT,
  manifest_authority_status TEXT,
  artifact_url              TEXT,
  FOREIGN KEY (source_id) REFERENCES sources(source_id)
);

-- ─── Chunks ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS chunks (
  chunk_id       TEXT PRIMARY KEY,
  document_id    TEXT NOT NULL,
  source_id      TEXT NOT NULL,
  provision_key  TEXT,              -- art-9, sec-465.3, rct-42, etc.
  locator        TEXT,              -- human-readable locator
  text_original  TEXT NOT NULL,     -- server's authoritative text (displayed to users)
  tokenized_text TEXT NOT NULL,     -- pre-tokenized text for FTS5 rebuild
  curated        INTEGER NOT NULL DEFAULT 0,    -- 1 if from legal_clause_snapshots.md
  is_compiler_commentary INTEGER NOT NULL DEFAULT 0,  -- for C21/C23 humanities
  chunk_sha256   TEXT,
  chunk_index    INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (source_id) REFERENCES sources(source_id)
);

-- FTS5 table over pre-tokenized text (tokenize.ts produces the tokens).
-- We store space-joined tokens in the FTS column, not raw text_original.
-- External-content design: chunks_fts refers to chunks via content_rowid and reads the
-- stored tokenized_text column when FTS5 rebuild is requested. Ingestion still writes
-- the FTS row explicitly so the indexed representation is always produced by the
-- shared tokenizer.
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  tokenized_text,
  content    = chunks,
  content_rowid = rowid,
  tokenize   = 'unicode61 remove_diacritics 0'
);

-- ─── Indexes ─────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_chunks_source ON chunks(source_id);
CREATE INDEX IF NOT EXISTS idx_chunks_doc    ON chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_chunks_pkey   ON chunks(provision_key);
CREATE INDEX IF NOT EXISTS idx_sources_layer ON sources(layer);
CREATE INDEX IF NOT EXISTS idx_sources_jur   ON sources(jurisdiction);
CREATE INDEX IF NOT EXISTS idx_sources_bc    ON sources(binding_class);
CREATE INDEX IF NOT EXISTS idx_sources_path  ON sources(rel_path);
CREATE INDEX IF NOT EXISTS idx_document_metadata_source ON document_metadata(source_id);
CREATE INDEX IF NOT EXISTS idx_document_metadata_role   ON document_metadata(retrieval_role);
CREATE INDEX IF NOT EXISTS idx_document_metadata_path   ON document_metadata(rel_path);
