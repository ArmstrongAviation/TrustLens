/**
 * humanities_aux/source_index.csv parser tests.
 *
 * This CSV is the only source of identity for the humanities layer: there is no
 * catalog row for these texts, so a parsing regression here means citations lose
 * their title, text tier and reuse terms.
 */

import { describe, it, expect } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  humanitiesIndexCsvPath,
  parseHumanitiesIndex,
} from "@/ingestion/humanitiesIndex";

const HEADER =
  '"title","author","civilization","era","language","source","source_url","license_hint","zip_member","local_path","evidence_level","role","limitations"';

function writeCsv(body: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-humidx-"));
  const p = path.join(dir, "source_index.csv");
  fs.writeFileSync(p, `${HEADER}\n${body}\n`, "utf8");
  return p;
}

describe("parseHumanitiesIndex", () => {
  it("keys rows by a dataset-relative path under humanities_aux/", () => {
    const p = writeCsv(
      '"论语","孔子弟子","中华文明","先秦","zh","HF 古籍","https://example.invalid/hf","CC0 hint","zip/A08.txt","selected/china/A08_论语.txt","原典整理文本","humanities_aux_only","数据库整理本"'
    );
    const idx = parseHumanitiesIndex(p);
    expect(idx.size).toBe(1);
    const row = idx.get("humanities_aux/selected/china/A08_论语.txt");
    expect(row).toBeDefined();
    expect(row!.title).toBe("论语");
  });

  it("reads every field used by the source row", () => {
    const p = writeCsv(
      '"中庸","子思","中华文明","先秦","zh","HF","https://example.invalid/x","公有领域","z","selected/china/A13_中庸.txt","原典整理文本（简体数据集）","humanities_aux_only","非权威校勘本"'
    );
    const row = parseHumanitiesIndex(p).get("humanities_aux/selected/china/A13_中庸.txt")!;
    expect(row.author).toBe("子思");
    expect(row.civilization).toBe("中华文明");
    expect(row.language).toBe("zh");
    expect(row.source_url).toBe("https://example.invalid/x");
    expect(row.license_hint).toBe("公有领域");
    expect(row.evidence_level).toBe("原典整理文本（简体数据集）");
    expect(row.role).toBe("humanities_aux_only");
    expect(row.limitations).toBe("非权威校勘本");
  });

  it("handles commas and escaped quotes inside quoted fields", () => {
    const p = writeCsv(
      '"法句经","（佛教经典）","古印度","古代","en","PG #2017","https://example.invalid/pg","Terms apply, see page","z","selected/foreign/C16_x.txt","英文译本","humanities_aux_only","含 ""引号"" 与逗号, 的说明"'
    );
    const row = parseHumanitiesIndex(p).get("humanities_aux/selected/foreign/C16_x.txt")!;
    expect(row.license_hint).toBe("Terms apply, see page");
    expect(row.limitations).toContain('"引号"');
    expect(row.limitations).toContain("逗号,");
  });

  it("skips rows with no local_path instead of throwing", () => {
    const p = writeCsv(
      '"Orphan","a","c","e","en","s","https://example.invalid","l","z","","tier","humanities_aux_only","lim"'
    );
    expect(parseHumanitiesIndex(p).size).toBe(0);
  });

  it("returns an empty map when the file is absent", () => {
    const idx = parseHumanitiesIndex(
      path.join(os.tmpdir(), "trustlens-missing-index-does-not-exist.csv")
    );
    expect(idx.size).toBe(0);
  });

  it("builds the dataset path for source_index.csv", () => {
    expect(humanitiesIndexCsvPath("/data")).toMatch(
      /humanities_aux[/\\]source_index\.csv$/
    );
  });

  it("parses the real dataset index when DATA_ROOT is available", () => {
    const real = humanitiesIndexCsvPath(path.resolve(__dirname, "../../../dataset"));
    if (!fs.existsSync(real)) return; // dataset not present in this checkout
    const idx = parseHumanitiesIndex(real);
    expect(idx.size).toBe(17);
    for (const row of idx.values()) {
      expect(row.title.length).toBeGreaterThan(0);
      expect(row.role).toBe("humanities_aux_only");
      expect(row.rel_path.startsWith("humanities_aux/selected/")).toBe(true);
    }
  });
});
