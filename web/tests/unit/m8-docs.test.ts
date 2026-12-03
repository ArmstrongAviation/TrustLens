import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

function read(relative: string): string {
  return fs.readFileSync(path.join(ROOT, relative), "utf8");
}

describe("M8 documentation and privacy", () => {
  it("documents both retention modes and provider retention", () => {
    const text = `${read("README.md")}\n${read(".env.example")}\n${read("docs/limitations.md")}\n${read("src/app/privacy/page.tsx")}`;
    expect(text).toContain("SAMPLE_RETENTION=disabled");
    expect(text).toContain("SAMPLE_RETENTION=enabled");
    expect(text).toMatch(/de-identified/i);
    expect(text).toMatch(/retention period/i);
    expect(text).toMatch(/delete|deletion/i);
    expect(text).toMatch(/provider.*retention|retention.*provider/i);
  });

  it("documents the ten-step classroom walkthrough and local-only boundary", () => {
    const demo = read("docs/demo-script.md");
    expect(demo).toMatch(/\n10\./);
    expect(demo).toContain("MOCK");
    expect(`${read("README.md")}\n${read("docs/limitations.md")}`).toMatch(/local-only/i);
  });
});
