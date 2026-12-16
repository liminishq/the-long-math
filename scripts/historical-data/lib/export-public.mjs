import path from "node:path";
import { mkdir, copyFile, access } from "node:fs/promises";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import { PATHS, refreshPaths } from "./paths.mjs";
import { readJson } from "./io.mjs";
import { assessExportEligibility } from "./publication-gate.mjs";

function definitionsForExport(options) {
  let defs = DATASET_DEFINITIONS;
  if (Array.isArray(options.limitToDatasetIds) && options.limitToDatasetIds.length) {
    const ids = new Set(options.limitToDatasetIds);
    defs = defs.filter((d) => ids.has(d.id));
  }
  return defs;
}

/**
 * Copies validated canonical datasets to public exports.
 * Full-batch exports are all-or-nothing: one ineligible dataset blocks every copy in that run.
 */
export async function exportPublicDatasets(options = {}) {
  refreshPaths();
  await mkdir(PATHS.public, { recursive: true });
  const exported = [];
  const skipped = [];
  const copyPlan = [];
  const definitions = definitionsForExport(options);

  for (const dataset of definitions) {
    if (dataset.publicExport === false) continue;
    if (options.datasetId && dataset.id !== options.datasetId) continue;
    const source = path.join(PATHS.normalized, `${dataset.id}.json`);
    const dest = path.join(PATHS.public, `${dataset.id}.json`);
    try {
      await access(source);
    } catch {
      skipped.push({ id: dataset.id, reason: "canonical_missing" });
      continue;
    }
    const payload = await readJson(source);
    const gate = await assessExportEligibility(payload, { normalizedDir: PATHS.normalized });
    if (!gate.eligible) {
      skipped.push({ id: dataset.id, reason: gate.reason });
      continue;
    }
    copyPlan.push({ id: dataset.id, source, dest });
  }

  if (skipped.length > 0) {
    return {
      exported: [],
      skipped,
      ok: false,
      blocked: skipped.length,
      copiesAttempted: 0,
    };
  }

  for (const item of copyPlan) {
    await copyFile(item.source, item.dest);
    exported.push({ id: item.id, path: item.dest });
  }

  return {
    exported,
    skipped,
    ok: skipped.length === 0,
    blocked: skipped.length,
    copiesAttempted: copyPlan.length,
  };
}