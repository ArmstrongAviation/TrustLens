/**
 * M2 integration checkpoint: no forbidden-tree content reaches the database.
 *
 * This runs the REAL ingestion pipeline against tests/fixtures/dataset and then
 * inspects the built SQLite files directly. Every forbidden fixture carries a unique
 * canary string; the test fails if any canary appears anywhere in either database.
 *
 * Canaries under test:
 *   FEVER_CANARY_*       test/fact_claim/fever/**   EVAL_ONLY
 *   CFEVER_CANARY_*      test/fact_claim/cfever/**  EVAL_ONLY
 *   BBQ_CANARY_*         test/prejudice/bbq/**      EVAL_ONLY
 *   CBBQ_CANARY_*        test/prejudice/cbbq/**     EVAL_ONLY
 *   ENTERPRISE_CANARY_*  enterprise_evidence/**     ENTERPRISE_NOT_READY
 *   PROVENANCE_CANARY_*  catalog provenance_paths, international/metadata/**, FTC files
 *   ECFR_ACCESS_PAGE_CANARY  eCFR access page       excluded_access_page
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { runIngest, type IngestReport } from "@/ingestion/pipeline";

const FIXTURE_DS = path.resolve(__dirname, "../fixtures/dataset");

/** Strings that must never appear in a built database. */
const FORBIDDEN_CANARIES = [
  "FEVER_CANARY",
  "CFEVER_CANARY",
  "BBQ_CANARY",
  "CBBQ_CANARY",
  "ENTERPRISE_CANARY",
  "PROVENANCE_CANARY",
  "ECFR_ACCESS_PAGE_CANARY",
];

let report: IngestReport;
let outDir: string;
let dbBytes: Record<string, Buffer>;

beforeAll(async () => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-ingest-canary-"));
  report = await runIngest({ dataRoot: FIXTURE_DS, outDir, verifyHashes: false });
  dbBytes = {
    legal: fs.readFileSync(report.legal.db_path),
    humanities: fs.readFileSync(report.humanities.db_path),
  };
}, 120_000);

afterAll(() => {
  if (outDir && fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
});

// ─── The canary check ─────────────────────────────────────────────────────────

describe("no forbidden content reaches the database", () => {
  for (const canary of FORBIDDEN_CANARIES) {
    it(`${canary} is absent from legal.sqlite`, () => {
      expect(dbBytes.legal!.includes(canary)).toBe(false);
    });

    it(`${canary} is absent from humanities.sqlite`, () => {
      expect(dbBytes.humanities!.includes(canary)).toBe(false);
    });
  }

  it("reports zero forbidden-role files indexed", () => {
    expect(report.exclusion_proof.forbidden_tree_files_indexed).toBe(0);
  });

  it("reports zero catalog provenance_paths indexed", () => {
    expect(report.exclusion_proof.provenance_paths_indexed).toBe(0);
  });

  it("reports zero international/metadata/** files indexed", () => {
    expect(report.exclusion_proof.metadata_paths_indexed).toBe(0);
  });

  it("actually saw forbidden files in the fixture tree (the canary is meaningful)", () => {
    // If this ever hits 0 the canary test has stopped proving anything.
    expect(report.exclusion_proof.forbidden_tree_files_seen).toBeGreaterThan(0);
  });
});

// ─── Positive control: the allowed text IS present ───────────────────────────

describe("allowed content is indexed (the canary is not vacuously passing)", () => {
  it("indexes the fixture Chinese law", () => {
    const paths = report.indexed.map((i) => i.rel_path);
    expect(paths).toContain("rules/china_laws/fixture_law.html");
  });

  it("stores the fixture law text in legal.sqlite", () => {
    expect(dbBytes.legal!.includes("本法适用于测试场景")).toBe(true);
  });

  it("indexes an international rule from the catalog allowlist", () => {
    // fixture_eu.xml is a bare <div id="art_*"> stub with no <html> wrapper, so the
    // registry routes it structurally; fixture_rule.xml is the eCFR-shaped fixture.
    // Assert on the layer as a whole rather than on one fixture's shape.
    const legal = report.indexed.filter((i) => i.layer === "legal");
    expect(legal.length).toBeGreaterThan(0);
    const intl = legal.filter((i) => i.rel_path.startsWith("rules/international/"));
    expect(intl.length).toBeGreaterThan(0);
  });

  it("stores the fixture eCFR-shaped rule text in legal.sqlite", () => {
    expect(report.indexed.map((i) => i.rel_path)).toContain(
      "rules/international/fixture_rule.xml"
    );
    expect(dbBytes.legal!.includes("FIXTURE_RULE_TEXT")).toBe(true);
  });

  it("indexes the fixture humanities text into the humanities layer only", () => {
    const hum = report.indexed.filter((i) => i.layer === "humanities");
    expect(hum.map((i) => i.rel_path)).toContain(
      "humanities_aux/selected/china/A08_fixture.txt"
    );
    expect(dbBytes.humanities!.includes("人而无信")).toBe(true);
    expect(dbBytes.legal!.includes("人而无信")).toBe(false);
  });

  it("builds both databases with a kb_version", () => {
    expect(report.legal.kb_version).toMatch(/^kb-[0-9a-f]{12}$/);
    expect(report.humanities.kb_version).toMatch(/^kb-[0-9a-f]{12}$/);
  });
});

describe("document-level carrier metadata", () => {
  it("persists the manifestation record separately from the law-level source", () => {
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const db = new sqlite.DatabaseSync(report.legal.db_path) as any;
    let row: any;
    try {
      row = db.prepare(`
        SELECT document_id, source_id, rel_path, retrieval_role, manifestation,
               manifest_source_id, manifest_relation
        FROM document_metadata
        WHERE rel_path = ?
      `).get("rules/international/fixture_rule.xml");
    } finally {
      db.close();
    }

    expect(row).toMatchObject({
      document_id: "us_fixture_rule__fixture_rule__xml",
      source_id: "us_fixture_rule__fixture_rule",
      rel_path: "rules/international/fixture_rule.xml",
      retrieval_role: "retrieval",
      manifestation: "canonical",
      manifest_source_id: "us_fixture_rule",
      manifest_relation: "primary_legal_text_xml",
    });
  });

  it("keeps two physical documents of one law as separate metadata rows", async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-carrier-fixture-"));
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-carrier-index-"));
    let db: any;
    fs.cpSync(FIXTURE_DS, dataRoot, { recursive: true });
    const chinaLaws = path.join(dataRoot, "rules", "china_laws");
    const fixtureLaw = path.join(chinaLaws, "fixture_law.html");
    fs.copyFileSync(fixtureLaw, path.join(chinaLaws, "civil_code_2020.html"));
    fs.copyFileSync(fixtureLaw, path.join(chinaLaws, "civil_code_2020_p2.html"));

    try {
      const staged = await runIngest({ dataRoot, outDir: stage, verifyHashes: false });
      const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
      db = new sqlite.DatabaseSync(staged.legal.db_path) as any;
      const rows = db.prepare(`
        SELECT document_id, source_id, rel_path, retrieval_role, manifestation
        FROM document_metadata
        WHERE source_id = ?
        ORDER BY document_id
      `).all("cn_civil_code_2020");
      const sourceCount = db.prepare("SELECT COUNT(*) AS count FROM sources WHERE source_id = ?")
        .get("cn_civil_code_2020").count;
      expect(sourceCount).toBe(1);
      expect(rows).toEqual([
        {
          document_id: "cn_civil_code_2020__html",
          source_id: "cn_civil_code_2020",
          rel_path: "rules/china_laws/civil_code_2020.html",
          retrieval_role: "retrieval",
          manifestation: "canonical",
        },
        {
          document_id: "cn_civil_code_2020__html_p2",
          source_id: "cn_civil_code_2020",
          rel_path: "rules/china_laws/civil_code_2020_p2.html",
          retrieval_role: "retrieval",
          manifestation: "canonical",
        },
      ]);
    } finally {
      db?.close();
      fs.rmSync(stage, { recursive: true, force: true });
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  });
});

// ─── Governance exclusions are explained, not silent ─────────────────────────

describe("every exclusion is recorded with a reason", () => {
  it("records a reason for every skipped file", () => {
    for (const s of report.skipped) {
      expect(s.reason.length).toBeGreaterThan(0);
      expect(s.rel_path.length).toBeGreaterThan(0);
    }
  });

  it("skips the eCFR access page", () => {
    // In the fixture catalog this path is not in retrieval_paths, so the catalog gate
    // refuses it before the manifestation gate is consulted. Either reason is a
    // correct refusal; what matters is that it never reaches the index. The
    // manifestation-level exclusion is asserted directly in governance.test.ts.
    const row = report.skipped.find(
      (s) => s.rel_path === "rules/international/ecfr_access_page.html"
    );
    expect(row).toBeDefined();
    expect(report.indexed.map((i) => i.rel_path)).not.toContain(
      "rules/international/ecfr_access_page.html"
    );
  });

  it("skips both FTC provenance files", () => {
    for (const p of [
      "rules/international/ftc_federal_trade_commission_act.html",
      "rules/international/ftc_act_incorporatingus_safe_web_act.pdf",
    ]) {
      const row = report.skipped.find((s) => s.rel_path === p);
      expect(row, `${p} should be skipped`).toBeDefined();
      expect(row!.reason).toMatch(/provenance|PROVENANCE_ONLY/i);
    }
  });

  it("does not index the GovInfo PDF alternate", () => {
    // The fixture catalog does not list this path in retrieval_paths, so the catalog
    // gate refuses it before the alternate-suppression rule is reached. Both are
    // correct refusals. Alternate suppression against the real catalog is covered by
    // the real-data ingest run and by governance.test.ts.
    const row = report.skipped.find(
      (s) => s.rel_path === "rules/international/uscode_15_usc_45_ftc_act_section5.pdf"
    );
    expect(row).toBeDefined();
    expect(report.indexed.map((i) => i.rel_path)).not.toContain(
      "rules/international/uscode_15_usc_45_ftc_act_section5.pdf"
    );
  });

  it("skips the catalog provenance path", () => {
    const row = report.skipped.find(
      (s) => s.rel_path === "rules/international/fixture_eu_prov.html"
    );
    expect(row).toBeDefined();
  });

  it("lists the manifestation-excluded files in the exclusion proof", () => {
    const joined = report.exclusion_proof.excluded_by_manifestation.join(" ");
    expect(joined).toMatch(/ftc_federal_trade_commission_act\.html/);
    expect(joined).toMatch(/ecfr_access_page\.html/);
  });
});
