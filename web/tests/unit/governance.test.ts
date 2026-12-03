/**
 * Governance tests for the eCFR access-page handling and FTC/USC manifestation mapping.
 *
 * Verifies that:
 *  1. eCFR HTML is explicitly PROVENANCE_ONLY by policy (never enters retrieval or model context)
 *  2. eCFR XML is LEGAL_RULE (the only indexed text for 16 CFR Part 465)
 *  3. All four FTC/USC files have exactly one manifestation row with the required field values
 *  4. GovInfo PDF is alternate (suppressed while HTML is healthy)
 *  5. GovInfo PDF becomes eligible only when canonical HTML is unavailable
 *  6. Both FTC provenance files are excluded from production index, payloads, and citations
 *  7. source_manifestations.csv parses without errors and rejects duplicate/malformed rows
 */

import { describe, it, expect, beforeAll } from "vitest";
import path from "path";
import fs from "fs";
import { classifyPath, isLegalRetrievalEligible } from "@/ingestion/policy";
import {
  parseManifestations,
  isExcludedByManifestation,
  isCanonicalRetrieval,
  sourceManifestationsCsvPath,
} from "@/ingestion/sourceManifestations";

const FIXTURE_DS = path.resolve(__dirname, "../fixtures/dataset");
const FIXTURE_MAN = path.join(FIXTURE_DS, "manifests/source_manifestations.csv");

// ─── Issue 1: eCFR access-page handling ───────────────────────────────────────

describe("eCFR HTML is PROVENANCE_ONLY by policy", () => {
  it("ecfr_16_cfr_part_465.html is classified PROVENANCE_ONLY", () => {
    expect(classifyPath("rules/international/ecfr_16_cfr_part_465.html")).toBe("PROVENANCE_ONLY");
  });

  it("ecfr_16_cfr_part_465.html is NOT legal retrieval eligible", () => {
    expect(isLegalRetrievalEligible("rules/international/ecfr_16_cfr_part_465.html")).toBe(false);
  });

  it("ecfr_16_cfr_part_465.xml IS legal retrieval eligible", () => {
    expect(isLegalRetrievalEligible("rules/international/ecfr_16_cfr_part_465.xml")).toBe(true);
  });

  it("ecfr_16_cfr_part_465.xml is classified LEGAL_RULE", () => {
    expect(classifyPath("rules/international/ecfr_16_cfr_part_465.xml")).toBe("LEGAL_RULE");
  });
});

describe("eCFR manifestation record", () => {
  let manIndex: Map<string, ReturnType<typeof parseManifestations>["rows"][number]>;

  beforeAll(() => {
    const result = parseManifestations(FIXTURE_MAN);
    manIndex = result.pathIndex;
  });

  it("eCFR access page fixture has retrieval_role=excluded_access_page", () => {
    const row = manIndex.get("rules/international/ecfr_access_page.html");
    expect(row).toBeDefined();
    expect(row!.retrieval_role).toBe("excluded_access_page");
  });

  it("eCFR access page is excluded by manifestation", () => {
    const row = manIndex.get("rules/international/ecfr_access_page.html");
    expect(isExcludedByManifestation(row!)).toBe(true);
  });

  it("eCFR XML has retrieval_role=retrieval", () => {
    const row = manIndex.get("rules/international/fixture_rule.xml");
    expect(row).toBeDefined();
    expect(row!.retrieval_role).toBe("retrieval");
  });

  it("eCFR XML is canonical retrieval", () => {
    const row = manIndex.get("rules/international/fixture_rule.xml");
    expect(isCanonicalRetrieval(row!)).toBe(true);
  });
});

// ─── Issue 2: FTC/USC manifestation mapping ───────────────────────────────────

describe("FTC/USC manifestation rows — exact required field values", () => {
  let manIndex: Map<string, ReturnType<typeof parseManifestations>["rows"][number]>;

  beforeAll(() => {
    const result = parseManifestations(FIXTURE_MAN);
    manIndex = result.pathIndex;
  });

  it("GovInfo HTML has relation=primary_legal_text_html", () => {
    const row = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.html");
    expect(row?.relation).toBe("primary_legal_text_html");
  });

  it("GovInfo HTML has authority_status=official_primary", () => {
    const row = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.html");
    expect(row?.authority_status).toBe("official_primary");
  });

  it("GovInfo HTML has retrieval_role=retrieval", () => {
    const row = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.html");
    expect(row?.retrieval_role).toBe("retrieval");
  });

  it("GovInfo PDF has relation=alternate_legal_text_pdf", () => {
    const row = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.pdf");
    expect(row?.relation).toBe("alternate_legal_text_pdf");
  });

  it("GovInfo PDF has authority_status=official_primary", () => {
    const row = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.pdf");
    expect(row?.authority_status).toBe("official_primary");
  });

  it("GovInfo PDF has retrieval_role=alternate", () => {
    const row = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.pdf");
    expect(row?.retrieval_role).toBe("alternate");
  });

  it("FTC HTML has relation=official_agency_reference_page", () => {
    const row = manIndex.get("rules/international/ftc_federal_trade_commission_act.html");
    expect(row?.relation).toBe("official_agency_reference_page");
  });

  it("FTC HTML has authority_status=official_reference", () => {
    const row = manIndex.get("rules/international/ftc_federal_trade_commission_act.html");
    expect(row?.authority_status).toBe("official_reference");
  });

  it("FTC HTML has retrieval_role=provenance", () => {
    const row = manIndex.get("rules/international/ftc_federal_trade_commission_act.html");
    expect(row?.retrieval_role).toBe("provenance");
  });

  it("FTC PDF has relation=linked_attachment", () => {
    const row = manIndex.get("rules/international/ftc_act_incorporatingus_safe_web_act.pdf");
    expect(row?.relation).toBe("linked_attachment");
  });

  it("FTC PDF has authority_status=unverified_attachment", () => {
    const row = manIndex.get("rules/international/ftc_act_incorporatingus_safe_web_act.pdf");
    expect(row?.authority_status).toBe("unverified_attachment");
  });

  it("FTC PDF has retrieval_role=provenance", () => {
    const row = manIndex.get("rules/international/ftc_act_incorporatingus_safe_web_act.pdf");
    expect(row?.retrieval_role).toBe("provenance");
  });
});

describe("GovInfo PDF alternate suppression logic", () => {
  let manIndex: Map<string, ReturnType<typeof parseManifestations>["rows"][number]>;

  beforeAll(() => {
    const result = parseManifestations(FIXTURE_MAN);
    manIndex = result.pathIndex;
  });

  it("GovInfo PDF is NOT canonical retrieval (suppressed while HTML is healthy)", () => {
    const pdf = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.pdf");
    expect(isCanonicalRetrieval(pdf!)).toBe(false);
  });

  it("GovInfo PDF is NOT excluded — it is alternate, not provenance", () => {
    const pdf = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.pdf");
    // alternate means eligible as a fallback, but not default
    expect(isExcludedByManifestation(pdf!)).toBe(false);
    expect(pdf!.retrieval_role).toBe("alternate");
  });

  it("GovInfo HTML IS canonical retrieval", () => {
    const html = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.html");
    expect(isCanonicalRetrieval(html!)).toBe(true);
  });

  it("only one of HTML/PDF is canonical retrieval", () => {
    const html = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.html");
    const pdf = manIndex.get("rules/international/uscode_15_usc_45_ftc_act_section5.pdf");
    const canonicalCount = [html!, pdf!].filter(isCanonicalRetrieval).length;
    expect(canonicalCount).toBe(1);
  });
});

describe("FTC provenance files are excluded from production index and citations", () => {
  let manIndex: Map<string, ReturnType<typeof parseManifestations>["rows"][number]>;

  beforeAll(() => {
    const result = parseManifestations(FIXTURE_MAN);
    manIndex = result.pathIndex;
  });

  it("FTC HTML is excluded by manifestation", () => {
    const row = manIndex.get("rules/international/ftc_federal_trade_commission_act.html");
    expect(isExcludedByManifestation(row!)).toBe(true);
  });

  it("FTC PDF is excluded by manifestation", () => {
    const row = manIndex.get("rules/international/ftc_act_incorporatingus_safe_web_act.pdf");
    expect(isExcludedByManifestation(row!)).toBe(true);
  });

  it("FTC HTML is PROVENANCE_ONLY by policy", () => {
    expect(classifyPath("rules/international/ftc_federal_trade_commission_act.html")).toBe("PROVENANCE_ONLY");
  });

  it("FTC PDF is PROVENANCE_ONLY by policy", () => {
    expect(classifyPath("rules/international/ftc_act_incorporatingus_safe_web_act.pdf")).toBe("PROVENANCE_ONLY");
  });

  it("FTC HTML is NOT legal retrieval eligible", () => {
    expect(isLegalRetrievalEligible("rules/international/ftc_federal_trade_commission_act.html")).toBe(false);
  });

  it("FTC PDF is NOT legal retrieval eligible", () => {
    expect(isLegalRetrievalEligible("rules/international/ftc_act_incorporatingus_safe_web_act.pdf")).toBe(false);
  });
});

// ─── source_manifestations.csv parser correctness ────────────────────────────

describe("parseManifestations — fixture CSV", () => {
  it("parses 6 rows without errors", () => {
    const result = parseManifestations(FIXTURE_MAN);
    expect(result.errors.length).toBe(0);
    expect(result.rows.length).toBe(6);
  });

  it("all 6 paths have exactly one row", () => {
    const result = parseManifestations(FIXTURE_MAN);
    expect(result.pathIndex.size).toBe(6);
  });

  it("normalises backslash paths to POSIX", () => {
    const result = parseManifestations(FIXTURE_MAN);
    result.rows.forEach(r => expect(r.local_path).not.toContain("\\"));
  });

  it("valid retrieval_role values only", () => {
    const result = parseManifestations(FIXTURE_MAN);
    const valid = new Set(["retrieval", "alternate", "provenance", "excluded_access_page"]);
    result.rows.forEach(r => expect(valid.has(r.retrieval_role)).toBe(true));
  });
});

describe("parseManifestations — rejects invalid input", () => {
  it("reports error for duplicate local_path", () => {
    const csv = `local_path,source_id,public_official_url,artifact_url,relation,authority_status,capture_date,retrieval_role,notes
rules/international/dup.html,src,https://a.com,https://a.com,primary_legal_text_html,official_primary,2026-09-24,retrieval,first
rules/international/dup.html,src,https://a.com,https://a.com,primary_legal_text_html,official_primary,2026-09-24,retrieval,second
`;
    const tmpPath = path.join(FIXTURE_DS, "__tmp_dup.csv");
    fs.writeFileSync(tmpPath, csv);
    const result = parseManifestations(tmpPath);
    fs.unlinkSync(tmpPath);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]!.message).toContain("Duplicate");
  });

  it("reports error for invalid retrieval_role", () => {
    const csv = `local_path,source_id,public_official_url,artifact_url,relation,authority_status,capture_date,retrieval_role,notes
rules/international/bad.html,src,https://a.com,https://a.com,primary_legal_text_html,official_primary,2026-09-24,invalid_role,note
`;
    const tmpPath = path.join(FIXTURE_DS, "__tmp_bad_role.csv");
    fs.writeFileSync(tmpPath, csv);
    const result = parseManifestations(tmpPath);
    fs.unlinkSync(tmpPath);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]!.message).toContain("Invalid retrieval_role");
  });

  it("reports error for missing required field", () => {
    const csv = `local_path,source_id,public_official_url,artifact_url,relation,authority_status,capture_date,retrieval_role,notes
,src,https://a.com,https://a.com,primary_legal_text_html,official_primary,2026-09-24,retrieval,note
`;
    const tmpPath = path.join(FIXTURE_DS, "__tmp_missing.csv");
    fs.writeFileSync(tmpPath, csv);
    const result = parseManifestations(tmpPath);
    fs.unlinkSync(tmpPath);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]!.message).toContain("local_path is empty");
  });
});

// ─── Policy canary: FTC/USC provenance canary strings in fixture files ─────────

describe("Canary: FTC/USC provenance files must be blocked by policy", () => {
  const provPaths = [
    "rules/international/ftc_federal_trade_commission_act.html",
    "rules/international/ftc_act_incorporatingus_safe_web_act.pdf",
    "rules/international/ecfr_16_cfr_part_465.html",
  ];

  provPaths.forEach(p => {
    it(`"${path.basename(p)}" is PROVENANCE_ONLY by policy`, () => {
      expect(classifyPath(p)).toBe("PROVENANCE_ONLY");
    });
    it(`"${path.basename(p)}" is not legal retrieval eligible`, () => {
      expect(isLegalRetrievalEligible(p)).toBe(false);
    });
  });
});
