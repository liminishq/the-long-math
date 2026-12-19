import path from "node:path";
import { DATASET_DEFINITIONS } from "../config/datasets.mjs";
import { PATHS } from "./paths.mjs";
import { mkdir } from "node:fs/promises";
import { normalizeAll, normalizeDataset } from "./normalize.mjs";
import { validateAllDatasets } from "./validate-all.mjs";
import {
  snapshotCanonicalDatasets,
  buildStagingPromotionPreview,
  promoteAllStaging,
  promoteStagingDataset,
} from "./staging.mjs";
import { exportPublicDatasets } from "./export-public.mjs";
import { exportCalculatorDatasets } from "./export-calculator.mjs";
import { buildRegistry } from "./registry.mjs";
import { verifyPublicationAlignment } from "./publication.mjs";
import { reconcileAllFrenchDatasets } from "./reconcile-french.mjs";
import { writeJson } from "./io.mjs";

async function regenerateDerivedAgainstPromotedParents(options = {}) {
  const derived = DATASET_DEFINITIONS.filter(
    (definition) => definition.parser === "derived_market" || definition.parser === "derived_rf"
  ).filter((definition) => {
    if (!options.datasetId) return true;
    return definition.id === options.datasetId || definition.derivedFrom === options.datasetId;
  });
  const results = [];
  for (const definition of derived) {
    try {
      await normalizeDataset(definition.id, {
        staging: true,
        localOnly: true,
        parentSource: "canonical",
      });
      const promoted = await promoteStagingDataset(definition.id, {
        ...options,
        snapshotBeforePromote: false,
      });
      results.push({ id: definition.id, ok: promoted.ok === true, promotion: promoted });
    } catch (error) {
      results.push({ id: definition.id, ok: false, error: error.message });
    }
  }
  return {
    ok: results.every((row) => row.ok),
    results,
    failed: results.filter((row) => !row.ok).length,
  };
}

function classifyDatasetLocalEligibility(definition) {
  if (definition.source === "kenneth_french") {
    return {
      id: definition.id,
      mode: "zip_normalize",
      source: path.join(PATHS.sources, "kenneth_french", definition.zipFile),
    };
  }
  if (definition.parser === "statcan_cpi") {
    return { id: definition.id, mode: "statcan_zip_or_rederive", source: path.join(PATHS.sources, "statcan-cpi.zip") };
  }
  if (definition.parser === "bls_cpi") {
    return { id: definition.id, mode: "rederive_from_canonical_levels" };
  }
  if (
    definition.parser === "boc_fx" ||
    definition.parser === "boc_yield" ||
    definition.parser === "fred_yield" ||
    definition.parser === "fred_monthly_yield" ||
    definition.parser === "boc_monthly_reference_rate" ||
    definition.parser === "statcan_monthly_interest"
  ) {
    return { id: definition.id, mode: "reaggregate_from_canonical_daily" };
  }
  if (definition.parser === "derived_market" || definition.parser === "derived_rf") {
    return { id: definition.id, mode: "derived_from_parent_in_staging" };
  }
  return { id: definition.id, mode: "unsupported", reason: "no_retained_source" };
}

export async function runRefreshLocal(options = {}) {
  await mkdir(PATHS.stagingNormalized, { recursive: true });

  const eligibility = DATASET_DEFINITIONS.map(classifyDatasetLocalEligibility);
  const snapshotted = await snapshotCanonicalDatasets(options);

  const normalizeResults = await normalizeAll({
    ...options,
    localOnly: true,
    staging: true,
    continueOnError: true,
  });

  const stagingValidation = await validateAllDatasets({
    ...options,
    normalizedDir: PATHS.stagingNormalized,
    treatMissingAsSkipped: true,
  });

  const promotionPreview = await buildStagingPromotionPreview(options);

  let promotion = null;
  if (options.promote) {
    if (stagingValidation.failed > 0) {
      promotion = {
        ok: false,
        error: "staging_validation_blocked_promotion",
        failed: stagingValidation.failed,
        missing: stagingValidation.missing,
      };
    } else {
      promotion = await promoteAllStaging(options);
    }
  }

  let derivedRegeneration = null;
  if (options.promote && promotion?.ok === true) {
    derivedRegeneration = await regenerateDerivedAgainstPromotedParents(options);
  }

  let exportResult = null;
  let registry = null;
  let publication = null;
  if (options.promote && promotion?.ok === true && derivedRegeneration?.ok !== false) {
    exportResult = await exportPublicDatasets(options);
    if (exportResult.ok) {
      registry = await buildRegistry();
      const calculatorExport = await exportCalculatorDatasets(options);
      exportResult.calculatorExport = {
        ok: calculatorExport.ok,
        exported: calculatorExport.exported.length,
        skipped: calculatorExport.skipped,
      };
      publication = await verifyPublicationAlignment(options);
    }
  }

  const frenchReconciliation = await reconcileAllFrenchDatasets(options);

  const report = {
    generatedAt: new Date().toISOString(),
    phase: "2B_refresh_local",
    snapshottedIds: snapshotted,
    eligibility,
    normalizeResults,
    stagingValidation,
    promotionPreview,
    promotion,
    derivedRegeneration,
    exportResult,
    publication,
    frenchReconciliation,
    unregenerated: eligibility.filter((row) => row.mode === "unsupported"),
  };

  const reportPath = path.join(PATHS.reports, "phase2b-refresh-local.json");
  await writeJson(reportPath, report);
  return report;
}