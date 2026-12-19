#!/usr/bin/env node
/**
 * Assemble audit-export/TLM-historical-interest-rate-tables-review.zip
 */
import { mkdir, copyFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const staging = path.join(repo, "audit-export", "TLM-historical-interest-rate-tables-staging");
const zipOut = path.join(repo, "audit-export", "TLM-historical-interest-rate-tables-review.zip");

const SOURCE_PATHS = [
  "calculators/historical-interest-rates/engine.js",
  "calculators/historical-interest-rates/rate-catalog.js",
  "calculators/historical-interest-rates/ui.js",
  "calculators/historical-interest-rates/styles.css",
  "calculators/historical-interest-rates/index.html",
  "calculators/historical-interest-rates/methodology/index.html",
  "fr/calculators/historical-interest-rates/index.html",
  "fr/calculators/historical-interest-rates/methodology/index.html",
  "scripts/historical-data/config/public-distribution-policy.mjs",
  "scripts/historical-data/config/datasets.mjs",
  "scripts/historical-data/config/interest-rate-exports.mjs",
  "scripts/historical-data/lib/export-public.mjs",
  "scripts/historical-data/lib/export-calculator.mjs",
  "scripts/historical-data/lib/registry.mjs",
  "build/lib/historical-public-distribution-policy.js",
  "build/lib/market-data-copy-policy.js",
  "build/build.js",
  "build/lib/fr-hrefs.js",
  "assets/i18n/en/calculators-hub.json",
  "assets/i18n/fr/calculators-hub.json",
  "tests/historical-interest-rates.test.mjs",
  "tests/historical-interest-rates.publication.test.mjs",
  "audit-export/TLM-historical-interest-rate-SOURCE-PERMISSIONS.md",
  "audit-export/TLM-historical-interest-rate-tables-REVIEW.md",
  "audit-export/screenshots/hir-en-desktop.png",
  "audit-export/screenshots/hir-fr-desktop.png",
  "package.json",
];

async function copyToStaging(rel) {
  const src = path.join(repo, rel);
  const dest = path.join(staging, rel);
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(src, dest);
}

async function main() {
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  for (const rel of SOURCE_PATHS) {
    await copyToStaging(rel);
  }
  for (const log of [
    "audit-export/interest-rate-tables-test-log.txt",
    "audit-export/interest-rate-tables-build-log.txt",
  ]) {
    try {
      await copyToStaging(log);
    } catch {
      // optional
    }
  }
  const fileList = SOURCE_PATHS.join("\n");
  await writeFile(path.join(staging, "FILE-LIST.txt"), fileList + "\n");
  const zip = new AdmZip();
  zip.addLocalFolder(staging, "TLM-historical-interest-rate-tables-review");
  zip.writeZip(zipOut);
  console.log("Wrote", zipOut);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});