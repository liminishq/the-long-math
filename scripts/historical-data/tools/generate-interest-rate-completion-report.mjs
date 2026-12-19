#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { PATHS } from "../lib/paths.mjs";
import { readJson } from "../lib/io.mjs";
import { INTEREST_RATE_DATASET_DEFINITIONS } from "../config/interest-rate-datasets.mjs";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";

const YIELD_PARSERS = new Set([
  "boc_yield",
  "fred_yield",
  "fred_monthly_yield",
  "boc_monthly_reference_rate",
  "statcan_monthly_interest",
]);

const interestIds = new Set([
  ...INTEREST_RATE_DATASET_DEFINITIONS.map((row) => row.id),
  ...DATASET_DEFINITIONS.filter((row) => YIELD_PARSERS.has(row.parser) || row.category === "interest_rates").map(
    (row) => row.id
  ),
  ...DATASET_DEFINITIONS.filter(
    (row) => row.category === "fixed_income" && (row.parser === "boc_yield" || row.parser === "fred_yield")
  ).map((row) => row.id),
]);

async function inventoryRow(datasetId) {
  const registry = await readJson(path.join(PATHS.repoRoot, "data/historical/registry.json"));
  const meta = registry.datasets?.find((row) => row.id === datasetId);
  const def = DATASET_DEFINITIONS.find((row) => row.id === datasetId);
  let canonical = null;
  try {
    canonical = await readJson(path.join(PATHS.normalized, `${datasetId}.json`));
  } catch {
    return { datasetId, status: "missing_canonical" };
  }
  const fp = canonical.validation?.contentFingerprint ?? null;
  const derived = canonical.derived ?? {};
  return {
    datasetName: def?.nameEn ?? meta?.nameEn ?? datasetId,
    datasetId,
    country: def?.currency === "USD" ? "US" : "CA",
    provider: def?.source ?? canonical.source,
    sourceIdentifier:
      def?.seriesId ?? def?.fredSeriesId ?? def?.statcanRateLabel ?? def?.statcanTableId ?? null,
    nativeFrequency:
      canonical.nativeSourceFrequency ??
      def?.nativeSourceFrequency ??
      def?.expectedSourceCadence ??
      def?.frequency ??
      canonical.frequency,
    canonicalStorageFrequency: canonical.canonicalStorageFrequency ?? def?.frequency ?? null,
    units: "decimal_annualized_yield_or_as_documented",
    financialClassification: def?.financialClassification ?? canonical.financialClassification ?? null,
    earliestObservation: canonical.firstObservation,
    latestObservation: canonical.lastObservation,
    observationCount: canonical.observationCount,
    monthlyAggregation: derived.monthEndYield?.[0]?.method ?? null,
    annualAggregation: derived.yearAverageYield?.[0]?.method ?? null,
    contentFingerprint: fp,
    redistributionStatus: def?.notCommercialIndex ?? "see source permissions report",
    methodologyNote: def?.frequencyNote ?? null,
  };
}

const rows = [];
for (const id of [...interestIds].sort()) {
  rows.push(await inventoryRow(id));
}

const missing = rows.filter((row) => row.status === "missing_canonical");
const report = {
  generatedAt: new Date().toISOString(),
  seriesReady: rows.filter((row) => row.status !== "missing_canonical"),
  missing,
  notAcquired: missing.map((row) => row.datasetId),
};

const outDir = path.join(PATHS.repoRoot, "audit-export");
await writeFile(
  path.join(outDir, "TLM-historical-interest-rate-data-COMPLETION-REPORT.json"),
  JSON.stringify(report, null, 2)
);
console.log(JSON.stringify({ total: rows.length, missing: missing.length }, null, 2));