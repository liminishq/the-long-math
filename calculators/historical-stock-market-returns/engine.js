/**
 * Historical Stock Market Returns Calculator — analysis engine.
 *
 * Uses actual monthly equity returns and endpoint FX / CPI adjustments.
 * Does not forecast, simulate, or treat overlapping windows as independent.
 */

import {
  addMonths,
  loadMonthlyReturnSeries,
  monthToOrdinal,
  RECOMMENDED_CALCULATOR_EXPORTS,
} from "../../lib/historical-data.js";
import {
  endingValueFromGrowth,
  HISTORICAL_RETURN_ZERO_TOLERANCE,
  intersectWindowsByDates,
  monthLevelMapFromExport,
  rollingBuyAndHoldWindows,
  summarizeBuyAndHoldWindows,
} from "../../lib/historical-buy-and-hold.js";

export const SLUG = "historical-stock-market-returns";
export const MAX_HOLDING_YEARS = 40;
export const MIN_HOLDING_YEARS = 1;

export const EQUITY_MARKETS = [
  {
    id: "ff-us-broad-market",
    exportId: RECOMMENDED_CALCULATOR_EXPORTS.usBroadMarketMonthly,
    default: true,
    researchNotCommercial: true,
    commercialIndex: false,
    currency: "USD",
    nameEn: "US broad market (Kenneth French)",
    nameFr: "Marché américain élargi (Kenneth French)",
    sourceEn: "Kenneth French Data Library. Research portfolio with reinvested distributions. Not the S&P 500.",
    sourceFr: "Bibliothèque de données Kenneth French. Portefeuille de recherche avec distributions réinvesties. Il ne s'agit pas du S&P 500.",
  },
  {
    id: "sp500-tr",
    exportId: RECOMMENDED_CALCULATOR_EXPORTS.sp500Monthly,
    default: false,
    researchNotCommercial: false,
    commercialIndex: true,
    currency: "USD",
    nameEn: "S&P 500 Total Return Index",
    nameFr: "Indice de rendement total S&P 500",
    sourceEn: "S&P 500 total-return series with distributions reinvested. Commercial index; coverage begins when the ingested total-return history begins, not in 1926.",
    sourceFr: "Série de rendement total du S&P 500, distributions réinvesties. Indice commercial; la couverture commence au début de l'historique de rendement total intégré, et non en 1926.",
  },
];

export const PERIOD_PRESETS = [
  { id: "all", startYear: null },
  { id: "1950", startYear: 1950 },
  { id: "1970", startYear: 1970 },
  { id: "1990", startYear: 1990 },
  { id: "2000", startYear: 2000 },
  { id: "custom", startYear: null },
];

export const COMPARISON_OPTIONS = [
  "none",
  "usd_nominal",
  "usd_real",
  "cad_nominal",
  "cad_real",
];

export const HORIZON_REFERENCE_YEARS = [1, 5, 10, 15, 20, 30, 40];

export function exportContentFingerprint(payload) {
  if (!payload) return null;
  return payload.contentFingerprint || payload.validation?.contentFingerprint || null;
}

const LOCALE_MONEY_PATTERNS = [
  /^\d+$/,
  /^\d{1,3}(,\d{3})+$/,
  /^\d+\.\d+$/,
  /^\d{1,3}(,\d{3})+\.\d+$/,
  /^\d{1,3}(\s\d{3})+$/,
  /^\d{1,3}(\s\d{3})*,\d+$/,
  /^\d+,\d+$/,
];

function normalizeMoneyString(raw) {
  let s = String(raw).trim().replace(/\$/g, "").replace(/\u00a0/g, " ");
  const hasComma = s.includes(",");
  const hasDot = s.includes(".");
  if (hasComma && hasDot) {
    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");
    if (lastComma > lastDot) {
      s = s.replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/\s/g, "").replace(/,/g, "");
    }
  } else if (hasComma) {
    const compact = s.replace(/\s/g, "");
    if (/^\d{1,3}(,\d{3})+$/.test(compact)) {
      s = compact.replace(/,/g, "");
    } else {
      s = compact.replace(",", ".");
    }
  } else {
    s = s.replace(/\s/g, "").replace(/,/g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : NaN;
}

/** True when raw is a supported en-CA / fr-CA monetary string (digits, grouping, one decimal separator). */
export function isLocaleMoneyInput(raw) {
  if (raw == null) return false;
  const s = String(raw).trim().replace(/\$/g, "").replace(/\u00a0/g, " ");
  if (!s) return false;
  if (/[xXeE+-]/.test(s)) return false;
  if (!/^[\d\s.,]+$/.test(s)) return false;
  if (/\s/.test(s) && !/^\d{1,3}(\s\d{3})*(,\d+)?$/.test(s)) return false;
  if (!LOCALE_MONEY_PATTERNS.some((pattern) => pattern.test(s))) return false;
  return Number.isFinite(normalizeMoneyString(s));
}

/** Parse monetary input for en-CA / fr-CA style thousands and decimals. Returns NaN if invalid. */
export function parseLocaleMoney(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : NaN;
  if (raw == null) return NaN;
  if (!isLocaleMoneyInput(raw)) return NaN;
  return normalizeMoneyString(raw);
}

/** Values shown in the loss-frequency headline row (always loss frequency, never threshold shortfall). */
export function headlineLossFrequencyDisplay(result) {
  const displayLoss = (summary) => {
    if (!summary?.validWindowCount) return null;
    if (summary.emptySample) return null;
    if (summary.noLossesObserved) return 0;
    return summary.lossFrequency;
  };
  return {
    primary: displayLoss(result.primary?.summary),
    comparison: result.comparison ? displayLoss(result.comparison.summary) : null,
    primaryShortfall: result.primary?.summary?.emptySample ? null : result.primary?.summary?.shortfallFrequency ?? null,
    comparisonShortfall: result.comparison?.summary?.emptySample
      ? null
      : result.comparison?.summary?.shortfallFrequency ?? null,
  };
}

export function primaryWindowCount(result) {
  return result?.ok && result.selectedHorizonValid ? result.primary?.windows?.length || 0 : 0;
}

export const DEFAULTS = Object.freeze({
  marketId: "ff-us-broad-market",
  currency: "USD",
  inflationAdjusted: false,
  comparison: "usd_real",
  initialInvestment: 10000,
  holdingYears: 10,
  periodPreset: "all",
  customStartMonth: null,
  customEndMonth: null,
  annualizedThreshold: 0,
});

const MARKET_BY_ID = new Map(EQUITY_MARKETS.map((row) => [row.id, row]));

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function clampInt(value, min, max, fallback) {
  if (!Number.isInteger(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function marketById(marketId) {
  return MARKET_BY_ID.get(marketId) || MARKET_BY_ID.get(DEFAULTS.marketId);
}

export function perspectiveId(currency, inflationAdjusted) {
  const code = String(currency || "USD").toUpperCase() === "CAD" ? "CAD" : "USD";
  return `${code.toLowerCase()}_${inflationAdjusted ? "real" : "nominal"}`;
}

export function parsePerspectiveId(id) {
  const key = String(id || "").toLowerCase();
  if (key === "none" || key === "") return null;
  if (key === "usd_nominal") return { currency: "USD", inflationAdjusted: false, id: key };
  if (key === "usd_real") return { currency: "USD", inflationAdjusted: true, id: key };
  if (key === "cad_nominal") return { currency: "CAD", inflationAdjusted: false, id: key };
  if (key === "cad_real") return { currency: "CAD", inflationAdjusted: true, id: key };
  return null;
}

export function normalizeInputs(raw = {}) {
  const market = marketById(raw.marketId);
  const currency = String(raw.currency || DEFAULTS.currency).toUpperCase() === "CAD" ? "CAD" : "USD";
  const inflationAdjusted = Boolean(raw.inflationAdjusted);
  const primaryId = perspectiveId(currency, inflationAdjusted);
  let comparison = String(raw.comparison ?? DEFAULTS.comparison).toLowerCase();
  if (!COMPARISON_OPTIONS.includes(comparison)) comparison = DEFAULTS.comparison;
  if (comparison === primaryId) comparison = "none";

  let initialInvestment = DEFAULTS.initialInvestment;
  if (raw.initialInvestment != null && String(raw.initialInvestment).trim() !== "") {
    if (typeof raw.initialInvestment === "number") {
      initialInvestment =
        isFiniteNumber(raw.initialInvestment) && raw.initialInvestment > 0
          ? raw.initialInvestment
          : DEFAULTS.initialInvestment;
    } else {
      const parsed = parseLocaleMoney(raw.initialInvestment);
      initialInvestment = Number.isFinite(parsed) ? parsed : DEFAULTS.initialInvestment;
    }
  }

  let holdingYears = clampInt(Number(raw.holdingYears), MIN_HOLDING_YEARS, MAX_HOLDING_YEARS, DEFAULTS.holdingYears);
  const periodPreset = PERIOD_PRESETS.some((row) => row.id === raw.periodPreset)
    ? raw.periodPreset
    : DEFAULTS.periodPreset;

  let customStartMonth = null;
  let customEndMonth = null;
  if (periodPreset === "custom") {
    customStartMonth = validMonthLabel(raw.customStartMonth);
    customEndMonth = validMonthLabel(raw.customEndMonth);
  }

  let annualizedThreshold = Number(raw.annualizedThreshold);
  if (!isFiniteNumber(annualizedThreshold)) annualizedThreshold = DEFAULTS.annualizedThreshold;
  if (annualizedThreshold <= -1) annualizedThreshold = -0.999999;

  return {
    marketId: market.id,
    exportId: market.exportId,
    currency,
    inflationAdjusted,
    comparison,
    initialInvestment,
    holdingYears,
    periodPreset,
    customStartMonth,
    customEndMonth,
    annualizedThreshold,
    primaryPerspectiveId: primaryId,
  };
}

function validMonthLabel(value) {
  if (typeof value !== "string") return null;
  try {
    monthToOrdinal(value);
    return value;
  } catch {
    return null;
  }
}

export function requiredDatasets(inputs) {
  const normalized = normalizeInputs(inputs);
  const primary = {
    currency: normalized.currency,
    inflationAdjusted: normalized.inflationAdjusted,
  };
  const comparison = parsePerspectiveId(normalized.comparison);
  const perspectives = [primary];
  if (comparison) perspectives.push(comparison);
  return {
    equityExportId: normalized.exportId,
    needFx: perspectives.some((row) => row.currency === "CAD"),
    needUsaCpi: perspectives.some((row) => row.currency === "USD" && row.inflationAdjusted),
    needCanadaCpi: perspectives.some((row) => row.currency === "CAD" && row.inflationAdjusted),
    fxExportId: RECOMMENDED_CALCULATOR_EXPORTS.usdCadMonthEnd,
    usaCpiExportId: RECOMMENDED_CALCULATOR_EXPORTS.usaCpiMonthlyIndex,
    canadaCpiExportId: RECOMMENDED_CALCULATOR_EXPORTS.canadaCpiMonthlyIndex,
  };
}

export function parseShareQuery(search) {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(search || "");
  if (![...params.keys()].length) return { ...DEFAULTS };

  const inflationRaw = String(params.get("inflation") || "").toLowerCase();
  const comparisonRaw = String(params.get("compare") || params.get("comparison") || "").toLowerCase();
  const periodRaw = String(params.get("period") || "").toLowerCase();
  const thresholdRaw = params.get("threshold");
  let annualizedThreshold = DEFAULTS.annualizedThreshold;
  if (thresholdRaw != null && thresholdRaw !== "") {
    const asNumber = Number(String(thresholdRaw).replace(",", "."));
    if (isFiniteNumber(asNumber)) {
      // URL stores annualized threshold in percentage points (e.g. 4 = 4%, 1.5 = 1.5%).
      annualizedThreshold = asNumber / 100;
    }
  }

  return normalizeInputs({
    marketId: params.get("market") || DEFAULTS.marketId,
    currency: params.get("currency") || DEFAULTS.currency,
    inflationAdjusted: inflationRaw === "real" || inflationRaw === "1" || inflationRaw === "true",
    comparison: comparisonRaw || DEFAULTS.comparison,
    initialInvestment: params.get("amount") != null ? Number(params.get("amount")) : DEFAULTS.initialInvestment,
    holdingYears: params.get("years") != null ? Number(params.get("years")) : DEFAULTS.holdingYears,
    periodPreset: periodRaw || DEFAULTS.periodPreset,
    customStartMonth: params.get("start"),
    customEndMonth: params.get("end"),
    annualizedThreshold,
  });
}

export function serializeShareQuery(inputs) {
  const normalized = normalizeInputs(inputs);
  const params = new URLSearchParams();
  params.set("market", normalized.marketId);
  params.set("currency", normalized.currency);
  params.set("inflation", normalized.inflationAdjusted ? "real" : "nominal");
  params.set("compare", normalized.comparison);
  params.set("amount", String(normalized.initialInvestment));
  params.set("years", String(normalized.holdingYears));
  params.set("period", normalized.periodPreset);
  if (normalized.periodPreset === "custom") {
    if (normalized.customStartMonth) params.set("start", normalized.customStartMonth);
    if (normalized.customEndMonth) params.set("end", normalized.customEndMonth);
  }
  params.set("threshold", String(Number((normalized.annualizedThreshold * 100).toFixed(6))));
  return params;
}

export function coverageFromPayload(payload) {
  const coverage = payload?.coverage || {};
  const rows = payload?.data || [];
  return {
    firstObservation: coverage.firstObservation || rows[0]?.month || null,
    lastObservation: coverage.lastObservation || rows[rows.length - 1]?.month || null,
    lastCompletedObservation:
      coverage.lastCompletedObservation || coverage.lastObservation || rows[rows.length - 1]?.month || null,
    observationCount: coverage.observationCount || rows.length || 0,
    documentedGaps: coverage.documentedGaps || [],
    contentFingerprint: exportContentFingerprint(payload),
    exportId: payload?.exportId || null,
    nameEn: payload?.nameEn || null,
    usageLimitations: payload?.usageLimitations || [],
    provenance: payload?.provenance || null,
  };
}

function analysisBounds(inputs, equityRows) {
  if (!equityRows.length) return { firstIncludedReturnMonth: null, lastIncludedReturnMonth: null };
  const seriesFirst = equityRows[0].month;
  const seriesLast = equityRows[equityRows.length - 1].month;
  let first = seriesFirst;
  let last = seriesLast;

  if (inputs.periodPreset === "custom") {
    if (inputs.customStartMonth) first = inputs.customStartMonth;
    if (inputs.customEndMonth) last = inputs.customEndMonth;
  } else if (inputs.periodPreset !== "all") {
    const preset = PERIOD_PRESETS.find((row) => row.id === inputs.periodPreset);
    if (preset?.startYear) first = `${preset.startYear}-01`;
  }

  // Never silently extend past available equity history.
  if (monthToOrdinal(first) < monthToOrdinal(seriesFirst)) first = seriesFirst;
  if (monthToOrdinal(last) > monthToOrdinal(seriesLast)) last = seriesLast;
  if (monthToOrdinal(first) > monthToOrdinal(last)) {
    return { firstIncludedReturnMonth: null, lastIncludedReturnMonth: null, invalid: true };
  }
  return { firstIncludedReturnMonth: first, lastIncludedReturnMonth: last, invalid: false };
}

export function presetAvailability(equityFirstMonth) {
  const available = {};
  if (!equityFirstMonth) {
    for (const preset of PERIOD_PRESETS) available[preset.id] = preset.id === "custom" || preset.id === "all";
    return available;
  }
  const firstYear = Number(equityFirstMonth.slice(0, 4));
  for (const preset of PERIOD_PRESETS) {
    if (preset.id === "all" || preset.id === "custom") {
      available[preset.id] = true;
    } else {
      available[preset.id] = firstYear <= preset.startYear;
    }
  }
  return available;
}

function mapsForDatasets(datasets) {
  return {
    fx: datasets.fx ? monthLevelMapFromExport(datasets.fx, ["value"]) : new Map(),
    usaCpi: datasets.usaCpi ? monthLevelMapFromExport(datasets.usaCpi, ["index", "value"]) : new Map(),
    canadaCpi: datasets.canadaCpi ? monthLevelMapFromExport(datasets.canadaCpi, ["index", "value"]) : new Map(),
  };
}

function windowsForPerspective(equityRows, bounds, perspective, maps, windowMonths) {
  const cpiByMonth = perspective.inflationAdjusted
    ? perspective.currency === "CAD"
      ? maps.canadaCpi
      : maps.usaCpi
    : new Map();
  return rollingBuyAndHoldWindows(equityRows, {
    windowMonths,
    firstIncludedReturnMonth: bounds.firstIncludedReturnMonth,
    lastIncludedReturnMonth: bounds.lastIncludedReturnMonth,
    convertToCad: perspective.currency === "CAD",
    inflationAdjust: perspective.inflationAdjusted,
    fxByMonth: perspective.currency === "CAD" ? maps.fx : new Map(),
    cpiByMonth,
  });
}

function attachEndingValues(windows, initialInvestment) {
  return windows.map((row) => ({
    ...row,
    endingValue: endingValueFromGrowth(row.growthFactor, initialInvestment),
  }));
}

function horizonStats(windows, inputs, perspective) {
  const withValues = attachEndingValues(windows, inputs.initialInvestment);
  const summary = summarizeBuyAndHoldWindows(withValues, {
    initialInvestment: inputs.initialInvestment,
    annualizedThreshold: inputs.annualizedThreshold,
    holdingYears: inputs.holdingYears,
  });
  return {
    perspectiveId: perspectiveId(perspective.currency, perspective.inflationAdjusted),
    currency: perspective.currency,
    inflationAdjusted: perspective.inflationAdjusted,
    windows: withValues,
    summary,
  };
}

export function computeHistoricalReturns(rawInputs, datasets = {}) {
  const inputs = normalizeInputs(rawInputs);
  const market = marketById(inputs.marketId);
  const equityPayload = datasets.equity;
  if (!equityPayload) {
    return { ok: false, error: "missing_equity", inputs, market };
  }

  let equityRows;
  try {
    equityRows = loadMonthlyReturnSeries(equityPayload);
  } catch (error) {
    return { ok: false, error: "invalid_equity", message: String(error.message || error), inputs, market };
  }

  const required = requiredDatasets(inputs);
  if (required.needFx && !datasets.fx) {
    return { ok: false, error: "missing_fx", inputs, market };
  }
  if (required.needUsaCpi && !datasets.usaCpi) {
    return { ok: false, error: "missing_usa_cpi", inputs, market };
  }
  if (required.needCanadaCpi && !datasets.canadaCpi) {
    return { ok: false, error: "missing_canada_cpi", inputs, market };
  }

  const bounds = analysisBounds(inputs, equityRows);
  if (bounds.invalid || !bounds.firstIncludedReturnMonth) {
    return { ok: false, error: "invalid_date_range", inputs, market, bounds };
  }

  const primaryPerspective = {
    currency: inputs.currency,
    inflationAdjusted: inputs.inflationAdjusted,
  };
  const comparisonPerspective = parsePerspectiveId(inputs.comparison);
  const comparisonEnabled = Boolean(comparisonPerspective);
  const maps = mapsForDatasets(datasets);

  const workingInputs = { ...inputs };

  const horizonSummaries = [];
  let selectedPrimaryWindows = [];
  let selectedComparisonWindows = null;
  let sampleRestrictedByComparison = false;

  for (let years = MIN_HOLDING_YEARS; years <= MAX_HOLDING_YEARS; years += 1) {
    const months = years * 12;
    let pWindows = windowsForPerspective(equityRows, bounds, primaryPerspective, maps, months);
    const unrestrictedPrimaryCount = pWindows.length;
    let cWindows = null;
    if (comparisonEnabled) {
      cWindows = windowsForPerspective(equityRows, bounds, comparisonPerspective, maps, months);
      const paired = intersectWindowsByDates(pWindows, cWindows);
      if (paired.left.length !== unrestrictedPrimaryCount) sampleRestrictedByComparison = true;
      pWindows = paired.left;
      cWindows = paired.right;
    }
    if (years === workingInputs.holdingYears) {
      selectedPrimaryWindows = pWindows;
      selectedComparisonWindows = cWindows;
    }
    horizonSummaries.push({
      holdingYears: years,
      windowCount: pWindows.length,
      horizonAvailable: pWindows.length > 0,
      primary: summarizeBuyAndHoldWindows(attachEndingValues(pWindows, workingInputs.initialInvestment), {
        initialInvestment: workingInputs.initialInvestment,
        annualizedThreshold: workingInputs.annualizedThreshold,
        holdingYears: years,
      }),
      comparison: comparisonEnabled
        ? summarizeBuyAndHoldWindows(attachEndingValues(cWindows, workingInputs.initialInvestment), {
            initialInvestment: workingInputs.initialInvestment,
            annualizedThreshold: workingInputs.annualizedThreshold,
            holdingYears: years,
          })
        : null,
    });
  }

  const selectedPrimary = horizonStats(selectedPrimaryWindows, workingInputs, primaryPerspective);
  const selectedComparison = comparisonEnabled
    ? horizonStats(selectedComparisonWindows, workingInputs, comparisonPerspective)
    : null;

  const equityCoverage = coverageFromPayload(equityPayload);
  const availableHoldingYears = horizonSummaries
    .filter((row) => row.windowCount > 0)
    .map((row) => row.holdingYears);
  const maxHoldingYears = availableHoldingYears.length
    ? availableHoldingYears[availableHoldingYears.length - 1]
    : 0;
  const selectedHorizonValid = selectedPrimary.summary.validWindowCount > 0;

  return {
    ok: true,
    inputs: workingInputs,
    market,
    bounds,
    comparisonEnabled,
    sampleRestrictedByComparison,
    availableHoldingYears,
    maxHoldingYears,
    selectedHorizonValid,
    presets: presetAvailability(equityCoverage.firstObservation),
    equityCoverage,
    fxCoverage: datasets.fx ? coverageFromPayload(datasets.fx) : null,
    usaCpiCoverage: datasets.usaCpi ? coverageFromPayload(datasets.usaCpi) : null,
    canadaCpiCoverage: datasets.canadaCpi ? coverageFromPayload(datasets.canadaCpi) : null,
    datasetFingerprints: {
      equity: exportContentFingerprint(equityPayload),
      fx: exportContentFingerprint(datasets.fx),
      usaCpi: exportContentFingerprint(datasets.usaCpi),
      canadaCpi: exportContentFingerprint(datasets.canadaCpi),
    },
    primary: selectedPrimary,
    comparison: selectedComparison,
    horizons: horizonSummaries,
    zeroTolerance: HISTORICAL_RETURN_ZERO_TOLERANCE,
    percentileMethod: "linear_interpolation_between_adjacent_ordered_observations",
    returnUnits: "decimal_total_return",
  };
}

export function rescaleResult(result, initialInvestment) {
  if (!result?.ok) return result;
  if (!isFiniteNumber(initialInvestment) || initialInvestment <= 0) return result;
  const scaleWindow = (row) => ({
    ...row,
    endingValue: endingValueFromGrowth(row.growthFactor, initialInvestment),
  });
  const primaryWindows = result.primary.windows.map(scaleWindow);
  const comparisonWindows = result.comparison ? result.comparison.windows.map(scaleWindow) : null;
  const yearInputs = { ...result.inputs, initialInvestment };
  return {
    ...result,
    inputs: yearInputs,
    primary: {
      ...result.primary,
      windows: primaryWindows,
      summary: summarizeBuyAndHoldWindows(primaryWindows, {
        initialInvestment,
        annualizedThreshold: result.inputs.annualizedThreshold,
        holdingYears: result.inputs.holdingYears,
      }),
    },
    comparison: result.comparison
      ? {
          ...result.comparison,
          windows: comparisonWindows,
          summary: summarizeBuyAndHoldWindows(comparisonWindows, {
            initialInvestment,
            annualizedThreshold: result.inputs.annualizedThreshold,
            holdingYears: result.inputs.holdingYears,
          }),
        }
      : null,
    horizons: result.horizons.map((row) => ({
      ...row,
      primary: rescaleSummary(row.primary, initialInvestment),
      comparison: row.comparison ? rescaleSummary(row.comparison, initialInvestment) : null,
    })),
  };
}

function rescaleSummary(summary, initialInvestment) {
  if (!summary) return summary;
  const scaleEntry = (entry) => {
    if (!entry || !isFiniteNumber(entry.cumulativeReturn)) return entry;
    return {
      ...entry,
      endingValue: initialInvestment * (1 + entry.cumulativeReturn),
    };
  };
  const percentiles = summary.percentiles
    ? Object.fromEntries(
        Object.entries(summary.percentiles).map(([key, value]) => [key, scaleEntry(value)])
      )
    : null;
  return {
    ...summary,
    initialInvestment,
    best: scaleEntry(summary.best),
    worst: scaleEntry(summary.worst),
    percentiles,
  };
}

function csvEscape(value) {
  const text = value == null ? "" : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildCsv(result, options = {}) {
  if (!result?.ok) return "";
  const localeNote = options.localeNote || "";
  const primary = result.primary;
  const comparison = result.comparison;
  const market = result.market;
  const headers = [
    "first_included_return_month",
    "final_included_return_month",
    "holding_years",
    "dataset_id",
    "market_id",
    "primary_perspective",
    "primary_currency",
    "primary_inflation",
    "primary_annualized_return",
    "primary_cumulative_return",
    "primary_ending_value",
  ];
  if (comparison) {
    headers.push(
      "comparison_perspective",
      "comparison_currency",
      "comparison_inflation",
      "comparison_annualized_return",
      "comparison_cumulative_return",
      "comparison_ending_value"
    );
  }
  const fps = result.datasetFingerprints || {};
  const meta = [
    `# calculator=${SLUG}`,
    `# market=${market.id}`,
    `# export_id=${market.exportId}`,
    `# equity_fingerprint=${fps.equity || ""}`,
    `# fx_fingerprint=${fps.fx || ""}`,
    `# usa_cpi_fingerprint=${fps.usaCpi || ""}`,
    `# canada_cpi_fingerprint=${fps.canadaCpi || ""}`,
    `# holding_years=${result.inputs.holdingYears}`,
    `# analysis_start=${result.bounds.firstIncludedReturnMonth}`,
    `# analysis_end=${result.bounds.lastIncludedReturnMonth}`,
    `# initial_investment=${result.inputs.initialInvestment}`,
    `# threshold_decimal=${result.inputs.annualizedThreshold}`,
    `# threshold_percent_points=${result.inputs.annualizedThreshold * 100}`,
    `# return_units=${result.returnUnits || "decimal_total_return"}`,
    `# overlapping_windows_are_not_independent=true`,
    `# lump_sum_buy_and_hold=true`,
    `# cad_returns_unhedged=${primary.currency === "CAD" || comparison?.currency === "CAD"}`,
    `# methodology=endpoint_fx_and_cpi`,
    `# percentile_method=${result.percentileMethod || "linear_interpolation_between_adjacent_ordered_observations"}`,
    `# historical_results_are_not_forecasts=true`,
    localeNote ? `# ${localeNote}` : null,
  ].filter(Boolean);

  const lines = [...meta, headers.join(",")];
  const n = primary.windows.length;
  for (let i = 0; i < n; i += 1) {
    const row = primary.windows[i];
    const cols = [
      row.startMonth,
      row.endMonth,
      result.inputs.holdingYears,
      market.exportId,
      market.id,
      primary.perspectiveId,
      primary.currency,
      primary.inflationAdjusted ? "inflation_adjusted" : "nominal",
      row.annualizedReturn,
      row.cumulativeReturn,
      row.endingValue,
    ];
    if (comparison) {
      const other = comparison.windows[i];
      cols.push(
        comparison.perspectiveId,
        comparison.currency,
        comparison.inflationAdjusted ? "inflation_adjusted" : "nominal",
        other?.annualizedReturn ?? "",
        other?.cumulativeReturn ?? "",
        other?.endingValue ?? ""
      );
    }
    lines.push(cols.map(csvEscape).join(","));
  }
  return lines.join("\n") + "\n";
}

export function shareQueryRoundTrip(inputs) {
  return parseShareQuery(serializeShareQuery(inputs));
}
