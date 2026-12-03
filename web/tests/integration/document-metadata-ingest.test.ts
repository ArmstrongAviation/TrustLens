/** Real, isolated ingest regressions for carrier metadata and curated support. */
import { describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { runIngest } from "@/ingestion/pipeline";
import type { DocumentMetadataRow } from "@/ingestion/db";

const FIXTURE_DS = path.resolve(__dirname, "../fixtures/dataset");
const TEMP_PREFIX = "trustlens-document-metadata-ingest-";
const RULE_PATH = "rules/international/fixture_rule.xml";
const RULE_DOCUMENT = "us_fixture_rule__fixture_rule__xml";
const MANIFEST_CSV = "manifests/source_manifestations.csv";
const CIVIL_PATH = "rules/china_laws/civil_code_2020.html";
const CURATED_DOCUMENT = "cn_civil_code_2020__curated";
const SNAPSHOTS_PATH = "rules/china_laws/legal_clause_snapshots.md";
const PDF_PATH = "rules/international/fixture_only.pdf";
const PDF_DOCUMENT = "fixture_only_pdf__fixture_only__pdf";

async function withFixtureDataset(
  work: (dataRoot: string, tempRoot: string) => Promise<void>
): Promise<void> {
  const tempParent = path.resolve(os.tmpdir());
  const tempRoot = fs.mkdtempSync(path.join(tempParent, TEMP_PREFIX));
  try {
    const dataRoot = path.join(tempRoot, "dataset");
    fs.cpSync(FIXTURE_DS, dataRoot, { recursive: true });
    await work(dataRoot, tempRoot);
  } finally {
    // Delete only the exact mkdtemp return value, after checking its boundary.
    const target = path.resolve(tempRoot);
    if (target !== tempRoot || path.dirname(target) !== tempParent ||
        !path.basename(target).startsWith(TEMP_PREFIX)) {
      throw new Error(`Refusing cleanup outside the test temporary directory: ${target}`);
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

function readIndex(dbPath: string) {
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    return {
      kbVersion: String(db.prepare("SELECT value FROM kb_meta WHERE key = 'kb_version'").get()!.value),
      sources: db.prepare("SELECT source_id, document_id FROM sources ORDER BY source_id").all(),
      documents: db.prepare("SELECT * FROM document_metadata ORDER BY document_id").all(),
      chunks: db.prepare(`
        SELECT chunk_id, document_id, source_id, provision_key, locator, text_original, curated
        FROM chunks ORDER BY chunk_id
      `).all(),
      missingMetadata: db.prepare(`
        SELECT COUNT(*) AS count FROM chunks c
        LEFT JOIN document_metadata dm
          ON dm.document_id = c.document_id AND dm.source_id = c.source_id
        WHERE dm.document_id IS NULL
      `).get()!.count,
    };
  } finally {
    db.close();
  }
}

/** These controlled fixture CSV rows have no quoted fields or embedded commas. */
function changeFixtureCsvCell(
  dataRoot: string, csvPath: string, column: string, value: string, relPath = RULE_PATH
): void {
  const csvAbs = path.join(dataRoot, csvPath);
  const lines = fs.readFileSync(csvAbs, "utf8").split(/\r?\n/);
  const headers = lines[0]!.split(",");
  const columnIndex = headers.indexOf(column);
  const pathIndex = headers.indexOf("local_path");
  const matchingRows = lines.map((line, index) => ({ fields: line.split(","), index }))
    .filter(({ fields }) => fields[pathIndex] === relPath);
  if (columnIndex < 0 || pathIndex < 0 || matchingRows.length !== 1 || /[,"\r\n]/.test(value)) {
    throw new Error(`Invalid controlled fixture update: ${csvPath}/${column}`);
  }
  const { fields, index } = matchingRows[0]!;
  fields[columnIndex] = value;
  lines[index] = fields.join(",");
  fs.writeFileSync(csvAbs, lines.join("\n"), "utf8");
}

function addCivilCodeFixture(dataRoot: string): void {
  fs.copyFileSync(
    path.join(dataRoot, "rules/china_laws/fixture_law.html"),
    path.join(dataRoot, CIVIL_PATH)
  );
  fs.appendFileSync(path.join(dataRoot, MANIFEST_CSV),
    `\n${CIVIL_PATH},cn_civil_code_2020,https://example.com/civil-code-official,` +
    "https://example.com/civil-code-artifact,primary_legal_text_html,official_primary," +
    "2026-10-01,retrieval,Physical Civil Code fixture\n", "utf8");
}

function writeCuratedFixture(dataRoot: string, text: string): void {
  fs.writeFileSync(path.join(dataRoot, SNAPSHOTS_PATH), [
    "# 企业宣传与合规规则快照",
    "",
    "## 1. 中华人民共和国民法典",
    "",
    "- 官方 HTML：https://example.com/snapshot-not-a-carrier",
    "- 本地 HTML：`rules/china_laws/civil_code_2020.html`",
    "- 抓取日期：2026-10-02",
    "- SHA-256：`SNAPSHOT_NOT_AN_OFFICIAL_HASH`",
    "",
    "### 第七条",
    "",
    `> ${text}`,
    "",
  ].join("\n"), "utf8");
}

/** Replace only the copied PDF stub with one real, extractable fixture page. */
function addPdfCarrierFixture(dataRoot: string): void {
  const stream = "BT /F1 12 Tf 50 750 Td (FIXTURE_PDF_RULE_TEXT: Independent official carrier.) Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
      "/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, "ascii"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, "ascii");
  pdf += "xref\n0 6\n0000000000 65535 f \n";
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  fs.writeFileSync(path.join(dataRoot, PDF_PATH), Buffer.from(pdf, "ascii"));
  fs.appendFileSync(
    path.join(dataRoot, "rules/international/international_rule_catalog.csv"),
    "\nfixture_only_pdf,US,regulation,Fixture Only PDF,Section 1,2024-10-21,US," +
      "binding regulation,https://example.com/only,PDF,2026-09-23," +
      `${PDF_PATH},,fixture only,include\n`, "utf8"
  );
  fs.appendFileSync(path.join(dataRoot, MANIFEST_CSV),
    `\n${PDF_PATH},fixture_only_pdf,https://example.com/pdf-official,` +
    "https://example.com/pdf-artifact,alternate_legal_text_pdf,official_primary," +
    "2026-10-01,retrieval,Independent PDF carrier fixture\n", "utf8");
}

interface MetadataChange {
  name: string;
  csvPath: string;
  column: string;
  value: string;
  expectedDocument?: Partial<DocumentMetadataRow>;
}

const METADATA_CHANGES: MetadataChange[] = [
  {
    name: "manifest public official URL",
    csvPath: MANIFEST_CSV, column: "public_official_url",
    value: "https://example.com/ecfr/revised-official",
    expectedDocument: { official_url: "https://example.com/ecfr/revised-official" },
  },
  {
    name: "manifest artifact URL",
    csvPath: MANIFEST_CSV, column: "artifact_url",
    value: "https://example.com/ecfr/revised-artifact.xml",
    expectedDocument: { artifact_url: "https://example.com/ecfr/revised-artifact.xml" },
  },
  {
    name: "manifest capture date",
    csvPath: MANIFEST_CSV, column: "capture_date", value: "2026-10-03",
    expectedDocument: { capture_date: "2026-10-03" },
  },
  {
    name: "manifest row note",
    csvPath: MANIFEST_CSV, column: "notes", value: "Updated carrier provenance note",
  },
  {
    name: "sources row reuse note",
    csvPath: "manifests/sources.csv", column: "license_or_reuse_note",
    value: "Updated fixture reuse permission note",
  },
];

describe("document_metadata ingestion regressions", () => {
  // These fail if metadata is omitted from the fingerprint or carrier metadata
  // accidentally changes stable legal/chunk identities or the indexed wording.
  it.each(METADATA_CHANGES)(
    "$name changes kb_version without changing identities or indexed text",
    async ({ csvPath, column, value, expectedDocument }) => {
      await withFixtureDataset(async (dataRoot, tempRoot) => {
        const originalBytes = fs.readFileSync(path.join(dataRoot, RULE_PATH));
        const beforeReport = await runIngest({
          dataRoot, outDir: path.join(tempRoot, "before"), verifyHashes: true,
        });
        const before = readIndex(beforeReport.legal.db_path);
        expect(before.chunks.some((row) => String(row.text_original).includes("FIXTURE_RULE_TEXT"))).toBe(true);
        expect(before.documents.find((row) => row.document_id === RULE_DOCUMENT)).toMatchObject({
          retrieval_role: "retrieval",
          official_url: "https://example.com/ecfr/fixture",
          artifact_url: "https://example.com/ecfr/fixture/xml",
          capture_date: "2026-09-24",
        });

        changeFixtureCsvCell(dataRoot, csvPath, column, value);
        const afterReport = await runIngest({
          dataRoot, outDir: path.join(tempRoot, "after"), verifyHashes: true,
        });
        const after = readIndex(afterReport.legal.db_path);

        expect(fs.readFileSync(path.join(dataRoot, RULE_PATH))).toEqual(originalBytes);
        expect(after.sources).toEqual(before.sources);
        expect(after.documents.map((row) => row.document_id))
          .toEqual(before.documents.map((row) => row.document_id));
        expect(after.chunks).toEqual(before.chunks);
        expect(before.missingMetadata).toBe(0);
        expect(after.missingMetadata).toBe(0);
        expect(after.kbVersion).toBe(afterReport.legal.kb_version);
        expect(before.kbVersion).toBe(beforeReport.legal.kb_version);
        expect(after.kbVersion).not.toBe(before.kbVersion);
        expect(afterReport.humanities.kb_version).toBe(beforeReport.humanities.kb_version);
        if (expectedDocument) {
          expect(after.documents.find((row) => row.document_id === RULE_DOCUMENT))
            .toMatchObject(expectedDocument);
        } else {
          expect(after.documents).toEqual(before.documents);
        }
      });
    }, 120_000
  );

  // An alternate must not mistake its own XML path for a healthy HTML primary.
  it("retains readable allowlisted alternate XML when no HTML primary exists", async () => {
    await withFixtureDataset(async (dataRoot, tempRoot) => {
      expect(fs.existsSync(path.join(dataRoot, "rules/international/fixture_rule.html"))).toBe(false);
      changeFixtureCsvCell(dataRoot, MANIFEST_CSV, "retrieval_role", "alternate");
      const report = await runIngest({
        dataRoot, outDir: path.join(tempRoot, "index"), verifyHashes: true,
      });
      const legal = readIndex(report.legal.db_path);

      expect(report.indexed.map((row) => row.rel_path)).toContain(RULE_PATH);
      expect(legal.documents.find((row) => row.document_id === RULE_DOCUMENT)).toMatchObject({
        rel_path: RULE_PATH,
        retrieval_role: "alternate",
        manifestation: "alternate",
      });
      expect(legal.chunks.some((row) => row.document_id === RULE_DOCUMENT &&
        String(row.text_original).includes("FIXTURE_RULE_TEXT"))).toBe(true);
      expect(legal.missingMetadata).toBe(0);
    });
  }, 120_000);

  // This catches lost role metadata in fingerprints for a legitimately
  // unsuppressed PDF alternate, without changing the carrier or its wording.
  it("fingerprints a PDF carrier role change without changing identities or text", async () => {
    await withFixtureDataset(async (dataRoot, tempRoot) => {
      addPdfCarrierFixture(dataRoot);
      expect(fs.existsSync(path.join(dataRoot, "rules/international/fixture_eu.html"))).toBe(false);
      const originalBytes = fs.readFileSync(path.join(dataRoot, PDF_PATH));
      const beforeReport = await runIngest({
        dataRoot, outDir: path.join(tempRoot, "before"), verifyHashes: true,
      });
      const before = readIndex(beforeReport.legal.db_path);
      expect(before.documents.find((row) => row.document_id === PDF_DOCUMENT)).toMatchObject({
        retrieval_role: "retrieval",
        official_url: "https://example.com/pdf-official",
      });
      expect(before.chunks.some((row) => row.document_id === PDF_DOCUMENT &&
        String(row.text_original).includes("FIXTURE_PDF_RULE_TEXT"))).toBe(true);

      changeFixtureCsvCell(dataRoot, MANIFEST_CSV, "retrieval_role", "alternate", PDF_PATH);
      const afterReport = await runIngest({
        dataRoot, outDir: path.join(tempRoot, "after"), verifyHashes: true,
      });
      const after = readIndex(afterReport.legal.db_path);
      expect(fs.readFileSync(path.join(dataRoot, PDF_PATH))).toEqual(originalBytes);
      expect(after.sources).toEqual(before.sources);
      expect(after.documents.map((row) => row.document_id))
        .toEqual(before.documents.map((row) => row.document_id));
      expect(after.chunks).toEqual(before.chunks);
      expect(before.missingMetadata).toBe(0);
      expect(after.missingMetadata).toBe(0);
      expect(after.documents.find((row) => row.document_id === PDF_DOCUMENT)).toMatchObject({
        retrieval_role: "alternate",
        manifestation: "alternate",
        official_url: "https://example.com/pdf-official",
      });
      expect(after.kbVersion).toBe(afterReport.legal.kb_version);
      expect(before.kbVersion).toBe(beforeReport.legal.kb_version);
      expect(after.kbVersion).not.toBe(before.kbVersion);
      expect(afterReport.humanities.kb_version).toBe(beforeReport.humanities.kb_version);
    });
  }, 120_000);

  // This fails if a synthetic support document lacks its metadata row or borrows
  // official-carrier provenance from the law or the snapshot metadata bullets.
  it("covers curated support chunks with synthetic metadata, not official-carrier facts", async () => {
    await withFixtureDataset(async (dataRoot, tempRoot) => {
      addCivilCodeFixture(dataRoot);
      writeCuratedFixture(dataRoot, "民事主体从事民事活动，应当遵循诚信原则，秉持诚实，恪守承诺。");
      const report = await runIngest({
        dataRoot, outDir: path.join(tempRoot, "index"), verifyHashes: true,
      });
      const legal = readIndex(report.legal.db_path);
      const humanities = readIndex(report.humanities.db_path);

      expect(report.curated_clauses).toBe(1);
      expect(legal.missingMetadata).toBe(0);
      expect(humanities.chunks.length).toBeGreaterThan(0);
      expect(humanities.missingMetadata).toBe(0);
      expect(legal.documents.find((row) => row.document_id === "cn_civil_code_2020__html"))
        .toMatchObject({
          rel_path: CIVIL_PATH,
          official_url: "https://example.com/civil-code-official",
          artifact_url: "https://example.com/civil-code-artifact",
          capture_date: "2026-10-01",
          manifest_source_id: "cn_civil_code_2020",
          manifest_authority_status: "official_primary",
          retrieval_role: "retrieval",
          manifestation: "canonical",
        });
      expect(legal.documents.find((row) => row.document_id === CURATED_DOCUMENT)).toEqual({
        document_id: "cn_civil_code_2020__curated",
        source_id: "cn_civil_code_2020",
        rel_path: null,
        official_url: null,
        capture_date: null,
        manifest_hashed_at: null,
        sha256: null,
        integrity: "unverified",
        manifestation: "curated_excerpt",
        retrieval_role: "curated_support",
        manifest_source_id: null,
        manifest_relation: null,
        manifest_authority_status: null,
        artifact_url: null,
      });
      expect(legal.chunks.filter((row) => row.document_id === CURATED_DOCUMENT)).toEqual([{
        chunk_id: "cn_civil_code_2020__curated::art-7",
        document_id: "cn_civil_code_2020__curated",
        source_id: "cn_civil_code_2020",
        provision_key: "art-7",
        locator: "第七条",
        text_original: "民事主体从事民事活动，应当遵循诚信原则，秉持诚实，恪守承诺。",
        curated: 1,
      }]);
    });
  }, 120_000);

  // This catches the missing curated-text fingerprint: caches must not retain
  // the previous wording when only the synthetic clause body changes.
  it("changes the legal kb_version when only indexed curated clause text changes", async () => {
    await withFixtureDataset(async (dataRoot, tempRoot) => {
      addCivilCodeFixture(dataRoot);
      writeCuratedFixture(dataRoot, "CURATED_TEXT_BEFORE：这是摄取测试的合成诚信条款，不是法律原文。");
      const beforeReport = await runIngest({
        dataRoot, outDir: path.join(tempRoot, "before"), verifyHashes: true,
      });
      const before = readIndex(beforeReport.legal.db_path);

      writeCuratedFixture(dataRoot, "CURATED_TEXT_AFTER：这是更新后的合成诚信条款，不是法律原文。");
      const afterReport = await runIngest({
        dataRoot, outDir: path.join(tempRoot, "after"), verifyHashes: true,
      });
      const after = readIndex(afterReport.legal.db_path);
      const beforeCurated = before.chunks.filter((row) => row.document_id === CURATED_DOCUMENT);
      const afterCurated = after.chunks.filter((row) => row.document_id === CURATED_DOCUMENT);

      expect(beforeReport.curated_clauses).toBe(1);
      expect(afterReport.curated_clauses).toBe(1);
      expect(beforeCurated).toHaveLength(1);
      expect(afterCurated).toHaveLength(1);
      expect(beforeCurated[0]!.text_original)
        .toBe("CURATED_TEXT_BEFORE：这是摄取测试的合成诚信条款，不是法律原文。");
      expect(afterCurated[0]!.text_original)
        .toBe("CURATED_TEXT_AFTER：这是更新后的合成诚信条款，不是法律原文。");
      expect(after.sources).toEqual(before.sources);
      expect(after.documents).toEqual(before.documents);
      expect(after.chunks.map((row) => row.chunk_id)).toEqual(before.chunks.map((row) => row.chunk_id));
      expect(after.chunks.filter((row) => row.curated === 0))
        .toEqual(before.chunks.filter((row) => row.curated === 0));
      expect(afterReport.humanities.kb_version).toBe(beforeReport.humanities.kb_version);
      expect(after.kbVersion).toBe(afterReport.legal.kb_version);
      expect(before.kbVersion).toBe(beforeReport.legal.kb_version);
      expect(after.kbVersion).not.toBe(before.kbVersion);
    });
  }, 120_000);
});
