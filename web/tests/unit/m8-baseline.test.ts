import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

describe("M8 release baseline", () => {
  it("has the documented release artifacts and audit scripts", () => {
    const required = [
      "README.md",
      "docs/architecture.md",
      "docs/data-boundaries.md",
      "docs/demo-script.md",
      "docs/limitations.md",
      "scripts/setup.ts",
      "scripts/check-bundle.ts",
      "scripts/smoke.ts",
      "scripts/clean-clone-test.ts",
    ];
    for (const relative of required) {
      expect(fs.existsSync(path.join(ROOT, relative)), relative).toBe(true);
    }
  });

  it("keeps deployment and retention controls documented", () => {
    const example = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
    expect(example).toContain("PUBLIC_ORIGIN");
    expect(example).toContain("TRUST_PROXY");
    expect(example).toContain("SAMPLE_RETENTION");
  });

  it("keeps the single local search tool contract frozen", () => {
    const tool = fs.readFileSync(path.join(ROOT, "src/contracts/tool.ts"), "utf8");
    expect(tool).toContain("search_local_legal_knowledge_base");
    expect(tool).toContain("additionalProperties: false");
  });
});
