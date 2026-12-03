import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

describe("M8 audit scripts", () => {
  it("contains the required release audit scripts", () => {
    for (const name of ["setup.ts", "check-bundle.ts", "smoke.ts", "clean-clone-test.ts"]) {
      expect(fs.existsSync(path.join(ROOT, "scripts", name)), name).toBe(true);
    }
  });

  it("checks client output for absolute path leaks separately from sentinel keys", () => {
    const source = fs.readFileSync(path.join(ROOT, "scripts", "check-bundle.ts"), "utf8");
    expect(source).toContain("scanForNeedles");
    expect(source).toContain("PROJECT_ROOT.replaceAll");
    expect(source).toContain("BUNDLE_SKIP_BUILD");
  });

  it("clean-clone audit uses an absolute DATA_ROOT and removes temporary state", () => {
    const source = fs.readFileSync(path.join(ROOT, "scripts", "clean-clone-test.ts"), "utf8");
    expect(source).toContain("path.resolve");
    expect(source).toContain("DATA_ROOT");
    expect(source).toContain("fs.rmSync");
    expect(source).toContain("npm");
  });
});
