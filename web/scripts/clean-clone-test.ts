#!/usr/bin/env tsx
/**
 * Reproduce the documented clean-clone release check. The clone is created in
 * the OS temporary directory and removed unless KEEP_CLEAN_CLONE=1 is set.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadEnvConfig } from "@next/env";

// The caller's .env.local may select a data root. Provider configuration and
// credentials belong to the caller, while the isolated tests set their own.
const cloneEnv: NodeJS.ProcessEnv = { ...process.env };
const appSetting = /^(?:OPENAI_|GROK_|AIZEX_|SCITRACE_|ANTHROPIC_|CLAUDE_|BOCHA_|WEB_SEARCH_|SEMANTIC_|SAMPLE_RETENTION|API_BASE_URL$|PUBLIC_ORIGIN$|TRUST_PROXY$|__NEXT_PROCESSED_ENV$|NODE_ENV$)/i;
for (const name of Object.keys(cloneEnv)) {
  if (appSetting.test(name)) delete cloneEnv[name];
}
loadEnvConfig(process.cwd());

const PROJECT_ROOT = process.cwd();
const dataRootRaw = process.env.DATA_ROOT || "../upload_datasest";
const KEEP = process.env.KEEP_CLEAN_CLONE === "1";

function fail(message: string): never {
  console.error(`clean-clone failed: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): void {
  console.log(`\n> ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "inherit",
    shell: process.platform === "win32" && command.endsWith(".cmd"),
  });
  if (result.error) fail(`${command} could not start: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} exited with status ${String(result.status)}`);
}

function main(): void {
  const git = process.platform === "win32" ? "git.exe" : "git";
  const result = spawnSync(git, ["rev-parse", "--show-toplevel"], { cwd: PROJECT_ROOT, encoding: "utf8" });
  if (result.status !== 0) fail("run this command from a Git checkout");
  const repositoryRoot = result.stdout.trim();

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), "trustlens-clean-clone-"));
  const cloneRoot = path.join(tempParent, "TrustLens");
  const cloneDir = path.join(cloneRoot, path.relative(repositoryRoot, PROJECT_ROOT));
  const DATA_ROOT = path.resolve(cloneDir, dataRootRaw);
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const env: NodeJS.ProcessEnv = {
    ...cloneEnv,
    DATA_ROOT,
    RETRIEVAL_DATA_DIR: path.join(cloneDir, ".data", "retrieval"),
    SAMPLE_RETENTION: "disabled",
  };

  try {
    console.log(`Cloning ${PROJECT_ROOT} to a temporary directory`);
    run(git, ["clone", "--no-local", repositoryRoot, cloneRoot], PROJECT_ROOT, env);
    run(npm, ["ci"], cloneDir, env);
    run(npm, ["run", "setup"], cloneDir, env);
    if (fs.existsSync(path.join(DATA_ROOT, "manifests", "file_hashes.csv"))) {
      run(npm, ["run", "data:validate"], cloneDir, env);
      run(npm, ["run", "data:ingest"], cloneDir, env);
    }
    run(npm, ["run", "eval:retrieval"], cloneDir, env);
    // Regenerate the synthetic test database in the disposable checkout.
    run(npm, ["exec", "--", "tsx", "scripts/createFixtureDb.ts"], cloneDir, env);
    run(npm, ["test"], cloneDir, env);
    run(npm, ["run", "typecheck"], cloneDir, env);
    run(npm, ["run", "build"], cloneDir, env);
    console.log("\n✓ clean clone installed, retrieved from both-layer snapshot, tested, typechecked, and built");
    console.log(`Clone: ${cloneDir}`);
  } finally {
    if (KEEP) {
      console.log(`KEEP_CLEAN_CLONE=1; preserving ${tempParent}`);
    } else {
      fs.rmSync(tempParent, { recursive: true, force: true });
    }
  }
}

main();
