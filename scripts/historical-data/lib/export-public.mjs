import path from "node:path";
import { mkdir, copyFile, access, unlink, readdir, readFile } from "node:fs/promises";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import {
  withheldCanonicalParentIds,
  interpretUnlinkError,
  isBlockedPublicAssetRelativePath,
  publicHistoricalHeadIsBlocked,
} from "../config/public-distribution-policy.mjs";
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
async function unlinkPublicCopy(filePath, id, purged, removalErrors) {
  try {
    await unlink(filePath);
    purged.push({ id, path: filePath });
  } catch (error) {
    const failure = interpretUnlinkError(error);
    if (failure) removalErrors.push({ id, path: filePath, ...failure });
  }
}

async function purgeWithheldTree(dir, purged, removalErrors) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    removalErrors.push({
      id: null,
      path: dir,
      code: error.code || "READDIR_FAILED",
      message: error.message,
    });
    return;
  }
  for (const entry of entries) {
    const filePath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await purgeWithheldTree(filePath, purged, removalErrors);
      continue;
    }
    if (!entry.name.endsWith(".json")) continue;
    if (entry.name === "registry.json" || entry.name === "calculator-manifest.json") continue;
    const rel = path.relative(PATHS.repoRoot, filePath).split(path.sep).join("/");
    let text = "";
    try {
      text = await readFile(filePath, "utf8");
    } catch (error) {
      removalErrors.push({
        id: entry.name,
        path: filePath,
        code: error.code || "READ_FAILED",
        message: error.message,
      });
      continue;
    }
    if (!isBlockedPublicAssetRelativePath(rel) && !publicHistoricalHeadIsBlocked(text)) continue;
    await unlinkPublicCopy(filePath, entry.name, purged, removalErrors);
  }
}

async function purgeBlockedPublicCanonicalFiles() {
  const purged = [];
  const removalErrors = [];
  for (const parentId of withheldCanonicalParentIds()) {
    await unlinkPublicCopy(path.join(PATHS.public, `${parentId}.json`), parentId, purged, removalErrors);
  }
  await purgeWithheldTree(PATHS.public, purged, removalErrors);
  await purgeWithheldTree(path.join(PATHS.repoRoot, "assets/data/cache"), purged, removalErrors);
  return { purged, removalErrors };
}

export async function exportPublicDatasets(options = {}) {
  refreshPaths();
  await mkdir(PATHS.public, { recursive: true });
  const { purged: purgedBlocked, removalErrors } = await purgeBlockedPublicCanonicalFiles();
  if (removalErrors.length) {
    return {
      exported: [],
      skipped: removalErrors.map((row) => ({ id: row.id, reason: "prohibited_removal_failed", ...row })),
      ok: false,
      blocked: removalErrors.length,
      copiesAttempted: 0,
      purgedBlocked,
      removalErrors,
    };
  }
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
    purgedBlocked,
  };
}