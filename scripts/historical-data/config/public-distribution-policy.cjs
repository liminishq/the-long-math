"use strict";

const fs = require("node:fs");
const path = require("node:path");

/**
 * Single public-distribution policy for historical datasets and calculator exports.
 * The ESM module and the build filter both load this file.
 *
 * Bank of Canada terms §2.3: the Bank does not grant reuse of third-party content
 * unless it expressly says so. BD.CDN.* benchmark yields incorporate CanDeal data.
 * A file being present or downloadable is not reuse permission.
 */

const PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS = new Set([
  "boc-canada-bond-2y-yield-daily",
  "boc-canada-bond-5y-yield-daily",
  "boc-canada-bond-10y-yield-daily",
  "boc-canada-bond-long-yield-daily",
]);

/**
 * Reversible editorial hold. Historical redistribution of the Freddie Mac
 * Primary Mortgage Market Survey is not clarified. These parents stay internal
 * until that is settled. This is not a finding that every Freddie Mac use is
 * prohibited. The linking policy distinguishes automatically updated website
 * content from other uses. Private weekly observations and derived series stay.
 */
const PMMS_WITHHELD_CANONICAL_PARENTS = new Set([
  "fred-us-mortgage-15y-fixed-weekly",
  "fred-us-mortgage-30y-fixed-weekly",
]);

const PMMS_WITHHOLD_REASON = "rights_withheld_pmms";
const PMMS_WITHHOLD_CONFLICT = "pmms_historical_redistribution_pending_clarification";
const PMMS_WITHHOLD_DETAIL =
  "Reversible editorial hold. The 15-year and 30-year Freddie Mac Primary Mortgage Market Survey series stay internal until historical redistribution rights are clarified. This is not a finding that every Freddie Mac use is prohibited. Freddie Mac's linking policy distinguishes automatically updated website content from other uses. Weekly observations, normalized parents, and derived series remain in the private store.";

function withheldCanonicalParentIds() {
  return [...PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS, ...PMMS_WITHHELD_CANONICAL_PARENTS];
}

function isPmmsCanonicalParent(parentId) {
  return PMMS_WITHHELD_CANONICAL_PARENTS.has(parentId);
}

function isWithheldCanonicalParent(parentId) {
  return (
    PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS.has(parentId) ||
    PMMS_WITHHELD_CANONICAL_PARENTS.has(parentId)
  );
}

function exportIdBelongsToParent(exportId, parentId) {
  return exportId === `calc-${parentId}` || exportId.startsWith(`calc-${parentId}-`);
}

function isPmmsExportId(exportId) {
  if (!exportId || typeof exportId !== "string") return false;
  for (const parentId of PMMS_WITHHELD_CANONICAL_PARENTS) {
    if (exportIdBelongsToParent(exportId, parentId)) return true;
  }
  return false;
}

function isCandealExportId(exportId) {
  if (!exportId || typeof exportId !== "string") return false;
  if (LEGACY_SHORT_CALCULATOR_EXPORT_IDS.includes(exportId)) return true;
  if (BOND_CALC_EXPORT_ID.test(exportId)) return true;
  for (const parentId of PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS) {
    if (exportIdBelongsToParent(exportId, parentId)) return true;
  }
  return false;
}

const CANONICAL_PARENT_BLOCK_NOTES = {
  "boc-canada-bond-2y-yield-daily":
    "Valet BD.CDN.2YR.DQ.YLD (CanDeal). Use Statistics Canada monthly selected benchmark (statcan-ca-goc-benchmark-2y-yield-monthly) for public comparison tables.",
  "boc-canada-bond-5y-yield-daily":
    "Valet BD.CDN.5YR.DQ.YLD (CanDeal). Use statcan-ca-goc-benchmark-5y-yield-monthly for public tables.",
  "boc-canada-bond-10y-yield-daily":
    "Valet BD.CDN.10YR.DQ.YLD (CanDeal). Use statcan-ca-goc-benchmark-10y-yield-monthly for public tables.",
  "boc-canada-bond-long-yield-daily":
    "Valet BD.CDN.LONG.DQ.YLD (CanDeal). Use statcan-ca-goc-long-benchmark-yield-monthly for public tables.",
};

const PUBLIC_DISTRIBUTION_BLOCK_REASON_EN =
  "Bank of Canada Valet benchmark bond yields (BD.CDN.*) incorporate proprietary CanDeal data. The Bank does not authorize commercial use, redistribution, or republication of these extracts (Bank of Canada terms of use, section 2.3; Valet series metadata). A generic link to the Bank's terms does not grant reuse of this third-party content.";

const BOND_MATURITIES = ["2y", "5y", "10y", "long"];
const LEGACY_SHORT_EXPORT_SUFFIXES = [
  "monthly",
  "annual-avg-yield",
  "year-end-yield",
  "annual-min-yield",
  "annual-max-yield",
];

const CANONICAL_EXPORT_KINDS = new Set([
  "monthly_returns",
  "annual_returns",
  "monthly_index",
  "annual_index",
  "monthly_inflation",
  "annual_inflation",
  "fx_month_end",
  "fx_month_avg",
  "fx_year_end",
  "fx_year_avg",
  "fx_daily",
  "monthly_yield",
  "monthly_yield_published_average",
  "monthly_yield_official_reference",
  "annual_yield_average",
  "annual_yield_year_end",
  "annual_yield_minimum",
  "annual_yield_maximum",
]);

const LEGACY_SHORT_CALCULATOR_EXPORT_IDS = BOND_MATURITIES.flatMap((maturity) =>
  LEGACY_SHORT_EXPORT_SUFFIXES.map((suffix) => `calc-boc-canada-bond-${maturity}-${suffix}`)
);

const BOND_CALC_EXPORT_ID = /^calc-boc-canada-bond-(2y|5y|10y|long)(?:[.-]|$)/;
const LINEAGE_ID =
  /"(?:datasetId|parentCanonicalDatasetId|parentDatasetId)"\s*:\s*"([^"]+)"/g;

function normalizeRel(relativePath) {
  return String(relativePath || "").replace(/\\/g, "/");
}

function isCanonicalParentPubliclyDistributable(parentId) {
  if (!parentId) return false;
  return !isWithheldCanonicalParent(parentId);
}

function calculatorExportIdBlockedFromDistribution(exportId) {
  if (!exportId || typeof exportId !== "string") return true;
  return isCandealExportId(exportId) || isPmmsExportId(exportId);
}

function isBlockedPublicAssetRelativePath(relativePath) {
  const rel = normalizeRel(relativePath);
  const base = rel.split("/").pop() || "";
  const exportId = base.endsWith(".json") ? base.slice(0, -".json".length) : base;
  if (calculatorExportIdBlockedFromDistribution(exportId) && BOND_CALC_EXPORT_ID.test(exportId)) {
    return true;
  }
  if (LEGACY_SHORT_CALCULATOR_EXPORT_IDS.includes(exportId)) return true;
  if (isPmmsExportId(exportId)) return true;
  for (const parent of withheldCanonicalParentIds()) {
    if (rel === `assets/data/historical/${parent}.json`) return true;
    if (rel.endsWith(`/${parent}.json`) && rel.includes("assets/data/historical/")) return true;
    if (rel.endsWith(`/${parent}.json`) && rel.includes("assets/data/cache/")) return true;
    const prefix = `assets/data/historical/calculator/calc-${parent}`;
    if (rel === `${prefix}.json` || rel.startsWith(`${prefix}-`)) return true;
    if (rel.includes(`/calculator/calc-${parent}.json`) || rel.includes(`/calculator/calc-${parent}-`)) {
      return true;
    }
  }
  return false;
}

function lineageIdsInText(text) {
  const ids = [];
  if (!text) return ids;
  LINEAGE_ID.lastIndex = 0;
  let match;
  const source = String(text);
  while ((match = LINEAGE_ID.exec(source))) ids.push(match[1]);
  return ids;
}

function isPrivateOperatorMetadataPath(relativePath) {
  const rel = normalizeRel(relativePath);
  return (
    rel === "data/historical" ||
    rel.startsWith("data/historical/") ||
    rel === "scripts" ||
    rel.startsWith("scripts/") ||
    rel === "audit-export" ||
    rel.startsWith("audit-export/") ||
    rel === "node_modules" ||
    rel.startsWith("node_modules/")
  );
}

function isDocumentationMentionPath(relativePath) {
  return /\.(md|html|txt|css|js|mjs|cjs)$/i.test(normalizeRel(relativePath));
}

function publicHistoricalHeadIsBlocked(headText) {
  return lineageIdsInText(headText).some((id) => isWithheldCanonicalParent(id));
}

function expectedCommercialAssetPath(indexId, exportId) {
  if (!indexId || !exportId) return null;
  if (exportId.endsWith("-annual")) {
    return `assets/data/market-indexes/${indexId}/annual-total-returns.json`;
  }
  if (exportId.endsWith("-monthly")) {
    return `assets/data/market-indexes/${indexId}/monthly-total-returns.json`;
  }
  return null;
}

function decision(action, reason, extra = {}) {
  return {
    action,
    reason,
    conflicts: extra.conflicts || [],
    detail: extra.detail || null,
    parentDatasetId: extra.parentDatasetId || null,
    externalRegistryId: extra.externalRegistryId || null,
    definitionId: extra.definitionId || null,
  };
}

/**
 * Explicit publication decision by definition type.
 * Canonical exports require a known eligible parent.
 * Approved external indexes require the commercial registry, id, path, and later file bindings.
 * A missing parent is never treated as permission.
 */
function classifyCalculatorExport(definition, context = {}) {
  const knownParents = context.knownParents || new Map();
  const commercialIndexes = context.commercialIndexes || [];
  if (!definition || typeof definition !== "object" || typeof definition.id !== "string" || !definition.id) {
    return decision("reject", "malformed_definition", {
      conflicts: ["missing_export_id"],
      definitionId: definition?.id || null,
    });
  }
  const definitionId = definition.id;
  if (definition.kind !== "external_market_index" && isPmmsExportId(definitionId)) {
    const parentDatasetId = definition.parentDatasetId || null;
    return decision("withhold", PMMS_WITHHOLD_REASON, {
      conflicts: [PMMS_WITHHOLD_CONFLICT, "blocked_export_id"],
      detail: PMMS_WITHHOLD_DETAIL,
      parentDatasetId,
      definitionId,
    });
  }
  if (
    definition.kind !== "external_market_index" &&
    isCandealExportId(definitionId)
  ) {
    const parentDatasetId = definition.parentDatasetId || null;
    return decision("withhold", "rights_withheld_candeal", {
      conflicts: ["blocked_export_id"],
      detail: (parentDatasetId && CANONICAL_PARENT_BLOCK_NOTES[parentDatasetId]) || PUBLIC_DISTRIBUTION_BLOCK_REASON_EN,
      parentDatasetId,
      definitionId,
    });
  }

  if (definition.kind === "external_market_index") {
    if (definition.parentDatasetId) {
      return decision("reject", "configuration_conflict", {
        conflicts: ["external_index_must_not_declare_canonical_parent"],
        parentDatasetId: definition.parentDatasetId,
        definitionId,
        detail: "Approved external indexes bind to the commercial registry, not a canonical parent. A missing or extra parent is not implied permission.",
      });
    }
    const registryId = definition.externalRegistryId;
    const assetPath = normalizeRel(definition.externalAssetPath);
    if (!registryId || !assetPath) {
      return decision("reject", "malformed_external_index", {
        conflicts: ["missing_external_registry_or_path"],
        definitionId,
      });
    }
    const entry = commercialIndexes.find((row) => row && row.id === registryId);
    if (!entry) {
      return decision("reject", "unrecognized_external_index", {
        conflicts: ["external_id_not_in_commercial_registry"],
        externalRegistryId: registryId,
        definitionId,
      });
    }
    if (entry.dataStatus !== "validated" || entry.status !== "active") {
      return decision("reject", "external_index_not_approved", {
        conflicts: ["commercial_registry_not_validated"],
        externalRegistryId: registryId,
        definitionId,
        detail: `${registryId} status=${entry.status || "unknown"} dataStatus=${entry.dataStatus || "unknown"}`,
      });
    }
    const expectedPath = expectedCommercialAssetPath(registryId, definitionId);
    if (!expectedPath || assetPath !== expectedPath) {
      return decision("reject", "external_path_not_approved", {
        conflicts: ["external_asset_path_mismatch"],
        externalRegistryId: registryId,
        definitionId,
        detail: expectedPath,
      });
    }
    return decision("publish", "approved_external_market_index", {
      externalRegistryId: registryId,
      definitionId,
      detail: "Requires validated commercial metadata, dataVersion, and source sha256 before the file is written.",
    });
  }

  if (!CANONICAL_EXPORT_KINDS.has(definition.kind)) {
    return decision("reject", "unknown_or_malformed_kind", {
      conflicts: ["unknown_export_kind"],
      definitionId,
      detail: definition.kind ? String(definition.kind) : "missing_kind",
    });
  }

  const parentDatasetId = definition.parentDatasetId;
  if (!parentDatasetId || typeof parentDatasetId !== "string") {
    return decision("reject", "missing_parent", {
      conflicts: ["canonical_export_requires_known_parent"],
      definitionId,
      detail: "A canonical calculator export cannot be published without a parent dataset id.",
    });
  }
  const parent = knownParents.get(parentDatasetId);
  if (!parent) {
    return decision("reject", "unknown_parent", {
      conflicts: ["parent_not_in_dataset_registry"],
      parentDatasetId,
      definitionId,
    });
  }
  if (isPmmsCanonicalParent(parentDatasetId)) {
    return decision("withhold", PMMS_WITHHOLD_REASON, {
      conflicts: [PMMS_WITHHOLD_CONFLICT],
      parentDatasetId,
      definitionId,
      detail: PMMS_WITHHOLD_DETAIL,
    });
  }
  if (
    PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS.has(parentDatasetId) ||
    parent.redistributionBlocked
  ) {
    return decision("withhold", "rights_withheld_candeal", {
      conflicts: ["candeal_benchmark_not_redistributable"],
      parentDatasetId,
      definitionId,
      detail: CANONICAL_PARENT_BLOCK_NOTES[parentDatasetId] || PUBLIC_DISTRIBUTION_BLOCK_REASON_EN,
    });
  }
  if (parent.publicExport === false) {
    return decision("reject", "parent_not_public", {
      conflicts: ["parent_public_export_disabled"],
      parentDatasetId,
      definitionId,
    });
  }
  return decision("publish", "canonical_parent_eligible", {
    parentDatasetId,
    definitionId,
  });
}

function publicHistoricalFileIsDistributable(relativePath, headText) {
  if (isBlockedPublicAssetRelativePath(relativePath)) return false;
  if (headText && publicHistoricalHeadIsBlocked(headText)) return false;
  return true;
}

function scanPublicDistributionTree(rootDir, options = {}) {
  if (!rootDir || !fs.existsSync(rootDir)) {
    return { ok: false, reason: "output_missing", violations: [], allowedFound: [] };
  }
  const violations = [];
  const allowedFound = [];
  const required = options.requiredRelativePaths || [];
  let filesScanned = 0;
  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      violations.push({
        rel: path.relative(rootDir, dir).split(path.sep).join("/"),
        kind: "unreadable_directory",
        code: error.code || "READ_FAILED",
        message: error.message,
      });
      return;
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(rootDir, abs).split(path.sep).join("/");
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      filesScanned += 1;
      if (isPrivateOperatorMetadataPath(rel) || isDocumentationMentionPath(rel)) {
        if (required.includes(rel)) allowedFound.push(rel);
        continue;
      }
      if (isBlockedPublicAssetRelativePath(rel)) {
        violations.push({ rel, kind: "blocked_path" });
      }
      if (rel.endsWith(".json")) {
        let text = "";
        try {
          text = fs.readFileSync(abs, "utf8");
        } catch (error) {
          violations.push({
            rel,
            kind: "unreadable",
            code: error.code || "READ_FAILED",
            message: error.message,
          });
          continue;
        }
        if (publicHistoricalHeadIsBlocked(text)) {
          violations.push({ rel, kind: "blocked_lineage" });
        }
        if (rel.endsWith("calculator-manifest.json") || rel.endsWith("assets/data/historical/registry.json")) {
          try {
            const parsed = JSON.parse(fs.readFileSync(abs, "utf8"));
            const rows = parsed.datasets || parsed.indexes || [];
            for (const row of rows) {
              const id = row.exportId || row.id;
              if (id && isWithheldCanonicalParent(id)) {
                violations.push({ rel, kind: "blocked_registry_id", id });
              }
              if (row.exportId && calculatorExportIdBlockedFromDistribution(row.exportId)) {
                violations.push({ rel, kind: "blocked_manifest_id", id: row.exportId });
              }
              const parent = row.parentCanonicalDatasetId || row.parentDatasetId;
              if (parent && isWithheldCanonicalParent(parent)) {
                violations.push({ rel, kind: "blocked_lineage_record", id: row.exportId || row.id || null });
              }
            }
          } catch (error) {
            violations.push({ rel, kind: "registry_unparseable", message: error.message });
          }
        }
      }
      if (required.includes(rel)) allowedFound.push(rel);
    }
  }
  walk(rootDir);
  for (const rel of required) {
    if (!allowedFound.includes(rel)) violations.push({ rel, kind: "allowed_asset_missing" });
  }
  return {
    ok: violations.length === 0,
    reason: violations.length ? "violations" : "clean",
    violations,
    allowedFound,
    filesScanned,
  };
}

function interpretUnlinkError(error) {
  if (!error) return null;
  if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
  return {
    code: error.code || "UNKNOWN",
    message: error.message || String(error),
  };
}

module.exports = {
  PUBLIC_DISTRIBUTION_BLOCKED_CANONICAL_PARENTS,
  PMMS_WITHHELD_CANONICAL_PARENTS,
  PMMS_WITHHOLD_REASON,
  PMMS_WITHHOLD_DETAIL,
  withheldCanonicalParentIds,
  CANONICAL_PARENT_BLOCK_NOTES,
  PUBLIC_DISTRIBUTION_BLOCK_REASON_EN,
  LEGACY_SHORT_CALCULATOR_EXPORT_IDS,
  CANONICAL_EXPORT_KINDS,
  isCanonicalParentPubliclyDistributable,
  calculatorExportIdBlockedFromDistribution,
  isBlockedPublicAssetRelativePath,
  lineageIdsInText,
  publicHistoricalHeadIsBlocked,
  isPrivateOperatorMetadataPath,
  isDocumentationMentionPath,
  expectedCommercialAssetPath,
  classifyCalculatorExport,
  interpretUnlinkError,
  publicHistoricalFileIsDistributable,
  scanPublicDistributionTree,
};
