import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const PROJECT_ROOT = process.cwd();

function runDataValidate(dataRoot: string): { status: number; output: string } {
  try {
    execFileSync(process.execPath, [
      path.join(PROJECT_ROOT, "node_modules", "tsx", "dist", "cli.mjs"),
      "scripts/data-validate.ts",
    ], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, DATA_ROOT: dataRoot, NEXT_TELEMETRY_DISABLED: "1" },
      encoding: "utf8",
    });
    return { status: 0, output: "" };
  } catch (error) {
    const failure = error as {
      status?: number;
      stdout?: Buffer | string;
      stderr?: Buffer | string;
      output?: Array<Buffer | string | null>;
      message?: string;
    };
    const output = [failure.stdout, failure.stderr, ...(failure.output ?? []), failure.message]
      .filter((part): part is Buffer | string => part !== undefined && part !== null)
      .map((part) => (Buffer.isBuffer(part) ? part.toString("utf8") : String(part)))
      .join("");
    return {
      status: failure.status ?? -1,
      output,
    };
  }
}

describe("data:validate enterprise evidence boundary", () => {
  it.each(["enterprise-root", "enterprise-parent"])(
    "fails closed for a directory alias to %s", kind => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-boundary-alias-"));
      try {
        const enterprise = path.join(tempRoot, "target", "enterprise_evidence");
        fs.mkdirSync(enterprise, { recursive: true });
        const target = kind === "enterprise-root" ? enterprise : path.dirname(enterprise);
        const alias = path.join(tempRoot, "production-alias");
        fs.symlinkSync(target, alias, process.platform === "win32" ? "junction" : "dir");
        const output = runDataValidate(alias);
        expect(output.status).not.toBe(0);
        expect(output.output).toContain("DATA_ROOT_ENTERPRISE_EVIDENCE");
        expect(output.output).toContain("[DATA_BOUNDARY]");
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
      }
    },
  );

  it("fails closed when DATA_ROOT contains the reserved enterprise_evidence directory", () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-boundary-root-"));
    try {
      fs.mkdirSync(path.join(dataRoot, "enterprise_evidence"));

      const result = runDataValidate(dataRoot);

      expect(result.status).not.toBe(0);
      expect(result.output).toContain("[DATA_BOUNDARY]");
      expect(result.output).toContain("DATA_ROOT_ENTERPRISE_EVIDENCE");
    } finally {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  });

  it.each([
    "sources.csv",
    "file_hashes.csv",
    "source_manifestations.csv",
  ])("fails closed when manifests/%s references enterprise_evidence", (manifestName) => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-boundary-manifest-"));
    try {
      const manifestsDir = path.join(dataRoot, "manifests");
      fs.mkdirSync(manifestsDir, { recursive: true });
      fs.writeFileSync(
        path.join(manifestsDir, manifestName),
        `header,local_path\nrow,enterprise_evidence/ftc/case.html\n`,
        "utf8",
      );

      const result = runDataValidate(dataRoot);

      expect(result.status).not.toBe(0);
      expect(result.output).toContain("[DATA_BOUNDARY]");
      expect(result.output).toContain("CONTROL_MANIFEST_ENTERPRISE_PATH");
      expect(result.output).toContain(`manifests/${manifestName}`);
    } finally {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  });
});
