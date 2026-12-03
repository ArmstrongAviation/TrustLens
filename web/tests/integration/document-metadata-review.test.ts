// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import type { DocumentManifestation, DocumentRetrievalRole, EvidenceItem } from "@contracts/evidence";
import type { ModelClaimOutput } from "@contracts/modelOutput";
import { tokenize } from "@contracts/tokenize";
import { callProvider, type ProviderConfig, type ProviderRequest, type ProviderResponse } from "@/providers/adapter";
import type { RetrievalDbs } from "@/retrieval/dbLoader";
import { retrieve } from "@/retrieval/orchestrator";
import { reviewClaim } from "@/review/orchestrator";

const state = vi.hoisted(() => ({ dbs: undefined as RetrievalDbs | undefined }));
vi.mock("@/retrieval/dbLoader", () => ({
  getRetrievalDbs: () => {
    if (!state.dbs) throw new Error("The in-memory retrieval fixture is not open");
    return state.dbs;
  },
}));
vi.mock("@/config/paths", async (original) => ({
  ...await original<typeof import("@/config/paths")>(),
  resolveDataRoot: () => path.resolve("tests/fixtures/dataset"),
}));
// Only the external provider operation is replaced; retrieval, SQL hydration,
// citation guards and explanation assembly all remain production code.
vi.mock("@/providers/adapter", async (original) => ({
  ...await original<typeof import("@/providers/adapter")>(),
  callProvider: vi.fn(),
}));

const schema = readFileSync(path.resolve("src/contracts/db-schema.sql"), "utf8");
const config: ProviderConfig = {
  name: "gpt", apiKey: null, modelName: "memory-test-model", apiBaseUrl: "https://provider.invalid/v1",
  capabilities: { structured_output: true, tool_calls: true },
};
const officialText = "Disclosure duties apply to commercial notices. Conditions and exceptions remain part of the official text.";
const supportedAnswer: ModelClaimOutput = {
  status: "supported", risk_level: "low", requires_enterprise_facts: false,
  summary: "A conditional wording review, not a compliance guarantee.",
  legal_layer: { status: "evidence_found", notes: "A selected legal provision.", missing_evidence: [], limitations: [] },
  enterprise_layer: { status: "unavailable", notes: "Enterprise facts are unavailable.", missing_evidence: [], limitations: [] },
  humanities_layer: { status: "no_evidence", notes: "Not used for the legal verdict.", missing_evidence: [], limitations: [] },
  missing_evidence: [], human_review_actions: [],
  citations: [{ chunk_id: "fixture-act__xml::art-1", quote: "Disclosure duties apply to commercial notices.", role: "supporting" }],
  applicable_rules: [{ rule_identifier: "fixture-act", status: "applicable" }],
  explanation: {
    assessment: "The wording identifies a disclosure duty, subject to the stated conditions.",
    legal_basis: [{ chunk_id: "fixture-act__xml::art-1", explanation: "The selected provision addresses disclosure in commercial notices." }],
    correction: "State the applicable conditions without promising overall compliance.",
    suggested_revision: "Disclosure duties apply subject to the stated conditions and exceptions.",
  },
};

async function withMemoryIndex(run: (db: DatabaseSync) => Promise<void>): Promise<void> {
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const legal = new sqlite.DatabaseSync(":memory:");
  let humanities: DatabaseSync | undefined;
  try {
    humanities = new sqlite.DatabaseSync(":memory:");
    legal.exec(schema);
    humanities.exec(schema);
    const layer = (db: DatabaseSync, name: "legal" | "humanities") => ({
      db, kb_version: `memory-${name}`, layer: name,
      get sources() { return Number(db.prepare("SELECT COUNT(*) AS n FROM sources").get()!.n); },
      get chunks() { return Number(db.prepare("SELECT COUNT(*) AS n FROM chunks").get()!.n); },
    });
    state.dbs = {
      legal: layer(legal, "legal"), humanities: layer(humanities, "humanities"),
      built_at: "2026-10-01T00:00:00.000Z", data_root_name: "dataset-fixture",
    };
    await run(legal);
  } finally {
    state.dbs = undefined;
    humanities?.close();
    legal.close();
  }
}

function insertSource(db: DatabaseSync, sourceId = "fixture-act"): void {
  // Every legacy carrier fact intentionally disagrees with the document facts.
  // A fallback to sources must not silently look like correct hydration.
  db.prepare(`INSERT INTO sources (
    source_id, document_id, rule_id, jurisdiction, binding_class, binding_level,
    territorial_scope, instrument_type, title, official_url, capture_date,
    manifest_hashed_at, effective_date, in_force_from_iso, version_date,
    manifestation, retrieval_role, source_class, layer, rel_path, sha256, integrity, indexed_at
  ) VALUES (?, ?, 'eu_fixture_act', 'EU', 'directive', 'EU directive; national implementation required',
    'EU', 'directive', 'Fixture EU Directive', 'https://source-only.invalid/not-a-carrier',
    '1999-01-01', '1999-01-02', '2005-05-12', '2005-05-12', '2025-06-01 manifestation',
    'alternate', 'provenance', 'legal_rule', 'legal', 'rules/international/source-only.html',
    'SOURCE-HASH-DO-NOT-SEND', 'mismatch', '2026-10-01T00:00:00.000Z')`).run(
    sourceId, `${sourceId}__legacy-carrier`
  );
}

interface DocumentFixture {
  id: string;
  sourceId?: string;
  relPath: string | null;
  officialUrl: string | null;
  captureDate: string | null;
  manifestHashedAt: string | null;
  integrity: EvidenceItem["integrity"];
  role: DocumentRetrievalRole;
  manifestation: DocumentManifestation;
}
function insertDocument(db: DatabaseSync, doc: DocumentFixture): void {
  db.prepare(`INSERT INTO document_metadata (
    document_id, source_id, rel_path, official_url, capture_date, manifest_hashed_at,
    sha256, integrity, manifestation, retrieval_role, manifest_source_id,
    manifest_relation, manifest_authority_status, artifact_url
  ) VALUES (?, ?, ?, ?, ?, ?, 'DOCUMENT-HASH-DO-NOT-SEND', ?, ?, ?,
    'MANIFEST-SOURCE-DO-NOT-SEND', 'MANIFEST-RELATION-DO-NOT-SEND',
    'MANIFEST-AUTHORITY-DO-NOT-SEND', 'https://artifact-only.invalid/private-carrier')`).run(
    doc.id, doc.sourceId ?? "fixture-act", doc.relPath, doc.officialUrl,
    doc.captureDate, doc.manifestHashedAt, doc.integrity, doc.manifestation, doc.role
  );
}

function insertChunk(db: DatabaseSync, chunk: {
  id: string; documentId: string; sourceId?: string; text?: string; curated?: 0 | 1;
}): void {
  const text = chunk.text ?? officialText;
  const tokenizedText = tokenize(text, "index").join(" ");
  const inserted = db.prepare(`INSERT INTO chunks (
    chunk_id, document_id, source_id, provision_key, locator, text_original,
    tokenized_text, curated, is_compiler_commentary, chunk_sha256, chunk_index
  ) VALUES (?, ?, ?, 'art-1', 'Article 1', ?, ?, ?, 0, 'CHUNK-HASH-DO-NOT-SEND', 0)`).run(
    chunk.id, chunk.documentId, chunk.sourceId ?? "fixture-act", text, tokenizedText, chunk.curated ?? 0
  );
  db.prepare("INSERT INTO chunks_fts (rowid, tokenized_text) VALUES (?, ?)").run(
    inserted.lastInsertRowid, tokenizedText
  );
}

function insertCanonical(db: DatabaseSync): void {
  insertDocument(db, {
    id: "fixture-act__xml", relPath: "rules/international/fixture_eu.xml",
    officialUrl: "https://official.example.eu/act/xml", captureDate: "2026-09-21",
    manifestHashedAt: "2026-09-22", integrity: "verified", role: "retrieval", manifestation: "canonical",
  });
  insertChunk(db, { id: "fixture-act__xml::art-1", documentId: "fixture-act__xml", curated: 0 });
}

function answerCiting(chunkId: string, quote = "Disclosure duties apply to commercial notices."): ModelClaimOutput {
  return {
    ...supportedAnswer,
    citations: [{ chunk_id: chunkId, quote, role: "supporting" }],
    explanation: { ...supportedAnswer.explanation!, legal_basis: [{
      chunk_id: chunkId, explanation: "The selected provision addresses disclosure in commercial notices.",
    }] },
  };
}

async function runReview(answer = supportedAnswer) {
  const requests: ProviderRequest[] = [];
  const toolArgs = JSON.stringify({ query: "disclosure", jurisdiction: "EU", max_results: 12 });
  const toolResponse: ProviderResponse = {
    id: "memory-tool-response", model: "memory-test-model",
    response_output: [{ type: "function_call", id: "memory-function", call_id: "memory-call",
      name: "search_local_legal_knowledge_base", arguments: toolArgs }],
    choices: [{ message: { role: "assistant", content: null, tool_calls: [{
      id: "memory-call", type: "function", function: {
        name: "search_local_legal_knowledge_base", arguments: toolArgs,
      },
    }] }, finish_reason: "tool_calls" }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
  const finalContent = JSON.stringify(answer);
  const finalResponse: ProviderResponse = {
    id: "memory-final-response", model: "memory-test-model",
    response_output: [{ type: "message", content: [{ type: "output_text", text: finalContent }] }],
    choices: [{ message: { role: "assistant", content: finalContent }, finish_reason: "stop" }],
    usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
  };
  vi.mocked(callProvider).mockImplementation(async (_config, request) => {
    // Snapshot the real outbound boundary before the loop mutates its messages.
    requests.push(structuredClone(request));
    if (requests.length === 1) return toolResponse;
    if (requests.length === 2) return finalResponse;
    throw new Error("Unexpected provider round; network is never allowed in this fixture");
  });
  const result = await reviewClaim({
    claim: "Disclosure duties apply to commercial notices.", jurisdiction: "EU",
    provider: "gpt", responseLanguage: "en", include_humanities_context: false,
  }, config);
  const toolContent = requests[1]?.messages.find(message => message.role === "tool")?.content;
  if (!toolContent) throw new Error("The production review loop did not submit its retrieval result");
  return { result, requests, toolContent, payload: JSON.parse(toolContent) as Array<Record<string, unknown>> };
}

describe("document metadata through real SQLite retrieval and claim review", () => {
  // Regression: retaining SQLite's numeric curated=0 in readLegalCitation breaks
  // the strict equality with the boolean emitted by real BM25 retrieval.
  it("accepts SQLite curated=0 legal text as a grounded model explanation", async () => {
    await withMemoryIndex(async db => {
      insertSource(db);
      insertCanonical(db);
      const { result } = await runReview();

      expect(result.verdict).toBe("supported");
      expect(result.review_explanation.origin).toBe("model");
      expect(result.review_explanation.sections?.evidence).toEqual([{
        number: 1, kind: "legal", chunk_id: "fixture-act__xml::art-1",
        title: "Fixture EU Directive — Article 1",
        explanation: "The selected provision addresses disclosure in commercial notices.",
        quote: "Disclosure duties apply to commercial notices. Conditions and exceptions remain part of the official text.",
      }]);
      expect(result.review_explanation.suggested_revision).toBe(
        "Disclosure duties apply subject to the stated conditions and exceptions."
      );
      expect(result.legal_layer.evidence).toMatchObject([{
        chunk_id: "fixture-act__xml::art-1", document_id: "fixture-act__xml", curated: false,
        integrity: "verified", retrieval_role: "retrieval", manifestation: "canonical",
      }]);
      expect(result.citation_roles.supporting_chunk_ids).toEqual(["fixture-act__xml::art-1"]);
      expect(result.applicable_rules).toEqual(["fixture-act"]);
      expect(result.trace.rounds).toBe(2);
      expect(result.trace.citation_validation.valid).toBe(1);
      expect(result.humanities_layer).toMatchObject({ status: "no_evidence", evidence: [],
        excerpt_selection: { status: "not_requested", excerpts: [] } });
    });
  });

  // Regression: treating an editor's curated excerpt as primary legal authority.
  it("sends SQLite curated=1 only as a labelled hint and rejects it as a final citation", async () => {
    await withMemoryIndex(async db => {
      insertSource(db);
      insertDocument(db, {
        id: "fixture-act__curated", relPath: null, officialUrl: "https://official.example.eu/act",
        captureDate: null, manifestHashedAt: null, integrity: "verified",
        role: "curated_support", manifestation: "curated_excerpt",
      });
      insertChunk(db, { id: "fixture-act__curated::art-1", documentId: "fixture-act__curated", curated: 1 });
      const { result, payload } = await runReview(answerCiting("fixture-act__curated::art-1"));

      expect(payload).toHaveLength(1);
      expect(payload[0]).toMatchObject({ chunk_id: "fixture-act__curated::art-1", curated: true,
        retrieval_role: "curated_support", manifestation: "curated_excerpt" });
      expect(result.verdict).toBe("insufficient_evidence");
      expect(result.legal_layer).toMatchObject({ status: "no_evidence", evidence: [] });
      expect(result.review_explanation).toMatchObject({ origin: "guard", suggested_revision: null,
        sections: { evidence: [] } });
      expect(result.review_explanation.text).not.toContain("The wording identifies a disclosure duty");
      expect(result.citation_roles.supporting_chunk_ids).toEqual([]);
      expect(result.applicable_rules).toEqual([]);
      expect(result.trace.filtered_counts.citation_ineligible_dropped).toBe(1);
      expect(result.trace.citation_validation).toMatchObject({ total_cited: 1, valid: 0 });
    });
  });

  // Regression: carrier facts borrowed from a sibling document or legacy source,
  // or internal document/manifest fields serialized across the provider boundary.
  it("keeps sibling carrier facts distinct in the provider allowlist without leaking internal fields", async () => {
    await withMemoryIndex(async db => {
      insertSource(db);
      insertCanonical(db);
      insertDocument(db, {
        id: "fixture-act__pdf", relPath: "rules/international/fixture_eu.pdf",
        officialUrl: "https://official.example.eu/act/pdf", captureDate: "2026-09-23",
        manifestHashedAt: "2026-09-24", integrity: "unverified", role: "alternate", manifestation: "alternate",
      });
      insertChunk(db, { id: "fixture-act__pdf::art-1", documentId: "fixture-act__pdf" });
      const retrieval = await retrieve({ query: "disclosure", layer: "legal",
        scope_filter: { jurisdictions: ["EU"] }, limit: 12 });

      expect(retrieval.evidence).toHaveLength(2);
      expect(retrieval.evidence.find(item => item.document_id === "fixture-act__xml")).toMatchObject({
        official_url: "https://official.example.eu/act/xml", capture_date: "2026-09-21",
        manifest_hashed_at: "2026-09-22", integrity: "verified", curated: false,
      });
      expect(retrieval.evidence.find(item => item.document_id === "fixture-act__pdf")).toMatchObject({
        official_url: "https://official.example.eu/act/pdf", capture_date: "2026-09-23",
        manifest_hashed_at: "2026-09-24", integrity: "unverified", curated: false,
      });
      const { result, payload, requests } = await runReview();
      expect(payload).toHaveLength(2);
      for (const item of payload) {
        expect(item).not.toHaveProperty("document_id");
        expect(item).not.toHaveProperty("rel_path");
        expect(item).not.toHaveProperty("sha256");
        expect(item).not.toHaveProperty("manifest_source_id");
        expect(item).not.toHaveProperty("manifest_relation");
        expect(item).not.toHaveProperty("manifest_authority_status");
        expect(item).not.toHaveProperty("artifact_url");
      }
      expect(payload.find(item => item.chunk_id === "fixture-act__xml::art-1")).toEqual({
        chunk_id: "fixture-act__xml::art-1", source_id: "fixture-act", provision_key: "art-1", locator: "Article 1",
        title: "Fixture EU Directive", text: "Disclosure duties apply to commercial notices. Conditions and exceptions remain part of the official text.",
        official_url: "https://official.example.eu/act/xml", jurisdiction: "EU", binding_class: "directive",
        binding_level: "EU directive; national implementation required", territorial_scope: "EU",
        capture_date: "2026-09-21", version_date: "2025-06-01 manifestation", effective_date: "2005-05-12",
        in_force_from_iso: "2005-05-12", integrity: "verified", retrieval_role: "retrieval",
        manifestation: "canonical", curated: false,
      });
      expect(payload.find(item => item.chunk_id === "fixture-act__pdf::art-1")).toEqual({
        chunk_id: "fixture-act__pdf::art-1", source_id: "fixture-act", provision_key: "art-1", locator: "Article 1",
        title: "Fixture EU Directive", text: "Disclosure duties apply to commercial notices. Conditions and exceptions remain part of the official text.",
        official_url: "https://official.example.eu/act/pdf", jurisdiction: "EU", binding_class: "directive",
        binding_level: "EU directive; national implementation required", territorial_scope: "EU",
        capture_date: "2026-09-23", version_date: "2025-06-01 manifestation", effective_date: "2005-05-12",
        in_force_from_iso: "2005-05-12", integrity: "unverified", retrieval_role: "alternate",
        manifestation: "alternate", curated: false,
      });
      const outbound = JSON.stringify(requests);
      for (const privateValue of ["rules/international/fixture_eu.xml", "rules/international/fixture_eu.pdf",
        "SOURCE-HASH-DO-NOT-SEND", "DOCUMENT-HASH-DO-NOT-SEND", "CHUNK-HASH-DO-NOT-SEND",
        "MANIFEST-SOURCE-DO-NOT-SEND", "MANIFEST-RELATION-DO-NOT-SEND", "MANIFEST-AUTHORITY-DO-NOT-SEND",
        "https://artifact-only.invalid/private-carrier", "https://source-only.invalid/not-a-carrier"]) {
        expect(outbound).not.toContain(privateValue);
      }
      expect(result.review_explanation.origin).toBe("model");
      expect(result.legal_layer.evidence.map(item => item.document_id)).toEqual(["fixture-act__xml"]);
    });
  });

  // Regression: using a source's document ID/role during the final SQLite reread.
  it("hydrates a verified alternate citation by its own document identity", async () => {
    await withMemoryIndex(async db => {
      insertSource(db);
      insertDocument(db, {
        id: "fixture-act__pdf", relPath: "rules/international/fixture_eu.pdf",
        officialUrl: "https://official.example.eu/act/pdf", captureDate: "2026-09-23",
        manifestHashedAt: "2026-09-24", integrity: "verified", role: "alternate", manifestation: "alternate",
      });
      insertChunk(db, { id: "fixture-act__pdf::art-1", documentId: "fixture-act__pdf", curated: 0 });
      const { result } = await runReview(answerCiting("fixture-act__pdf::art-1"));

      expect(result.verdict).toBe("supported");
      expect(result.review_explanation.origin).toBe("model");
      expect(result.review_explanation.sections?.evidence).toMatchObject([{
        chunk_id: "fixture-act__pdf::art-1", title: "Fixture EU Directive — Article 1",
      }]);
      expect(result.legal_layer.evidence).toMatchObject([{
        source_id: "fixture-act", document_id: "fixture-act__pdf", integrity: "verified", curated: false,
        official_url: "https://official.example.eu/act/pdf", capture_date: "2026-09-23",
        manifest_hashed_at: "2026-09-24", retrieval_role: "alternate", manifestation: "alternate",
      }]);
    });
  });

  // Regression: joining by document_id alone lets another source's carrier facts
  // make a mismatched chunk appear retrieval-eligible.
  it("rejects a chunk whose document metadata belongs to a different source", async () => {
    await withMemoryIndex(async db => {
      insertSource(db);
      insertSource(db, "different-act");
      insertCanonical(db);
      insertDocument(db, {
        id: "different-act__xml", sourceId: "different-act", relPath: "rules/international/fixture_eu.xml",
        officialUrl: "https://official.example.eu/different-act", captureDate: "2026-09-25",
        manifestHashedAt: "2026-09-26", integrity: "verified", role: "retrieval", manifestation: "canonical",
      });
      insertChunk(db, { id: "mismatched::art-1", documentId: "different-act__xml", sourceId: "fixture-act" });
      const retrieval = await retrieve({ query: "disclosure", layer: "legal", limit: 12 });
      expect(retrieval.evidence.map(item => item.chunk_id)).toEqual(["fixture-act__xml::art-1"]);

      const { result, payload } = await runReview(answerCiting("mismatched::art-1"));
      expect(payload.map(item => item.chunk_id)).toEqual(["fixture-act__xml::art-1"]);
      expect(result.verdict).toBe("insufficient_evidence");
      expect(result.legal_layer.evidence).toEqual([]);
      expect(result.review_explanation.origin).toBe("guard");
      expect(result.trace.citation_validation).toMatchObject({ valid: 0, dropped_not_returned: 1 });
    });
  });

  // Regression: omitting either the document-role SQL gate or the catalog
  // provenance-path defense admits non-authoritative carriers to the tool loop.
  it.each([
    { name: "provenance role", role: "provenance" as const, relPath: "rules/international/fixture_eu.xml" },
    { name: "excluded access-page role", role: "excluded_access_page" as const, relPath: "rules/international/fixture_eu.xml" },
    { name: "catalog provenance path", role: "retrieval" as const, relPath: "rules/international/fixture_eu_prov.html" },
  ])("never sends or cites a document with $name", async carrier => {
    await withMemoryIndex(async db => {
      insertSource(db);
      insertCanonical(db);
      insertDocument(db, {
        id: "fixture-act__provenance", relPath: carrier.relPath,
        officialUrl: "https://official.example.eu/provenance-only", captureDate: "2026-09-25",
        manifestHashedAt: "2026-09-26", integrity: "verified", role: carrier.role, manifestation: "canonical",
      });
      insertChunk(db, { id: "fixture-act__provenance::art-1", documentId: "fixture-act__provenance" });
      const retrieval = await retrieve({ query: "disclosure", layer: "legal", limit: 12 });
      expect(retrieval.evidence.map(item => item.chunk_id)).toEqual(["fixture-act__xml::art-1"]);

      const { result, payload, toolContent } = await runReview(answerCiting("fixture-act__provenance::art-1"));
      expect(payload.map(item => item.chunk_id)).toEqual(["fixture-act__xml::art-1"]);
      expect(toolContent).not.toContain("https://official.example.eu/provenance-only");
      expect(result.verdict).toBe("insufficient_evidence");
      expect(result.legal_layer.evidence).toEqual([]);
      expect(result.review_explanation.origin).toBe("guard");
      expect(result.trace.citation_validation).toMatchObject({ valid: 0, dropped_not_returned: 1 });
    });
  });
});
