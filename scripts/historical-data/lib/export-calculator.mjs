import path from "node:path";
import { mkdir, access, readdir, unlink, readFile } from "node:fs/promises";
import {
  CALCULATOR_EXPORT_DEFINITIONS,
  auditCalculatorExportConfiguration,
} from "../config/calculator-exports.mjs";
import { PATHS, refreshPaths } from "./paths.mjs";
import { writeJsonAtomic, readJson, sha256File } from "./io.mjs";
import {
  buildCalculatorExportPayload,
  validateAndStampCalculatorExport,
} from "./calculator-export-build.mjs";
import {
  calculatorExportContentFingerprint,
  payloadContentFingerprint,
} from "./publication-gate.mjs";
import { validateCalculatorFacingExport } from "./validation.mjs";
import {
  calculatorExportIdBlockedFromDistribution,
  decideCalculatorExportDistribution,
  interpretUnlinkError,
  isBlockedPublicAssetRelativePath,
  publicHistoricalHeadIsBlocked,
} from "../config/public-distribution-policy.mjs";

export const CALCULATOR_MANIFEST_REL = "assets/data/historical/calculator-manifest.json";

function calculatorDir() {
  return path.join(PATHS.public, "calculator");
}

function selectExportDefinitions(options) {
  const source = options.definitions ?? CALCULATOR_EXPORT_DEFINITIONS;
  return source.filter((def) => {
    if (options.exportId && def.id !== options.exportId) return false;
    if (options.limitToExportIds?.length && !options.limitToExportIds.includes(def.id)) return false;
    return true;
  });
}

async function unlinkUnlessAbsent(filePath) {
  try {
    await unlink(filePath);
    return null;
  } catch (error) {
    const failure = interpretUnlinkError(error);
    if (!failure) return null;
    return { path: filePath, ...failure };
  }
}

async function cleanupCalculatorDir({ outDir, fullRun, keepIds, attemptedIds }) {
  const removalErrors = [];
  let files = [];
  try {
    files = await readdir(outDir);
  } catch (error) {
    if (error.code === "ENOENT") return removalErrors;
    removalErrors.push({ path: outDir, code: error.code || "READDIR_FAILED", message: error.message });
    return removalErrors;
  }
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const exportId = file.slice(0, -".json".length);
    const filePath = path.join(outDir, file);
    const rel = `assets/data/historical/calculator/${file}`;
    let text = "";
    try {
      text = await readFile(filePath, "utf8");
    } catch (error) {
      const failure = interpretUnlinkError(error) || {
        code: error.code || "READ_FAILED",
        message: error.message,
      };
      if (isBlockedPublicAssetRelativePath(rel)) {
        const unlinkFailure = await unlinkUnlessAbsent(filePath);
        if (unlinkFailure) removalErrors.push({ ...unlinkFailure, exportId });
      } else {
        removalErrors.push({ path: filePath, exportId, ...failure });
      }
      continue;
    }
    const prohibited =
      isBlockedPublicAssetRelativePath(rel) || publicHistoricalHeadIsBlocked(text);
    const kept = keepIds.has(exportId);
    const attempted = attemptedIds.has(exportId);
    const remove = prohibited || (fullRun && !kept) || (!fullRun && attempted && !kept);
    if (!remove) continue;
    const unlinkFailure = await unlinkUnlessAbsent(filePath);
    if (unlinkFailure) removalErrors.push({ ...unlinkFailure, exportId });
  }
  return removalErrors;
}

export async function exportCalculatorDatasets(options = {}) {
  refreshPaths();
  const outDir = calculatorDir();
  await mkdir(outDir, { recursive: true });
  const buildPayload = options.buildPayload ?? buildCalculatorExportPayload;
  const definitions = selectExportDefinitions(options);
  const fullRun = !options.limitToExportIds?.length && !options.exportId;
  const decisions = [];
  for (const definition of definitions) {
    const decision = await decideCalculatorExportDistribution(definition, options.distribution || {});
    decisions.push({ definition, decision });
  }

  const rejected = decisions.filter((row) => row.decision.action === "reject");
  const withheld = decisions.filter((row) => row.decision.action === "withhold");
  const publishable = decisions.filter((row) => row.decision.action === "publish");
  const rightsConflicts = withheld.map((row) => ({
    id: row.definition.id,
    reason: row.decision.reason,
    detail: row.decision.detail,
    conflicts: row.decision.conflicts,
    parentDatasetId: row.decision.parentDatasetId,
  }));

  if (rejected.length) {
    return {
      ok: false,
      exported: [],
      skipped: [
        ...rejected.map((row) => ({
          id: row.definition.id,
          reason: row.decision.reason,
          detail: row.decision.detail,
          conflicts: row.decision.conflicts,
        })),
        ...rightsConflicts,
      ],
      blockingSkipped: rejected.map((row) => ({
        id: row.definition.id,
        reason: row.decision.reason,
        detail: row.decision.detail,
        conflicts: row.decision.conflicts,
      })),
      rightsConflicts,
      preservedLastKnownGood: true,
      cleanup: "skipped_configuration_reject",
    };
  }

  const exported = [];
  const failed = [];
  for (const item of publishable) {
    try {
      const payload = await buildPayload(item.definition);
      const validation = await validateAndStampCalculatorExport(payload);
      if (!validation.ok) {
        failed.push({
          id: item.definition.id,
          reason: "export_validation_failed",
          validation,
          unexpected: false,
        });
        continue;
      }
      if (
        item.definition.kind === "external_market_index" &&
        (!payload.commercialIndex || !payload.provenance?.sourceContentVersion?.sourceSha256)
      ) {
        failed.push({
          id: item.definition.id,
          reason: "commercial_publication_requirements_not_met",
          unexpected: true,
        });
        continue;
      }
      const dest = path.join(outDir, `${item.definition.id}.json`);
      await writeJsonAtomic(dest, payload);
      const checksum = await sha256File(dest);
      exported.push({
        id: item.definition.id,
        path: dest,
        checksum,
        parentCanonicalDatasetId: payload.parentCanonicalDatasetId,
        parentContentFingerprint: payload.parentContentFingerprint,
        contentFingerprint: payload.validation.contentFingerprint,
      });
    } catch (error) {
      failed.push({
        id: item.definition.id,
        reason: error.message,
        unexpected: true,
      });
    }
  }

  let existingManifest = null;
  try {
    existingManifest = await readJson(path.join(PATHS.repoRoot, CALCULATOR_MANIFEST_REL));
  } catch {
    existingManifest = null;
  }

  const attemptedIds = new Set(definitions.map((definition) => definition.id));
  const manifestPath = path.join(PATHS.repoRoot, CALCULATOR_MANIFEST_REL);

  if (failed.length) {
    const manifest = await buildCalculatorManifest(exported, failed, {
      existingManifest,
      attemptedIds,
      retireStaleExports: false,
      dropIds: new Set(withheld.map((row) => row.definition.id)),
    });
    await writeJsonAtomic(manifestPath, manifest);
    return {
      ok: false,
      exported,
      skipped: [...failed, ...rightsConflicts],
      blockingSkipped: failed,
      rightsConflicts,
      preservedLastKnownGood: true,
      cleanup: "skipped_after_failure",
      manifestPath,
      manifest,
    };
  }

  const intendedProblems = [];
  for (const row of exported) {
    try {
      await access(row.path);
      const payload = await readJson(row.path);
      if (payload.exportId !== row.id || !payload.validation?.ok) {
        intendedProblems.push({ id: row.id, reason: "intended_output_invalid" });
      }
      if (
        calculatorExportIdBlockedFromDistribution(row.id) &&
        row.id.startsWith("calc-boc-canada-bond-")
      ) {
        intendedProblems.push({ id: row.id, reason: "intended_output_disallowed" });
      }
    } catch (error) {
      intendedProblems.push({ id: row.id, reason: error.message || "intended_output_unreadable" });
    }
  }
  if (intendedProblems.length) {
    return {
      ok: false,
      exported,
      skipped: [...intendedProblems, ...rightsConflicts],
      blockingSkipped: intendedProblems,
      rightsConflicts,
      preservedLastKnownGood: true,
      cleanup: "skipped_intended_output_invalid",
    };
  }

  const manifest = await buildCalculatorManifest(exported, [], {
    existingManifest,
    attemptedIds,
    retireStaleExports: fullRun,
    dropIds: new Set(withheld.map((row) => row.definition.id)),
  });
  const keepIds = new Set((manifest.datasets || []).map((row) => row.exportId));
  const removalErrors = await cleanupCalculatorDir({ outDir, fullRun, keepIds, attemptedIds });
  await writeJsonAtomic(manifestPath, manifest);

  return {
    ok: removalErrors.length === 0,
    exported,
    skipped: rightsConflicts,
    blockingSkipped: removalErrors.map((row) => ({
      id: row.exportId || null,
      reason: "prohibited_or_stale_removal_failed",
      ...row,
    })),
    rightsConflicts,
    removalErrors,
    preservedLastKnownGood: removalErrors.length > 0,
    cleanup: removalErrors.length ? "removal_failed" : fullRun ? "full" : "targeted",
    manifestPath,
    manifest,
    expectedExportIds: publishable.map((row) => row.definition.id),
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
  const dropIds = options.dropIds ?? new Set();
  const datasets = [];
  const seen = new Set();

  for (const prior of existing) {
    if (!prior?.exportId || seen.has(prior.exportId)) continue;
    if (calculatorExportIdBlockedFromDistribution(prior.exportId)) continue;
    if (dropIds.has(prior.exportId)) continue;
    if (exportedIds.has(prior.exportId)) continue;
    const attempted = attemptedIds ? attemptedIds.has(prior.exportId) : false;
    if (options.retireStaleExports && attemptedIds && !attempted) {
      continue;
    }
    if (failedIds.has(prior.exportId) || !attempted) {
      datasets.push(prior);
      seen.add(prior.exportId);
    }
  }

  for (const row of exportedRows) {
    if (calculatorExportIdBlockedFromDistribution(row.id)) continue;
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
  refreshPaths();
  const configuration = options.skipConfigurationAudit
    ? { ok: true, problems: [] }
    : auditCalculatorExportConfiguration();
  if (!configuration.ok) {
    return {
      ok: false,
      aligned: 0,
      mismatches: configuration.problems,
      configuration,
      error: "calculator_export_configuration_invalid",
    };
  }
  const manifestPath = path.join(PATHS.repoRoot, CALCULATOR_MANIFEST_REL);
  let manifest;
  try {
    manifest = await readJson(manifestPath);
  } catch {
    return { ok: false, aligned: 0, error: "calculator_manifest_missing", mismatches: [{ kind: "calculator_manifest_missing" }] };
  }
  const mismatches = [];
  let aligned = 0;
  const definitionSource = options.definitions ?? CALCULATOR_EXPORT_DEFINITIONS;
  const decisions = [];
  for (const definition of definitionSource) {
    decisions.push({
      definition,
      decision: await decideCalculatorExportDistribution(definition, options.distribution || {}),
    });
  }
  const rejected = decisions.filter((row) => row.decision.action === "reject");
  for (const row of rejected) {
    mismatches.push({
      exportId: row.definition.id,
      kind: "export_configuration_rejected",
      reason: row.decision.reason,
      conflicts: row.decision.conflicts,
      detail: row.decision.detail,
    });
  }
  const expected = decisions
    .filter((row) => row.decision.action === "publish")
    .map((row) => row.definition);
  const expectedIds = expected.map((definition) => definition.id);
  const duplicateExpected = expectedIds.filter((id, index) => expectedIds.indexOf(id) !== index);
  for (const exportId of new Set(duplicateExpected)) {
    mismatches.push({ exportId, kind: "duplicate_expected_export_id" });
  }
  const expectedSet = new Set(expectedIds);
  const manifestIds = [];
  const seenManifest = new Set();
  for (const row of manifest.datasets || []) {
    if (!row?.exportId) {
      mismatches.push({ kind: "manifest_row_missing_id" });
      continue;
    }
    if (seenManifest.has(row.exportId)) {
      mismatches.push({ exportId: row.exportId, kind: "duplicate_manifest_id" });
    }
    seenManifest.add(row.exportId);
    manifestIds.push(row.exportId);
    if (calculatorExportIdBlockedFromDistribution(row.exportId)) {
      mismatches.push({ exportId: row.exportId, kind: "disallowed_export_id" });
    } else if (!expectedSet.has(row.exportId)) {
      mismatches.push({ exportId: row.exportId, kind: "unexpected_export_id" });
    }
  }
  if (!manifest.datasets?.length && expectedSet.size) {
    mismatches.push({ kind: "empty_manifest", expectedCount: expectedSet.size });
  }
  const byParent = new Map();
  for (const definition of expected) {
    if (!definition.parentDatasetId) continue;
    if (!byParent.has(definition.parentDatasetId)) byParent.set(definition.parentDatasetId, []);
    byParent.get(definition.parentDatasetId).push(definition);
  }
  for (const [parentDatasetId, rows] of byParent) {
    const missing = rows.filter((definition) => !seenManifest.has(definition.id));
    if (missing.length) {
      mismatches.push({
        kind: "missing_parent_export_kind",
        parentDatasetId,
        missingIds: missing.map((definition) => definition.id),
        missingKinds: missing.map((definition) => definition.kind),
      });
    }
  }
  for (const exportId of expectedSet) {
    if (!seenManifest.has(exportId)) {
      mismatches.push({ exportId, kind: "missing_export_id" });
    }
  }
  let diskIds = [];
  try {
    diskIds = (await readdir(calculatorDir()))
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -".json".length));
  } catch (error) {
    if (error.code !== "ENOENT") {
      mismatches.push({ kind: "calculator_directory_unreadable", detail: error.message });
    }
  }
  const diskSet = new Set(diskIds);
  for (const exportId of diskSet) {
    const rel = `assets/data/historical/calculator/${exportId}.json`;
    if (!expectedSet.has(exportId) || isBlockedPublicAssetRelativePath(rel)) {
      mismatches.push({
        exportId,
        kind: isBlockedPublicAssetRelativePath(rel) ? "disallowed_export_file" : "orphaned_export_file",
      });
    }
  }
  for (const exportId of expectedSet) {
    if (!diskSet.has(exportId)) {
      mismatches.push({ exportId, kind: "missing_export_file" });
    }
  }
  if (options.exportId) {
    const intended = expected.find((definition) => definition.id === options.exportId);
    if (!intended) {
      mismatches.push({ exportId: options.exportId, kind: "targeted_export_not_public" });
    } else if (!diskSet.has(options.exportId) || !seenManifest.has(options.exportId)) {
      mismatches.push({
        exportId: options.exportId,
        kind: "targeted_export_absent",
        onDisk: diskSet.has(options.exportId),
        inManifest: seenManifest.has(options.exportId),
      });
    }
  }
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
    if (!row?.exportId || !expectedSet.has(row.exportId) || !diskSet.has(row.exportId)) continue;
    const filePath = path.join(PATHS.repoRoot, row.browserAssetPath);
    try {
      await access(filePath);
    } catch {
      mismatches.push({ exportId: row.exportId, kind: "export_file_missing" });
      continue;
    }
    const payload = await readJson(filePath);
    const recomputed = calculatorExportContentFingerprint(payload);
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

    const definition = definitionSource.find((item) => item.id === row.exportId);
    if (
      definition?.parentDatasetId &&
      payload.parentCanonicalDatasetId !== definition.parentDatasetId
    ) {
      mismatches.push({
        exportId: row.exportId,
        kind: "export_parent_mismatch",
        configuredParent: definition.parentDatasetId,
        fileParent: payload.parentCanonicalDatasetId,
      });
      continue;
    }
    if (!definition?.parentDatasetId && payload.parentCanonicalDatasetId) {
      mismatches.push({
        exportId: row.exportId,
        kind: "export_parent_mismatch",
        configuredParent: null,
        fileParent: payload.parentCanonicalDatasetId,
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
  return {
    ok: mismatches.length === 0,
    aligned,
    expectedCount: expectedSet.size,
    mismatches,
  };
}