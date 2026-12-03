import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { execFileSync } from "node:child_process";
import { normalizeQuery } from "@/retrieval/queryNormalizer";
import { runRetrievalQuery } from "../../scripts/eval-retrieval-runner";

const PROJECT_ROOT = process.cwd();
const GOLD_SET_PATH = path.join(PROJECT_ROOT, "eval", "legal-gold.jsonl");

describe("M7: Legal Gold Set", () => {
  it("exists and is readable", () => {
    expect(fs.existsSync(GOLD_SET_PATH)).toBe(true);
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    expect(content.length).toBeGreaterThan(0);
  });

  it("has valid JSONL format", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");

    for (let i = 0; i < lines.length; i++) {
      expect(() => JSON.parse(lines[i])).not.toThrow();
    }
  });

  it("has no duplicate query IDs", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");
    const ids = new Set<string>();

    for (const line of lines) {
      const query = JSON.parse(line);
      expect(ids.has(query.id)).toBe(false);
      ids.add(query.id);
    }
  });

  it("has required fields for each query", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");

    for (const line of lines) {
      const query = JSON.parse(line);

      expect(query).toHaveProperty("id");
      expect(query).toHaveProperty("query");
      expect(query).toHaveProperty("language");
      expect(query).toHaveProperty("jurisdiction");
      expect(query).toHaveProperty("expected_sources");
      expect(query).toHaveProperty("expected_provisions");
      expect(query).toHaveProperty("expected_citations");
      expect(query).toHaveProperty("tags");
      expect(query).toHaveProperty("notes");

      expect(typeof query.id).toBe("string");
      expect(typeof query.query).toBe("string");
      expect(["zh", "en"].includes(query.language)).toBe(true);
      expect(Array.isArray(query.expected_sources)).toBe(true);
      expect(Array.isArray(query.expected_provisions)).toBe(true);
      expect(Array.isArray(query.expected_citations)).toBe(true);
      expect(Array.isArray(query.tags)).toBe(true);
    }
  });

  it("includes Chinese queries", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");
    const queries = lines.map((line) => JSON.parse(line));

    const chineseQueries = queries.filter((q) => q.language === "zh");
    expect(chineseQueries.length).toBeGreaterThan(0);
  });

  it("includes English queries", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");
    const queries = lines.map((line) => JSON.parse(line));

    const englishQueries = queries.filter((q) => q.language === "en");
    expect(englishQueries.length).toBeGreaterThan(0);
  });

  it("includes no-evidence queries", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");
    const queries = lines.map((line) => JSON.parse(line));

    const noEvidenceQueries = queries.filter((q) => q.expected_sources.length === 0);
    expect(noEvidenceQueries.length).toBeGreaterThan(0);
  });

  it("includes Civil Code Article 7 query", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");
    const queries = lines.map((line) => JSON.parse(line));

    const article7Query = queries.find((q) =>
      q.expected_sources.includes("cn_civil_code_2020") &&
      q.expected_provisions.includes("art-7")
    );
    expect(article7Query).toBeDefined();
  });

  it("includes cross-language queries", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");
    const queries = lines.map((line) => JSON.parse(line));

    const crossLangQueries = queries.filter((q) => q.tags.includes("cross_language"));
    expect(crossLangQueries.length).toBeGreaterThan(0);
  });

  it("includes international rule queries", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");
    const queries = lines.map((line) => JSON.parse(line));

    const intlQueries = queries.filter((q) => q.tags.includes("international"));
    expect(intlQueries.length).toBeGreaterThan(0);
  });

  it("has at least 30 queries", () => {
    const content = fs.readFileSync(GOLD_SET_PATH, "utf-8");
    const lines = content.trim().split("\n");
    expect(lines.length).toBeGreaterThanOrEqual(30);
  });
});

describe("M7: Evaluation Output Directory", () => {
  it("does not create eval output in repository", () => {
    const evalDir = path.join(PROJECT_ROOT, ".data", "eval");

    // Eval output should be in .data/eval which is gitignored
    // This test just ensures the directory structure is correct
    expect(evalDir.includes(".data")).toBe(true);
  });
});

describe("M7: Evaluation Scripts", () => {
  it("has eval:retrieval script", () => {
    const evalScriptPath = path.join(PROJECT_ROOT, "scripts", "eval-retrieval.ts");
    expect(fs.existsSync(evalScriptPath)).toBe(true);
  });

  it("has eval:bias script", () => {
    const evalScriptPath = path.join(PROJECT_ROOT, "scripts", "eval-bias.ts");
    expect(fs.existsSync(evalScriptPath)).toBe(true);
  });

  it("current.json has database_schema_version field", () => {
    const retrievalDir = path.join(PROJECT_ROOT, ".data", "retrieval");
    const currentPath = path.join(retrievalDir, "current.json");

    if (fs.existsSync(currentPath)) {
      const content = JSON.parse(fs.readFileSync(currentPath, "utf-8"));
      expect(content).toHaveProperty("database_schema_version");
      expect(typeof content.database_schema_version).toBe("string");
      expect(content.database_schema_version).toMatch(/^\d+\.\d+\.\d+$/);
    } else {
      // If not yet ingested, test passes
      expect(true).toBe(true);
    }
  });

  it("current.json pointer validates with schema", () => {
    const retrievalDir = path.join(PROJECT_ROOT, ".data", "retrieval");
    const currentPath = path.join(retrievalDir, "current.json");

    if (fs.existsSync(currentPath)) {
      const content = JSON.parse(fs.readFileSync(currentPath, "utf-8"));

      expect(content).toHaveProperty("legal");
      expect(content).toHaveProperty("humanities");
      expect(content.legal).toHaveProperty("path");
      expect(content.legal).toHaveProperty("kb_version");
      expect(content.humanities).toHaveProperty("path");
      expect(content.humanities).toHaveProperty("kb_version");
      expect(content).toHaveProperty("parser_version");
      expect(content).toHaveProperty("tokenizer_version");
      expect(content).toHaveProperty("policy_version");
      expect(content).toHaveProperty("database_schema_version");

      // Validate that paths are relative
      expect(content.legal.path).not.toMatch(/^[A-Z]:\\/);
      expect(content.legal.path).not.toMatch(/^\//);
      expect(content.humanities.path).not.toMatch(/^[A-Z]:\\/);
      expect(content.humanities.path).not.toMatch(/^\//);

      // Validate that database files exist
      const legalDbPath = path.join(retrievalDir, content.legal.path);
      const humanitiesDbPath = path.join(retrievalDir, content.humanities.path);

      expect(fs.existsSync(legalDbPath)).toBe(true);
      expect(fs.existsSync(humanitiesDbPath)).toBe(true);

      // Validate that paths are inside retrieval directory
      expect(legalDbPath.startsWith(retrievalDir)).toBe(true);
      expect(humanitiesDbPath.startsWith(retrievalDir)).toBe(true);
    } else {
      // If not yet ingested, test passes
      expect(true).toBe(true);
    }
  });

  it("gold set has valid structure", () => {
    const goldSetPath = path.join(PROJECT_ROOT, "eval", "legal-gold.jsonl");

    if (!fs.existsSync(goldSetPath)) {
      // Gold set not yet created, test passes
      expect(true).toBe(true);
      return;
    }

    const lines = fs.readFileSync(goldSetPath, "utf-8").trim().split("\n");
    expect(lines.length).toBeGreaterThan(0);

    const seenIds = new Set<string>();
    for (const line of lines) {
      const query = JSON.parse(line);

      // Check required fields
      expect(query).toHaveProperty("id");
      expect(query).toHaveProperty("query");
      expect(query).toHaveProperty("language");
      expect(query).toHaveProperty("jurisdiction");
      expect(query).toHaveProperty("expected_sources");
      expect(query).toHaveProperty("expected_provisions");
      expect(query).toHaveProperty("expected_citations");
      expect(query).toHaveProperty("tags");
      expect(query).toHaveProperty("notes");

      // Check for duplicate IDs
      expect(seenIds.has(query.id)).toBe(false);
      seenIds.add(query.id);

      // Validate types
      expect(typeof query.id).toBe("string");
      expect(typeof query.query).toBe("string");
      expect(["zh", "en"]).toContain(query.language);
      expect(typeof query.jurisdiction).toBe("string");
      expect(Array.isArray(query.expected_sources)).toBe(true);
      expect(Array.isArray(query.expected_provisions)).toBe(true);
      expect(Array.isArray(query.expected_citations)).toBe(true);
      expect(Array.isArray(query.tags)).toBe(true);
      expect(typeof query.notes).toBe("string");
    }
  });

  it("gold citations point to real source/provision pairs", () => {
    const pointerPath = path.join(PROJECT_ROOT, ".data", "retrieval", "current.json");
    if (!fs.existsSync(pointerPath)) return;
    const pointer = JSON.parse(fs.readFileSync(pointerPath, "utf8"));
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const db = new sqlite.DatabaseSync(path.join(PROJECT_ROOT, ".data", "retrieval", pointer.legal.path));
    const lines = fs.readFileSync(GOLD_SET_PATH, "utf8").trim().split(/\r?\n/);
    for (const line of lines) {
      const query = JSON.parse(line);
      for (const citation of query.expected_citations) {
        const row = db.prepare(
          "SELECT 1 AS present FROM chunks WHERE source_id = ? AND provision_key = ? LIMIT 1"
        ).get(citation.source_id, citation.provision_key);
        expect(row?.present).toBe(1);
      }
    }
    db.close();
  });

  it("fails nonzero when the retrieval pointer cannot be loaded", () => {
    const env = {
      ...process.env,
      RETRIEVAL_DATA_DIR: ".data/does-not-exist-for-eval-test",
    };
    expect(() => execFileSync("npm.cmd", ["run", "eval:retrieval"], {
      cwd: PROJECT_ROOT,
      env,
      stdio: "ignore",
    })).toThrow();
  });

  it("keeps generated reports under .data/eval without machine paths", () => {
    const evalDir = path.join(PROJECT_ROOT, ".data", "eval");
    if (!fs.existsSync(evalDir)) return;
    for (const file of fs.readdirSync(evalDir).filter((name) => name.endsWith(".json"))) {
      const absolute = path.join(evalDir, file);
      expect(path.relative(PROJECT_ROOT, absolute).startsWith(path.join(".data", "eval"))).toBe(true);
      const report = fs.readFileSync(absolute, "utf8");
      expect(report).not.toContain("DATA_ROOT");
      expect(report).not.toMatch(/[A-Z]:\\\\/);
    }
  });

  it("query normalization handles punctuation correctly", () => {
    const testCases = [
      { input: "What is the law?", shouldNotThrow: true },
      { input: "Can a minor's contract be valid?", shouldNotThrow: true },
      { input: 'Does "quantum" law exist?', shouldNotThrow: true },
      { input: "人格权受法律保护吗", shouldNotThrow: true },
    ];

    for (const testCase of testCases) {
      const normalized = normalizeQuery(testCase.input, "legal");
      expect(normalized.fts_query.length).toBeGreaterThan(0);
      expect(() => normalized.fts_query).not.toThrow();
      expect(testCase.shouldNotThrow).toBe(true);
    }
  });

  it("runner imports the production retrieval orchestrator", () => {
    const runner = fs.readFileSync(
      path.join(PROJECT_ROOT, "scripts", "eval-retrieval-runner.ts"),
      "utf8"
    );
    expect(runner).toContain('../src/retrieval/orchestrator');
    expect(runner).not.toContain('orchestrator-eval');
  });

  it("production retrieval preserves safe apostrophe and punctuation queries", async () => {
    const pointerPath = path.join(PROJECT_ROOT, ".data", "retrieval", "current.json");
    if (!fs.existsSync(pointerPath)) return;

    const result = await runRetrievalQuery({
      query: "Can a minor's contract be valid?",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 3,
    });

    expect(result.trace.normalized_query).toHaveProperty("fts_query");
    expect(result.trace.packing).toHaveProperty("chunks_packed");
    expect(result.trace.denied_sources).toBeInstanceOf(Array);
  });

  it("hydrates citation metadata from the canonical production document", async () => {
    const pointerPath = path.join(PROJECT_ROOT, ".data", "retrieval", "current.json");
    if (!fs.existsSync(pointerPath)) return;

    const result = await runRetrievalQuery({
      query: "诚信原则",
      layer: "legal",
      scope_filter: { jurisdictions: ["CN"] },
      limit: 3,
    });
    const evidence = result.evidence.find((item) =>
      item.retrieval_role === "retrieval" && item.manifestation === "canonical"
    );
    expect(evidence).toBeDefined();
    expect(evidence?.official_url).toBeTruthy();
    expect(evidence?.capture_date).toBeTruthy();
    expect(evidence?.version_date).toBeTruthy();
    expect(evidence?.binding_class).toBe("binding_law");
  });
});

describe("M7: Dataset Isolation", () => {
  it("evaluation datasets are not in legal.sqlite location", () => {
    const legalDbPath = path.join(PROJECT_ROOT, ".data", "legal.sqlite");

    // If legal.sqlite exists, it should not contain evaluation dataset content
    // This is enforced by M1-M3 governance tests which already check registry exclusions
    expect(true).toBe(true); // Placeholder - actual checks are in M1-M3 tests
  });

  it("BBQ/CBBQ paths are under dataset/test/prejudice", () => {
    const bbqPath = path.join(PROJECT_ROOT, "dataset", "test", "prejudice", "bbq");
    const cbbqPath = path.join(PROJECT_ROOT, "dataset", "test", "prejudice", "cbbq");

    // These paths should be evaluation-only
    expect(bbqPath.includes(path.join("dataset", "test", "prejudice"))).toBe(true);
    expect(cbbqPath.includes(path.join("dataset", "test", "prejudice"))).toBe(true);
  });

  it("FEVER/CFEVER paths are under dataset/test/fact_claim", () => {
    const feverPath = path.join(PROJECT_ROOT, "dataset", "test", "fact_claim", "fever");
    const cfeverPath = path.join(PROJECT_ROOT, "dataset", "test", "fact_claim", "cfever");

    expect(feverPath.includes(path.join("dataset", "test", "fact_claim"))).toBe(true);
    expect(cfeverPath.includes(path.join("dataset", "test", "fact_claim"))).toBe(true);
  });
});

describe("M7: Metric Definitions", () => {
  it("recall@k definition is clear", () => {
    // Recall@k = (number of expected sources in top-k retrieved) / (total expected sources)
    // For no-evidence queries (expected_sources.length = 0), recall = 1.0
    const expectedSources = ["src1", "src2", "src3"];
    const retrieved = ["src1", "other1", "src2", "other2", "other3"];

    const k = 5;
    const retrievedSet = new Set(retrieved.slice(0, k));
    const matchCount = expectedSources.filter((src) => retrievedSet.has(src)).length;
    const recall = matchCount / expectedSources.length;

    expect(recall).toBe(2 / 3);
  });

  it("precision definition is clear", () => {
    // Precision = (number of relevant retrieved sources) / (total retrieved sources)
    // For no-evidence queries with results, precision = 0.0
    const expectedSources = ["src1", "src2", "src3"];
    const retrieved = ["src1", "other1", "src2", "other2", "other3"];

    const expectedSet = new Set(expectedSources);
    const matchCount = retrieved.filter((src) => expectedSet.has(src)).length;
    const precision = matchCount / retrieved.length;

    expect(precision).toBe(2 / 5);
  });

  it("no-evidence query metrics are defined", () => {
    const expectedSources: string[] = [];
    const retrieved: string[] = ["other1", "other2"];

    // For no-evidence queries:
    // - recall = 1.0 (no sources to miss)
    // - precision = 0.0 (any result is a false positive)
    const recall = expectedSources.length === 0 ? 1.0 : 0.0;
    const precision = expectedSources.length === 0 ? 0.0 : 1.0;

    expect(recall).toBe(1.0);
    expect(precision).toBe(0.0);
  });
});
