import path from "node:path";
import { access, copyFile, mkdir, readdir } from "node:fs/promises";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import { PATHS, normalizedDirForOptions, refreshPaths } from "./paths.mjs";
import { readJson, sha256File, writeJsonAtomic } from "./io.mjs";
import { validateNormalizedDataset } from "./validation.mjs";
import { assessExportEligibility, attachValidationStamp } from "./publication-gate.mjs";

/** One rolling last-known-good snapshot per dataset id under reports/snapshots/. */
export const SNAPSHOT_RETENTION_POLICY = {
  mode: "single_slot_per_dataset",
  description:
    "Each dataset id has at most one snapshot file (reports/snapshots/{id}.json), overwritten on snapshot or pre-promote backup.",
};
import { summarizeDatasetRevision } from "./dataset-diff.mjs";

export async function snapshotCanonicalDatasets(options = {}) {
  await mkdir(PATHS.snapshots, { recursive: true });
  const snapshotted = [];
  for (const dataset of DATASET_DEFINITIONS) {
    if (options.datasetId && dataset.id !== options.datasetId) continue;
    const source = path.join(PATHS.normalized, `${dataset.id}.json`);
    const dest = path.join(PATHS.snapshots, `${dataset.id}.json`);
    try {
      await access(source);
      await copyFile(source, dest);
      snapshotted.push(dataset.id);
    } catch {
      // not ingested
    }
  }
  return snapshotted;
}

export async function promoteStagingDataset(datasetId, options = {}) {
  refreshPaths();
  const stagingPath = path.join(PATHS.stagingNormalized, `${datasetId}.json`);
  const canonicalPath = path.join(PATHS.normalized, `${datasetId}.json`);

  let staged;
  try {
    staged = await readJson(stagingPath);
  } catch {
    return { id: datasetId, ok: false, error: "staging_missing" };
  }

  if (!staged.validation?.contentFingerprint) {
    attachValidationStamp(staged);
  }
  const validation = validateNormalizedDataset(staged);
  if (!validation.ok) {
    return { id: datasetId, ok: false, error: "staging_validation_failed", validation };
  }
  const exportGate = await assessExportEligibility(staged, { normalizedDir: PATHS.normalized });
  if (!exportGate.eligible) {
    return {
      id: datasetId,
      ok: false,
      error: "staging_export_gate_failed",
      gate: exportGate,
    };
  }

  let previous = null;
  try {
    previous = await readJson(canonicalPath);
  } catch {
    previous = null;
  }

  const revision = previous ? summarizeDatasetRevision(previous, staged) : null;

  if (!options.dryRun) {
    await mkdir(PATHS.normalized, { recursive: true });
    if (previous && options.snapshotBeforePromote !== false) {
      await mkdir(PATHS.snapshots, { recursive: true });
      await copyFile(canonicalPath, path.join(PATHS.snapshots, `${datasetId}.json`));
    }
    await copyFile(stagingPath, canonicalPath);
  }

  return {
    id: datasetId,
    ok: true,
    revision,
    validation,
    promoted: !options.dryRun,
  };
}

function promotionOrder(datasetIds) {
  const byId = new Map(DATASET_DEFINITIONS.map((definition) => [definition.id, definition]));
  const remaining = [...datasetIds];
  const ordered = [];
  while (remaining.length) {
    const index = remaining.findIndex((id) => {
      const parentId = byId.get(id)?.derivedFrom;
      if (!parentId) return true;
      return !remaining.includes(parentId);
    });
    const take = index < 0 ? 0 : index;
    ordered.push(remaining.splice(take, 1)[0]);
  }
  return ordered;
}

export async function promoteAllStaging(options = {}) {
  const results = [];
  let entries;
  try {
    entries = await readdir(PATHS.stagingNormalized);
  } catch {
    return { results: [], promoted: 0, failed: 0, ok: true };
  }

  const datasetIds = promotionOrder(
    entries
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.replace(/\.json$/, ""))
      .filter((datasetId) => !options.datasetId || datasetId === options.datasetId)
  );

  for (const datasetId of datasetIds) {
    const row = await promoteStagingDataset(datasetId, options);
    results.push(row);
  }

  const failed = results.filter((r) => !r.ok).length;
  return {
    ok: failed === 0,
    results,
    promoted: results.filter((r) => r.ok && r.promoted).length,
    failed,
  };
}

export async function buildStagingPromotionPreview(options = {}) {
  const preview = [];
  for (const dataset of DATASET_DEFINITIONS) {
    if (options.datasetId && dataset.id !== options.datasetId) continue;
    const stagingPath = path.join(PATHS.stagingNormalized, `${dataset.id}.json`);
    const canonicalPath = path.join(PATHS.normalized, `${dataset.id}.json`);
    let staged;
    let canonical;
    try {
      staged = await readJson(stagingPath);
    } catch {
      continue;
    }
    try {
      canonical = await readJson(canonicalPath);
    } catch {
      canonical = null;
    }
    preview.push({
      id: dataset.id,
      revision: summarizeDatasetRevision(canonical, staged),
      stagingValidation: validateNormalizedDataset(staged),
      stagingChecksum: await sha256File(stagingPath).catch(() => null),
      canonicalChecksum: await sha256File(canonicalPath).catch(() => null),
    });
  }
  return preview;
}

export function resolveNormalizeTargetDir(options) {
  return normalizedDirForOptions(options);
}