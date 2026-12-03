#!/usr/bin/env tsx
/** Offline evaluation through the production local retrieval pipeline. */

import fs from "node:fs";
import path from "node:path";
import type { EvidenceItem } from "../src/contracts/evidence.js";
import { CurrentPointerSchema, type CurrentPointer } from "../src/contracts/current-pointer.js";
import { getRetrievalDbs, closeDbs } from "../src/retrieval/dbLoader.js";
import { resolveRetrievalDataDir } from "../src/config/paths.js";
import { runRetrievalQuery } from "./eval-retrieval-runner.js";

const PROJECT_ROOT = process.cwd();
const GOLD_SET_PATH = path.join(PROJECT_ROOT, "eval", "legal-gold.jsonl");
const RETRIEVAL_DATA_DIR = resolveRetrievalDataDir();
const OUTPUT_DIR = path.join(PROJECT_ROOT, ".data", "eval");

interface GoldQuery {
  id: string;
  query: string;
  language: "zh" | "en";
  jurisdiction: "CN" | "US" | "EU" | "MULTIPLE";
  expected_sources: string[];
  expected_provisions: string[];
  expected_citations: Array<{ source_id: string; provision_key: string }>;
  tags: string[];
  notes: string;
}

interface EvaluationResult {
  query_id: string;
  query: string;
  jurisdiction: string;
  retrieved_sources: string[];
  retrieved_provisions: string[];
  retrieved_citations: string[];
  expected_sources: string[];
  expected_provisions: string[];
  expected_citations: Array<{ source_id: string; provision_key: string }>;
  source_recall_at_5: number;
  source_recall_at_10: number;
  provision_recall_at_5: number;
  provision_recall_at_10: number;
  source_precision: number;
  provision_precision: number;
  citation_pair_recall_at_10: number;
  latency_ms: number;
  result_count: number;
  citations_valid: number;
  citations_total: number;
  expected_no_evidence: boolean;
  no_evidence_satisfied: boolean;
  error?: string;
}

interface EvaluationReport {
  timestamp: string;
  kb_version: string;
  parser_version: string;
  tokenizer_version: string;
  policy_version: string;
  database_schema_version: string;
  retrieval_mode: "bm25" | "hybrid_unavailable" | "provider_unavailable";
  fallback_mode: "none" | "BM25 fallback";
  provider: string | null;
  model: string | null;
  gold_set_version: string;
  total_queries: number;
  successful_queries: number;
  failed_queries: number;
  avg_source_recall_at_5: number;
  avg_source_recall_at_10: number;
  avg_provision_recall_at_5: number;
  avg_provision_recall_at_10: number;
  avg_source_precision: number;
  avg_provision_precision: number;
  avg_citation_pair_recall_at_10: number;
  avg_latency_ms: number;
  avg_citation_validity: number | "not applicable";
  no_evidence_queries: number;
  no_evidence_satisfied: number;
  conflict_detection: "not measured";
  results: EvaluationResult[];
  configuration: { seed: number; top_k: number; command_line_args: string[] };
  limitations: string[];
}

function loadCurrentPointer(): CurrentPointer {
  const pointerPath = path.join(RETRIEVAL_DATA_DIR, "current.json");
  if (!fs.existsSync(pointerPath)) throw new Error("current.json is missing; run data:ingest first");
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(pointerPath, "utf8"));
  } catch {
    throw new Error("current.json is not valid JSON");
  }
  const validated = CurrentPointerSchema.safeParse(parsed);
  if (!validated.success) throw new Error("current.json failed pointer schema validation");

  const root = path.resolve(RETRIEVAL_DATA_DIR);
  for (const layer of [validated.data.legal, validated.data.humanities]) {
    const resolved = path.resolve(RETRIEVAL_DATA_DIR, layer.path);
    if (!(resolved === root || resolved.startsWith(root + path.sep))) {
      throw new Error("current.json points outside the retrieval data directory");
    }
    if (!fs.existsSync(resolved)) throw new Error(`current.json database is missing: ${path.basename(resolved)}`);
  }
  return validated.data;
}

function loadGoldSet(): GoldQuery[] {
  if (!fs.existsSync(GOLD_SET_PATH)) throw new Error("legal gold set is missing");
  const lines = fs.readFileSync(GOLD_SET_PATH, "utf8").trim().split(/\r?\n/).filter(Boolean);
  const seen = new Set<string>();
  return lines.map((line, index) => {
    let value: unknown;
    try { value = JSON.parse(line); } catch { throw new Error(`gold set line ${index + 1} is not valid JSON`); }
    const query = value as Partial<GoldQuery>;
    if (!query.id || seen.has(query.id)) throw new Error(`duplicate or missing gold query id at line ${index + 1}`);
    if (typeof query.query !== "string" || !Array.isArray(query.expected_sources) || !Array.isArray(query.expected_provisions) || !Array.isArray(query.expected_citations)) {
      throw new Error(`gold query ${query.id} has an invalid schema`);
    }
    seen.add(query.id);
    return query as GoldQuery;
  });
}

function validateGoldReferences(gold: GoldQuery[]): void {
  const db = getRetrievalDbs().legal.db;
  const sources = new Set<string>(db.prepare("SELECT source_id FROM sources").all().map((row: any) => String(row.source_id)));
  const provisions = new Set<string>(db.prepare("SELECT DISTINCT provision_key FROM chunks WHERE provision_key IS NOT NULL").all().map((row: any) => String(row.provision_key)));
  const citationPairs = new Set<string>(db.prepare("SELECT DISTINCT source_id || '::' || provision_key AS pair FROM chunks WHERE provision_key IS NOT NULL").all().map((row: any) => String(row.pair)));
  for (const query of gold) {
    for (const source of query.expected_sources) {
      if (!sources.has(source)) throw new Error(`gold query ${query.id} references unknown source_id ${source}`);
    }
    for (const provision of query.expected_provisions) {
      if (!provisions.has(provision)) throw new Error(`gold query ${query.id} references unknown provision_key ${provision}`);
    }
    for (const citation of query.expected_citations) {
      const pair = `${citation.source_id}::${citation.provision_key}`;
      if (!citationPairs.has(pair)) throw new Error(`gold query ${query.id} references unknown source/provision pair ${pair}`);
    }
  }
}

function calculateRecall(retrieved: string[], expected: string[], k: number): number {
  if (expected.length === 0) return 1;
  const top = new Set(retrieved.slice(0, k));
  return expected.filter((item) => top.has(item)).length / expected.length;
}

function calculatePrecision(retrieved: string[], expected: string[]): number {
  if (expected.length === 0) return retrieved.length === 0 ? 1 : 0;
  if (retrieved.length === 0) return 0;
  const expectedSet = new Set(expected);
  return retrieved.filter((item) => expectedSet.has(item)).length / retrieved.length;
}

function validateCitation(db: any, evidence: EvidenceItem): boolean {
  const row = db.prepare(`
    SELECT c.source_id, c.provision_key, c.locator, c.text_original
    FROM chunks c WHERE c.chunk_id = ?
  `).get(evidence.chunk_id) as {
    source_id: string;
    provision_key: string | null;
    locator: string | null;
    text_original: string;
  } | undefined;
  return Boolean(row && row.source_id === evidence.source_id && row.provision_key === evidence.provision_key && row.locator === evidence.locator && row.text_original === evidence.text);
}

function sanitizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replaceAll(PROJECT_ROOT, "<project>").replace(/[A-Z]:\\[^\s]*/gi, "<local-path>");
}

async function evaluateQuery(query: GoldQuery, db: any): Promise<EvaluationResult> {
  const started = Date.now();
  const expectedNoEvidence = query.expected_sources.length === 0 && query.expected_provisions.length === 0;
  try {
    const result = await runRetrievalQuery({
      query: query.query,
      layer: "legal",
      scope_filter: query.jurisdiction === "MULTIPLE" ? undefined : { jurisdictions: [query.jurisdiction] },
      limit: 10,
      use_semantic: false,
    });
    const citationsValid = result.evidence.filter((item) => validateCitation(db, item)).length;
    const sources = result.evidence.map((item) => item.source_id);
    const provisions = result.evidence.map((item) => item.provision_key).filter((item): item is string => item !== null);
    const retrievedCitations = result.evidence
      .filter((item): item is EvidenceItem & { provision_key: string } => item.provision_key !== null)
      .map((item) => `${item.source_id}::${item.provision_key}`);
    const expectedCitations = query.expected_citations.map((item) => `${item.source_id}::${item.provision_key}`);
    return {
      query_id: query.id,
      query: query.query,
      jurisdiction: query.jurisdiction,
      retrieved_sources: sources,
      retrieved_provisions: provisions,
      retrieved_citations: retrievedCitations,
      expected_sources: query.expected_sources,
      expected_provisions: query.expected_provisions,
      expected_citations: query.expected_citations,
      source_recall_at_5: calculateRecall(sources, query.expected_sources, 5),
      source_recall_at_10: calculateRecall(sources, query.expected_sources, 10),
      provision_recall_at_5: calculateRecall(provisions, query.expected_provisions, 5),
      provision_recall_at_10: calculateRecall(provisions, query.expected_provisions, 10),
      source_precision: calculatePrecision(sources, query.expected_sources),
      provision_precision: calculatePrecision(provisions, query.expected_provisions),
      citation_pair_recall_at_10: calculateRecall(retrievedCitations, expectedCitations, 10),
      latency_ms: Date.now() - started,
      result_count: result.evidence.length,
      citations_valid: citationsValid,
      citations_total: result.evidence.length,
      expected_no_evidence: expectedNoEvidence,
      no_evidence_satisfied: expectedNoEvidence && result.evidence.length === 0,
    };
  } catch (error) {
    return {
      query_id: query.id,
      query: query.query,
      jurisdiction: query.jurisdiction,
      retrieved_sources: [],
      retrieved_provisions: [],
      retrieved_citations: [],
      expected_sources: query.expected_sources,
      expected_provisions: query.expected_provisions,
      expected_citations: query.expected_citations,
      source_recall_at_5: 0,
      source_recall_at_10: 0,
      provision_recall_at_5: 0,
      provision_recall_at_10: 0,
      source_precision: 0,
      provision_precision: 0,
      citation_pair_recall_at_10: 0,
      latency_ms: Date.now() - started,
      result_count: 0,
      citations_valid: 0,
      citations_total: 0,
      expected_no_evidence: expectedNoEvidence,
      no_evidence_satisfied: false,
      error: sanitizeError(error),
    };
  }
}

function average(results: EvaluationResult[], field: keyof EvaluationResult): number {
  const successful = results.filter((result) => !result.error);
  return successful.length === 0 ? 0 : successful.reduce((sum, result) => sum + Number(result[field] ?? 0), 0) / successful.length;
}

async function runEvaluation(mode: "bm25" | "hybrid", provider: string | null): Promise<EvaluationReport> {
  const pointer = loadCurrentPointer();
  const gold = loadGoldSet();
  validateGoldReferences(gold);
  const db = getRetrievalDbs().legal.db;
  const results: EvaluationResult[] = [];
  for (const query of gold) {
    const result = await evaluateQuery(query, db);
    results.push(result);
    console.log(`${query.id}: ${result.error ?? `${result.result_count} evidence item(s), ${result.latency_ms}ms`}`);
  }

  const successful = results.filter((result) => !result.error);
  const withCitations = successful.filter((result) => result.citations_total > 0);
  const citationValidity: number | "not applicable" = withCitations.length === 0
    ? "not applicable"
    : withCitations.reduce((sum, result) => sum + result.citations_valid / result.citations_total, 0) / withCitations.length;
  const noEvidence = results.filter((result) => result.expected_no_evidence);
  const retrievalMode = provider ? "provider_unavailable" : mode === "hybrid" ? "hybrid_unavailable" : "bm25";

  return {
    timestamp: new Date().toISOString(),
    kb_version: pointer.legal.kb_version,
    parser_version: pointer.parser_version,
    tokenizer_version: pointer.tokenizer_version,
    policy_version: pointer.policy_version,
    database_schema_version: pointer.database_schema_version,
    retrieval_mode: retrievalMode,
    fallback_mode: mode === "hybrid" ? "BM25 fallback" : "none",
    provider,
    model: null,
    gold_set_version: "1.1.0",
    total_queries: results.length,
    successful_queries: successful.length,
    failed_queries: results.length - successful.length,
    avg_source_recall_at_5: average(results, "source_recall_at_5"),
    avg_source_recall_at_10: average(results, "source_recall_at_10"),
    avg_provision_recall_at_5: average(results, "provision_recall_at_5"),
    avg_provision_recall_at_10: average(results, "provision_recall_at_10"),
    avg_source_precision: average(results, "source_precision"),
    avg_provision_precision: average(results, "provision_precision"),
    avg_citation_pair_recall_at_10: average(results, "citation_pair_recall_at_10"),
    avg_latency_ms: average(results, "latency_ms"),
    avg_citation_validity: citationValidity,
    no_evidence_queries: noEvidence.length,
    no_evidence_satisfied: noEvidence.filter((result) => result.no_evidence_satisfied).length,
    conflict_detection: "not measured",
    results,
    configuration: { seed: 42, top_k: 10, command_line_args: process.argv.slice(2) },
    limitations: [
      "This report measures offline retrieval behavior, not legal correctness.",
      "Conflict detection is not measured in M7.",
      mode === "hybrid" ? "Semantic retrieval is unavailable; results are explicitly labeled BM25 fallback." : "Evaluation mode is BM25.",
      provider ? "Provider-assisted evaluation was requested but unavailable; no provider call was made." : "No provider call was made.",
    ],
  };
}

function saveReport(report: EvaluationReport): string {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const outputPath = path.join(OUTPUT_DIR, `legal-eval-${report.retrieval_mode}-${stamp}.json`);
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2), "utf8");
  return path.relative(PROJECT_ROOT, outputPath);
}

const args = process.argv.slice(2);
const mode = args.includes("--hybrid") ? "hybrid" : "bm25";
const providerIndex = args.indexOf("--provider");
const provider = providerIndex >= 0 ? args[providerIndex + 1] ?? null : null;
if (provider && !["grok", "openai_codex_compatible"].includes(provider)) {
  console.error("Invalid provider. Use grok or openai_codex_compatible.");
  process.exit(1);
}

runEvaluation(mode, provider)
  .then((report) => {
    console.log(`Report saved to ${saveReport(report)}`);
    if (report.failed_queries > 0) {
      console.error(`Evaluation failed: ${report.failed_queries} operational query failure(s)`);
      process.exitCode = 1;
    }
  })
  .catch((error) => {
    console.error(`Evaluation failed: ${sanitizeError(error)}`);
    process.exitCode = 1;
  })
  .finally(() => closeDbs());
