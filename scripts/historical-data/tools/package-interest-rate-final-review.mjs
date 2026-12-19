#!/usr/bin/env node
/**
 * Assemble audit-export/TLM-historical-interest-rate-data-final-review.zip
 */
import path from "node:path";
import { mkdir, cp, writeFile, rm } from "node:fs/promises";
import { execSync } from "node:child_process";
import { PATHS } from "../lib/paths.mjs";

const repo = PATHS.repoRoot;
const staging = path.join(repo, "audit-export", "TLM-historical-interest-rate-final-review-staging");
const zipOut = path.join(repo, "audit-export", "TLM-historical-interest-rate-data-final-review.zip");

await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });

const copyFile = async (rel) => {
  const src = path.join(repo, rel);
  const dest = path.join(staging, rel);
  await mkdir(path.dirname(dest), { recursive: true });
  try {
    await cp(src, dest);
  } catch (error) {
    if (error?.code === "ENOENT") {
      console.warn("skip missing", rel);
      return;
    }
    throw error;
  }
};

const copyDir = async (rel) => {
  const src = path.join(repo, rel);
  const dest = path.join(staging, rel);
  await mkdir(path.dirname(dest), { recursive: true });
  await cp(src, dest, { recursive: true });
};

const scripts = [
  "scripts/historical-data/config/interest-rate-datasets.mjs",
  "scripts/historical-data/config/interest-rate-exports.mjs",
  "scripts/historical-data/config/datasets.mjs",
  "scripts/historical-data/config/calculator-exports.mjs",
  "scripts/historical-data/lib/boc-valet.mjs",
  "scripts/historical-data/lib/normalize.mjs",
  "scripts/historical-data/lib/statcan-interest-ingest.mjs",
  "scripts/historical-data/lib/calculator-export-build.mjs",
  "scripts/historical-data/lib/export-calculator.mjs",
  "scripts/historical-data/lib/publication-gate.mjs",
  "scripts/historical-data/tools/normalize-interest-rate-datasets.mjs",
  "scripts/historical-data/tools/generate-interest-rate-completion-report.mjs",
];

for (const rel of scripts) await copyFile(rel);
for (const rel of [
  "tests/historical-data-interest-rates.test.mjs",
  "tests/historical-data-canadian-cash.test.mjs",
]) {
  await copyFile(rel);
}

await copyFile("data/historical/registry.json");
await copyFile("assets/data/historical/calculator-manifest.json");
await copyFile("audit-export/TLM-historical-interest-rate-FINGERPRINT-CHANGES.md");
await copyFile("audit-export/TLM-historical-interest-rate-SOURCE-PERMISSIONS.md");
await copyFile("audit-export/TLM-historical-interest-rate-data-COMPLETION-REPORT.json");
await copyFile("data/historical/sources/statcan-interest-10100122.zip");

const calcSamples = [
  "calc-fred-us-fed-funds-effective-monthly",
  "calc-fred-us-prime-monthly",
  "calc-fred-us-treasury-3m-yield-monthly",
  "calc-fred-us-mortgage-30y-monthly",
  "calc-fred-us-mortgage-30y-annual-avg-yield",
  "calc-fred-us-mortgage-15y-monthly",
  "calc-boc-bank-rate-monthly",
  "calc-statcan-ca-bank-rate-monthly",
  "calc-boc-prime-rate-posted-monthly",
  "calc-statcan-ca-avg-mortgage-lending-5y-monthly",
  "calc-statcan-ca-goc-marketable-1to3y-yield-monthly",
  "calc-boc-mortgage-lending-insured-variable-monthly",
  "calc-boc-tbill-3m-month-end-yield",
];

for (const id of calcSamples) {
  await copyFile(`assets/data/historical/calculator/${id}.json`);
}

const normalizedSamples = [
  "fred-us-mortgage-30y-fixed-weekly.json",
  "boc-prime-rate-daily.json",
  "boc-canada-bond-10y-yield-daily.json",
  "statcan-ca-tbill-3m-yield-monthly.json",
];
for (const name of normalizedSamples) {
  await copyFile(`data/historical/normalized/${name}`);
}

await mkdir(path.join(staging, "evidence"), { recursive: true });
await cp(
  path.join(repo, "audit-export", "interest-rate-normalize-log.txt"),
  path.join(staging, "evidence", "normalize-log.txt")
).catch(() => {});

const testLog = path.join(staging, "evidence", "npm-test-historical.txt");
try {
  const out = execSync(
    "node --test tests/historical-data-interest-rates.test.mjs tests/historical-data-canadian-cash.test.mjs tests/historical-data-final-audit.test.mjs tests/historical-dca-vs-lump-sum.test.mjs",
    { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
  await writeFile(testLog, out);
} catch (error) {
  await writeFile(testLog, `${error.stdout || ""}\n${error.stderr || ""}\n${error.message}`);
}

const buildLog = path.join(staging, "evidence", "npm-build.txt");
try {
  const out = execSync("npm run build", { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  await writeFile(buildLog, out);
} catch (error) {
  await writeFile(buildLog, `${error.stdout || ""}\n${error.stderr || ""}\n${error.message}`);
}

await rm(zipOut, { force: true });
if (process.platform === "win32") {
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${staging}\\*' -DestinationPath '${zipOut}' -Force"`,
    { stdio: "inherit" }
  );
} else {
  execSync(`cd "${staging}" && zip -r "${zipOut}" .`, { stdio: "inherit" });
}

console.log("Wrote", zipOut);