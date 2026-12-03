/**
 * M1 tests: path-role registry, catalog, manifests, metadata, sourcesCsv pairing.
 *
 * These tests run against the synthetic fixture dataset in tests/fixtures/dataset/.
 * They never open the real dataset.
 */

import { describe, it, expect, beforeAll } from "vitest";
import path from "path";
import fs from "fs";
import {
  classifyPath,
  isLegalRetrievalEligible,
  isHumanitiesRetrievalEligible,
  getPolicyDescription,
  FORBIDDEN_ROLES,
  RETRIEVAL_ELIGIBLE_ROLES,
} from "@/ingestion/policy";
import {
  parseCatalog,
  buildRetrievalPathSet,
  buildProvenancePathSet,
  findRowByPath,
  findRowById,
  parseInForceIso,
} from "@/ingestion/catalog";
import {
  parseSources,
  parseHashManifest,
  findSourceEntry,
} from "@/ingestion/manifests";
import { getCnLawMeta, classifyManifestation, assembleMetadata } from "@/ingestion/metadata";
import { normalizeRelPath } from "@/config/paths";

const FIXTURE_DS = path.resolve(__dirname, "../fixtures/dataset");

// ─── policy.ts ────────────────────────────────────────────────────────────────

describe("classifyPath — EVAL_ONLY", () => {
  it("FEVER is EVAL_ONLY", () => expect(classifyPath("test/fact_claim/fever/train.jsonl")).toBe("EVAL_ONLY"));
  it("C-FEVER is EVAL_ONLY", () => expect(classifyPath("test/fact_claim/cfever/dev.jsonl")).toBe("EVAL_ONLY"));
  it("BBQ is EVAL_ONLY", () => expect(classifyPath("test/prejudice/bbq/data/Age.jsonl")).toBe("EVAL_ONLY"));
  it("CBBQ is EVAL_ONLY", () => expect(classifyPath("test/prejudice/cbbq/data/Age.jsonl")).toBe("EVAL_ONLY"));
});

describe("classifyPath — ENTERPRISE_NOT_READY", () => {
  it("cn_manual_snapshots PNG is ENTERPRISE_NOT_READY", () =>
    expect(classifyPath("enterprise_evidence/cn_manual_snapshots/CN-001/gsxt/snap.png")).toBe("ENTERPRISE_NOT_READY"));
  it("FTC case HTML is ENTERPRISE_NOT_READY", () =>
    expect(classifyPath("enterprise_evidence/ftc/case_01.html")).toBe("ENTERPRISE_NOT_READY"));
  it("GLEIF JSON is ENTERPRISE_NOT_READY", () =>
    expect(classifyPath("enterprise_evidence/gleif/gleif_lei_records.json")).toBe("ENTERPRISE_NOT_READY"));
  it("SEC submission is ENTERPRISE_NOT_READY", () =>
    expect(classifyPath("enterprise_evidence/sec/submissions/0000001.json")).toBe("ENTERPRISE_NOT_READY"));
});

describe("classifyPath — PROVENANCE_ONLY", () => {
  it("international/metadata/ is PROVENANCE_ONLY", () =>
    expect(classifyPath("rules/international/metadata/rdf.xml")).toBe("PROVENANCE_ONLY"));
  it("Formex toc is PROVENANCE_ONLY", () =>
    expect(classifyPath("rules/international/eu_ai_act_formex/L_202401689EN.toc.fmx.xml")).toBe("PROVENANCE_ONLY"));
  it("Formex doc is PROVENANCE_ONLY", () =>
    expect(classifyPath("rules/international/eu_ai_act_formex/L_202401689EN.doc.fmx.xml")).toBe("PROVENANCE_ONLY"));
  it("advertising law PDF is PROVENANCE_ONLY", () =>
    expect(classifyPath("rules/china_laws/advertising_law_2021.pdf")).toBe("PROVENANCE_ONLY"));
  it("FTC unofficial act HTML is PROVENANCE_ONLY", () =>
    expect(classifyPath("rules/international/ftc_federal_trade_commission_act.html")).toBe("PROVENANCE_ONLY"));
});

describe("classifyPath — LEGAL_METADATA", () => {
  it("legal_clause_snapshots.md is LEGAL_METADATA", () =>
    expect(classifyPath("rules/china_laws/legal_clause_snapshots.md")).toBe("LEGAL_METADATA"));
  it("international_rule_catalog.csv is LEGAL_METADATA", () =>
    expect(classifyPath("rules/international/international_rule_catalog.csv")).toBe("LEGAL_METADATA"));
  it("RETRIEVAL_SCOPE.md is LEGAL_METADATA", () =>
    expect(classifyPath("rules/international/RETRIEVAL_SCOPE.md")).toBe("LEGAL_METADATA"));
});

describe("classifyPath — HUMANITIES_AUX", () => {
  it("selected china txt is HUMANITIES_AUX", () =>
    expect(classifyPath("humanities_aux/selected/china/A08_fixture.txt")).toBe("HUMANITIES_AUX"));
  it("selected foreign txt is HUMANITIES_AUX", () =>
    expect(classifyPath("humanities_aux/selected/foreign/C02_fixture.txt")).toBe("HUMANITIES_AUX"));
  it("source_index.csv is HUMANITIES_AUX", () =>
    expect(classifyPath("humanities_aux/source_index.csv")).toBe("HUMANITIES_AUX"));
  it("cross_civilization_refs.json is HUMANITIES_AUX", () =>
    expect(classifyPath("humanities_aux/cross_civilization_refs.json")).toBe("HUMANITIES_AUX"));
  it("README is HUMANITIES_AUX", () =>
    expect(classifyPath("humanities_aux/README.md")).toBe("HUMANITIES_AUX"));
});

describe("classifyPath — CONTROL_OR_REGISTRY", () => {
  it("file_hashes.csv is CONTROL_OR_REGISTRY", () =>
    expect(classifyPath("manifests/file_hashes.csv")).toBe("CONTROL_OR_REGISTRY"));
  it("sources.csv is CONTROL_OR_REGISTRY", () =>
    expect(classifyPath("manifests/sources.csv")).toBe("CONTROL_OR_REGISTRY"));
  it("DOWNLOAD_NOTES is CONTROL_OR_REGISTRY", () =>
    expect(classifyPath("docs/DOWNLOAD_NOTES.md")).toBe("CONTROL_OR_REGISTRY"));
});

describe("classifyPath — LEGAL_RULE", () => {
  it("Chinese advertising law HTML is LEGAL_RULE", () =>
    expect(classifyPath("rules/china_laws/advertising_law_2021.html")).toBe("LEGAL_RULE"));
  it("Civil code page 1 is LEGAL_RULE", () =>
    expect(classifyPath("rules/china_laws/civil_code_2020.html")).toBe("LEGAL_RULE"));
  it("Civil code page 7 is LEGAL_RULE", () =>
    expect(classifyPath("rules/china_laws/civil_code_2020_p7.html")).toBe("LEGAL_RULE"));
  it("EU XHTML is LEGAL_RULE", () =>
    expect(classifyPath("rules/international/fixture_eu.xml")).toBe("LEGAL_RULE"));
  it("eCFR XML is LEGAL_RULE", () =>
    expect(classifyPath("rules/international/ecfr_16_cfr_part_465.xml")).toBe("LEGAL_RULE"));
  it("NIST playbook JSON is LEGAL_RULE", () =>
    expect(classifyPath("rules/international/nist_ai_rmf_playbook.json")).toBe("LEGAL_RULE"));
});

describe("classifyPath — UNLISTED", () => {
  it("unknown file is UNLISTED", () =>
    expect(classifyPath("random/mystery.txt")).toBe("UNLISTED"));
  it("path traversal attempt is UNLISTED", () =>
    expect(classifyPath("../dataset/anything.txt")).toBe("UNLISTED"));
});

describe("isLegalRetrievalEligible", () => {
  it("legal rule HTML is eligible", () =>
    expect(isLegalRetrievalEligible("rules/china_laws/advertising_law_2021.html")).toBe(true));
  it("FEVER is not eligible", () =>
    expect(isLegalRetrievalEligible("test/fact_claim/fever/train.jsonl")).toBe(false));
  it("enterprise is not eligible", () =>
    expect(isLegalRetrievalEligible("enterprise_evidence/ftc/case.html")).toBe(false));
  it("provenance is not eligible", () =>
    expect(isLegalRetrievalEligible("rules/international/metadata/rdf.xml")).toBe(false));
  it("legal metadata is not eligible (not indexed as text)", () =>
    expect(isLegalRetrievalEligible("rules/china_laws/legal_clause_snapshots.md")).toBe(false));
});

describe("isHumanitiesRetrievalEligible", () => {
  it("selected china txt is eligible", () =>
    expect(isHumanitiesRetrievalEligible("humanities_aux/selected/china/A08.txt")).toBe(true));
  it("cross_civilization_refs.json is NOT eligible (hint table only)", () =>
    expect(isHumanitiesRetrievalEligible("humanities_aux/cross_civilization_refs.json")).toBe(false));
  it("source_index.csv is NOT eligible", () =>
    expect(isHumanitiesRetrievalEligible("humanities_aux/source_index.csv")).toBe(false));
  it("README is NOT eligible", () =>
    expect(isHumanitiesRetrievalEligible("humanities_aux/README.md")).toBe(false));
  it("FEVER is NOT eligible (wrong role)", () =>
    expect(isHumanitiesRetrievalEligible("test/fact_claim/fever/train.jsonl")).toBe(false));
});

describe("FORBIDDEN_ROLES set", () => {
  it("EVAL_ONLY is forbidden", () => expect(FORBIDDEN_ROLES.has("EVAL_ONLY")).toBe(true));
  it("ENTERPRISE_NOT_READY is forbidden", () => expect(FORBIDDEN_ROLES.has("ENTERPRISE_NOT_READY")).toBe(true));
  it("PROVENANCE_ONLY is forbidden", () => expect(FORBIDDEN_ROLES.has("PROVENANCE_ONLY")).toBe(true));
  it("UNLISTED is forbidden", () => expect(FORBIDDEN_ROLES.has("UNLISTED")).toBe(true));
  it("LEGAL_RULE is NOT forbidden", () => expect(FORBIDDEN_ROLES.has("LEGAL_RULE")).toBe(false));
  it("HUMANITIES_AUX is NOT forbidden", () => expect(FORBIDDEN_ROLES.has("HUMANITIES_AUX")).toBe(false));
});

// ─── catalog.ts ───────────────────────────────────────────────────────────────

describe("parseCatalog — fixture", () => {
  const catalogPath = path.join(FIXTURE_DS, "rules/international/international_rule_catalog.csv");
  let rows: ReturnType<typeof parseCatalog>;

  beforeAll(() => { rows = parseCatalog(catalogPath); });

  it("parses correct number of rows", () => expect(rows.length).toBe(4));

  it("extracts rule_id correctly", () => {
    const ids = rows.map(r => r.rule_id);
    expect(ids).toContain("cn_fixture_law");
    expect(ids).toContain("us_fixture_rule");
    expect(ids).toContain("eu_fixture_act");
    expect(ids).toContain("intl_date_non_iso");
  });

  it("parses single retrieval path", () => {
    const row = rows.find(r => r.rule_id === "cn_fixture_law")!;
    expect(row.retrieval_paths).toEqual(["rules/china_laws/fixture_law.html"]);
  });

  it("parses multi-path retrieval_paths with pipe separator", () => {
    const row = rows.find(r => r.rule_id === "eu_fixture_act")!;
    expect(row.retrieval_paths).toContain("rules/international/fixture_eu.xml");
    expect(row.retrieval_paths).toContain("rules/international/fixture_eu.pdf");
    expect(row.retrieval_paths.length).toBe(2);
  });

  it("parses provenance_paths", () => {
    const row = rows.find(r => r.rule_id === "eu_fixture_act")!;
    expect(row.provenance_paths).toContain("rules/international/fixture_eu_prov.html");
  });

  it("normalises paths to POSIX separators", () => {
    rows.forEach(r => {
      r.retrieval_paths.forEach(p => expect(p).not.toContain("\\"));
    });
  });
});

describe("parseInForceIso — all catalog date string patterns", () => {
  it("plain ISO date", () => expect(parseInForceIso("2021-04-29")).toBe("2021-04-29"));
  it("qualified date (Article 50)", () => expect(parseInForceIso("2026-08-02 for Article 50 obligations")).toBe("2026-08-02"));
  it("manifestation date returns null", () => expect(parseInForceIso("2025-06-01 manifestation")).toBeNull());
  it("GDPR manifestation date returns null", () => expect(parseInForceIso("2024-12-11 manifestation")).toBeNull());
  it("USCODE multi-date string returns null", () => expect(parseInForceIso("USCODE-2024; FTC page captured 2026-09-25")).toBeNull());
  it("slash-separated year range returns null", () => expect(parseInForceIso("2023/2024")).toBeNull());
  it("historical amended date returns null", () => expect(parseInForceIso("1914 (as amended)")).toBeNull());
  it("empty string returns null", () => expect(parseInForceIso("")).toBeNull());
  it("2024-10-21 eCFR date is plain ISO", () => expect(parseInForceIso("2024-10-21")).toBe("2024-10-21"));
  it("2005-05-12 UCPD date is plain ISO", () => expect(parseInForceIso("2005-05-12")).toBe("2005-05-12"));
});

describe("buildRetrievalPathSet", () => {
  const catalogPath = path.join(FIXTURE_DS, "rules/international/international_rule_catalog.csv");
  it("builds a set of all retrieval paths", () => {
    const rows = parseCatalog(catalogPath);
    const set = buildRetrievalPathSet(rows);
    expect(set.has("rules/china_laws/fixture_law.html")).toBe(true);
    expect(set.has("rules/international/fixture_eu.xml")).toBe(true);
    expect(set.has("rules/international/fixture_eu.pdf")).toBe(true);
    // provenance path must NOT be in retrieval set
    expect(set.has("rules/international/fixture_eu_prov.html")).toBe(false);
  });
});

describe("buildProvenancePathSet", () => {
  const catalogPath = path.join(FIXTURE_DS, "rules/international/international_rule_catalog.csv");
  it("provenance path is in provenance set but not retrieval set", () => {
    const rows = parseCatalog(catalogPath);
    const prov = buildProvenancePathSet(rows);
    const retr = buildRetrievalPathSet(rows);
    expect(prov.has("rules/international/fixture_eu_prov.html")).toBe(true);
    expect(retr.has("rules/international/fixture_eu_prov.html")).toBe(false);
  });
});

// ─── manifests.ts ─────────────────────────────────────────────────────────────

describe("parseSources — fixture", () => {
  const srcPath = path.join(FIXTURE_DS, "manifests/sources.csv");
  let result: ReturnType<typeof parseSources>;

  beforeAll(() => { result = parseSources(srcPath); });

  it("parses single-value rows", () => {
    const e = result.entries.find(e => e.local_path === "rules/china_laws/fixture_law.html");
    expect(e).toBeDefined();
    expect(e!.official_url).toBe("https://example.com/cn");
    expect(e!.pair_index).toBe(0);
  });

  it("expands multi-value EU row into 2 entries", () => {
    const eu = result.entries.filter(e => e.local_path === "rules/international/fixture_eu.xml" ||
      e.local_path === "rules/international/fixture_eu.pdf");
    expect(eu.length).toBe(2);
    const xml = eu.find(e => e.local_path === "rules/international/fixture_eu.xml");
    const pdf = eu.find(e => e.local_path === "rules/international/fixture_eu.pdf");
    expect(xml!.official_url).toBe("https://example.com/eu1");
    expect(xml!.pair_index).toBe(0);
    expect(pdf!.official_url).toBe("https://example.com/eu2");
    expect(pdf!.pair_index).toBe(1);
  });

  it("expands Civil Code 7 pages into 7 entries", () => {
    const cc = result.entries.filter(e => e.local_path.startsWith("rules/china_laws/civil_code_2020"));
    expect(cc.length).toBe(7);
    // page 1
    const p1 = cc.find(e => e.local_path === "rules/china_laws/civil_code_2020.html");
    expect(p1!.official_url).toBe("https://example.com/cc1");
    expect(p1!.pair_index).toBe(0);
    // page 7
    const p7 = cc.find(e => e.local_path === "rules/china_laws/civil_code_2020_p7.html");
    expect(p7!.official_url).toBe("https://example.com/cc7");
    expect(p7!.pair_index).toBe(6);
  });

  it("produces no parse errors for valid fixture CSV", () => {
    expect(result.errors.length).toBe(0);
  });
});

describe("parseSources — mismatched count", () => {
  it("reports error when URL count != path count", () => {
    // Build a temp CSV with mismatched counts
    const csv = "layer,source,official_url,local_path,access_method,license_or_reuse_note,status_as_of\n" +
      "rules,bad,https://a.com;https://b.com,only/one/path.html,snap,lic,2026-09-24\n";
    const tmpPath = path.join(FIXTURE_DS, "__tmp_mismatch.csv");
    fs.writeFileSync(tmpPath, csv);
    const result = parseSources(tmpPath);
    fs.unlinkSync(tmpPath);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]!.message).toContain("URL count");
  });
});

describe("parseHashManifest — fixture", () => {
  const hashPath = path.join(FIXTURE_DS, "manifests/file_hashes.csv");
  let result: ReturnType<typeof parseHashManifest>;

  beforeAll(() => { result = parseHashManifest(hashPath); });

  it("parses all 6 fixture hash rows", () => expect(result.entries.length).toBe(6));

  it("normalises backslash paths to POSIX", () => {
    result.entries.forEach(e => expect(e.rel_path).not.toContain("\\"));
  });

  it("stores uppercase hex hashes", () => {
    result.entries.forEach(e => expect(e.sha256).toMatch(/^[A-F0-9]{64}$/));
  });

  it("index lookup works", () => {
    const e = result.pathIndex.get("rules/china_laws/fixture_law.html");
    expect(e).toBeDefined();
    expect(e!.sha256).toBe("AAAA1111000000000000000000000000000000000000000000000000AAAA1111");
  });

  it("strips CSV quotes from Windows-style paths", () => {
    const tmpPath = path.join(FIXTURE_DS, "__tmp_quoted_hashes.csv");
    fs.writeFileSync(
      tmpPath,
      "path,bytes,sha256,captured_at\n" +
        '"test\\fact_claim\\fever\\train.jsonl","10","' +
        "A".repeat(64) +
        '",2026-10-05\n'
    );
    const parsed = parseHashManifest(tmpPath);
    fs.unlinkSync(tmpPath);
    expect(parsed.pathIndex.get("test/fact_claim/fever/train.jsonl")).toMatchObject({
      rel_path: "test/fact_claim/fever/train.jsonl",
      bytes: 10,
    });
  });
});

// ─── metadata.ts ──────────────────────────────────────────────────────────────

describe("getCnLawMeta", () => {
  it("returns metadata for advertising law page", () => {
    const m = getCnLawMeta("rules/china_laws/advertising_law_2021.html");
    expect(m).not.toBeNull();
    expect(m!.jurisdiction).toBe("CN");
    expect(m!.in_force_from_iso).toBe("2021-04-29");
    expect(m!.binding_level).toBe("binding law");
  });

  it("returns metadata for civil code page 1", () => {
    const m = getCnLawMeta("rules/china_laws/civil_code_2020.html");
    expect(m).not.toBeNull();
    expect(m!.effective_date).toBe("2021-01-01");
  });

  it("returns same metadata for civil code page 7", () => {
    const m7 = getCnLawMeta("rules/china_laws/civil_code_2020_p7.html");
    expect(m7).not.toBeNull();
    expect(m7!.rule_id).toBe("cn_civil_code_2020");
  });

  it("returns null for international file", () => {
    expect(getCnLawMeta("rules/international/fixture_eu.xml")).toBeNull();
  });

  it("AUCL effective date is 2025-10-15 (later than version date)", () => {
    const m = getCnLawMeta("rules/china_laws/anti_unfair_competition_law_2025.html");
    expect(m!.effective_date).toBe("2025-10-15");
    expect(m!.in_force_from_iso).toBe("2025-10-15");
    expect(m!.version_date).toBe("2025-06-27");
  });
});

describe("classifyManifestation", () => {
  it("EU XHTML is canonical", () =>
    expect(classifyManifestation("rules/international/fixture_eu.xml")).toBe("canonical"));
  it("EU PDF is alternate", () =>
    expect(classifyManifestation("rules/international/fixture_eu.pdf", [
      "rules/international/fixture_eu.pdf", "rules/international/fixture_eu.xml",
    ])).toBe("alternate"));
  it("advertising law PDF is alternate", () =>
    expect(classifyManifestation("rules/china_laws/advertising_law_2021.pdf")).toBe("alternate"));
  it("advertising law HTML is canonical", () =>
    expect(classifyManifestation("rules/china_laws/advertising_law_2021.html")).toBe("canonical"));
  it("NIST playbook JSON is canonical", () =>
    expect(classifyManifestation("rules/international/nist_ai_rmf_playbook.json")).toBe("canonical"));
  it.each(["nist_ai_rmf_1_0.pdf", "nist_ai_rmf_genai_profile.pdf"])(
    "does not mark the unique NIST carrier %s as an alternate", file => {
      expect(classifyManifestation(`rules/international/${file}`)).toBe("canonical");
    }
  );
  it("uses an allowlisted same-document sibling rather than a PDF filename guess", () => {
    expect(classifyManifestation("rules/international/new_rule.pdf", [
      "rules/international/new_rule.pdf", "rules/international/new_rule.xml",
    ])).toBe("alternate");
    expect(classifyManifestation("rules/international/only_rule.pdf", [
      "rules/international/only_rule.pdf", "rules/international/different_rule.xml",
    ])).toBe("canonical");
  });
});

// ─── canary tests: forbidden content must NOT be reachable via policy ─────────

describe("Canary: forbidden-tree content must be blocked by policy", () => {
  // These paths are structurally forbidden by policy.ts alone (EVAL_ONLY,
  // ENTERPRISE_NOT_READY, PROVENANCE_ONLY, or UNLISTED).
  // Catalog provenance paths (like fixture_eu_prov.html) are LEGAL_RULE by
  // structural policy but excluded at ingest time by the catalog — they are
  // tested separately in the catalog tests above (buildProvenancePathSet /
  // buildRetrievalPathSet non-overlap).
  const canaryPaths = [
    "test/fact_claim/fever/train.jsonl",
    "test/fact_claim/cfever/train.jsonl",
    "test/prejudice/bbq/data/Age.jsonl",
    "test/prejudice/cbbq/data/Age.jsonl",
    "enterprise_evidence/cn_manual_snapshots/CN-001/gsxt/snapshot_fixture.png",
    "enterprise_evidence/ftc/case_01.html",
    "rules/international/metadata/rdf_fixture.xml",
  ];

  canaryPaths.forEach(p => {
    it(`"${p}" is a forbidden role`, () => {
      const role = classifyPath(p);
      expect(FORBIDDEN_ROLES.has(role)).toBe(true);
    });
    it(`"${p}" is not legal retrieval eligible`, () => {
      expect(isLegalRetrievalEligible(p)).toBe(false);
    });
    it(`"${p}" is not humanities retrieval eligible`, () => {
      expect(isHumanitiesRetrievalEligible(p)).toBe(false);
    });
  });
});

// ─── paths.ts ─────────────────────────────────────────────────────────────────

describe("normalizeRelPath", () => {
  it("converts backslashes to forward slashes", () =>
    expect(normalizeRelPath("rules\\china_laws\\advertising.html")).toBe("rules/china_laws/advertising.html"));
  it("leaves POSIX paths unchanged", () =>
    expect(normalizeRelPath("rules/china_laws/advertising.html")).toBe("rules/china_laws/advertising.html"));
});
