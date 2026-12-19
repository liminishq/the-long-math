#!/usr/bin/env node
import { INTEREST_RATE_DATASET_DEFINITIONS } from "../config/interest-rate-datasets.mjs";
import { normalizeDataset } from "../lib/normalize.mjs";

const REBUILD_EXISTING = [
  "boc-tbill-1m-yield-daily",
  "boc-tbill-3m-yield-daily",
  "boc-tbill-6m-yield-daily",
  "boc-overnight-rate-daily",
  "boc-prime-rate-daily",
  "boc-canada-bond-2y-yield-daily",
  "boc-canada-bond-5y-yield-daily",
  "boc-canada-bond-10y-yield-daily",
  "boc-canada-bond-long-yield-daily",
  "fred-us-treasury-2y-yield-daily",
  "fred-us-treasury-5y-yield-daily",
  "fred-us-treasury-10y-yield-daily",
  "fred-us-treasury-30y-yield-daily",
];

const FRESH_FETCH_IDS = new Set([
  "boc-canada-bond-2y-yield-daily",
  "boc-canada-bond-5y-yield-daily",
  "boc-canada-bond-10y-yield-daily",
  "boc-canada-bond-long-yield-daily",
  "fred-us-fed-funds-target-lower-daily",
  "fred-us-fed-funds-target-upper-daily",
  "fred-us-prime-monthly",
  "fred-us-treasury-3m-yield-monthly",
]);

const ids = [...new Set([...INTEREST_RATE_DATASET_DEFINITIONS.map((row) => row.id), ...REBUILD_EXISTING])];
const results = [];
const EXISTING_CANONICAL = new Set(REBUILD_EXISTING);

for (const id of ids) {
  try {
    await normalizeDataset(id, {
      localOnly: EXISTING_CANONICAL.has(id) && !FRESH_FETCH_IDS.has(id),
    });
    results.push({ id, ok: true });
    console.log("ok", id);
  } catch (error) {
    results.push({ id, ok: false, error: error.message });
    console.error("fail", id, error.message);
  }
}
const failed = results.filter((row) => !row.ok);
console.log(JSON.stringify({ total: ids.length, failed: failed.length, failed }, null, 2));
process.exitCode = failed.length > 0 ? 1 : 0;