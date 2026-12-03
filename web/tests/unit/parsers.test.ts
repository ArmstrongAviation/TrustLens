/**
 * M2 parser unit tests.
 *
 * Every parser is a pure function of (Buffer, ctx). These tests assert the
 * structural contract each parser must satisfy, and the governance-relevant
 * behaviours: editorial notes excluded, [Reserved] sections skipped, bibliographies
 * dropped, compiler excerpts flagged, and curated clauses marked curated.
 */

import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

import { resolveParser, PARSER_VERSION } from "@/ingestion/parsers";
import { parseCnLawHtml } from "@/ingestion/parsers/cnLawHtml";
import {
  parseCnSnapshotsMd,
  parseCuratedClauses,
} from "@/ingestion/parsers/cnSnapshotsMd";
import { parseEcfrXml } from "@/ingestion/parsers/ecfrXml";
import { parseEuXhtml } from "@/ingestion/parsers/euXhtml";
import { parseFormexXml } from "@/ingestion/parsers/formexXml";
import { parseNistPlaybookJson } from "@/ingestion/parsers/nistPlaybookJson";
import { parseUscHtml } from "@/ingestion/parsers/uscHtml";
import {
  isCompilerExcerpt,
  parseHumanitiesText,
  textIdFromPath,
} from "@/ingestion/parsers/humanitiesText";
import {
  flattenText,
  normalizeText,
  splitLongText,
} from "@/ingestion/parsers/text";

const FIX = path.resolve(__dirname, "../fixtures/parsers");
const DS_FIX = path.resolve(__dirname, "../fixtures/dataset");

function read(p: string): Buffer {
  return fs.readFileSync(p);
}

// ─── text helpers ─────────────────────────────────────────────────────────────

describe("text helpers", () => {
  it("normalizes NBSP, ideographic space and zero-width characters", () => {
    const input = "a b　c​d";
    expect(normalizeText(input)).toBe("a b cd");
  });

  it("preserves paragraph breaks but collapses runs of blank lines", () => {
    expect(normalizeText("a\n\n\n\nb")).toBe("a\n\nb");
  });

  it("flattenText removes newlines entirely", () => {
    expect(flattenText("a\n\nb\nc")).toBe("a b c");
  });

  it("splitLongText returns one chunk when the text already fits", () => {
    expect(splitLongText("short text", 100)).toEqual(["short text"]);
  });

  it("splitLongText respects the ceiling and loses no characters", () => {
    const unit = "这是一个测试句子。";
    const long = unit.repeat(400);
    const pieces = splitLongText(long, 200);
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(200);
    expect(pieces.join("").replace(/\s/g, "")).toBe(long.replace(/\s/g, ""));
  });

  it("splitLongText hard-splits a single oversized unit", () => {
    const pieces = splitLongText("x".repeat(500), 100);
    expect(pieces.length).toBe(5);
  });
});

// ─── parser registry ──────────────────────────────────────────────────────────

describe("parser registry routing", () => {
  const cases: Array<[string, string]> = [
    ["rules/china_laws/advertising_law_2021.html", "cnLawHtml"],
    ["rules/china_laws/civil_code_2020_p7.html", "cnLawHtml"],
    ["rules/china_laws/legal_clause_snapshots.md", "cnSnapshotsMd"],
    ["rules/international/ecfr_16_cfr_part_465.xml", "ecfrXml"],
    ["rules/international/uscode_15_usc_45_ftc_act_section5.html", "uscHtml"],
    ["rules/international/ftc_advertising_substantiation_policy.html", "ftcPolicyHtml"],
    ["rules/international/eu_ai_act_32024R1689.xml", "euXhtml"],
    ["rules/international/gdpr_32016R0679.xml", "euXhtml"],
    ["rules/international/eu_ai_act_formex/L_202401689EN.012401.fmx.xml", "formexXml"],
    ["rules/international/nist_ai_rmf_playbook.json", "nistPlaybookJson"],
    ["rules/international/nist_ai_rmf_1_0.pdf", "pdfPages"],
    ["humanities_aux/selected/china/A08_论语.txt", "humanitiesText"],
  ];

  for (const [p, expected] of cases) {
    it(`routes ${p} to ${expected}`, () => {
      expect(resolveParser(p)?.name).toBe(expected);
    });
  }

  it("accepts Windows-style separators", () => {
    expect(resolveParser("rules\\china_laws\\advertising_law_2021.html")?.name).toBe(
      "cnLawHtml"
    );
  });

  it("returns null for a path with no parser", () => {
    expect(resolveParser("manifests/sources.csv")).toBeNull();
    expect(resolveParser("humanities_aux/source_index.csv")).toBeNull();
  });

  it("exports a parser version used in kb_version derivation", () => {
    expect(PARSER_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

// ─── CN law HTML ──────────────────────────────────────────────────────────────

describe("parseCnLawHtml", () => {
  const buf = read(path.join(DS_FIX, "rules/china_laws/fixture_law.html"));
  const doc = parseCnLawHtml(buf, { rel_path: "rules/china_laws/fixture_law.html" });

  it("extracts one chunk per article", () => {
    expect(doc.chunks.length).toBe(3);
  });

  it("derives provision keys from Chinese ordinals", () => {
    expect(doc.chunks.map((c) => c.provision_key)).toEqual(["art-1", "art-2", "art-3"]);
  });

  it("keeps the verbatim locator", () => {
    expect(doc.chunks[0]!.locator).toBe("第一条");
  });

  it("strips the article marker from the body but keeps the text", () => {
    expect(doc.chunks[0]!.text_original).toBe("本法适用于测试场景。");
    expect(doc.chunks[2]!.text_original).toContain("国家级");
  });

  it("reads the document title", () => {
    expect(doc.title).toBe("测试法");
  });

  it("reports the html manifestation label", () => {
    expect(doc.manifestation_label).toBe("html");
  });

  it("drops front matter before the first article", () => {
    const html = `<html><head><title>T</title></head><body>
      <p>你的位置：首页 &gt; 政务</p>
      <p>目　　录</p>
      <p>第一章　总　　则</p>
      <p>第一条　正文内容在这里，长度足够通过最小长度检查。</p>
    </body></html>`;
    const d = parseCnLawHtml(Buffer.from(html, "utf8"), { rel_path: "rules/china_laws/x.html" });
    expect(d.chunks.length).toBe(1);
    expect(d.chunks[0]!.text_original).not.toContain("目");
    expect(d.chunks[0]!.text_original).not.toContain("首页");
  });

  it("appends continuation paragraphs (款) to the open article", () => {
    const html = `<html><body>
      <p>第四条　广告不得含有虚假或者引人误解的内容。</p>
      <p>广告主应当对广告内容的真实性负责。</p>
      <p>第五条　从事广告活动应当遵守法律法规。</p>
    </body></html>`;
    const d = parseCnLawHtml(Buffer.from(html, "utf8"), { rel_path: "rules/china_laws/x.html" });
    expect(d.chunks.length).toBe(2);
    expect(d.chunks[0]!.text_original).toContain("真实性负责");
    expect(d.chunks[1]!.provision_key).toBe("art-5");
  });

  it("splits several articles that share one block", () => {
    // A bare <td> outside a <table> is dropped by the HTML parser, so the fixture
    // uses a well-formed table — the layout these pages actually use.
    const html = `<html><body><table><tbody><tr><td>第一条　第一条的正文内容足够长。第二条　第二条的正文内容也足够长。</td></tr></tbody></table></body></html>`;
    const d = parseCnLawHtml(Buffer.from(html, "utf8"), { rel_path: "rules/china_laws/x.html" });
    expect(d.chunks.map((c) => c.provision_key)).toEqual(["art-1", "art-2"]);
  });

  it("warns when no articles are found", () => {
    const d = parseCnLawHtml(Buffer.from("<html><body><p>no articles here</p></body></html>", "utf8"), {
      rel_path: "rules/china_laws/x.html",
    });
    expect(d.chunks).toHaveLength(0);
    expect(d.warnings.join(" ")).toMatch(/No 第X条 articles/);
  });
});

// ─── Curated snapshots ────────────────────────────────────────────────────────

describe("parseCuratedClauses", () => {
  const md = fs.readFileSync(path.join(FIX, "snapshots.md"), "utf8");
  const { clauses, warnings } = parseCuratedClauses(md);

  it("extracts one clause per ### heading that has a quoted body", () => {
    expect(clauses.length).toBe(3);
  });

  it("attributes each clause to its law section", () => {
    expect(clauses[0]!.law_title).toBe("中华人民共和国广告法");
    expect(clauses[2]!.law_title).toBe("中华人民共和国反不正当竞争法");
  });

  it("normalises the provision key from the heading", () => {
    expect(clauses.map((c) => c.provision_key)).toEqual(["art-3", "art-28", "art-9"]);
  });

  it("keeps multi-paragraph quotes intact", () => {
    expect(clauses[1]!.text_original).toContain("构成虚假广告");
    expect(clauses[1]!.text_original).toContain("（一）商品或者服务不存在的；");
  });

  it("does not index metadata bullets (URLs, hashes)", () => {
    for (const c of clauses) {
      expect(c.text_original).not.toContain("SHA-256");
      expect(c.text_original).not.toContain("https://");
    }
  });

  it("warns about a heading with no quoted body instead of inventing text", () => {
    expect(warnings.join(" ")).toMatch(/第九十九条/);
  });

  it("marks every chunk curated when parsed as a document", () => {
    const doc = parseCnSnapshotsMd(Buffer.from(md, "utf8"), {
      rel_path: "rules/china_laws/legal_clause_snapshots.md",
    });
    expect(doc.chunks.length).toBeGreaterThan(0);
    for (const c of doc.chunks) expect(c.curated).toBe(true);
  });
});

// ─── eCFR XML ─────────────────────────────────────────────────────────────────

describe("parseEcfrXml", () => {
  const doc = parseEcfrXml(read(path.join(FIX, "ecfr_part.xml")), {
    rel_path: "rules/international/ecfr_16_cfr_part_465.xml",
  });

  it("extracts the part title from DIV5 HEAD", () => {
    expect(doc.title).toContain("PART 465");
  });

  it("uses the section number for the provision key", () => {
    const keys = doc.chunks.map((c) => c.provision_key);
    expect(keys).toContain("sec-465.1");
    expect(keys).toContain("sec-465.4");
  });

  it("skips [Reserved] sections", () => {
    expect(doc.chunks.map((c) => c.provision_key)).not.toContain("sec-465.3");
    expect(doc.warnings.join(" ")).toMatch(/\[Reserved\]/);
  });

  it("keeps inline emphasis text in the body", () => {
    const s1 = doc.chunks.find((c) => c.provision_key === "sec-465.1")!;
    expect(s1.text_original).toContain("Business");
    expect(s1.text_original).toContain("Consumer review");
  });

  it("indexes the Authority and Source notes separately", () => {
    const keys = doc.chunks.map((c) => c.provision_key);
    expect(keys).toContain("auth");
    expect(keys).toContain("source-note");
  });

  it("reports the xml manifestation label", () => {
    expect(doc.manifestation_label).toBe("xml");
  });
});

// ─── EU XHTML ─────────────────────────────────────────────────────────────────

describe("parseEuXhtml", () => {
  const doc = parseEuXhtml(read(path.join(DS_FIX, "rules/international/fixture_eu.xml")), {
    rel_path: "rules/international/fixture_eu.xml",
  });

  it("extracts articles by ELI container id", () => {
    expect(doc.chunks.map((c) => c.provision_key)).toEqual(["art-1", "art-5"]);
  });

  it("keeps the article heading in the locator", () => {
    expect(doc.chunks[0]!.locator).toContain("Article 1");
  });

  it("does not put the heading inside the body text", () => {
    expect(doc.chunks[0]!.text_original).not.toMatch(/^Article 1/);
    expect(doc.chunks[0]!.text_original).toContain("FIXTURE_EU_XML");
  });

  it("reports extraction counts as a warning line", () => {
    expect(doc.warnings.join(" ")).toMatch(/2 article\(s\)/);
  });

  it("extracts recitals and strips the leading number cell", () => {
    const html = `<html><body>
      <div class="eli-subdivision" id="rct_1"><p class="oj-normal">(1)</p>
      <p class="oj-normal">This fixture recital explains the purpose of the regulation at sufficient length.</p></div>
    </body></html>`;
    const d = parseEuXhtml(Buffer.from(html, "utf8"), { rel_path: "rules/international/x.xml" });
    const rct = d.chunks.find((c) => c.provision_key === "rct-1");
    expect(rct).toBeDefined();
    expect(rct!.text_original.startsWith("(1)")).toBe(false);
    expect(rct!.locator).toBe("Recital (1)");
  });

  it("drops footnote reference superscripts", () => {
    const html = `<html><body><div id="art_9"><p class="oj-ti-art">Article 9</p>
      <p class="oj-normal">Body text with a footnote marker<span class="oj-super oj-note-tag">7</span> inside it for the fixture.</p>
    </div></body></html>`;
    const d = parseEuXhtml(Buffer.from(html, "utf8"), { rel_path: "rules/international/x.xml" });
    expect(d.chunks[0]!.text_original).not.toMatch(/7/);
  });

  it("warns when no articles are present", () => {
    const d = parseEuXhtml(Buffer.from("<html><body><p>nothing</p></body></html>", "utf8"), {
      rel_path: "rules/international/x.xml",
    });
    expect(d.warnings.join(" ")).toMatch(/No articles/);
  });
});

// ─── Formex ───────────────────────────────────────────────────────────────────

describe("parseFormexXml", () => {
  it("parses an ANNEX instance with GR.SEQ groups", () => {
    const doc = parseFormexXml(read(path.join(FIX, "formex_annex.fmx.xml")), {
      rel_path: "rules/international/eu_ai_act_formex/L_202401689EN.012401.fmx.xml",
    });
    expect(doc.chunks.length).toBeGreaterThan(0);
    expect(doc.title).toContain("ANNEX I");
    expect(doc.chunks[0]!.provision_key).toBe("anx-i");
    expect(doc.chunks[0]!.text_original).toContain("FIXTURE_FORMEX_ANNEX");
    expect(doc.manifestation_label).toBe("fmx");
  });

  it("keeps the NP item numbers in the body", () => {
    const doc = parseFormexXml(read(path.join(FIX, "formex_annex.fmx.xml")), {
      rel_path: "rules/international/eu_ai_act_formex/L_202401689EN.012401.fmx.xml",
    });
    expect(doc.chunks[0]!.text_original).toMatch(/1\./);
    expect(doc.chunks[0]!.text_original).toMatch(/2\./);
  });

  it("parses an ACT instance: articles under ENACTING.TERMS", () => {
    const doc = parseFormexXml(read(path.join(FIX, "formex_act.fmx.xml")), {
      rel_path: "rules/international/eu_ai_act_formex/L_202401689EN.000101.fmx.xml",
    });
    const keys = doc.chunks.map((c) => c.provision_key);
    expect(keys).toContain("art-1");
    expect(keys).toContain("art-50");
  });

  it("keeps the article subtitle in the ACT locator", () => {
    const doc = parseFormexXml(read(path.join(FIX, "formex_act.fmx.xml")), {
      rel_path: "rules/international/eu_ai_act_formex/L_202401689EN.000101.fmx.xml",
    });
    const art50 = doc.chunks.find((c) => c.provision_key === "art-50")!;
    expect(art50.locator).toContain("Article 50");
    expect(art50.locator).toContain("Transparency obligations");
  });

  it("parses ACT recitals from GR.CONSID", () => {
    const doc = parseFormexXml(read(path.join(FIX, "formex_act.fmx.xml")), {
      rel_path: "rules/international/eu_ai_act_formex/L_202401689EN.000101.fmx.xml",
    });
    const rct = doc.chunks.find((c) => c.provision_key === "rct-1");
    expect(rct).toBeDefined();
    expect(rct!.text_original).toContain("FIXTURE_FORMEX_RECITAL");
    expect(doc.warnings.join(" ")).toMatch(/2 recital\(s\)/);
  });

  it("keeps numbered paragraph markers in ACT article bodies", () => {
    const doc = parseFormexXml(read(path.join(FIX, "formex_act.fmx.xml")), {
      rel_path: "rules/international/eu_ai_act_formex/L_202401689EN.000101.fmx.xml",
    });
    const art1 = doc.chunks.find((c) => c.provision_key === "art-1")!;
    expect(art1.text_original).toMatch(/1\./);
    expect(art1.text_original).toContain("FIXTURE_FORMEX_ART1");
  });
});

// ─── USC HTML ─────────────────────────────────────────────────────────────────

describe("parseUscHtml", () => {
  const doc = parseUscHtml(read(path.join(FIX, "usc_section.html")), {
    rel_path: "rules/international/uscode_15_usc_45_ftc_act_section5.html",
  });

  it("extracts one chunk per statutory subsection", () => {
    expect(doc.chunks.length).toBe(2);
  });

  it("builds USC-style provision keys and locators", () => {
    expect(doc.chunks.map((c) => c.provision_key)).toEqual(["sec-45.a", "sec-45.b"]);
    expect(doc.chunks[0]!.locator).toBe("15 U.S.C. § 45(a)");
  });

  it("excludes editorial sourcecredit and notes fields", () => {
    const all = doc.chunks.map((c) => c.text_original).join("\n");
    expect(all).not.toContain("EDITORIAL NOTE FIXTURE");
    expect(all).not.toContain("AMENDMENT NOTE FIXTURE");
  });

  it("keeps the statutory body text", () => {
    expect(doc.chunks[0]!.text_original).toContain("hereby declared unlawful");
    expect(doc.chunks[1]!.text_original).toContain("issue a complaint");
  });

  it("drops GovInfo PDFPage comments from the text", () => {
    const all = doc.chunks.map((c) => c.text_original).join("\n");
    expect(all).not.toContain("PDFPage");
  });

  it("reads the section heading as the title", () => {
    expect(doc.title).toContain("Unfair methods of competition");
  });
});

// ─── NIST playbook ────────────────────────────────────────────────────────────

describe("parseNistPlaybookJson", () => {
  const doc = parseNistPlaybookJson(read(path.join(FIX, "nist_playbook.json")), {
    rel_path: "rules/international/nist_ai_rmf_playbook.json",
  });

  it("creates one chunk per titled entry", () => {
    expect(doc.chunks.map((c) => c.provision_key)).toEqual(["govern-1.1", "map-1.1"]);
  });

  it("includes the category in the locator", () => {
    expect(doc.chunks[0]!.locator).toBe("GOVERN 1.1 (GOVERN-1)");
  });

  it("merges description, about, actions and documentation sections", () => {
    const t = doc.chunks[0]!.text_original;
    expect(t).toContain("Legal and regulatory requirements");
    expect(t).toContain("About:");
    expect(t).toContain("Suggested actions:");
    expect(t).toContain("Documentation:");
  });

  it("drops the section_ref bibliography", () => {
    const all = doc.chunks.map((c) => c.text_original).join("\n");
    expect(all).not.toContain("FIXTURE_BIBLIOGRAPHY_MUST_NOT_BE_INDEXED");
    expect(all).not.toContain("example.invalid");
    expect(doc.warnings.join(" ")).toMatch(/section_ref bibliography dropped/);
  });

  it("skips entries with no title", () => {
    expect(doc.chunks).toHaveLength(2);
    expect(doc.warnings.join(" ")).toMatch(/Skipped 1 entr/);
  });

  it("returns a warning rather than throwing on malformed JSON", () => {
    const d = parseNistPlaybookJson(Buffer.from("{ not json", "utf8"), {
      rel_path: "rules/international/nist_ai_rmf_playbook.json",
    });
    expect(d.chunks).toHaveLength(0);
    expect(d.warnings.join(" ")).toMatch(/JSON parse failed/);
  });

  it("returns a warning when the root is not an array", () => {
    const d = parseNistPlaybookJson(Buffer.from('{"a":1}', "utf8"), {
      rel_path: "rules/international/nist_ai_rmf_playbook.json",
    });
    expect(d.warnings.join(" ")).toMatch(/not an array/);
  });
});

// ─── Humanities ───────────────────────────────────────────────────────────────

describe("parseHumanitiesText", () => {
  it("derives the catalogue id from the filename", () => {
    expect(textIdFromPath("humanities_aux/selected/china/A08_论语.txt")).toBe("A08");
    expect(textIdFromPath("humanities_aux/selected/foreign/C21_非洲_乌班图_信任摘录.txt")).toBe("C21");
    expect(textIdFromPath("humanities_aux/selected/x/noid.txt")).toBeNull();
  });

  it("flags C21 and C23 as compiler excerpts, not primary texts", () => {
    expect(isCompilerExcerpt("humanities_aux/selected/foreign/C21_非洲_乌班图_信任摘录.txt")).toBe(true);
    expect(isCompilerExcerpt("humanities_aux/selected/foreign/C23_伊斯兰_圣训_诚实信任摘录.txt")).toBe(true);
    expect(isCompilerExcerpt("humanities_aux/selected/china/A08_论语.txt")).toBe(false);
  });

  it("marks compiler-excerpt chunks with is_compiler_commentary", () => {
    const text = "摘录内容。".repeat(40);
    const doc = parseHumanitiesText(Buffer.from(text, "utf8"), {
      rel_path: "humanities_aux/selected/foreign/C21_非洲_乌班图_信任摘录.txt",
    });
    expect(doc.chunks.length).toBeGreaterThan(0);
    for (const c of doc.chunks) expect(c.is_compiler_commentary).toBe(true);
    expect(doc.warnings.join(" ")).toMatch(/Compiler excerpt/);
  });

  it("leaves primary texts unflagged", () => {
    const doc = parseHumanitiesText(Buffer.from("子曰：学而时习之。".repeat(40), "utf8"), {
      rel_path: "humanities_aux/selected/china/A08_论语.txt",
    });
    for (const c of doc.chunks) expect(c.is_compiler_commentary).toBe(false);
  });

  it("numbers segments sequentially with the catalogue id", () => {
    const doc = parseHumanitiesText(Buffer.from("段落内容。".repeat(400), "utf8"), {
      rel_path: "humanities_aux/selected/china/A08_论语.txt",
    });
    expect(doc.chunks.length).toBeGreaterThan(1);
    expect(doc.chunks[0]!.provision_key).toBe("seg-1");
    expect(doc.chunks[0]!.locator).toBe("A08 §1");
  });

  it("strips Project Gutenberg header and footer boilerplate", () => {
    const body = "Real translated body text for the fixture. ".repeat(30);
    const raw =
      "Gutenberg front matter that must be dropped.\n" +
      "*** START OF THE PROJECT GUTENBERG EBOOK FIXTURE ***\n" +
      body +
      "\n*** END OF THE PROJECT GUTENBERG EBOOK FIXTURE ***\n" +
      "License text that must be dropped.";
    const doc = parseHumanitiesText(Buffer.from(raw, "utf8"), {
      rel_path: "humanities_aux/selected/foreign/C02_x.txt",
    });
    const all = doc.chunks.map((c) => c.text_original).join("\n");
    expect(all).not.toContain("front matter");
    expect(all).not.toContain("License text");
    expect(all).toContain("Real translated body text");
    expect(doc.warnings.join(" ")).toMatch(/Stripped Project Gutenberg header/);
  });

  it("returns no chunks for an empty file", () => {
    const doc = parseHumanitiesText(Buffer.from("   ", "utf8"), {
      rel_path: "humanities_aux/selected/china/A08_论语.txt",
    });
    expect(doc.chunks).toHaveLength(0);
    expect(doc.warnings.join(" ")).toMatch(/no extractable text/);
  });

  it("reports the txt manifestation label", () => {
    const doc = parseHumanitiesText(Buffer.from("内容。".repeat(40), "utf8"), {
      rel_path: "humanities_aux/selected/china/A08_论语.txt",
    });
    expect(doc.manifestation_label).toBe("txt");
  });
});

// ─── Cross-parser invariants ──────────────────────────────────────────────────

describe("parser invariants", () => {
  const docs = [
    parseCnLawHtml(read(path.join(DS_FIX, "rules/china_laws/fixture_law.html")), {
      rel_path: "rules/china_laws/fixture_law.html",
    }),
    parseEcfrXml(read(path.join(FIX, "ecfr_part.xml")), {
      rel_path: "rules/international/ecfr_16_cfr_part_465.xml",
    }),
    parseUscHtml(read(path.join(FIX, "usc_section.html")), {
      rel_path: "rules/international/uscode_15_usc_45_ftc_act_section5.html",
    }),
    parseNistPlaybookJson(read(path.join(FIX, "nist_playbook.json")), {
      rel_path: "rules/international/nist_ai_rmf_playbook.json",
    }),
    parseFormexXml(read(path.join(FIX, "formex_act.fmx.xml")), {
      rel_path: "rules/international/eu_ai_act_formex/L_202401689EN.000101.fmx.xml",
    }),
  ];

  it("every chunk has non-empty text", () => {
    for (const d of docs) {
      for (const c of d.chunks) expect(c.text_original.trim().length).toBeGreaterThan(0);
    }
  });

  it("no chunk text contains raw HTML or XML tags", () => {
    for (const d of docs) {
      for (const c of d.chunks) {
        expect(c.text_original).not.toMatch(/<\/?(p|div|span|P|DIV8|TXT|ALINEA)\b/);
      }
    }
  });

  it("every parser stamps its name and version", () => {
    for (const d of docs) {
      expect(d.parser).toMatch(/^[a-zA-Z]+@\d+\.\d+\.\d+$/);
    }
  });

  it("every parser echoes the rel_path it was given", () => {
    for (const d of docs) expect(d.rel_path.length).toBeGreaterThan(0);
  });

  it("parsers do not mutate the input buffer", () => {
    const original = read(path.join(FIX, "usc_section.html"));
    const copy = Buffer.from(original);
    parseUscHtml(original, { rel_path: "rules/international/uscode_15_usc_45_ftc_act_section5.html" });
    expect(original.equals(copy)).toBe(true);
  });
});
