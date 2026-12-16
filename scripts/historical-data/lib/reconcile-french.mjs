import path from "node:path";
import { readFile } from "node:fs/promises";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import { PATHS } from "./paths.mjs";
import { readJson } from "./io.mjs";
import {
  extractZipCsvEntries,
  parseFrenchFactorTable,
  buildMarketAndRiskFreeSeries,
  portfolioColumnsToSeries,
} from "./french.mjs";
import { extractPrimaryValueMap } from "./dataset-diff.mjs";

const VALUE_TOLERANCE = 1e-10;

function mapFromFrenchFactors(parsed, frequency) {
  const { marketTotalReturn } = buildMarketAndRiskFreeSeries(parsed.columnSeries);
  return new Map(marketTotalReturn.map((row) => [row.period, row.return]));
}

function mapFromFrenchPortfolios(parsed) {
  const portfolios = portfolioColumnsToSeries(parsed.columnSeries);
  const firstKey = Object.keys(portfolios)[0];
  if (!firstKey) return new Map();
  return new Map(portfolios[firstKey].map((row) => [row.period, row.return]));
}

export async function reconcileFrenchDataset(dataset) {
  const localPath = path.join(PATHS.sources, "kenneth_french", dataset.zipFile);
  let buffer;
  try {
    buffer = await readFile(localPath);
  } catch {
    return {
      id: dataset.id,
      status: "source_unavailable",
      zipFile: dataset.zipFile,
    };
  }

  const normalizedPath = path.join(PATHS.normalized, `${dataset.id}.json`);
  let normalized;
  try {
    normalized = await readJson(normalizedPath);
  } catch {
    return { id: dataset.id, status: "normalized_missing", zipFile: dataset.zipFile };
  }

  const entries = await extractZipCsvEntries(buffer);
  const preferred = entries.find((entry) => /\.csv$/i.test(entry.name));
  if (!preferred) {
    return { id: dataset.id, status: "csv_missing_in_zip", zipFile: dataset.zipFile };
  }

  const parsed = parseFrenchFactorTable(preferred.text, { frequency: dataset.frequency });
  const sourceMap =
    dataset.parser === "french_factors"
      ? mapFromFrenchFactors(parsed, dataset.frequency)
      : mapFromFrenchPortfolios(parsed);
  const normalizedMap = extractPrimaryValueMap(normalized);

  let matched = 0;
  let mismatched = 0;
  let missingInNormalized = 0;
  let extraInNormalized = 0;
  const examples = [];

  for (const [period, value] of sourceMap) {
    if (!normalizedMap.has(period)) {
      missingInNormalized += 1;
      if (examples.length < 5) examples.push({ kind: "missing_in_normalized", period, source: value });
      continue;
    }
    const normalizedValue = normalizedMap.get(period);
    if (Math.abs(normalizedValue - value) > VALUE_TOLERANCE) {
      mismatched += 1;
      if (examples.length < 5) {
        examples.push({
          kind: "value_mismatch",
          period,
          source: value,
          normalized: normalizedValue,
        });
      }
    } else {
      matched += 1;
    }
  }

  for (const period of normalizedMap.keys()) {
    if (!sourceMap.has(period)) {
      extraInNormalized += 1;
      if (examples.length < 5) {
        examples.push({ kind: "extra_in_normalized", period, normalized: normalizedMap.get(period) });
      }
    }
  }

  const ok =
    mismatched === 0 &&
    missingInNormalized === 0 &&
    extraInNormalized === 0 &&
    parsed.duplicatePeriods?.length === 0;

  return {
    id: dataset.id,
    status: ok ? "reconciled" : "differences",
    zipFile: dataset.zipFile,
    sourceObservationCount: sourceMap.size,
    normalizedObservationCount: normalizedMap.size,
    matched,
    mismatched,
    missingInNormalized,
    extraInNormalized,
    duplicatePeriodsInSource: parsed.duplicatePeriods?.length ?? 0,
    examples,
  };
}

export async function reconcileAllFrenchDatasets(options = {}) {
  const results = [];
  for (const dataset of DATASET_DEFINITIONS) {
    if (dataset.source !== "kenneth_french") continue;
    if (options.datasetId && dataset.id !== options.datasetId) continue;
    results.push(await reconcileFrenchDataset(dataset));
  }
  return results;
}