/**
 * Public redistribution eligibility for historical rate datasets and calculator exports.
 * Implementation lives in public-distribution-policy.cjs so the build filter cannot drift.
 */
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { DATASET_DEFINITIONS } from "./datasets.mjs";
import { PATHS, refreshPaths } from "../lib/paths.mjs";

const require = createRequire(import.meta.url);
const policy = require("./public-distribution-policy.cjs");

export const PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS =
  policy.PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS;
export const PMMS_WITHHELD_CANONICAL_PARENTS = policy.PMMS_WITHHELD_CANONICAL_PARENTS;
export const PMMS_WITHHOLD_REASON = policy.PMMS_WITHHOLD_REASON;
export const PMMS_WITHHOLD_DETAIL = policy.PMMS_WITHHOLD_DETAIL;
export const withheldCanonicalParentIds = policy.withheldCanonicalParentIds;
export const CANONICAL_PARENT_BLOCK_NOTES = policy.CANONICAL_PARENT_BLOCK_NOTES;
export const PUBLIC_DISTRIBUTION_BLOCK_REASON_EN = policy.PUBLIC_DISTRIBUTION_BLOCK_REASON_EN;
export const LEGACY_SHORT_CALCULATOR_EXPORT_IDS = policy.LEGACY_SHORT_CALCULATOR_EXPORT_IDS;
export const CANONICAL_EXPORT_KINDS = policy.CANONICAL_EXPORT_KINDS;

export const isCanonicalParentPubliclyDistributable = policy.isCanonicalParentPubliclyDistributable;
export const calculatorExportIdBlockedFromDistribution =
  policy.calculatorExportIdBlockedFromDistribution;
export const isBlockedPublicAssetRelativePath = policy.isBlockedPublicAssetRelativePath;
export const lineageIdsInText = policy.lineageIdsInText;
export const publicHistoricalHeadIsBlocked = policy.publicHistoricalHeadIsBlocked;
export const expectedCommercialAssetPath = policy.expectedCommercialAssetPath;
export const classifyCalculatorExport = policy.classifyCalculatorExport;
export const interpretUnlinkError = policy.interpretUnlinkError;
export const publicHistoricalFileIsDistributable = policy.publicHistoricalFileIsDistributable;
export const scanPublicDistributionTree = policy.scanPublicDistributionTree;

/**
 * Canonical dataset ids permitted for the Historical Interest Rates reference tool.
 * This allowlist does not, by itself, control which files the static build copies.
 */
export const INTEREST_RATE_TABLE_PUBLIC_PARENT_IDS = [
  "boc-prime-rate-daily",
  "boc-overnight-rate-daily",
  "boc-bank-rate-daily",
  "boc-bank-rate-monthly-historical",
  "boc-posted-mortgage-1-year-daily",
  "boc-posted-mortgage-3-year-daily",
  "boc-posted-mortgage-5-year-daily",
  "boc-posted-mortgage-1-year-monthly-historical",
  "boc-posted-mortgage-3-year-monthly-historical",
  "boc-posted-mortgage-5-year-monthly-historical",
  "boc-posted-gic-1-year-daily",
  "boc-posted-gic-3-year-daily",
  "boc-posted-gic-5-year-daily",
  "boc-posted-gic-1-year-monthly-historical",
  "boc-posted-gic-3-year-monthly-historical",
  "boc-posted-gic-5-year-monthly-historical",
  "boc-prime-rate-posted-monthly-historical",
  "boc-mortgage-lending-insured-fixed-5y-plus-monthly",
  "boc-mortgage-lending-insured-variable-monthly",
  "boc-mortgage-lending-uninsured-fixed-5y-plus-monthly",
  "boc-mortgage-lending-uninsured-variable-monthly",
  "statcan-ca-avg-mortgage-lending-5y-monthly",
  "boc-tbill-1m-yield-daily",
  "boc-tbill-3m-yield-daily",
  "boc-tbill-6m-yield-daily",
  "boc-tbill-1y-yield-daily",
  "statcan-ca-tbill-3m-yield-monthly",
  "statcan-ca-tbill-6m-yield-monthly",
  "boc-posted-savings-daily-non-chequable",
  "statcan-ca-goc-benchmark-2y-yield-monthly",
  "statcan-ca-goc-benchmark-5y-yield-monthly",
  "statcan-ca-goc-benchmark-10y-yield-monthly",
  "statcan-ca-goc-long-benchmark-yield-monthly",
  "statcan-ca-goc-marketable-1to3y-yield-monthly",
  "statcan-ca-goc-marketable-3to5y-yield-monthly",
  "statcan-ca-goc-marketable-5to10y-yield-monthly",
  "statcan-ca-goc-marketable-over10y-yield-monthly",
  "statcan-ca-posted-mortgage-5y-monthly",
  "statcan-ca-posted-gic-1y-monthly",
  "statcan-ca-posted-gic-5y-monthly",
  "statcan-ca-prime-rate-monthly",
  "fred-us-fed-funds-effective-daily",
  "fred-us-fed-funds-effective-monthly",
  "fred-us-fed-funds-target-lower-daily",
  "fred-us-fed-funds-target-upper-daily",
  "fred-us-prime-daily",
  "fred-us-prime-monthly",
  "fred-us-tbill-3m-yield-daily",
  "fred-us-treasury-3m-yield-monthly",
  "fred-us-treasury-2y-yield-daily",
  "fred-us-treasury-5y-yield-daily",
  "fred-us-treasury-10y-yield-daily",
  "fred-us-treasury-30y-yield-daily",
];

const TABLE_PARENT_SET = new Set(INTEREST_RATE_TABLE_PUBLIC_PARENT_IDS);

export function isInterestRateTableParent(parentId) {
  return TABLE_PARENT_SET.has(parentId);
}

let commercialIndexCache = { root: null, indexes: null };

export function resetCommercialIndexCache() {
  commercialIndexCache = { root: null, indexes: null };
}

let knownParentCache = null;

function knownParentMap() {
  if (knownParentCache) return knownParentCache;
  const map = new Map();
  for (const definition of DATASET_DEFINITIONS) {
    map.set(definition.id, {
      id: definition.id,
      publicExport: definition.publicExport !== false,
      redistributionBlocked: Boolean(definition.redistributionBlockedReason),
    });
  }
  knownParentCache = map;
  return map;
}

async function loadCommercialIndexes() {
  refreshPaths();
  if (commercialIndexCache.root === PATHS.repoRoot && commercialIndexCache.indexes) {
    return commercialIndexCache.indexes;
  }
  const registryPath = path.join(PATHS.repoRoot, "assets/data/market-indexes/registry.json");
  const registry = JSON.parse(await readFile(registryPath, "utf8"));
  const indexes = Array.isArray(registry.indexes) ? registry.indexes : [];
  commercialIndexCache = { root: PATHS.repoRoot, indexes };
  return indexes;
}

async function assertCommercialBindings(definition) {
  refreshPaths();
  const metadataPath = path.join(
    PATHS.repoRoot,
    "assets/data/market-indexes",
    definition.externalRegistryId,
    "metadata.json"
  );
  const seriesPath = path.join(PATHS.repoRoot, definition.externalAssetPath);
  let metadata;
  let series;
  try {
    metadata = JSON.parse(await readFile(metadataPath, "utf8"));
    series = JSON.parse(await readFile(seriesPath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      reason: "commercial_bindings_unreadable",
      conflicts: [error.code || "read_failed"],
      detail: error.message,
    };
  }
  if (metadata.validation?.status !== "validated") {
    return {
      ok: false,
      reason: "commercial_source_not_validated",
      conflicts: ["validation_status"],
    };
  }
  if (!metadata.dataVersion || !metadata.source?.sha256) {
    return {
      ok: false,
      reason: "commercial_checksum_or_version_missing",
      conflicts: ["source_version"],
    };
  }
  if (metadata.indexId && metadata.indexId !== definition.externalRegistryId) {
    return {
      ok: false,
      reason: "commercial_index_id_mismatch",
      conflicts: ["index_id"],
    };
  }
  if (series.version && metadata.dataVersion && series.version !== metadata.dataVersion) {
    return {
      ok: false,
      reason: "commercial_series_version_mismatch",
      conflicts: ["data_version"],
      detail: `series ${series.version} metadata ${metadata.dataVersion}`,
    };
  }
  return {
    ok: true,
    dataVersion: metadata.dataVersion,
    sourceSha256: metadata.source.sha256,
  };
}

/**
 * @returns {Promise<{action:'publish'|'withhold'|'reject', reason:string, conflicts:string[], detail:?string, parentDatasetId:?string, definitionId:?string}>}
 */
export async function decideCalculatorExportDistribution(definition, options = {}) {
  refreshPaths();
  const needsRegistry = definition?.kind === "external_market_index";
  const commercialIndexes = options.commercialIndexes
    ? options.commercialIndexes
    : needsRegistry
      ? await loadCommercialIndexes()
      : [];
  const preliminary = classifyCalculatorExport(definition, {
    knownParents: options.knownParents || knownParentMap(),
    commercialIndexes,
  });
  if (preliminary.action !== "publish" || definition?.kind !== "external_market_index") {
    return preliminary;
  }
  if (options.skipFileBindings) return preliminary;
  const bindings = options.bindings || (await assertCommercialBindings(definition));
  if (!bindings.ok) {
    return {
      action: "reject",
      reason: bindings.reason,
      conflicts: bindings.conflicts || ["commercial_binding_failed"],
      detail: bindings.detail || null,
      parentDatasetId: null,
      externalRegistryId: definition.externalRegistryId,
      definitionId: definition.id,
    };
  }
  return {
    ...preliminary,
    sourceSha256: bindings.sourceSha256,
    dataVersion: bindings.dataVersion,
  };
}
