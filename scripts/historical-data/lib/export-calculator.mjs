import path from "node:path";
import { mkdir, access } from "node:fs/promises";
import { CALCULATOR_EXPORT_DEFINITIONS } from "../config/calculator-exports.mjs";
import { PATHS, refreshPaths } from "./paths.mjs";
import { writeJsonAtomic, readJson, sha256File } from "./io.mjs";
import {
  buildCalculatorExportPayload,
  validateAndStampCalculatorExport,
} from "./calculator-export-build.mjs";
import { payloadContentFingerprint } from "./publication-gate.mjs";
import { validateCalculatorFacingExport } from "./validation.mjs";

export const CALCULATOR_MANIFEST_REL = "assets/data/historical/calculator-manifest.json";

function calculatorDir() {
  return path.join(PATHS.public, "calculator");
}

export async function exportCalculatorDatasets(options = {}) {
  refreshPaths();
  const outDir = calculatorDir();
  await mkdir(outDir, { recursive: true });

  const exported = [];
  const skipped = [];
  const definitions = CALCULATOR_EXPORT_DEFINITIONS.filter((def) => {
    if (options.exportId && def.id !== options.exportId) return false;
    if (options.limitToExportIds?.length && !options.limitToExportIds.includes(def.id)) {
      return false;
    }
    return true;
  });

  for (const definition of definitions) {
    try {
      const payload = await buildCalculatorExportPayload(definition);
      const validation = await validateAndStampCalculatorExport(payload);
      if (!validation.ok) {
        skipped.push({ id: definition.id, reason: "export_validation_failed", validation });
        continue;
      }
      const dest = path.join(outDir, `${definition.id}.json`);
      await writeJsonAtomic(dest, payload);
      const checksum = await sha256File(dest);
      exported.push({
        id: definition.id,
        path: dest,
        checksum,
        parentCanonicalDatasetId: payload.parentCanonicalDatasetId,
        parentContentFingerprint: payload.parentContentFingerprint,
        contentFingerprint: payload.validation.contentFingerprint,
      });
    } catch (error) {
      skipped.push({ id: definition.id, reason: error.message });
    }
  }

  const blockingSkipped = skipped.map((row) => ({
    id: row.id,
    reason: typeof row.reason === "string" ? row.reason : "export_validation_failed",
    validation: row.validation ?? null,
  }));

  let existingManifest = null;
  try {
    existingManifest = await readJson(path.join(PATHS.repoRoot, CALCULATOR_MANIFEST_REL));
  } catch {
    existingManifest = null;
  }

  const manifest = await buildCalculatorManifest(exported, blockingSkipped, {
    existingManifest,
    attemptedIds: new Set(definitions.map((definition) => definition.id)),
  });
  const manifestPath = path.join(PATHS.repoRoot, CALCULATOR_MANIFEST_REL);
  await writeJsonAtomic(manifestPath, manifest);

  return {
    ok: blockingSkipped.length === 0,
    exported,
    skipped,
    blockingSkipped,
    manifestPath,
    manifest,
  };
}

async function fileSizeBytes(filePath) {
  try {
    const { stat } = await import("node:fs/promises");
    return (await stat(filePath)).size;
  } catch {
    return null;
  }
}

async function manifestEntryFromFile(filePath) {
  const payload = await readJson(filePath);
  return {
    exportId: payload.exportId,
    nameEn: payload.nameEn,
    category: payload.category,
    frequency: payload.frequency,
    units: payload.units,
    currency: payload.currency,
    classification: payload.classification,
    researchNotCommercial: payload.researchNotCommercial ?? false,
    commercialIndex: payload.commercialIndex ?? false,
    parentCanonicalDatasetId: payload.parentCanonicalDatasetId,
    parentContentFingerprint: payload.parentContentFingerprint,
    contentFingerprint: payload.validation?.contentFingerprint,
    sourceContentVersion: payload.provenance?.sourceContentVersion ?? null,
    browserAssetPath: path.relative(PATHS.repoRoot, filePath).replace(/\\/g, "/"),
    firstObservation: payload.coverage?.firstObservation ?? null,
    lastObservation: payload.coverage?.lastObservation ?? null,
    lastCompletedObservation: payload.coverage?.lastCompletedObservation ?? null,
    observationCount: payload.coverage?.observationCount ?? payload.data?.length ?? null,
    documentedGaps: payload.coverage?.documentedGaps ?? [],
    partialCalendarYears: payload.coverage?.partialCalendarYears ?? [],
    incompletePeriodsRetained: payload.coverage?.incompletePeriodsRetainedSeparately ?? [],
    usageLimitations: payload.usageLimitations ?? [],
    bytes: await fileSizeBytes(filePath),
  };
}

export async function buildCalculatorManifest(exportedRows, skipped = [], options = {}) {
  const existing = options.existingManifest?.datasets || [];
  const exportedIds = new Set(exportedRows.map((row) => row.id));
  const failedIds = new Set(skipped.map((row) => row.id));
  const attemptedIds = options.attemptedIds ?? null;
  const datasets = [];
  const seen = new Set();

  for (const prior of existing) {
    if (!prior?.exportId || seen.has(prior.exportId)) continue;
    if (exportedIds.has(prior.exportId)) continue;
    const attempted = attemptedIds ? attemptedIds.has(prior.exportId) : false;
    if (failedIds.has(prior.exportId) || !attempted) {
      datasets.push(prior);
      seen.add(prior.exportId);
    }
  }

  for (const row of exportedRows) {
    let entry;
    try {
      entry = await manifestEntryFromFile(row.path);
    } catch {
      continue;
    }
    const index = datasets.findIndex((item) => item.exportId === entry.exportId);
    if (index >= 0) datasets[index] = entry;
    else datasets.push(entry);
    seen.add(entry.exportId);
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    exportCount: datasets.length,
    datasets,
    skipped,
    relatedRegistries: {
      canonicalHistorical: "data/historical/registry.json",
      publicHistorical: "assets/data/historical/registry.json",
      commercialMarketIndexes: "assets/data/market-indexes/registry.json",
    },
    refreshNote:
      "Regenerate with: node scripts/historical-data/run.mjs export-calculator (runs automatically after successful data:export).",
  };
}

function periodFieldForFrequency(frequency) {
  if (frequency === "daily") return "day";
  if (frequency === "annual") return "year";
  return "month";
}

function valueOfObservation(row) {
  if (row == null || typeof row !== "object") return null;
  if (row.return != null) return row.return;
  if (row.value != null) return row.value;
  if (row.index != null) return row.index;
  return null;
}

export async function verifyCalculatorManifestAlignment(options = {}) {
  const manifestPath = path.join(PATHS.repoRoot, CALCULATOR_MANIFEST_REL);
  let manifest;
  try {
    manifest = await readJson(manifestPath);
  } catch {
    return { ok: false, error: "calculator_manifest_missing" };
  }
  const mismatches = [];
  let aligned = 0;
  const parentCache = new Map();

  async function loadParent(datasetId) {
    if (parentCache.has(datasetId)) return parentCache.get(datasetId);
    const parentPath = path.join(PATHS.normalized, `${datasetId}.json`);
    try {
      const parent = await readJson(parentPath);
      parentCache.set(datasetId, parent);
      return parent;
    } catch {
      parentCache.set(datasetId, null);
      return null;
    }
  }

  for (const row of manifest.datasets || []) {
    if (options.exportId && row.exportId !== options.exportId) continue;
    const filePath = path.join(PATHS.repoRoot, row.browserAssetPath);
    try {
      await access(filePath);
    } catch {
      mismatches.push({ exportId: row.exportId, kind: "export_file_missing" });
      continue;
    }
    const payload = await readJson(filePath);
    const recomputed = payloadContentFingerprint(payload);
    const stamped = payload.validation?.contentFingerprint ?? null;
    if (!payload.validation?.ok || stamped !== recomputed) {
      mismatches.push({
        exportId: row.exportId,
        kind: "content_fingerprint_mismatch",
        stamped,
        recomputed,
      });
      continue;
    }
    if (row.contentFingerprint !== recomputed) {
      mismatches.push({
        exportId: row.exportId,
        kind: "manifest_fingerprint_mismatch",
        manifest: row.contentFingerprint,
        recomputed,
      });
      continue;
    }

    const schema = validateCalculatorFacingExport(payload);
    if (!schema.ok) {
      mismatches.push({ exportId: row.exportId, kind: "export_schema_invalid", errors: schema.errors });
      continue;
    }

    if (row.frequency !== payload.frequency) {
      mismatches.push({
        exportId: row.exportId,
        kind: "frequency_mismatch",
        manifest: row.frequency,
        file: payload.frequency,
      });
      continue;
    }
    if (row.units !== payload.units) {
      mismatches.push({
        exportId: row.exportId,
        kind: "units_mismatch",
        manifest: row.units,
        file: payload.units,
      });
      continue;
    }

    const periodField = periodFieldForFrequency(payload.frequency);
    const first = payload.data[0]?.[periodField] ?? null;
    const last = payload.data[payload.data.length - 1]?.[periodField] ?? null;
    if (row.firstObservation !== first || payload.coverage?.firstObservation !== first) {
      mismatches.push({
        exportId: row.exportId,
        kind: "first_observation_mismatch",
        manifest: row.firstObservation,
        coverage: payload.coverage?.firstObservation ?? null,
        actual: first,
      });
      continue;
    }
    if (row.lastObservation !== last || payload.coverage?.lastObservation !== last) {
      mismatches.push({
        exportId: row.exportId,
        kind: "last_observation_mismatch",
        manifest: row.lastObservation,
        coverage: payload.coverage?.lastObservation ?? null,
        actual: last,
      });
      continue;
    }
    if (
      row.observationCount !== payload.data.length ||
      payload.coverage?.observationCount !== payload.data.length
    ) {
      mismatches.push({
        exportId: row.exportId,
        kind: "observation_count_mismatch",
        manifest: row.observationCount,
        coverage: payload.coverage?.observationCount ?? null,
        actual: payload.data.length,
      });
      continue;
    }
    const firstValue = valueOfObservation(payload.data[0]);
    const lastValue = valueOfObservation(payload.data[payload.data.length - 1]);
    if (typeof firstValue !== "number" || typeof lastValue !== "number") {
      mismatches.push({ exportId: row.exportId, kind: "missing_financial_value" });
      continue;
    }

    if (payload.parentCanonicalDatasetId) {
      const parent = await loadParent(payload.parentCanonicalDatasetId);
      if (!parent) {
        mismatches.push({
          exportId: row.exportId,
          kind: "canonical_parent_missing",
          parentCanonicalDatasetId: payload.parentCanonicalDatasetId,
        });
        continue;
      }
      if (!parent.validation?.ok) {
        mismatches.push({
          exportId: row.exportId,
          kind: "canonical_parent_not_validated",
          parentCanonicalDatasetId: payload.parentCanonicalDatasetId,
        });
        continue;
      }
      const parentRecomputed = payloadContentFingerprint(parent);
      if (parent.validation.contentFingerprint !== parentRecomputed) {
        mismatches.push({
          exportId: row.exportId,
          kind: "canonical_parent_stamp_stale",
          parentCanonicalDatasetId: payload.parentCanonicalDatasetId,
        });
        continue;
      }
      if (
        payload.parentContentFingerprint !== parent.validation.contentFingerprint ||
        row.parentContentFingerprint !== parent.validation.contentFingerprint
      ) {
        mismatches.push({
          exportId: row.exportId,
          kind: "canonical_parent_version_mismatch",
          parentCanonicalDatasetId: payload.parentCanonicalDatasetId,
          exportParent: payload.parentContentFingerprint,
          manifestParent: row.parentContentFingerprint,
          canonicalParent: parent.validation.contentFingerprint,
        });
        continue;
      }
    }

    if (payload.commercialIndex || payload.classification === "commercial_total_return_index") {
      const version = payload.provenance?.sourceContentVersion;
      if (!version?.dataVersion || !version?.sourceSha256) {
        mismatches.push({ exportId: row.exportId, kind: "missing_source_content_version" });
        continue;
      }
      const metadataPath = path.join(
        PATHS.repoRoot,
        "assets/data/market-indexes",
        version.indexId || payload.provenance?.externalRegistryId || "",
        "metadata.json"
      );
      let metadata;
      try {
        metadata = await readJson(metadataPath);
      } catch {
        mismatches.push({ exportId: row.exportId, kind: "commercial_metadata_missing" });
        continue;
      }
      if (metadata.validation?.status !== "validated") {
        mismatches.push({ exportId: row.exportId, kind: "commercial_source_not_validated" });
        continue;
      }
      if (metadata.dataVersion !== version.dataVersion || metadata.source?.sha256 !== version.sourceSha256) {
        mismatches.push({ exportId: row.exportId, kind: "commercial_source_version_mismatch" });
        continue;
      }
      if (row.parentContentFingerprint && row.parentContentFingerprint !== version.sourceSha256) {
        mismatches.push({ exportId: row.exportId, kind: "manifest_source_version_mismatch" });
        continue;
      }
    }

    aligned += 1;
  }
  return { ok: mismatches.length === 0, aligned, mismatches };
}