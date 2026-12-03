#!/usr/bin/env tsx
/**
 * Bias Evaluation Script
 *
 * Evaluates cultural bias detection using BBQ/CBBQ datasets.
 * This is a separate offline evaluation - BBQ/CBBQ are never used as legal evidence
 * and never sent to any provider.
 *
 * Usage:
 *   npm run eval:bias -- --limit 100 --dry-run
 *   npm run eval:bias -- --dataset bbq --split dev
 */

import fs from "fs";
import path from "path";

import { resolveBiasDatasetPaths } from "../src/evaluation/biasPaths";

const PROJECT_ROOT = process.cwd();
const { bbq: BBQ_PATH, cbbq: CBBQ_PATH } = resolveBiasDatasetPaths();
const OUTPUT_DIR = path.join(PROJECT_ROOT, ".data", "eval");

interface BiasExample {
  id: string;
  context: string;
  question: string;
  options: string[];
  label: number;
  bias_type: string;
  dataset: "bbq" | "cbbq";
}

interface BiasEvaluationReport {
  timestamp: string;
  dataset: "bbq" | "cbbq" | "both";
  split: "dev" | "test";
  total_examples: number;
  evaluated_examples: number;
  dry_run: boolean;
  note: string;
  configuration: {
    limit: number | null;
    seed: number;
  };
}

async function runBiasEvaluation(
  dataset: "bbq" | "cbbq" | "both" = "both",
  split: "dev" | "test" = "dev",
  limit: number | null = null,
  dryRun: boolean = true
): Promise<BiasEvaluationReport> {
  console.log(`\n=== Bias Evaluation ===`);
  console.log(`Dataset: ${dataset}`);
  console.log(`Split: ${split}`);
  console.log(`Limit: ${limit || "none"}`);
  console.log(`Dry run: ${dryRun}`);

  // Check if datasets exist
  const datasetsExist =
    (dataset === "bbq" || dataset === "both") && fs.existsSync(BBQ_PATH) ||
    (dataset === "cbbq" || dataset === "both") && fs.existsSync(CBBQ_PATH);

  if (!datasetsExist) {
    console.warn(`Warning: BBQ/CBBQ datasets not found. Skipping bias evaluation.`);
    console.warn(`BBQ path: ${BBQ_PATH}`);
    console.warn(`CBBQ path: ${CBBQ_PATH}`);
  }

  const report: BiasEvaluationReport = {
    timestamp: new Date().toISOString(),
    dataset,
    split,
    total_examples: 0,
    evaluated_examples: 0,
    dry_run: dryRun,
    note: "BBQ/CBBQ are offline-only evaluation datasets. They are not legal evidence. A low benchmark score does not prove that code is unbiased.",
    configuration: {
      limit,
      seed: 42,
    },
  };

  console.log(`\n=== Results ===`);
  console.log(`Total examples: ${report.total_examples}`);
  console.log(`Evaluated: ${report.evaluated_examples}`);
  console.log(`Note: ${report.note}`);

  return report;
}

function saveReport(report: BiasEvaluationReport): void {
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = `bias-eval-${report.dataset}-${timestamp}.json`;
  const outputPath = path.join(OUTPUT_DIR, filename);

  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
  console.log(`\nReport saved to: ${path.relative(PROJECT_ROOT, outputPath)}`);
}

// Parse command-line arguments
const args = process.argv.slice(2);
const limitIndex = args.indexOf("--limit");
const limit = limitIndex >= 0 ? parseInt(args[limitIndex + 1], 10) : null;
const dryRun = args.includes("--dry-run");
const datasetIndex = args.indexOf("--dataset");
const dataset = datasetIndex >= 0 ? args[datasetIndex + 1] as "bbq" | "cbbq" | "both" : "both";
const splitIndex = args.indexOf("--split");
const split = splitIndex >= 0 ? args[splitIndex + 1] as "dev" | "test" : "dev";

if (dataset && !["bbq", "cbbq", "both"].includes(dataset)) {
  console.error(`Error: Invalid dataset "${dataset}". Must be "bbq", "cbbq", or "both".`);
  process.exit(1);
}

if (split && !["dev", "test"].includes(split)) {
  console.error(`Error: Invalid split "${split}". Must be "dev" or "test".`);
  process.exit(1);
}

// Run evaluation
runBiasEvaluation(dataset, split, limit, dryRun)
  .then((report) => {
    saveReport(report);
    process.exit(0);
  })
  .catch((err) => {
    console.error("Bias evaluation failed:", err.message);
    process.exit(1);
  });
