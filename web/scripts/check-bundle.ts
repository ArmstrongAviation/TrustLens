#!/usr/bin/env tsx
/** Build with sentinel credentials and prove that they do not reach client or
 * server-rendered payloads.  The values below are synthetic and are never real
 * credentials. */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const PROJECT_ROOT = process.cwd();
const NEXT_DIR = path.join(PROJECT_ROOT, ".next");
const STATIC_DIR = path.join(NEXT_DIR, "static");
const SENTINELS = {
  GROK_API_KEY: "trustlens-bundle-sentinel-grok-2026",
  OPENAI_API_KEY: "trustlens-bundle-sentinel-openai-2026",
  ANTHROPIC_AUTH_TOKEN: "trustlens-bundle-sentinel-anthropic-token-2026",
  ANTHROPIC_API_KEY: "trustlens-bundle-sentinel-anthropic-key-2026",
};

function fail(message: string): never {
  console.error(`bundle check failed: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function runBuild(): void {
  if (process.env.BUNDLE_SKIP_BUILD === "1") {
    console.log("Skipping build because BUNDLE_SKIP_BUILD=1");
    return;
  }
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npm, ["run", "build"], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, ...SENTINELS },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.error) fail(`could not start build: ${result.error.message}`);
  if (result.status !== 0) fail(`build exited with status ${String(result.status)}`);
}

function walkFiles(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  const out: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(full);
      else out.push(full);
    }
  };
  visit(root);
  return out;
}

function isTextFile(filePath: string): boolean {
  return /\.(?:js|mjs|cjs|css|html|json|txt|map|xml|rsc|bin)$/i.test(filePath);
}

function scan(root: string): string[] {
  const hits: string[] = [];
  for (const filePath of walkFiles(root)) {
    if (!isTextFile(filePath)) continue;
    let text: string;
    try {
      text = fs.readFileSync(filePath, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\u0000")) continue;
    for (const [name, value] of Object.entries(SENTINELS)) {
      if (text.includes(value)) hits.push(`${name} value in ${path.relative(PROJECT_ROOT, filePath)}`);
    }
  }
  return hits;
}

function scanForNeedles(root: string, needles: string[]): string[] {
  const hits: string[] = [];
  for (const filePath of walkFiles(root)) {
    if (!isTextFile(filePath)) continue;
    let text: string;
    try {
      text = fs.readFileSync(filePath, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\u0000")) continue;
    for (const needle of needles) {
      if (needle && text.includes(needle)) {
        hits.push(`${needle} in ${path.relative(PROJECT_ROOT, filePath)}`);
      }
    }
  }
  return hits;
}

function main(): void {
  console.log("TrustLens bundle check");
  runBuild();
  if (!fs.existsSync(STATIC_DIR)) fail(".next/static is missing; run a successful production build");

  const clientHits = scan(STATIC_DIR);
  const serverHits = scan(path.join(NEXT_DIR, "server"));
  const hits = [...clientHits, ...serverHits];
  if (hits.length > 0) fail(`synthetic credentials were found in build output:\n${hits.join("\n")}`);

  // A path from the workstation must never be emitted into the browser bundle.
  const pathHits = scanForNeedles(STATIC_DIR, [
    PROJECT_ROOT,
    PROJECT_ROOT.replaceAll("\\", "/"),
  ]);
  if (pathHits.length > 0) fail(`local project paths were found in client output:\n${pathHits.join("\n")}`);
  console.log("✓ sentinel keys absent from .next/static, SSR HTML, and RSC/server payloads");
  console.log("✓ no client bundle path leak detected");
}

main();
