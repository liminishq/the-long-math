#!/usr/bin/env node
/**
 * Assemble audit-export/TLM-historical-interest-rate-data-closeout-review.zip
 */
import path from "node:path";
import { mkdir, cp, rm, access, stat } from "node:fs/promises";
import { execSync } from "node:child_process";
import { PATHS } from "../lib/paths.mjs";

const repo = PATHS.repoRoot;
const staging = path.join(repo, "audit-export", "TLM-historical-interest-rate-closeout-staging");
const zipOut = path.join(repo, "audit-export", "TLM-historical-interest-rate-data-closeout-review.zip");

await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });

async function copyFile(rel) {
  const src = path.join(repo, rel);
  const dest = path.join(staging, rel);
  await mkdir(path.dirname(dest), { recursive: true });
  try {
    const info = await stat(src);
    await cp(src, dest, { recursive: info.isDirectory() });
  } catch (error) {
    if (error?.code === "ENOENT") {
      console.warn("skip missing", rel);
      return;
    }
    throw error;
  }
}

const files = [
  "scripts/historical-data/config/datasets.mjs",
  "scripts/historical-data/config/interest-rate-datasets.mjs",
  "scripts/historical-data/config/interest-rate-exports.mjs",
  "scripts/historical-data/config/calculator-exports.mjs",
  "scripts/historical-data/lib/normalize.mjs",
  "scripts/historical-data/lib/boc-valet.mjs",
  "scripts/historical-data/lib/export-calculator.mjs",
  "scripts/historical-data/lib/calculator-export-build.mjs",
  "scripts/historical-data/tools/normalize-interest-rate-datasets.mjs",
  "scripts/historical-data/tools/reconcile-canada-bond-yields.mjs",
  "tests/historical-data-interest-rates.test.mjs",
  "data/historical/registry.json",
  "assets/data/historical/calculator-manifest.json",
  "audit-export/TLM-historical-interest-rate-data-CLOSEOUT.md",
  "audit-export/TLM-historical-interest-rate-SOURCE-PERMISSIONS.md",
  "audit-export/evidence/bond-yield-reconciliation.json",
  "audit-export/evidence/export-id-uniqueness.json",
  "audit-export/evidence/BOND-WEEKLY-CADENCE-NOTE.md",
  "audit-export/interest-rate-closeout-test-log.txt",
  "audit-export/interest-rate-closeout-build-log.txt",
  "audit-export/interest-rate-closeout-verify-log.txt",
];

for (const rel of files) await copyFile(rel);
await copyFile("audit-export/evidence/boc-valet-bonds");

const samples = [
  "calc-fred-us-fed-funds-target-lower-daily-monthly",
  "calc-fred-us-fed-funds-target-upper-daily-monthly",
  "calc-fred-us-prime-monthly",
  "calc-fred-us-treasury-3m-yield-monthly",
  "calc-boc-canada-bond-10y-yield-daily-monthly",
  "calc-statcan-ca-goc-benchmark-10y-yield-monthly",
  "calc-boc-posted-mortgage-5-year-daily-monthly",
  "calc-boc-posted-mortgage-5-year-monthly-historical",
  "calc-boc-posted-gic-1-year-daily-monthly",
  "calc-boc-posted-gic-1-year-monthly-historical",
  "calc-boc-bank-rate-daily-monthly",
  "calc-boc-bank-rate-monthly-historical",
];
for (const id of samples) {
  await copyFile(`assets/data/historical/calculator/${id}.json`);
}

await rm(zipOut, { force: true });
execSync(
  `powershell -NoProfile -Command "Compress-Archive -Path '${staging}\\*' -DestinationPath '${zipOut}' -Force"`,
  { stdio: "inherit" }
);
try {
  await access(zipOut);
  console.log("Wrote", zipOut);
} catch {
  throw new Error(`zip was not created at ${zipOut}`);
}
