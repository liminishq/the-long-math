/**
 * Calculator-facing exports for the historical interest-rate reference tool.
 */

import { INTEREST_RATE_DATASET_DEFINITIONS } from "./interest-rate-datasets.mjs";
import { DATASET_DEFINITIONS } from "./datasets.mjs";

/** Legacy BoC/FRED yield parents defined in datasets.mjs before interest-rate expansion. */
const LEGACY_INTEREST_PARENT_IDS = [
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

/** Retain stable export ids wired into existing calculators. */
const LEGACY_MONTHLY_EXPORT_ID = {
  "boc-tbill-3m-yield-daily": "calc-boc-tbill-3m-month-end-yield",
  "fred-us-treasury-10y-yield-daily": "calc-fred-us-treasury-10y-month-end-yield",
};

/**
 * Monthly export ids already owned by static production calculator definitions.
 * The interest-rate builder must not emit a second definition with the same id.
 */
export const STATIC_OWNED_EXPORT_IDS = new Set([
  "calc-boc-tbill-3m-month-end-yield",
  "calc-fred-us-treasury-10y-month-end-yield",
]);

/**
 * Parents deliberately omitted from browser exports.
 * None of the acquired reference-tool series are omitted. Daily and published-monthly
 * US series are both exported under distinct ids; preference is recorded separately.
 */
export const INTENTIONAL_EXPORT_EXCLUSIONS = [];

/** When two canonical datasets overlap, prefer one browser export (provenance retained on both parents). */
export const PREFERRED_BROWSER_EXPORT_BY_PARENT = {
  "boc-tbill-3m-yield-daily": true,
  "statcan-ca-tbill-3m-yield-monthly": false,
  "boc-tbill-6m-yield-daily": true,
  "statcan-ca-tbill-6m-yield-monthly": false,
  "boc-prime-rate-posted-monthly-historical": true,
  "statcan-ca-prime-rate-monthly": false,
  "boc-posted-mortgage-5-year-monthly-historical": true,
  "statcan-ca-posted-mortgage-5y-monthly": false,
  "boc-posted-gic-1-year-monthly-historical": true,
  "statcan-ca-posted-gic-1y-monthly": false,
  "boc-posted-gic-5-year-monthly-historical": true,
  "statcan-ca-posted-gic-5y-monthly": false,
  // BoC BD.CDN.* business-daily benchmarks are not publicly distributed (CanDeal).
  // StatCan monthly selected benchmarks are the public browser exports for GoC yields.
  "statcan-ca-goc-benchmark-2y-yield-monthly": true,
  "statcan-ca-goc-benchmark-5y-yield-monthly": true,
  "statcan-ca-goc-benchmark-10y-yield-monthly": true,
  "statcan-ca-goc-long-benchmark-yield-monthly": true,
  "fred-us-tbill-3m-yield-daily": true,
  "fred-us-treasury-3m-yield-monthly": false,
  "fred-us-prime-daily": false,
  "fred-us-prime-monthly": true,
  "fred-us-fed-funds-effective-daily": false,
  "fred-us-fed-funds-effective-monthly": true,
};

export function allInterestRateCanonicalDefinitions() {
  const byId = new Map();
  for (const def of INTEREST_RATE_DATASET_DEFINITIONS) {
    byId.set(def.id, def);
  }
  for (const id of LEGACY_INTEREST_PARENT_IDS) {
    if (!byId.has(id)) {
      const def = DATASET_DEFINITIONS.find((row) => row.id === id);
      if (def) byId.set(id, def);
    }
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

function monthlyExportIdFor(def) {
  const legacy = LEGACY_MONTHLY_EXPORT_ID[def.id];
  if (legacy) return legacy;
  if (/-monthly$/.test(def.id) || /-monthly-historical$/.test(def.id)) {
    return `calc-${def.id}`;
  }
  return `calc-${def.id}-monthly`;
}

function monthlyExportKind(def) {
  if (def.parser === "fred_monthly_yield") {
    return def.fredPublishedMonthlyMethod === "average"
      ? "monthly_yield_published_average"
      : "monthly_yield_official_reference";
  }
  if (def.parser === "statcan_monthly_interest" || def.parser === "boc_monthly_reference_rate") {
    return "monthly_yield_official_reference";
  }
  return "monthly_yield";
}

function exportPlan(def) {
  const parser = def.parser;
  if (!["boc_yield", "fred_yield", "fred_monthly_yield", "statcan_monthly_interest", "boc_monthly_reference_rate"].includes(parser)) {
    return null;
  }
  return {
    monthlyKind: monthlyExportKind(def),
    annualKinds: ["annual_yield_average", "annual_yield_year_end", "annual_yield_minimum", "annual_yield_maximum"],
  };
}

function annualExportId(datasetId, kind) {
  switch (kind) {
    case "annual_yield_average":
      return `calc-${datasetId}-annual-avg-yield`;
    case "annual_yield_year_end":
      return `calc-${datasetId}-year-end-yield`;
    case "annual_yield_minimum":
      return `calc-${datasetId}-annual-min-yield`;
    case "annual_yield_maximum":
      return `calc-${datasetId}-annual-max-yield`;
    default:
      throw new Error(`unknown annual export kind ${kind}`);
  }
}

function buildExportsForDataset(def) {
  const plan = exportPlan(def);
  if (!plan) return [];
  const category = def.category ?? "interest_rates";
  const preferred = PREFERRED_BROWSER_EXPORT_BY_PARENT[def.id] ?? true;
  const exports = [];
  const monthlyId = monthlyExportIdFor(def);
  if (!STATIC_OWNED_EXPORT_IDS.has(monthlyId)) {
    exports.push({
      id: monthlyId,
      parentDatasetId: def.id,
      kind: plan.monthlyKind,
      category,
      nameEn: def.nameEn,
      nameFr: def.nameFr ?? null,
      financialClassification: def.financialClassification ?? null,
      notHoldingPeriodReturn: true,
      preferredBrowserExport: preferred,
    });
  }
  for (const annualKind of plan.annualKinds) {
    exports.push({
      id: annualExportId(def.id, annualKind),
      parentDatasetId: def.id,
      kind: annualKind,
      category,
      nameEn: def.nameEn,
      nameFr: def.nameFr ?? null,
      financialClassification: def.financialClassification ?? null,
      notHoldingPeriodReturn: true,
      preferredBrowserExport: preferred,
    });
  }
  return exports;
}

export const INTEREST_RATE_CALCULATOR_EXPORTS = allInterestRateCanonicalDefinitions().flatMap(
  buildExportsForDataset
);