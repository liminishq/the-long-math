import path from "node:path";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import { PATHS, normalizedDirForOptions, refreshPaths } from "./paths.mjs";
import { readJson } from "./io.mjs";
import { validateNormalizedDataset, compareDatasetRevisions } from "./validation.mjs";

export async function validateAllDatasets(options = {}) {
  refreshPaths();
  const results = [];
  let passed = 0;
  let failed = 0;
  let missing = 0;

  const normalizedDir = normalizedDirForOptions(options);

  for (const dataset of DATASET_DEFINITIONS) {
    if (options.datasetId && dataset.id !== options.datasetId) continue;
    const filePath = path.join(normalizedDir, `${dataset.id}.json`);
    let payload;
    try {
      payload = await readJson(filePath);
    } catch {
      if (options.treatMissingAsSkipped) continue;
      missing += 1;
      results.push({ id: dataset.id, status: "missing" });
      continue;
    }
    const validation = validateNormalizedDataset(payload);
    if (validation.ok) passed += 1;
    else failed += 1;

    let revision = null;
    try {
      const previousPath = path.join(PATHS.reports, `snapshots/${dataset.id}.json`);
      const previous = await readJson(previousPath);
      revision = compareDatasetRevisions(previous, payload);
    } catch {
      revision = null;
    }

    results.push({
      id: dataset.id,
      status: validation.ok ? "passed" : "failed",
      errors: validation.errors,
      warnings: validation.warnings,
      revision,
    });
  }

  return { passed, failed, missing, total: results.length, results };
}