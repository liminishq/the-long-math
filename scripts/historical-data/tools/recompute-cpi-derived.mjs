#!/usr/bin/env node
/**
 * Recomputes CPI derived metrics from existing normalized index rows (no network fetch).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deriveCpiMetrics } from "../lib/cpi-ingest.mjs";
import { readJson, writeJsonAtomic } from "../lib/io.mjs";
import { PATHS } from "../lib/paths.mjs";
import { validateNormalizedDataset } from "../lib/validation.mjs";

const ids = process.argv.slice(2);
const targetIds =
  ids.length > 0
    ? ids
    : ["cpi-usa-all-items-monthly", "cpi-canada-all-items-monthly"];

for (const datasetId of targetIds) {
  const filePath = path.join(PATHS.normalized, `${datasetId}.json`);
  const payload = await readJson(filePath);
  const rows = payload.data;
  const derived = deriveCpiMetrics(rows, {
    geography: payload.geography,
    sourceSeriesId: payload.sourceSeriesId,
    source: payload.source,
  });
  payload.derived = derived;
  payload.validation = validateNormalizedDataset(payload);
  await writeJsonAtomic(filePath, payload);
  console.log(`Updated ${datasetId}: validation ${payload.validation.ok ? "passed" : "failed"}`);
}