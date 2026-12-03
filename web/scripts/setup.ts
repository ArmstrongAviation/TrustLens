#!/usr/bin/env tsx
/**
 * Prepare a local TrustLens checkout without changing source files or fetching
 * data.  The script is intentionally deterministic and safe to run repeatedly.
 */

import fs from "node:fs";
import path from "node:path";

const PROJECT_ROOT = process.cwd();
const MIN_NODE = [24, 15] as const;

function versionParts(version: string): [number, number, number] {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function atLeast(actual: [number, number, number], minimum: readonly [number, number]): boolean {
  if (actual[0] !== minimum[0]) return actual[0] > minimum[0];
  return actual[1] > minimum[1] || (actual[1] === minimum[1] && actual[2] >= 0);
}

function fail(message: string): never {
  console.error(`setup failed: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function checkNode(): void {
  const actual = versionParts(process.versions.node);
  if (!atLeast(actual, MIN_NODE)) {
    fail(`Node ${MIN_NODE[0]}.${MIN_NODE[1]} or newer is required; found ${process.versions.node}`);
  }
  console.log(`✓ Node ${process.versions.node}`);
}

function checkIcu(): void {
  if (typeof Intl.Segmenter !== "function") {
    fail("Intl.Segmenter is unavailable; use a Node build with full ICU support");
  }
  const segments = [...new Intl.Segmenter("zh", { granularity: "word" }).segment("诚信原则")];
  if (segments.length === 0) fail("Intl.Segmenter returned no segments");
  console.log("✓ ICU segmentation");
}

function checkSqlite(): void {
  const sqlite = process.getBuiltinModule?.("node:sqlite") as
    | typeof import("node:sqlite")
    | undefined;
  if (!sqlite) fail("node:sqlite is unavailable; Node 24.15+ is required");
  const db = new sqlite.DatabaseSync(":memory:");
  try {
    db.exec("CREATE VIRTUAL TABLE smoke_fts USING fts5(body)");
    db.prepare("INSERT INTO smoke_fts(body) VALUES (?)").run("trustlens fts5 smoke");
    const row = db.prepare("SELECT body FROM smoke_fts WHERE smoke_fts MATCH ?").get("fts5") as
      | { body?: string }
      | undefined;
    if (row?.body !== "trustlens fts5 smoke") fail("SQLite FTS5 query returned no matching row");
  } finally {
    db.close();
  }
  console.log("✓ node:sqlite with FTS5");
}

function ensureLocalDirectories(): void {
  for (const relative of [".data/retrieval", ".data/eval", ".cache/models/semantic"]) {
    fs.mkdirSync(path.join(PROJECT_ROOT, relative), { recursive: true });
  }
  console.log("✓ local data and cache directories");
}

function ensureEnvFile(): void {
  const example = path.join(PROJECT_ROOT, ".env.example");
  const local = path.join(PROJECT_ROOT, ".env.local");
  if (!fs.existsSync(example)) fail(".env.example is missing");
  if (fs.existsSync(local)) {
    console.log("✓ .env.local already exists (left unchanged)");
    return;
  }
  fs.copyFileSync(example, local, fs.constants.COPYFILE_EXCL);
  console.log("✓ created .env.local from .env.example; fill provider keys only when needed");
}

console.log("TrustLens setup\n");
checkNode();
checkIcu();
checkSqlite();
ensureLocalDirectories();
ensureEnvFile();
console.log("\nSetup complete. The public checkout includes its knowledge bases.");
console.log("Start with npm run dev -- --hostname 127.0.0.1 and open http://localhost:3000.");
